// Tests of run-on.js's pure helpers: when "Run on: server" can be picked and why not, the Jobs panel's server line,
// and a worker job's row. Made-up workers.
//
//   node tools/test_run_on.js
'use strict';
const path = require('path');
const R = require('./load_classic')(path.join(__dirname, '..', 'client', 'src', 'modules', 'run-on.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const T = 1_800_000_000_000;
const rig = (o = {}) => Object.assign({ dev: 'pcAAAA', name: 'Test Rig', at: T - 30e3, online: true, kinds: ['area', 'check'], queued: 0, job: null, me: false }, o);

ok('no project: greyed, says why', !R.serverState(null, 'area', {}, T).ok && /project/.test(R.serverState(null, 'area', {}, T).why));
ok('no worker: greyed', /No worker/.test(R.serverState({ project: 'p1', workers: [] }, 'area', {}, T).why));
ok('only this computer: greyed', !R.serverState({ project: 'p1', workers: [rig({ me: true })] }, 'area', {}, T).ok);
let s = R.serverState({ project: 'p1', workers: [rig({ online: false, at: T - 3 * 3600e3 })] }, 'area', {}, T);
ok('offline: greyed, last seen', !s.ok && /Test Rig is offline \(last seen 3 h ago\)/.test(s.why), s);
s = R.serverState({ project: 'p1', workers: [rig({ kinds: ['check'] })] }, 'area', {}, T);
ok('kind not supported: greyed', !s.ok && /can't run Process area/.test(s.why), s);
s = R.serverState({ project: 'p1', workers: [rig()] }, 'area', { lidar: ['http://localhost:8081/ept/x/ept.json'] }, T);
ok('point cloud only on this computer: greyed', !s.ok && /only on this computer/.test(s.why), s);
s = R.serverState({ project: 'p1', workers: [rig({ queued: 2 })] }, 'area', { lidar: ['https://example.org/ept/a/ept.json'] }, T);
ok('online: can pick it, names the worker and the queue', s.ok && s.worker.name === 'Test Rig' && /2 jobs queued/.test(s.why), s);
ok('localOnly', R.localOnly('http://127.0.0.1:9000/x') && R.localOnly('http://[::1]/x') && R.localOnly('/ept/x/ept.json') && !R.localOnly('https://example.org/x'));

ok('line: none without a worker', R.workerLine({ workers: [] }, T) === null);
ok('line: online with job and queue', R.workerLine({ workers: [rig({ job: { label: 'Process: A', pct: 41.6 }, queued: 1 })] }, T).text === 'Server: Test Rig · online · Process: A 42 % · 1 queued');
ok('line: offline', R.workerLine({ workers: [rig({ online: false, at: T - 10 * 60e3 })] }, T).text === 'Server: Test Rig · offline, last seen 10 min ago');

ok('row: waiting', R.rowOf({ status: 'waiting' }, T).state === 'waiting');
ok('row: running with percent', R.rowOf({ status: 'running', pct: 50, message: 'Ground' }, T).frac === 0.5);
ok('row: retrying says when', /Try 1 failed \(boom\); trying again in 2 min/.test(R.rowOf({ status: 'retrying', attempts: 1, error: 'boom', nextTry: T + 120e3 }, T).step));
ok('row: failed shows the error', R.rowOf({ status: 'failed', error: 'Gave up' }, T).state === 'failed' && R.rowOf({ status: 'failed', error: 'Gave up' }, T).step === 'Gave up');
ok('row: done shows the summary', R.rowOf({ status: 'done', summary: 'made' }, T).step === 'made');
ok('row: the worker running it went silent', /Test Rig stopped answering \(last seen 20 min ago\)/.test(R.rowOf({ status: 'running', worker: 'pcAAAA', pct: 40 }, T, [rig({ online: false, at: T - 20 * 60e3 })]).step));
ok('row: running normally while the worker is online', R.rowOf({ status: 'running', worker: 'pcAAAA', pct: 40 }, T, [rig()]).state === 'running');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
