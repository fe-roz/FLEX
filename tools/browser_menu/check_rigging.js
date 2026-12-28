// Browser check of the rigging notes in the real page (index.html): kept in FLEX in a project without a spreadsheet (adding,
// changing, undo, the list, the station's card, the map, a map for a phone), then with a Rigging spreadsheet (a made-up
// workbook). Made-up data, no CDN. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_rigging.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexrg-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_SHEETS_DIR: path.join(T, 'sheets'), FLEX_SHEETS_CHECK_MS: '1' });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8751;
const { chromium } = require('playwright'), SB = require('../sample_book.js');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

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
  lib.setProject('p1', 'Sample Ridge');
  const BOOK = path.join(lib.projDir('p1'), 'Sample Ridge - Overview.xlsx');
  await SB.write(BOOK, [{ title: 'Rigging', rows: SB.RIG() }]);
  let rows = []; const now = async () => (rows = (await SB.read(BOOK)).tabs['Rigging']), wrote = () => fs.statSync(BOOK).mtimeMs, wrote0 = wrote(); await now();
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
  // The window puts the cursor in its first field a moment after it opens: typing before that lands there.
  const invOpen = () => p.waitForFunction(() => { const w = document.querySelector('.inv-modal'); return w && w.contains(document.activeElement); });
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
    window.Cesium = new Proxy({ CustomDataSource: function () { return { entities: { suspendEvents() {}, resumeEvents() {}, values: E, getById: i => E.find(e => e.id === i), remove() {}, add(e) { E.push(e); return e; } } }; } }, { get: (t, k) => t[k] || any() });
    window.cesiumViewer = any();
    try { window._pjRig.draw(); } finally { [window.Cesium, window.cesiumViewer] = keep; }
    return E.map(e => [e.name, e.label.text, e.position.x, e.properties.stationName]);
  });
  ok('map: each drop at its station, with its rope and whether it is rigged', JSON.stringify(drawn) === '[["Rigging: 1. First step","First step · rope 9 m",1,"BW1"],["Rigging: 2. Bell pitch","Bell pitch · rope 35 m · partly rigged",14,"BW14"]]', drawn);
  const ex = () => p.evaluate(() => window._pjRig.exportAt(window._caveImports[0], new Map(window._caveImports[0].parsed.stations.map(x => [x.name, x]))).map(x => [x.s.name, x.data.fields.where, !!x.data.sheet, (x.data.heads || []).length]));
  ok('a map for a phone takes them, with what they stand on', JSON.stringify(await ex()) === '[["BW1","First step",false,1],["BW14","Bell pitch",false,1]]', await ex());

  // The cave as a whole: its card has the buttons, no station needed
  const caveCard = () => p.evaluate(() => { window._pjApi.openCard({ imp: window._caveImports[0], code: 'BW', cid: 'c1', level: 'cave' }); return document.getElementById('pj-card').textContent; });
  const last = op => p.evaluate(o => window._pj.proj.filter(x => x.op === o).pop(), op);
  await caveCard(); await p.evaluate(() => document.querySelector('#pj-card [data-act=rig]').click()); await p.waitForSelector('.pj-modal-box');
  ok('from the cave\'s card: for the cave, a station if known', /New rigging note at Lantern Cave/.test(await p.textContent('.pj-modal-box')) && await p.inputValue('.pj-modal-box [data-k=station]') === '', await p.textContent('.pj-modal-box'));
  await put('where', 'Deep pitch'); await put('rope', '40'); await shot('rigging for a cave', '.pj-modal-box'); await press('.pj-modal button', 'Save'); await idle();
  await p.waitForFunction(() => window._pjRig.at('cave:c1').length === 1);
  await p.evaluate(() => document.querySelector('#pj-card [data-act=inv]').click()); await invOpen();
  await p.fill('.inv-modal [data-f=name]', 'Dig kit'); await press('.inv-modal button', 'Save'); await idle();
  await p.waitForFunction(() => window._inventory.all().some(x => x.inv.target === 'cave:c1'));
  let cc = await caveCard();
  ok('both on the cave\'s card, in the list, and said in the history', /Deep pitch · Lantern Cave/.test(cc) && /Inventories \(1\)Dig kitLantern Cave/.test(cc) && (await section()).items.some(t => /Deep pitch · Lantern Cave/.test(t)) && await p.evaluate(e => window._pjApi.describe(e), await last('rig.set')) === 'New rigging note at Lantern Cave: name of the drop, rope', cc);
  if (process.env.SHOT) { await p.waitForTimeout(300); await shot('cave card', '#pj-card'); }
  const forCave = () => p.evaluate(() => [window._pjRig.exportCaves(['c1']).map(x => [x.target, x.fields.where]), window._pjRig.exportCaves(['c2']).length, window._inventory.exportCaves(['c1']).map(x => [x.target, x.name])]);
  ok('a phone\'s map takes them with their cave', JSON.stringify(await forCave()) === '[[["cave:c1","Deep pitch"]],0,[["cave:c1","Dig kit"]]]' && (await ex()).length === 2, await forCave());
  const out = await p.evaluate(() => { const i = window._caveImports[0], f = i._convertFn; i.parsed.segments = [{ survey: 'BW', points: [{ name: 'BW1', n: 1, e: 0, v: 0 }, { name: 'BW2', n: 2, e: 0, v: 0 }] }];
    const Ce = window.Cesium; window.Cesium = { Cartographic: { fromCartesian: p => ({ longitude: p.x / 1e5, latitude: p.y / 1e5, height: p.z }) }, Math: { toDegrees: v => v } };
    try { return window._exportCaves(-180, -90, 180, 90); } finally { i.parsed.segments = []; window.Cesium = Ce; } });
  ok('and the map itself has them', (out.rigging || []).some(x => x.target === 'cave:c1') && (out.inventories || []).some(x => x.target === 'cave:c1'), out);
  const openWhole = () => p.evaluate(() => { window._pjRig.edit('c1', undefined, window._pjRig.at('cave:c1')[0]); });
  await openWhole(); await p.waitForSelector('.pj-modal-box'); await put('station', 'zz1'); await press('.pj-modal button', 'Save'); await idle();
  ok('a station that is not there: it stays', await p.evaluate(() => window._pjRig.at('cave:c1').length) === 1);
  await openWhole(); await p.waitForSelector('.pj-modal-box'); await put('station', 'bw2'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRig.at('station:c1:BW2').length === 1 && !window._pjRig.at('cave:c1').length);
  const mvd = await last('rig.set');
  ok('moved onto its station, spelled as the cave has it, and said', mvd.target === 'station:c1:BW2' && mvd.prevTarget === 'cave:c1' && await p.evaluate(e => window._pjApi.describe(e), mvd) === 'Moved rigging from Lantern Cave to BW2 · Lantern Cave', mvd);
  await p.evaluate(() => { window._inventory.editInventory(window._inventory.all().find(x => x.inv.target === 'cave:c1')); }); await invOpen();
  await p.fill('.inv-modal [data-k=station]', 'BW14'); await press('.inv-modal button', 'Save'); await idle();
  await p.waitForFunction(() => window._inventory.all().some(x => x.inv.target === 'station:c1:BW14' && x.inv.name === 'Dig kit'));
  ok('the inventory too; both still on the cave\'s card', /Deep pitch · BW2/.test(cc = await caveCard()) && /Dig kitBW14/.test(cc), cc);
  await p.evaluate(id => window._pjApi.record('rig.del', { rig: id, base: [] }), mvd.rig); await p.waitForFunction(() => window._pjRig.all().length === 2);

  // 2. With a spreadsheet
  await press('button', 'Rigging spreadsheet…');
  await p.waitForSelector('text=Use “Sample Ridge - Overview”?'); await press('.pj-modal button', 'Use it');
  await p.waitForFunction(() => window._pj.P.sheets.rigging && window._pjRigSheet.lines().length === 4);
  s = await section();
  ok('its lines beside FLEX\'s own; one not on the map says why', s.items.length === 6 && s.items.some(t => /Old shaft · A1 · Somewhere Else Cave.*no cave of that name/.test(t)) && s.items.some(t => /rope 9.2 m.*from the spreadsheet/.test(t)), s.items);
  ok('nothing written yet, the leads left alone', wrote() === wrote0 && !(await p.evaluate(() => window._pj.P.sheets.leads)));
  const nth = await p.evaluate(() => window._pjRig.at('station:c1:BW14').findIndex(x => x.sheet));
  await edit('BW14', nth);
  ok('its window: which line', /line 3/.test(await p.textContent('.pj-modal-box')));
  await chip('Yes'); await press('.pj-modal button', 'Save');
  await p.waitForSelector('text=three columns'); await press('.pj-modal button', 'Add them and save');
  await p.waitForFunction(() => window._pjRig.at('station:c1:BW14').some(x => x.sheet && x.fields.inplace === 'Yes'));
  await now(); ok('changed there, only that cell', rows[2][9] === 'Yes' && rows[2][6] === '30' && rows[2][12] === 'Rub at the lip', rows[2]);
  await edit('BW2'); await put('where', 'Far drop'); await put('rope', '18'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRigSheet.lines().length === 5);
  await now(); ok('a new one goes there, not in the log', rows[6][2] === 'Far drop' && !/Far drop/.test(lib.read('p-p1')), rows[6]);
  await p.evaluate(() => { window._pjRig.edit('c1', null); }); await p.waitForSelector('.pj-modal-box'); await put('where', 'Some pitch'); await put('rope', '12'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRig.at('cave:c1').length === 1);
  await now(); ok('for the cave as a whole: Cave filled in, Station empty', rows[7][0] === 'Lantern Cave' && rows[7][2] === 'Some pitch' && !rows[7][3], rows[7]);
  ok('a phone\'s map and sync file take that line', await p.evaluate(() => window._pjRig.exportCaves(['c1']).length === 1 && window._pjRig.forPhone(false).notes.some(x => x.target === 'cave:c1')));
  await idle(); await openWhole(); await p.waitForSelector('.pj-modal-box'); await put('station', 'BW1'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => window._pjRig.at('station:c1:BW1').some(x => x.fields.where === 'Some pitch'));
  await now(); ok('given its station there', rows[7][3] === 'BW1' && rows[7][6] === 12 && !rows[8], rows[7]);
  await SB.edit(BOOK, (b, t) => { for (let c = 0; c < rows[7].length; c++) b.set(t('Rigging'), 8, c, ''); }); await press('[data-f=rigsheet] button', 'Read again'); await p.waitForFunction(() => window._pjRigSheet.lines().length === 5);
  if (process.env.SHOT) {                              // the section on its own, copied (its pane is closed here)
    await p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => x.querySelector('[data-f=rigsheet]') && !x.querySelector('.lp-section')), w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:0;top:0;width:340px;z-index:99999;background:#1c2022;padding:8px'; [...s.children].forEach(c => { const k = c.cloneNode(true); k.classList.add('open'); w.appendChild(k); }); document.body.appendChild(w); });
    await shot('rigging list', '#shotbox'); await p.evaluate(() => document.getElementById('shotbox').remove());
  }
  await press('[data-f=rigsheet] button', '⋯'); await press('.pj-modal button', 'Put the 2 rigging notes kept in FLEX');
  await p.waitForFunction(() => (window._pjRigSheet.state.r.held || []).length >= 2 && !window._pjRigSheet.state.busy);
  await p.waitForTimeout(100); await press('[data-f=rigsheet] button', 'Read again');                 // looked at once more, then the log notes it
  await p.waitForFunction(() => window._pjRigSheet.lines().length === 7 && !window.FlexLib.liveRigs(window._pj.P).length);
  await now(); ok('FLEX\'s own go in when asked; then only the spreadsheet\'s are shown', rows.some(r => r[2] === 'Bell pitch' && r[6] === 35) && await p.evaluate(() => window._pjRig.all().length) === 7, rows);
  ok('a phone\'s map has the spreadsheet\'s lines', (await ex()).filter(x => x[2]).length === 6, await ex());
  ok('no errors on the page', !errs.length, errs);
  await b.close(); srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
