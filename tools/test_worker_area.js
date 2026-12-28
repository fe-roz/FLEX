// "Run on: server" for Process area: a friend's FLEX asks, the worker runs the area with stub scripts, puts the area
// package into the shared project (.flex/made/Areas/<id>.zip), and the friend's FLEX takes it into its own areas.
// Two areas stores (worker, friend), one throw-away project folder, a local fake EPT. Made-up place near -100.58, 45.12.
//
//   node tools/test_worker_area.js
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 400) : '')); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-area-'));
const W = (n, s) => { const f = path.join(tmp, n); fs.writeFileSync(f, s); return f; };
const groundPy = W('ground.py', `
import argparse, json, os, sys
ap = argparse.ArgumentParser(); ap.add_argument('--params'); ap.add_argument('--area-dir'); a = ap.parse_args(); P = json.load(open(a.params))
if 'failground' in P['source']['ept']: print('! no points'); sys.exit(1)
g = os.path.join(a.area_dir, 'ground'); os.makedirs(g, exist_ok=True)
open(g + '/ground.npy', 'wb').write(b'0123'); json.dump({'cell': 1.0}, open(g + '/grid.json', 'w')); json.dump({'coverage': 0.9, 'pits': 3, 'cell': 1.0}, open(g + '/summary.json', 'w'))
print('[1/1] ground'); print('NOTE: 3 possible pits')
`);
const vegPy = W('veg.py', `
import argparse, json, os, sys
ap = argparse.ArgumentParser(); ap.add_argument('--params'); ap.add_argument('--out'); ap.add_argument('--area-dir'); a = ap.parse_args(); P = json.load(open(a.params))
open(a.out + '/shapes.bin', 'wb').write(b'12345678'); json.dump({'shapes': {'trees': 5, 'brush': 2, 'record': 48}, 'shell': {'triangles': 10}, 'detail': P['detail']}, open(a.out + '/veg.json', 'w'))
print('NOTE: veg note')
`);
const lonX = lon => lon * 20037508.342789244 / 180, latY = lat => Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137;
const srv = http.createServer((q, s) => {
  if (/\/(all|failground)\/ept\.json$/.test(q.url)) return s.end(JSON.stringify({ bounds: [lonX(-101.5), latY(44.5), 0, lonX(-99.5), latY(45.5), 100], srs: { horizontal: '3857' } }));
  s.statusCode = 404; s.end('{}');
});
const fakeTerrain = { jobs: {}, handle() {} };
const mkAreas = root => require('../areas_api')({ python: 'python3', groundScript: groundPy, vegScript: vegPy, prospectScript: groundPy, lidarScript: groundPy, mapsScript: groundPy, root, terrainGen: fakeTerrain, pollMs: 20, fetchTimeoutMs: 2000, localCloudsOnWorker: true });   // the test clouds are on 127.0.0.1
const workerAreas = mkAreas(path.join(tmp, 'worker-areas')), friendAreas = mkAreas(path.join(tmp, 'friend-areas'));

const proj = path.join(tmp, 'Shared', 'Sample Project');
fs.mkdirSync(path.join(proj, '.flex'), { recursive: true });
const lib = dev => ({ device: () => dev, projDir: pid => (pid === 'p1' ? proj : null) });
const makeWorker = require('../worker');
const opts = { pollMs: 1e9, settleMs: 0 };
const worker = makeWorker(Object.assign({ library: lib('pcWRKR'), userFiles: path.join(tmp, 'w'), handlers: { area: { label: 'Process area', run: ctx => workerAreas.workerJob(ctx.params, ctx) } } }, opts));
const friend = makeWorker(Object.assign({ library: lib('pcFRND'), userFiles: path.join(tmp, 'f'), handlers: {},
  collectors: { area: (job, dir, files) => Promise.all(files.filter(f => f.endsWith('.zip')).map(f => friendAreas.collectPack(f))) } }, opts));
const RING = [[-100.58, 45.12], [-100.57, 45.12], [-100.57, 45.13], [-100.58, 45.13]];
const waitDone = async (pid, id) => { for (let i = 0; i < 400; i++) { await worker.tick(); const j = friend.status(pid).jobs.find(x => x.id === id); if (j && !['waiting', 'claimed', 'running'].includes(j.status)) return j; await new Promise(r => setTimeout(r, 25)); } throw new Error('timeout'); };

srv.listen(0, '127.0.0.1', async () => {
  try {
    const E = `http://127.0.0.1:${srv.address().port}`;
    worker.setConfig({ enabled: true, name: 'Test Rig', projects: ['p1'] });
    // the friend's area exists only on the friend's computer (saved in the project there)
    const saved = (await new Promise(r => { const { Readable } = require('stream'); const q = Readable.from([JSON.stringify({ name: 'Test Area', ring: RING, project: 'p1' })]); q.method = 'POST';
      friendAreas.handle(q, { writeHead() {}, end: b => r(JSON.parse(b)) }, 'save', {}); }));
    ok('friend: area saved locally', saved.ok && saved.area.id);
    const aid = saved.area.id;
    const params = { id: aid, ring: RING, name: 'Test Area', project: 'p1', lidar: [E + '/all/ept.json'], tools: ['veg'], options: {} };
    const s = friend.submit('p1', { kind: 'area', params, label: 'Process: Test Area', who: 'Friend' });
    let j = await waitDone('p1', s.job.id);
    ok('worker: done', j.status === 'done', j);
    ok('worker: the area package is in the project', j.results.join() === '.flex/made/Areas/' + aid + '.zip' && fs.existsSync(path.join(proj, '.flex', 'made', 'Areas', aid + '.zip')), j.results);
    ok('worker: summary names what was made', /Vegetation shapes made for Test Area/.test(j.summary), j.summary);
    ok('worker: the area was made under the friend\'s id', fs.existsSync(path.join(tmp, 'worker-areas', aid, 'area.json')));
    ok('friend: no results before collecting', !fs.existsSync(path.join(tmp, 'friend-areas', aid, 'veg', 'shapes.bin')));
    const c = await friend.collect('p1', s.job.id);
    ok('friend: collected into its own areas', !c.already && fs.existsSync(path.join(tmp, 'friend-areas', aid, 'veg', 'shapes.bin')) && fs.existsSync(path.join(tmp, 'friend-areas', aid, 'ground', 'grid.json')), c);
    const a = JSON.parse(fs.readFileSync(path.join(tmp, 'friend-areas', aid, 'area.json'), 'utf8'));
    ok('friend: the area knows its results and where it came from', a.results && a.results.veg && a.imported && a.imported.from === 'Test Rig', a);
    ok('friend: second collect does nothing', (await friend.collect('p1', s.job.id)).already === true);
    ok('status: collected flag for the friend', friend.status('p1').jobs.find(x => x.id === s.job.id).collected === true);

    // a run that fails on the worker is retried, capped (backoff made instant by moving the clock is not needed: check the first failure)
    const s2 = friend.submit('p1', { kind: 'area', params: Object.assign({}, params, { lidar: [E + '/failground/ept.json'] }), label: 'Process: broken' });
    j = await waitDone('p1', s2.job.id);
    ok('worker: a failed run waits for a retry with the reason', j.status === 'retrying' && j.attempts === 1 && /run failed|no points|Ground/i.test(j.error || ''), j);
    let err = ''; try { await friend.collect('p1', s2.job.id); } catch (e) { err = e.message; }
    ok('friend: nothing to collect from an unfinished job', /not finished/.test(err));
    const plain = require('../areas_api')({ python: 'python3', groundScript: groundPy, vegScript: vegPy, root: path.join(tmp, 'plain-areas'), terrainGen: fakeTerrain });
    let e3 = null; try { await plain.workerJob(Object.assign({}, params, { lidar: ['http://127.0.0.1:8080/Local Copy/ept.json'] }), { signal: new AbortController().signal, log() {}, progress() {} }); } catch (e) { e3 = e; }
    ok('local copy: refused with the reason, marked as not worth retrying', e3 && e3.final === true && /computer that asked/.test(e3.message), e3 && e3.message);
  } catch (e) { fail++; console.error(e); }
  srv.close(); worker.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
