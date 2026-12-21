// The entrance heights check: the rules (client/src/modules/entrance-heights.js). Entrances are judged against the
// LiDAR only, with every class counted. Made-up caves "Sample Hollow" and "Example Pit" at generic coordinates,
// made-up heights and made-up returns; the point cloud is a stand-in with Potree's profile-request shape.
//
//   node tools/test_entrance_heights.js
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const E = require('./load_classic')(path.join(ROOT, 'client', 'src', 'modules', 'entrance-heights.js'));
const { serveOnce } = require('./load_classic')(path.join(ROOT, 'client', 'src', 'modules', 'section-math.js'));
const fakeProfileCloud = require('./fake_potree_profile');

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 700) : '')); } };

const cavefiles = {
  'Sample Hollow.plt': { h: 'a', place: { mode: 'anchor', station: 'A1', lat: 10.0001, lon: 20.0001, elev: 500, controlPoints: [{ station: 'B7', lat: 10.002, lon: 20.003, elev: 512.4 }] } },
  'Example Pit.plt': { h: 'b', place: { mode: 'anchor', station: 'P1', lat: 10.01, lon: 20.01, elev: 640 } },
  'By Grid.plt': { h: 'c', place: { mode: 'utm', zone: 10 } },
  'Gone.plt': { h: 'd', removed: true, place: { mode: 'anchor', station: 'G1', lat: 10.5, lon: 20.5, elev: 1 } },
  'Unplaced.plt': { h: 'e' },
};
const tags = [
  { cave: 'Sample Hollow', cid: 'c1', file: 'Sample Hollow.plt', station: 'A1', point: 'Main entrance', at: [20.0001, 10.0001], z: 503 },
  { cave: 'Sample Hollow', cid: 'c1', file: 'Sample Hollow.plt', station: 'C2', point: 'Upper entrance', at: [20.004, 10.004], z: 530 },
  { cave: 'Example Pit', cid: 'c2', file: 'Example Pit.plt', station: 'P1', point: 'Moved marker', at: [20.02, 10.02] },
];

// ── rows ──
const rows = E.rows(cavefiles, tags);
const by = (file, station) => rows.find(r => r.file === file && r.station === station);
ok('rows: placed station, pin, marker with a z, file by its own coordinates; removed and unplaced files left out',
  rows.length === 5 && rows.filter(r => r.role === 'placed').length === 2 && rows.filter(r => r.role === 'pinned').length === 1 &&
  rows.filter(r => r.role === 'marker').length === 1 && rows.filter(r => r.role === 'utm').length === 1 && !rows.some(r => /Gone|Unplaced/.test(r.file)), rows);
const a1 = by('Sample Hollow.plt', 'A1'), p1 = by('Example Pit.plt', 'P1');
ok('rows: the marker at the placement lends its name and z', a1.role === 'placed' && a1.stored === 500 && a1.zTag === 503 && a1.point === 'Main entrance' && a1.cave === 'Sample Hollow', a1);
ok('rows: with no marker the cave is named by its file, without the extension', p1.cave === 'Example Pit' && p1.file === 'Example Pit.plt');
ok('rows: a pin keeps its own height', by('Sample Hollow.plt', 'B7').stored === 512.4 && by('Sample Hollow.plt', 'B7').zTag === null);
ok('rows: a marker with a z that holds nothing is listed on its own', by('Sample Hollow.plt', 'C2').role === 'marker' && by('Sample Hollow.plt', 'C2').stored === null && by('Sample Hollow.plt', 'C2').zTag === 530);
ok('rows: a marker elsewhere is not taken for the placement', p1.zTag === null && p1.point === '');
ok('rows: nothing in, nothing out', E.rows(null, null).length === 0 && E.rows({}, []).length === 0);

// ── samples: every return within the radius, whatever its class ──
// returns as [east m, north m, height, class] around the spot
const sampleOf = (list, names = ['Cloud A'], src = 0, s = E.newSample(names)) => {
  const xyz = new Float32Array(list.length * 3), cls = new Uint8Array(list.length);
  list.forEach((p, i) => { xyz[i * 3] = p[0]; xyz[i * 3 + 1] = p[1]; xyz[i * 3 + 2] = p[2]; cls[i] = p[3]; });
  E.addReturns(s, xyz, list.length, null, [0, 0], 1, 1, cls, src);
  return s;
};
const around = [[0.5, 0, 639.6, 2], [1, 1, 640.4, 2], [-2, 0.5, 641, 3], [0.2, -0.3, 634, 7], [0, 0.4, 633.2, 7], [1.5, -1, 655, 18], [2.9, 0, 640, 1], [5, 0, 640, 2], [0, -3.2, 640, 7]];
let s = sampleOf(around);
ok('sample: the returns within 3 m are kept, the two further out are not', s.n === 7 && s.z.length === 7 && s.cls.length === 7, s.n);
ok('sample: no class is dropped (ground, vegetation, unclassified, low noise, high noise)', [2, 3, 1, 7, 18].every(c => s.cls.includes(c)), s.cls);
let z2 = E.newSample(['Cloud A']);
E.addReturns(z2, new Float32Array([10, 20, 130]), 1, [100, 200, 1000], [110.5, 220], 2, 2, new Uint8Array([7]), 0);
ok('sample: the cloud\'s offset, the frame\'s scale and the height stretch are undone', z2.n === 1 && Math.abs(z2.dh[0] - 1) < 1e-6 && z2.z[0] === 565 && z2.cls[0] === 7, z2);
let nc = E.newSample(['Cloud A']); E.addReturns(nc, new Float32Array([0, 0, 5]), 1, null, [0, 0], 1, 1, null, 0);
ok('sample: a cloud without classes is still read, and says so', nc.n === 1 && nc.noClass === true);

// ── judge ──
let j = E.judge(p1, s);
ok('judge: a return half a metre away is a match', j.verdict === 'ok' && j.nearStored.d === 0.64 && j.nearStored.cls === 2 && j.nearStored.dz === 0.4 && j.n === 7 && Math.abs(j.zmin - 633.2) < 0.01 && j.zmax === 655, j);
ok('judge: every class is counted, most first', JSON.stringify(j.classes) === JSON.stringify([[2, 2], [7, 2], [1, 1], [3, 1], [18, 1]]), j.classes);
ok('line: stored height, nearest return, its class', /Placed at 640\.0 m · nearest return 0\.6 m away \(0\.4 m above it, ground\)/.test(E.line(j)), E.line(j));
ok('classLine: count, height range, classes by name with the noise classes, the cloud', /7 returns within 3 m, 633\.2 m to 655\.0 m · ground 2, low noise 2, unclassified 1, low vegetation 1, high noise 1 · Cloud A/.test(E.classLine(j)), E.classLine(j));
j = E.judge(Object.assign({}, p1, { stored: 633.5 }), s);
ok('judge: an entrance tied to low noise returns is a match, and the row names the class', j.verdict === 'ok' && j.nearStored.cls === 7 && /low noise/.test(E.line(j)), E.line(j));
j = E.judge(Object.assign({}, p1, { stored: 625 }), s);
ok('judge: 8 m under the lowest return is flagged, with how far and which way', j.verdict === 'off' && j.nearStored.cls === 7 && j.nearStored.dz < -8 && /8\.\d m below it, low noise/.test(E.line(j)) && j.worst > 8, E.line(j));
j = E.judge(a1, sampleOf([[0, 0, 500.2, 2], [0.5, 0.5, 499.8, 2]]));
ok('judge: the worse of the stored height and the marker\'s z counts', j.verdict === 'off' && j.nearStored.d === 0.2 && j.nearTag.d === 2.8 && j.worst === 2.8 && /marker says 503\.0 m · nearest return 2\.8 m away/.test(E.line(j)), E.line(j));
ok('judge: the tolerance can be given', E.judge(a1, sampleOf([[0, 0, 500.2, 2]]), 5).verdict === 'ok');
j = E.judge(p1, null);
ok('judge: no point cloud loaded is unknown, never a match and never off', j.verdict === 'unknown' && /LiDAR unknown: no point cloud is loaded/.test(E.line(j)) && E.classLine(j) === '', E.line(j));
j = E.judge(p1, sampleOf([[30, 0, 640, 2]]));
ok('judge: a cloud with no return near the spot is unknown', j.verdict === 'unknown' && j.n === 0 && /no return within 3 m in the loaded cloud/.test(E.line(j)), E.line(j));
j = E.judge(rows.find(r => r.role === 'utm'), s);
ok('judge: a file placed by its own coordinates is skipped and says so', j.verdict === 'skipped' && /Not checked/.test(E.line(j)));
j = E.judge(by('Sample Hollow.plt', 'C2'), sampleOf([[0, 1, 529.5, 18]]));
ok('judge: a marker only is judged by its z', j.verdict === 'ok' && j.nearTag.cls === 18 && /marker says 530\.0 m · nearest return 1\.1 m away \(0\.5 m above it, high noise\)/.test(E.line(j)), E.line(j));
j = E.judge({ role: 'placed', lon: 1, lat: 1, stored: null, zTag: null }, s);
ok('judge: no stored height is unknown, the LiDAR still described', j.verdict === 'unknown' && /no height is stored/.test(j.why) && /7 returns/.test(E.classLine(j)));
let two = sampleOf([[0, 0, 640.1, 2]], ['Cloud A', 'Cloud B'], 0); sampleOf([[0.02, 0, 639.98, 7]], null, 1, two);
j = E.judge(p1, two);
ok('judge: with two clouds the row says which one answered', j.verdict === 'ok' && j.nearStored.cloud === 'Cloud B' && /low noise, Cloud B\)/.test(E.line(j)) && /2 clouds: Cloud A, Cloud B/.test(E.classLine(j)), E.line(j) + ' | ' + E.classLine(j));
j = E.judge(p1, nc);
ok('classLine: a cloud without classes says so', /no classes in this cloud/.test(E.classLine(E.judge(Object.assign({}, p1, { stored: 5 }), nc))));
ok('class names: the standard ones, any other by its number', E.className(7) === 'low noise' && E.className(18) === 'high noise' && E.className(64) === 'class 64');

// ── summary ──
const judged = [E.judge(p1, s), E.judge(Object.assign({}, p1, { stored: 625 }), s), E.judge(a1, sampleOf([[0, 0, 500.2, 2]])), E.judge(rows.find(r => r.role === 'utm'), null), E.judge(by('Sample Hollow.plt', 'C2'), null)];
const sm = E.summary(judged);
ok('summary: counts and the worst', sm.n === 5 && sm.off === 2 && sm.ok === 1 && sm.skipped === 1 && sm.unknown === 1 && sm.worst.stored === 625, sm);

// ── read: Potree's profile request, on a stand-in cloud ──
// The stand-in holds returns in metres east / north of (20.01, 10.01) and answers a profile request as Potree does:
// positions less the cloud's own position, every attribute beside them, in chunks, a step per update().
const LON0 = 20.01, LAT0 = 10.01, MX = 111320 * Math.cos(LAT0 * Math.PI / 180), MY = 110540;
const proj4 = () => ({ forward: p => [LON0 + p[0] / MX, LAT0 + p[1] / MY], inverse: p => [(p[0] - LON0) * MX, (p[1] - LAT0) * MY] });
function fakeCloud(name, list, { zs = 1, sync = false, never = false, noCls = false } = {}) {
  const pc = { name, position: { x: 7, y: -3, z: 100 }, matrixWorld: { elements: Object.assign(new Array(16).fill(0), { 10: zs }) }, profileRequests: [], asked: [] };
  pc.getPointsInProfile = (profile, maxDepth, cb) => {
    pc.asked.push(profile);
    const [a, b] = profile.points, half = profile.width / 2;
    const inside = list.filter(p => p[0] >= Math.min(a.x, b.x) && p[0] <= Math.max(a.x, b.x) && Math.abs(p[1] - a.y) <= half);
    const chunks = [inside.slice(0, Math.ceil(inside.length / 2)), inside.slice(Math.ceil(inside.length / 2))];
    const req = { pointcloud: pc, cancelled: false, cancel() { req.cancelled = true; pc.profileRequests.splice(pc.profileRequests.indexOf(req), 1); cb.onCancel(); },
      update() {
        if (never) return;
        const part = chunks.shift();
        if (part && part.length) {
          const position = new Float32Array(part.length * 3), classification = new Uint8Array(part.length);
          part.forEach((p, i) => { position[i * 3] = p[0] - pc.position.x; position[i * 3 + 1] = p[1] - pc.position.y; position[i * 3 + 2] = p[2] * zs - pc.position.z; classification[i] = p[3]; });
          cb.onProgress({ request: req, points: { segments: [{ points: { numPoints: part.length, data: noCls ? { position } : { position, classification } } }] } });
        }
        if (!chunks.length) { pc.profileRequests.splice(pc.profileRequests.indexOf(req), 1); cb.onFinish({ request: req }); }
      } };
    pc.profileRequests.push(req);
    if (sync) { req.update(); req.update(); }
    return req;
  };
  return pc;
}
(async () => {
  const spots = [{ lon: LON0, lat: LAT0 }, { lon: LON0 + 100 / MX, lat: LAT0 }];
  const A = fakeCloud('Cloud A', around.concat([[100.5, 0, 700, 7], [101, 1, 701.5, 2]]));
  const B = fakeCloud('Cloud B', [[0.1, 0.1, 639.9, 18]], { zs: 1.5 });
  const seen = [];
  const got = await E.read([A, B], spots, { proj4, serveOnce, onProgress: (d, n) => seen.push(d + '/' + n) });
  ok('read: one sample per spot, from both clouds, every class', got.length === 2 && got[0].n === 8 && got[1].n === 2 && got[0].clouds.join() === 'Cloud A,Cloud B' && !got[0].partial, got.map(g => g.n));
  ok('read: the request is the 6 m square around the spot', A.asked.length === 2 && Math.abs(A.asked[0].width - 6) < 0.01 && Math.abs(A.asked[0].points[1].x - A.asked[0].points[0].x - 6) < 0.01, A.asked[0]);
  ok('read: heights come back as drawn, the stretch undone, the cloud named', (n => n.cloud === 'Cloud B' && n.cls === 18 && Math.abs(n.z - 639.9) < 0.01)(E.nearest(got[0], 639.9)), E.nearest(got[0], 639.9));
  ok('read: the noise returns of the first spot are all there', got[0].cls.filter(c => c === 7).length === 2 && got[0].cls.filter(c => c === 18).length === 2, got[0].cls);
  ok('read: progress is told', seen.length === 4 && seen[3] === '4/4', seen);
  ok('read: judged end to end', E.judge(Object.assign({}, p1, { stored: 700.2 }), got[1]).verdict === 'ok' && E.judge(p1, got[1]).verdict === 'off');
  ok('read: requests that answer at once', (await E.read([fakeCloud('Cloud S', around, { sync: true })], [spots[0]], { proj4, serveOnce }))[0].n === 7);
  ok('read: no cloud, or none that can be read, is null (not an empty answer)', await E.read([], spots, { proj4, serveOnce }) === null && await E.read([{ name: 'x' }], spots, { proj4, serveOnce }) === null && await E.read([A], spots, { serveOnce }) === null);
  const N = fakeCloud('Cloud N', around, { never: true });
  const cut = await E.read([N], [spots[0]], { proj4, serveOnce, timeoutMs: 120 });
  ok('read: a reading that never ends is cut short, says so, and its requests are cancelled', cut.length === 1 && cut[0].partial === true && N.profileRequests.length === 0 && /cut short/.test(E.judge(p1, cut[0]).why), cut[0]);
  const noc = await E.read([fakeCloud('Cloud U', [[0, 0, 640, 0]], { noCls: true })], [spots[0]], { proj4, serveOnce });
  ok('read: a cloud without a class attribute is read all the same', noc[0].n === 1 && noc[0].noClass === true);

  // Potree hands a node's returns over again and again (a node d levels down 2^(d-1) times). Each node must count once.
  const lv = [[[0.5, 0, 639.6, 2]], [[1, 1, 640.4, 2], [0.2, -0.3, 634, 7]], [[0, 0.4, 633.2, 7]], [[1.5, -1, 655, 18], [-2, 0.5, 641, 3]], [[2.9, 0, 640, 1]], [[0.1, 0.1, 640, 2], [0.1, 0.1, 640, 2]]];
  const R = fakeProfileCloud('Cloud R', lv);
  const raw = await E.read([R], [spots[0]], { proj4, serveOnce: q => q });
  ok('the stand-in repeats nodes as Potree does when nothing stops it', raw[0].n === 53 && R.served.join() === '1,1,2,4,8,16', [raw[0].n, R.served]);
  const R2 = fakeProfileCloud('Cloud R', lv);
  const once = await E.read([R2], [spots[0]], { proj4, serveOnce });
  ok('read: every node is counted once, however often Potree would repeat it', once[0].n === 9 && R2.served.join() === '1,1,1,1,1,1' && !once[0].partial, [once[0].n, R2.served]);
  ok('read: two separate returns at the same place and height both stay', once[0].z.filter(z => z === 640).length === 3 && once[0].cls.filter(c => c === 7).length === 2 && once[0].cls.filter(c => c === 18).length === 1, once[0].z);
  ok('read: the class counts are the true ones', JSON.stringify(E.judge(p1, once[0]).classes) === JSON.stringify([[2, 4], [7, 2], [1, 1], [3, 1], [18, 1]]), E.judge(p1, once[0]).classes);
  ok('read: without the once-only guard nothing is read at all', await E.read([fakeProfileCloud('Cloud R', lv)], [spots[0]], { proj4 }) === null);

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
