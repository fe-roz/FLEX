// Browser check of the Leads spreadsheet in the real page (index.html): the Google app file, signing in and picking (a
// stand-in for Google), its leads in ❓ Leads, on a station's card and on the map, the lead's window, changing it and adding
// one (also with Google away), reading again, a friend's computer, signing out, taking it away. Made-up data, no CDN. Not part of tools/test_*.js: it needs Playwright
// and Chromium.
//
//   node tools/browser_menu/check_lead_sheet.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexls-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_GOOGLE_DIR: path.join(T, 'google') });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8743;
const { chromium } = require('playwright'), fake = require('../fake_google.js');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

(async () => {
  const G = await fake(), BOOK = 'madeUpSpreadsheet01', rows = JSON.parse(JSON.stringify(fake.ROWS));
  G.state.books[BOOK] = { title: 'Sample Ridge - Leads', tabs: [{ title: 'Leads', rows }] }; G.state.picks = BOOK;
  Object.assign(process.env, G.env);
  const lib = require(path.join(ROOT, 'library.js')), gs = require(path.join(ROOT, 'google_sheets.js'));
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname.startsWith('/api/lib/')) return lib.handle(q, r, u.pathname.slice(9), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/google/')) return gs.handle(q, r, u.pathname.slice(12), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/')) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{"error":"not here"}'); }
    const f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' }); r.end(b); });
  }).listen(PORT, '127.0.0.1');
  lib.setProject('p1', 'Sample Ridge');
  const rec = o => lib.append('p-p1', Object.assign({ who: 'Tester', t: '2026-01-01T00:00:00Z' }, o));
  rec({ op: 'project.set', name: 'Sample Ridge' }); rec({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave', sources: [{ file: 'LC.plt' }] });
  rec({ op: 'lead.set', lead: 'own1', target: 'station:c1:BW2', fields: { status: 'open', desc: 'Kept in FLEX' }, base: [] });

  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  const load = async () => {
    await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjSheet, null, { timeout: 30000 });
    await p.evaluate(async () => {
      localStorage.setItem('flex.author', 'Tester');
      const st = (name, n) => ({ name, n, e: 0, v: 0, survey: 'BW' });
      window._caveImports = [{ name: 'LC.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [st('BW1', 1), st('BW2', 2), st('BW14', 14)], surveys: [{ code: 'BW' }], segments: [], leads: [] } }];
      if (window._pj.pid !== 'p1') { window._pjWs = undefined; await window._pj._setProject('p1'); }
      window._pjApi.render();
    });
  };
  await load();
  const text = () => p.evaluate(() => (document.querySelector('[data-f=sheet]') || { textContent: '' }).textContent);
  const press = (sel, t) => p.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].filter(q => q.textContent.includes(x)).pop(); if (!e) throw new Error('no ' + x); e.click(); }, [sel, t]);
  const shot = async (n, sel) => { if (process.env.SHOT) await p.locator(sel).last().screenshot({ path: path.join(process.env.SHOT, n + '.png') }); };
  const list = () => p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => x.querySelector('[data-f=sheet], [data-f=sheet-add]') && !x.querySelector('.lp-section')); return [...s.querySelectorAll('.pj-item')].map(x => x.textContent); });

  // 1. The app file, signing in, picking
  await press('button', 'Leads spreadsheet…');
  await p.waitForSelector('[data-f=googleapp]');
  await press('.pj-modal button', 'Use this file');
  ok('no file chosen: said', /Choose the file/.test(await p.textContent('.pjs-err')));
  await p.setInputFiles('[data-f=googleapp]', { name: 'client.json', mimeType: 'application/json', buffer: Buffer.from('{"web":{}}') });
  await press('.pj-modal button', 'Use this file');
  await p.waitForFunction(() => /Desktop app/.test((document.querySelector('.pjs-err') || { textContent: '' }).textContent));
  ok('a wrong file: said, the window stays', true);
  await shot('google app file', '.pj-modal-box');
  await p.setInputFiles('[data-f=googleapp]', { name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(G.app) });
  await press('.pj-modal button', 'Use this file');
  await p.waitForFunction(() => window._pj.P.sheets.leads && window._pjSheet.leads().length === 5);
  ok('picked: the project remembers which one', await p.evaluate(() => window._pj.P.sheets.leads.name) === 'Sample Ridge - Leads');
  ok('its leads are not copied into the project\'s log', !/Black opening/.test(lib.read('p-p1')) && Object.keys(await p.evaluate(() => window._pj.P.leads)).length === 1);
  ok('every window closed', await p.locator('.pj-modal').count() === 0);

  // 2. In the list, on the station, on the map
  const l1 = await list();
  ok('list: open ones with FLEX\'s own, marked, by priority', l1.length === 4 && /bw14 · Lantern Cave.*Confirmed.*from the spreadsheet/.test(l1[0]) && l1.some(x => /Kept in FLEX/.test(x) && !/spreadsheet/.test(x)), l1);
  ok('list: why one is not on the map', l1.some(x => /Somewhere Else Cave.*no cave of that name/.test(x)) && l1.some(x => /BW99.*no station of that name/.test(x)), l1);
  ok('the row: name and when it was read', /Sample Ridge - Leads.*read /.test(await text()), await text());
  ok('station: small or capital letters, both leads of a station', await p.evaluate(() => window._pjApi.leadsAt('c1', 'BW14').length === 1 && window._pjApi.leadsAt('c1', 'BW2').length === 2));
  const drawn = await p.evaluate(() => {
    const E = [], keep = [window.Cesium, window.cesiumViewer, window._inventory, window._ridgeMarks], any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : any()), apply: any, construct: any });
    window.Cesium = new Proxy({ CustomDataSource: function () { return { entities: { removeAll() { E.length = 0; }, add(e) { E.push(e); return e; } } }; } }, { get: (t, k) => t[k] || any() });
    window.cesiumViewer = any(); window._inventory = window._ridgeMarks = undefined;                     // only the leads
    try { window._pjApi.drawLeads(); } finally { [window.Cesium, window.cesiumViewer, window._inventory, window._ridgeMarks] = keep; }
    return E.map(e => [e.name, e.properties.leadId, e.position.x]);
  });
  ok('map: open leads with a place, at the station', JSON.stringify(drawn.map(d => d[0]).sort()) === '["Lead at BW14","Lead at BW2"]' && drawn.some(d => d[1] === 'sheet-3' && d[2] === 14), drawn);
  await p.evaluate(() => { document.querySelectorAll('.lp-section-header').forEach(h => { if (/Leads/.test(h.textContent) && !h.nextSibling.classList.contains('open')) h.click(); }); });
  if (process.env.SHOT) { await p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => x.querySelector('[data-f=sheet]') && !x.querySelector('.lp-section')); const w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:20px;top:20px;width:340px;z-index:99999;background:#14181a;color:#e8ece9;padding:10px'; w.appendChild(s.cloneNode(true)); document.body.appendChild(w); }); await shot('leads list', '#shotbox'); await p.evaluate(() => document.getElementById('shotbox').remove()); }

  // 3. One lead: its window, the way to its line
  await p.evaluate(() => { window._pjApi.editLead('c1', 'BW14', window._pjApi.leadsAt('c1', 'BW14')[0]); });
  const w = await p.textContent('.pj-modal-box');
  ok('its window: the fields the spreadsheet has, and the rest of the line', /line 3/.test(w) && /Aid climb/.test(w) && /Breezeway/.test(w) && !/Gear needed/.test(w) && !/Remove/.test(w), w);
  await shot('one lead', '.pj-modal-box');
  await p.evaluate(() => { window.open = u => { window._opened = u; return null; }; });
  await press('.pj-modal button', 'Open in the spreadsheet');
  ok('opens its line', await p.evaluate(() => window._opened) === `https://docs.google.com/spreadsheets/d/${BOOK}/edit#gid=100&range=3:3`, await p.evaluate(() => window._opened));

  // 3b. Changing it, adding one
  const edit = (st, x) => p.evaluate(([n, i]) => { window._pjApi.editLead('c1', n, i ? window._pjApi.leadsAt('c1', n)[0] : null); }, [st, x]);
  const chip = v => p.locator(`.pj-modal-box button[data-v="${v}"]`).last().click();
  await edit('BW14', true); await chip('open'); await p.locator('.pj-modal-box textarea').fill('Better words');
  await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => /three columns/.test((document.querySelector('.pj-modal-box') || { textContent: '' }).textContent));
  await shot('first change', '.pj-modal-box');
  await press('.pj-modal button', 'Cancel'); ok('the first change is asked about; Cancel writes nothing', !G.state.wrote);
  await edit('BW14', true); await chip('open'); await p.locator('.pj-modal-box textarea').fill('Better words'); await press('.pj-modal button', 'Save');
  await p.waitForSelector('text=three columns'); await press('.pj-modal button', 'Add them and save');
  await p.waitForFunction(() => window._pjApi.leadsAt('c1', 'BW14')[0].fields.desc === 'Better words');
  ok('changed in the spreadsheet: those cells only', rows[2][5] === 'Open' && rows[2][8] === 'Better words' && rows[2][9] === 'High' && rows[2][12] === '1,5');
  ok('its marker keeps its place after it got an ID', await p.evaluate(() => /^sheet-f/.test(window._pjApi.leadsAt('c1', 'BW14')[0].id)));
  await edit('BW1', false);
  ok('a new one says where it goes', /into the spreadsheet “Sample Ridge - Leads”/.test(await p.textContent('.pj-modal-box')));
  await p.locator('.pj-modal-box textarea').fill('Found today'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjSheet.leads().length === 6);
  const nw = rows[rows.length - 1];
  ok('a new one: under the last line, marked, not in the project\'s log', nw[1] === 'Lantern Cave' && nw[3] === 'BW1' && nw[8] === 'Found today' && /^Tester, /.test(nw[21]) && !/Found today/.test(lib.read('p-p1')), nw);
  ok('in the list: recently added, by whom', (await list()).some(x => /BW1 .*recently added: Tester/.test(x)), await list());
  G.state.down = true;
  await edit('BW2', false); await p.locator('.pj-modal-box textarea').fill('Found while away'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjSheet.leads().length === 7);
  ok('Google away: shown at once, waiting', /1 change waiting/.test(await text()) && (await list()).some(x => /BW2 .*waiting to be sent/.test(x)), await text());
  G.state.down = false; await press('[data-f=sheet] button', 'Read again');
  await p.waitForFunction(() => !/waiting/.test(document.querySelector('[data-f=sheet]').textContent) && !window._pjSheet.state.busy);
  ok('sent when Google is back', rows[rows.length - 1][8] === 'Found while away');
  await edit('BW2', true);                                       // BW2's first is FLEX's own: it stays in FLEX
  await p.locator('.pj-modal-box textarea').fill('Still kept in FLEX'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pj.P.leads.own1.fields.desc === 'Still kept in FLEX');
  ok('a lead FLEX had before stays in FLEX', true);
  const x4 = rows.find(x => x[3] === 'BW99'); await p.evaluate(() => { const x = window._pjSheet.leads().find(l => l.sheet.station === 'BW99'); window._pjApi.editLead(null, x.where, x); });
  await p.locator('.pj-modal-box textarea').fill('Mine'); x4[8] = 'Rewritten by someone'; await press('.pj-modal button', 'Save');
  await p.waitForSelector('[data-f=stuck]', { state: 'attached' });
  ok('a line FLEX can\'t find: said, with what was typed', /Not sent: BW99.*Mine/.test(await p.evaluate(() => document.querySelector('[data-f=stuck]').textContent)) && x4[8] === 'Rewritten by someone');
  if (process.env.SHOT) { await p.evaluate(() => { const w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:20px;top:20px;width:340px;z-index:99999;background:#14181a;color:#e8ece9;padding:10px;font:13px sans-serif'; const s = document.querySelector('[data-f=sheet]').parentElement; w.appendChild(s.cloneNode(true)); document.body.appendChild(w); }); await shot('after changes', '#shotbox'); await p.evaluate(() => document.getElementById('shotbox').remove()); }
  await press('[data-f=stuck] button', 'Forget this change'); await p.waitForFunction(() => !document.querySelector('[data-f=stuck]'));

  // 4. Changed in the spreadsheet; Google away
  rows[2][5] = 'Dead end'; rows.push(['Open', 'Lantern Cave', '', 'BW1', '', 'Open', '', '1', 'A new one']);
  await press('[data-f=sheet] button', 'Read again');
  await p.waitForFunction(() => window._pjSheet.leads().length === 8);
  const l2 = await list();
  ok('read again: the closed one leaves the open list, the new one is there', !l2.some(x => /bw14/.test(x)) && l2.some(x => /A new one/.test(x)), l2);
  G.state.down = true; await press('[data-f=sheet] button', 'Read again');
  await p.waitForFunction(() => /can’t answer|can’t be reached/.test(document.querySelector('[data-f=sheet]').textContent));
  ok('Google away: said, the leads stay', /from the last time/.test(await text()) && (await list()).length === l2.length);
  G.state.down = false;

  // 5. A friend: the project has the spreadsheet, this computer is not signed in
  fs.rmSync(gs.SIGN_FILE); fs.rmSync(gs.CACHE, { recursive: true }); await gs.signOut();
  await load();
  await p.waitForFunction(() => /Sign in and pick it/.test((document.querySelector('[data-f=sheet]') || { textContent: '' }).textContent), null, { timeout: 40000 });
  const n = lib.read('p-p1').length;
  await press('[data-f=sheet] button', 'Sign in and pick it');
  await p.waitForFunction(() => window._pjSheet.leads().length === 8);
  ok('a friend signs in: only that spreadsheet is offered, nothing recorded', G.state.seen[G.state.seen.length - 1].file_ids === BOOK && lib.read('p-p1').length === n);

  // 6. A snapshot, and taking it away
  ok('a snapshot of a past day: not shown', await p.evaluate(() => { window._pj.at = '2026-01-02'; const k = window._pjSheet.leads().length; window._pj.at = null; return k; }) === 0);
  await press('[data-f=sheet] button', '⋯'); await press('.pj-modal button', 'Take it away');
  await p.waitForFunction(() => !window._pj.P.sheets.leads && document.querySelector('[data-f=sheet-add]'));
  ok('taken away: its leads are gone, FLEX\'s own stays', (await list()).length === 1);
  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close(); G.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
