// Browser check of the Inventory spreadsheet in the real page (project-gear.js, inventory.js): connecting, the inventories with
// the spreadsheet's counts at the stations its lines name, the columns asked about first, an entry that goes in, a phone's entry
// from the Inbox, a new inventory, one put on the map by hand, older ones when a person says so, and what goes to a phone.
// A made-up workbook, no CDN. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_gear_sheet.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexgs-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_SHEETS_DIR: path.join(T, 'sheets'), FLEX_SHEETS_CHECK_MS: '100', FLEX_PROJECT_INDEX: '0' });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8745;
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
  const BOOK = path.join(pd, 'Sample Ridge - Overview.xlsx');
  await SB.write(BOOK, [...SB.GEAR()]);
  let rows = []; const all0 = async () => (await SB.read(BOOK)).tabs, now = async () => (rows = (await all0())['Climb bag']), wrote = () => fs.statSync(BOOK).mtimeMs, wrote0 = wrote(); await now();
  const rec = o => lib.append(scope, Object.assign({ who: 'Tester', t: '2026-01-02T00:00:00Z' }, o));
  rec({ op: 'project.set', name: 'Sample Ridge' }); rec({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave', sources: [{ file: 'LC.plt' }] });
  rec({ op: 'inv.set', inv: 'old1', target: 'station:c1:BW1', fields: { name: 'Rope cache' }, prev: null, base: [] });
  rec({ op: 'inv.log', inv: 'old1', log: 'o1', date: '2026-01-02', by: 'Ana', action: 'left', items: [{ name: 'Tarp', qty: 2 }], photos: [], text: '', prev: null, base: [] });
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
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjGear && window._inventory && window._pjInbox, null, { timeout: 30000 });
  await p.evaluate(async id => {
    const st = (name, n) => ({ name, n, e: 0, v: 0, survey: 'BW' });
    window._caveImports = [{ name: 'LC.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [st('BW1', 1), st('BW2', 2), st('BW14', 14)], surveys: [{ code: 'BW' }], segments: [], leads: [] } }];
    if (window._pj.pid !== id) { window._pjWs = undefined; await window._pj._setProject(id); }
    window._pjApi.render();
  }, pid);
  const row = () => p.evaluate(() => (document.querySelector('[data-f=gear]') || { textContent: '' }).textContent);
  const press = (sel, t) => p.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].filter(q => q.textContent.includes(x)).pop(); if (!e) throw new Error('no ' + x); e.click(); }, [sel, t]);
  const all = () => p.evaluate(() => window._inventory.all().map(x => ({ id: x.inv.id, name: x.inv.name, at: x.inv.target, gear: !!x.inv.gear, gid: x.inv.gear && x.inv.gear.gid, n: x.inv.log.length, c: Object.fromEntries(x.inv.contents.map(c => [c.name, c.qty])), waiting: x.inv.waiting || 0 })));
  const one = async n => (await all()).find(x => x.name === n), log = () => lib.read(scope).split('\n').filter(Boolean).map(l => JSON.parse(l));
  const until = async f => { for (let i = 0; i < 100; i++) { if (await f()) return true; await wait(100); } return false; };
  const shot = async (sel, name) => { if (process.env.SHOT) await p.locator(sel).last().screenshot({ path: path.join(process.env.SHOT, name) }); };
  const entry = async (id, act, items) => {
    await p.evaluate(([i, a]) => { window._inventory.addEntry(window._inventory.lookup(i), null, { action: a }); }, [id, act]);
    await p.waitForSelector('.inv-modal [data-f=item]'); await wait(80);          // (the form puts the cursor in its first box a moment later)
    for (const [k, [n, q]] of Object.entries(items).entries()) { if (k) await press('.inv-modal button', 'Another item'); await p.locator('.inv-modal [data-f=item]').nth(k).fill(n); await p.locator('.inv-modal [data-f=qty]').nth(k).fill(String(q)); }
    await press('.inv-modal button', 'Save');
  };

  // 1. Connecting
  await press('[data-f=gear-add]', 'Inventory spreadsheet'); await p.waitForSelector('text=Use “Sample Ridge - Overview”?'); await press('.pj-modal button', 'Use it');
  await p.waitForFunction(() => window._pj.P.sheets.gear && window._pjGear.list().length === 2);
  let bag = await one('Climb bag'), a = await all();
  ok('its inventories beside FLEX\'s own', a.map(x => x.name).sort().join() === 'Climb bag,Field house,Rope cache' && bag.gear && bag.c['Bolt hangers, 8 mm'] === 14, a);
  ok('at the station its lines name; the other off the map', bag.at === 'station:c1:BW14' && (await one('Field house')).at === 'place:Field house', a);
  ok('nothing is written by looking', wrote() === wrote0 && !/"op":"inv\.(set|sheet)".*gear/.test(lib.read(scope)));

  // 2. An entry: asked about the columns first
  await entry(bag.id, 'took', { 'Rope, 9 mm, 30 m': 1 });
  await p.waitForSelector('text=adds two columns'); if (process.env.SHOT) await shot('.pj-modal-box', 'gear first.png');
  await press('.pj-modal button', 'Cancel'); await wait(300);
  bag = await one('Climb bag');
  ok('not agreed: in FLEX, shown, and not sent', bag.c['Rope, 9 mm, 30 m'] === 1 && bag.waiting === 1 && wrote() === wrote0 && /1 change from the project is not in it yet/.test(await row()), [bag, await row()]);
  await wait(2500); ok('and never by itself', wrote() === wrote0);
  await press('[data-f=gear] button', 'Put it in'); await p.waitForSelector('text=adds two columns'); await press('.pj-modal button', 'Add them and save');
  ok('then the count is in the spreadsheet', await until(async () => (await now())[1][1] === 1) && rows[1][9] === 'Tester', rows[1]);
  await until(async () => !(await one('Climb bag')).waiting); bag = await one('Climb bag');
  ok('shown once, with its entry', bag.c['Rope, 9 mm, 30 m'] === 1 && bag.n === 1 && !bag.waiting, bag);
  await wait(200); await p.evaluate(() => window._pjGear.read(true));
  ok('the log says it is there', await until(() => log().some(e => e.op === 'inv.sheet' && e.inv === bag.id && e.gid === bag.gid)));
  bag = await one('Climb bag'); ok('still once', bag.c['Rope, 9 mm, 30 m'] === 1, bag);
  if (process.env.SHOT) {
    await p.evaluate(id => { const c = window._inventory.card(window._inventory.lookup(id), true), w = document.createElement('div'); w.id = 'shotbox'; w.style.cssText = 'position:fixed;left:20px;top:20px;width:420px;z-index:99999;background:#1b1f22;padding:12px'; const g = document.querySelector('[data-f=gear]').cloneNode(true); w.append(c, g); document.body.appendChild(w); }, bag.id);
    await shot('#shotbox', 'gear card.png'); await p.evaluate(() => document.getElementById('shotbox').remove());
  }

  const drawn = await p.evaluate(id => { const c = window._inventory.card(window._inventory.lookup(id), true); return { upd: c.querySelector('.inv-upd').textContent, line: [...c.querySelectorAll('.inv-contents tr')].find(r => r.dataset.item === 'Bolt hangers, 8 mm').querySelectorAll('td').length, none: [...c.querySelectorAll('.inv-contents tr')].find(r => /^Webbing/.test(r.dataset.item || '')).querySelector('.inv-up').textContent }; }, bag.id);
  ok('its card says when it was last updated and by whom; a line with no date has none', /^Last updated \d{4}-\d\d-\d\d by Tester$/.test(drawn.upd) && drawn.line === 4 && drawn.none === '', drawn);

  // 3. A phone's entry, from the Inbox
  drop('gear', await phone([{ op: 'inv.set', inv: bag.id, target: 'station:c1:BW14', auto: true, gear: { id: gs.sheetId(pid, 'Sample Ridge - Overview.xlsx'), gid: bag.gid }, fields: { name: 'Climb bag' }, prev: null, source: 'export' }, { op: 'inv.log', inv: bag.id, log: 'ph1', date: '2026-12-01', by: 'Ana', action: 'left', items: [{ name: 'Pulley', qty: 3 }], photos: [], text: '', prev: null }]));
  ok('goes in by itself', await until(async () => (await now()).some(x => x[0] === 'Pulley' && x[1] === 3 && x[2] === 'Lantern Cave')), rows);
  await wait(2500); ok('once', rows.filter(x => x[0] === 'Pulley').length === 1 && rows[1][1] === 1);

  // 4. A new inventory at a station, or one of the spreadsheet's that has no place yet
  p.evaluate(() => window._inventory.addAtStation(window._caveImports[0], 'BW', 'BW2')); await p.waitForSelector('text=A new inventory…');
  ok('the one without a place is offered', /Field house/.test(await p.locator('.pj-modal-box').last().textContent()) && !/Climb bag/.test(await p.locator('.pj-modal-box').last().textContent()));
  await shot('.pj-modal-box', 'gear place.png'); await press('.pj-modal button', 'Field house');
  ok('put there by hand', await until(async () => (await one('Field house')).at === 'station:c1:BW2'));
  p.evaluate(() => window._inventory.addAtStation(window._caveImports[0], 'BW', 'BW1')); await p.waitForSelector('.inv-modal [data-f=name]');
  await p.fill('.inv-modal [data-f=name]', 'Dig kit'); await press('.inv-modal button', 'Save');
  ok('a new one gets a tab', await until(async () => !!(await all0())['Dig kit']));
  ok('and is that tab from then on, once', await until(async () => { const l = (await all()).filter(x => x.name === 'Dig kit'); return l.length === 1 && l[0].gear && l[0].at === 'station:c1:BW1'; }), await all());
  await entry((await one('Dig kit')).id, 'left', { Bucket: 6, Spade: 1 });
  ok('with its lines', await until(async () => { const k = (await all0())['Dig kit']; return k.length === 3 && k[1][1] === 6 && k[2][0] === 'Spade' && k[1][3] === 'BW1'; }), (await all0())['Dig kit']);

  // 5. An older one, when a person says so
  ok('FLEX\'s own from before is still its own', !(await one('Rope cache')).gear && !(await all0())['Rope cache']);
  await press('[data-f=gear] button', '⋯'); await p.waitForSelector('text=Put the inventory kept in FLEX into it'); await press('.pj-modal button', 'Put the inventory');
  ok('put in', await until(async () => { const k = (await all0())['Rope cache']; return k && k.length === 2 && k[1][0] === 'Tarp' && k[1][1] === 2; }));
  await until(async () => (await one('Rope cache')).gear); const rc = await one('Rope cache'); ok('counted once', rc.c.Tarp === 2 && rc.n === 1, rc);

  // 6. To a phone, and a map; taken away
  const [dl] = await Promise.all([p.waitForEvent('download'), press('button', 'Everything')]);
  const man = JSON.parse(await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('manifest.json').async('string')), g = man.sheet && man.sheet.gear;
  ok('a sync file takes the counts along', g && g.length === 4 && g.every(x => x.gear.at && x.contents && x.target), g);
  const ex = await p.evaluate(() => window._inventory.exportAt(window._caveImports[0], new Map(window._caveImports[0].parsed.stations.map(s => [s.name, s]))).map(x => [x.station, x.data.name, !!x.data.gear, x.data.contents.length]));
  ok('and so does a map', ex.length === 4 && ex.every(x => x[2]), ex);
  await p.evaluate(() => { window._pj.at = '2026-01-02'; }); ok('a past day: no counts claimed', (await all()).filter(x => x.gear).every(x => !Object.keys(x.c).length)); await p.evaluate(() => { window._pj.at = null; window._pjApi.render(); });
  await press('[data-f=gear] button', '⋯'); await p.waitForSelector('text=Take it away from the project'); await press('.pj-modal button', 'Take it away');
  ok('taken away: FLEX\'s own come back, the spreadsheet\'s go', await until(async () => (await all()).map(x => x.name).sort().join() === 'Dig kit,Rope cache') && !(await one('Dig kit')).gear && (await one('Dig kit')).c.Bucket === 6, await all());
  ok('no errors in the page', !errs.length, errs);

  await b.close(); srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
