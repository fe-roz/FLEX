// Local LiDAR as a worker job (worker.js kind "lidar" → lidar_local_api.js workerJob / listFor): a friend's FLEX asks the
// worker to find, download, check and build a copy over an area; the copy stays on the worker, the friend sees it in the
// worker's heartbeat and can ask for a step on it. Made-up USGS (tools/lidar_fake_usgs.js), the real lidar_local.py under
// python3 and the stand-in Entwine (tools/fake_entwine.js). No network.
//   node tools/test_worker_lidar.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 600) : '')); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-worker-lidar-'));
  const fake = await require('./lidar_fake_usgs').start();
  const stateFile = path.join(tmp, 'entwine-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ mode: 'ok' }));
  const env = Object.assign({}, process.env, { FLEX_USGS_INDEX_URL: fake.indexUrl, FLEX_TNM_URL: fake.tnmUrl, FLEX_LIDAR_RETRY_S: '0.05', FLEX_ENTWINE: path.join(__dirname, 'fake_entwine.js'),
    FAKE_ENTWINE_STATE: stateFile, FLEX_LIDAR_LIMIT_GB: '1', FLEX_LIDAR_MARGIN_GB: '0' });
  const L = require('../lidar_local_api')({ python: 'python3', script: path.join(__dirname, '..', 'lidar_local.py'), dir: path.join(tmp, 'worker-lidar'), env, pollMs: 30 });
  const proj = path.join(tmp, 'Shared', 'Sample Project');
  fs.mkdirSync(path.join(proj, '.flex'), { recursive: true });
  const lib = dev => ({ device: () => dev, projDir: pid => (pid === 'p1' ? proj : null) });
  const makeWorker = require('../worker');
  const opts = { pollMs: 1e9, settleMs: 0 };
  const worker = makeWorker(Object.assign({ library: lib('pcWRKR'), userFiles: path.join(tmp, 'w'), handlers: { lidar: { label: 'Local LiDAR', run: ctx => L.workerJob(ctx.params, ctx) } },
    shares: { lidar: pid => L.listFor(pid) } }, opts));
  const friend = makeWorker(Object.assign({ library: lib('pcFRND'), userFiles: path.join(tmp, 'f'), handlers: {} }, opts));
  fs.mkdirSync(path.join(tmp, 'w'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'w', 'worker.json'), JSON.stringify({ enabled: true, name: 'Test Rig', projects: ['p1'] }));
  worker.start();
  const waitDone = async id => { for (let i = 0; i < 1200; i++) { await worker.tick(); const j = friend.status('p1').jobs.find(x => x.id === id); if (j && !['waiting', 'claimed', 'running'].includes(j.status)) return j; await new Promise(r => setTimeout(r, 25)); } throw new Error('timeout'); };
  const O = fake.origin, ring = [[O[0] - 0.002, O[1] - 0.002], [O[0] + 0.018, O[1] - 0.002], [O[0] + 0.018, O[1] + 0.018], [O[0] - 0.002, O[1] + 0.018]];
  try {
    // the keys the friend's own Find showed (the same search, run here only to know them)
    const keys = await new Promise((res, rej) => {
      const { Readable } = require('stream'); const q = Readable.from([JSON.stringify({ ring })]); q.method = 'POST';
      L.handle(q, { writeHead() {}, end(b) { const id = JSON.parse(b).jobId; const t = setInterval(() => { const j = L.jobs[id]; if (j.status !== 'running') { clearInterval(t);
        const f = JSON.parse(fs.readFileSync(path.join(tmp, 'worker-lidar', '_find', id, 'found.json'), 'utf8')); res(f.groups.map(g => g.key)); } }, 30); } }, 'find');
    });
    ok('setup: the made-up USGS has projects over the area', keys.length >= 2, keys);

    const s = friend.submit('p1', { kind: 'lidar', params: { project: 'p1', action: 'get', name: 'Test Copy', ring, groups: [keys[0]], auto: true }, label: 'Local LiDAR: Test Copy', who: 'Friend' });
    const j = await waitDone(s.job.id);
    ok('get: find, download, check and build on the worker, done', j.status === 'done' && /built/.test(j.summary) && /stays on the worker/.test(j.summary), j);
    ok('get: nothing put into the project (the LAZ stays on the worker)', j.results.length === 0 && !fs.existsSync(path.join(proj, 'FLEX')), j.results);
    const mine = L.datasets().filter(d => d.project === 'p1');
    ok('get: one copy, tagged with the project and the job', mine.length === 1 && mine[0].state === 'Ready' && mine[0].workerJob === s.job.id && mine[0].name === 'Test Copy', mine.map(d => [d.name, d.state]));

    worker.beat(true);
    const w = friend.status('p1').workers.find(x => x.dev === 'pcWRKR');
    const listed = w && w.shared && w.shared.lidar;
    ok('heartbeat: the friend sees the copy, its state and what can be done', Array.isArray(listed) && listed.length === 1 && listed[0].name === 'Test Copy' && listed[0].state === 'Ready' && listed[0].can.build === true && w.kinds.includes('lidar'), listed);
    const beatText = fs.readFileSync(path.join(proj, '.flex', 'workers', 'pcWRKR.json'), 'utf8');
    ok('heartbeat: no folder of the worker, no tile file names or links', !beatText.includes(tmp) && !beatText.includes(os.homedir()) && !/\.laz/i.test(beatText) && !beatText.includes(fake.url), beatText.slice(0, 400));

    const P = require('./load_classic')(path.join(__dirname, '..', 'client', 'src', 'modules', 'lidar-local.js'));
    const sc = P.serverCopies(friend.status('p1'));
    ok('panel: "On the server" lists the worker and its copy, with Build again and no Load', sc.length === 1 && sc[0].worker === 'Test Rig' && sc[0].copies[0].name === 'Test Copy'
      && P.serverActions(sc[0].copies[0]).map(a => a.label).join() === 'Check,Build again' && /files/.test(P.serverLine(sc[0].copies[0])), sc);
    ok('panel: a worker without copies, and the asker itself, are not listed', P.serverCopies({ workers: [{ me: true, shared: { lidar: [{}] } }, { name: 'X', shared: {} }] }).length === 0);

    // a copy made on the worker by its owner (not for this project) is not listed and cannot be asked for
    const other = L.datasets().length;
    ok('privacy: only copies made for this project are listed', L.listFor('p2').length === 0 && L.listFor('p1').length === 1 && other === 1);

    // a step on the copy, asked by the friend
    const sb = friend.submit('p1', { kind: 'lidar', params: { project: 'p1', action: 'build', dataset: mine[0].id }, label: 'Local LiDAR: build Test Copy' });
    const jb = await waitDone(sb.job.id);
    ok('build again: done', jb.status === 'done' && /built/.test(jb.summary), jb);
    const sb2 = friend.submit('p1', { kind: 'lidar', params: { project: 'p1', action: 'build', dataset: mine[0].id }, label: 'again' });
    ok('a step asked again is a new job (nothing in the project to reuse)', !sb2.existing, sb2);
    await waitDone(sb2.job.id);

    // a copy that is not this project's: stopped at once
    const sx = friend.submit('p1', { kind: 'lidar', params: { project: 'p1', action: 'build', dataset: 'lnothere' }, label: 'nope' });
    const jx = await waitDone(sx.job.id);
    ok('unknown copy: failed at once with the reason', jx.status === 'failed' && jx.attempts === 1 && /not on this computer/.test(jx.error), jx);

    // projects that are not over the area: stopped at once
    const sn = friend.submit('p1', { kind: 'lidar', params: { project: 'p1', action: 'get', name: 'None', ring, groups: ['no-such-key'] }, label: 'none' });
    const jn = await waitDone(sn.job.id);
    ok('projects not found: failed at once', jn.status === 'failed' && jn.attempts === 1 && /not found/.test(jn.error), jn);

    // no Entwine on the worker: downloaded and checked, then stopped at once (another try would not help)
    const noTool = Object.assign({}, env, { FLEX_ENTWINE: path.join(tmp, 'no-such-entwine') });
    const dir2 = path.join(tmp, 'worker2-lidar');
    const L2 = require('../lidar_local_api')({ python: 'python3', script: path.join(__dirname, '..', 'lidar_local.py'), dir: dir2, env: noTool, pollMs: 30 });
    let e2 = null;
    try { await L2.workerJob({ project: 'p1', action: 'get', name: 'No Tool', ring, groups: [keys[0]], auto: true }, { jobId: 'jnotool0001', signal: new AbortController().signal, log() {}, progress() {} }); } catch (e) { e2 = e; }
    const d2 = L2.listFor('p1')[0];
    ok('no Entwine: the job stops at once with the reason, the files are kept', e2 && e2.final === true && /Entwine was not found/.test(e2.message) && d2 && d2.files.done === d2.files.total, e2 && e2.message);
    // Entwine set up since (FLEX started again): the old warning goes
    const L3 = require('../lidar_local_api')({ python: 'python3', script: path.join(__dirname, '..', 'lidar_local.py'), dir: dir2, env, pollMs: 30 });
    const d3 = L3.listFor('p1')[0];
    ok('Entwine found after a restart: the copy no longer says it is missing', d3 && !d3.error && d3.can.build === true, d3);
  } catch (e) { fail++; console.error(e); }
  worker.stop(); fake.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
