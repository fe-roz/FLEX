// Tests of the CalTopo backup (caltopo_backup.js), of the worker's regular tasks that run it (worker.js), and of
// finding a project's CalTopo maps (library.caltopoMaps). Made-up maps and features in a throw-away folder.
//
//   node tools/test_caltopo_backup.js
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-backup-'));
process.env.FLEX_LIBRARY_DIR = path.join(dir, 'library');
const B = require('../caltopo_backup');
const makeWorker = require('../worker');
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 400) : '')); } };

const proj = path.join(dir, 'Sample Project');
fs.mkdirSync(path.join(proj, '.flex'), { recursive: true });
const F = (id, title, geometry, extra) => ({ type: 'Feature', id, geometry, properties: Object.assign({ title, class: geometry ? (geometry.type === 'Point' ? 'Marker' : 'Shape') : 'Folder' }, extra || {}) });
const map1 = { timestamp: 1, state: { type: 'FeatureCollection', features: [
  F('fo1', 'Leads', null),
  F('m1', 'Dig <A>', { type: 'Point', coordinates: [-98.001, 38.002, 410] }, { folderId: 'fo1', description: 'blowing & cold' }),
  F('s1', 'Path', { type: 'LineString', coordinates: [[-98, 38], [-98.01, 38.01]] }),
  F('s2', 'Field', { type: 'Polygon', coordinates: [[[-98, 38], [-98.01, 38], [-98.01, 38.01], [-98, 38]]] }),
] } };
const T0 = Date.parse('2026-05-01T10:00:00Z');
const into = path.join(proj, '.flex', 'made', 'CalTopo backup'), D = path.join(into, 'AB12C');

let r = B.backupMap(into, 'AB12C', map1, { name: 'Test map', now: T0 });
ok('first backup: written', r.changed && fs.existsSync(path.join(D, 'latest.json')) && fs.existsSync(path.join(D, 'latest.kml')) && fs.existsSync(path.join(D, 'snapshots', '2026-05-01.json')));
let ch = fs.readFileSync(path.join(D, 'changes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
ok('first backup: every feature listed as added', ch.length === 4 && ch.every(c => c.what === 'added' && c.first === true), ch);
const kml = fs.readFileSync(path.join(D, 'latest.kml'), 'utf8');
ok('kml: placemarks, folder, escaped text', /<Folder><name>Leads<\/name>/.test(kml) && kml.includes('<name>Dig &lt;A&gt;</name>') && kml.includes('blowing &amp; cold')
  && kml.includes('<coordinates>-98.001,38.002,410</coordinates>') && kml.includes('<LineString>') && kml.includes('<outerBoundaryIs>'), kml);
ok('kml: the marker sits in its folder', kml.indexOf('Dig &lt;A&gt;') > kml.indexOf('<Folder>') && kml.indexOf('Dig &lt;A&gt;') < kml.indexOf('</Folder>'));
const latest = JSON.parse(fs.readFileSync(path.join(D, 'latest.json'), 'utf8'));
ok('latest: the map as CalTopo returned it, plus a note of the backup', latest.state.features.length === 4 && latest.flexBackup.map === 'AB12C' && latest.flexBackup.name === 'Test map');

r = B.backupMap(into, 'AB12C', Object.assign({}, map1, { timestamp: 999 }), { now: T0 + 3600e3 });
ok('same map again (only CalTopo\'s timestamp differs): nothing written', !r.changed && fs.readFileSync(path.join(D, 'changes.jsonl'), 'utf8').trim().split('\n').length === 4);

const map2 = JSON.parse(JSON.stringify(map1));
map2.state.features[1].properties.description = 'cold';
map2.state.features.splice(2, 1);
map2.state.features.push(F('m2', 'New pit', { type: 'Point', coordinates: [-98.002, 38.003] }));
r = B.backupMap(into, 'AB12C', map2, { now: T0 + 2 * 3600e3 });
ch = fs.readFileSync(path.join(D, 'changes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).slice(4);
ok('changed map: added, changed, removed, with the time', r.changed && ch.length === 3 && ch.some(c => c.what === 'changed' && c.fid === 'm1') && ch.some(c => c.what === 'removed' && c.title === 'Path') && ch.some(c => c.what === 'added' && c.title === 'New pit') && ch.every(c => c.at === '2026-05-01T12:00:00.000Z'), ch);
ok('same day: one snapshot, the latest', fs.readdirSync(path.join(D, 'snapshots')).join() === '2026-05-01.json' && JSON.parse(fs.readFileSync(path.join(D, 'snapshots', '2026-05-01.json'), 'utf8')).state.features.some(f => f.id === 'm2'));
B.backupMap(into, 'AB12C', map1, { now: T0 + 86400e3 });
ok('next day: a second snapshot, the first kept', fs.readdirSync(path.join(D, 'snapshots')).sort().join() === '2026-05-01.json,2026-05-02.json');
let err = ''; try { B.backupMap(into, '../x', map1); } catch (e) { err = e.message; }
ok('bad map id refused', /bad map id/.test(err));

(async () => {
  // ── backupProject: one map offline does not stop the others ──
  const res = await B.backupProject(into, [{ id: 'AB12C', name: 'Test map' }, { id: 'ZZ9' }], async id => { if (id === 'ZZ9') throw Object.assign(new Error('CalTopo could not be reached'), { offline: true }); return map2; });
  ok('project: a result per map', res.length === 2 && res[0].ok && res[0].changed && !res[1].ok && res[1].offline, res);

  // ── the worker's regular task: off until switched on, hourly, a failure tried again after 15 min ──
  let clock = T0; const calls = [];
  let failNext = false;
  const W = makeWorker({ library: { device: () => 'pcAAAA', projDir: pid => (pid === 'p1' ? proj : null) }, userFiles: path.join(dir, 'w'), now: () => clock, pollMs: 1e9,
    periodic: { 'caltopo-backup': { label: 'CalTopo backup', everyMs: 3600e3, run: async pid => { calls.push(pid); if (failNext) throw new Error('No CalTopo key on this computer'); return { note: '1 change' }; } } } });
  W.setConfig({ enabled: true, name: 'Test Rig', projects: ['p1'] });
  await W.runTasks();
  ok('task: off by default', calls.length === 0 && W.config().tasks['caltopo-backup'] === false);
  W.setConfig({ tasks: { 'caltopo-backup': true } });
  await W.runTasks();
  ok('task: runs once switched on', calls.length === 1);
  clock += 30 * 60e3; await W.runTasks();
  ok('task: not again within the hour', calls.length === 1);
  clock += 31 * 60e3; failNext = true; await W.runTasks();
  ok('task: again after an hour', calls.length === 2);
  clock += 10 * 60e3; await W.runTasks();
  ok('task: a failure waits 15 minutes', calls.length === 2);
  clock += 6 * 60e3; failNext = false; await W.runTasks();
  ok('task: tried again after 15 minutes', calls.length === 3);
  W.beat(true);
  const hb = JSON.parse(fs.readFileSync(path.join(proj, '.flex', 'workers', 'pcAAAA.json'), 'utf8'));
  ok('heartbeat: shows the task, when it ran and how', hb.tasks['caltopo-backup'] && hb.tasks['caltopo-backup'].ok && hb.tasks['caltopo-backup'].note === '1 change' && hb.tasks['caltopo-backup'].at === clock, hb.tasks);
  ok('config file: the task switch stays on this computer', JSON.parse(fs.readFileSync(path.join(dir, 'w', 'worker.json'), 'utf8')).tasks['caltopo-backup'] === true);
  W.stop();

  // ── the project's CalTopo maps, from its layers ──
  const lib = require('../library');
  lib.setProject('px1', 'Test Basin');
  lib.append('p-px1', { op: 'layer.set', layer: 'L1', kind: 'caltopo', url: 'https://caltopo.com/m/AB12C', name: 'CalTopo map', removed: false }, 'px1');
  lib.append('p-px1', { op: 'layer.set', layer: 'L2', kind: 'pointcloud', url: 'https://example.org/ept.json', name: 'Cloud', removed: false }, 'px1');
  lib.append('p-px1', { op: 'layer.set', layer: 'L3', kind: 'caltopo', url: 'https://caltopo.com/m/QQ7', name: 'Old map', removed: false }, 'px1');
  lib.append('p-px1', { op: 'layer.set', layer: 'L3', removed: true }, 'px1');
  const ms = lib.caltopoMaps('px1');
  ok('caltopoMaps: the project\'s live CalTopo layers only', ms.length === 1 && ms[0].id === 'AB12C', ms);
  ok('caltopoMaps: bad id', lib.caltopoMaps('../x').length === 0);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
