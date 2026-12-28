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
  await openCard('A8'); await p.click('#ff-add-rig'); await p.click('#sp-back'); await modal('Save'); await p.waitForTimeout(200);
  ok('an empty new one is not saved', (await ops()).length === 2);
  await openCard('A8'); await p.click('#ff-add-rig'); await p.click('#sp-back'); await put('where', 'Second step'); await put('no', '3'); await put('rigged', '2026-12-20'); await modal('Save'); await p.waitForTimeout(300);
  ok('a new one, after the other', (await at('A8')).map(x => x.fields.where).join() === 'First step,Second step', await at('A8'));
  const find = q => p.evaluate(x => findSearch(x).filter(r => r.kind === 'rig').map(r => r.text), q);
  ok('found by name, and all of them by "rigging"', (await find('bell')).join() === '2. Bell pitch' && (await find('rigging')).length === 3, await find('rigging'));
  ok('the change log says it in words', await p.evaluate(() => ffEntries.proj.filter(x => x.op === 'rig.set').map(ffDescribe).join(' | ')).then(t => /^Rigging at A10 · .*: rope \| Rigging at A8 · .*: anchors \| New rigging note at A8/.test(t) || t).then(t => t === true || (console.log(t), false)));
  await p.evaluate(() => ffUndo(ffEntries.proj.filter(x => x.op === 'rig.set')[1])); await p.waitForTimeout(200);
  ok('undone', (await at('A8'))[0].fields.anchors === undefined, await at('A8'));
  const id = (await at('A8'))[1].id;
  await openCard('A8'); await p.locator('.ff-rig').first().click(); await modal('Remove'); await p.waitForTimeout(300);
  ok('one that came with the map can be removed', (await at('A8')).map(x => x.id).join() === id, await at('A8'));

  // The cave as a whole: no station yet
  const cave0 = await p.evaluate(() => { const t = FL.T.cave(ffLinks.byName['Cave Ridge']);
    CAVES_DATA.rigging.push({ id: 'own2', target: t, fields: { where: 'Deep pitch', rope: 40 }, heads: ['pc.8'] });
    CAVES_DATA.inventories = (CAVES_DATA.inventories || []).concat({ id: 'chest9', target: t, name: 'Dig kit', mode: 'log', contents: [{ name: 'Hammer', qty: 1 }], log: [{ id: 'l1', date: '2026-01-01', by: 'Bo', action: 'left', items: [{ name: 'Hammer', qty: 1 }], text: '' }] }); ffRigGen++; ViewerInv.redraw(); return t; });
  const caveCard = async edit => { await p.evaluate(() => { closeFind(); FlexDocs.openCave('Cave Ridge'); }); if (edit && !(await p.locator('.ff-edit-actions').count())) await p.click('#ff-edit-btn'); await p.waitForTimeout(150); return p.textContent('#ffd-card'); };
  const whole = () => p.evaluate(() => ffRigsAt(ffWholeCave('Cave Ridge')).map(i => ({ id: i.id, where: i.fields.where, rope: i.fields.rope })));
  await p.evaluate(() => findSearch('cave ridge').filter(r => r.kind === 'cave').slice(0, 1).forEach(findGo)); await p.waitForTimeout(200);
  ok('🔍 a cave opens its card, with what the map brought for the cave', /Rigging: Deep pitch/.test(await p.textContent('#ffd-card')) && /Dig kit.*Hammer/.test(await p.textContent('#ffd-card')), await p.textContent('#info-panel'));
  ok('its buttons wait behind Edit', !(await p.locator('#ff-add-rig').count()));
  await caveCard(true); if (process.env.SHOT) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(process.env.SHOT, 'phone cave card.png') }); }
  await p.click('#ff-add-rig');
  ok('a new one is for the cave', /New rigging note at Cave Ridge/.test(await p.textContent('.ff-modal')), await p.textContent('.ff-modal'));
  await put('where', 'Big drop'); await put('rope', '25'); await modal('Save'); await p.waitForTimeout(300);
  let e2 = (await ops()).pop();
  ok('kept with the cave only, and on the card at once', e2.target === cave0 && !e2.prevTarget && (await whole()).length === 2 && /Big drop/.test(await p.textContent('#ffd-card')), [e2, await whole()]);
  await caveCard(true); await p.locator('.ff-rig', { hasText: 'Big drop' }).click(); await put('station', 'nowhere9'); await modal('Save'); await p.waitForTimeout(200);
  ok('a station that is not there: it stays', (await whole()).length === 2 && (await ops()).pop().id === e2.id);
  const s8 = await p.evaluate(() => ffRigsAt(stationMap.get('Cave Ridge|A8')).length);
  for (const n of ['Big drop', 'Deep pitch']) { await caveCard(true); await p.locator('.ff-rig', { hasText: n }).click(); await put('station', 'a8'); await modal('Save'); await p.waitForTimeout(300); }
  e2 = (await ops()).pop();
  ok('moved onto a station, its own and the map\'s', !(await whole()).length && (await at('A8')).length === s8 + 2 && e2.prevTarget === cave0 && /:A8$/.test(e2.target) && !Object.keys(e2.fields).length, [await whole(), await at('A8'), e2]);
  ok('the log says so', /^Moved rigging from Cave Ridge to A8/.test(await p.evaluate(x => ffDescribe(x), e2)), await p.evaluate(x => ffDescribe(x), e2));
  await p.evaluate(x => ffUndo(x), e2); await p.waitForTimeout(200);
  ok('undone: with the cave again', (await whole()).map(x => x.id).join() === 'own2', await whole());
  await caveCard(true); await p.click('#ff-inv-add'); await p.locator('.inv-modal input').first().fill('Rope cache'); if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone cave inventory.png') });
  await p.click('.inv-save'); await p.waitForTimeout(300);
  let iv = await p.evaluate(() => ViewerInv.list().filter(i => i.kind === 'cave').map(i => [i.rec.name, i.rec.target, i.where, !!ViewerInv.sprites().find(s => s.id === i.id)]));
  ok('inventories of the cave: no chest', iv.length === 2 && iv.every(x => x[1] === cave0 && x[2] === 'Cave Ridge' && !x[3]) && await p.evaluate(() => ViewerInv.isOpen()), iv);
  ok('found by name and by what is in them', (await p.evaluate(() => [findSearch('rope cache').length, findSearch('hammer').length])).every(n => n >= 1));
  for (const n of ['Rope cache', 'Dig kit']) {
    await p.evaluate(x => { ViewerInv.closeCard(); ViewerInv.open(ViewerInv.list().find(i => i.rec.name === x).id); }, n);
    await p.click('.ic-edit'); await p.click('.ic-rename'); await p.fill('.inv-modal [data-k=station]', 'A10'); await p.click('.inv-save'); await p.waitForTimeout(400);
  }
  iv = await p.evaluate(() => ViewerInv.list().filter(i => /Rope cache|Dig kit/.test(i.rec.name)).map(i => [i.kind, i.station, i.rec.contents.length, !!ViewerInv.sprites().find(s => s.id === i.id)]));
  ok('given a station: a chest there, with what was in it', iv.length === 2 && iv.every(x => x[0] === 'station' && x[1] === 'A10' && x[3]) && iv.some(x => x[2] === 1), iv);
  await p.evaluate(() => { ViewerInv.closeCard(); });
  // (the rest looks at the two from before)
  await p.evaluate(() => { CAVES_DATA.rigging = CAVES_DATA.rigging.filter(r => r.id !== 'own2'); ffRigGen++; });
  for (const r of await p.evaluate(() => ffRigsAt(stationMap.get('Cave Ridge|A8')).filter(x => x.fields.where === 'Big drop').map(x => x.id).concat('own2'))) await p.evaluate(x => { ffRecord('rig.del', { rig: x, base: [] }); }, r);

  // The ropes: a mark at each start, a rope to the end along the survey, one mesh for all
  const rr = () => p.evaluate(() => ({ marks: [...stationMap.values()].filter(q => q._rigSprite).map(q => q.name), ropes: RigRopes.ropes().map(r => ({ id: r.x.id, way: r.way.map(q => q.name), n: r.pts && r.pts.length, state: FL.rigState(r.x.fields) })), meshes: RigRopes.group.children.filter(q => q.isMesh).length }));
  let R0 = await rr();
  ok('a mark at each station with a note, no rope without an end', R0.marks.sort().join() === 'A10,A8' && !R0.ropes.length && !R0.meshes, R0);
  await openCard('A10'); await p.click('.ff-rig');
  ok('the window has the start and the end', await p.inputValue('.ff-modal [data-k=station]') === 'A10' && await p.inputValue('.ff-modal [data-k=end]') === '');
  const nOps = (await ops()).length; await put('end', 'a7'); await p.locator('.ff-modal .ff-chip', { hasText: 'No' }).first().click();
  if (process.env.SHOT) { await p.evaluate(() => { document.querySelector('.ff-ends').scrollIntoView({ block: 'end' }); }); await p.screenshot({ path: path.join(process.env.SHOT, 'phone start and end.png') }); }
  await modal('Save'); await p.waitForTimeout(300);
  const eo = (await ops()).pop(); R0 = await rr();
  ok('the end is kept, spelled as the cave has it, with the line it is of', (await ops()).length === nOps + 1 && eo.fields.end === 'A7' && eo.prev.end === null && eo.sheet.row === 3 && !eo.prevTarget, eo);
  ok('and a rope runs along the survey to it', R0.ropes.length === 1 && R0.ropes[0].way.join() === 'A10,A9,A8,A7' && R0.ropes[0].n > 10 && R0.meshes === 1 && R0.ropes[0].state === 'no', R0);
  await openCard('A10'); ok('the card says from where to where', /From A10 to A7/.test(await p.textContent('.ff-rig')), await p.textContent('.ff-rig'));
  // A tap on it, between two stations
  await p.evaluate(() => { infoPanel.classList.remove('open'); clearStationHighlight(); const q = RigRopes.ropes()[0].pts, m = q[Math.round(q.length / 2)]; controls.target.set(m[0], m[1], m[2]); camera.position.set(m[0] + 14, m[1] - 16, m[2] + 12); controls.update(); camera.updateMatrixWorld(); requestRender(); wakeRender(); });
  await p.waitForTimeout(1500);
  const tap = async t => { const [x, y] = await p.evaluate(u => { const r = RigRopes.ropes()[0], q = u == null ? r.way[1].pos : (a => ({ x: a[0], y: a[1], z: a[2] }))(r.pts[Math.round((r.pts.length - 1) * u)]), v = new THREE.Vector3(q.x, q.y, q.z).project(camera), k = renderer.domElement.getBoundingClientRect(); return [k.left + (v.x + 1) / 2 * k.width, k.top + (1 - v.y) / 2 * k.height]; }, t); await p.mouse.click(x, y); await p.waitForTimeout(400); return p.textContent('#info-panel'); };
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone rope.png') });
  let tx = await tap(0.5);
  ok('a tap on the rope opens its note, not a station', await p.locator('#rig-card').count() === 1 && /Bell pitch.*From A10 to A7.*no rope in place.*Start: A10.*End: A7/.test(tx), tx);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone rope card.png') });
  await p.click('#rig-edit'); await p.locator('.ff-modal .ff-chip', { hasText: 'Yes' }).first().click(); await modal('Save'); await p.waitForTimeout(400);
  ok('changed from there: rigged, the card stays', (await rr()).ropes[0].state === 'yes' && await p.locator('#rig-card').count() === 1 && !/no rope in place/.test(await p.textContent('#rig-card')), await p.textContent('#info-panel'));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone rope rigged.png') });
  tx = await tap(null);
  ok('a tap at a station it passes is the station\'s', !(await p.locator('#rig-card').count()) && await p.evaluate(() => _selMesh && _selMesh._station.name) === 'A9', tx);
  await p.waitForTimeout(1500);
  ok('a still map draws nothing', await p.evaluate(async () => { const n = renderer.info.render.frame; await new Promise(r => setTimeout(r, 1200)); return renderer.info.render.frame - n; }) === 0);
  ok('can be switched off', await p.evaluate(() => { RigRopes.setVisible(false); const off = !RigRopes.group.visible; RigRopes.setVisible(true); return off; }));
  await openCard('A10'); await p.click('.ff-rig'); await put('end', 'zz9'); await modal('Save'); await p.waitForTimeout(300);
  ok('an end that is not on this map: kept as typed, no rope', (await at('A10'))[0].fields.end === 'zz9' && !(await rr()).ropes.length, await rr());
  await openCard('A10'); await p.click('.ff-rig'); await put('end', ''); await modal('Save'); await p.waitForTimeout(300);
  await openCard('A8'); await p.locator('.ff-rig').first().click(); await put('station', 'a7'); await modal('Save'); await p.waitForTimeout(300);
  ok('the start can move too', (await at('A7')).length === 1 && !(await at('A8')).length && (await rr()).marks.sort().join() === 'A10,A7', await rr());
  await p.evaluate(() => ffUndo(ffEntries.proj.filter(q => q.op === 'rig.set').pop())); await p.waitForTimeout(200);
  ok('and back', (await at('A8')).length === 1 && !(await at('A7')).length);

  // Picked on the map, by tapping
  await p.evaluate(() => { infoPanel.classList.remove('open'); const a = stationMap.get('Cave Ridge|A8').pos; controls.target.copy(a); camera.position.set(a.x + 30, a.y - 45, a.z + 25); controls.update(); camera.updateMatrixWorld(); requestRender(); wakeRender(); });
  await p.waitForTimeout(1200);
  const tapSt = async (n, dx = 0, dy = 0) => { const [x, y] = await p.evaluate(m => { const v = stationMap.get('Cave Ridge|' + m).pos.clone().project(camera), k = renderer.domElement.getBoundingClientRect(); return [k.left + (v.x + 1) / 2 * k.width, k.top + (1 - v.y) / 2 * k.height]; }, n); await p.mouse.click(x + dx, y + dy); await p.waitForTimeout(400); };
  const bar = () => p.evaluate(() => { const b = document.querySelector('.sp-bar'), u = document.getElementById('sp-use'); return { on: StationPick.on(), text: b ? b.textContent : '', use: u && !u.hidden ? u.textContent : '', win: [...document.querySelectorAll('.ff-modal')].filter(m => m.style.display !== 'none').length, rope: RigRopes.wanted() ? RigRopes.wanted().way.map(q => q.name).join() : '' }; });
  const nP = (await ops()).length;
  await p.evaluate(() => { ffEditRig(stationMap.get('Cave Ridge|A7'), null); }); await p.waitForSelector('.sp-bar');
  let bp = await bar(); ok('a new note at a station: straight to its end, the window out of the way', bp.on && /end station, from A7/.test(bp.text) && !bp.win && !bp.use, bp);
  await tapSt('A8', 6, 5); bp = await bar(); ok('a tap marks the nearest station, the rope is drawn to it', bp.use === 'Use A8' && bp.rope === 'A7,A8' && bp.on, bp);
  await tapSt('A9'); bp = await bar(); ok('another tap, another station', bp.use === 'Use A9' && bp.rope === 'A7,A8,A9', bp);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone pick.png') });
  await p.click('#sp-use'); await p.waitForTimeout(200); bp = await bar();
  ok('taken: in the window, the preview gone', !bp.on && bp.win === 1 && !bp.rope && await p.inputValue('.ff-modal [data-k=end]') === 'A9', bp);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone pick window.png') });
  await p.locator('.ff-modal [data-act=pick-station]').first().click(); await tapSt('A8'); await tapSt('A8');
  ok('the start too, a second tap on it takes it', await p.inputValue('.ff-modal [data-k=station]') === 'A8' && !(await bar()).on, await bar());
  await p.locator('.ff-modal [data-act=pick-station]').last().click(); await p.click('#sp-back');
  ok('Back: nothing changed', await p.inputValue('.ff-modal [data-k=end]') === 'A9' && (await bar()).win === 1);
  await modal('Cancel'); ok('cancelled: nothing kept', (await ops()).length === nP && !(await bar()).win);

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
