// Browser check of the rigging notes in the real page (index.html): kept in FLEX in a project without a spreadsheet (adding,
// changing, undo, the list, the station's card, the map, a map for a phone), then with a Rigging spreadsheet (a stand-in for
// Google). Made-up data, no CDN. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_rigging.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexrg-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_GOOGLE_DIR: path.join(T, 'google'), FLEX_GOOGLE_CHECK_MS: '1' });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8751;
const { chromium } = require('playwright'), fake = require('../fake_google.js');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

(async () => {
  const G = await fake(), BOOK = 'madeUpSpreadsheet03', rows = fake.RIG();
  G.state.books[BOOK] = { title: 'Sample Ridge - Rigging Notes', tabs: [{ title: 'Rigging', rows }] }; G.state.picks = BOOK;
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

  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjRig, null, { timeout: 30000 });
  await p.evaluate(async () => {
    localStorage.setItem('flex.author', 'Tester');
    const st = (name, n) => ({ name, n, e: 0, v: 0, survey: 'BW' });
    window._caveImports = [{ name: 'LC.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [st('BW1', 1), st('BW2', 2), st('BW14', 14)], surveys: [{ code: 'BW' }], segments: [], leads: [] } }];
    window._pjWs = undefined; await window._pj._setProject('p1'); window._pjApi.render();
  });
  const press = (sel, t) => p.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].filter(q => q.textContent.includes(x)).pop(); if (!e) throw new Error('no ' + x); e.click(); }, [sel, t]);
  const shot = async (n, sel) => { if (process.env.SHOT) await p.locator(sel).last().screenshot({ path: path.join(process.env.SHOT, n + '.png') }); };
  const section = () => p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => x.querySelector('[data-f=rigsheet], [data-f=rigsheet-add]') && !x.querySelector('.lp-section')); return { all: s.textContent, items: [...s.querySelectorAll('.pj-item')].map(x => x.textContent) }; });
  const put = (k, v) => p.locator(`.pj-modal-box [data-k="${k}"]`).fill(v), chip = v => p.locator(`.pj-modal-box button[data-v="${v}"]`).last().click();
  const edit = (st, i) => p.evaluate(([n, k]) => window._pjRig.edit('c1', n, k == null ? null : window._pjRig.at('station:c1:' + n)[k]) && 0, [st, i]);
  const idle = () => p.waitForFunction(() => !document.querySelector('.pj-modal'));

  // 1. A simple project: kept in FLEX
  ok('none yet: how to add one', /None yet\. Select the station/.test((await section()).all), await section());
  await edit('BW14'); await press('.pj-modal button', 'Save'); await idle();
  ok('an empty one is not saved', await p.evaluate(() => window._pjRig.all().length) === 0);
  await edit('BW14'); await put('no', '2'); await put('where', 'Bell pitch'); await chip('Pit'); await put('drop', '21,5'); await put('rope', '30'); await put('anchors', '2 bolts'); await put('rigged', '2026-12-20'); await chip('Partly');
  ok('its window', /New rigging note at BW14/.test(await p.textContent('.pj-modal-box')) && !/spreadsheet|Status/.test(await p.textContent('.pj-modal-box')));
  await shot('rigging note', '.pj-modal-box'); await press('.pj-modal button', 'Save'); await idle();
  await p.waitForFunction(() => window._pjRig.all().length === 1);
  ok('kept in the project\'s log, numbers as numbers', await p.evaluate(() => { const f = Object.values(window._pj.P.rigs)[0].fields; return f.drop === 21.5 && f.rope === 30 && f.rigged === '2026-12-20' && f.inplace === 'Partly'; }));
  await edit('BW1'); await put('no', '1'); await put('where', 'First step'); await put('rope', '9'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRig.all().length === 2);
  let s = await section();
  ok('listed from the entrance in', s.items.length === 2 && /^1\. First step · BW1 · Lantern Cave/.test(s.items[0]) && /2\. Bell pitch.*Pit · 21.5 m · rope 30 m · rope partly in place/.test(s.items[1]), s.items);
  const card = n => p.evaluate(x => { window._pjApi.openCard({ imp: window._caveImports[0], code: 'BW', cid: 'c1', name: x }); return [...document.querySelectorAll('[data-rig]')].filter(e => !e.closest('.lp-section') || /Anchors/.test(e.textContent)).map(e => e.textContent); }, n);
  const c = await card('BW14');
  ok('on the station\'s card, with its anchors; and a button there', c.some(t => /Bell pitch.*Anchors: 2 bolts.*Last rigged: 2026-12-20/.test(t)) && await p.locator('[data-act=rig]').count() > 0, c);
  await edit('BW14', 0); await put('rope', '35'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRig.at('station:c1:BW14')[0].fields.rope === 35);
  const h = await p.evaluate(() => { const e = window._pj.proj.filter(x => x.op === 'rig.set').pop(); return [window._pjApi.describe(e), e.fields, e.prev, window._pjApi.inverse && window._pjApi.inverse(e)]; });
  ok('history says what', h[0] === 'Rigging at BW14 · Lantern Cave: rope' && h[2].rope === 30 && (!h[3] || h[3].fields.rope === 30), h);
  const drawn = await p.evaluate(() => {
    const E = [], keep = [window.Cesium, window.cesiumViewer], any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : any()), apply: any, construct: any });
    window.Cesium = new Proxy({ CustomDataSource: function () { return { entities: { removeAll() { E.length = 0; }, add(e) { E.push(e); return e; } } }; } }, { get: (t, k) => t[k] || any() });
    window.cesiumViewer = any();
    try { window._pjRig.draw(); } finally { [window.Cesium, window.cesiumViewer] = keep; }
    return E.map(e => [e.name, e.label.text, e.position.x, e.properties.stationName]);
  });
  ok('map: the rope at each drop, at its station', JSON.stringify(drawn) === '[["Rigging at BW1","rope 9 m",1,"BW1"],["Rigging at BW14","rope 35 m",14,"BW14"]]', drawn);
  const ex = () => p.evaluate(() => window._pjRig.exportAt(window._caveImports[0], new Map(window._caveImports[0].parsed.stations.map(x => [x.name, x]))).map(x => [x.s.name, x.data.fields.where, !!x.data.sheet, (x.data.heads || []).length]));
  ok('a map for a phone takes them, with what they stand on', JSON.stringify(await ex()) === '[["BW1","First step",false,1],["BW14","Bell pitch",false,1]]', await ex());

  // 2. With a spreadsheet
  await press('button', 'Rigging spreadsheet…');
  await p.waitForSelector('[data-f=googleapp]');
  await p.setInputFiles('[data-f=googleapp]', { name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(G.app) }); await press('.pj-modal button', 'Use this file');
  await p.waitForFunction(() => window._pj.P.sheets.rigging && window._pjRigSheet.lines().length === 4);
  s = await section();
  ok('its lines beside FLEX\'s own; one not on the map says why', s.items.length === 6 && s.items.some(t => /Old shaft · A1 · Somewhere Else Cave.*no cave of that name/.test(t)) && s.items.some(t => /rope 9.2 m.*from the spreadsheet/.test(t)), s.items);
  ok('nothing written yet, the leads left alone', !G.state.wrote && !(await p.evaluate(() => window._pj.P.sheets.leads)));
  const nth = await p.evaluate(() => window._pjRig.at('station:c1:BW14').findIndex(x => x.sheet));
  await edit('BW14', nth);
  ok('its window: which line', /line 3/.test(await p.textContent('.pj-modal-box')));
  await chip('Yes'); await press('.pj-modal button', 'Save');
  await p.waitForSelector('text=three columns'); await press('.pj-modal button', 'Add them and save');
  await p.waitForFunction(() => window._pjRig.at('station:c1:BW14').some(x => x.sheet && x.fields.inplace === 'Yes'));
  ok('changed there, only that cell', rows[2][9] === 'Yes' && rows[2][6] === '30' && rows[2][12] === 'Rub at the lip', rows[2]);
  await edit('BW2'); await put('where', 'Far drop'); await put('rope', '18'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRigSheet.lines().length === 5);
  ok('a new one goes there, not in the log', rows[6][2] === 'Far drop' && !/Far drop/.test(lib.read('p-p1')), rows[6]);
  if (process.env.SHOT) {                              // the section on its own, copied (its pane is closed here)
    await p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => x.querySelector('[data-f=rigsheet]') && !x.querySelector('.lp-section')), w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:0;top:0;width:340px;z-index:99999;background:#1c2022;padding:8px'; [...s.children].forEach(c => { const k = c.cloneNode(true); k.classList.add('open'); w.appendChild(k); }); document.body.appendChild(w); });
    await shot('rigging list', '#shotbox'); await p.evaluate(() => document.getElementById('shotbox').remove());
  }
  await press('[data-f=rigsheet] button', '⋯'); await press('.pj-modal button', 'Put the 2 rigging notes kept in FLEX');
  await p.waitForFunction(() => (window._pjRigSheet.state.r.held || []).length === 2 && !window._pjRigSheet.state.busy);
  await p.waitForTimeout(100); await press('[data-f=rigsheet] button', 'Read again');                 // looked at once more, then the log notes it
  await p.waitForFunction(() => window._pjRigSheet.lines().length === 7 && !Object.keys(window._pj.P.rigs).length);
  ok('FLEX\'s own go in when asked; then only the spreadsheet\'s are shown', rows.some(r => r[2] === 'Bell pitch' && r[6] === 35) && await p.evaluate(() => window._pjRig.all().length) === 7, rows);
  ok('a phone\'s map has the spreadsheet\'s lines', (await ex()).filter(x => x[2]).length === 6, await ex());
  ok('no errors on the page', !errs.length, errs);
  await b.close(); srv.close(); G.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
