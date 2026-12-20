// Browser check of the "On screen: N" pill (on-screen.js) with stand-ins for the Layers list, the point clouds,
// their class switches and the caves (made-up names). Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_on_screen.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8735;
const PAGE = `<!doctype html><html data-look="instrument"><head><meta charset="utf-8"><link rel="stylesheet" href="/flex_look.css"></head>
<body style="margin:0;height:100vh;background:#223">
<div id="flex-rail" style="position:fixed;left:0;top:0;bottom:0;width:64px"></div><div id="toolbar"><div id="flex-topbar" style="position:fixed;left:64px;top:0;width:180px;height:30px"></div><div id="coord_container" style="position:fixed;left:64px;top:34px;width:260px;height:20px"></div><div id="paneA" class="collapse" style="position:fixed;left:64px;top:0;width:320px;height:400px"></div></div>
<style>#toolbar .collapse:not(.show){display:none}</style>
<div id="north_compass_overlay" style="position:fixed;left:50%;margin-left:-75px;top:12px;width:150px;height:150px"></div>
<script>
window._renders = [];
const base = { name: 'Topo base', show: true, alpha: 1, isBaseLayer: () => true };
window._layerVm = { layers: [{ name: 'Aerial', show: true, alpha: 0.6, isBaseLayer: () => false }, { name: 'Slope', show: false, alpha: 1 }, base] };
window._renderLayerList = () => _renders.push('layers');
window._layerCatalog = [{ name: 'Topo base', base: true }, { name: 'OpenStreetMaps', base: true }, { name: 'Bing Maps Aerial', base: true }, { name: 'Aerial' }, { name: 'Slope Angle' }, { name: 'NGMDB Mosaic' }];
window.potreeViewer = { scene: { pointclouds: [{ name: 'Juniper Ridge tile 1', visible: true }, { name: 'Tile 2', visible: false }] } };
window._renderPcList = () => _renders.push('pc');
let hidden = [7, 18]; window._pcOptions = { get: () => ({ hidden }), set: p => { hidden = p.hidden; } };
window._caveImports = [{ name: 'Owl Hollow Cave', visible: true }, { name: 'Lantern Sink', visible: true }];
const views = { t1: { show: true }, t2: { show: false } };
window._customLayers = { api: { viewOf: id => views[id], setView: (id, v) => Object.assign(views[id], v) }, sync: () => Promise.resolve() };
window._terrainPanel = { items: async () => [{ key: 'k1', name: 'Ridge DEM', terrains: [{ id: 't1' }] }, { key: 'k2', name: 'Old DEM', terrains: [{ id: 't2' }] }], render: () => _renders.push('terrain') };
window._setCaveSurveyVisible = v => window._caveImports.forEach(c => { c.visible = v; });
</script>
<script src="/client/src/modules/on-screen.js"></script></body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForSelector('#on-screen .os-pill'); await pg.waitForTimeout(1700);
  const chips = () => pg.$$eval('#on-screen .os-chip', a => a.map(c => c.querySelector('.os-g').textContent + ':' + c.querySelector('.os-n').textContent + (c.querySelector('.os-x') ? ' ×' : '')));
  ok('folded: one pill with the count', (await pg.textContent('#on-screen .os-pill')).replace(/\s+/g, ' ').trim() === 'On screen: 6 ›' && (await chips()).length === 0, await pg.textContent('#on-screen'));
  await pg.click('#on-screen .os-pill');
  let c = await chips();
  ok('unfolded: every thing on screen, by group', c.join('|') === 'Map:Aerial 60% ×|Base map:Topo base|LiDAR:Juniper Ridge tile 1 ×|LiDAR:2 classes hidden ×|Terrain:Ridge DEM ×|Caves:2 caves ×', c);
  await pg.click('#on-screen .os-chip[data-id="map:Aerial"] .os-x'); await pg.waitForTimeout(50);
  ok('× on a map layer turns it off and redraws the Layers list', await pg.evaluate(() => !window._layerVm.layers[0].show && _renders.includes('layers')));
  await pg.click('#on-screen .os-chip[data-id="pc:classes"] .os-x'); await pg.waitForTimeout(50);
  ok('× on hidden classes shows them all', await pg.evaluate(() => window._pcOptions.get().hidden.length === 0));
  await pg.click('#on-screen .os-chip[data-id="terrain:k1"] .os-x'); await pg.waitForTimeout(50);
  ok('× on terrain hides that patch and redraws Terrain', await pg.evaluate(() => _customLayers.api.viewOf('t1').show === false && _renders.includes('terrain')));
  await pg.click('#on-screen .os-chip[data-id="caves"] .os-x'); await pg.waitForTimeout(50);
  ok('× on caves hides them', await pg.evaluate(() => window._caveImports.every(x => !x.visible)));
  await pg.click('#on-screen .os-chip[data-id^="pc:Juniper"] .os-x'); await pg.waitForTimeout(50);
  c = await chips();
  ok('× on a cloud hides it; only the base map is left', c.join('|') === 'Base map:Topo base' && await pg.evaluate(() => !potreeViewer.scene.pointclouds[0].visible && _renders.includes('pc')), c);
  await pg.evaluate(() => { _layerVm.layers[1].show = true; }); await pg.waitForTimeout(1700);
  ok('picks up a layer switched on in its panel', (await chips()).includes('Map:Slope ×'), await chips());
  await pg.click('#on-screen .os-pill'); 
  ok('the pill folds again', (await chips()).length === 0);
  await pg.evaluate(() => _onScreen.setMode('open'));
  ok('"always open": chips, no pill', (await chips()).length === 2 && !(await pg.$('#on-screen .os-pill')));
  await pg.evaluate(() => _onScreen.setMode('hidden'));
  ok('"hidden": nothing', await pg.evaluate(() => document.getElementById('on-screen').hidden));
  await pg.evaluate(() => _onScreen.setMode('folded'));
  ok('Instrument look: square corners', await pg.$eval('#on-screen .os-pill', e => getComputedStyle(e).borderTopLeftRadius) === '2px');
  // the north compass at the top centre stays clear, at any window size
  const clear = () => pg.evaluate(() => { const a = document.getElementById('on-screen').getBoundingClientRect(), c = document.getElementById('north_compass_overlay').getBoundingClientRect();
    return !(a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top) && a.right <= innerWidth && a.left >= 0; });
  await pg.click('#on-screen .os-pill');
  ok('clear of the compass (wide window)', await clear());
  // top left, just right of the strip and the Save / Coordinates boxes; with a pane open, just right of the pane (Felipe 2026-12-20)
  const leftOf = () => pg.evaluate(() => Math.round(document.getElementById('on-screen').getBoundingClientRect().left));
  ok('no pane: right of the Save / Coordinates boxes, not over them', Math.abs((await leftOf()) - 337) <= 3, await leftOf());
  await pg.evaluate(() => document.getElementById('paneA').classList.add('show')); await pg.waitForTimeout(80);
  ok('pane open: right of the pane', (await leftOf()) === 396, await leftOf());
  ok('pane open: still clear of the compass', await clear());
  await pg.evaluate(() => document.getElementById('paneA').classList.remove('show')); await pg.waitForTimeout(80);
  ok('pane closed: back beside the Save / Coordinates boxes', Math.abs((await leftOf()) - 337) <= 3, await leftOf());
  // a narrower window: chips wrapping down never cover the Coordinates box
  await pg.setViewportSize({ width: 900, height: 800 }); await pg.waitForTimeout(80);
  const wasOpen = await pg.evaluate(() => { const b = document.querySelector('#on-screen .os-pill'); const o = !!b && b.getAttribute('aria-expanded') === 'true'; if (b && !o) b.click(); return o; }); await pg.waitForTimeout(80);
  ok('900 px, chips open: clear of the Coordinates box', await pg.evaluate(() => { const a = document.getElementById('on-screen').getBoundingClientRect(), c = document.getElementById('coord_container').getBoundingClientRect(), t = document.getElementById('flex-topbar').getBoundingClientRect();
    const hit = r => !(a.right <= r.left || a.left >= r.right || a.bottom <= r.top || a.top >= r.bottom); return !hit(c) && !hit(t); }));
  if (!wasOpen) await pg.evaluate(() => { const b = document.querySelector('#on-screen .os-pill'); if (b && b.getAttribute('aria-expanded') === 'true') b.click(); });
  await pg.setViewportSize({ width: 1440, height: 900 }); await pg.waitForTimeout(80);
  for (const w of [1024, 700, 480]) { await pg.setViewportSize({ width: w, height: 800 }); await pg.waitForTimeout(80); ok('clear of the compass at ' + w + ' px', await clear()); }
  await pg.setViewportSize({ width: 1440, height: 900 });
  // the base map by its kind, not its place: FLEX lists OpenStreetMaps on top of the overlays (it is drawn last)
  const set = ls => pg.evaluate(ls => { _layerVm.layers = ls.map(([name, alpha]) => ({ name, show: true, alpha })); _onScreen.refresh(); }, ls);
  await set([['OpenStreetMaps', 1], ['Slope Angle', 0.5]]);
  let c2 = await chips();
  ok('one overlay: the overlay removable, the base not', c2.join('|') === 'Base map:OpenStreetMaps|Map:Slope Angle 50% ×', c2);
  await set([['OpenStreetMaps', 1], ['NGMDB Mosaic', 1], ['Slope Angle', 0.5]]);
  c2 = await chips();
  ok('two overlays: both removable, the base not', c2.join('|') === 'Base map:OpenStreetMaps|Map:NGMDB Mosaic ×|Map:Slope Angle 50% ×', c2);
  await set([['Slope Angle', 0.5], ['Bing Maps Aerial', 1]]);
  c2 = await chips();
  ok('a changed base (Bing, below the overlay)', c2.join('|') === 'Map:Slope Angle 50% ×|Base map:Bing Maps Aerial', c2);
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close(); console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
