// The entrance heights check: the rules (client/src/modules/entrance-heights.js). Made-up caves "Sample Hollow" and
// "Example Pit" at generic coordinates, made-up heights.
//
//   node tools/test_entrance_heights.js
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const E = require('./load_classic')(path.join(ROOT, 'client', 'src', 'modules', 'entrance-heights.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 600) : '')); } };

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
const a1 = by('Sample Hollow.plt', 'A1');
ok('rows: the marker at the placement lends its name and z', a1.role === 'placed' && a1.stored === 500 && a1.zTag === 503 && a1.point === 'Main entrance' && a1.cave === 'Sample Hollow', a1);
ok('rows: with no marker the cave is named by its file, without the extension', by('Example Pit.plt', 'P1').cave === 'Example Pit' && by('Example Pit.plt', 'P1').file === 'Example Pit.plt');
ok('rows: a pin keeps its own height', by('Sample Hollow.plt', 'B7').stored === 512.4 && by('Sample Hollow.plt', 'B7').zTag === null);
ok('rows: a marker with a z that holds nothing is listed on its own', by('Sample Hollow.plt', 'C2').role === 'marker' && by('Sample Hollow.plt', 'C2').stored === null && by('Sample Hollow.plt', 'C2').zTag === 530);
ok('rows: a marker elsewhere is not taken for the placement', by('Example Pit.plt', 'P1').zTag === null && by('Example Pit.plt', 'P1').point === '');
ok('rows: nothing in, nothing out', E.rows(null, null).length === 0 && E.rows({}, []).length === 0);

// ── judge ──
const g = (h, t = 'world', exact = true) => ({ h, t, exact });
let j = E.judge(a1, g(500.6));
ok('judge: the worse of stored and marker counts (stored fits, the z on the marker does not)', j.verdict === 'off' && j.dStored === -0.6 && j.dTag === 2.4 && j.worst === 2.4, j);
j = E.judge(by('Example Pit.plt', 'P1'), g(639.2));
ok('judge: ok', j.verdict === 'ok' && j.dStored === 0.8 && j.dTag === null && !j.patch, j);
j = E.judge(by('Example Pit.plt', 'P1'), g(651, 'world+abc'));
ok('judge: stored below a project DEM', j.verdict === 'off' && j.dStored === -11 && j.patch && /11\.0 m below the ground/.test(E.line(j)) && /project DEM/.test(E.line(j)), E.line(j));
j = E.judge(by('Example Pit.plt', 'P1'), g(0, 'flat'));
ok('judge: no terrain loaded says unknown, never off', j.verdict === 'unknown' && j.ground === null && /no terrain/.test(E.line(j)), E.line(j));
j = E.judge(by('Example Pit.plt', 'P1'), g(700, 'world', false));
ok('judge: a coarse reading says unknown, with the numbers', j.verdict === 'unknown' && j.dStored === -60 && /coarse/.test(E.line(j)), E.line(j));
j = E.judge(by('Example Pit.plt', 'P1'), null);
ok('judge: no answer says unknown', j.verdict === 'unknown' && /Ground unknown/.test(E.line(j)));
j = E.judge(by('Example Pit.plt', 'P1'), g(640, 'flat+abc'));
ok('judge: a project DEM over no world terrain still answers', j.verdict === 'ok' && j.patch);
j = E.judge(by('Example Pit.plt', 'P1'), g(642.5), 5);
ok('judge: the tolerance can be given', j.verdict === 'ok' && E.judge(by('Example Pit.plt', 'P1'), g(642.5)).verdict === 'off');
j = E.judge(rows.find(r => r.role === 'utm'), null);
ok('judge: a file placed by its own coordinates is skipped and says so', j.verdict === 'skipped' && /Not checked/.test(E.line(j)));
j = E.judge(by('Sample Hollow.plt', 'C2'), g(529.5));
ok('judge: a marker only is judged by its z', j.verdict === 'ok' && j.dTag === 0.5 && /marker says 530\.0 m/.test(E.line(j)), E.line(j));
j = E.judge({ role: 'placed', lon: 1, lat: 1, stored: null, zTag: null }, g(10));
ok('judge: no stored height is unknown', j.verdict === 'unknown' && /no height is stored/.test(j.why));

// ── summary ──
const judged = [E.judge(a1, g(500.6)), E.judge(by('Sample Hollow.plt', 'B7'), g(512)), E.judge(by('Example Pit.plt', 'P1'), g(651)), E.judge(rows.find(r => r.role === 'utm'), null), E.judge(by('Sample Hollow.plt', 'C2'), null)];
const s = E.summary(judged);
ok('summary: counts and the worst', s.n === 5 && s.off === 2 && s.ok === 1 && s.skipped === 1 && s.unknown === 1 && s.worst.station === 'P1', s);
ok('line: on the ground', /on the ground/.test(E.line(E.judge(by('Example Pit.plt', 'P1'), g(640)))));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
