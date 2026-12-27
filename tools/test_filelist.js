// Tests of the list of files (what each file is about, in a spreadsheet: flexlib FILE_LIST, google_sheets.js kind=files with a
// stand-in for Google) and of filing from the Inbox (flexlib suggestFile, library.js fileIn). Made-up data, a temp folder.
//
//   node tools/test_filelist.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const root = path.join(__dirname, '..'), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexfl-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(dir, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(dir, 'user', 'projects') });
const FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js')), fake = require('./fake_google.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
const eq = (l, a, b) => ok(l, JSON.stringify(a) === JSON.stringify(b), a);

(async () => {
  // ── Words and tags ───────────────────────────────────────────────────────
  const have = { c1: ['OG1', 'OG2', 'OG7', 'OG12', 'BW14'], c2: ['PM1', 'PM31'], c3: ['A1'] };
  const N = { caves: [{ id: 'c1', names: ['Lantern Cave', 'Lamp Hole'] }, { id: 'c2', names: ['Paper Moon Cave'] }, { id: 'c3', names: ['Lantern Annex Cave'] }],
    codes: c => ({ c1: ['OG', 'BW'], c2: ['PM'], c3: ['A'] })[c], station: (c, n) => have[c].find(x => x.toLowerCase() === n.toLowerCase()) || null };
  eq('caves by name, by an older name, and without "Cave"', [FL.cavesIn('Paper-Moon_Cave and lamp hole', N).sort(), FL.cavesIn('papermoon', N), FL.cavesIn('Paper Moon scans', N)], [['c1', 'c2'], [], ['c2']]);
  eq('a cave\'s name inside another\'s is not that cave', FL.cavesIn('Lantern Annex Cave map', N), ['c3']);
  eq('a range, a station, a survey', FL.placesIn('Old Gallery, OG1 to OG12, lead at bw14, survey OG', N, ['c1']), ['area:c1:OG1~OG12', 'station:c1:BW14', 'survey:c1:OG']);
  eq('ranges as people write them', ['OG1-OG12', 'OG1–12', 'og1 to og12'].map(t => FL.placesIn(t, N, ['c1'])[0]), Array(3).fill('area:c1:OG1~OG12'));
  eq('what the project does not have is only words', FL.placesIn('BW1 to BW99, XX3, IMG 2045, a big room', N, ['c1']), []);
  eq('one letter is a survey only when it says so', [FL.placesIn('A big room', N, ['c3']), FL.placesIn('survey A', N, ['c3'])], [[], ['survey:c3:A']]);
  const W = (...t) => FL.fileWords(t, c => N.caves.find(x => x.id === c).names[0], t1 => 'Trip ' + t1);
  eq('tags in words', W('project:p1', 'cave:c1', 'survey:c1:OG', 'area:c1:OG1~OG12', 'station:c1:BW14'), { caves: ['Lantern Cave'], about: ['Survey OG', 'OG1 to OG12', 'BW14'] });
  eq('of two caves: each says which', W('station:c1:BW14', 'survey:c2:PM'), { caves: ['Lantern Cave', 'Paper Moon Cave'], about: ['BW14 in Lantern Cave', 'Survey PM in Paper Moon Cave'] });
  eq('and read back as the same tags', FL.placesIn(W('area:c1:OG1~OG12', 'survey:c1:OG', 'station:c1:BW14').about.join(', '), N, ['c1']).sort(), ['area:c1:OG1~OG12', 'station:c1:BW14', 'survey:c1:OG']);

  eq('in longer notes a survey only when it says so, a station always', [FL.placesIn('PM is the time, see BW14; OG scans', N, ['c1', 'c2'], { prose: true }), FL.placesIn('survey OG, the PM survey', N, ['c1', 'c2'], { prose: true })], [['station:c1:BW14'], ['survey:c1:OG', 'survey:c2:PM']]);

  // ── Names parted with ";", folders, caves ────────────────────────────────
  const semi = [['File', 'Caves', 'Author / team', 'Folder'], ['a.pdf', 'Lantern Cave; Sink, Shaft & Crawl Caves', 'Ana Example', 'Sketches/One'], ['b.pdf', 'Sink, Shaft & Crawl Caves', '', ''], ['c.pdf', 'Lantern Cave; Paper Moon Cave']];
  const S = FL.readFileSheet(semi);
  eq('";" between names: a comma is part of one', S.leads.map(l => l.fields.caves), [['Lantern Cave', 'Sink, Shaft & Crawl Caves'], ['Sink, Shaft & Crawl Caves'], ['Lantern Cave', 'Paper Moon Cave']]);
  eq('and written back the same way', [FL.leadSheetCell(S, 'caves', S.leads[0].fields.caves), FL.leadSheetCell(FL.readFileSheet(fake.FILES()), 'caves', ['A', 'B'])], ['Lantern Cave; Sink, Shaft & Crawl Caves', 'A, B']);
  eq('author and folder', [S.leads[0].fields.by, S.leads[0].fields.dir], ['Ana Example', 'Sketches/One']);
  eq('a comma in brackets parts nothing', FL.readLeadSheet([['Cave', 'Station', 'Status', 'Needs'], ['Lantern Cave', 'BW1', 'Open', 'dig, rope (30, 15)']]).leads[0].fields.types.length, 2);
  eq('in its folder, or the end of it', ['Sketches/One', 'one', 'Two', 'Old/Sketches/One', ''].map(d => FL.inFolder('Sketches/One/a.pdf', d)), [true, true, false, false, false]);
  ok('in a look-only folder too', FL.inFolder('@s1/Sketches/One/a.pdf', 'Sketches\\One'));
  eq('the caves of a spreadsheet', FL.readCaveSheet([['Our caves'], ['Cave', 'Area'], ['Lantern Cave', 'x'], ['', 'y'], ['lantern cave'], ['Whole project'], ['Bell Pit']]), ['Lantern Cave', 'Bell Pit']);
  ok('no such list', FL.readCaveSheet([['Item', 'Qty']]) === null);
  const V = (code, desc) => ({ code, desc }), nc = FL.namedCaves([V('A', 'Lantern Cave'), V('B', 'Side leads -Lantern'), V('C', 'Bell Pit- needs survey'), V('D', 'small pit -near Lantern Cave'), V('E', 'Ridge surface survey'), V('F', ''), V('G', 'New Hole'), V('H', 'new  hole')], ['Lantern Cave', 'Bell Pit']);
  eq('caves by the names of their surveys', nc.caves.map(c => [c.name, c.surveys.join(''), c.known]), [['Lantern Cave', 'AB', true], ['Bell Pit', 'C', true], ['small pit -near Lantern Cave', 'D', false], ['New Hole', 'GH', false]]);
  eq('surface, and nothing said', [nc.surface, nc.rest], [['E'], ['F']]);

  // ── Where an Inbox file goes ─────────────────────────────────────────────
  const dirs = ['Survey Data', 'Survey Data/Lantern Cave', 'Sketches', 'Sketches/lantern cave', 'Carto', 'Carto/Finished Maps', 'Carto/Working Carto', 'GIS', 'Media', 'Trip Reports', 'Library', 'Leads, Inventory and Rigging', 'Misc', 'Inbox'];
  const G0 = (name, o) => { const s = FL.suggestFile(name, Object.assign({ names: N, dirs }, o)); return [s.kind, s.to]; };
  eq('survey data', G0('Lantern Cave.dat'), ['Survey data', 'Survey Data/Lantern Cave']);
  eq('a scan, in the folder there is', G0('Lantern Cave OG 2026-08-22 scans.pdf'), ['notes', 'Sketches/lantern cave']);
  eq('a cave with no folder yet', G0('Paper Moon sketch.jpg'), ['sketch-plan', 'Sketches/Paper Moon Cave']);
  eq('a map, a drawing of it, a surface map', [G0('Lantern Cave map 2026.pdf'), G0('Lantern Cave.ai'), G0('Geology map.pdf')], [['map', 'Carto/Finished Maps'], ['Working carto', 'Carto/Working Carto/Lantern Cave'], ['GIS', 'GIS']]);
  eq('others', [G0('Trip report 2026-08-22.docx'), G0('IMG_2045.jpg'), G0('entrances.kml'), G0('Research permit.pdf'), G0('newsletter 1987.pdf'), G0('gear list.csv')].map(x => x[1]), ['Trip Reports', 'Media', 'GIS', 'Misc', 'Library', 'Leads, Inventory and Rigging']);
  eq('not known: says so', G0('stuff.docx'), ['other', '']);
  eq('no such folder in this project: not made up', G0('entrances.kml', { dirs: ['Sketches'] }), ['GIS', '']);
  eq('folders: an album, a survey\'s raw files', [G0('Photos 2026-09-05', { inside: ['Inbox/x/a.jpg', 'Inbox/x/b.jpg'] }), G0('Lantern OG 2025-10-04', { inside: ['Inbox/x/a.dat', 'Inbox/x/b.txt', 'Inbox/x/c.txt'] })], [['photo', 'Media'], ['Survey data', 'Survey Data/Lantern Cave']]);
  const s0 = FL.suggestFile('Lantern_Cave_OG1-OG12_20260822.pdf', { names: N, dirs });
  eq('its day and its tags', [s0.date, s0.tags], ['2026-08-22', ['area:c1:OG1~OG12']]);
  ok('a number that is no day is not one', FL.suggestFile('scan 20269922.pdf', { names: N, dirs }).date === '' && FL.suggestFile('120260822.pdf', { names: N, dirs }).date === '');

  // ── Filing it (library.js) ───────────────────────────────────────────────
  const lib = require(path.join(root, 'library.js')), pd = path.join(dir, 'Sample Ridge');
  lib.setProject('p1', 'Sample Ridge', pd);
  const put = (rel, t) => { const f = path.join(pd, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return crypto.createHash('sha256').update(t).digest('hex'); };
  const srv0 = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); lib.handle(q, r, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv0.listen(0, '127.0.0.1', r));
  const call = async o => (await fetch(`http://127.0.0.1:${srv0.address().port}/file-in?project=p1`, { method: 'POST', body: JSON.stringify(o) })).json();
  const docs = () => FL.replayDocs(lib.read('docs').split('\n').filter(Boolean).map(JSON.parse)).docs;
  lib.append('p-p1', { op: 'project.set', name: 'Sample Ridge', who: 'T' }); lib.append('p-p1', { op: 'cave.set', cave: 'c1', name: 'Lantern Cave', who: 'T' });
  const h = put('Inbox/Lantern OG.pdf', 'made up pdf');
  let r = await call({ path: 'Inbox/Lantern OG.pdf', to: 'Sketches/Lantern Cave', who: 'Ana', doc: { title: 'Lantern OG', kind: 'notes', date: '2026-08-22', tags: ['survey:c1:OG', 'nonsense'], pages: [{ h: 'x' }] } });
  let d = docs()[r.doc];
  ok('moved, and a document with its original', r.path === 'Sketches/Lantern Cave/Lantern OG.pdf' && fs.existsSync(path.join(pd, 'Sketches/Lantern Cave/Lantern OG.pdf')) && !fs.existsSync(path.join(pd, 'Inbox/Lantern OG.pdf')) &&
    d.file.h === h && d.file.path === r.path && d.kind === 'notes' && d.tagList.join() === 'survey:c1:OG' && !d.pages.length && d.created.who === 'Ana', [r, d]);
  put('Inbox/Photos/b2.jpg', 'two'); put('Inbox/Photos/b10.jpg', 'ten'); put('Inbox/Photos/a.txt', 'words');
  r = await call({ path: 'Inbox/Photos', to: 'Media', who: 'Ana', doc: { title: 'Photos', kind: 'photo', tags: [] } }); d = docs()[r.doc];
  ok('a folder is one document', d.folder && d.file.path === 'Media/Photos/b2.jpg' && FL.fileType(d) === 'Photo album' && d.tagList.join() === 'project:p1' && fs.readdirSync(path.join(pd, 'Media/Photos')).length === 3, d);
  put('Inbox/Lantern OG.pdf', 'another'); put('Sketches/x.pdf', 'x'); put('outside.txt', 'x');
  const n = Object.keys(docs()).length, no = [{ path: 'Inbox/Lantern OG.pdf', to: 'Sketches/Lantern Cave' }, { path: 'Sketches/x.pdf', to: 'Misc' }, { path: 'Inbox/../outside.txt', to: 'Misc' }, { path: 'Inbox/Lantern OG.pdf', to: '../..' }, { path: 'Inbox/Lantern OG.pdf', to: '' }, { path: 'Inbox/Lantern OG.pdf', to: 'Inbox/x' }, { path: 'Inbox', to: 'Misc' }, { path: 'Inbox/Lantern OG.pdf', to: '.flex' }];
  const said = []; for (const o of no) said.push((await call(o)).error);
  ok('refused, and nothing written: a file of that name there, not from the Inbox, outside, no folder', said.every(Boolean) && Object.keys(docs()).length === n && fs.existsSync(path.join(pd, 'Inbox/Lantern OG.pdf')) && fs.existsSync(path.join(pd, 'Sketches/x.pdf')), said);

  // ── The spreadsheet ──────────────────────────────────────────────────────
  const G = await fake(), BOOK = 'madeUpSpreadsheet04', rows = fake.FILES();
  ok('a list of files is not one of leads, nor of rigging, nor the other way', FL.readLeadSheet(rows) === null && FL.readRigSheet(rows) === null && FL.readFileSheet(fake.ROWS) === null && FL.readFileSheet(fake.RIG()) === null);
  G.state.books[BOOK] = { title: 'Sample Ridge - Overview', tabs: [{ title: 'Caves', rows: [['Cave', 'Status'], ['Lantern Cave', 'Open']] }, { title: 'All files', rows }] };
  Object.assign(process.env, G.env, { FLEX_GOOGLE_DIR: dir, FLEX_GOOGLE_CHECK_MS: '1', FLEX_GOOGLE_RETRY_MS: '600000' });
  const M = require(path.join(root, 'google_sheets.js'));
  const srv = http.createServer((q, r1) => { const u = new URL(q.url, 'http://x'); M.handle(q, r1, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r1 => srv.listen(0, '127.0.0.1', r1));
  const api = async (p, body) => (await fetch(`http://127.0.0.1:${srv.address().port}/${p}`, body ? { method: 'POST', body: JSON.stringify(body) } : undefined)).json();
  await api('app', { text: G.app }); G.state.picks = BOOK; await fetch((await api('start', {})).url);
  const read = () => api(`leads?kind=files&fresh=1&sheet=${BOOK}`), send = o => api('change', Object.assign({ kind: 'files', sheet: BOOK, who: 'Ana' }, o));
  r = await read();
  ok('one line a file', r.tab === 'All files' && r.leads.length === 4 && JSON.stringify(r.leads[1].fields) === JSON.stringify({ type: 'Survey scan', caves: ['Lantern Cave', 'Paper Moon Cave'], about: 'OG1 to OG12', date: '2026-08-22', by: 'Ana Example', notes: '2 pages', link: 'https://example.com/scan' }), r.leads);
  const L = r.leads[1], first = JSON.stringify(rows[1]);
  r = await send({ fields: { about: 'OG1 to OG12, BW14', date: '2026-08-23' }, base: { about: 'OG1 to OG12', date: '2026-08-22' }, was: { id: L.id, row: L.row, cave: '', station: L.station, fields: L.fields } });
  ok('changed: those cells only, the day as a day; two columns added', rows[2][3] === 'OG1 to OG12, BW14' && rows[2][4] === fake.SERIAL('2026-08-23') && rows[2][5] === 'Ana Example' && rows[0].slice(8).join() === 'Recently added,FLEX ID' && JSON.stringify(rows[1]) === first && !r.waiting.length, [rows, r.waiting]);
  r = await send({ list: [{ who: 'Bo', from: { lead: 'doc1', upto: ['*', 'survey:c1:OG'] }, add: { cave: '', station: 'New scan.pdf' }, fields: { type: 'Survey scan', caves: ['Lantern Cave'], about: 'Survey OG', date: '1970s', notes: 'In Sketches/Lantern Cave' } }] });
  r = await read();
  const at = r.leads.find(l => l.id === 'doc1');
  ok('a new file has a line, marked', at && at.station === 'New scan.pdf' && at.fields.caves.join() === 'Lantern Cave' && at.fields.date === '1970s' && /^Bo, \d{4}/.test(at.recent) && r.sent.some(f => f.lead === 'doc1' && f.upto.length === 2) && at.row === 6, [at, r.sent]);
  await send({ list: [{ who: 'Bo', from: { lead: 'doc1', upto: ['*'] }, add: { cave: '', station: 'New scan.pdf' }, fields: { type: 'Survey scan' } }] });
  ok('sent from two computers: one line', (await read()).leads.filter(l => /New scan/.test(l.station)).length === 1);
  await send({ list: [{ who: 'Bo', from: { lead: 'doc2', upto: ['*'] }, add: { cave: '', station: 'Notes of a day.pdf' }, fields: { type: 'Survey scan', caves: ['Lantern Cave'], about: 'Survey BW', notes: 'In Sketches' } }] });
  r = await read();
  const t = r.leads.find(l => l.id === 'doc2');
  ok('listed by somebody already: only what was empty is filled in, and it is not in the Inbox any more', t && t.row === 4 && t.station === 'Notes of a day' && t.fields.type === 'Other' && t.fields.about === 'Survey BW' && t.fields.notes === 'In Sketches' && r.leads.length === 5 && !t.recent, t);

  // ── Two files of one name, names parted with ";", its caves ──────────────
  const B2 = 'madeUpSpreadsheet06', two = [['File', 'Caves', 'About', 'Folder', 'Notes'], ['scan.pdf', 'Lantern Cave; Paper Moon Cave', '', 'Sketches/One', ''], ['scan.pdf', 'Paper Moon Cave; Lantern Cave', '', 'Sketches/Two', '']];
  G.state.books[B2] = { title: 'Another', tabs: [{ title: 'Caves', rows: [['Cave'], ['Lantern Cave'], ['Bell Pit']] }, { title: 'All files', rows: two }] };
  await api('change', { kind: 'files', sheet: B2, who: 'Bo', list: [{ who: 'Bo', from: { lead: 'doc9', upto: ['*'] }, add: { cave: '', station: 'scan.pdf' }, fields: { about: 'BW14', dir: 'Sketches/Two' } }] });
  ok('the one in its folder', two.length === 3 && two[2][2] === 'BW14' && !two[1][2], two);
  let r2 = await api(`leads?kind=files&fresh=1&sheet=${B2}`); const L2 = r2.leads[0];
  await api('change', { kind: 'files', sheet: B2, who: 'Bo', fields: { caves: ['Lantern Cave', 'Paper Moon Cave', 'Bell Pit'] }, base: { caves: L2.fields.caves }, was: { id: L2.id, row: L2.row, cave: '', station: L2.station, fields: L2.fields } });
  ok('a cave added: parted as the others are', two[1][1] === 'Lantern Cave; Paper Moon Cave; Bell Pit', two[1]);
  eq('the caves it lists', [(await api('caves?sheet=' + B2)).caves, (await api('caves?sheet=' + BOOK)).caves], [['Lantern Cave', 'Bell Pit'], ['Lantern Cave']]);

  // ── What goes there by itself ────────────────────────────────────────────
  let k = 0; const E = o => { k++; return Object.assign({ id: 'a.' + k, dev: 'a', seq: k, t: `2026-02-0${o.day || 2}T00:00:00Z`, who: 'Ana' }, o); }, H = 'a'.repeat(64);
  const P = FL.replayProject([E({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave' }), E({ op: 'sheet.set', kind: 'files', sheet: BOOK, name: 'x' })], 'p1');
  const mk = (id, o, p) => [E(Object.assign({ op: 'doc.add', doc: id, title: id, kind: 'notes', tags: ['cave:c1'] }, o))].concat(p ? [E({ op: 'doc.file', doc: id, file: { h: H, ext: 'pdf', name: 'f', path: p } })] : []);
  const log = [].concat(mk('new', {}, 'Sketches/n.pdf'), mk('old', { day: 1 }, 'Sketches/o.pdf'), mk('nofile', {}), mk('pic', { kind: 'photo' }, 'Media/a.jpg'), mk('album', { kind: 'photo', folder: true }, 'Media/Day/a.jpg'), mk('look', {}, '@s1/x.pdf'));
  const box = l => FL.fileOutbox(FL.replayDocs(l), P).map(o => [o.doc, o.file, o.dir, o.more || null]);
  eq('new ones with a file in the folder; photos only as an album', box(log), [['new', 'n.pdf', 'Sketches', null], ['album', 'Day', 'Media', null]]);
  const listed = log.concat(E({ op: 'doc.sheet', doc: 'new', sheet: BOOK, upto: ['*', 'cave:c1'] }));
  ok('in the list: not again; a later tag is', !box(listed).some(x => x[0] === 'new') && JSON.stringify(box(listed.concat(E({ op: 'doc.tag', doc: 'new', target: 'survey:c1:OG' }))).find(x => x[0] === 'new')[3]) === '["survey:c1:OG"]');
  ok('another spreadsheet starts over', FL.fileOutbox(FL.replayDocs(listed), Object.assign({}, P, { sheets: { files: { id: 'other', t: P.sheets.files.t } } })).some(o => o.doc === 'new' && !o.more));

  srv.close(); srv0.close(); G.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
