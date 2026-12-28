// Tests of the Inventory spreadsheet (flexlib readGearTab / gearStep / gearRecord, sheet_gear.js): what a tab says, how an
// entry of FLEX's log changes its lines, that a change is counted once whatever happens on the way, new inventories, and
// what a phone is given and sends back. A made-up workbook (tools/sample_book.js).
//
//   node tools/test_gear_sheet.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..'), FL = require('../viewer_build/libs/flexlib.js'), VI = require('../viewer_build/libs/viewer-inventory.js'), SB = require('./sample_book.js');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const wait = ms => new Promise(r => setTimeout(r, ms)), BOOK = 'madeUpSpreadsheet07';
const E = (action, items, dk, o) => Object.assign({ action, dk, by: 'Bo Sample', text: '', all: false, items: Object.entries(items).map(([name, qty]) => ({ name, qty })) }, o);

(async () => {
  // ── Reading a tab ────────────────────────────────────────────────────────
  const [bag, house, empty, , choices, joined] = SB.GEAR().map(t => Object.assign(t, { rows: SB.seen(t.rows) })), T = () => FL.readGearTab(SB.seen(SB.GEAR()[0].rows)).lines, H = () => FL.readGearTab(SB.seen(SB.GEAR()[1].rows)).lines;
  const R = FL.readGearTab(bag.rows);
  ok('lines, counts and days', R.head === 1 && R.lines.length === 3 && R.lines[1].q === 14 && R.lines[1].first === '2026-06-13' && R.lines[1].checked === '2026-09-05' && R.lines[1].notes === 'Took 6 for the climb.' && R.lines[1].row === 3, R.lines[1]);
  ok('a count in words is kept as it is', R.lines[2].text === '200 ft' && FL.gearNames(R.lines)[2] === 'Webbing (200 ft)');
  ok('the same name twice: told apart by where', FL.gearNames(H()).join() === 'Drill,Rope (Shelf 1),Rope (Shelf 2)', FL.gearNames(H()));
  ok('not an inventory: no Item and Qty, or a list of several', FL.readGearTab(choices.rows) === null && FL.readGearTab(joined.rows) === null && FL.readGearTab([]) === null && FL.readGearTab(empty.rows).lines.length === 0);

  // ── What an entry does ───────────────────────────────────────────────────
  const step = (lines, was, now, about) => { const t = FL.gearStep(lines, { was, now }, about || {}); return { t, at: n => lines.find(l => l.name === n), lines }; };
  let s = step(T(), null, E('took', { 'rope, 9 mm, 30 m': 1 }, '2026-10-01'));
  ok('took', s.t.length === 1 && s.at('Rope, 9 mm, 30 m').q === 1 && s.at('Rope, 9 mm, 30 m').changed === '2026-10-01' && s.at('Rope, 9 mm, 30 m').by === 'Bo Sample' && s.at('Rope, 9 mm, 30 m').checked === '2026-09-05', s.t);
  s = step(T(), null, E('left', { 'Bolt hangers, 8 mm': 6, Pulley: 2 }, '2026-10-01', { text: 'From the van' }), { cave: 'Lantern Cave', where: 'In the bag' });
  ok('left, and a new item', s.at('Bolt hangers, 8 mm').q === 20 && s.at('Pulley').q === 2 && s.at('Pulley').cave === 'Lantern Cave' && s.at('Pulley').recent === 'Bo Sample, 2026-10-01' && s.at('Pulley').checked === '', s.at('Pulley'));
  ok('what was said goes in the notes, once', s.at('Bolt hangers, 8 mm').notes === 'Took 6 for the climb. · From the van' && !s.at('Pulley').notes);
  s = step(T(), null, E('took', { 'Bolt hangers, 8 mm': 20, Pulley: 1 }, '2026-10-01'));
  ok('more than there was, or never listed: 0, and said', s.at('Bolt hangers, 8 mm').q === 0 && /check this: took 20, 14 were listed \(Bo Sample, 2026-10-01\)/.test(s.at('Bolt hangers, 8 mm').notes) && s.at('Pulley').q === 0 && /check this: took 1, it was not listed/.test(s.at('Pulley').notes), s.t);
  s = step(T(), null, E('took', { 'Rope, 9 mm, 30 m': 1 }, '2026-08-01'));
  ok('counted since: that count has it already', !s.t.length && s.at('Rope, 9 mm, 30 m').q === 2);
  s = step(T(), null, E('checked', { 'Rope, 9 mm, 30 m': 3, 'Webbing (200 ft)': 1 }, '2026-10-02', { all: true }));
  ok('a check sets the counts, and what is not listed is gone', s.at('Rope, 9 mm, 30 m').q === 3 && s.at('Rope, 9 mm, 30 m').checked === '2026-10-02' && s.at('Bolt hangers, 8 mm').q === 0 && s.at('Webbing').text === '200 ft' && s.at('Webbing').checked === '2026-10-02', s.t);
  s = step(T(), null, E('checked', { 'Bolt hangers, 8 mm': 9 }, '2026-08-01'));
  ok('an older check never replaces a newer count', s.at('Bolt hangers, 8 mm').q === 14 && /check this: counted 9/.test(s.at('Bolt hangers, 8 mm').notes));
  s = step(H(), null, E('took', { Rope: 1 }, '2026-10-01'));
  ok('two lines it could be: no count is touched', s.lines.filter(l => l.name === 'Rope').map(l => l.q).join() === '1,3' && /there are 2 lines/.test(s.t[0].notes));
  s = step(H(), null, E('took', { 'Rope (Shelf 2)': 1 }, '2026-10-01')); ok('…but its full name is enough', s.lines[2].q === 2 && s.t.length === 1);
  s = step(T(), E('took', { 'Rope, 9 mm, 30 m': 1 }, '2026-10-01'), E('took', { 'Rope, 9 mm, 30 m': 2 }, '2026-10-01')); ok('an entry changed later: only the difference', s.at('Rope, 9 mm, 30 m').q === 1);
  s = step(T(), E('took', { 'Rope, 9 mm, 30 m': 1 }, '2026-10-01'), null); ok('an entry taken out: put back', s.at('Rope, 9 mm, 30 m').q === 3);
  s = step(T(), null, E('took', { Webbing: 1 }, '2026-10-01')); ok('a count in words is not changed', s.at('Webbing').text === '200 ft' && /check this: took 1/.test(s.at('Webbing').notes));

  // ── In a project ─────────────────────────────────────────────────────────
  const es = []; let n = 0;
  const add = (o, dev = 'pc') => { const e = Object.assign({ id: dev + '.' + ++n, dev, seq: n, who: 'Ana Example', t: `2026-10-0${dev === 'pc' ? 1 : 2}T00:00:${String(n).padStart(2, '0')}Z`, base: [], prev: null }, o); es.push(e); return e; };
  const S = () => FL.replayProject(es, 'p1'), tab = { gid: 100, name: 'Climb bag', lines: R.lines }, gid = FL.gearInvId(BOOK, 100);
  add({ op: 'inv.set', inv: 'old1', target: 'station:c1:A1', fields: { name: 'Before' } });
  add({ op: 'sheet.set', kind: 'gear', sheet: BOOK, name: 'Ours' });
  add({ op: 'inv.set', inv: 'new1', target: 'station:c1:A2', fields: { name: 'After' } });
  add({ op: 'inv.set', inv: 'plain', target: 'station:c1:A2', fields: { name: 'A list', mode: 'list', list: 'rope' } });
  ok('new inventories go by themselves, older ones and simple lists don’t', S().sheets.gear.id === BOOK && FL.gearNew(S()).map(i => i.id).join() === 'new1');
  add({ op: 'inv.sheet', inv: 'old1', send: true, upto: [] }); ok('an older one when a person says so', FL.gearNew(S()).map(i => i.id).join() === 'old1,new1');
  add({ op: 'inv.sheet', inv: 'old1', keep: true, upto: [] }); ok('…or not', FL.gearNew(S()).map(i => i.id).join() === 'new1');
  let g = FL.gearRecord(null, tab, BOOK, new Set(), Date.parse('2026-10-10'));
  ok('a tab nobody touched in FLEX', g.id === gid && g.name === 'Climb bag' && g.contents.map(c => c.name + ':' + c.qty).join() === 'Bolt hangers, 8 mm:14,Rope, 9 mm, 30 m:2,Webbing (200 ft):1' && g.checked === '2026-09-05' && g.contents[0].info === 'Project · Good · Took 6 for the climb.' && g.contents[0].where === 'Front pocket', g.contents);
  add({ op: 'inv.set', inv: gid, target: 'station:c1:BW14', fields: { name: 'Climb bag' }, gear: { id: BOOK, gid: 100 }, auto: true });
  const e1 = add({ op: 'inv.log', inv: gid, log: 'l1', date: '2026-10-01', action: 'took', items: [{ name: 'Rope, 9 mm, 30 m', qty: 1 }], photos: [], text: '' }), e2 = add({ op: 'inv.log', inv: gid, log: 'l2', date: '2026-10-01', action: 'note', items: [], photos: [], text: 'Wet' });
  const rec = () => S().inventories[gid], rope = r => r.contents.find(c => /^Rope/.test(c.name)).qty;
  let td = FL.gearTodos(rec(), new Set());
  ok('what is to be sent; a note stays in FLEX', td.length === 2 && td[0].log === 'l1' && !td[0].none && td[0].was === null && td[1].none, td);
  g = FL.gearRecord(rec(), tab, BOOK, new Set()); ok('shown before it is sent', rope(g) === 1 && g.waiting === 1 && g.log.length === 2 && R.lines[0].q === 2);
  g = FL.gearRecord(rec(), tab, BOOK, new Set([e1.id])); ok('…and counted once after', rope(g) === 2 && g.waiting === 0);
  const e3 = add({ op: 'inv.log', inv: gid, log: 'l1', items: [{ name: 'Rope, 9 mm, 30 m', qty: 2 }], prev: { items: e1.items }, base: [e1.id] });
  td = FL.gearTodos(rec(), new Set([e1.id])).filter(t => !t.none); ok('an entry changed after it was sent', td.length === 1 && td[0].upto.join() === e3.id && td[0].was.items[0].qty === 1 && td[0].now.items[0].qty === 2, td);
  add({ op: 'sheet.set', kind: 'gear', removed: true }); ok('spreadsheet taken away: its inventories go with it, FLEX’s own stay', FL.liveInventories(S()).map(i => i.id).join() === 'plain,new1,old1', FL.liveInventories(S()).map(i => i.id)); es.pop();

  // ── To a phone and back ──────────────────────────────────────────────────
  const at = '2026-10-05T00:00:00Z', out = FL.invPayload(FL.gearRecord(rec(), tab, BOOK, new Set([e1.id])), at); out.station = 'BW14'; out.cave = 'Lantern Cave';
  ok('what a map carries', out.gear.gid === 100 && out.gear.at === at && out.gear.sent.join() === [e1.id, e3.id, e2.id].join() && out.contents.find(c => /^Rope/.test(c.name)).qty === 1 && out.log.length === 2, out.gear);
  const view = entries => VI.effective({ entries, exported: [JSON.parse(JSON.stringify(out))], targetOf: () => 'station:c1:BW14' });
  let v = view([])[0]; ok('the phone shows the spreadsheet’s counts and FLEX’s log', rope(v.rec) === 1 && v.rec.log.length === 2 && v.rec.contents.length === 3 && v.adopt && !v.rec.waiting, v.rec.contents);
  const plan = VI.adoptionPlan(v, 'station:c1:BW14', 0); ok('its first change takes in the place, not the counts', plan.length === 1 && plan[0][0] === 'inv.set' && plan[0][1].gear.gid === 100 && plan[0][1].auto === true, plan);
  const ph = [Object.assign({ id: 'ph.1', dev: 'ph', seq: 1, who: 'Cy Placeholder', t: at, op: plan[0][0], base: [] }, plan[0][1]), { id: 'ph.2', dev: 'ph', seq: 2, who: 'Cy Placeholder', t: at, base: [], prev: null, op: 'inv.log', inv: gid, log: 'l9', date: '2026-10-05', action: 'left', items: [{ name: 'Rope, 9 mm, 30 m', qty: 4 }], photos: [], text: '' }];
  v = view(ph)[0]; ok('the phone’s own entry on top', rope(v.rec) === 5 && v.rec.log.length === 3 && !v.adopt, v.rec.contents);
  es.push(...ph); td = FL.gearTodos(rec(), new Set([e1.id, e3.id])).filter(t => !t.none); ok('home: only that entry is to be sent', td.map(t => t.log).join() === 'l9' && S().inventories[gid].target === 'station:c1:BW14', td);
  ok('a newer map has it: once', (() => { const o2 = FL.invPayload(FL.gearRecord(rec(), tab, BOOK, new Set([e1.id])), at); return rope(VI.effective({ entries: ph, exported: [o2], targetOf: () => 'station:c1:BW14' })[0].rec) === 5; })());

  // ── In the workbook ──────────────────────────────────────────────────────
  const TD = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexgear-'))), Pr = SB.project(TD), file = 'Sample Ridge - Overview.xlsx', f = Pr.at(file), A = await SB.computer(Pr, path.join(TD, 'one'), { check: 200 }), at1 = A.of(file);
  const names = { title: 'Sum', rows: [['x'], ['Gear: New inventory 2', 'Gear: New inventory']], formulas: { B1: ["SUM('New inventory 2'!B2:B900)", '0'], C1: ["INDIRECT(\"'New inventory 2'!A1\")", 'Item'] } };
  const read1 = (X = A) => X.list(file, 'gear'), send = (list, X = A) => X.api('gear-change', Object.assign({ list }, at1)), look = async () => SB.read(f), tabNow = async n => (await look()).tabs[n], put = fn => SB.edit(f, fn);
  await SB.write(f, SB.GEAR().map(t => Object.assign({ head: 1 }, t)).concat(names));
  let r = await read1(); const g1 = r.tabs[0].gid, g2 = r.tabs[1].gid;
  ok('the inventories: visible tabs, not the spare or the joined one', r.tabs.map(t => t.name).join() === 'Climb bag,Field house' && r.title === 'Sample Ridge - Overview' && r.ours === false && !r.old && g1 !== g2, r);
  const item = (inv, log, g0, was, now, o) => Object.assign({ from: { inv, log, upto: [log + '.a'] }, gid: g0, make: { name: 'Climb bag', cave: 'Lantern Cave', where: 'BW14' }, was, now }, o);
  r = await send([item(gid, 'l1', g1, null, E('took', { 'Rope, 9 mm, 30 m': 1 }, '2026-10-01')), item(gid, 'l2', g1, null, E('left', { Pulley: 2 }, '2026-10-01'))]);
  let rows = await tabNow('Climb bag');
  ok('counts written, days as days', rows[1][1] === 1 && rows[1][7] === '2026-10-01' && rows[1][9] === 'Bo Sample' && rows[1][8] === '2026-09-05', rows[1]);
  const raw = await (await require('../viewer_build/libs/jszip.min.js').loadAsync(fs.readFileSync(f))).file('xl/worksheets/sheet1.xml').async('string');
  ok('…as dates of the spreadsheet, not as words', /<c r="H2" s="1"><v>46296<\/v>/.test(raw) && /<c r="G5" s="1"><v>46296<\/v>/.test(raw), raw.slice(-900));
  ok('a new item is a new line', rows[4][0] === 'Pulley' && rows[4][1] === 2 && rows[4][2] === 'Lantern Cave' && rows[4][6] === '2026-10-01' && rows[4][11] === 'Bo Sample, ' + new Date().toLocaleDateString('sv'), rows[4]);
  ok('two new columns; other cells as they were', rows[0].slice(10).join() === 'Notes,Recently added,FLEX ID' && rows[2][1] === 14 && !rows[2][12] && r.ours, rows[0]);
  ok('still looked after, but in the counts', r.waiting.length === 0 && r.held.length === 2 && r.check.length === 2 && r.tabs[0].lines[0].q === 1, r);
  await wait(250); r = await read1(); ok('then done', !r.held.length && r.sent.length === 2 && r.sent[0].inv === gid && r.sent[0].gid === g1, r.sent);
  // another computer has the same entry in its log too
  const t1 = item(gid, 'l3', g1, null, E('took', { 'Bolt hangers, 8 mm': 4 }, '2026-10-02')); await send([t1]);
  const B = await SB.computer(Pr, path.join(TD, 'two'), { check: 200 }); await send([t1], B); ok('another computer has the same entry: counted once', (await tabNow('Climb bag'))[2][1] === 10);
  // open in Excel; someone else changes the count meanwhile
  const lock = Pr.at('.~lock.' + file + '#'); fs.writeFileSync(lock, ''); r = await send([item(gid, 'l4', g1, null, E('took', { 'Bolt hangers, 8 mm': 1 }, '2026-10-03'))]);
  ok('open in another program: kept, and said', !r.old && /open in Excel/.test(r.hold) && r.waiting.length === 1 && r.tabs.length === 2, r.hold);
  await put((b, t) => b.set(t('Climb bag'), 3, 1, 30)); fs.unlinkSync(lock); await read1(); ok('taken from what the spreadsheet says by then', (await tabNow('Climb bag'))[2][1] === 29);
  // a synced copy from before takes the file's place
  await wait(250); await read1(); const before = fs.readFileSync(f);
  await send([item(gid, 'l5', g1, null, E('took', { 'Bolt hangers, 8 mm': 1 }, '2026-10-03'))]); fs.writeFileSync(f, before); await put((b, t) => b.set(t('Climb bag'), 3, 1, 27)); await read1(); await read1();
  ok('ours was written over: it goes in once more', (await tabNow('Climb bag'))[2][1] === 26, (await tabNow('Climb bag'))[2]);
  // new inventories
  const fresh = (inv, name, more) => item(inv, '', undefined, null, null, Object.assign({ from: { inv, log: '', upto: ['x.' + inv] }, make: { name, cave: 'Lantern Cave', where: 'BW2' } }, more));
  r = await send([fresh('n1', 'Dig kit'), fresh('n1', 'Dig kit', { from: { inv: 'n1', log: 'k1', upto: ['k1.a'] }, now: E('left', { Bucket: 6 }, '2026-10-04') })]);
  let K = await look(); const kit = K.book.tabs.find(t => t.name === 'Dig kit'), sum = K.book.tabs.find(t => t.name === 'Sum');
  ok('a new inventory takes the hidden spare tab, and people keep theirs', kit && !kit.hidden && K.tabs['New inventory'] && !K.tabs['New inventory 2'] && kit.rows[1][0] === 'Bucket' && kit.rows[1][1] === 6 && kit.rows[1][3] === 'BW2', K.tabs['Dig kit']);
  const z = await require('../viewer_build/libs/jszip.min.js').loadAsync(fs.readFileSync(f)), said = await z.file(sum.part).async('string');
  ok('formulas about that tab go on, and its heading elsewhere', K.tabs.Sum[1].join() === 'Gear: Dig kit,Gear: New inventory' && /SUM\('Dig kit'!B2:B900\)/.test(said) && /INDIRECT\((&quot;|")'Dig kit'!A1/.test(said), said.slice(-600));
  const gk = r.tabs.find(t => t.name === 'Dig kit').gid; await wait(250); r = await read1(); ok('and it is known as that tab', r.sent.filter(x => x.inv === 'n1' && x.gid === gk).length === 2, r.sent);
  await send([fresh('n2', 'Van'), fresh('n3', 'Shed: old/new'), fresh('n3', 'Shed: old/new', { from: { inv: 'n3', log: 'k3', upto: ['k3.a'] }, now: E('left', { Tarp: 1 }, '2026-10-04') })]);
  K = await look(); ok('then the visible spare, then a tab of its own, with a name a tab can have', K.tabs.Van && K.tabs['Shed- old-new'] && K.tabs['Shed- old-new'][0].slice(0, 3).join() === 'Item,Qty,Cave' && K.tabs['Shed- old-new'][1][0] === 'Tarp' && K.book.tabs.length === 8, Object.keys(K.tabs));
  r = await send([fresh('n4', 'choices')]);
  ok('a tab of that name that is something else: left alone', r.waiting[0].state === 'stuck' && (await look()).book.tabs.length === 8); await A.api('gear-drop', Object.assign({ qid: r.waiting[0].qid }, at1));
  // a calculated count, and "Forget this change"
  await SB.write(Pr.at('Two.xlsx'), [Object.assign(SB.GEAR()[1], { formulas: { B2: ['1+0', '1'] } })]);
  const at2 = A.of('Two.xlsx'); r = await A.api('gear-change', Object.assign({ list: [item('h1', 'l6', g2, null, E('took', { Drill: 1, 'Rope (Shelf 1)': 1 }, '2026-10-03'))] }, at2));
  ok('a calculated count is not overwritten, nor half of that change made', r.waiting[0].state === 'stuck' && /calculated/.test(r.waiting[0].why) && r.tabs[0].lines[1].q === 1, r.waiting);
  r = await A.api('gear-drop', Object.assign({ qid: r.waiting[0].qid }, at2)); ok('forgotten', r.waiting.length === 0);
  // nonsense
  ok('refused', (await send([{ from: { inv: '../x', upto: ['a'] } }])).error && (await A.api('gear?sheet=x')).error);
  await SB.write(f, [SB.GEAR()[4]]); r = await read1(); ok('no inventory in it: said, and the last ones shown', r.old && r.code === 'sheet' && r.tabs.length > 2, r.error);

  A.close(); B.close(); fs.rmSync(TD, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
