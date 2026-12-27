// Tests of a project's workbook (sheet_files.js, xlsx_file.js, flexlib readLeadSheet): finding it, reading, changing only the
// cells meant while everything else in the file stays, a change made in two places, the file open in Excel, half synced, renamed or
// replaced by a synced copy, a Drive's second copy, older copies, and what is refused. A made-up workbook (tools/sample_book.js), a temp folder.
//
//   node tools/test_sheet_files.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const root = path.join(__dirname, '..'), T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexsf-')));
const FL = require('../viewer_build/libs/flexlib.js'), JSZip = require('../viewer_build/libs/jszip.min.js'), XF = require('../xlsx_file.js'), SB = require('./sample_book.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const call = (port, method, p, { body, headers } = {}) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: Object.assign({ Host: '127.0.0.1:' + port }, headers) }, x => { let t = ''; x.on('data', c => { t += c; }); x.on('end', () => { let o = null; try { o = JSON.parse(t); } catch (_) {} res({ status: x.statusCode, o }); }); });
  r.on('error', rej); r.end(body === undefined ? undefined : JSON.stringify(body));
});

(async () => {
  // ── The list in the spreadsheet ──────────────────────────────────────────
  const L = FL.readLeadSheet(SB.ROWS), a = L.leads[0];
  ok('headings found under another line; empty and prepared lines left out', L.head === 2 && L.leads.length === 5 && L.leads.map(x => x.row).join() === '3,4,5,8,9', L.leads.map(x => x.row));
  ok('one lead, every column', a.cave === 'Lantern Cave' && a.station === 'bw14' && a.scan === 'BW p2' && a.checked === '2026-09-05' && a.open && JSON.stringify(a.fields) === JSON.stringify({ status: 'confirmed', types: ['Aid climb'], priority: '1', potential: 'High', desc: 'Black opening up high',
    air: 'Strong out', water: 'Dry', w: 1.5, h: 3.05, seen: 9, hazards: ['Exposure / fall', 'Cold / wet'], found: 'Ana Example, 2026-06-13' }), a);
  ok('closed ones; a number people wrote in words stays', L.leads[3].open === false && L.leads[3].fields.status === 'deadend' && L.leads[3].fields.types.length === 2 && L.leads[3].fields.w === 'about 1', L.leads[3]);
  ok('a status of their own: open or closed as the spreadsheet says', L.leads[4].open === false && L.leads[4].fields.status === 'Given up', L.leads[4]);
  ok('other columns order; not a lead list: null', FL.readLeadSheet([['Status', 'Station', 'Cave name'], ['', '7', 'Pit A']]).leads[0].station === '7' && FL.readLeadSheet([['Item', 'Count'], ['Rope', '2']]) === null && FL.readLeadSheet([]) === null);
  const ev = (n, o) => Object.assign({ op: 'sheet.set', kind: 'leads', id: 'a.' + n, dev: 'a', n, t: `2026-01-0${n}T00:00:00Z`, who: 'T' }, o);
  const S1 = FL.replayProject([ev(1, { sheet: 'x1', file: 'A.xlsx', name: 'A' }), ev(2, { sheet: 'x1', file: 'B.xlsx', name: 'B' })], 'p').sheets.leads;
  ok('the project knows which file; renamed and picked again it is still the same one', S1.id === 'x1' && S1.file === 'B.xlsx' && S1.name === 'B' && S1.t === '2026-01-01T00:00:00Z', S1);

  // ── Finding and reading it ───────────────────────────────────────────────
  const P = SB.project(T), F = 'Sample Ridge - Overview.xlsx', f = P.at(F), C = await SB.computer(P, path.join(T, 'one'), { check: 400 }), { api } = C, at = C.of(F);
  const gear = SB.GEAR(), make = () => SB.write(f, [{ title: 'Select Cave', rows: [['Cave', 'Station', 'Status'], ['Lantern Cave', '1', 'Open']] }, { title: 'Leads', rows: SB.ROWS.concat([[], [], []]), head: 2, filter: 'A2:U900', formulas: { A3: ['IF(F3="Dead end","Closed","Open")', 'Open'], V3: ['B3&"!"', 'Lantern Cave!'], V12: ['B12&"!"', '!'] } }, gear[0], gear[5]]);
  ok('nothing there yet', (await api('find?project=' + P.pid)).files.length === 0 && /no folder/.test((await api('find?project=nope')).error));
  await make(); fs.mkdirSync(P.at('Misc'), { recursive: true });
  await SB.write(P.at('Misc/Ropes.xlsx'), [{ title: 'x', rows: [['Rope', 'Length']] }]); fs.writeFileSync(P.at('Misc/broken.xlsx'), 'PK half'); fs.writeFileSync(P.at('~$' + 'x.xlsx'), ''); fs.writeFileSync(P.at('Misc/old.xlsx'), Buffer.from('d0cf11e0a1b11ae10000000000', 'hex'));
  const found = (await api('find?project=' + P.pid)).files, by = n => found.find(x => x.file === n);
  ok('the files, and what is in each', found.length === 4 && by(F).has.join() === 'leads,gear' && by(F).sheet === at.sheet && !by('Misc/Ropes.xlsx').has.length && /syncing/.test(by('Misc/broken.xlsx').error) && /password/.test(by('Misc/old.xlsx').error), found);
  fs.unlinkSync(P.at('~$x.xlsx'));
  const r1 = await C.list(F), bytes0 = fs.readFileSync(f);
  ok('the leads, from the tab Leads and not Select Cave', r1.leads.length === 5 && r1.title === 'Sample Ridge - Overview' && r1.tab === 'Leads' && !r1.old && !r1.copies.length, r1);
  ok('reading never writes', fs.readFileSync(f).equals(bytes0));
  ok('no such list in it: said', (await C.list(F, 'rigging')).code === 'sheet');
  const refused = async file => (await C.list(file)).error;
  ok('outside the project, .flex, a look-only folder, another kind of file', /not an Excel/.test(await refused('../x.xlsx')) && /not an Excel/.test(await refused('.flex/x.xlsx')) && /not an Excel/.test(await refused('@s1/x.xlsx')) && /not an Excel/.test(await refused('x.xls')) && !!(await api('leads?sheet=../../x')).error);
  if (process.platform !== 'win32') { await SB.write(path.join(T, 'theirs', 'Away.xlsx'), [{ title: 'Leads', rows: SB.ROWS }]); fs.symlinkSync(path.join(T, 'theirs', 'Away.xlsx'), P.at('Link.xlsx')); ok('nor through a link out of it', /link out/.test(await refused('Link.xlsx'))); fs.unlinkSync(P.at('Link.xlsx')); }
  ok('other websites are refused', (await call(C.port, 'GET', '/leads?sheet=' + at.sheet, { headers: { Origin: 'https://example.com' } })).status === 403 && (await call(C.port, 'GET', '/leads?sheet=' + at.sheet, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status === 403
    && (await call(C.port, 'GET', '/find?project=x', { headers: { Host: 'evil.example' } })).status === 403 && (await call(C.port, 'POST', '/change', { body: Object.assign({ fields: {}, add: { cave: 'x' } }, at), headers: { Origin: 'https://example.com' } })).status === 403);

  // ── Changing it ──────────────────────────────────────────────────────────
  const rows = async () => (await SB.read(f)).tabs.Leads, parts = async b => { const z = await JSZip.loadAsync(b), o = {}; for (const n of Object.keys(z.files)) o[n] = await z.file(n).async('string'); return o; };
  const change = (l, fields, more) => { const base = {}; Object.keys(fields).forEach(k => { base[k] = l.fields[k] === undefined ? null : l.fields[k]; }); return api('change', Object.assign({ who: 'Dee Madeup', fields, base, was: { id: l.id, row: l.row, cave: l.cave, station: l.station, fields: l.fields } }, at, more)); };
  const add = (station, fields) => api('change', Object.assign({ who: 'Dee Madeup', fields, add: { cave: 'Lantern Cave', station } }, at));
  const drop = (r, again) => api('drop', Object.assign({ qid: r.waiting[0].qid, again }, at)), span = 22;                 // 21 headings, and a formula beside them
  let A = r1.leads[0], was = await rows(), before = await parts(bytes0);
  let r = await change(A, { status: 'deadend', h: 6.1, hazards: ['Loose rock', 'Cold / wet'] }), R = await rows(), after = await parts(fs.readFileSync(f));
  ok('a change: only its cells', !r.waiting.length && R[2][5] === 'Dead end' && R[2][13] === 20 && R[2][15] === 'Loose rock, Cold / wet' && R[2].slice(1, 21).filter((v, i) => v !== was[2][i + 1]).length === 3, R[2]);
  ok('the other lines are as they were', JSON.stringify(R.slice(3).map(x => x.slice(0, span))) === JSON.stringify(was.slice(3)), R.slice(3));
  const lead = Object.keys(before).find(n => /sheet2/.test(n)), untouched = Object.keys(before).filter(n => n !== lead && n !== 'xl/workbook.xml');
  ok('every other part of the file is the same', untouched.every(n => before[n] === after[n]) && Object.keys(before).join() === Object.keys(after).join());
  ok('formulas, dropdowns and colours stay, and it is calculated again when opened', after[lead].includes('<f>IF(F3=&quot;Dead end&quot;,&quot;Closed&quot;,&quot;Open&quot;)</f>') && ['conditionalFormatting', 'dataValidations'].every(n => { const x = s => new RegExp(`<${n}[^]*</${n}>`).exec(s)[0]; return x(before[lead]) === x(after[lead]); }) && /<calcPr[^>]* fullCalcOnLoad="1"/.test(after['xl/workbook.xml']));
  ok('three columns added after the last, the ID hidden, the filter over them', JSON.stringify(R[1].slice(span)) === '["Recently added","Notes","FLEX ID"]' && /<col [^>]*(min="25"[^>]*max="25"[^>]*hidden="1"|hidden="1"[^>]*min="25"[^>]*max="25")/.test(after[lead]) && r.cols.id === 24, [R[1], /<cols>.*<\/cols>/.exec(after[lead])]);
  A = r.leads.find(l => l.station === 'bw14'); const idA = A.id;
  ok('its line has an ID now, it reads back the same, closed though the formula is not calculated yet', /^f/.test(idA) && A.fields.h === 6.1 && !A.open && r.leads.filter(l => l.id).length === 1, A);
  const col = t => R[1].indexOf(t), older = path.join(T, 'one', 'sheets', 'older', at.sheet);
  ok('the file from before is kept', fs.readdirSync(older).length === 1 && fs.readFileSync(path.join(older, fs.readdirSync(older)[0])).equals(bytes0));

  // Changed in both places
  await SB.edit(f, (b, t) => { b.set(t('Leads'), 3, 5, 'Confirmed'); b.set(t('Leads'), 3, 7, '4'); });
  r = await change(A, { status: 'open', desc: 'Tried again', priority: '4' }); R = await rows();
  ok('the same field: the spreadsheet\'s stays, FLEX\'s goes in Notes; the others combine', R[2][5] === 'Confirmed' && R[2][8] === 'Tried again' && /^check this: Status Open \(Dee Madeup, \d{4}-\d\d-\d\d\)$/.test(R[2][col('Notes')]) && !r.waiting.length, R[2]);
  // Sorted by somebody: lines 3 and 4 change places
  const swap = () => SB.edit(f, (b, t) => { const t1 = t('Leads'), x = t1.rows[2].slice(), y = t1.rows[3].slice(); for (let c = 1; c < 25; c++) if (c !== 21) { b.set(t1, 3, c, y[c] === undefined ? '' : y[c]); b.set(t1, 4, c, x[c] === undefined ? '' : x[c]); } });
  await swap(); A = (await C.list(F)).leads.find(l => l.id === idA);
  await swap(); await change(A, { air: 'None' }); R = await rows();
  ok('after a sort: the right line', A.row === 4 && R[2][10] === 'None' && R.filter(x => x[10] === 'None').length === 1, [A.row, R[2]]);
  const c1 = r.leads.find(l => l.station === 'BW99');
  await SB.edit(f, (b, t) => b.set(t('Leads'), 4, 8, 'Someone wrote more here'));
  r = await change(c1, { priority: '1' }); R = await rows();
  ok('no ID and changed a lot: nothing is written, it is kept and said', r.waiting.length === 1 && r.waiting[0].state === 'stuck' && R[3][7] === '3', r.waiting);
  ok('…and can be forgotten', !(await drop(r)).waiting.length);
  await SB.edit(f, (b, t) => b.set(t('Leads'), 3, 3, 'BW2'));
  ok('an ID beside another station is void', !(await C.list(F)).leads.some(l => l.id === idA)); await SB.edit(f, (b, t) => b.set(t('Leads'), 3, 3, 'bw14'));

  // A new lead
  r = await add('BW7', { status: 'open', desc: '=1+1 & <b>', types: ['Mop-up'], w: 0.5, temp: 'cold' }); R = await rows();
  const nl = R[9], day = nl[col('Recently added')];
  ok('a new one goes under the last line, marked; words are never a formula', R.length === 12 && nl[1] === 'Lantern Cave' && nl[3] === 'BW7' && nl[5] === 'Open' && nl[8] === '=1+1 & <b>' && nl[12] === 0.5 && /^Dee Madeup, \d{4}-\d\d-\d\d$/.test(day), nl);
  ok('a field without a column is not lost', nl[col('Notes')] === 'Temperature cold', nl);
  ok('read back: once, with its ID and mark', r.leads.filter(l => l.station === 'BW7').length === 1 && r.leads.find(l => l.station === 'BW7').recent === day && !r.waiting.length);
  await add('BW7', { desc: 'The same again' }); await add('BW8', {}); R = await rows();
  ok('another at that station: said in Notes', /maybe the same lead/.test(R[10][col('Notes')]));
  ok('a line with only a formula in it is free, and the formula stays', R[11][3] === 'BW8' && (await SB.read(f)).book.fixed((await SB.read(f)).book.tabs[1], 12, 21) !== '', R[11]);
  await SB.edit(f, (b, t) => b.set(t('Leads'), 10, col('Recently added'), 'Dee Madeup, 2026-01-01')); r = await add('BW9', {});
  ok('a mark older than 30 days is cleared with the next change', (await rows())[9][col('Recently added')] === '' && !r.leads.find(l => l.station === 'BW7').recent);

  // ── Open somewhere, half synced, renamed ─────────────────────────────────
  const lock = P.at('~$' + F), b1 = fs.readFileSync(f);
  if (process.platform !== 'win32') {
    fs.writeFileSync(lock, 'x'); r = await add('BW20', { desc: 'Found while open' }); const wid = r.waiting[0].id;
    ok('open in Excel: kept here, said why, the file untouched, still read', !r.old && r.waiting.length === 1 && /open in Excel/.test(r.hold) && r.leads.length > 5 && fs.readFileSync(f).equals(b1) && JSON.parse(fs.readFileSync(path.join(C.M.CACHE, at.sheet + '.waiting.json'), 'utf8')).some(x => x.id === wid), r.hold);
    r = await change({ id: wid, row: 0, cave: 'Lantern Cave', station: 'BW20', fields: { desc: 'Found while open' } }, { desc: 'Better words' });
    ok('…changed again before it was saved: still one', r.waiting.length === 1);
    const n0 = fs.readdirSync(older).length; await C.list(F); ok('trying again makes no more older copies', fs.readdirSync(older).length === n0);
    fs.unlinkSync(lock); r = await C.list(F); R = await rows();
    ok('saved when it is closed', !r.waiting.length && !r.hold && R.filter(x => x[3] === 'BW20').length === 1 && R.find(x => x[3] === 'BW20')[8] === 'Better words', r.hold);
    fs.writeFileSync(lock, 'x'); const old = new Date(Date.now() - 3 * 864e5); fs.utimesSync(lock, old, old);
    r = await add('BW22', {}); ok('a lock left behind days ago does not count', !r.waiting.length); fs.unlinkSync(lock);
    if (process.getuid && process.getuid()) { fs.chmodSync(f, 0o444); r = await add('BW23', {}); ok('a file one may only look at: said, kept', r.waiting.length === 1 && /only look/.test(r.hold)); fs.chmodSync(f, 0o644); await C.list(F); }
  }
  const good = fs.readFileSync(f); fs.writeFileSync(f, good.subarray(0, good.length >> 1));
  r = await add('BW24', { desc: 'While syncing' });
  ok('half synced: the leads from before, the change waits, the file is left alone', r.old && r.code === 'busy' && r.leads.length > 5 && r.waiting.length === 1 && fs.statSync(f).size === good.length >> 1, [r.code, r.error]);
  fs.writeFileSync(f, good); r = await C.list(F); ok('…then it goes in', !r.waiting.length && r.leads.some(l => l.station === 'BW24'));
  fs.renameSync(f, P.at('Renamed.xlsx')); r = await C.list(F);
  ok('renamed: said, the leads from before', r.code === 'missing' && r.old && r.leads.length > 5);
  r = await api('leads?' + new URLSearchParams({ sheet: at.sheet, project: P.pid, file: 'Renamed.xlsx' })); ok('picked again under its new name: the same spreadsheet', !r.old && r.title === 'Renamed'); fs.renameSync(P.at('Renamed.xlsx'), f);
  fs.writeFileSync(P.at('Sample Ridge - Overview (1).xlsx'), good); fs.writeFileSync(P.at('Sample Ridge - Overview 2.xlsx'), good);
  ok('a second copy a Drive made: said', (await C.list(F)).copies.join() === 'Sample Ridge - Overview (1).xlsx');
  fs.unlinkSync(P.at('Sample Ridge - Overview (1).xlsx')); fs.unlinkSync(P.at('Sample Ridge - Overview 2.xlsx'));

  // ── Somebody saves in the same moment ────────────────────────────────────
  await wait(450); await C.list(F); ok('looked after for a while, then done', !fs.existsSync(path.join(C.M.CACHE, at.sheet + '.waiting.json')));
  const theirs = fs.readFileSync(f); r = await add('BW30', { desc: 'Mine' }); A = r.leads.find(l => l.id === idA); await change(A, { potential: 'Low' });
  fs.writeFileSync(f, theirs); await SB.edit(f, (b, t) => b.set(t('Leads'), 5, 8, 'Written by a friend'));            // their copy, from before, takes its place
  r = await C.list(F); R = await rows();
  ok('a synced copy replaced the file: FLEX\'s changes go in once more, the friend\'s stay', R.filter(x => x[3] === 'BW30').length === 1 && R[2][9] === 'Low' && R[4][8] === 'Written by a friend', R[2]);
  const row30 = R.findIndex(x => x[3] === 'BW30') + 1, wipe = () => SB.edit(f, (b, t) => t('Leads').rows[row30 - 1].slice().forEach((v, c) => { if (v !== '' && c !== 21) b.set(t('Leads'), row30, c, ''); }));
  await wipe(); await C.list(F); ok('deleted after that: it stays deleted', !(await rows()).some(x => x[3] === 'BW30'));
  await wait(450); await C.list(F);
  // The file changes between FLEX reading it and saving
  let raced = false;
  const load = XF.load; XF.load = async b => { const k = await load(b); if (!raced && b.equals(fs.readFileSync(f))) { raced = true; await SB.edit(f, (x, t) => x.set(t('Leads'), 5, 9, 'High')); } return k; };
  r = await add('BW31', {}); XF.load = load; R = await rows();
  ok('changed right before saving: both are in it', raced && R[4][9] === 'High' && R.filter(x => x[3] === 'BW31').length === 1 && !r.waiting.length, R[4]);
  for (let i = 0; i < 14; i++) await change((await C.list(F)).leads.find(l => l.id === idA), { air: 'Air ' + i });
  ok('older copies: the last ten', fs.readdirSync(older).length === 10, fs.readdirSync(older).length);

  // ── What may not be written ──────────────────────────────────────────────
  const F2 = 'Protected.xlsx', at2 = C.of(F2), head = SB.ROWS[1].concat(['Recently added', 'Notes', 'FLEX ID']);
  await SB.write(P.at(F2), [{ title: 'Leads', rows: [head, ['Open', 'Lantern Cave', '', 'BW1', '', 'Open', '', 2, 'x'].concat(Array(15).fill(''))], protect: true, open: ['I2', 'X2', 'W2'], formulas: {} }, ]);
  let p = await C.list(F2); const l2 = p.leads[0], ch = (fields, base) => api('change', Object.assign({ who: 'D', fields, base, was: { row: l2.row, cave: l2.cave, station: l2.station, fields: l2.fields } }, at2)), b2 = fs.readFileSync(P.at(F2));
  p = await ch({ priority: '3' }, { priority: '2' }); ok('a protected cell: said, nothing written', p.waiting[0].state === 'stuck' && /protected/.test(p.waiting[0].why) && fs.readFileSync(P.at(F2)).equals(b2), p.waiting);
  p = await api('drop', Object.assign({ qid: p.waiting[0].qid }, at2)); p = await ch({ desc: 'y' }, { desc: 'x' }); ok('one that is open for changes', !p.waiting.length && p.leads[0].fields.desc === 'y', p.waiting);
  await wait(450); await C.list(F2);
  await SB.write(P.at(F2), [{ title: 'Leads', rows: [head, ['Open', 'Lantern Cave', '', 'BW1', '', 'Open', '', '', 'x']], formulas: { H2: ['1+1', '2'] } }]);
  p = await ch({ priority: '3', desc: 'z' }, { priority: '2', desc: 'x' }); ok('a calculated cell is left alone, and the rest of that change with it', p.waiting[0].state === 'stuck' && /calculated/.test(p.waiting[0].why) && p.leads[0].fields.desc === 'x', p.waiting);
  const Fd = FL.readLeadSheet([['Cave', 'Station', 'Status', 'Found by', 'Found on'], ['Pit A', '1', 'Open', 'Ana', '2026-01-02']]);
  ok('found by and on: one field in FLEX', Fd.leads[0].fields.found === 'Ana, 2026-01-02');

  // ── Files as other programs write them ───────────────────────────────────
  const z = await JSZip.loadAsync(good), one = 'xl/worksheets/sheet2.xml', x0 = await z.file(one).async('string');
  z.file(one, x0.replace(/<(\/?)(worksheet|sheetData|row|c|v|f|is|t|cols|col|dimension|autoFilter)(?=[\s/>])/g, '<$1x:$2').replace('xmlns="', 'xmlns:x="').replace(/<x:c r="A\d+"/g, '<x:c').replace(/<x:row r="\d+"/, '<x:row'));
  const odd = await z.generateAsync({ type: 'nodebuffer' }), k = await XF.load(odd), kt = k.tabs[1], plain = await XF.load(good);
  ok('names with x: before them', JSON.stringify(kt.rows[1]) === JSON.stringify(plain.tabs[1].rows[1]), [kt.rows[1], plain.tabs[1].rows[1]]);
  k.set(kt, 2, 8, 'Words'); ok('…and written back so', (await XF.load(await k.save())).tabs[1].rows[1][8] === 'Words');
  const w = await XF.load(fs.readFileSync(P.at(F2))), t0 = w.tabs[0]; w.set(t0, 2, 8, 'a\nb _x0041_ \u0001é😀'); w.set(t0, 40, 30, 1.5); const w2 = (await XF.load(await w.save())).tabs[0];
  ok('new lines, odd characters, a cell far away', w2.rows[1][8] === 'a\nb _x0041_ é😀' && w2.rows[39][30] === 1.5, w2.rows[1][8]);
  C.close();

  // ── The real server ──────────────────────────────────────────────────────
  const uf = path.join(root, 'user_files'), had = fs.existsSync(uf), key = path.join(uf, 'test-private-' + process.pid + '.json');
  fs.mkdirSync(uf, { recursive: true }); fs.writeFileSync(key, '{"secret":"made up"}');
  const sp = 20000 + process.pid % 20000;
  const srv = spawn(process.execPath, ['-e', `require('./settings.js').server.port = ${sp}; require('./server.js');`], { cwd: root, env: Object.assign({}, process.env, { FLEX_ADB: 'off' }), stdio: 'ignore' });
  try {
    const q = '/api/sheets/leads?' + new URLSearchParams(at);
    for (let i = 0; i < 80; i++) { if (await call(sp, 'GET', q).then(() => true, () => false)) break; await wait(250); }
    ok('the server has the route', (await call(sp, 'GET', q)).o.leads.length > 5);
    const u = '/user_files/' + path.basename(key), via = a1 => call(sp, 'GET', '/proxy?url=' + encodeURIComponent(a1));
    ok('FLEX\'s own files are not served', (await call(sp, 'GET', u)).status === 404 && (await call(sp, 'GET', '/client/..' + u)).status === 404 && (await call(sp, 'GET', '/package.json')).status === 200);
    ok('nor through the proxy, nor the spreadsheet', (await via(`http://127.0.0.1:${sp}${u}`)).status === 403 && (await via(`http://localhost:${sp}${q}`)).status === 403);
  } finally { srv.kill(); fs.rmSync(key, { force: true }); if (!had) try { fs.rmdirSync(uf); } catch (_) {} }
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
