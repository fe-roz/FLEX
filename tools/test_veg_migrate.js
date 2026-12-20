// veg_migrate.js: vegetation sets kept with the old Vegetation shapes panel become processed areas (once, nothing deleted).
// Made-up numbers around 45.12, -100.57. Run: node tools/test_veg_migrate.js
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { migrate, ringOf } = require('../veg_migrate');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i).slice(0, 400) : '')); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vegmig-'));
const saved = path.join(tmp, 'veg'), areas = path.join(tmp, 'areas');
const mk = (id, files) => { const d = path.join(saved, id); fs.mkdirSync(d, { recursive: true }); for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(d, n), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); return d; };
const RING = [[-100.58, 45.12], [-100.57, 45.12], [-100.57, 45.13], [-100.58, 45.13]];
const veg = { origin: { lon: -100.575, lat: 45.125 }, bbox: [-400, -500, 400, 500], shapes: { trees: 12, brush: 3 }, shell: { triangles: 99 } };
mk('v1', { 'meta.json': { id: 'v1', name: 'Test ridge, medium', project: 'p1', date: '2026-10-01T00:00:00Z' }, 'veg.json': veg, 'shapes.bin': Buffer.alloc(16), 'shell.bin': Buffer.alloc(8), 'preview.png': 'png',
  'params.json': { source: { ept: 'https://example.org/a/ept.json', ept_also: ['https://example.org/b/ept.json', 'file:///nope'] }, area: RING, detail: 'high' } });
mk('v2', { 'meta.json': { id: 'v2', name: '' }, 'veg.json': veg, 'shapes.bin': Buffer.alloc(4) });          // no params: the bbox rectangle
mk('v3', { 'meta.json': { id: 'v3', name: 'broken' } });                                                    // no veg.json
fs.mkdirSync(path.join(saved, 'bad name!'), { recursive: true });

const logs = [];
const moved = migrate({ savedRoot: saved, areasRoot: areas, log: m => logs.push(m) });
ok('two sets moved, the broken one left', moved.length === 2 && moved.map(m => m.from).sort().join() === 'v1,v2', moved);
ok('the broken one is named in the log', logs.some(l => /v3: no veg\.json/.test(l)), logs);
const byFrom = Object.fromEntries(moved.map(m => [m.from, m]));
const A1 = JSON.parse(fs.readFileSync(path.join(areas, byFrom.v1.area, 'area.json'), 'utf8'));
ok('area: name, no project, closed ring from params', A1.name === 'Test ridge, medium' && A1.project === '' && A1.ring.length === 5 && A1.ring[0].join() === A1.ring[4].join() && A1.ring[1].join() === RING[1].join(), A1);
ok('area: km2 about 0.87', A1.km2 > 0.7 && A1.km2 < 1.0, A1.km2);
ok('area: where it came from', A1.movedFrom.kind === 'vegetation set' && A1.movedFrom.id === 'v1' && A1.movedFrom.project === 'p1');
ok('area: lidar http only', A1.lidar.join() === 'https://example.org/a/ept.json,https://example.org/b/ept.json', A1.lidar);
const R1 = A1.results.veg;
ok('veg result: detail, counts, date, ringKey, bytes', R1.detail === 'high' && R1.coarse === false && R1.summary.trees === 12 && R1.summary.brush === 3 && R1.date === '2026-10-01T00:00:00Z'
  && R1.ringKey === A1.ring.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(';') && R1.bytes === 16 + 8 + 3 + JSON.stringify(veg).length, R1);
ok('veg files copied (shell.bin too, so nothing is lost)', ['veg.json', 'shapes.bin', 'shell.bin', 'preview.png'].every(f => fs.existsSync(path.join(areas, byFrom.v1.area, 'veg', f))));
ok('old folder kept, marked', fs.existsSync(path.join(saved, 'v1', 'shapes.bin')) && JSON.parse(fs.readFileSync(path.join(saved, 'v1', 'migrated.json'), 'utf8')).area === byFrom.v1.area);
const A2 = JSON.parse(fs.readFileSync(path.join(areas, byFrom.v2.area, 'area.json'), 'utf8'));
ok('no params: bbox rectangle, default name and detail, no ringKey', A2.ring.length === 5 && A2.name === 'Vegetation shapes' && A2.results.veg.detail === 'medium' && A2.results.veg.ringKey === undefined && A2.lidar.length === 0, A2);
ok('bbox rectangle is about 0.8 x 1 km', A2.km2 > 0.7 && A2.km2 < 0.9, A2.km2);
ok('runs once', migrate({ savedRoot: saved, areasRoot: areas }).length === 0 && fs.readdirSync(areas).length === 2);
ok('no saved folder: nothing to do', migrate({ savedRoot: path.join(tmp, 'none'), areasRoot: areas }).length === 0);
ok('ringOf: too few points and no bbox → null', ringOf({ area: [[0, 0], [1, 1]] }, {}) === null);

// the moved area is listed and its veg served by areas_api
const api = require('../areas_api')({ python: 'python3', root: areas, terrainGen: { jobs: {}, handle() {} } });
const { Readable, Writable } = require('stream');
const call = rest => new Promise(resolve => {
  const req = Readable.from([]); req.method = 'GET'; const chunks = [];
  const rs = Object.assign(new Writable({ write(c, e, cb) { chunks.push(c); cb(); } }), { code: 200, writeHead(c) { this.code = c; }, setHeader() {} });
  const end = rs.end.bind(rs); rs.end = t => { if (t) chunks.push(Buffer.from(t)); end(); };
  rs.on('finish', () => resolve({ code: rs.code, buf: Buffer.concat(chunks) }));
  api.handle(req, rs, rest, {});
});
(async () => {
  const L = JSON.parse((await call('')).buf.toString());
  ok('areas_api lists both moved areas', L.ok && L.areas.length === 2 && L.areas.every(a => a.project === ''), L);
  const f = await call('file/' + byFrom.v1.area + '/veg/shapes.bin');
  ok('areas_api serves the moved shapes.bin', f.code === 200 && f.buf.length === 16, { code: f.code, n: f.buf.length });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
