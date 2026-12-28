// Tests of the rigging notes: in the project's log (flexlib rig.*, project_index.js), and in a Rigging spreadsheet (read,
// changed, added, two changes at once, both lists in one file: sheet_files.js) in a made-up workbook (tools/sample_book.js).
// Made-up data, a temp folder.
//
//   node tools/test_rigging.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexrig-'));
const FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js')), IX = require(path.join(root, 'project_index.js')), SB = require('./sample_book.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
let n = 0;
const E = (o, dev = 'a') => { n++; return Object.assign({ id: dev + '.' + n, dev, seq: n, t: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), who: 'Ana' }, o); };
const day = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };

(async () => {
  // ── In the project's log ─────────────────────────────────────────────────
  const cave = E({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave' }), r1 = E({ op: 'rig.set', rig: 'r1', target: 'station:c1:BW14', fields: { no: 2, where: 'Bell pitch', rope: 30 }, base: [] });
  const r2 = E({ op: 'rig.set', rig: 'r2', target: 'station:c1:BW1', fields: { no: 1, where: 'First step', rope: 9 }, base: [] });
  let S = FL.replayProject([cave, r1, r2], 'p');
  ok('kept, in order from the entrance, apart from the leads', FL.liveRigs(S).map(R => R.id).join() === 'r2,r1' && !Object.keys(S.leads).length, S.rigs);
  const c1 = E({ op: 'rig.set', rig: 'r1', fields: { rope: 33 }, prev: { rope: 30 }, base: [r1.id] }), c2 = E({ op: 'rig.set', rig: 'r1', fields: { rope: 36 }, prev: { rope: 30 }, base: [r1.id] }, 'b');
  S = FL.replayProject([cave, r1, r2, c1, c2], 'p');
  ok('changed on two devices: both kept, said', S.rigs.r1.conflicts && S.rigs.r1.conflicts.rope.length === 2 && S.rigs.r1.fields.where === 'Bell pitch', S.rigs.r1);
  S = FL.replayProject([cave, r1, r2, E({ op: 'rig.del', rig: 'r1', base: [r1.id] })], 'p');
  ok('removed; and back', FL.liveRigs(S).length === 1 && FL.liveRigs(FL.replayProject([cave, r1, r2, E({ op: 'rig.del', rig: 'r1' }), E({ op: 'rig.restore', rig: 'r1' })], 'p')).length === 2);
  S = FL.replayProject([cave, r1, r2], 'p');
  const page = IX.html(IX.model(FL, S, FL.replayDocs([])), '', null);
  ok('the project page lists them under the cave', /Rigging \(2\)/.test(page) && page.indexOf('First step') < page.indexOf('Bell pitch') && /Rope \(m\)<\/dt><dd>30/.test(page));
  const B = FL.caveBundle(S, FL.replayDocs([]), 'c1'), moved = FL.caveMoveEntries(B, FL.replayProject([], 'q'), {});
  ok('a cave moved to another project takes them along', B.counts.rigs === 2 && moved.filter(e => e.op === 'rig.set').length === 2 && FL.caveMoveClear(B, S).filter(e => e.op === 'rig.del').length === 2, moved);

  // ── For a cave as a whole, and its station later ─────────────────────────
  const w1 = E({ op: 'rig.set', rig: 'w1', target: 'cave:c1', fields: { where: 'Some pitch', rope: 20 }, base: [] }, 'pc');
  const mv = E({ op: 'rig.set', rig: 'w1', target: 'station:c1:BW5', prevTarget: 'cave:c1', fields: {}, prev: {}, base: [w1.id] });
  const stale = E({ op: 'rig.set', rig: 'w1', target: 'cave:c1', fields: { rope: 22 }, prev: { rope: 20 }, base: [w1.id] }, 'b');      // a phone that never saw the move
  S = FL.replayProject([cave, w1], 'p');
  ok('kept with the cave only', S.rigs.w1.target === 'cave:c1' && FL.caveBundle(S, FL.replayDocs([]), 'c1').counts.rigs === 1 && /Rigging \(1\)/.test(IX.html(IX.model(FL, S, FL.replayDocs([])), '', null)));
  S = FL.replayProject([cave, w1, mv, stale], 'p');
  ok('moved onto a station; a later change by somebody who did not know leaves it there', S.rigs.w1.target === 'station:c1:BW5' && S.rigs.w1.fields.rope === 22, S.rigs.w1);
  S = FL.replayProject([cave, w1, mv, E({ op: 'rig.set', rig: 'w1', target: 'cave:c1', prevTarget: 'station:c1:BW5', fields: {}, prev: {}, base: [mv.id] })], 'p');
  ok('and back (undo)', S.rigs.w1.target === 'cave:c1');

  // ── The spreadsheet, as read ─────────────────────────────────────────────
  const L = FL.readRigSheet(SB.RIG()), a = L.leads[1];
  ok('a line a drop; one with only a number says nothing', L.leads.length === 4 && L.leads.map(x => x.row).join() === '2,3,4,6', L.leads);
  ok('every column', a.station === 'BW14' && JSON.stringify(a.fields) === JSON.stringify({ where: 'Bell pitch', no: 2, type: 'Pit', drop: 21.5, rope: 30, anchors: '2 bolts', rebelays: '1', inplace: 'No', rigged: '2026-06-13', by: 'Ana Example', notes: 'Rub at the lip' }), a);
  ok('a leads list is not one, nor the other way', FL.readRigSheet(SB.ROWS) === null && FL.readLeadSheet(SB.RIG()) === null);
  const ft = FL.readRigSheet([['Cave', 'Station', 'Rope (ft)'], ['Lantern Cave', 'BW1', '100']]);
  ok('feet are read and written as feet', ft.leads[0].fields.rope === 30.48 && FL.leadSheetCell(ft, 'rope', 30.48) === 100, ft);

  // ── Changing it ──────────────────────────────────────────────────────────
  const Pr = SB.project(dir), file = 'Sample Ridge - Overview.xlsx', C = await SB.computer(Pr, path.join(dir, 'sheets')), { api } = C, BOOK = C.of(file).sheet, now = async () => (await SB.read(Pr.at(file))).tabs;
  await SB.write(Pr.at(file), [{ title: 'Leads', rows: SB.ROWS }, { title: 'Rigging', rows: SB.RIG() }]);
  const read = () => C.list(file, 'rigging'), edit = (x, fields, base) => api('change', Object.assign({ kind: 'rigging', who: 'Ana', fields, base, was: { id: x.id, row: x.row, cave: x.cave, station: x.station, fields: x.fields } }, C.of(file)));
  let r = await read();
  ok('one file with both lists: each its own tab', r.tab === 'Rigging' && r.leads.length === 4 && (await C.list(file)).tab === 'Leads', r);
  r = await edit(r.leads[1], { rope: 35, rigged: '2026-12-20' }, { rope: 30, rigged: '2026-06-13' });
  let rows = (await now()).Rigging; const H = rows[0];
  ok('changed: those cells only', rows[2][6] === 35 && rows[2][10] === '2026-12-20' && rows[2][5] === '21,5' && rows[2][12] === 'Rub at the lip' && !(r.waiting || []).length, [rows[2], r.waiting]);
  ok('two columns added, its own Notes used, nothing in the leads', H.slice(13).join() === 'Recently added,FLEX ID' && /^f[0-9a-f]+\./.test(rows[2][14]) && (await now()).Leads[1].length === 21, H);
  const x = r.leads[1];
  await SB.edit(Pr.at(file), (b, t) => { b.set(t('Rigging'), 3, 6, 40); b.set(t('Rigging'), 3, 7, '3 bolts'); });
  await edit(x, { rope: 32, notes: 'Rub at the lip, padded' }, { rope: 35, notes: 'Rub at the lip' });
  rows = (await now()).Rigging;
  ok('the same field changed there: theirs stays, ours in Notes beside the new note', rows[2][6] === 40 && rows[2][7] === '3 bolts' && rows[2][12] === `Rub at the lip, padded · check this: Rope 32 (Ana, ${day()})`, rows[2]);
  r = await api('change', { kind: 'rigging', ...C.of(file), who: 'Ana', fields: { where: 'Second drop', type: 'Pit', rope: 12, notes: 'Sharp edge', rigged: 'in spring' }, add: { cave: 'Lantern Cave', station: 'BW14' } });
  rows = (await now()).Rigging; const nw = rows[6];
  ok('a new one, at a station that has one already: under the last, marked, no status', nw && nw[0] === 'Lantern Cave' && nw[2] === 'Second drop' && nw[3] === 'BW14' && nw[6] === 12 && nw[10] === 'in spring' && nw[12] === 'Sharp edge' && nw[13] === `Ana, ${day()}`, nw);
  ok('and it is read back', r.leads.length === 5 && r.leads[4].id && r.leads[4].fields.where === 'Second drop' && r.leads[4].recent === `Ana, ${day()}`, r.leads[4]);
  const lock = Pr.at('.~lock.' + file + '#'); fs.writeFileSync(lock, '');
  r = await edit(r.leads[0], { inplace: 'No' }, { inplace: 'Yes' });
  ok('open in another program: kept apart from the leads\' changes', r.waiting.length === 1 && !(await C.list(file)).waiting.length, r);
  fs.unlinkSync(lock); r = await read(); rows = (await now()).Rigging;
  ok('saved when it is closed', rows[1][9] === 'No' && !r.waiting.length, rows[1]);

  // ── From the project's log into it ───────────────────────────────────────
  const set = E({ op: 'sheet.set', kind: 'rigging', sheet: BOOK, name: 'Sample Ridge' }), late = E({ op: 'rig.set', rig: 'r9', target: 'station:c1:BW2', fields: { where: 'From a phone', rope: 15 }, base: [] });
  const ch = E({ op: 'rig.set', rig: 'sheet-' + x.id, target: 'station:c1:BW14', fields: { by: 'Bo' }, prev: { by: 'Ana Example' }, sheet: { id: x.id, row: 3, cave: 'Lantern Cave', station: 'BW14', fields: x.fields } });
  S = FL.replayProject([cave, r1, set, late, ch], 'p');
  const go = FL.sheetOutbox(S, FL.LISTS.rigging);
  ok('what a phone added or changed goes; what was there before waits for a person', go.length === 2 && go[0].lead === 'r9' && go[1].was.id === x.id && go[1].base.by === 'Ana Example' && !FL.sheetOutbox(S).length, go);
  r = await api('change', { kind: 'rigging', sheet: BOOK, list: go.map(o => Object.assign({ from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields }, o.was ? { was: o.was, base: o.base } : { add: { cave: 'Lantern Cave', station: 'BW2' } })) });
  rows = (await now()).Rigging;
  ok('both are in it', rows[2][11] === 'Bo' && rows[7][2] === 'From a phone', rows[7]);
  await read(); r = await read();
  ok('and said to be, so the log can note it', r.sent.length === 2 && r.sent.some(f => f.lead === 'r9'), r.sent);
  S = FL.replayProject([cave, r1, set, late, ch].concat(r.sent.map(f => E({ op: 'rig.sheet', rig: f.lead, upto: f.upto, sheet: BOOK }))), 'p');
  ok('then nothing is left to send, and the spreadsheet\'s line is the one shown', !FL.sheetOutbox(S, FL.LISTS.rigging).length && Object.keys(S.rigs).join() === 'r1' && !!S.sheetRigs.r9);

  // ── A line with a cave and no station, given one later ───────────────────
  r = await api('change', { kind: 'rigging', ...C.of(file), who: 'Ana', fields: { where: 'Some pitch', rope: 20 }, add: { cave: 'Lantern Cave', station: '' } });
  let wl = r.leads.find(l => l.fields.where === 'Some pitch');
  ok('Cave filled in, Station empty', wl && wl.cave === 'Lantern Cave' && wl.station === '' && !!wl.id && (await now()).Rigging[wl.row - 1][3] !== 'BW5', wl);
  const sh = E({ op: 'rig.set', rig: 'sheet-' + wl.id, target: 'station:c1:BW5', prevTarget: 'cave:c1', fields: {}, prev: {}, sheet: { id: wl.id, row: wl.row, cave: wl.cave, station: '', fields: wl.fields } });
  const mo = FL.sheetOutbox(FL.replayProject([cave, set, sh], 'p'), FL.LISTS.rigging);
  ok('moved on a phone: only the station goes', mo.length === 1 && mo[0].station === 'BW5' && !Object.keys(mo[0].fields).length, mo);
  r = await api('change', { kind: 'rigging', sheet: BOOK, list: mo.map(o => ({ from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields, was: o.was, base: o.base, station: o.station })) });
  const w2 = r.leads.find(l => l.row === wl.row);
  ok('its Station cell is filled in, and it is still the same line', w2.station === 'BW5' && w2.id === wl.id && w2.fields.rope === 20 && (await now()).Rigging[wl.row - 1][3] === 'BW5' && !r.waiting.length, w2);
  r = await api('change', { kind: 'rigging', ...C.of(file), who: 'Ana', fields: {}, base: {}, station: 'BW6', was: { id: w2.id, row: w2.row, cave: w2.cave, station: '', fields: w2.fields } });
  const w3 = r.leads.find(l => l.row === wl.row);
  ok('it has another station by now: that one stays, ours in Notes', w3.station === 'BW5' && /check this: Station BW6 \(Ana/.test(w3.fields.notes), w3);

  // ── The end of the rope ──────────────────────────────────────────────────
  ok('a workbook without an End station column reads as before', L.cols.end === undefined && !L.leads.some(l => 'end' in l.fields));
  const LE = FL.readRigSheet(SB.RIG_END());
  ok('with it: the end of each, the rest as it was', LE.leads[1].fields.end === 'bw16' && LE.leads[1].station === 'BW14' && LE.leads[1].fields.drop === 21.5 && LE.leads[2].fields.end === undefined, LE.leads);
  ok('"Start station" is a Station too', FL.readRigSheet([['Cave', 'Start station', 'End station', 'Rope (m)'], ['Lantern Cave', 'BW1', 'BW2', '9']]).leads[0].station === 'BW1');
  await SB.edit(Pr.at(file), (b, t) => b.set(t('Rigging'), 1, 2, 'Where'));                      // (nothing changed: the file is as FLEX left it)
  let before = (await now()).Rigging.map(x => x.slice());
  r = await api('change', { kind: 'rigging', ...C.of(file), who: 'Ana', fields: { end: 'BW7' }, base: { end: null }, was: { id: w3.id, row: w3.row, cave: w3.cave, station: w3.station, fields: w3.fields } });
  let after = (await now()).Rigging;
  ok('no such column: said in Notes, no column added, no other cell touched', after[0].length === before[0].length && /check this: End station BW7 \(Ana/.test(after[wl.row - 1][12]) && after.every((x, i) => x.every((v, j) => (i === wl.row - 1 && j === 12) || v === before[i][j])), after[wl.row - 1]);
  const w4 = r.leads.find(l => l.row === wl.row);
  r = await api('change', { kind: 'rigging', ...C.of(file), who: 'Ana', fields: {}, base: {}, station: 'BW8', was: { id: w4.id, row: w4.row, cave: w4.cave, station: w4.station, fields: w4.fields } });
  const w5 = r.leads.find(l => l.row === wl.row);
  ok('its start moved, from the one it still has: the cell changes, the same line', w5.station === 'BW8' && w5.id === w4.id, w5);
  const f2 = 'Sample Ridge - Ropes.xlsx'; await SB.write(Pr.at(f2), [{ title: 'Rigging', rows: SB.RIG_END() }]);
  r = await C.list(f2, 'rigging'); const e1 = r.leads[1]; before = (await SB.read(Pr.at(f2))).tabs.Rigging;
  r = await api('change', { kind: 'rigging', ...C.of(f2), who: 'Ana', fields: { end: 'BW15' }, base: { end: 'bw16' }, was: { id: e1.id, row: e1.row, cave: e1.cave, station: e1.station, fields: e1.fields } });
  after = (await SB.read(Pr.at(f2))).tabs.Rigging;
  ok('changed there: that cell only', after[2][4] === 'BW15' && before.every((x, i) => x.every((v, j) => (i === 2 && j === 4) || String(v) === String(after[i][j]))), after[2]);
  S = FL.replayProject([cave, E({ op: 'rig.set', rig: 'z1', target: 'station:c1:BW1', fields: { end: 'BW3' }, base: [] }), E({ op: 'rig.set', rig: 'z1', target: 'station:c1:BW2', prevTarget: 'station:c1:BW1', fields: {}, prev: {}, base: [] }, 'b')], 'p');
  ok('in the log: the start can move, the end stays', S.rigs.z1.target === 'station:c1:BW2' && S.rigs.z1.fields.end === 'BW3', S.rigs.z1);
  ok('rigged or not is never guessed', ['Yes', 'rigged', 'No', 'Partly', '', 'ask Bo', undefined].map(v => FL.rigState({ inplace: v })).join() === 'yes,yes,no,part,,,');
  const adj = new Map([['a', ['b', 5, 'c', 1]], ['b', ['a', 5, 'c', 1]], ['c', ['a', 1, 'b', 1, 'd', 4]], ['d', ['c', 4]], ['x', ['y', 1]], ['y', ['x', 1]]]);
  ok('the way along the survey is the shortest; none when it isn\'t joined', FL.surveyPath(adj, 'a', 'b').join('') === 'acb' && FL.surveyPath(adj, 'a', 'd').join('') === 'acd' && FL.surveyPath(adj, 'a', 'y') === null && FL.surveyPath(adj, 'a', 'zz') === null);
  const RC = FL.ropeCurve([[0, 0, 0], [0, 0, 0], [6, 0, 0], [6, 0, -20]]), steps = RC.pts.slice(1).map((q, i) => Math.hypot(...q.map((v, k) => v - RC.pts[i][k])));
  ok('the rope: tied at both ends, near the survey, evenly spaced', Math.hypot(...RC.pts[0]) < 1e-9 && Math.hypot(RC.pts[RC.pts.length - 1][0] - 6, RC.pts[RC.pts.length - 1][1], RC.pts[RC.pts.length - 1][2] + 20) < 1e-6 && Math.max(...RC.pts.map(q => Math.abs(q[1]))) < 0.31 && Math.max(...steps) / Math.min(...steps) < 1.6 && Math.abs(RC.len - 26) < 0.5, [RC.len, Math.min(...steps), Math.max(...steps)]);
  ok('a rope of no length is none', FL.ropeCurve([[1, 1, 1], [1, 1, 1]]) === null);

  // ── Picked on the map ────────────────────────────────────────────────────
  {
    const { nearestOnScreen } = require('./load_classic')(path.join(root, 'client/src/modules/station-pick.js')), M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0];      // from the origin along z, w = z
    const S = [{ n: 'near', x: 0, y: 0, z: 10 }, { n: 'under it', x: 0, y: 0, z: 90 }, { n: 'right', x: 5, y: 0, z: 10 }, { n: 'behind', x: 0.2, y: 0, z: -10 }], at = (x, y, r = 60) => (nearestOnScreen(S, M, 200, 200, x, y, r) || {}).n;
    ok('a click takes the nearest on the screen, the front one of two in line, none behind the camera or far off', at(104, 100) === 'near' && at(140, 98) === 'right' && at(20, 20) === undefined && at(100, 100, 3) === 'near', [at(104, 100), at(140, 98), at(20, 20)]);
  }

  // ── Into a map for a phone ───────────────────────────────────────────────
  const out = JSON.parse(execFileSync('python3', ['-c', `
import ast, json, sys
src = open(sys.argv[1], encoding='utf-8').read()
fn = next(x for x in ast.parse(src).body if isinstance(x, ast.FunctionDef) and x.name == 'convert_rigging')
ns = {}; exec(compile(ast.Module([fn], []), 'x', 'exec'), ns)
print(json.dumps(ns['convert_rigging'](json.load(sys.stdin))))`, path.join(root, 'export_terrain.py')], { input: JSON.stringify([{ id: 'r1', target: 'station:c1:BW14', fields: { rope: 30, where: 'Bell pitch', by: null }, heads: ['a.1'], other: 1 }, { id: 'x' }, 'no']) }).toString());
  ok('a map takes them as they are', JSON.stringify(out) === '[{"id":"r1","target":"station:c1:BW14","fields":{"rope":30,"where":"Bell pitch"},"heads":["a.1"]}]', out);
  C.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
