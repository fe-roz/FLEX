// The phone viewer and the rigging notes: the spreadsheet's and the project's own in a map, on a station's card and in 🔍,
// changing them, a new one, the sync file that carries them home, and one that brings a later reading. Made-up export
// (tools/make_synthetic_export.py: numpy, scipy, Pillow, pygltflib) in headless Chromium.
//
//   node tools/test_viewer_rigging.js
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
const AT = '2026-01-02T00:00:00.000Z', LINE = { row: 3, cave: 'Cave Ridge', station: 'A10', at: AT };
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
  await p.evaluate(([l]) => {
    ffSetAuthor('Ana');
    const t = n => FL.T.station(ffLinks.byName['Cave Ridge'], n);
    CAVES_DATA.rigging = [{ id: 'sheet-habc', target: t('A10'), fields: { no: 2, where: 'Bell pitch', type: 'Pit', drop: 21.5, rope: 30, anchors: '2 bolts', rigged: '13 June' }, sheet: l },
      { id: 'own1', target: t('A8'), fields: { no: 1, where: 'First step', rope: 9 }, heads: ['pc.7'] }];
    ffRigGen++;
  }, [LINE]);
  const at = n => p.evaluate(x => ffRigsAt(stationMap.get('Cave Ridge|' + x)).map(i => ({ id: i.id, fields: i.fields, sheet: !!i.sheet, changed: !!i.changed })), n);
  const ops = () => p.evaluate(() => ffEntries.proj.filter(e => /^rig\./.test(e.op)));
  const openCard = async n => { await p.evaluate(x => { selectStation(stationMap.get('Cave Ridge|' + x)); }, n); await p.waitForTimeout(300); if (!(await p.evaluate(() => ffCardEdit))) await p.click('#ff-edit-btn'); await p.waitForTimeout(200); };
  const put = (k, v) => p.fill(`.ff-modal [data-k="${k}"]`, v);
  await openCard('A10');
  const card = await p.textContent('.ff-rig');
  ok('on the station\'s card, with what to bring', /Rigging: 2\. Bell pitch.*Pit · 71 ft · rope 98 ft.*Anchors: 2 bolts.*Last rigged: 13 June.*from the spreadsheet/.test(card), card);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone rigging card.png') });
  await p.click('.ff-rig');
  const w = await p.textContent('.ff-modal');
  ok('its window: from the spreadsheet, no Remove, no status', /Rigging at A10/.test(w) && /From the spreadsheet/.test(w) && !/Remove|Status/.test(w), w.slice(0, 300));
  ok('a day written another way stays as written', await p.inputValue('.ff-modal [data-k=rigged]') === '13 June');
  await modal('Save'); await p.waitForTimeout(200);
  ok('saved without a change: nothing is recorded', !(await ops()).length);
  await openCard('A10'); await p.click('.ff-rig'); await put('rope', '35'); await modal('Save'); await p.waitForTimeout(300);
  let a = await at('A10'), e = await ops();
  ok('only what changed, with what it was and which line', e.length === 1 && JSON.stringify([e[0].fields, e[0].prev]) === '[{"rope":35},{"rope":30}]' && e[0].sheet.row === 3 && e[0].sheet.fields.where === 'Bell pitch', e);
  ok('shown changed, the rest as it was', a.length === 1 && a[0].fields.rope === 35 && a[0].fields.anchors === '2 bolts' && a[0].changed, a);
  await openCard('A8'); await p.click('.ff-rig'); await put('anchors', 'Natural'); await modal('Save'); await p.waitForTimeout(300);
  a = await at('A8'); e = await ops();
  ok('one of the project\'s own: only the change, on top of what the map knew', a.length === 1 && a[0].fields.rope === 9 && a[0].fields.anchors === 'Natural' && JSON.stringify([e[1].rig, e[1].fields, e[1].base]) === '["own1",{"anchors":"Natural"},["pc.7"]]', [a, e[1]]);
  await openCard('A8'); await p.click('#ff-add-rig'); await modal('Save'); await p.waitForTimeout(200);
  ok('an empty new one is not saved', (await ops()).length === 2);
  await openCard('A8'); await p.click('#ff-add-rig'); await put('where', 'Second step'); await put('no', '3'); await put('rigged', '2026-12-20'); await modal('Save'); await p.waitForTimeout(300);
  ok('a new one, after the other', (await at('A8')).map(x => x.fields.where).join() === 'First step,Second step', await at('A8'));
  const find = q => p.evaluate(x => findSearch(x).filter(r => r.kind === 'rig').map(r => r.text), q);
  ok('found by name, and all of them by "rigging"', (await find('bell')).join() === '2. Bell pitch' && (await find('rigging')).length === 3, await find('rigging'));
  ok('the change log says it in words', await p.evaluate(() => ffEntries.proj.filter(x => x.op === 'rig.set').map(ffDescribe).join(' | ')).then(t => /^Rigging at A10 · .*: rope \| Rigging at A8 · .*: anchors \| New rigging note at A8/.test(t) || t).then(t => t === true || (console.log(t), false)));
  await p.evaluate(() => ffUndo(ffEntries.proj.filter(x => x.op === 'rig.set')[1])); await p.waitForTimeout(200);
  ok('undone', (await at('A8'))[0].fields.anchors === undefined, await at('A8'));
  const id = (await at('A8'))[1].id;
  await openCard('A8'); await p.locator('.ff-rig').first().click(); await modal('Remove'); await p.waitForTimeout(300);
  ok('one that came with the map can be removed', (await at('A8')).map(x => x.id).join() === id, await at('A8'));

  // Home, and back with a later reading
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => { ffMakeSyncFile('all'); })]);
  const z = await JSZip.loadAsync(fs.readFileSync(await dl.path())), man = JSON.parse(await z.file('manifest.json').async('string'));
  const es = []; for (const n of Object.keys(z.files)) if (/^logs\/p-.*jsonl$/.test(n)) es.push(...(await z.file(n).async('string')).split('\n').filter(Boolean).map(l => JSON.parse(l)));
  const cave = Object.keys(FL.replayProject(es, man.project.id).caves)[0], pc = (seq, o) => Object.assign({ id: 'pc.' + seq, dev: 'pc', seq, t: '2026-01-01T00:00:00Z', who: 'T' }, o);
  const S = FL.replayProject([pc(1, { op: 'sheet.set', kind: 'rigging', sheet: 'x', name: 'x' }), pc(7, { op: 'rig.set', rig: 'own1', target: FL.T.station(cave, 'A8'), fields: { no: 1, where: 'First step', rope: 9 }, base: [] })].concat(es), man.project.id), go = FL.sheetOutbox(S, FL.LISTS.rigging);
  ok('the computer finds both to send, and takes the removal without a clash', go.length === 2 && go.some(o => o.was && o.was.row === 3 && o.fields.rope === 35 && o.base.rope === 30) && go.some(o => o.lead === id && o.fields.where === 'Second step') && S.rigs.own1.deleted && !S.rigs.own1.conflicts, go);
  const later = '2026-02-02T00:00:00.000Z', back = new JSZip();
  back.file('manifest.json', JSON.stringify(Object.assign({}, man, { from: { dev: 'pc', who: 'Tester' }, sheet: { at: '', leads: [], rigging: { at: later, notes: [
    { id: 'sheet-' + id, target: FL.T.station(cave, 'A8'), fields: { no: 3, where: 'Second step', rope: 7 }, sheet: { id, row: 9, cave: 'Cave Ridge', station: 'A8', at: later } },
    { id: 'sheet-fnew', target: FL.T.station(cave, 'A10'), fields: { no: 2, where: 'Bell pitch', rope: 35 }, sheet: Object.assign({}, LINE, { id: 'fnew', at: later }) }] } } })));
  const f = path.join(work, 'back.zip'); fs.writeFileSync(f, await back.generateAsync({ type: 'nodebuffer' }));
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => { ffHost.syncImport(); })]); await fc.setFiles(f); await p.waitForSelector('text=Sync file imported');
  a = [await at('A10'), await at('A8')];
  ok('the later reading is shown, each once', a[0].length === 1 && a[0][0].id === 'sheet-fnew' && a[0][0].fields.rope === 35 && a[1].length === 1 && a[1][0].fields.rope === 7, a);
  ok('no errors on the page', !errs.length, errs);
  await b.close(); srv.close(); fs.rmSync(work, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
