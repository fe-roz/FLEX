// The phone viewer and the project's Leads spreadsheet: its leads in a map (all their fields), changing one, a new one, the
// sync file that carries both home, and a sync file that brings a later reading of the spreadsheet. Made-up export
// (tools/make_synthetic_export.py: numpy, scipy, Pillow, pygltflib) in headless Chromium.
//
//   node tools/test_viewer_sheet_leads.js
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), JSZip = require(path.join(root, 'viewer_build/libs/jszip.min.js')), FL = require(path.join(root, 'viewer_build/libs/flexlib.js'));
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 600) : '')); } };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'flexvs-')), out = path.join(work, 'export');
const env = Object.assign({}, process.env), extra = path.join(os.homedir(), 'opt/pylibs');
if (fs.existsSync(extra)) env.PYTHONPATH = extra + (env.PYTHONPATH ? ':' + env.PYTHONPATH : '');
execFileSync('python3', [path.join(root, 'tools/make_synthetic_export.py'), out, '--extent-km', '2', '--flex-leads'], { env, stdio: 'pipe' });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream' };
// The map's lead becomes one of the spreadsheet's, as export_terrain.py passes it on.
const FIELDS = { status: 'confirmed', desc: 'Draughting squeeze', types: ['Sediment dig'], air: 'Strong out', w: 0.4, h: 0.3 };
const LINE = { row: 7, cave: 'Cave Ridge', station: 'A10', at: '2026-01-02T00:00:00.000Z' };
const srv = http.createServer((q, r) => {
  const f = path.join(out, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(out) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  return r.end(fs.readFileSync(f));
});
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 412, height: 860 }, acceptDownloads: true, deviceScaleFactor: process.env.SHOT ? 2 : 1 }), errs = [];
  p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(String(e.message)));
  await p.goto(`http://127.0.0.1:${srv.address().port}/viewer.html`);
  await p.waitForFunction(() => typeof stationMap !== 'undefined' && stationMap.size > 5 && document.querySelector('.ff-modal'), null, { timeout: 90000 });
  const modal = t => p.locator('.ff-modal button', { hasText: t }).last().click();
  await modal('New project'); await p.fill('.ff-modal input', 'Sample Ridge'); await modal('Create');
  await p.waitForFunction(() => ffReady && ffPid && ffLinks.byName['Cave Ridge']);
  await p.evaluate(([f, l]) => { ffSetAuthor('Ana'); const ld = [...stationMap.values()].find(s => s.leads && s.leads.length).leads[0]; Object.assign(ld, { id: 'sheet-habc', fields: f, sheet: l }); _ffMapSheetAt = null; }, [FIELDS, LINE]);
  const at = n => p.evaluate(x => ffLeadsAt(stationMap.get('Cave Ridge|' + x)).map(i => ({ id: i.id, fields: i.fields, active: i.active, sheet: !!i.sheet, changed: i.changed })), n);
  let a = await at('A10');
  ok('the spreadsheet\'s lead, every field, once', a.length === 1 && a[0].id === 'sheet-habc' && a[0].fields.air === 'Strong out' && a[0].sheet && !a[0].changed, a);
  const openCard = async n => { await p.evaluate(x => { selectStation(stationMap.get('Cave Ridge|' + x)); }, n); await p.waitForTimeout(300); if (!(await p.evaluate(() => ffCardEdit))) await p.click('#ff-edit-btn'); await p.waitForTimeout(200); };
  await openCard('A10');
  await p.locator('.ff-lead').last().click();
  const w = await p.textContent('.ff-modal');
  ok('its window: from the spreadsheet, no Remove', /From the spreadsheet/.test(w) && !/Remove/.test(w), w.slice(0, 300));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone lead.png') });
  await modal('Save'); await p.waitForTimeout(300);
  ok('saved without a change: nothing is recorded', await p.evaluate(() => ffEntries.proj.filter(e => e.op === 'lead.set').length) === 0);
  const change = async pick => { await openCard('A10'); await p.locator('.ff-lead').last().click(); await p.locator('.ff-modal .ff-lf', { hasText: 'Status' }).locator('button', { hasText: pick }).click(); await modal('Save'); await p.waitForTimeout(300); };
  await change('Dead end');
  a = await at('A10');
  const e1 = await p.evaluate(() => ffEntries.proj.filter(e => e.op === 'lead.set'));
  ok('only what changed is recorded, with what it was and which line', e1.length === 1 && JSON.stringify([e1[0].fields, e1[0].prev]) === '[{"status":"deadend"},{"status":"confirmed"}]' && e1[0].sheet.row === 7 && e1[0].sheet.fields.air === 'Strong out' && !e1[0].source, e1);
  ok('shown changed and closed, the rest as it was', a.length === 1 && a[0].fields.status === 'deadend' && a[0].fields.air === 'Strong out' && !a[0].active && a[0].changed, a);
  await p.evaluate(() => { ffEditLead(stationMap.get('Cave Ridge|A8'), null); });
  await p.locator('.ff-modal textarea').first().fill('New hole'); await modal('Save'); await p.waitForTimeout(300);
  ok('a new one is found here', (await at('A8')).length === 1);
  // Home with both
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => { ffMakeSyncFile('all'); })]);
  const z = await JSZip.loadAsync(fs.readFileSync(await dl.path())), man = JSON.parse(await z.file('manifest.json').async('string'));
  const es = []; for (const n of Object.keys(z.files)) if (/^logs\/p-.*jsonl$/.test(n)) es.push(...(await z.file(n).async('string')).split('\n').filter(Boolean).map(l => JSON.parse(l)));
  const S = FL.replayProject([{ id: 'pc.1', dev: 'pc', seq: 1, t: '2026-01-01T00:00:00Z', who: 'T', op: 'sheet.set', kind: 'leads', sheet: 'x', name: 'x' }].concat(es), man.project.id), go = FL.sheetOutbox(S);
  ok('the computer finds both to send', go.length === 2 && go.some(o => o.was && o.was.row === 7 && o.fields.status === 'deadend' && o.base.status === 'confirmed') && go.some(o => !o.was && o.fields.desc === 'New hole' && o.who === 'Ana'), go);
  // A later reading comes with a sync file: the new lead has its line, the other was reopened by someone
  const own = go.find(o => !o.was), tgt = a => FL.T.station(Object.keys(S.caves)[0], a), later = '2026-02-02T00:00:00.000Z';
  const back = new JSZip(); back.file('manifest.json', JSON.stringify(Object.assign({}, man, { from: { dev: 'pc', who: 'Tester' }, sheet: { at: later, leads: [
    { id: 'sheet-' + own.lead, target: tgt('A8'), fields: { status: 'open', desc: 'New hole, dug out' }, sheet: { id: own.lead, row: 12, cave: 'Cave Ridge', station: 'A8', at: later } },
    { id: 'sheet-fnew', target: tgt('A10'), fields: Object.assign({}, FIELDS, { status: 'partial' }), sheet: Object.assign({}, LINE, { id: 'fnew', at: later }) }] } })));
  const f = path.join(work, 'back.zip'); fs.writeFileSync(f, await back.generateAsync({ type: 'nodebuffer' }));
  const bring = async () => { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => { ffHost.syncImport(); })]); await fc.setFiles(f); await p.waitForSelector('text=Sync file imported'); await modal('OK').catch(() => p.evaluate(() => document.querySelectorAll('.ff-modal').forEach(m => m.remove()))); };
  await bring();
  a = [await at('A10'), await at('A8')];
  ok('the later reading is shown, each lead once', a[0].length === 1 && a[0][0].fields.status === 'partial' && a[1].length === 1 && a[1][0].id === 'sheet-' + own.lead && a[1][0].fields.desc === 'New hole, dug out', a);
  await p.evaluate(() => { _ffMapSheetAt = '2026-03-03T00:00:00.000Z'; });
  ok('a map made after that wins', (await at('A10'))[0].id === 'sheet-habc');
  ok('no errors in the page', !errs.length, errs);
  await b.close(); srv.close(); fs.rmSync(work, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
