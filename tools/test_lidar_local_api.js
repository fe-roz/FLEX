// lidar_local_api.js (Local LiDAR: /api/lidar-local/*) with a made-up USGS (tools/lidar_fake_usgs.js), the real lidar_local.py
// under python3 and a stand-in for Entwine (tools/fake_entwine.js). No network. Pins down: where Entwine is looked for; the
// whole chain find → copy → download → check → build → Ready with every step in the Jobs list (jobs_api.js, kind "lidar");
// the served cloud (types, Range, HEAD, CORS) and that nothing outside a copy's ept folder can be read; Delete removes one
// copy and nothing else; the limit refusal; pause and go on; one download at a time, the next waits and can be cancelled;
// a cut file caught by Check and fetched again; a failed, an empty, a hanging (cancelled, children too) build and a build
// from scratch after a failed one; no Entwine = everything but Build; what a restart leaves; the settings.
// Run: node tools/test_lidar_local_api.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), url = require('url');
const api = require('../lidar_local_api');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) { pass++; console.log('ok   ' + l); } else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 600) : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await f(); if (v) return v; await sleep(60); } return null; };

// ── pure: where Entwine is ──
{
  const R = api.resolveEntwine, has = list => f => list.includes(f);
  let r = R({ env: { FLEX_ENTWINE: '/opt/x/entwine', PATH: '/usr/bin' }, platform: 'linux', exists: has(['/opt/x/entwine', '/usr/bin/entwine']) });
  ok('entwine: FLEX_ENTWINE wins', r.path === '/opt/x/entwine' && r.how === 'FLEX_ENTWINE', r);
  r = R({ env: { FLEX_ENTWINE: '/opt/x/entwine', PATH: '/usr/bin' }, platform: 'linux', exists: has(['/usr/bin/entwine']) });
  ok('entwine: a FLEX_ENTWINE that is not there is said, not replaced by another one', r.path === null && /not there/.test(r.hint), r);
  r = R({ env: { PATH: '/a:/usr/local/bin:/b' }, platform: 'linux', exists: has(['/usr/local/bin/entwine']) });
  ok('entwine: on PATH', r.path === '/usr/local/bin/entwine' && r.how === 'PATH' && r.looked.length === 2, r);
  r = R({ env: { Path: 'C:\\a;C:\\tools' }, platform: 'win32', exists: has(['C:\\tools\\entwine.exe']) });
  ok('entwine: on PATH on Windows (entwine.exe, ";")', r.path === 'C:\\tools\\entwine.exe' && r.how === 'PATH', r);
  r = R({ env: { PATH: '/usr/bin' }, platform: 'linux', python: '/opt/envs/pdal/bin/python', exists: has(['/opt/envs/pdal/bin/entwine']) });
  ok('entwine: beside the Python that has PDAL', r.path === '/opt/envs/pdal/bin/entwine' && r.how === 'python', r);
  r = R({ env: { PATH: '' }, platform: 'win32', python: 'C:\\envs\\pdal\\python.exe', exists: has(['C:\\envs\\pdal\\Library\\bin\\entwine.exe']) });
  ok('entwine: Windows: <env>\\Library\\bin', r.path === 'C:\\envs\\pdal\\Library\\bin\\entwine.exe' && r.how === 'python', r);
  r = R({ env: { PATH: '' }, platform: 'win32', python: 'C:\\envs\\pdal\\python.exe', exists: has(['C:\\envs\\pdal\\Scripts\\entwine.exe']) });
  ok('entwine: Windows: <env>\\Scripts', r.path === 'C:\\envs\\pdal\\Scripts\\entwine.exe', r);
  r = R({ env: { PATH: '/usr/bin' }, platform: 'linux', python: 'python3', exists: () => false });
  ok('entwine: nowhere: null, and it says where it looked', r.path === null && r.looked.join() === '/usr/bin/entwine', r);
  let e = api.toolEnv('/opt/envs/e/bin/entwine', { env: { PATH: '/usr/bin' }, platform: 'linux', exists: f => f === '/opt/envs/e/share/proj/proj.db' || f === '/opt/envs/e/share/gdal' });
  ok('tool env: a conda program gets its projection data', e.PROJ_DATA === '/opt/envs/e/share/proj' && e.PROJ_LIB === e.PROJ_DATA && e.GDAL_DATA === '/opt/envs/e/share/gdal' && e.PATH === '/usr/bin', e);
  e = api.toolEnv('/opt/envs/e/bin/entwine', { env: { PROJ_DATA: '/mine' }, platform: 'linux', exists: () => true });
  ok('tool env: a PROJ_DATA already set is kept', e.PROJ_DATA === '/mine' && !e.PROJ_LIB, e);
  e = api.toolEnv('C:\\envs\\e\\Library\\bin\\entwine.exe', { env: { Path: 'C:\\w' }, platform: 'win32', exists: f => f === 'C:\\envs\\e\\Library\\share\\proj\\proj.db' });
  ok('tool env: Windows: Library\\share\\proj, and its folder first on Path', e.PROJ_DATA === 'C:\\envs\\e\\Library\\share\\proj' && e.Path === 'C:\\envs\\e\\Library\\bin;C:\\w' && !('PATH' in e), e);
  const st = {};
  ok('entwine output: a percent line, the scan lines, the Done lines', api.entwinePct(' 0:10 - 42% - 1,000 - 3(3)M/h', {}) === 42 && api.entwinePct('1/4: a.laz', st) === 3 && api.entwinePct('\tDone 0', st) === 31 && api.entwinePct('\tDone 1', st) === 52 && api.entwinePct('Joining', st) === null && api.entwinePct('99.9%', {}) === 94);
  const P = api.parseRange;
  ok('range: a-b, a-, -n, past the end, nonsense', JSON.stringify([P('bytes=0-9', 100), P('bytes=90-', 100), P('bytes=-10', 100), P('bytes=50-500', 100)]) === '[{"start":0,"end":9},{"start":90,"end":99},{"start":90,"end":99},{"start":50,"end":99}]'
    && P('bytes=100-', 100) === 'bad' && P('bytes=9-2', 100) === 'bad' && P('items=1-2', 100) === 'bad' && P(undefined, 100) === null);
  ok('download line', api.downloadLine({ files: 12, done: 3, failed: 0, bytes: 45e6, total: 120e6, speed: 5.2e6, eta: 14 }) === '[3/12] 45 MB of 120 MB, 5 MB/s, about 14 s left');
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-lidar-api-'));
  const fake = await require('./lidar_fake_usgs').start();
  const stateFile = path.join(tmp, 'entwine-state.json');
  const setTool = o => fs.writeFileSync(stateFile, JSON.stringify(o));
  setTool({ mode: 'ok' });
  const baseEnv = Object.assign({}, process.env, { FLEX_USGS_INDEX_URL: fake.indexUrl, FLEX_TNM_URL: fake.tnmUrl, FLEX_LIDAR_RETRY_S: '0.05', FLEX_ENTWINE: path.join(__dirname, 'fake_entwine.js'),
    FAKE_ENTWINE_STATE: stateFile, FLEX_LIDAR_LIMIT_GB: '1', FLEX_LIDAR_MARGIN_GB: '0' });
  delete baseEnv.FLEX_LIDAR_PARALLEL;
  const servers = [];
  /** An API on its own folder behind a server that hands paths over the way server.js does. */
  const make = async (dir, env, python) => {
    const L = api({ python: python || 'python3', script: path.join(__dirname, '..', 'lidar_local.py'), dir, env: Object.assign({}, baseEnv, env || {}) });
    const J = require('../jobs_api')({ sources: { lidar: { jobs: L.jobs, pct: L.pctOf } } });
    const srv = http.createServer((req, res) => {
      const u = url.parse(req.url, true); let p; try { p = decodeURIComponent(u.pathname); } catch (_) { res.writeHead(400); return res.end(); }
      if (!path.join(tmp, p).startsWith(tmp)) p = '/';                                  // server.js sanitizePath
      if (p.startsWith('/api/lidar-local/')) return L.handle(req, res, p.slice('/api/lidar-local/'.length), u.query);
      if (p === '/api/jobs' || p.startsWith('/api/jobs/')) { if (!J.handle(req, res, p.slice('/api/jobs'.length).replace(/^\//, ''))) { res.writeHead(404); res.end(); } return; }
      res.writeHead(404); res.end('static');
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    servers.push(srv);
    const call = (method, p, body, headers) => new Promise(r => { const q = http.request({ host: '127.0.0.1', port: srv.address().port, path: p, method, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) }, x => { const b = []; x.on('data', d => b.push(d)); x.on('end', () => { const buf = Buffer.concat(b), s = buf.toString(); let j = null; try { j = JSON.parse(s); } catch (_) {} r({ status: x.statusCode, json: j, text: s, buf, headers: x.headers }); }); }); q.end(body ? JSON.stringify(body) : undefined); });
    const A = (m, p, b, h) => call(m, '/api/lidar-local/' + p, b, h);
    const ds = async id => (await A('GET', 'datasets/' + id)).json.dataset;
    const settle = (id, ms) => until(async () => { const d = await ds(id); return d && !d.job ? d : null; }, ms);
    const findAll = async ring => { const s = await A('POST', 'find', { ring }); return until(async () => { const r = await A('GET', 'find/' + s.json.jobId); return r.json.status !== 'running' ? Object.assign(r.json, { jobId: s.json.jobId }) : null; }); };
    const jobsList = async () => (await call('GET', '/api/jobs')).json.jobs;
    return { L, call, A, ds, settle, findAll, jobsList, dir };
  };
  const O = fake.origin, box = [[O[0] - 0.002, O[1] - 0.002], [O[0] + 0.018, O[1] - 0.002], [O[0] + 0.018, O[1] + 0.018], [O[0] - 0.002, O[1] + 0.018], [O[0] - 0.002, O[1] - 0.002]];
  try {
    const root = path.join(tmp, 'lidar');
    const T = await make(root);
    // ── status, find ──
    let s = (await T.A('GET', 'status')).json;
    ok('status: the folder, the limit from the environment, free space, Entwine found', s.ok && s.dir === root && s.limit === 1e9 && s.used === 0 && (s.free === null || s.free > 0) && s.entwine.found && s.entwine.how === 'FLEX_ENTWINE' && s.parallel === 4, s);
    ok('find: no area / two corners are refused', (await T.A('POST', 'find', {})).status === 400 && (await T.A('POST', 'find', { ring: [[1, 1], [2, 2]] })).status === 400);
    const F = await T.findAll(box);
    ok('find: a job, then the groups with counts and sizes', F && F.status === 'done' && F.result.groups.length === 3 && F.result.groups[0].count === 4 && F.result.groups[0].bytes === 900000, F && (F.error || F.result.groups.map(g => [g.name, g.count])));
    const key = w => F.result.groups.find(g => g.workunit === w).key;
    ok('find: an unknown search is 404', (await T.A('GET', 'find/nope')).status === 404);

    // ── a copy, the whole chain ──
    ok('copy: needs a search and at least one group', (await T.A('POST', 'datasets', { name: 'x', find: 'nope', groups: ['g1'] })).status === 400 && (await T.A('POST', 'datasets', { name: 'x', find: F.jobId, groups: [] })).status === 400);
    setTool({ mode: 'ok', ms: 30 });
    let c = await T.A('POST', 'datasets', { name: '  Cave Ridge\n LiDAR ', find: F.jobId, groups: [key('XX_Example_A_2020'), key('XX_Old_2006'), 'bogus'], auto: true, start: true });
    const id = c.json.id;
    ok('copy: made, named, its download queued at once', c.status === 200 && /^l[a-z0-9]+$/.test(id) && c.json.dataset.name === 'Cave Ridge  LiDAR' && c.json.dataset.files.total === 6 && ['Queued', 'Downloading'].includes(c.json.dataset.state) && !!c.json.jobId, c.json);
    const seen = new Set();
    let d = await until(async () => { const x = await T.ds(id); seen.add(x.state); return x.state === 'Ready' || x.state === 'Error' ? x : null; }, 40000);
    ok('chain: download, then check, then build, to Ready', d && d.state === 'Ready' && seen.has('Downloading') && seen.has('Building'), [...seen].concat(d && d.error));
    ok('chain: six files here and checked, sizes real, points from the build', d.files.done === 6 && d.files.bad === 0 && d.bytes.expected === 1120000 && d.bytes.exact && d.bytes.laz === 1120000 && d.bytes.ept > 0 && d.checked.ok === 6 && d.checked.points === 20000 && d.points === 6000 && d.ept.srs, d);
    ok('chain: what can be done now', d.can.load && d.can.build && d.can.check && d.can.delete && !d.can.download && !d.can.pause && d.eptUrl === '/api/lidar-local/ept/' + id + '/ept.json', d.can);
    const onDisk = JSON.parse(fs.readFileSync(path.join(root, id, 'dataset.json'), 'utf8'));
    ok('storage: dataset.json, laz/, ept/ept.json, logs/', onDisk.id === id && onDisk.state === 'Ready' && onDisk.files.length === 6 && onDisk.groups.length === 2 && onDisk.ring.length === 4 && fs.readdirSync(path.join(root, id, 'laz')).length === 6
      && fs.existsSync(path.join(root, id, 'ept', 'ept.json')) && fs.existsSync(path.join(root, id, 'logs', 'entwine.log')), Object.keys(onDisk));
    let jl = await T.jobsList();
    const kinds = jl.map(j => j.name.replace(/ “.*/, '')).sort();
    ok('jobs: every step is in the Jobs list, done', jl.length === 4 && jl.every(j => j.kind === 'lidar' && j.status === 'done' && j.progress === 100) && kinds.join('|') === 'Local LiDAR: build|Local LiDAR: check|Local LiDAR: download|Local LiDAR: find the USGS tiles', jl.map(j => [j.name, j.status]));
    const bj = jl.find(j => /build/.test(j.name)), lg = await T.call('GET', '/api/jobs/' + bj.id + '/log');
    ok('jobs: the build log through the Jobs route, and the log file through ours', /Entwine is building/.test(lg.text) && /Done 5/.test(lg.text) && /Adding 0/.test((await T.A('GET', 'datasets/' + id + '/log?which=entwine')).text), lg.text.slice(0, 200));
    const list = (await T.A('GET', 'datasets')).json.datasets;
    ok('list: the copy with its sizes, no file list', list.length === 1 && list[0].id === id && list[0].bytes.disk === list[0].bytes.laz + list[0].bytes.ept && !list[0].fileList && (await T.ds(id)).fileList.length === 6);
    s = (await T.A('GET', 'status')).json;
    ok('status: used space counts the copy', s.used >= 1120000, s.used);

    // ── the served cloud ──
    let r = await T.A('GET', 'ept/' + id + '/ept.json');
    ok('serve: ept.json as JSON, with CORS and Accept-Ranges', r.status === 200 && r.json.points === 6000 && /application\/json/.test(r.headers['content-type']) && r.headers['access-control-allow-origin'] === '*' && r.headers['accept-ranges'] === 'bytes', r.headers);
    r = await T.A('GET', 'ept/' + id + '/ept-data/0-0-0-0.laz');
    ok('serve: a data file as bytes', r.status === 200 && r.buf.length === 4096 && r.headers['content-type'] === 'application/octet-stream' && +r.headers['content-length'] === 4096);
    r = await T.A('GET', 'ept/' + id + '/ept-data/0-0-0-0.laz', null, { Range: 'bytes=10-19' });
    ok('serve: Range a-b', r.status === 206 && r.buf.length === 10 && r.headers['content-range'] === 'bytes 10-19/4096', r.headers);
    r = await T.A('GET', 'ept/' + id + '/ept-data/0-0-0-0.laz', null, { Range: 'bytes=-96' });
    ok('serve: Range -n and a-', r.status === 206 && r.buf.length === 96 && r.headers['content-range'] === 'bytes 4000-4095/4096' && (await T.A('GET', 'ept/' + id + '/ept-data/0-0-0-0.laz', null, { Range: 'bytes=4090-' })).buf.length === 6);
    r = await T.A('GET', 'ept/' + id + '/ept-data/0-0-0-0.laz', null, { Range: 'bytes=5000-' });
    ok('serve: a Range past the end is 416', r.status === 416 && r.headers['content-range'] === 'bytes */4096');
    r = await T.A('HEAD', 'ept/' + id + '/ept.json');
    ok('serve: HEAD, and OPTIONS for another origin', r.status === 200 && r.buf.length === 0 && +r.headers['content-length'] > 50 && (await T.A('OPTIONS', 'ept/' + id + '/ept.json')).status === 204);
    fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(root, id, 'ept', 'link.txt'));
    const esc = ['ept/' + id + '/../dataset.json', 'ept/' + id + '/..%2Fdataset.json', 'ept/' + id + '/%2e%2e/dataset.json', 'ept/' + id + '/ept-data/../../laz/' + onDisk.files[0].name, 'ept/' + id + '/..%5Cdataset.json',
      'ept/' + id + '/' + encodeURIComponent(path.join(tmp, 'secret.txt')), 'ept/' + id + '/..%2F..%2F..%2Fsecret.txt', 'ept/' + id + '/link.txt', 'ept/' + id + '/', 'ept/' + id, 'ept/' + id + '/ept-data', 'ept/..%2F' + id + '/ept.json',
      'ept/_find/' + F.jobId + '/found.json', 'ept/nope/ept.json', 'ept/' + id + '/ept.json%00.txt', 'ept/' + id + '//ept.json'];
    const got = [];
    for (const e of esc) { const x = await T.A('GET', e); got.push(x.status + (/secret|"files"|LASF/.test(x.text) ? '!' : '')); }
    ok('serve: nothing outside the copy\'s ept folder (.., encoded, absolute, a link out, another folder)', got.every(g => g === '404' || g === '400'), esc.map((e, i) => got[i] + ' ' + e));

    // ── delete: one copy, nothing else ──
    fs.mkdirSync(path.join(root, 'plain')); fs.writeFileSync(path.join(root, 'plain', 'keep.txt'), 'x');
    const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'keep.txt'), 'x');
    const tries = ['datasets/plain/delete', 'datasets/_find/delete', 'datasets/..%2Foutside/delete', 'datasets/..%2F..%2Foutside/delete', 'datasets/%2E%2E/delete', 'datasets/' + encodeURIComponent(outside) + '/delete', 'datasets/' + id + '%2F..%2Fplain/delete', 'datasets//delete'];
    const dgot = [];
    for (const e of tries) dgot.push((await T.A('POST', e, {})).status);
    ok('delete: a folder without dataset.json, the search folder, paths out: all refused, all still there', dgot.every(x => x === 404 || x === 400) && fs.existsSync(path.join(root, 'plain', 'keep.txt')) && fs.existsSync(path.join(outside, 'keep.txt')) && fs.existsSync(path.join(root, '_find')) && fs.existsSync(path.join(root, id, 'dataset.json')), dgot);
    // a "copy" that is a link to a folder elsewhere (seen by a fresh server): never removed
    fs.writeFileSync(path.join(outside, 'dataset.json'), JSON.stringify({ id: 'lnk', name: 'Link', files: [], state: 'NotStarted' }));
    fs.symlinkSync(outside, path.join(root, 'lnk'));
    const T2 = await make(root);
    r = await T2.A('POST', 'datasets/lnk/delete', {});
    ok('delete: a copy that is a link to somewhere else is refused and untouched', r.status === 400 && fs.existsSync(path.join(outside, 'keep.txt')) && fs.existsSync(path.join(outside, 'dataset.json')), r.json);
    fs.unlinkSync(path.join(root, 'lnk'));

    // ── pause and go on; one download at a time ──
    const a3 = 'USGS_LPC_XX_Example_2020_a3.laz';
    fake.config.slow = { [a3]: 150 };
    c = await T.A('POST', 'datasets', { name: 'Second', find: F.jobId, groups: [key('XX_Example_A_2020')], auto: false, start: true });
    const id2 = c.json.id;
    c = await T.A('POST', 'datasets', { name: 'Third', find: F.jobId, groups: [key('XX_Old_2006')], auto: false, start: true });
    const id3 = c.json.id;
    d = await T.ds(id3);
    ok('queue: a second download waits its turn', d.state === 'Queued' && d.job && d.job.waiting && d.can.cancel && !d.can.download, d);
    ok('queue: a busy copy takes no second job and cannot be deleted', (await T.A('POST', 'datasets/' + id3 + '/check', {})).status === 409 && (await T.A('POST', 'datasets/' + id3 + '/delete', {})).status === 409 && (await T.A('POST', 'datasets/' + id2 + '/download', {})).status === 409);
    jl = await T.jobsList();
    const wj = jl.find(j => /Third/.test(j.name));
    ok('queue: the waiting job is in the Jobs list and can be cancelled there', wj && wj.status === 'running' && wj.cancellable && /Waiting/.test(wj.message) && (await T.call('POST', '/api/jobs/' + wj.id + '/cancel')).status === 200, wj);
    d = await T.settle(id3);
    ok('queue: cancelled while waiting: back to not started, nothing fetched', d.state === 'NotStarted' && d.files.done === 0 && (await T.jobsList()).find(j => j.id === wj.id).status === 'cancelled', d);
    await until(async () => { const x = await T.ds(id2); return x.files.done >= 3 && x.job && x.job.info && x.job.info.bytes > 650000 && fs.existsSync(path.join(root, id2, 'laz', a3 + '.part')) ? x : null; });
    d = await T.ds(id2);
    ok('progress: files, bytes, a line with the count while it runs', d.state === 'Downloading' && d.job.kind === 'download' && d.job.info.files === 4 && d.job.info.total === 900000 && /^\[\d\/4\] /.test(d.job.message) && d.can.pause, d.job);
    r = await T.A('POST', 'datasets/' + id2 + '/pause', {});
    d = await T.settle(id2);
    ok('pause: Paused, the finished files kept, the unfinished one a .part', r.status === 200 && d.state === 'Paused' && d.files.done === 3 && d.can.download && fs.existsSync(path.join(root, id2, 'laz', a3 + '.part')), d);
    ok('pause: its job reads cancelled in the Jobs list', (await T.jobsList()).find(j => /download “Second”/.test(j.name)).status === 'cancelled');
    fake.config.slow = {};
    const r0 = fake.hits.range[a3] || 0, g0 = fake.hits.get['USGS_LPC_XX_Example_2020_a1.laz'];
    await T.A('POST', 'datasets/' + id2 + '/download', {});
    d = await T.settle(id2);
    ok('go on: only the missing file is fetched, continued with Range; Downloaded, no check or build without the tick', d.state === 'Downloaded' && d.files.done === 4 && (fake.hits.range[a3] || 0) === r0 + 1 && fake.hits.get['USGS_LPC_XX_Example_2020_a1.laz'] === g0 && !d.checked && !d.ept, d);
    ok('go on: with every file here Download says so', (await T.A('POST', 'datasets/' + id2 + '/download', {})).status === 409);

    // ── a cut file ──
    const f1 = path.join(root, id2, 'laz', 'USGS_LPC_XX_Example_2020_a1.laz'), whole = fs.readFileSync(f1);
    fs.writeFileSync(f1, whole.subarray(0, 100000));
    await T.A('POST', 'datasets/' + id2 + '/check', { fix: false });
    d = await T.settle(id2);
    ok('check: a cut file is caught: Incomplete, one bad file, the reason kept', d.state === 'Incomplete' && d.files.bad === 1 && d.checked.bad === 1 && /not good/.test(d.error) && d.can.download && /size|cut short/.test((await T.ds(id2)).fileList.find(f => f.state === 'error').error), d);
    await T.A('POST', 'datasets/' + id2 + '/check', {});
    d = await T.settle(id2);
    ok('check: with the fix the bad file is fetched again once and passes', d.state === 'Downloaded' && d.files.done === 4 && d.checked.bad === 0 && fs.readFileSync(f1).equals(whole), d);
    // same size, wrong content: only Check sees it, Download then fetches it again
    fs.writeFileSync(f1, Buffer.alloc(whole.length, 60));
    await T.A('POST', 'datasets/' + id2 + '/check', { fix: false }); d = await T.settle(id2);
    const n1 = fake.hits.get['USGS_LPC_XX_Example_2020_a1.laz'];
    await T.A('POST', 'datasets/' + id2 + '/download', {}); d = await T.settle(id2);
    ok('check: a file of the right size but not LAS is bad, and Download replaces it', d.state === 'Downloaded' && fake.hits.get['USGS_LPC_XX_Example_2020_a1.laz'] === n1 + 1 && fs.readFileSync(f1).equals(whole), d);

    // ── builds that go wrong ──
    ok('build: refused before every file is here', (await T.A('POST', 'datasets/' + id3 + '/build', {})).status === 409);
    setTool({ mode: 'fail' });
    await T.A('POST', 'datasets/' + id2 + '/build', {}); d = await T.settle(id2);
    ok('build: a failed build: Error with Entwine\'s last words, no ept.json, Build still offered', d.state === 'Error' && /Unable to read/.test(d.error) && /exit 1/.test(d.error) && !d.eptUrl && d.can.build && !d.can.load && !fs.existsSync(path.join(root, id2, 'ept', 'ept.json')) && fs.readFileSync(path.join(root, id2, 'ept', 'ept-data', '0-0-0-0.laz'), 'utf8') === 'half', d);
    setTool({ mode: 'nothing' });
    await T.A('POST', 'datasets/' + id2 + '/build', {}); d = await T.settle(id2);
    ok('build: Entwine ending well without an ept.json is not Ready', d.state === 'Error' && /no ept\.json/.test(d.error), d);
    const pidFile = path.join(tmp, 'pids.json');
    setTool({ mode: 'hang', pidFile });
    await T.A('POST', 'datasets/' + id2 + '/build', {});
    await until(() => fs.existsSync(pidFile));
    const pids = JSON.parse(fs.readFileSync(pidFile, 'utf8')), alive = p => { try { process.kill(p, 0); return true; } catch (_) { return false; } };
    d = await T.ds(id2);
    const bj2 = (await T.jobsList()).find(j => /build “Second”/.test(j.name) && j.status === 'running');
    ok('build: while it runs: Building, in the Jobs list, cancellable', d.state === 'Building' && bj2 && bj2.cancellable && alive(pids.pid) && alive(pids.child), d.job);
    await T.call('POST', '/api/jobs/' + bj2.id + '/cancel');
    d = await T.settle(id2);
    const dead = await until(() => !alive(pids.pid) && !alive(pids.child), 8000);
    ok('build: Cancel stops Entwine and what it started; the copy is Downloaded again', d.state === 'Downloaded' && !d.error && !!dead && (await T.jobsList()).find(j => j.id === bj2.id).status === 'cancelled', { d: d.state, alive: [alive(pids.pid), alive(pids.child)] });
    const log = path.join(tmp, 'entwine-args.jsonl');
    setTool({ mode: 'ok', percent: true, srs: false, log });
    await T.A('POST', 'datasets/' + id2 + '/build', {}); d = await T.settle(id2);
    const run1 = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').pop());
    ok('build: after a failed one it starts from scratch and is Ready', d.state === 'Ready' && d.ept.points === 4000 && fs.readFileSync(path.join(root, id2, 'ept', 'ept-data', '0-0-0-0.laz')).length === 4096, d);
    ok('build: Entwine got build -i <laz> -o <ept> -t <threads>, no shell', run1.args[0] === 'build' && run1.args[1] === '-i' && run1.args[2] === path.join(root, id2, 'laz') && run1.args[3] === '-o' && run1.args[4] === path.join(root, id2, 'ept') && run1.args[5] === '-t' && +run1.args[6] >= 1 && run1.args.length === 7 && run1.files === 4, run1);
    ok('build: a cloud without a coordinate system is Ready with a warning', /coordinate system/.test(d.error) && !d.ept.srs && d.can.load, d.error);

    // ── delete ──
    r = await T.A('POST', 'datasets/' + id3 + '/delete', {});
    ok('delete: the copy\'s folder goes, the others stay', r.status === 200 && !fs.existsSync(path.join(root, id3)) && fs.existsSync(path.join(root, id, 'ept', 'ept.json')) && fs.existsSync(path.join(root, id2, 'dataset.json')) && (await T.A('GET', 'datasets')).json.datasets.length === 2 && (await T.A('GET', 'datasets/' + id3)).status === 404);

    // ── settings ──
    r = await T.A('POST', 'settings', { limitGb: 0.5, parallel: 99, threads: 3, entwine: '/bin/sh' });
    ok('settings: limit, parallel (capped) and threads are kept; the program\'s path cannot be set from the page', r.json.limit === 5e8 && r.json.parallel === 16 && r.json.threads === 3 && r.json.entwine.path === baseEnv.FLEX_ENTWINE && JSON.stringify(Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))).sort()) === '["limitGb","parallel","threads"]', r.json);

    // ── the limit ──
    const rootL = path.join(tmp, 'lidar-limit');
    const TL = await make(rootL, { FLEX_LIDAR_LIMIT_GB: '0.0005' });
    const FL = await TL.findAll(box);
    c = await TL.A('POST', 'datasets', { name: 'Too big', find: FL.jobId, groups: [FL.result.groups[0].key], auto: true, start: true });
    const g1 = Object.assign({}, fake.hits.get);
    d = await TL.settle(c.json.id);
    ok('limit: 900 KB against a 500 KB limit is refused with the numbers, nothing fetched, nothing built', d.state === 'NotStarted' && /limit is 500 KB/.test(d.error) && /needs 900 KB/.test(d.error) && d.files.done === 0 && JSON.stringify(fake.hits.get) === JSON.stringify(g1) && d.can.download, d.error);
    jl = await TL.jobsList();
    ok('limit: the job failed with that reason', jl.find(j => /download/.test(j.name)).status === 'error' && /limit/.test(jl.find(j => /download/.test(j.name)).error), jl.map(j => [j.name, j.status, j.error]));
    const TM = await make(path.join(tmp, 'lidar-margin'), { FLEX_LIDAR_MARGIN_GB: '1000' });
    const FM = await TM.findAll(box);
    c = await TM.A('POST', 'datasets', { name: 'No room', find: FM.jobId, groups: [FM.result.groups[0].key], start: true });
    d = await TM.settle(c.json.id);
    ok('limit: refused when the disk would be left with less than the margin', (await TM.A('GET', 'status')).json.free === null || (d.state === 'NotStarted' && /free/.test(d.error)), d.error);

    // ── no Entwine; another Python ──
    const TN = await make(path.join(tmp, 'lidar-noentwine'), { FLEX_ENTWINE: '', PATH: '/usr/bin:/bin' }, '/nonexistent/bin/python');
    s = (await TN.A('GET', 'status')).json;
    ok('no Entwine: status says so, with how to set it', !s.entwine.found && /FLEX_ENTWINE/.test(s.entwine.hint), s.entwine);
    const FN = await TN.findAll(box);
    ok('python: the interpreter given is not there, the next one is used', FN && FN.status === 'done' && FN.result.groups.length === 3, FN && FN.error);
    c = await TN.A('POST', 'datasets', { name: 'No tool', find: FN.jobId, groups: [FN.result.groups[1].key], auto: true, start: true });
    d = await until(async () => { const x = await TN.ds(c.json.id); return !x.job && x.checked ? x : null; });
    ok('no Entwine: find, download and check work; the copy stays Downloaded and says how to set FLEX_ENTWINE', d && d.state === 'Downloaded' && d.files.done === 2 && d.checked.ok === 2 && /FLEX_ENTWINE/.test(d.error) && d.can.build, d);
    r = await TN.A('POST', 'datasets/' + c.json.id + '/build', {});
    ok('no Entwine: Build answers with the same help', r.status === 409 && /Set FLEX_ENTWINE to the path/.test(r.json.error), r.json);

    // ── a restart ──
    const rootR = path.join(tmp, 'lidar-restart');
    const mk = (rid, state, busy, nfiles) => {
      fs.mkdirSync(path.join(rootR, rid, 'laz'), { recursive: true });
      const names = ['a.laz', 'b.laz', 'c.laz'];
      names.slice(0, nfiles).forEach(n => fs.writeFileSync(path.join(rootR, rid, 'laz', n), fake.scene.tiles.length ? require('./lidar_fake_usgs').fakeLaz(10, 2000) : ''));
      fs.writeFileSync(path.join(rootR, rid, 'laz', 'c.laz.part'), 'part');
      fs.writeFileSync(path.join(rootR, rid, 'dataset.json'), JSON.stringify({ id: rid, name: rid, created: '2026-01-01T00:00:00Z', state, jobId: 'gone', busy,
        files: names.map(n => ({ name: n, url: fake.url + '/x/' + n, size: 2000, exact: true, state: n === 'c.laz' ? 'downloading' : 'done' })) }));
    };
    mk('ldown', 'Downloading', 'download', 2); mk('lbuild', 'Building', 'build', 3); mk('lqueue', 'Queued', 'download', 0); mk('lpaused', 'Paused', null, 1);
    fs.writeFileSync(path.join(rootR, 'lpaused', 'dataset.json'), fs.readFileSync(path.join(rootR, 'lpaused', 'dataset.json'), 'utf8').replace('"jobId":"gone",', '"jobId":null,'));
    fs.mkdirSync(path.join(rootR, 'lbuild', 'ept', 'ept-data'), { recursive: true }); fs.writeFileSync(path.join(rootR, 'lbuild', 'ept', 'ept-data', 'x.laz'), 'half');
    const TR = await make(rootR);
    const by = {}; (await TR.A('GET', 'datasets')).json.datasets.forEach(x => { by[x.id] = x; });
    ok('restart: a download that was running is Incomplete, its files and part in place', by.ldown.state === 'Incomplete' && by.ldown.files.done === 2 && by.ldown.interrupted === 'download' && /restarted/.test(by.ldown.error) && !by.ldown.job && by.ldown.can.download && fs.existsSync(path.join(rootR, 'ldown', 'laz', 'c.laz.part')), by.ldown);
    ok('restart: a build that was running is Downloaded again, not Ready, and can be built', by.lbuild.state === 'Downloaded' && by.lbuild.interrupted === 'build' && /Build/.test(by.lbuild.error) && by.lbuild.can.build && !by.lbuild.eptUrl && fs.existsSync(path.join(rootR, 'lbuild', 'ept', 'ept-data', 'x.laz')), by.lbuild);
    ok('restart: a queued one is not started, a paused one stays paused', by.lqueue.state === 'NotStarted' && by.lqueue.can.download && by.lpaused.state === 'Paused' && !by.lpaused.interrupted, [by.lqueue.state, by.lpaused.state]);
    ok('restart: it is written down', JSON.parse(fs.readFileSync(path.join(rootR, 'ldown', 'dataset.json'), 'utf8')).state === 'Incomplete' && JSON.parse(fs.readFileSync(path.join(rootR, 'ldown', 'dataset.json'), 'utf8')).jobId === null);
    ok('restart: nothing is running or listed as a job', (await TR.jobsList()).length === 0);
  } catch (e) { fail++; console.log('FAIL crashed: ' + (e.stack || e)); }
  servers.forEach(x => { x.close(); if (x.closeAllConnections) x.closeAllConnections(); });
  await fake.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
