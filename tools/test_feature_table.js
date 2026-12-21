// Tests of feature-table-core.js — the Surface table's rows, filters, sorting, selection and bulk records.
// Made-up data.   node tools/test_feature_table.js
'use strict';
const path = require('path');
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));
// client/ is "type": "module", so the classic script is run in a sandbox that has `module` (as the page has `window`).
const fs = require('fs'), vm = require('vm');
const sb = { module: { exports: {} }, Intl }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'modules', 'feature-table-core.js'), 'utf8'), sb);
const C = sb.module.exports;
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };

let seq = 0;
const E = (op, d) => Object.assign({ t: '2001-01-0' + (1 + (seq % 9)) + 'T00:00:00.000Z', who: 'T', op, dev: 'd1', seq: ++seq, id: 'd1.' + seq }, d);
const log = [
  E('group.set', { group: 'gA', name: 'Area A', parent: '' }), E('group.set', { group: 'gB', name: 'Trip 2', parent: 'gA' }), E('group.set', { group: 'gC', name: 'Other', parent: '' }),
  E('feature.set', { feature: 'p1', kind: 'point', name: 'Pit 10', desc: 'needs a rope', group: 'gA', coords: [[-100.5, 45.1, 300]] }),
  E('feature.set', { feature: 'p2', kind: 'point', name: 'Pit 9', desc: '', group: 'gB', coords: [[-100.6, 45.2, 310]], style: { color: '#ff0000' } }),
  E('feature.set', { feature: 'p3', kind: 'point', name: 'Sink 1', desc: 'Éboulis', group: '', coords: [[-100.7, 45.3, 0]] }),
  E('feature.set', { feature: 'p4', kind: 'point', name: 'pit 10', desc: '', group: 'gC', coords: [[-100.5, 45.1, 300]] }),            // entered twice
  E('feature.set', { feature: 'p5', kind: 'point', name: 'Pit 10', desc: '', group: 'gC', coords: [[-100.50001, 45.1, 300]] }),         // a metre away: a separate thing
  E('feature.set', { feature: 'l1', kind: 'line', name: 'Track 1', desc: '', group: 'gB', coords: [[-100.5, 45.1, 0], [-100.52, 45.12, 0], [-100.54, 45.15, 0]] }),
  E('feature.set', { feature: 'a1', kind: 'area', name: 'Area 1', desc: '', group: '', coords: [[-100.1, 45.0], [-100.0, 45.0], [-100.0, 45.1]] }),
  E('feature.set', { feature: 'gone', kind: 'point', name: 'Gone', group: '', coords: [[-100, 45]] }), E('feature.set', { feature: 'gone', removed: true }),
];
const P = FL.replayProject(log, 'x');
const rows = C.rowsOf(FL, P);
ok('one row per live feature', rows.length === 7 && !rows.some(r => r.id === 'gone'), rows.map(r => r.id));
ok('a row has its folder path, place and number of points', (() => { const r = rows.find(x => x.id === 'l1'); return r.folder === 'Area A › Trip 2' && r.n === 3 && r.lat === 45.12 && r.lon === -100.52; })(), rows.find(x => x.id === 'l1'));
const ids = l => l.map(r => r.id).join();
ok('words: every word, in the name, description or folder; accents and case ignored', ids(C.filterRows(rows, { q: 'pit rope' })) === 'p1' && ids(C.filterRows(rows, { q: 'eboulis' })) === 'p3' && C.filterRows(rows, { q: 'trip' }).length === 2);
ok('kinds', C.filterRows(rows, { kinds: new Set(['line', 'area']) }).length === 2 && C.filterRows(rows, { kinds: new Set() }).length === 7);
ok('a folder alone, with its subfolders, and "not in a folder"', C.filterRows(rows, { group: 'gA' }).length === 1 && C.filterRows(rows, { group: 'gA', sub: true, under: C.groupsUnder(P, 'gA') }).length === 3 && ids(C.sortRows(C.filterRows(rows, { group: '' }), 'name')) === 'a1,p3');
ok('in view: a box of the map', ids(C.filterRows(rows, { box: { w: -100.65, e: -100.55, s: 45.15, n: 45.25 } })) === 'p2');
ok('sort by name reads numbers as numbers', ids(C.sortRows(rows.filter(r => /pit/i.test(r.name) && r.id !== 'p4' && r.id !== 'p5'), 'name')) === 'p2,p1');
ok('sort by kind, by latitude, reversed', C.sortRows(rows, 'kind')[6].kind === 'area' && C.sortRows(rows, 'lat', 'desc')[0].id === 'p3' && C.sortRows(rows, 'lat')[0].id === 'a1');
const view = C.sortRows(rows, 'name');
ok('shift-click takes the range, either way', C.rangeIds(view, view[1].id, view[3].id).length === 3 && C.rangeIds(view, view[3].id, view[1].id).join() === C.rangeIds(view, view[1].id, view[3].id).join());
ok('twins: same kind, name and place; a metre away is not one', (() => { const t = C.twins(rows); return t.has('p1') && t.has('p4') && !t.has('p5') && t.size === 2; })(), [...C.twins(rows)]);
const mv = C.moveOps(P, ['p1', 'p2', 'p3', 'gone', 'nope'], 'gA');
ok('move: only the ones not there already, none for removed or unknown', mv.length === 2 && mv.every(o => o.op === 'feature.set' && o.group === 'gA') && mv.map(o => o.feature).join() === 'p2,p3', mv);
ok('move to the top level', C.moveOps(P, ['p1', 'p3'], '').map(o => o.feature).join() === 'p1');
const P2 = FL.replayProject(log.concat(mv.map(o => E(o.op, o))), 'x');
ok('the records move them when replayed, and keep everything else', P2.features.p2.group === 'gA' && P2.features.p3.group === 'gA' && P2.features.p2.name === 'Pit 9' && P2.features.p2.style.color === '#ff0000' && P2.features.p2.coords[0][0] === -100.6);
const co = C.colourOps(P, ['p1', 'p2'], '#ff0000');
ok('colour: only where it differs', co.length === 1 && co[0].feature === 'p1' && co[0].style.color === '#ff0000');
ok('colour back to the folder’s', (() => { const o = C.colourOps(P, ['p2'], ''); return o.length === 1 && !('color' in o[0].style); })());
ok('delete: removed records, undone by one more record', (() => { const rm = C.removeOps(P, ['p1', 'gone']); const P3 = FL.replayProject(log.concat(rm.map(o => E(o.op, o))), 'x'); return rm.length === 1 && P3.features.p1.removed === true && FL.liveFeatures(P3).length === 6; })());
// size: 50 000 rows filter and sort fast
{
  const big = []; for (let i = 0; i < 50000; i++) big.push(E('feature.set', { feature: 'b' + i, kind: 'point', name: 'Point ' + (i * 7919 % 50000), desc: i % 3 ? '' : 'note ' + i, group: i % 2 ? 'gA' : '', coords: [[-100 - i * 1e-5, 45 + i * 1e-5, 0]] }));
  const PB = FL.replayProject(log.slice(0, 3).concat(big), 'x');
  let t = Date.now(); const rb = C.rowsOf(FL, PB); const tRows = Date.now() - t;
  t = Date.now(); const fb = C.sortRows(C.filterRows(rb, { q: 'point 12' }), 'name'); const tFilter = Date.now() - t;
  t = Date.now(); C.sortRows(rb, 'lat', 'desc'); C.twins(rb); const tSort = Date.now() - t;
  ok('50 000 features: rows, a filter and a sort each well under a second', rb.length === 50000 && fb.length > 100 && tRows < 1500 && tFilter < 1000 && tSort < 1500, { tRows, tFilter, tSort });
}
console.log(`${fail ? 'FAILED' : 'ok'} ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
