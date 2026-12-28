// The phone viewer and the project's Inventory spreadsheet: a map's inventory with the spreadsheet's counts, an entry on the
// phone, what goes home in the sync file, and a sync file that brings a later reading. Made-up export
// (tools/make_synthetic_export.py: numpy, scipy, Pillow, pygltflib) in headless Chromium.
//
//   node tools/test_viewer_gear.js
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), JSZip = require(path.join(root, 'viewer_build/libs/jszip.min.js')), FL = require(path.join(root, 'viewer_build/libs/flexlib.js')), SB = require('./sample_book.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 600) : '')); } };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'flexvg-')), out = path.join(work, 'export');
const env = Object.assign({}, process.env), extra = path.join(os.homedir(), 'opt/pylibs');
if (fs.existsSync(extra)) env.PYTHONPATH = extra + (env.PYTHONPATH ? ':' + env.PYTHONPATH : '');
execFileSync('python3', [path.join(root, 'tools/make_synthetic_export.py'), out, '--extent-km', '2'], { env, stdio: 'pipe' });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream' };
const srv = http.createServer((q, r) => {
  const f = path.join(out, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(out) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  return r.end(fs.readFileSync(f));
});
const BOOK = 'madeUpSpreadsheet07', ID = FL.gearInvId(BOOK, 100), LINES = () => FL.readGearTab(SB.seen(SB.GEAR()[0].rows)).lines;
const reading = (lines, at, target, name = 'Climb bag', gid = 100) => Object.assign(FL.invPayload(FL.gearRecord(null, { gid, name, lines }, BOOK, new Set()), at), { target });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true, deviceScaleFactor: process.env.SHOT ? 2 : 1 }), errs = [];
  p.setDefaultTimeout(30000); p.on('pageerror', e => { errs.push(String(e.message)); if (process.env.DEBUG) console.log(e.stack); });
  await p.goto(`http://127.0.0.1:${srv.address().port}/viewer.html`);
  await p.waitForFunction(() => typeof stationMap !== 'undefined' && stationMap.size > 5 && document.querySelector('.ff-modal'), null, { timeout: 90000 });
  const modal = t => p.locator('.ff-modal button', { hasText: t }).last().click();
  await modal('New project'); await p.fill('.ff-modal input', 'Sample Ridge'); await modal('Create');
  await p.waitForFunction(() => ffReady && ffPid && ffLinks.byName['Cave Ridge']);
  // The map's inventory: one from the spreadsheet, at a station (as export_terrain.py passes it on)
  await p.evaluate(x => { ffSetAuthor('Ana'); const st = stationMap.get('Cave Ridge|A8'); Object.assign(x, { station: 'A8', cave: 'Cave Ridge', xyz: st.pos.toArray() }); CAVES_DATA.inventories = (CAVES_DATA.inventories || []).concat([x]); ViewerInv.redraw(); }, reading(LINES(), '2026-01-02T00:00:00.000Z', 'station:pc1:A8'));
  const card = async id => { await p.evaluate(i => ViewerInv.open(i), id); await p.waitForTimeout(200); return p.textContent('#inv-card'); };
  const have = id => p.evaluate(i => { const r = ViewerInv.get(i); return r && { t: r.rec.target, where: r.where, n: r.rec.log.length, c: Object.fromEntries(r.rec.contents.map(c => [c.name, c.qty])) }; }, id);
  let t = await card(ID);
  ok('its card: the counts, where each is, and whose copy it is', /Climb bag/.test(t) && /from the spreadsheet, read 2026-01-0[12]/.test(t) && /Front pocket/.test(t) && /Webbing \(200 ft\)/.test(t), t);
  const upd = () => p.textContent('.ic-upd'), line = n => p.evaluate(n => [...document.querySelectorAll('.inv-contents tr')].find(r => r.dataset.item === n).innerText.split('\t').map(s => s.trim()), n);
  ok('last updated, from its lines', await upd() === 'Last updated 2026-09-05 by Ana Example', await upd());
  ok('a line: how many, what, where, when; no date, none made up', (l => l[0] === '14' && /^Bolt hangers/.test(l[1]) && l[2] === 'Front pocket' && l[3] === '✓ 2026-09-05')(await line('Bolt hangers, 8 mm')) && (await line('Webbing (200 ft)'))[3] === '', await line('Webbing (200 ft)'));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone gear.png') });
  await p.click('.ic-edit'); t = await p.textContent('#inv-card');
  ok('Edit: nothing that is the spreadsheet’s', /changed in the spreadsheet/.test(t) && !/Rename|Remove inventory|simple list/.test(t), t);
  // Took two hangers
  await p.click('.ic-add'); await p.locator('.inv-act', { hasText: 'Took' }).click(); await p.fill('.inv-name', 'Bolt hangers, 8 mm'); await p.fill('.inv-qty', '2'); await p.fill('.inv-date', '2026-10-01'); await p.click('.inv-save'); await p.waitForTimeout(300);
  ok('last updated: the entry just made', await upd() === 'Last updated 2026-10-01 by Ana', await upd());
  let h = await have(ID);
  ok('taken off the counts on the phone', h.c['Bolt hangers, 8 mm'] === 12 && h.c['Rope, 9 mm, 30 m'] === 2 && h.n === 1, h);
  const es0 = await p.evaluate(() => ffEntries.proj.filter(e => /^inv\./.test(e.op)));
  ok('recorded: which tab, and the entry; no counts', es0.length === 2 && es0[0].gear.gid === 100 && es0[0].auto === true && es0[1].action === 'took' && es0[1].inv === ID, es0);
  // Home
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => { ffMakeSyncFile('all'); })]);
  const z = await JSZip.loadAsync(fs.readFileSync(await dl.path())), man = JSON.parse(await z.file('manifest.json').async('string')), es = [];
  for (const n of Object.keys(z.files)) if (/^logs\/p-.*jsonl$/.test(n)) es.push(...(await z.file(n).async('string')).split('\n').filter(Boolean).map(l => JSON.parse(l)));
  const S = FL.replayProject([{ id: 'pc.1', dev: 'pc', seq: 1, t: '2026-01-01T00:00:00Z', who: 'T', op: 'sheet.set', kind: 'gear', sheet: BOOK, name: 'x' }].concat(es), man.project.id), go = FL.gearTodos(S.inventories[ID], new Set()).filter(x => !x.none);
  ok('the computer finds the one entry to send', FL.inGear(S, S.inventories[ID]) && go.length === 1 && go[0].now.items[0].qty === 2 && go[0].now.by === 'Ana', go);
  // A later reading: the entry is in it, someone added rope, and there is one more inventory, off the map
  const L2 = LINES(); FL.gearStep(L2, go[0], {}); L2[0].q = 5;
  const cid = Object.keys(S.caves)[0], later = '2026-02-02T00:00:00.000Z', bag = reading(L2, later, FL.T.station(cid, 'A10')); bag.gear.sent = go[0].upto;
  const back = new JSZip(); back.file('manifest.json', JSON.stringify(Object.assign({}, man, { from: { dev: 'pc', who: 'Tester' }, sheet: { at: '', leads: [], gear: [bag, reading(FL.readGearTab(SB.seen(SB.GEAR()[1].rows)).lines, later, 'place:Field house', 'Field house', 101)] } })));
  const f = path.join(work, 'back.zip'); fs.writeFileSync(f, await back.generateAsync({ type: 'nodebuffer' }));
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => { ffHost.syncImport(); })]); await fc.setFiles(f); await p.waitForSelector('text=Sync file imported'); await modal('OK');
  await p.waitForFunction(() => ffSheet && ffSheet.gear); await p.waitForTimeout(300);
  h = await have(ID);
  ok('the later counts, the phone’s entry in them once, at its new place', h.c['Bolt hangers, 8 mm'] === 12 && h.c['Rope, 9 mm, 30 m'] === 5 && /^A10/.test(h.where), h);
  h = await have(FL.gearInvId(BOOK, 101)); ok('one off the map', h && /Field house/.test(h.where) && h.c['Rope (Shelf 2)'] === 3 && await p.evaluate(() => ViewerInv.offMap().length) === 1, h);
  await card(FL.gearInvId(BOOK, 101)); await p.click('.ic-add'); await p.locator('.inv-act', { hasText: 'Left' }).click(); await p.fill('.inv-name', 'Tarp'); await p.click('.inv-save'); await p.waitForTimeout(300);
  h = await have(FL.gearInvId(BOOK, 101)); ok('…and it takes entries too', h.c.Tarp === 1, h);
  ok('no errors in the page', !errs.length, errs);
  await b.close(); srv.close(); fs.rmSync(work, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
