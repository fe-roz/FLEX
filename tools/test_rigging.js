// Tests of the rigging notes: in the project's log (flexlib rig.*, project_index.js), and in a Rigging spreadsheet (read,
// changed, added, two changes at once, both lists in one file: google_sheets.js) with a stand-in for Google (tools/fake_google.js).
// Made-up data, a temp folder.
//
//   node tools/test_rigging.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexrig-'));
const FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js')), IX = require(path.join(root, 'project_index.js')), fake = require('./fake_google.js');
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

  // ── The spreadsheet, as read ─────────────────────────────────────────────
  const L = FL.readRigSheet(fake.RIG()), a = L.leads[1];
  ok('a line a drop; one with only a number says nothing', L.leads.length === 4 && L.leads.map(x => x.row).join() === '2,3,4,6', L.leads);
  ok('every column', a.station === 'BW14' && JSON.stringify(a.fields) === JSON.stringify({ where: 'Bell pitch', no: 2, type: 'Pit', drop: 21.5, rope: 30, anchors: '2 bolts', rebelays: '1', inplace: 'No', rigged: '2026-06-13', by: 'Ana Example', notes: 'Rub at the lip' }), a);
  ok('a leads list is not one, nor the other way', FL.readRigSheet(fake.ROWS) === null && FL.readLeadSheet(fake.RIG()) === null);
  const ft = FL.readRigSheet([['Cave', 'Station', 'Rope (ft)'], ['Lantern Cave', 'BW1', '100']]);
  ok('feet are read and written as feet', ft.leads[0].fields.rope === 30.48 && FL.leadSheetCell(ft, 'rope', 30.48) === 100, ft);

  // ── Changing it ──────────────────────────────────────────────────────────
  const G = await fake(), BOOK = 'madeUpSpreadsheet01', leadRows = JSON.parse(JSON.stringify(fake.ROWS)), rows = fake.RIG();
  G.state.books[BOOK] = { title: 'Sample Ridge', tabs: [{ title: 'Leads', rows: leadRows }, { title: 'Rigging', rows }] };
  Object.assign(process.env, G.env, { FLEX_GOOGLE_DIR: dir, FLEX_GOOGLE_CHECK_MS: '1', FLEX_GOOGLE_RETRY_MS: '600000' });
  const M = require(path.join(root, 'google_sheets.js'));
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); M.handle(q, r, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const api = async (p, body) => (await fetch(`http://127.0.0.1:${srv.address().port}/${p}`, body ? { method: 'POST', body: JSON.stringify(body) } : undefined)).json();
  await api('app', { text: G.app }); G.state.picks = BOOK;
  const s = await api('start', {}); await fetch(s.url);
  const read = () => api(`leads?kind=rigging&fresh=1&sheet=${BOOK}`), edit = (x, fields, base) => api('change', { kind: 'rigging', sheet: BOOK, who: 'Ana', fields, base, was: { id: x.id, row: x.row, cave: x.cave, station: x.station, fields: x.fields } });
  let r = await read();
  ok('one file with both lists: each its own tab', r.tab === 'Rigging' && r.leads.length === 4 && (await api(`leads?fresh=1&sheet=${BOOK}`)).tab === 'Leads', r);
  r = await edit(r.leads[1], { rope: 35, rigged: '2026-12-20' }, { rope: 30, rigged: '2026-06-13' });
  const H = rows[0];
  ok('changed: those cells only, the day as a day', rows[2][6] === 35 && rows[2][10] === fake.SERIAL('2026-12-20') && rows[2][5] === '21,5' && rows[2][12] === 'Rub at the lip' && !(r.waiting || []).length, [rows[2], r.waiting]);
  ok('two columns added, its own Notes used, nothing in the leads', H.slice(13).join() === 'Recently added,FLEX ID' && /^f[0-9a-f]+\./.test(rows[2][14]) && leadRows[1].length === 21, H);
  const x = r.leads[1];
  rows[2][6] = 40; rows[2][7] = '3 bolts';
  await edit(x, { rope: 32, notes: 'Rub at the lip, padded' }, { rope: 35, notes: 'Rub at the lip' });
  ok('the same field changed there: theirs stays, ours in Notes beside the new note', rows[2][6] === 40 && rows[2][7] === '3 bolts' && rows[2][12] === `Rub at the lip, padded · check this: Rope 32 (Ana, ${day()})`, rows[2]);
  r = await api('change', { kind: 'rigging', sheet: BOOK, who: 'Ana', fields: { where: 'Second drop', type: 'Pit', rope: 12, notes: 'Sharp edge', rigged: 'in spring' }, add: { cave: 'Lantern Cave', station: 'BW14' } });
  const nw = rows[6];
  ok('a new one, at a station that has one already: under the last, marked, no status', nw && nw[0] === 'Lantern Cave' && nw[2] === 'Second drop' && nw[3] === 'BW14' && nw[6] === 12 && nw[10] === 'in spring' && nw[12] === 'Sharp edge' && nw[13] === `Ana, ${day()}`, nw);
  ok('and it is read back', r.leads.length === 5 && r.leads[4].id && r.leads[4].fields.where === 'Second drop' && r.leads[4].recent === `Ana, ${day()}`, r.leads[4]);
  G.state.down = true;
  r = await edit(r.leads[0], { inplace: 'No' }, { inplace: 'Yes' });
  ok('Google away: kept apart from the leads\' changes', r.waiting.length === 1 && !(await api(`leads?fresh=1&sheet=${BOOK}`)).waiting.length, r);
  G.state.down = false; r = await read();
  ok('sent later', rows[1][9] === 'No' && !r.waiting.length, rows[1]);

  // ── From the project's log into it ───────────────────────────────────────
  const set = E({ op: 'sheet.set', kind: 'rigging', sheet: BOOK, name: 'Sample Ridge' }), late = E({ op: 'rig.set', rig: 'r9', target: 'station:c1:BW2', fields: { where: 'From a phone', rope: 15 }, base: [] });
  const ch = E({ op: 'rig.set', rig: 'sheet-' + x.id, target: 'station:c1:BW14', fields: { by: 'Bo' }, prev: { by: 'Ana Example' }, sheet: { id: x.id, row: 3, cave: 'Lantern Cave', station: 'BW14', fields: x.fields } });
  S = FL.replayProject([cave, r1, set, late, ch], 'p');
  const go = FL.sheetOutbox(S, FL.LISTS.rigging);
  ok('what a phone added or changed goes; what was there before waits for a person', go.length === 2 && go[0].lead === 'r9' && go[1].was.id === x.id && go[1].base.by === 'Ana Example' && !FL.sheetOutbox(S).length, go);
  r = await api('change', { kind: 'rigging', sheet: BOOK, list: go.map(o => Object.assign({ from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields }, o.was ? { was: o.was, base: o.base } : { add: { cave: 'Lantern Cave', station: 'BW2' } })) });
  ok('both are in it', rows[2][11] === 'Bo' && rows[7][2] === 'From a phone', rows[7]);
  await read(); r = await read();
  ok('and said to be, so the log can note it', r.sent.length === 2 && r.sent.some(f => f.lead === 'r9'), r.sent);
  S = FL.replayProject([cave, r1, set, late, ch].concat(r.sent.map(f => E({ op: 'rig.sheet', rig: f.lead, upto: f.upto, sheet: BOOK }))), 'p');
  ok('then nothing is left to send, and the spreadsheet\'s line is the one shown', !FL.sheetOutbox(S, FL.LISTS.rigging).length && Object.keys(S.rigs).join() === 'r1' && !!S.sheetRigs.r9);

  // ── Into a map for a phone ───────────────────────────────────────────────
  const out = JSON.parse(execFileSync('python3', ['-c', `
import ast, json, sys
src = open(sys.argv[1], encoding='utf-8').read()
fn = next(x for x in ast.parse(src).body if isinstance(x, ast.FunctionDef) and x.name == 'convert_rigging')
ns = {}; exec(compile(ast.Module([fn], []), 'x', 'exec'), ns)
print(json.dumps(ns['convert_rigging'](json.load(sys.stdin))))`, path.join(root, 'export_terrain.py')], { input: JSON.stringify([{ id: 'r1', target: 'station:c1:BW14', fields: { rope: 30, where: 'Bell pitch', by: null }, heads: ['a.1'], other: 1 }, { id: 'x' }, 'no']) }).toString());
  ok('a map takes them as they are', JSON.stringify(out) === '[{"id":"r1","target":"station:c1:BW14","fields":{"rope":30,"where":"Bell pitch"},"heads":["a.1"]}]', out);
  srv.close(); G.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
