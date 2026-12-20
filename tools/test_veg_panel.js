// veg-panel.js, the pure parts: number and size words, the count line under a result.
// Run: node tools/test_veg_panel.js
'use strict';
const path = require('path');
const M = require('./load_classic')(path.join(__dirname, '..', 'client', 'src', 'modules', 'veg-panel.js'));
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
ok('fmtN groups thousands with a space', M.fmtN(12340) === '12 340' && M.fmtN(210000) === '210 000' && M.fmtN(7) === '7' && M.fmtN(null) === '0');
ok('fmtBytes', M.fmtBytes(500000) === '0.5 MB' && M.fmtBytes(3100000) === '3.1 MB' && M.fmtBytes(12000) === '12 KB' && M.fmtBytes(96) === '96 B');
const l = M.countLines({ shapes: { trees: 12340, brush: 5120 }, shell: { triangles: 210000 } }, { 'shapes.bin': 500000, 'shell.bin': 3100000 });
ok('countLines: tree shapes only (an old Canopy cloud is not listed)', l.length === 1 && l[0] === 'Tree shapes: 12 340 trees, 5 120 brush patches, 0.5 MB', l);
ok('countLines: one tree, nothing', M.countLines({ shapes: { trees: 1, brush: 1 } }, {}).join() === 'Tree shapes: 1 tree, 1 brush patch, 0 B' && M.countLines({}, {}).length === 0);
ok('no build, keep or saved helpers left', M.buildParams === undefined && M.savedLine === undefined);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
