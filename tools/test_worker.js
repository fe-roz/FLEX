// Tests of worker.js: jobs as files in a shared project folder, claims, heartbeats, capped retries, cancel,
// restart recovery and the /api/worker routes. Two made-up computers share one throw-away folder, with a fake clock.
//
//   node tools/test_worker.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const makeWorker = require('../worker');

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-worker-'));
const proj = path.join(tmp, 'Shared', 'Sample Project');
fs.mkdirSync(path.join(proj, '.flex'), { recursive: true });
let clock = 1_800_000_000_000;
const now = () => clock;
const lib = dev => ({ device: () => dev, projDir: pid => (pid === 'p1' ? proj : null) });
const userA = path.join(tmp, 'a'), userB = path.join(tmp, 'b'), userF = path.join(tmp, 'f');
const runs = [];
let mode = 'ok';
const handlers = {
  check: { label: 'Check', run: async ctx => { runs.push(ctx.jobId); ctx.progress(40, 'Half way'); ctx.log('line one');
    if (mode === 'fail') throw new Error('made-up failure');
    if (mode === 'hang') await new Promise((res, rej) => ctx.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    fs.mkdirSync(path.join(ctx.projectDir, 'FLEX', 'Out'), { recursive: true });
    fs.writeFileSync(path.join(ctx.projectDir, 'FLEX', 'Out', ctx.jobId + '.txt'), 'x');
    return { results: ['FLEX/Out/' + ctx.jobId + '.txt', '../outside.txt'], summary: 'fine' }; } },
};
const opts = { now, pollMs: 1e9, beatMs: 60e3, settleMs: 30e3, backoffMs: [60e3, 600e3] };
const A = makeWorker(Object.assign({ library: lib('pcAAAA'), userFiles: userA, handlers }, opts));
const B = makeWorker(Object.assign({ library: lib('pcBBBB'), userFiles: userB, handlers }, opts));
const F = makeWorker(Object.assign({ library: lib('pcFRND'), userFiles: userF, handlers: {} }, opts));    // a friend's FLEX, not a worker
const flush = () => new Promise(r => setTimeout(r, 20));

(async () => {
  // ── keys ──
  ok('key: field order does not matter', makeWorker.keyOf('check', { a: 1, b: [1, 2] }) === makeWorker.keyOf('check', { b: [1, 2], a: 1 }));
  ok('key: different settings, different key', makeWorker.keyOf('check', { a: 1 }) !== makeWorker.keyOf('check', { a: 2 }));

  // ── config stays local, off by default ──
  ok('config: off by default', A.config().enabled === false && A.config().projects.length === 0);
  A.setConfig({ enabled: true, name: 'Test <b>Rig</b>', projects: ['p1', '../bad'] });     // (pollMs is huge: the ticks are driven by hand below)
  ok('config: saved on this computer, cleaned', fs.existsSync(path.join(userA, 'worker.json')) && A.config().name === 'Test bRig/b' && A.config().projects.join() === 'p1', A.config());
  ok('config: not in the project folder', !fs.readdirSync(path.join(proj, '.flex')).includes('worker.json'));
  B.setConfig({ enabled: true, name: 'Second', projects: ['p1'] });
  fs.writeFileSync(path.join(userA, 'worker.json'), JSON.stringify({ enabled: true, name: 'Test Rig', projects: ['p1'] }));
  fs.writeFileSync(path.join(userB, 'worker.json'), JSON.stringify({ enabled: true, name: 'Second', projects: ['p1'] }));

  // ── a friend asks ──
  let errMsg = ''; try { F.submit('nope', { kind: 'check' }); } catch (e) { errMsg = e.message; }
  ok('submit: unknown project refused', /no folder/.test(errMsg));
  errMsg = ''; try { F.submit('p1', { kind: '../x' }); } catch (e) { errMsg = e.message; }
  ok('submit: bad kind refused', /Unknown kind/.test(errMsg));
  const s1 = F.submit('p1', { kind: 'check', params: { area: 'a1' }, label: 'Check a1', who: 'Friend' });
  ok('submit: a request file in .flex/jobs', !s1.existing && fs.existsSync(path.join(proj, '.flex', 'jobs', s1.job.id, 'request.json')) && s1.job.status === 'waiting', s1);
  const s1b = F.submit('p1', { kind: 'check', params: { area: 'a1' } });
  ok('submit: same kind and settings → the same job', s1b.existing && s1b.job.id === s1.job.id);

  // ── heartbeat ──
  A.beat(true); B.beat(true);
  let st = F.status('p1');
  ok('heartbeat: both workers online, by FLEX name, with kinds and queue', st.workers.length === 2 && st.workers.every(w => w.online) && st.workers.some(w => w.name === 'Test Rig' && w.kinds.join() === 'check' && w.queued === 1), st.workers);
  const beatText = fs.readFileSync(path.join(proj, '.flex', 'workers', 'pcAAAA.json'), 'utf8');
  ok('heartbeat: no hostname in the shared file', !beatText.includes(os.hostname()));

  // ── claims: both claim, the earlier one wins ──
  await A.tick();
  // B claimed too, a second later, before A's claim had synced to it
  fs.writeFileSync(path.join(proj, '.flex', 'jobs', s1.job.id, 'claim-pcBBBB.json'), JSON.stringify({ id: s1.job.id, dev: 'pcBBBB', at: clock + 1000 }));
  clock += 1000; await B.tick();
  st = F.status('p1');
  let j = st.jobs.find(x => x.id === s1.job.id);
  ok('claim: two claims, the earliest (A) wins', j.claims.length === 2 && j.worker === 'pcAAAA' && j.status === 'claimed', j);
  clock += 10e3; await A.tick();
  ok('claim: waits for other claims to sync before running', runs.length === 0);
  clock += 30e3; await B.tick();
  ok('claim: the losing worker does not run it', runs.length === 0);
  await A.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s1.job.id);
  ok('run: done, results inside the project only', runs.length === 1 && j.status === 'done' && j.pct === 100 && j.results.join() === 'FLEX/Out/' + s1.job.id + '.txt' && j.summary === 'fine', j);
  ok('run: one file per writer (state-<dev>.json)', fs.readdirSync(path.join(proj, '.flex', 'jobs', s1.job.id)).sort().join() === 'claim-pcAAAA.json,claim-pcBBBB.json,request.json,state-pcAAAA.json', fs.readdirSync(path.join(proj, '.flex', 'jobs', s1.job.id)));
  const again = F.submit('p1', { kind: 'check', params: { area: 'a1' } });
  ok('submit: a done job answers the same request', again.existing && again.job.id === s1.job.id);
  fs.unlinkSync(path.join(proj, 'FLEX', 'Out', s1.job.id + '.txt'));
  const fresh = F.submit('p1', { kind: 'check', params: { area: 'a1' } });
  ok('submit: …unless its results are gone', !fresh.existing && fresh.job.id !== s1.job.id);
  F.cancel('p1', fresh.job.id, 'Friend');
  await A.tick(); await B.tick();
  ok('cancel: a waiting job is cancelled and never claimed', F.status('p1').jobs.find(x => x.id === fresh.job.id).status === 'cancelled' && !fs.readdirSync(path.join(proj, '.flex', 'jobs', fresh.job.id)).some(n => n.startsWith('claim-')));

  // ── retries are capped ──
  mode = 'fail'; runs.length = 0;
  const s2 = F.submit('p1', { kind: 'check', params: { area: 'a2' } });
  await A.tick(); clock += 31e3; await A.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s2.job.id);
  ok('retry: first failure waits a minute', j.status === 'retrying' && j.attempts === 1 && j.nextTry === clock + 60e3 && /made-up failure/.test(j.error), j);
  clock += 30e3; await A.tick(); await flush();
  ok('retry: not before the pause', runs.length === 1);
  clock += 31e3; await A.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s2.job.id);
  ok('retry: second failure waits ten minutes', runs.length === 2 && j.attempts === 2 && j.nextTry === clock + 600e3, j);
  clock += 601e3; await A.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s2.job.id);
  ok('retry: given up after three tries', runs.length === 3 && j.status === 'failed' && j.attempts === 3 && /Gave up/.test(j.message), j);
  clock += 3600e3; await A.tick(); await flush();
  ok('retry: a failed job is never tried again', runs.length === 3);
  const s2b = F.submit('p1', { kind: 'check', params: { area: 'a2' } });
  ok('submit: a failed job can be asked for again', !s2b.existing);
  F.cancel('p1', s2b.job.id);

  // ── cancel while running ──
  mode = 'hang'; runs.length = 0;
  const s3 = F.submit('p1', { kind: 'check', params: { area: 'a3' } });
  await A.tick(); clock += 31e3; await A.tick(); await flush();
  ok('busy: running, heartbeat shows the job', A.busy && A.busy.id === s3.job.id && F.status('p1').workers.find(w => w.dev === 'pcAAAA').job.id === s3.job.id);
  F.cancel('p1', s3.job.id);
  await flush();
  ok('cancel: the worker keeps going until it sees the cancel file', A.busy && A.busy.id === s3.job.id);
  await A.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s3.job.id);
  ok('cancel: a running job stops', j.status === 'cancelled' && !A.busy, j);

  // ── switched off mid-job: handed back, no try counted ──
  const s4 = F.submit('p1', { kind: 'check', params: { area: 'a4' } });
  await A.tick(); clock += 31e3; await A.tick(); await flush();
  ok('stop: running before', A.busy && A.busy.id === s4.job.id);
  A.stop(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s4.job.id);
  ok('stop: the job waits again, no claim by the stopped worker', j.status === 'waiting' && j.attempts === 0 && !j.claims.includes('pcAAAA'), j);
  ok('stop: heartbeat says off at once', F.status('p1').workers.find(w => w.dev === 'pcAAAA').online === false);

  await A.tick(); await flush();
  ok('stop: a stopped worker claims nothing', !F.status('p1').jobs.find(x => x.id === s4.job.id).claims.length);

  // ── restart recovery: a job left "running" counts as a failed try ──
  mode = 'ok';
  const s5 = F.submit('p1', { kind: 'check', params: { area: 'a5' } });
  const jd = path.join(proj, '.flex', 'jobs', s5.job.id);
  fs.writeFileSync(path.join(jd, 'claim-pcBBBB.json'), JSON.stringify({ id: s5.job.id, dev: 'pcBBBB', at: clock - 5000 }));
  fs.writeFileSync(path.join(jd, 'state-pcBBBB.json'), JSON.stringify({ id: s5.job.id, dev: 'pcBBBB', status: 'running', attempts: 1, started: clock - 4000 }));
  B.recover();
  j = F.status('p1').jobs.find(x => x.id === s5.job.id);
  ok('recover: interrupted job is retrying with the try counted', j.status === 'retrying' && j.attempts === 1 && /stopped/.test(j.error), j);

  // ── takeover: a worker that went silent mid-job; another takes the job over after 15 minutes ──
  const s6 = F.submit('p1', { kind: 'check', params: { area: 'a6' } });
  const jd6 = path.join(proj, '.flex', 'jobs', s6.job.id);
  fs.writeFileSync(path.join(jd6, 'claim-pcGONE.json'), JSON.stringify({ id: s6.job.id, dev: 'pcGONE', at: clock - 1000 }));
  fs.writeFileSync(path.join(jd6, 'state-pcGONE.json'), JSON.stringify({ id: s6.job.id, dev: 'pcGONE', status: 'running', attempts: 1, started: clock - 900 }));
  fs.writeFileSync(path.join(proj, '.flex', 'workers', 'pcGONE.json'), JSON.stringify({ dev: 'pcGONE', name: 'Gone', at: clock, every: 60, state: 'on', kinds: ['check'] }));
  clock += 10 * 60e3; await B.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s6.job.id);
  ok('takeover: not while the silence is short', j.worker === 'pcGONE' && j.status === 'running', j);
  clock += 6 * 60e3; mode = 'ok'; for (let i = 0; i < 3; i++) { await B.tick(); await flush(); }      // (an earlier job may run first)
  runs.length = 0;
  j = F.status('p1').jobs.find(x => x.id === s6.job.id);
  ok('takeover: after 15 minutes, the try counted', j.worker === 'pcBBBB' && j.status === 'claimed' && j.attempts === 1 && j.takenFrom.join() === 'pcGONE', j);
  clock += 31e3; for (let i = 0; i < 3; i++) { await B.tick(); await flush(); }
  j = F.status('p1').jobs.find(x => x.id === s6.job.id);
  ok('takeover: then runs to the end', j.status === 'done' && j.attempts === 2 && runs.filter(r => r === s6.job.id).length === 1, j);
  fs.unlinkSync(path.join(proj, '.flex', 'workers', 'pcGONE.json'));

  // ── an earlier claim syncs in while this worker already runs the job: it steps back, no try counted ──
  mode = 'hang';
  const s7 = F.submit('p1', { kind: 'check', params: { area: 'a7' } });
  for (let i = 0; i < 3 && !(B.busy && B.busy.id === s7.job.id); i++) { await B.tick(); clock += 121e3; await B.tick(); await flush(); }
  ok('late claim: running first', B.busy && B.busy.id === s7.job.id);
  const jd7 = path.join(proj, '.flex', 'jobs', s7.job.id);
  fs.writeFileSync(path.join(jd7, 'claim-pcLATE.json'), JSON.stringify({ id: s7.job.id, dev: 'pcLATE', at: JSON.parse(fs.readFileSync(path.join(jd7, 'claim-pcBBBB.json'), 'utf8')).at - 1 }));
  await B.tick(); await flush();
  j = F.status('p1').jobs.find(x => x.id === s7.job.id);
  ok('late claim: the earlier claim wins, this worker steps back and leaves no state', !B.busy && j.worker === 'pcLATE' && !fs.existsSync(path.join(jd7, 'state-pcBBBB.json')), j);
  mode = 'ok';

  // ── nothing about this computer goes into the shared files: folder paths are trimmed ──
  const here = path.resolve(__dirname, '..');
  handlers.paths = { label: 'Paths', run: async ctx => {
    ctx.log(os.homedir() + '/somewhere/site-packages/x.py:3: UserWarning: made up');
    ctx.log('Wrote ' + path.join(userB, 'areas', 'a1', 'terrain.tif'));
    ctx.progress(50, 'Reading ' + path.join(here, 'area_ground.py'));
    throw new Error('failed in ' + path.join(ctx.projectDir, 'FLEX', 'x') + ' and /home/someone/.cache/y'); } };
  const sp = F.submit('p1', { kind: 'paths', params: { n: 1 } });
  for (let i = 0; i < 4 && !fs.existsSync(path.join(proj, '.flex', 'jobs', sp.job.id, 'state-pcBBBB.json')); i++) { await B.tick(); clock += 31e3; await B.tick(); await flush(); }
  const spText = fs.readFileSync(path.join(proj, '.flex', 'jobs', sp.job.id, 'state-pcBBBB.json'), 'utf8');
  ok('paths: the job ran and wrote its log', /UserWarning/.test(spText) && /Wrote/.test(spText), spText);
  ok('paths: no home folder, user name, install folder or project path in the state file',
    !spText.includes(os.homedir()) && !spText.includes(here) && !spText.includes(userB) && !spText.includes(proj) && !spText.includes('/home/someone') && !spText.includes(os.userInfo().username + '/'), spText);
  ok('paths: replaced by short labels', spText.includes('<user files>/areas') && spText.includes('<project>/FLEX/x') && spText.includes('~/.cache/y'), spText);
  delete handlers.paths;
  handlers.final = { label: 'Final', run: async () => { throw Object.assign(new Error('cannot run here'), { final: true }); } };
  const sf = F.submit('p1', { kind: 'final', params: { n: 1 } });
  for (let i = 0; i < 4 && !fs.existsSync(path.join(proj, '.flex', 'jobs', sf.job.id, 'state-pcBBBB.json')); i++) { await B.tick(); clock += 31e3; await B.tick(); await flush(); }
  const jf = F.status('p1').jobs.find(x => x.id === sf.job.id);
  ok('final error: failed at once, no retry', jf.status === 'failed' && jf.attempts === 1 && jf.nextTry == null && /would not help/.test(jf.message), jf);
  delete handlers.final;

  // ── a heartbeat goes stale ──
  B.beat(true); clock += 6 * 60e3;
  ok('heartbeat: offline after five quiet minutes', F.status('p1').workers.find(w => w.dev === 'pcBBBB').online === false);

  // ── routes ──
  const res = () => { const o = { code: 0, body: '' }; return Object.assign(o, { writeHead(c) { o.code = c; }, end(b) { o.body = b; } }); };
  const req = (method, b) => { const { Readable } = require('stream'); const r = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []); r.method = method; return r; };
  let r = res(); await F.handle(req('GET'), r, 'status', { project: 'p1' });
  let d = JSON.parse(r.body);
  ok('GET status', r.code === 200 && d.ok && Array.isArray(d.jobs) && d.workers.length === 2);
  r = res(); await F.handle(req('POST', { project: 'p1', kind: 'check', params: { area: 'r1' }, who: 'Friend' }), r, 'submit');
  d = JSON.parse(r.body);
  ok('POST submit', r.code === 200 && d.ok && d.job && d.job.status === 'waiting', d);
  r = res(); await F.handle(req('POST', { project: 'p1', id: d.job.id }), r, 'cancel');
  ok('POST cancel', r.code === 200 && JSON.parse(r.body).job.status === 'cancelled');
  r = res(); await F.handle(req('POST', { project: 'p1', id: '../../etc' }), r, 'cancel');
  ok('POST cancel: bad id refused', r.code === 400);
  r = res(); await F.handle(req('GET'), r, 'config');
  d = JSON.parse(r.body);
  ok('GET config: off, no kinds on the friend\'s FLEX', d.ok && d.enabled === false && d.kinds.length === 0);
  r = res(); await F.handle(req('GET'), r, 'nope');
  ok('unknown route → 404', r.code === 404);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
