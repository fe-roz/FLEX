#!/usr/bin/env python3
"""
The export's tile download (export_terrain._stitch_tiles): several tiles at a time over kept-open connections,
against a made-up tile server on this computer (no network):

  * the picture is, pixel for pixel, the one made by fetching the tiles one after the other;
  * no more downloads at a time than asked, and far fewer connections than tiles;
  * the log counts up to 100%;
  * tiles that fail once (HTTP 500, "too many requests", a cut connection, a broken picture) come at a later try;
  * tiles that are not there are asked for once, stay grey, and the log says how many and why;
  * a connection lost on the way: the rest comes once it is back; a server that is not there: stops quickly;
  * part_progress(): the percent of one part becomes that of all parts.

    python tools/test_tile_download.py
"""
import hashlib, io, os, re, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import numpy as np
import requests
from PIL import Image
import export_terrain as et

fails = passes = 0
def check(label, ok, detail=''):
    global fails, passes
    if ok:
        passes += 1
    else:
        fails += 1
        print('FAIL', label, detail)

PX = 256
def tile_bytes(x, y):
    rng = np.random.default_rng(int(hashlib.md5(f'{x},{y}'.encode()).hexdigest()[:8], 16))
    small = Image.fromarray(rng.integers(0, 255, (8, 8, 3), dtype=np.uint8))
    size = 512 if (x + y) % 7 == 0 else PX              # some come in another size and are resized
    b = io.BytesIO(); small.resize((size, size), Image.BICUBIC).save(b, 'JPEG', quality=90)
    return b.getvalue()

S = {}
def reset(rule=None, delay=0.0):
    S.update(rule=rule or (lambda x, y, n: None), delay=delay, asked={}, now=0, most=0, conns=0, lock=threading.Lock())

class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def setup(self):
        super().setup()
        with S['lock']: S['conns'] += 1
    def log_message(self, *a): pass
    def do_GET(self):
        z, x, y = (int(v) for v in re.findall(r'\d+', self.path)[:3])
        with S['lock']:
            n = S['asked'][(x, y)] = S['asked'].get((x, y), 0) + 1
            S['now'] += 1; S['most'] = max(S['most'], S['now'])
        time.sleep(S['delay'])
        what = S['rule'](x, y, n)
        with S['lock']: S['now'] -= 1
        if what == 'cut':
            self.close_connection = True; self.connection.close(); return
        body = b'<html>no</html>' if what == 'junk' else b'' if isinstance(what, int) else tile_bytes(x, y)
        self.send_response(what if isinstance(what, int) else 200)
        if what == 429: self.send_header('Retry-After', '0')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64          # with the usual 5, one of the 8 that come at once is sometimes turned away
    def handle_error(self, *a): pass
srv = Server(('127.0.0.1', 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
url_for = lambda tx, ty, z: f'{URL}{z}/{tx}/{ty}'
BOX, Z = (65.600, 40.000, 65.640, 40.025), 16           # a made-up box

def one_by_one():
    """The mosaic as it was made before: one tile after the other."""
    x0, y0 = et._merc_world_px(BOX[0], BOX[3], Z, PX); x1, y1 = et._merc_world_px(BOX[2], BOX[1], Z, PX)
    tx0, ty0, tx1, ty1 = int(x0 // PX), int(y0 // PX), int(x1 // PX), int(y1 // PX)
    canvas = Image.new('RGB', ((tx1 - tx0 + 1) * PX, (ty1 - ty0 + 1) * PX), (120, 120, 120))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            t = Image.open(io.BytesIO(requests.get(url_for(tx, ty, Z)).content)).convert('RGB')
            if t.size != (PX, PX): t = t.resize((PX, PX), Image.LANCZOS)
            canvas.paste(t, ((tx - tx0) * PX, (ty - ty0) * PX))
    return canvas, tx0, ty0

def stitch(workers=8, **k):
    log = []
    et.MISSING_TILES.clear()
    img, ox, oy = et._stitch_tiles(BOX, Z, PX, k.pop('url_for', url_for), {}, log.append, 'Test', workers=workers, **k)
    return img, ox, oy, log

et.TILE_RETRY_WAITS = (0.05, 0.1, 0.2)
reset()
ref, TX0, TY0 = one_by_one()
REF, N = np.asarray(ref), (ref.width // PX) * (ref.height // PX)
check('enough tiles for the test', N >= 50, N)
same = lambda img: np.array_equal(np.asarray(img), REF)

reset(delay=0.02)
img, ox, oy, log = stitch()
check('the same picture as one by one, pixel for pixel, at the same place', same(img) and (ox, oy) == (TX0 * PX, TY0 * PX))
check('several at a time, never more than 8', 2 <= S['most'] <= 8, S['most'])
check('connections are kept open', S['conns'] <= 8, S['conns'])
check('each tile asked for once', set(S['asked'].values()) == {1} and len(S['asked']) == N)
pcts = [int(m[1]) for m in (re.search(r'tiles: [\d,]+ of [\d,]+ \((\d+)%\)$', l) for l in log) if m]
check('the log counts up to 100%, in at least ten lines', len(pcts) >= 10 and pcts == sorted(pcts) and pcts[-1] == 100, log)
check('nothing missing, nothing said to be', not et.MISSING_TILES and not any('WARNING' in l for l in log), log)
reset(delay=0.02); stitch(workers=2)
check('workers=2: two at a time', S['most'] <= 2, S['most'])

kinds = [500, 429, 'cut', 'junk', 503]
reset(rule=lambda x, y, n: kinds[(x + 3 * y) % 5] if n == 1 and (x * 7 + y) % 3 == 0 else None)
img, *_, log = stitch()
check('tiles that fail once come at a later try: the same picture', same(img) and not et.MISSING_TILES, log)
check('the log says they are tried again', any('trying again in' in l for l in log), log)

gone = {(TX0 + 1, TY0 + 1), (TX0 + 2, TY0 + 1)}
reset(rule=lambda x, y, n: 404 if (x, y) in gone else None)
img, *_, log = stitch()
a = np.asarray(img)
grey = a[PX:2 * PX, PX:3 * PX]
b = a.copy(); b[PX:2 * PX, PX:3 * PX] = REF[PX:2 * PX, PX:3 * PX]
check('tiles that are not there: asked once, grey, the rest untouched', all(S['asked'][t] == 1 for t in gone) and (grey == 120).all() and np.array_equal(b, REF), S['asked'])
check('...and the log says how many and why', any(f'2 of {N} Test tiles are missing' in l and '2 x HTTP 404' in l for l in log) and len(et.MISSING_TILES) == 1, log)

reset(rule=lambda x, y, n: 500 if y < TY0 + 2 else None)       # a server that has nothing for the first rows
img, *_, log = stitch()
check('a server that always fails for some: the others all come', np.array_equal(np.asarray(img)[2 * PX:], REF[2 * PX:]) and any('HTTP 500' in l for l in et.MISSING_TILES), log)

count = [0]
def outage(x, y, n):
    with S['lock']:
        count[0] += 1
        return 'cut' if 20 < count[0] <= 70 else None
reset(rule=outage)
img, *_, log = stitch()
check('a connection lost on the way: the rest comes when it is back', same(img) and not et.MISSING_TILES, log)

reset(rule=lambda x, y, n: 429 if n == 1 else None)
img, *_, log = stitch()
check('a busy server at the very start is waited for', same(img), log)

t0 = time.monotonic()
try:
    stitch(url_for=lambda tx, ty, z: f'http://127.0.0.1:9/{z}/{tx}/{ty}'); check('no server: fails', False)
except RuntimeError as e:
    check('no server: fails quickly and says so', 'All Test tiles failed (no connection)' in str(e) and time.monotonic() - t0 < 3, e)
reset(rule=lambda x, y, n: 404)
try:
    stitch(); check('no tiles at all: fails', False)
except RuntimeError as e:
    check('no tiles at all: fails, says why', 'HTTP 404' in str(e), e)

out = []
say = et.part_progress(out.append, 1, 4, 'Part 2 of 4')
say('  Bing tiles: 50 of 100 (50%)'); say('  covers 40% of the area')
check('part_progress: 50% of the second of four parts is 37%', out == ['Part 2 of 4: Bing tiles: 50 of 100 (37%)', 'Part 2 of 4: covers 40% of the area'], out)

srv.shutdown()
print(f'tile download: {passes} passed, {fails} failed')
sys.exit(1 if fails else 0)
