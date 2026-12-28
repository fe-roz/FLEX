// Browser check of a phone's file in the project's Inbox (project-inbox.js) and its leads going on to the Leads spreadsheet
// (project-sheet.js), in the real page: brought in by itself and put away, the three columns asked about first, the leads in
// the spreadsheet once and noted in the log, a change to a line, a file of another project, a broken one, older leads put in by hand, and
// what goes back to a phone. A made-up workbook, no CDN. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_phone_leads.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexpl-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_SHEETS_DIR: path.join(T, 'sheets'), FLEX_SHEETS_CHECK_MS: '100', FLEX_PROJECT_INDEX: '0' });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8744;
const { chromium } = require('playwright'), SB = require('../sample_book.js'), JSZip = require(path.join(ROOT, 'viewer_build', 'libs', 'jszip.min.js')), FL = require(path.join(ROOT, 'viewer_build', 'libs', 'flexlib.js'));
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const lib = require(path.join(ROOT, 'library.js')), gs = require(path.join(ROOT, 'sheet_files.js'));
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname.startsWith('/api/lib/')) return lib.handle(q, r, u.pathname.slice(9), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/sheets/')) return gs.handle(q, r, u.pathname.slice(12), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/')) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{"error":"not here"}'); }
    const f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' }); r.end(b); });
  }).listen(PORT, '127.0.0.1');
  const at = `http://127.0.0.1:${PORT}/`, J = async (p, b) => (await fetch(at + p, b ? { method: 'POST', body: JSON.stringify(b) } : undefined)).json();
  const pd = path.join(T, 'shared', 'Sample Ridge'); fs.mkdirSync(pd, { recursive: true });
  const o1 = await J('api/lib/open-folder', { path: pd, create: true, name: 'Sample Ridge' }), pid = o1.id || o1.project.id, scope = 'p-' + pid;
  const BOOK = path.join(pd, 'Sample Ridge - Leads.xlsx');
  await SB.write(BOOK, [{ title: 'Leads', rows: SB.ROWS }]);
  let rows = []; const now = async () => (rows = (await SB.read(BOOK)).tabs['Leads']), wrote = () => fs.statSync(BOOK).mtimeMs, wrote0 = wrote(); await now();
  const rec = o => lib.append(scope, Object.assign({ who: 'Tester', t: '2026-01-02T00:00:00Z' }, o));
  rec({ op: 'project.set', name: 'Sample Ridge' }); rec({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave', sources: [{ file: 'LC.plt' }] });
  rec({ op: 'lead.set', lead: 'own1', target: 'station:c1:BW2', t: '2026-01-01T00:00:00Z', fields: { status: 'open', desc: 'Kept in FLEX' }, base: [] });
  rec({ op: 'sheet.set', kind: 'leads', sheet: gs.sheetId(pid, 'Sample Ridge - Leads.xlsx'), file: 'Sample Ridge - Leads.xlsx', name: 'Sample Ridge - Leads' });
  // A phone's file
  const inbox = path.join(pd, 'Inbox'); fs.mkdirSync(inbox, { recursive: true });
  let seq = 0;
  const phone = (list, project = { id: pid, name: 'Sample Ridge' }) => {
    const es = list.map(o => { seq++; return Object.assign({ id: 'ph1.' + seq, dev: 'ph1', seq, who: 'Ana', t: `2026-01-03T00:00:${String(seq).padStart(2, '0')}Z`, base: [] }, o); });
    const z = new JSZip();
    z.file('manifest.json', JSON.stringify({ format: 'flex-sync', version: FL.FORMAT, created: '2026-01-03T00:00:00Z', from: { dev: 'ph1', who: 'Ana' }, project, scopes: {}, blobs: 0 }));
    z.file(`logs/p-${project.id}/log-ph1.jsonl`, es.map(e => JSON.stringify(e)).join('\n') + '\n');
    return z.generateAsync({ type: 'nodebuffer' });
  };
  const drop = (name, b) => fs.writeFileSync(path.join(inbox, `FLEX-sync-${name}.zip`), b);

  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
  p.setDefaultTimeout(20000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.addInitScript(() => { window.FLEX_INBOX_MS = 300; localStorage.setItem('flex.author', 'Tester'); });
  await p.goto(at + 'index.html', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjSheet && window._pjInbox, null, { timeout: 30000 });
  await p.evaluate(async id => {
    const st = (name, n) => ({ name, n, e: 0, v: 0, survey: 'BW' });
    window._caveImports = [{ name: 'LC.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [st('BW1', 1), st('BW2', 2), st('BW14', 14)], surveys: [{ code: 'BW' }], segments: [], leads: [] } }];
    if (window._pj.pid !== id) { window._pjWs = undefined; await window._pj._setProject(id); }
    window._pjApi.render();
  }, pid);
  const row = () => p.evaluate(() => (document.querySelector('[data-f=sheet]') || { textContent: '' }).textContent);
  const press = (sel, t) => p.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].filter(q => q.textContent.includes(x)).pop(); if (!e) throw new Error('no ' + x); e.click(); }, [sel, t]);
  const has = async t => (await now()).some(x => x.join('|').includes(t)), log = () => lib.read(scope);
  await p.waitForFunction(() => window._pjSheet.leads().length === 5);

  // 1. Dropped in the Inbox: in by itself, and put away
  drop('one', await phone([{ op: 'lead.set', lead: 'found1', target: 'station:c1:BW1', fields: { status: 'open', desc: 'Low crawl' } }, { op: 'note.set', note: 'n1', target: 'station:c1:BW1', text: 'Damp' }]));
  await p.waitForFunction(() => !!window._pj.P.leads.found1);
  ok('its lead and its note are in', await p.evaluate(() => Object.keys(window._pj.P.notes).join()) === 'n1');
  for (let i = 0; i < 40 && fs.readdirSync(inbox).length; i++) await wait(100);
  ok('the file is put away, not deleted', !fs.readdirSync(inbox).length && fs.readdirSync(path.join(lib.madeDir(pd, 'Phone files'))).join() === 'FLEX-sync-one.zip');
  await wait(2500);
  ok('nothing is written before the three columns are agreed to', wrote() === wrote0 && /1 lead from the project is not in it yet/.test(await row()), await row());
  if (process.env.SHOT) await p.evaluate(() => { const s = document.querySelector('[data-f=sheet]').cloneNode(true), w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:20px;top:20px;width:330px;z-index:99999;padding:12px;background:#181c22;color:#e6e6e6;font:13px sans-serif'; w.appendChild(s); document.body.appendChild(w); });
  if (process.env.SHOT) { await p.locator('#shotbox').screenshot({ path: path.join(process.env.SHOT, 'waiting.png') }); await p.evaluate(() => document.getElementById('shotbox').remove()); }
  await press('[data-f=sheet] button', 'Put it in');
  await p.waitForSelector('text=three columns'); await press('.pj-modal button', 'Add them and save');
  for (let i = 0; i < 60 && !(await has('Low crawl')); i++) await wait(100);
  ok('then it is in the spreadsheet, found by Ana', rows.some(x => x.includes('Low crawl') && x.some(c => /^Ana, /.test(c)) && x.some(c => /^found1\./.test(c))));
  ok('shown once, as FLEX\'s own until its line is sure', await p.evaluate(() => window._pjApi.leadsAt('c1', 'BW1').filter(x => /found1/.test(x.id)).length) === 1);
  await wait(150); await p.evaluate(() => window._pjSheet.read(true));
  await p.waitForFunction(() => !window._pj.P.leads.found1 && !!window._pj.P.sheetLeads.found1);
  const l1 = await p.evaluate(() => window._pjApi.leadsAt('c1', 'BW1').filter(x => /found1/.test(x.id)).map(x => [x.id, x.own, !!x.sheet]));
  ok('then as the spreadsheet\'s, still once', JSON.stringify(l1) === '[["sheet-found1","found1",true]]', l1);
  ok('the log says it is there', /"op":"lead\.sheet"/.test(log()) && await p.evaluate(() => [...window._pj.P.log].filter(e => e.op === 'lead.sheet').length) === 1);
  ok('the older lead stays in FLEX', !(await has('Kept in FLEX')) && await p.evaluate(() => !!window._pj.P.leads.own1));

  // 2. A second trip: a change to a line of the spreadsheet, one more lead; no question this time
  const line = await p.evaluate(() => { const x = window._pjSheet.forPhone().leads.find(l => l.sheet.station === 'bw14'); return x; });
  ok('for a phone: every field, the line, when it was read', line && line.fields.hazards.length === 2 && line.sheet.row === 3 && /^20/.test(line.sheet.at) && line.target === 'station:c1:BW14', line);
  drop('two', await phone([{ op: 'lead.set', lead: line.id, target: line.target, fields: { status: 'deadend' }, prev: { status: line.fields.status }, sheet: { row: line.sheet.row, cave: line.sheet.cave, station: line.sheet.station, fields: line.fields } },
    { op: 'lead.set', lead: 'found2', target: 'station:c1:BW2', fields: { status: 'open', desc: 'Up the slope' } }]));
  for (let i = 0; i < 100 && !((await has('Up the slope')) && rows[2][5] !== 'Confirmed'); i++) await wait(100);
  ok('both by themselves', await has('Up the slope') && rows[2][5] === FL.statusLabel('deadend'), rows[2]);
  await wait(300); await p.evaluate(() => window._pjSheet.read(true));
  await p.waitForFunction(() => !window._pj.P.leads.found2);
  const n = wrote(); await wait(2500);
  ok('and only once', wrote() === n && rows.filter(x => x.includes('Up the slope')).length === 1);
  ok('a changed line is never FLEX\'s own lead', await p.evaluate(() => Object.keys(window._pj.P.leads).join()) === 'own1');

  // 3. Another project's file, a broken one
  drop('other', await phone([{ op: 'lead.set', lead: 'z1', target: 'station:c9:Z1', fields: { status: 'open' } }], { id: 'pother', name: 'Other Hill' }));
  fs.writeFileSync(path.join(inbox, 'FLEX-sync-broken.zip'), 'not a zip');
  await p.waitForFunction(() => window._pjInbox.state.said.size === 2);
  const say = await p.evaluate(() => ['other', 'broken'].map(x => window._pjInbox.says(`Inbox/FLEX-sync-${x}.zip`).textContent));
  ok('left where they are, and why', /for “Other Hill”, not this project/.test(say[0]) && /couldn’t be read/.test(say[1]) && fs.readdirSync(inbox).length === 2 && !/z1/.test(log()), say);

  // 4. Older leads, when a person says so; and what a sync file takes along
  await press('[data-f=sheet] button', '⋯');
  await p.waitForSelector('text=Put the lead kept in FLEX into it');
  if (process.env.SHOT) await p.locator('.pj-modal-box').last().screenshot({ path: path.join(process.env.SHOT, 'older.png') });
  await press('.pj-modal button', 'Put the lead kept in FLEX');
  for (let i = 0; i < 60 && !(await has('Kept in FLEX')); i++) await wait(100);
  ok('an older lead goes too', await has('Kept in FLEX'));
  const [dl] = await Promise.all([p.waitForEvent('download'), press('button', 'Everything')]);
  const man = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('manifest.json').async('string'));
  ok('a sync file takes the spreadsheet\'s open leads along', man.sheet && man.sheet.leads.length >= 2 && man.sheet.leads.every(l => l.id && l.target && l.fields && l.sheet), man.sheet);
  const ex = await p.evaluate(() => window._flexLeads.exportFor(window._caveImports[0], new Map(window._caveImports[0].parsed.stations.map(s => [s.name, s]))).leads.map(l => [l.id, !!l.sheet, l.station]));
  ok('and so does a map', ex.some(x => x[0] === 'sheet-found1' && x[1] && x[2] === 'BW1') && ex.filter(x => x[0].endsWith('found1')).length === 1, ex);
  ok('no errors in the page', !errs.length, errs);

  await b.close(); srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
