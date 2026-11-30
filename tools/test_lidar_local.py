#!/usr/bin/env python3
"""
lidar_local.py (local LiDAR copies: find / download / check) against a made-up USGS on this computer
(tools/lidar_fake_usgs.js, started here with node). No network, standard library only.

    python3 tools/test_lidar_local.py

Pins down: the area test for tiles; the LAS header check (good, cut short, no points, not LAS, LAS 1.4);
find = index + catalogue paged, retried after a 503, tiles matched to work units by the download link (an
older project under /legacy/ too), a tile outside the outline dropped, a work unit without tiles taken from
its file list as a whole project, one service down = a warning, both down = a plain error; download = sizes
asked with HEAD (the catalogue's size is not trusted), a 429 page retried and never kept, a cut connection
continued with Range, finished files skipped, the limit and the free-space refusals, stop keeps what is
finished; check = a cut file caught and downloaded again once, a file that stays bad reported.
"""
import contextlib, io, json, os, shutil, signal, struct, subprocess, sys, tempfile, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
os.environ['FLEX_LIDAR_RETRY_S'] = '0.05'
import lidar_local as ll

passes = fails = 0


def check(label, ok, detail=''):
    global passes, fails
    if ok:
        passes += 1
        print('ok   ' + label)
    else:
        fails += 1
        print('FAIL ' + label + (' ' + str(detail)[:600] if detail != '' else ''))


def run(argv):
    """main(argv) -> (exit code, plain lines, events)."""
    ll._stop.clear()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        rc = ll.main(argv)
    lines = buf.getvalue().splitlines()
    return rc, [l for l in lines if not l.startswith('@ ')], [json.loads(l[2:]) for l in lines if l.startswith('@ ')]


def las(points=10, version=(1, 2), size=400, chunked=True, table=None, magic=b'LASF'):
    hs = 375 if version >= (1, 4) else 227
    off = hs + 54 + 34
    size = max(size, off + 16)
    b = bytearray(size)
    b[0:4] = magic
    b[24], b[25] = version
    struct.pack_into('<HII', b, 94, hs, off, 1)
    struct.pack_into('<BHI', b, 104, 0x81, 28, points if version < (1, 4) else 0)
    if version >= (1, 4):
        struct.pack_into('<Q', b, 247, points)
    b[hs + 2:hs + 16] = b'laszip encoded'
    struct.pack_into('<HH', b, hs + 18, 22204, 34)
    struct.pack_into('<H', b, hs + 54, 2 if chunked else 1)
    struct.pack_into('<q', b, off, size - 8 if table is None else table)
    return bytes(b)


tmp = tempfile.mkdtemp(prefix='flex-lidar-local-')
O = (-100.5678, 45.1234)

# -- the area test ---------------------------------------------------------------------------------------------
sq = [[0, 0], [2, 0], [2, 2], [0, 2]]
tri = [[0, 0], [4, 0], [0, 4]]
check('area: a box inside, a box around, a crossing box and a far box', ll.ring_meets_box(sq, [0.5, 0.5, 1, 1]) and ll.ring_meets_box(sq, [-1, -1, 3, 3])
      and ll.ring_meets_box(sq, [1.5, -1, 1.7, 3]) and not ll.ring_meets_box(sq, [5, 5, 6, 6]))
check('area: a box in the outline\'s box but outside the outline is out', not ll.ring_meets_box(tri, [3, 3, 3.9, 3.9]) and ll.ring_meets_box(tri, [1.5, 1.5, 3, 3]))
check('area: a closed ring is opened, bad corners dropped', ll.clean_ring([[0, 0], [1, 0], 'x', [500, 0], [1, 1], [0, 0]]) == [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]])

# -- the header check ------------------------------------------------------------------------------------------
def info(name, data):
    p = os.path.join(tmp, name)
    with open(p, 'wb') as f:
        f.write(data)
    return ll.las_info(p)

i = info('good.laz', las(1234))
check('header: a good file, its point count and version', i['ok'] and i['points'] == 1234 and i['version'] == '1.2' and i['laz'], i)
i = info('v14.laz', las(5000000000, version=(1, 4)))
check('header: LAS 1.4 reads the 64-bit count', i['ok'] and i['points'] == 5000000000, i)
i = info('cut.laz', las(50, size=4000)[:2000])
check('header: a file cut short is caught by its chunk table', not i['ok'] and 'cut short' in i['reason'], i)
i = info('pointwise.laz', las(50, size=4000, chunked=False)[:2000])
check('header: ... but a file without a chunk table is not accused', i['ok'], i)
check('header: no points / not LAS / empty / missing', not info('zero.laz', las(0))['ok'] and 'LASF' in info('html.laz', b'<!DOCTYPE html>' + b' ' * 400)['reason']
      and info('empty.laz', b'')['reason'] == 'empty' and ll.las_info(os.path.join(tmp, 'nope.laz'))['reason'] == 'missing')
check('header: cut inside the header', not info('short.laz', las(5)[:100])['ok'])

# -- the made-up USGS ------------------------------------------------------------------------------------------
fake = subprocess.Popen(['node', os.path.join(HERE, 'lidar_fake_usgs.js')], stdout=subprocess.PIPE)
port = json.loads(fake.stdout.readline())['port']
BASE = 'http://127.0.0.1:%d' % port
os.environ['FLEX_USGS_INDEX_URL'] = BASE + '/index/query'
os.environ['FLEX_TNM_URL'] = BASE + '/tnm/products'
os.environ['FLEX_TNM_PAGE'] = '2'


def ctl(patch=None):
    req = urllib.request.Request(BASE + '/_ctl', data=json.dumps(patch).encode() if patch is not None else None, method='POST' if patch is not None else 'GET')
    return json.loads(urllib.request.urlopen(req).read())


try:
    # ---- find ----
    def find(ring, name='found.json'):
        with open(os.path.join(tmp, 'area.json'), 'w') as f:
            json.dump({'ring': ring}, f)
        out = os.path.join(tmp, name)
        if os.path.exists(out):
            os.remove(out)
        rc, lines, ev = run(['find', '--area', os.path.join(tmp, 'area.json'), '--out', out])
        return rc, lines, (json.load(open(out)) if os.path.exists(out) else None)

    box = [[O[0] - 0.002, O[1] - 0.002], [O[0] + 0.018, O[1] - 0.002], [O[0] + 0.018, O[1] + 0.018], [O[0] - 0.002, O[1] + 0.018]]
    ctl({'failTnm': 2, 'failIndex': 1, 'indexPage': 2})
    rc, lines, res = find(box)
    h = ctl()['hits']
    check('find: works after a 503 from each service (retried)', rc == 0 and res and res['ok'], lines[-3:])
    check('find: the index is paged (2 + 1 work units) and the catalogue too (6 tiles, 2 a page)', res['counts']['work_units'] == 3 and res['counts']['tiles_listed'] == 6 and h['index'] == 3 and h['tnm'] == 5, (res['counts'], h))
    g = {x['workunit']: x for x in res['groups']}
    a, old, other = g.get('XX_Example_A_2020'), g.get('XX_Old_2006'), g.get('XX_Other_B_2015')
    check('find: three groups, each with project, work unit, year and quality level', len(res['groups']) == 3 and a and a['project'] == 'XX_Example_2020' and a['year'] == 2020 and a['ql'] == 'QL 2', [(x['project'], x['workunit'], x['year'], x['ql']) for x in res['groups']])
    check('find: the tiles of a group with count and size', a['count'] == 4 and a['bytes'] == 900000 and all(f['url'].startswith(BASE) and f['bbox'] for f in a['files']), a)
    check('find: an older project under /legacy/ is matched by its link, not called "legacy"', old and old['project'] == 'XX_Old_2006_Legacy_Data' and old['count'] == 2 and old['year'] == 2006, old)
    check('find: a work unit without tiles comes from its file list, marked whole project, sizes unknown', other and other['whole'] and other['source'] == 'file list' and other['count'] == 3 and other['bytes'] == 0 and h['manifest'] == 1, other)
    check('find: ... and the warning says so', any('whole project' in w for w in res['warnings']), res['warnings'])
    check('find: group keys are short and differ', len({x['key'] for x in res['groups']}) == 3 and all(len(x['key']) == 11 for x in res['groups']))

    # a triangle whose box holds all four example tiles but whose outline misses the far one (a4)
    tri = [[O[0] - 0.002, O[1] - 0.002], [O[0] + 0.0185, O[1] - 0.002], [O[0] - 0.002, O[1] + 0.0185]]
    rc, lines, res = find(tri)
    a = [x for x in res['groups'] if x['workunit'] == 'XX_Example_A_2020'][0]
    check('find: a tile inside the outline\'s box but outside the outline is left out', a['count'] == 3 and not any(f['name'].endswith('a4.laz') for f in a['files']) and res['counts']['tiles_outside'] == 1, [f['name'] for f in a['files']])

    ctl({'indexDown': True})
    rc, lines, res = find(box)
    check('find: the index down: tiles still found, named from their links, with a warning', rc == 0 and len(res['groups']) == 2 and any('elevation index did not answer' in w for w in res['warnings'])
          and {x['workunit'] for x in res['groups']} == {'XX_Example_A_2020', 'XX_Old_2006'}, res and res['warnings'])
    ctl({'indexDown': False, 'tnmDown': True})
    rc, lines, res = find(box)
    check('find: the catalogue down: whole projects from their file lists, with a warning', rc == 0 and len(res['groups']) == 1 and res['groups'][0]['whole'] and any('National Map did not answer' in w for w in res['warnings']), res)
    ctl({'indexDown': True})
    rc, lines, res = find(box)
    check('find: both down: a plain error, no result', rc == 1 and res is None and lines[-1].startswith('! USGS did not answer'), lines[-2:])
    ctl({'indexDown': False, 'tnmDown': False})
    rc, lines, res = find([[0, 0], [1, 1]])
    check('find: an area of two corners is refused', rc == 3 and lines[-1].startswith('! '), lines)
    long_ring = [[O[0] + 0.01 + 0.012 * __import__('math').cos(k / 100 * 6.2832), O[1] + 0.01 + 0.012 * __import__('math').sin(k / 100 * 6.2832)] for k in range(100)]
    rc, lines, res = find(long_ring)
    check('find: an outline of 100 corners is asked by its box and still filtered', rc == 0 and len(res['groups']) == 3, lines[-2:])

    # ---- download ----
    rc, lines, res = find(box)
    files = [dict(f) for x in res['groups'] if not x['whole'] for f in x['files']]
    ds = os.path.join(tmp, 'lidar', 'd1')
    os.makedirs(ds)

    def job(extra=None, which=None, name='job.json'):
        j = {'dir': ds, 'lidar_dir': os.path.join(tmp, 'lidar'), 'files': which if which is not None else files, 'parallel': 3, 'limit_bytes': 10 ** 9, 'margin_bytes': 0}
        j.update(extra or {})
        p = os.path.join(tmp, name)
        with open(p, 'w') as f:
            json.dump(j, f)
        return p

    rc, lines, ev = run(['download', '--job', job({'limit_bytes': 500000})])
    check('download: refused before the first byte when it would pass the limit, with the numbers', rc == 3 and 'limit' in lines[-1] and lines[-1].startswith('! ') and not ctl()['hits']['get'] and not os.listdir(os.path.join(ds, 'laz')), lines[-1])
    sizes = {e['size'][0]: e['size'][1] for e in ev if 'size' in e}
    check('download: the real sizes were asked with HEAD (the catalogue said 400 000 for a 120 000 file)', sizes.get('USGS_LPC_XX_Old_2006_000001.laz') == 120000 and len(sizes) == 6, sizes)
    rc, lines, ev = run(['download', '--job', job({'margin_bytes': 10 ** 15})])
    check('download: refused when the disk would be left with less than the margin', rc == 3 and 'free' in lines[-1], lines[-1])

    a1, a2 = 'USGS_LPC_XX_Example_2020_a1.laz', 'USGS_LPC_XX_Example_2020_a2.laz'
    ctl({'tooFast': {a2: 7}, 'cut': {a1: 100000}})
    rc, lines, ev = run(['download', '--job', job()])
    h = ctl()['hits']
    got = sorted(os.listdir(os.path.join(ds, 'laz')))
    check('download: all six files arrive, none left as .part', rc == 0 and len(got) == 6 and not any(n.endswith('.part') for n in got), (rc, got, lines[-4:]))
    check('download: a 429 page is waited out (seven times here, more than an error is retried) and never kept', h['get'][a2] == 8 and ll.las_info(os.path.join(ds, 'laz', a2))['ok'], h['get'])
    check('download: a cut connection is continued with Range, the file is whole', h['range'].get(a1) == 1 and os.path.getsize(os.path.join(ds, 'laz', a1)) == 300000 and ll.las_info(os.path.join(ds, 'laz', a1))['points'] == 5000, h['range'])
    states = [e['f'] for e in ev if 'f' in e]
    prog = [e['p'] for e in ev if 'p' in e]
    check('download: events per file and progress in files and bytes', sum(1 for s in states if s[1] == 'done') == 6 and prog[-1]['done'] == 6 and prog[-1]['bytes'] == prog[-1]['total'] == 1120000 and prog[-1]['failed'] == 0, prog[-1])
    before = dict(ctl()['hits']['get'])
    rc, lines, ev = run(['download', '--job', job()])
    check('download: again: every file is skipped, nothing is fetched', rc == 0 and ctl()['hits']['get'] == before and any('already here' in l for l in lines), lines)

    # a second copy: stopped half way (a real process, a real signal), then finished
    ds2 = os.path.join(tmp, 'lidar', 'd2')
    os.makedirs(ds2)
    a3 = 'USGS_LPC_XX_Example_2020_a3.laz'
    ctl({'slow': {a3: 60}})
    two = [dict(f) for f in files if f['name'] in (a1, a3)]
    jp = job({'dir': ds2, 'parallel': 2}, which=two, name='job2.json')
    env = dict(os.environ, PYTHONUNBUFFERED='1')
    p = subprocess.Popen([sys.executable, os.path.join(HERE, '..', 'lidar_local.py'), 'download', '--job', jp], stdout=subprocess.PIPE, env=env, text=True)
    t0 = time.time()
    while time.time() - t0 < 20 and not os.path.exists(os.path.join(ds2, 'laz', a1)):
        time.sleep(0.05)
    time.sleep(0.3)
    p.send_signal(signal.SIGTERM)
    out = p.communicate(timeout=20)[0]
    part = os.path.join(ds2, 'laz', a3 + '.part')
    check('stop: exit code 4, the finished file stays, the other is a .part', p.returncode == 4 and os.path.exists(os.path.join(ds2, 'laz', a1)) and os.path.exists(part) and 0 < os.path.getsize(part) < 250000, (p.returncode, out[-300:]))
    ctl({'slow': {}})
    r0 = ctl()['hits']['range'].get(a3, 0)
    rc, lines, ev = run(['download', '--job', jp])
    check('stop: the next run continues the .part (Range) and finishes', rc == 0 and ctl()['hits']['range'].get(a3, 0) == r0 + 1 and os.path.getsize(os.path.join(ds2, 'laz', a3)) == 250000 and not os.path.exists(part), lines[-2:])
    os.rename(os.path.join(ds2, 'laz', a3), part)
    n0 = ctl()['hits']['get'][a3]
    rc, lines, ev = run(['download', '--job', jp])
    check('stop: a part that is already whole is renamed, not fetched again', rc == 0 and ctl()['hits']['get'][a3] == n0 and os.path.getsize(os.path.join(ds2, 'laz', a3)) == 250000, lines[-2:])
    ctl({'noRange': True, 'cut': {a3: 50000}})
    os.remove(os.path.join(ds2, 'laz', a3))
    rc, lines, ev = run(['download', '--job', jp])
    check('download: a server without Range: the file is started over and is whole', rc == 0 and ll.las_info(os.path.join(ds2, 'laz', a3))['ok'] and os.path.getsize(os.path.join(ds2, 'laz', a3)) == 250000, lines[-3:])
    ctl({'noRange': False})

    # a file that never comes
    ds3 = os.path.join(tmp, 'lidar', 'd3')
    os.makedirs(ds3)
    ctl({'junk': {a2: True}})
    rc, lines, ev = run(['download', '--job', job({'dir': ds3}, which=[dict(f) for f in files if f['name'] in (a1, a2)], name='job3.json')])
    check('download: a file the server never sends: exit 2, named, the good one kept, no junk left', rc == 2 and a2 in lines[-1] and os.listdir(os.path.join(ds3, 'laz')) == [a1], (rc, lines[-2:], os.listdir(os.path.join(ds3, 'laz'))))
    ctl({'junk': {}})
    check('download: only web addresses', run(['download', '--job', job({'dir': ds3}, which=[{'name': 'x.laz', 'url': 'file:///etc/hostname', 'size': 0}], name='job4.json')])[0] == 2 and not os.path.exists(os.path.join(ds3, 'laz', 'x.laz')))

    # ---- check ----
    for f in files:
        f['size'], f['exact'] = os.path.getsize(os.path.join(ds, 'laz', f['name'])), True
    rc, lines, ev = run(['check', '--job', job({'fix': False})])
    cs = [e['c'] for e in ev if 'c' in e]
    check('check: six good files, their points counted', rc == 0 and len(cs) == 6 and all(c['ok'] for c in cs) and sum(c['points'] for c in cs) == 5000 + 4000 + 4500 + 3000 + 2000 + 1500, cs)
    p1 = os.path.join(ds, 'laz', a1)
    whole = open(p1, 'rb').read()
    open(p1, 'wb').write(whole[:150000])
    rc, lines, ev = run(['check', '--job', job({'fix': False})])
    cs = {e['c']['name']: e['c'] for e in ev if 'c' in e}
    check('check: a cut file is caught (size), the others pass, exit 2', rc == 2 and not cs[a1]['ok'] and 'expected 300000' in cs[a1]['reason'] and sum(1 for c in cs.values() if c['ok']) == 5 and a1 in lines[-1], cs[a1])
    for f in files:
        if f['name'] == a1:
            f['exact'] = False
    rc, lines, ev = run(['check', '--job', job({'fix': False})])
    check('check: ... also when its size was never known (the chunk table)', rc == 2 and 'cut short' in [e['c'] for e in ev if 'c' in e and e['c']['name'] == a1][0]['reason'])
    n0 = ctl()['hits']['get'][a1]
    rc, lines, ev = run(['check', '--job', job({'fix': True})])
    check('check: with fix the bad file is downloaded again once and then passes', rc == 0 and ctl()['hits']['get'][a1] == n0 + 1 and open(p1, 'rb').read() == whole, lines[-3:])
    open(p1, 'wb').write(b'<html>')
    ctl({'junk': {a1: True}})
    rc, lines, ev = run(['check', '--job', job({'fix': True})])
    check('check: a file that stays bad is reported, exit 2', rc == 2 and a1 in lines[-1] and lines[-1].startswith('! '), lines[-2:])
    ctl({'junk': {}})
finally:
    fake.kill()
    shutil.rmtree(tmp, ignore_errors=True)

print('%d passed, %d failed' % (passes, fails))
sys.exit(1 if fails else 0)
