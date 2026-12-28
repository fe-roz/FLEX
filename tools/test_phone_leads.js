// Tests of leads that come from a phone (flexlib sheetOutbox / sheetFields, sheet_files.js, library.js phone files): what
// goes on to the spreadsheet and what stays, once only, also from two computers; a phone's change to a line of the
// spreadsheet; the phone's file in the Inbox. A made-up workbook (tools/sample_book.js), temp folders.
//
//   node tools/test_phone_leads.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..'), T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexph-')));
const FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js')), SB = require('./sample_book.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
const clone = o => JSON.parse(JSON.stringify(o));

(async () => {
  const Pr = SB.project(T), file = 'Sample Ridge - Overview.xlsx', A = await SB.computer(Pr, path.join(T, 'g1'), { check: 100 }), BOOK = A.of(file).sheet;
  // ── The log: what is to go ───────────────────────────────────────────────
  const log = [], n = {};
  const add = (dev, t, o) => { n[dev] = (n[dev] || 0) + 1; const e = Object.assign({ id: dev + '.' + n[dev], dev, seq: n[dev], t: `2026-01-0${t}T00:00:00Z`, who: dev === 'ph' ? 'Ana' : 'Tester' }, o); log.push(e); return e; };
  const play = () => FL.replayProject(clone(log), 'p1'), S1 = 'station:c1:A1';
  add('pc', 1, { op: 'cave.set', cave: 'c1', name: 'Lantern Cave' });
  add('ph', 1, { op: 'lead.set', lead: 'early', target: S1, fields: { status: 'open', desc: 'Before the spreadsheet' }, base: [] });
  ok('no spreadsheet: nothing to go', FL.sheetOutbox(play()).length === 0);
  add('pc', 2, { op: 'sheet.set', kind: 'leads', sheet: BOOK, name: 'Ours' });
  const n1 = add('ph', 3, { op: 'lead.set', lead: 'found1', target: S1, fields: { status: 'open', desc: 'Low crawl', w: 0.6 }, base: [] });
  add('ph', 3, { op: 'lead.set', lead: 'x0badcafe', source: 'export', target: S1, fields: { status: 'deadend', desc: 'From the survey file' }, base: [] });
  add('ph', 3, { op: 'lead.set', lead: 'surf', target: 'feature:f1', fields: { status: 'open' }, base: [] });
  add('ph', 3, { op: 'lead.set', lead: 'gone', target: S1, fields: { status: 'open' }, base: [] }); add('ph', 3, { op: 'lead.del', lead: 'gone', base: [] });
  let out = FL.sheetOutbox(play());
  ok('only what a phone found since; not a file\'s lead, one on the surface, a removed one', out.length === 1 && out[0].lead === 'found1' && out[0].who === 'Ana' && !out[0].was && out[0].fields.w === 0.6, out);
  add('pc', 4, { op: 'lead.sheet', lead: 'early', send: true, upto: [] });
  ok('an older one when a person says so', FL.sheetOutbox(play()).map(o => o.lead).sort().join() === 'early,found1');
  add('pc', 4, { op: 'lead.sheet', lead: 'early', keep: true, upto: [] });
  ok('and kept in FLEX when they say that', FL.sheetOutbox(play()).length === 1 && !!play().leads.early);
  add('pc', 4, { op: 'lead.sheet', lead: 'found1', sheet: BOOK, upto: [n1.id] });
  let S = play();
  ok('in the spreadsheet: no longer FLEX\'s own, nothing left to go', !S.leads.found1 && S.sheetLeads.found1 && FL.sheetOutbox(S).length === 0);
  ok('its photos still belong to the project', FL.docInProject({ tagList: ['lead:found1'], pages: [] }, S));
  const n2 = add('ph', 5, { op: 'lead.set', lead: 'found1', fields: { status: 'deadend' }, prev: { status: 'open' }, base: [n1.id] });
  out = FL.sheetOutbox(play());
  ok('changed on the phone later: only that', out.length === 1 && JSON.stringify([out[0].fields, out[0].base, out[0].was, out[0].upto]) === JSON.stringify([{ status: 'deadend' }, { status: 'open' }, { id: 'found1' }, [n2.id]]), out);
  add('pc', 5, { op: 'lead.sheet', lead: 'found1', sheet: BOOK, upto: [n2.id] });

  const off = add('pc', 5, { op: 'sheet.set', kind: 'leads', removed: true });
  ok('the spreadsheet taken away: a lead found here is FLEX\'s again', !!play().leads.found1 && play().leads.found1.fields.status === 'deadend' && !FL.sheetOutbox(play()).length);
  log.splice(log.indexOf(off), 1);

  // ── A line of the spreadsheet changed on a phone ─────────────────────────
  await SB.write(Pr.at(file), [{ title: 'Leads', rows: SB.ROWS }]);
  const now = async () => (await SB.read(Pr.at(file))).tabs.Leads, send = (C, list) => C.api('change', Object.assign({ list }, C.of(file))), when = () => fs.statSync(Pr.at(file)).mtimeMs;
  const r0 = await A.list(file), L3 = r0.leads.find(l => l.row === 3), L5 = r0.leads.find(l => l.row === 5);
  const line = L => ({ id: L.id, row: L.row, cave: L.cave, station: L.station, fields: L.fields });
  add('ph', 6, { op: 'lead.set', lead: 'sheet-habc', target: 'station:c1:BW14', fields: { desc: 'Goes on' }, prev: { desc: L3.fields.desc }, base: [], sheet: line(L3) });
  add('ph', 6, { op: 'lead.set', lead: 'sheet-hdef', target: 'station:c1:BW2', fields: { status: 'done', priority: '3' }, prev: { status: L5.fields.status, priority: L5.fields.priority == null ? null : L5.fields.priority }, base: [], sheet: line(L5) });
  add('ph', 6, { op: 'lead.set', lead: 'found2', target: S1, fields: { status: 'open', desc: 'Hole in the floor' }, base: [] });
  S = play();
  ok('never listed as FLEX\'s own', !S.leads['sheet-habc'] && !!S.sheetLeads['sheet-habc']);
  ok('on the phone: the spreadsheet\'s, with the change on top', FL.sheetFields(S, L3.fields, S.sheetLeads['sheet-habc']).desc === 'Goes on' && FL.sheetFields(S, L3.fields, S.sheetLeads['sheet-habc']).air === L3.fields.air);
  ok('changed there since: theirs shows', FL.sheetFields(S, Object.assign({}, L3.fields, { desc: 'Someone else\'s' }), S.sheetLeads['sheet-habc']).desc === 'Someone else\'s');
  const mail = o => { const t = FL.parseTarget(o.target); return Object.assign({ from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields }, o.was ? { was: o.was, base: o.base } : { add: { cave: 'Lantern Cave', station: t.name } }); };
  const list = FL.sheetOutbox(S).map(mail);
  ok('three to go', list.length === 3, list);
  await SB.edit(Pr.at(file), (b, t) => b.set(t('Leads'), 3, 8, 'Someone else\'s'));                                     // meanwhile, in the spreadsheet
  let r = await send(A, list), rows = await now();
  const head = rows[1], col = t => head.indexOf(t), at = i => rows[i - 1];
  ok('saved in one go; looked after for a while', !r.sent.length && r.held.length === 3 && !r.waiting.length, [r.sent, r.held, r.waiting]);
  ok('a clash: theirs stays, the phone\'s goes in Notes', at(3)[8] === 'Someone else\'s' && /check this: .*Goes on.*Ana/.test(at(3)[col('Notes')]), at(3));
  ok('another line: changed, known from now on', at(5)[col('Status')] === FL.statusLabel('done') && /^f[0-9a-f]+\./.test(at(5)[col('FLEX ID')]), at(5));
  const mine = rows.find(x => /Hole in the floor/.test(x.join('|')));
  ok('the new one: at the bottom, who found it, under its own id', mine && mine[col('FLEX ID')].startsWith('found2.') && /^Ana, \d{4}/.test(mine[col('Recently added')]) && mine.includes('Lantern Cave') && mine.includes('A1'), mine);
  const wrote = when(); r = await send(A, list.filter(x => x.from.lead === 'found2'));
  ok('asked again: nothing more is written', when() === wrote && r.held.length === 3);
  await new Promise(z => setTimeout(z, 150)); r = await A.list(file);
  ok('then it is there for good, and said', !r.held.length && r.sent.length === 3 && r.sent.some(f => f.lead === 'found2' && f.upto.length === 1) && when() === wrote, [r.held, r.sent]);

  // A friend's computer has the same log and sends the same
  const B = await SB.computer(Pr, path.join(T, 'g2')), before = rows.length;
  await send(B, list); r = await B.list(file); rows = await now();
  ok('a second computer: no second line', rows.length === before && rows.filter(x => /Hole in the floor/.test(x.join('|'))).length === 1 && r.sent.some(f => f.lead === 'found2'), [r.sent, rows.length]);
  ok('and no second note', at(3)[col('Notes')].split('check this').length === 2, at(3));
  // Open in Excel
  const late = { from: { lead: 'found3', upto: ['ph.99'] }, who: 'Ana', fields: { status: 'open', desc: 'Later' }, add: { cave: 'Lantern Cave', station: 'A2' } }, lock = Pr.at('.~lock.' + file + '#');
  fs.writeFileSync(lock, ''); r = await send(A, [late]);
  ok('open in another program: kept, not lost', r.held.join() === 'found3' && r.waiting.length === 1 && /open in Excel/.test(r.hold) && !(await now()).some(x => x.includes('Later')), r.hold);
  fs.unlinkSync(lock); await A.list(file);
  ok('saved when it is closed', (await now()).some(x => x.includes('Later')));
  ok('a lead that is not one is refused', !!(await send(A, [{ from: { lead: '../x', upto: [] }, add: { cave: 'c' }, fields: {} }])).error);

  // ── The phone's file in the Inbox ────────────────────────────────────────
  const lib = Pr.lib, pd = Pr.dir;
  const srv = http.createServer((q, w) => { const u = new URL(q.url, 'http://x'); lib.handle(q, w, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(z => srv.listen(0, '127.0.0.1', z));
  const L = async (p, b) => { const x = await fetch(`http://127.0.0.1:${srv.address().port}/` + p, b ? { method: 'POST', body: JSON.stringify(b) } : undefined); return Object.assign(await x.json(), { status: x.status }); };
  const op = await L('open-folder', { path: pd, create: true, name: 'Sample Ridge' }), pid = op.id || (op.project && op.project.id);
  ok('a project folder', !!pid, op);
  const box = path.join(pd, 'Inbox'); fs.mkdirSync(box, { recursive: true });
  const f1 = 'FLEX-sync-sample-ridge-Ana-20260103-1200.zip';
  fs.writeFileSync(path.join(box, f1), 'one'); fs.writeFileSync(path.join(box, 'map.pdf'), 'x'); fs.writeFileSync(path.join(box, 'photos.zip'), 'x');
  ok('only phone files are seen', (await L('phone-files?project=' + pid)).files.map(f => f.p).join() === 'Inbox/' + f1);
  const d1 = await L('phone-file-done?project=' + pid, { path: 'Inbox/' + f1 });
  fs.writeFileSync(path.join(box, f1), 'two');
  const d2 = await L('phone-file-done?project=' + pid, { path: 'Inbox/' + f1 });
  ok('put away, never over another', d1.path === '.flex/made/Phone files/' + f1 && / \(2\)\.zip$/.test(d2.path) && fs.readFileSync(path.join(pd, d1.path), 'utf8') === 'one' && fs.readFileSync(path.join(pd, d2.path), 'utf8') === 'two', [d1, d2]);
  ok('already gone (a friend\'s FLEX was first): fine', (await L('phone-file-done?project=' + pid, { path: 'Inbox/' + f1 })).gone === true);
  for (const p of ['Inbox/map.pdf', 'Survey Data/' + f1, 'Inbox/../' + f1, '../' + f1]) ok('refused: ' + p, (await L('phone-file-done?project=' + pid, { path: p })).status >= 400);
  ok('the other files are untouched', fs.readdirSync(box).sort().join() === 'map.pdf,photos.zip');

  A.close(); B.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
