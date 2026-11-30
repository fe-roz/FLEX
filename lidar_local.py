#!/usr/bin/env python3
"""lidar_local.py - local LiDAR copies: find the USGS LAZ tiles of an area, download them, check them.

Run by lidar_local_api.js (/api/lidar-local/*); the Entwine build itself is started by the server.
STANDARD LIBRARY ONLY (any Python 3.9+, Windows / Linux / Mac): no PDAL, no shapely, no requests.

  find      --area area.json --out found.json
            area.json = {"ring": [[lon, lat], ...]}.  Asks two public USGS services:
              * the 3DEP elevation index (ArcGIS REST "query"): the LiDAR projects / work units over the area;
              * The National Map products API, dataset "Lidar Point Cloud (LPC)": the LAZ tiles over the area.
            Tiles are kept only when their outline meets the area, then grouped by project + work unit.
            A work unit the catalogue lists no tiles for falls back to the project's own list of files
            (<lpc_link>/0_file_download_links.txt): the whole project, tile outlines unknown ("whole": true).
  download  --job job.json     {"dir", "lidar_dir", "files": [{"name", "url", "size", "exact"}], "parallel",
                                "limit_bytes", "margin_bytes"}
            To <dir>/laz/: N at a time, *.part then rename, a finished file is skipped, a .part is continued
            with a Range request, refused before the first byte when it would pass the storage limit or the
            free disk space.  Stopping the process is "pause": finished files and parts stay.
  check     --job job.json     {"dir", "files": [...], "fix": true}
            Size against the expected size, the "LASF" signature, the header's point count, and for LAZ the
            chunk table inside the file.  With "fix" a bad file is downloaded again once.

Lines on stdout: plain text = the log; "@ {json}" = an event for the server; "! text" = why it failed.
Exit codes: 0 fine, 2 some files failed, 3 refused (limit / space), 4 stopped, 1 anything else.

What the services answered when this was written (field names only):
  index query  -> {"features": [{"attributes": {"project", "workunit", "ql", "collect_start", "collect_end" (ms),
                  "lpc_link", "lpc_pub_date", "horiz_crs", ...}}], "exceededTransferLimit"?}; {"error": {...}} on failure
  products     -> {"total", "items": [{"title", "downloadURL", "downloadLazURL", "urls": {"LAZ"}, "sizeInBytes",
                  "boundingBox": {"minX", "maxX", "minY", "maxY"}, "publicationDate", "format", ...}], "errors", "messages"}
  * "sizeInBytes" is NOT always the size of the file served (older projects list a larger number): the real
    size is the Content-Length of the file, asked with HEAD before the download starts.
  * the download URL is .../Projects/<project>/<work unit>/LAZ/<file>.laz, and begins with the work unit's
    "lpc_link" from the index: that is how tiles and work units are matched (older projects sit under
    .../Projects/legacy/<work unit>/, so the name in the path is not always the index's project name).
  * the file server answers 429 with an HTML page when asked too fast (a handful of requests at once is enough,
    HEAD included): wait and try again, and never keep a file that does not begin with "LASF".
"""
import argparse
import concurrent.futures
import hashlib
import http.client
import json
import os
import shutil
import signal
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

INDEX_URL = 'https://index.nationalmap.gov/arcgis/rest/services/3DEPElevationIndex/MapServer/8/query'
TNM_URL = 'https://tnmaccess.nationalmap.gov/api/v1/products'
TNM_DATASET = 'Lidar Point Cloud (LPC)'
MANIFEST = '0_file_download_links.txt'
AGENT = 'FLEX-local-lidar/1'
RETRY_S = float(os.environ.get('FLEX_LIDAR_RETRY_S', '2'))
ATTEMPTS = 4
BUSY_TRIES = 12
_stop = threading.Event()
_out_lock = threading.Lock()


def say(text):
    with _out_lock:
        sys.stdout.write(str(text).replace('\r', ' ').replace('\n', ' ') + '\n')
        sys.stdout.flush()


def event(obj):
    with _out_lock:
        sys.stdout.write('@ ' + json.dumps(obj, separators=(',', ':')) + '\n')
        sys.stdout.flush()


def mb(n):
    n = float(n or 0)
    if n >= 1e9:
        return '%.1f GB' % (n / 1e9)
    if n >= 1e6:
        return '%.0f MB' % (n / 1e6)
    return '%.0f KB' % (n / 1e3)


class Refused(Exception):
    """The job may not start (limit, space)."""


class HttpProblem(Exception):
    def __init__(self, text, retry=True, wait=None, busy=False):
        Exception.__init__(self, text)
        self.retry = retry
        self.wait = wait
        self.busy = busy


# -- HTTP ---------------------------------------------------------------------------------------------------
def _http_ok(url):
    return isinstance(url, str) and url.lower().startswith(('http://', 'https://')) and len(url) < 4000


def open_url(url, headers=None, method='GET', timeout=60):
    """urlopen with the errors sorted into "try again" and "give up"."""
    if not _http_ok(url):
        raise HttpProblem('not a web address', retry=False)
    h = {'User-Agent': AGENT, 'Accept': '*/*'}
    h.update(headers or {})
    req = urllib.request.Request(url, headers=h, method=method)
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        code = e.code
        wait = None
        try:
            wait = float(e.headers.get('Retry-After'))
        except (TypeError, ValueError):
            pass
        try:
            e.close()
        except Exception:
            pass
        raise HttpProblem('HTTP %d' % code, retry=code in (408, 425, 429, 500, 502, 503, 504), wait=wait, busy=code == 429)
    except (urllib.error.URLError, OSError, ValueError, http.client.HTTPException) as e:
        raise HttpProblem(str(getattr(e, 'reason', e)) or e.__class__.__name__)


def with_retries(fn, what, attempts=ATTEMPTS):
    """fn() with back-off (RETRY_S, x2, x4 ...; a Retry-After header wins). "Too many requests" (429) is the
    server asking to wait, not a failure: it is waited out up to BUSY_TRIES more times, half a minute at most each."""
    last, fails, busy = None, 0, 0
    while True:
        if _stop.is_set():
            raise HttpProblem('stopped', retry=False)
        try:
            return fn()
        except HttpProblem as e:
            last = e
            if not e.retry:
                break
            if e.busy and busy < BUSY_TRIES:
                busy += 1
                wait = min(30.0, e.wait if e.wait is not None else RETRY_S * (2 ** min(busy - 1, 6)))
                if busy in (1, 4, 8):
                    say('%s: the server asks to wait (%s), trying again' % (what, e))
            else:
                fails += 1
                if fails >= attempts:
                    break
                wait = min(60.0, e.wait if e.wait is not None else RETRY_S * (2 ** (fails - 1)))
                say('%s: %s, trying again in %.0f s (%d of %d)' % (what, e, wait, fails + 1, attempts))
            if _stop.wait(wait):
                raise HttpProblem('stopped', retry=False)
    raise HttpProblem('%s: %s' % (what, last), retry=False)


def get_json(url, params, what, timeout=120):
    full = url + ('&' if '?' in url else '?') + urllib.parse.urlencode(params)

    def one():
        with open_url(full, timeout=timeout) as r:
            try:
                raw = r.read()
            except (OSError, http.client.HTTPException) as e:
                raise HttpProblem('connection lost (%s)' % e.__class__.__name__)
        try:
            return json.loads(raw.decode('utf-8', 'replace'))
        except ValueError:
            raise HttpProblem('the answer was not JSON')
    return with_retries(one, what)


# -- Geometry (lon / lat, small areas: plane maths) ---------------------------------------------------------
def clean_ring(ring):
    out = []
    for p in ring or []:
        try:
            x, y = float(p[0]), float(p[1])
        except (TypeError, ValueError, IndexError):
            continue
        if abs(x) <= 180 and abs(y) <= 90:
            out.append([x, y])
    if len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def ring_bbox(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return [min(xs), min(ys), max(xs), max(ys)]


def point_in_ring(x, y, ring):
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def _cross(ax, ay, bx, by, cx, cy):
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)


def segments_meet(a, b, c, d):
    d1 = _cross(c[0], c[1], d[0], d[1], a[0], a[1])
    d2 = _cross(c[0], c[1], d[0], d[1], b[0], b[1])
    d3 = _cross(a[0], a[1], b[0], b[1], c[0], c[1])
    d4 = _cross(a[0], a[1], b[0], b[1], d[0], d[1])
    return ((d1 > 0) != (d2 > 0)) and ((d3 > 0) != (d4 > 0))


def ring_meets_box(ring, box):
    """Does the polygon share any ground with the box [w, s, e, n]?"""
    w, s, e, n = box
    rb = ring_bbox(ring)
    if rb[2] < w or rb[0] > e or rb[3] < s or rb[1] > n:
        return False
    if any(w <= p[0] <= e and s <= p[1] <= n for p in ring):
        return True
    corners = [[w, s], [e, s], [e, n], [w, n]]
    if any(point_in_ring(c[0], c[1], ring) for c in corners):
        return True
    m = len(ring)
    for i in range(m):
        for j in range(4):
            if segments_meet(ring[i], ring[(i + 1) % m], corners[j], corners[(j + 1) % 4]):
                return True
    return False


# -- Find ---------------------------------------------------------------------------------------------------
def pick(attrs, names):
    low = {str(k).lower(): v for k, v in (attrs or {}).items()}
    for n in names:
        v = low.get(n.lower())
        if v not in (None, ''):
            return v
    return None


def index_features(ring, url=None):
    """The work units of the elevation index over the area -> a list of attribute dicts (paged)."""
    url = url or os.environ.get('FLEX_USGS_INDEX_URL') or INDEX_URL
    closed = ring + [ring[0]]
    geom = json.dumps({'rings': [closed], 'spatialReference': {'wkid': 4326}}, separators=(',', ':'))
    gtype = 'esriGeometryPolygon'
    if len(geom) > 1500:                      # a long outline: ask with its box (a few more work units do no harm)
        b = ring_bbox(ring)
        geom, gtype = '%f,%f,%f,%f' % tuple(b), 'esriGeometryEnvelope'
    out, offset, page = [], 0, 200
    while True:
        d = get_json(url, {'f': 'json', 'where': '1=1', 'geometry': geom, 'geometryType': gtype, 'inSR': '4326',
                           'spatialRel': 'esriSpatialRelIntersects', 'outFields': '*', 'returnGeometry': 'false',
                           'resultOffset': str(offset), 'resultRecordCount': str(page)}, 'USGS elevation index')
        if not isinstance(d, dict) or 'error' in d:
            err = d.get('error') if isinstance(d, dict) else None
            raise HttpProblem('USGS elevation index: ' + str((err or {}).get('message') or 'unexpected answer'), retry=False)
        feats = d.get('features') or []
        out.extend(f.get('attributes') or {} for f in feats)
        offset += len(feats)
        if not feats or not d.get('exceededTransferLimit') or offset > 5000:
            break
    return out


def tnm_items(ring, url=None, page=None):
    """The LAZ products over the area (paged with max / offset until "total")."""
    url = url or os.environ.get('FLEX_TNM_URL') or TNM_URL
    page = int(page or os.environ.get('FLEX_TNM_PAGE') or 100)
    params = {'datasets': TNM_DATASET, 'prodFormats': 'LAZ'}
    if len(ring) <= 60:
        params['polygon'] = ','.join('%s %s' % (repr(p[0]), repr(p[1])) for p in ring + [ring[0]])
    else:
        params['bbox'] = ','.join(repr(v) for v in ring_bbox(ring))
    out, offset = [], 0
    while True:
        q = dict(params, max=str(page), offset=str(offset))
        d = get_json(url, q, 'The National Map', timeout=180)
        if not isinstance(d, dict) or not isinstance(d.get('items', []), list):
            raise HttpProblem('The National Map: unexpected answer', retry=False)
        if d.get('errors') and not d.get('items'):
            raise HttpProblem('The National Map: ' + str(d['errors'])[:200], retry=False)
        items = d.get('items') or []
        out.extend(items)
        offset += len(items)
        try:
            total = int(d.get('total'))
        except (TypeError, ValueError):
            total = offset
        say('The National Map: %d of %d tiles listed' % (offset, total))
        if not items or offset >= total or offset > 200000:
            break
    return out


def item_url(item):
    for u in (item.get('downloadLazURL'), item.get('downloadURL'), (item.get('urls') or {}).get('LAZ')):
        if _http_ok(u) and urllib.parse.urlparse(u).path.lower().endswith(('.laz', '.las')):
            return u
    return None


def item_box(item):
    b = item.get('boundingBox')
    if not isinstance(b, dict):
        return None
    try:
        return [float(b['minX']), float(b['minY']), float(b['maxX']), float(b['maxY'])]
    except (KeyError, TypeError, ValueError):
        return None


def url_project(url):
    """(project, work unit) from .../Projects/<project>/<work unit>/... ('' when the path has another shape)."""
    parts = [p for p in urllib.parse.urlparse(url).path.split('/') if p]
    if 'Projects' in parts:
        i = parts.index('Projects')
        if i + 2 < len(parts):
            return urllib.parse.unquote(parts[i + 1]), urllib.parse.unquote(parts[i + 2])
    return '', ''


def file_name(url):
    name = urllib.parse.unquote(urllib.parse.urlparse(url).path.split('/')[-1])
    name = ''.join(c if (c.isalnum() and c.isascii()) or c in '._-' else '_' for c in name).lstrip('.')
    return name[:150]


def manifest_urls(lpc_link):
    """The project's own list of files (whole project) -> urls, [] when there is none."""
    url = lpc_link.rstrip('/') + '/' + MANIFEST

    def one():
        with open_url(url, timeout=120) as r:
            return r.read(50 * 1024 * 1024).decode('utf-8', 'replace')
    try:
        text = with_retries(one, 'file list')
    except HttpProblem:
        return []
    out = []
    for line in text.splitlines():
        line = line.strip()
        if _http_ok(line) and urllib.parse.urlparse(line).path.lower().endswith('.laz'):
            out.append(line)
    return sorted(set(out))


def year_of(ms):
    try:
        return time.gmtime(float(ms) / 1000.0).tm_year
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def group_tiles(ring, features, items, manifest=manifest_urls):
    """Index work units + catalogue tiles -> groups. Pure apart from `manifest` (asked only for a unit without tiles)."""
    units = []
    for a in features:
        link = pick(a, ['lpc_link'])
        units.append({'project': str(pick(a, ['project', 'project_name']) or ''), 'workunit': str(pick(a, ['workunit', 'work_unit']) or ''),
                      'ql': pick(a, ['ql']), 'year': year_of(pick(a, ['collect_start'])) or year_of(pick(a, ['lpc_pub_date'])),
                      'crs': pick(a, ['horiz_crs']), 'link': link.rstrip('/') if _http_ok(link) else ''})
    groups, order, skipped = {}, [], 0

    def unit_for(url):
        low = url.lower()
        for u in units:
            if u['link'] and low.startswith(u['link'].lower() + '/'):
                return u
        p, w = url_project(url)
        for u in units:
            if u['workunit'] and u['workunit'].lower() in (w.lower(), p.lower()):
                return u
        return None

    seen = set()
    for it in items:
        url = item_url(it)
        if not url or url in seen:
            continue
        box = item_box(it)
        if box and not ring_meets_box(ring, box):
            skipped += 1
            continue
        seen.add(url)
        u = unit_for(url)
        p, w = url_project(url)
        project, workunit = (u['project'] or p, u['workunit'] or w) if u else (p or 'Unknown project', w or 'unknown work unit')
        key = (project, workunit)
        if key not in groups:
            groups[key] = {'project': project, 'workunit': workunit, 'year': u and u['year'], 'ql': u and u['ql'], 'crs': u and u['crs'],
                           'source': 'catalogue', 'whole': False, 'files': []}
            order.append(key)
            if u:
                u['used'] = True
        size = it.get('sizeInBytes')
        size = int(size) if isinstance(size, (int, float)) and size > 0 else 0
        if not groups[key]['year']:
            groups[key]['year'] = int(str(it.get('publicationDate') or '')[:4]) if str(it.get('publicationDate') or '')[:4].isdigit() else None
        groups[key]['files'].append({'name': file_name(url), 'url': url, 'size': size, 'exact': False, 'bbox': box})
    for u in units:
        if u.get('used') or not u['link']:
            continue
        urls = manifest(u['link'])
        if not urls:
            continue
        key = (u['project'], u['workunit'])
        if key in groups:
            continue
        groups[key] = {'project': u['project'], 'workunit': u['workunit'], 'year': u['year'], 'ql': u['ql'], 'crs': u['crs'],
                       'source': 'file list', 'whole': True,
                       'files': [{'name': file_name(x), 'url': x, 'size': 0, 'exact': False, 'bbox': None} for x in urls]}
        order.append(key)
    out = []
    for key in order:
        g = groups[key]
        g['files'].sort(key=lambda f: f['name'])
        g['key'] = 'g' + hashlib.sha1(('%s|%s' % key).encode('utf-8')).hexdigest()[:10]
        g['name'] = g['workunit'] if g['workunit'] and g['workunit'] != g['project'] else g['project']
        g['count'] = len(g['files'])
        g['bytes'] = sum(f['size'] for f in g['files'])
        g['sized'] = sum(1 for f in g['files'] if f['size'] > 0)
        out.append(g)
    return out, skipped


def cmd_find(args):
    with open(args.area, 'r', encoding='utf-8') as f:
        ring = clean_ring(json.load(f).get('ring'))
    if len(ring) < 3:
        raise Refused('the area needs at least three corners')
    warnings = []
    say('[1/3] Asking the USGS elevation index for the LiDAR projects over the area')
    feats, index_err = [], None
    try:
        feats = index_features(ring)
        say('%d LiDAR work unit(s) over the area' % len(feats))
    except HttpProblem as e:
        index_err = str(e)
        warnings.append('The USGS elevation index did not answer (%s): year and quality level are not known.' % e)
    say('[2/3] Asking The National Map for the LAZ tiles over the area')
    items, tnm_err = [], None
    try:
        items = tnm_items(ring)
    except HttpProblem as e:
        tnm_err = str(e)
        warnings.append('The National Map did not answer (%s): only whole projects can be listed.' % e)
    if index_err and tnm_err:
        raise HttpProblem('USGS did not answer. Index: %s. Tiles: %s. Check the internet connection and try again later.' % (index_err, tnm_err), retry=False)
    say('[3/3] Sorting %d tile(s) into projects' % len(items))
    groups, skipped = group_tiles(ring, feats, items)
    if any(g['whole'] for g in groups):
        warnings.append('For a project marked "whole project" USGS lists no tile outlines: taking it downloads every file of the project.')
    res = {'ok': True, 'bbox': ring_bbox(ring), 'groups': groups, 'warnings': warnings,
           'counts': {'work_units': len(feats), 'tiles_listed': len(items), 'tiles_outside': skipped}}
    tmp = args.out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(res, f)
    os.replace(tmp, args.out)
    say('Found %d project(s), %d tile(s)' % (len(groups), sum(g['count'] for g in groups)))
    return 0


# -- LAS / LAZ header ---------------------------------------------------------------------------------------
def las_info(path):
    """The public LAS header of a .las / .laz file -> {ok, reason, points, version, laz, size}. No laszip needed."""
    try:
        size = os.path.getsize(path)
    except OSError:
        return {'ok': False, 'reason': 'missing'}
    if size <= 0:
        return {'ok': False, 'reason': 'empty', 'size': 0}
    with open(path, 'rb') as f:
        head = f.read(375)
        if head[:4] != b'LASF':
            return {'ok': False, 'reason': 'not a LAS / LAZ file (no "LASF" at the start)', 'size': size}
        if len(head) < 227:
            return {'ok': False, 'reason': 'cut short inside the header', 'size': size}
        major, minor = head[24], head[25]
        header_size, offset, vlrs = struct.unpack_from('<HII', head, 94)
        fmt, _reclen, legacy = struct.unpack_from('<BHI', head, 104)
        points = legacy
        if (major, minor) >= (1, 4) and len(head) >= 255:
            n64 = struct.unpack_from('<Q', head, 247)[0]
            points = n64 or legacy
        info = {'ok': True, 'reason': 'ok', 'size': size, 'points': points, 'version': '%d.%d' % (major, minor), 'laz': bool(fmt & 0x80)}
        if header_size < 227 or offset < header_size:
            return dict(info, ok=False, reason='the header does not make sense')
        if points <= 0:
            return dict(info, ok=False, reason='the header says it holds no points')
        if offset >= size:
            return dict(info, ok=False, reason='cut short: the points are missing')
        # LAZ written in chunks keeps a table of its chunks at the end; its position is the first number of the
        # point data. A position past the end of the file means the file was cut short.
        chunked = False
        f.seek(header_size)
        for _ in range(min(vlrs, 64)):
            vh = f.read(54)
            if len(vh) < 54:
                break
            rec_id, length = struct.unpack_from('<HH', vh, 18)
            if vh[2:18].rstrip(b'\0') == b'laszip encoded' and rec_id == 22204:
                body = f.read(min(length, 8))
                chunked = len(body) >= 2 and struct.unpack_from('<H', body, 0)[0] in (2, 3)
                break
            f.seek(length, 1)
        if chunked and offset + 8 <= size:
            f.seek(offset)
            table = struct.unpack('<q', f.read(8))[0]
            if table == -1:
                f.seek(size - 8)
                table = struct.unpack('<q', f.read(8))[0]
            if table < offset or table > size - 8:
                return dict(info, ok=False, reason='cut short: the end of the file is missing')
        return info


def check_file(d, f):
    path = os.path.join(d, 'laz', f['name'])
    info = las_info(path)
    want = f.get('size') if f.get('exact') else None
    if info.get('reason') not in ('missing', 'empty') and want and info.get('size') != want:
        info = dict(info, ok=False, reason='size is %d bytes, expected %d' % (info.get('size') or 0, want))
    return info


# -- Download -----------------------------------------------------------------------------------------------
class Progress:
    def __init__(self, files, total, done_files, done_bytes):
        self.lock = threading.Lock()
        self.files, self.total = files, total
        self.done, self.failed, self.bytes = done_files, 0, done_bytes
        self.marks = [(time.time(), done_bytes)]
        self.last = 0.0

    def add(self, n):
        with self.lock:
            self.bytes += n
        self.tell()

    def tell(self, force=False):
        now = time.time()
        with self.lock:
            if not force and now - self.last < 0.5:
                return
            self.last = now
            self.marks.append((now, self.bytes))
            while len(self.marks) > 2 and now - self.marks[0][0] > 8:
                self.marks.pop(0)
            t0, b0 = self.marks[0]
            speed = (self.bytes - b0) / (now - t0) if now - t0 > 0.2 else 0
            left = max(0, self.total - self.bytes)
            eta = int(left / speed) if speed > 1 else None
            snap = {'files': self.files, 'done': self.done, 'failed': self.failed, 'bytes': self.bytes, 'total': self.total,
                    'speed': int(speed), 'eta': eta}
        event({'p': snap})


def head_size(f):
    def one():
        with open_url(f['url'], method='HEAD', timeout=60) as r:
            n = r.headers.get('Content-Length')
            return int(n) if n and n.isdigit() and int(n) > 0 else None
    try:
        return with_retries(one, f['name'], attempts=3)
    except HttpProblem:
        return None


def is_complete(d, f):
    """A file in laz/ under its final name was renamed there when it was whole; still compare the size when known."""
    path = os.path.join(d, 'laz', f['name'])
    try:
        size = os.path.getsize(path)
    except OSError:
        return False
    if f.get('exact') and f.get('size'):
        return size == f['size']
    if size <= 0:
        return False
    with open(path, 'rb') as h:
        return h.read(4) == b'LASF'


def fetch_one(d, f, prog):
    """One file to laz/<name>: continue a .part when the server allows, check, rename."""
    final = os.path.join(d, 'laz', f['name'])
    part = final + '.part'

    def one():
        have = 0
        try:
            have = os.path.getsize(part)
        except OSError:
            pass
        want = f['size'] if f.get('exact') and f.get('size') else None
        if have and (not want or have > want):
            os.remove(part)
            prog.add(-have)
            have = 0
        if not (have and have == want):                   # a part that is already whole was stopped just before its rename
            with open_url(f['url'], headers={'Range': 'bytes=%d-' % have} if have else None, timeout=120) as r:
                if have and r.status != 206:              # the server sent the whole file: start over
                    prog.add(-have)
                    have = 0
                if not want:
                    n = r.headers.get('Content-Length')
                    if n and n.isdigit():
                        want = int(n) + have
                with open(part, 'ab' if have else 'wb') as out:
                    while True:
                        if _stop.is_set():
                            raise HttpProblem('stopped', retry=False)
                        try:
                            chunk = r.read1(262144)        # what has arrived: a stop is noticed at once
                        except (OSError, ValueError, http.client.HTTPException) as e:
                            raise HttpProblem('connection lost (%s)' % e.__class__.__name__)
                        if not chunk:
                            break
                        out.write(chunk)
                        prog.add(len(chunk))
        size = os.path.getsize(part)
        with open(part, 'rb') as h:
            magic = h.read(4)
        if magic != b'LASF':                            # an error page, not the file
            os.remove(part)
            prog.add(-size)
            raise HttpProblem('the server did not send the file')
        if want and size != want:
            if size > want:
                os.remove(part)
                prog.add(-size)
            raise HttpProblem('got %d of %d bytes' % (size, want))
        os.replace(part, final)
        return size
    return with_retries(one, f['name'])


def tree_bytes(root):
    total = 0
    for base, _dirs, names in os.walk(root):
        for n in names:
            try:
                total += os.path.getsize(os.path.join(base, n))
            except OSError:
                pass
    return total


def download(job, files, announce=True):
    d = job['dir']
    os.makedirs(os.path.join(d, 'laz'), exist_ok=True)
    todo = [f for f in files if not is_complete(d, f)]
    done = len(files) - len(todo)
    if done and announce:
        say('%d file(s) already here' % done)
    need_size = [f for f in todo if not (f.get('exact') and f.get('size'))]
    if need_size:
        say('Asking the size of %d file(s)' % len(need_size))
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(4, int(job.get('parallel') or 4)))) as ex:
            for f, n in zip(need_size, ex.map(head_size, need_size)):
                if n:
                    f['size'], f['exact'] = n, True
                    event({'size': [f['name'], n]})
        if _stop.is_set():
            return 4
    parts = 0
    for f in todo:
        try:
            parts += min(os.path.getsize(os.path.join(d, 'laz', f['name'] + '.part')), f.get('size') or 0)
        except OSError:
            pass
    need = sum(f.get('size') or 0 for f in todo) - parts
    limit, margin = job.get('limit_bytes'), job.get('margin_bytes') or 0
    lidar_dir = job.get('lidar_dir') or os.path.dirname(d)
    if limit:
        used = tree_bytes(lidar_dir)
        if used + need > limit:
            raise Refused('this needs %s more, the LiDAR folder already holds %s and its limit is %s. Delete a copy, take fewer tiles, or raise the limit.'
                          % (mb(need), mb(used), mb(limit)))
    try:
        free = shutil.disk_usage(d).free
    except OSError:
        free = None
    if free is not None and need > free - margin:
        raise Refused('this needs %s more and the disk has %s free (%s is kept free). Free some space or take fewer tiles.'
                      % (mb(need), mb(free), mb(margin)))
    have = sum(f.get('size') or 0 for f in files if f not in todo) + parts
    prog = Progress(len(files), sum(f.get('size') or 0 for f in files), done, have)
    prog.tell(True)
    failed = []

    def work(f):
        if _stop.is_set():
            return
        event({'f': [f['name'], 'downloading']})
        try:
            size = fetch_one(d, f, prog)
            with prog.lock:
                prog.done += 1
            event({'f': [f['name'], 'done', size]})
        except HttpProblem as e:
            if _stop.is_set():
                event({'f': [f['name'], 'pending']})
                return
            with prog.lock:
                prog.failed += 1
            failed.append(f['name'])
            event({'f': [f['name'], 'error', str(e)]})
            say('%s failed: %s' % (f['name'], e))
        prog.tell(True)

    n = max(1, min(16, int(job.get('parallel') or 4)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=n) as ex:
        list(ex.map(work, todo))
    prog.tell(True)
    if _stop.is_set():
        say('Stopped: finished files are kept')
        return 4
    if failed:
        say('! %d file(s) could not be downloaded: %s' % (len(failed), ', '.join(failed[:5]) + (' ...' if len(failed) > 5 else '')))
        return 2
    say('All %d file(s) are here' % len(files))
    return 0


def cmd_download(args):
    with open(args.job, 'r', encoding='utf-8') as f:
        job = json.load(f)
    return download(job, job['files'])


def cmd_check(args):
    with open(args.job, 'r', encoding='utf-8') as f:
        job = json.load(f)
    d, files = job['dir'], job['files']

    def run(which, label):
        bad = []
        for i, f in enumerate(which):
            if _stop.is_set():
                return None
            info = check_file(d, f)
            event({'c': {'name': f['name'], 'ok': info['ok'], 'reason': info['reason'], 'points': info.get('points') or 0, 'size': info.get('size') or 0}})
            if not info['ok']:
                bad.append(f)
                say('%s: %s' % (f['name'], info['reason']))
            if (i + 1) % 20 == 0 or i + 1 == len(which):
                say('[%d/%d] %s' % (i + 1, len(which), label))
        return bad

    bad = run(files, 'checked')
    if bad is None:
        return 4
    if bad and job.get('fix'):
        say('Downloading %d bad file(s) again' % len(bad))
        for f in bad:
            for p in (os.path.join(d, 'laz', f['name']), os.path.join(d, 'laz', f['name'] + '.part')):
                try:
                    os.remove(p)
                except OSError:
                    pass
        fix = dict(job, limit_bytes=None)
        rc = download(fix, bad, announce=False)
        if rc == 4:
            return 4
        bad = run(bad, 'checked again')
        if bad is None:
            return 4
    if bad:
        say('! %d of %d file(s) are not good: %s' % (len(bad), len(files), ', '.join(f['name'] for f in bad[:5]) + (' ...' if len(bad) > 5 else '')))
        return 2
    say('All %d file(s) are good' % len(files))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description='Local LiDAR copies: find, download, check (the server runs Entwine).')
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('find')
    p.add_argument('--area', required=True)
    p.add_argument('--out', required=True)
    p = sub.add_parser('download')
    p.add_argument('--job', required=True)
    p = sub.add_parser('check')
    p.add_argument('--job', required=True)
    args = ap.parse_args(argv)
    for sig in ('SIGTERM', 'SIGINT', 'SIGBREAK'):
        if hasattr(signal, sig):
            try:
                signal.signal(getattr(signal, sig), lambda *_: _stop.set())
            except (ValueError, OSError):
                pass
    try:
        return {'find': cmd_find, 'download': cmd_download, 'check': cmd_check}[args.cmd](args)
    except Refused as e:
        say('! ' + str(e))
        return 3
    except HttpProblem as e:
        say('! ' + str(e))
        return 4 if _stop.is_set() else 1
    except (OSError, ValueError, KeyError) as e:
        say('! %s: %s' % (e.__class__.__name__, e))
        return 1


if __name__ == '__main__':
    sys.exit(main())
