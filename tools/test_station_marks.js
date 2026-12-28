// Pure part of client/src/modules/station-marks.js: where the marks of the stations on the screen go.
//   node tools/test_station_marks.js
'use strict';
const { arrange, MAX_ROWS } = require('./load_classic')(require('path').join(__dirname, '..', 'client', 'src', 'modules', 'station-marks.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const st = (x, y, d, lead, rope = 0, chest = 0, more = {}) => Object.assign({ x, y, d, names: d <= 60, kinds: { lead, rope, chest }, rows: Array(lead + rope + chest).fill(120) }, more);
const covers = (a, b) => a[0] < b[2] - 0.01 && a[2] > b[0] + 0.01 && a[1] < b[3] - 0.01 && a[3] > b[1] + 0.01;
const clash = R => { const B = R.filter(r => r.box); for (let i = 0; i < B.length; i++) for (let j = 0; j < i; j++) if (covers(B[i].box, B[j].box)) return [B[i], B[j]]; return null; };
const all = R => R.reduce((n, r) => n + (r.of ? r.kinds.lead + r.kinds.rope + r.kinds.chest : 0), 0);

let R = arrange([st(500, 400, 20, 1)]);
ok('one lead: a list of one, its icon right above the station, no line', R[0].mode === 'list' && R[0].box[0] === 482 && R[0].box[3] === 390 && R[0].side === 1 && !R[0].line, R);
R = arrange([st(500, 400, 20, 2, 1, 1)]);
ok('two leads, rigging and a chest: a line each', R[0].mode === 'list' && R[0].box[3] - R[0].box[1] === 4 * 27, R);
R = arrange([st(500, 400, 20, 12)]);
ok('many: the list stays short', R[0].box[3] - R[0].box[1] === MAX_ROWS * 27, R);
R = arrange([st(500, 400, 20, 3, 1), st(530, 410, 22, 2), st(480, 390, 25, 1, 1, 1)]);
ok('three close stations: each has its own list, none over another', R.every(r => r.mode === 'list') && !clash(R), R);
ok('… and none over a station', R.every(r => [[500, 400], [530, 410], [480, 390]].every(([x, y]) => !(r.box[0] < x && r.box[2] > x && r.box[1] < y && r.box[3] > y))), R);
R = arrange([st(500, 400, 900, 2, 1), st(700, 400, 900, 1)]);
ok('farther than names can be read: an icon a kind', R.every(r => r.mode === 'kinds') && R[0].box[2] - R[0].box[0] === 74, R);
R = arrange([st(500, 400, 900, 2, 1), st(504, 402, 901, 1), st(502, 399, 950, 0, 0, 1)]);
ok('far away, on top of each other: one mark with all their numbers', R[0].mode === 'many' && R[1].mode === 'in' && R[2].mode === 'in' && R[0].kinds.lead === 3 && R[0].kinds.rope === 1 && R[0].kinds.chest === 1 && R[0].of.length === 3, R);
R = arrange([st(500, 400, 30, 1), st(505, 400, 40, 1, 0, 0, { first: true })]);
ok('the selected station has the first choice of a place', R[1].place === 0, R);
const one = arrange([st(500, 400, 30, 2), st(560, 395, 31, 2)]), two = arrange([st(500, 400, 31, 2, 0, 0, { was: one[0] }), st(560, 395, 30, 2, 0, 0, { was: one[1] })]);
ok('the camera moves a little: the lists stay where they are', two.every((r, i) => r.mode === one[i].mode && r.place === one[i].place), [one, two]);

// Any picture: nothing over anything, nothing lost.
let seed = 7; const rnd = n => (seed = (seed * 16807) % 2147483647) % n;
let bad = null, lost = null, ms = 0;
for (let t = 0; t < 60; t++) {
  const S = Array.from({ length: 5 + rnd(300) }, () => st(rnd(1400), rnd(800), 5 + rnd(t % 2 ? 250 : 2900), 1 + rnd(4), rnd(3) === 0 ? 1 : 0, rnd(3) === 0 ? 1 + rnd(2) : 0));
  const t0 = performance.now(), Q = arrange(S); ms = Math.max(ms, performance.now() - t0);
  bad = bad || clash(Q); if (all(Q) !== S.reduce((n, s) => n + s.rows.length, 0)) lost = t;
}
ok('60 made-up pictures of up to 300 stations: no mark over another', !bad, bad);
ok('… and every thing counted', lost === null, lost);
console.log(`${pass} passed, ${fail} failed · slowest picture ${ms.toFixed(0)} ms`);
process.exit(fail ? 1 : 0);
