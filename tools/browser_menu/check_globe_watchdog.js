// Browser check of globe-watchdog.js on a real Cesium globe (no network): the world terrain for the
// root tiles fails at startup, and the watchdog must ask for it again until the globe shows.
// Needs Playwright, Chromium and Cesium (the test kit's node_modules, tools/ci/README.md).
//
//   node tools/browser_menu/check_globe_watchdog.js [--kit ~/flex-tests]
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8737;
const ai = process.argv.indexOf('--kit'), KIT = (ai > 0 ? process.argv[ai + 1] : path.join(os.homedir(), 'flex-tests')).replace(/^~/, os.homedir());
const CES = path.join(KIT, 'node_modules/cesium/Build/Cesium');
if (!fs.existsSync(CES)) { console.log('SKIPPED: no kit in ' + KIT + ' (tools/ci/README.md)'); process.exit(process.env.CI ? 1 : 0); }
const PAGE = fails => `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/cesium/Widgets/widgets.css"></head>
<body style="margin:0"><div id="c" style="width:800px;height:500px"></div>
<script>window.CESIUM_BASE_URL = '/cesium/';</script><script src="/cesium/Cesium.js"></script>
<script>
// Flat terrain whose level-0 tiles fail the first ${fails} times they are asked for (as with no network at startup).
const base = new Cesium.EllipsoidTerrainProvider();
const tp = Object.create(base);
window.fails = ${fails}; window.asked = 0;
tp.requestTileGeometry = (x, y, l, r) => { if (l === 0) { window.asked++; if (window.fails > 0) { window.fails--; return new Promise((_, no) => setTimeout(() => no(new Error('made-up network error')), 300)); } } return base.requestTileGeometry(x, y, l, r); };
window.cesiumViewer = new Cesium.Viewer('c', { terrainProvider: tp, baseLayer: false, animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false,
  sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false, selectionIndicator: false });
window.drawn = () => { const r = cesiumViewer.scene.globe._surface._levelZeroTiles; return !!(r && r.length && r.every(t => t.renderable)); };
window.logs = []; const w = console.warn; console.warn = (...a) => { logs.push(a.join(' ')); w(...a); };
</script>
<script src="/client/src/modules/globe-watchdog.js"></script></body></html>`;
// A globe as with the world terrain (its tiles know their heights before their mesh is built, so map pictures
// load meanwhile), a fast map layer, and a layer that never answers: shown, or hidden with its pictures still
// tied to the tiles. Without help this globe never shows.
const PAGE2 = kind => `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0"><div id="c" style="width:800px;height:500px"></div>
<script>window.CESIUM_BASE_URL = '/cesium/';</script><script src="/cesium/Cesium.js"></script>
<script>
const base = new Cesium.EllipsoidTerrainProvider();
const tp = Object.create(base);
tp.requestTileGeometry = (x, y, l, r) => Promise.resolve(base.requestTileGeometry(x, y, l, r)).then(d => { d._minimumHeight = -10; d._maximumHeight = 10; return d; });
const cv = document.createElement('canvas'); cv.width = cv.height = 16; cv.getContext('2d').fillRect(0, 0, 16, 16);
window.hungAsked = 0;
function prov(hung) { const p = new Cesium.UrlTemplateImageryProvider({ url: '/t/{z}/{x}/{y}.png', maximumLevel: 3 });
  p.requestImage = () => hung ? (window.hungAsked++, new Promise(() => {})) : Promise.resolve(cv); return p; }
window.cesiumViewer = new Cesium.Viewer('c', { terrainProvider: tp, baseLayer: false, animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false,
  sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false, selectionIndicator: false });
const L = cesiumViewer.imageryLayers;
if ('${kind}' !== 'only') { const fast = L.addImageryProvider(prov(false)); fast.name = 'Fast map'; }
const hung = L.addImageryProvider(prov(true)); hung.name = 'Silent map'; window.hung = hung;
if ('${kind}' === 'gone') setTimeout(() => { L._layers.splice(L._layers.indexOf(hung), 1); }, 150);   // out of the list with its pictures left on the tiles
if ('${kind}' === 'hidden') setTimeout(() => { hung._show = false; hung.show = false; }, 150);   // hidden without Cesium taking its pictures off the tiles
window.drawn = () => { const r = cesiumViewer.scene.globe._surface._levelZeroTiles; return !!(r && r.length && r.every(t => t.renderable)); };
window.logs = []; const w = console.warn; console.warn = (...a) => { logs.push(a.join(' ')); w(...a); };
</script>
${kind.endsWith('-nowd') ? '' : '<script src="/client/src/modules/globe-watchdog.js"></script>'}</body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  const m = p.match(/^\/page(\d+)\.html$/);
  if (m) { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE(+m[1])); }
  const m2 = p.match(/^\/layer-([a-z-]+)\.html$/);
  if (m2) { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE2(m2[1])); }
  const f = p.startsWith('/cesium/') ? path.join(CES, p.slice(8)) : path.join(ROOT, p);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.json') ? 'application/json' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 900, height: 600 } });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());

  // No failure: the globe shows, the watchdog stays quiet.
  await pg.goto('http://localhost:' + PORT + '/page0.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForFunction(() => drawn(), null, { timeout: 15000 }).catch(() => {});
  let s = await pg.evaluate(() => ({ drawn: drawn(), logs }));
  ok('healthy start: globe drawn, nothing said', s.drawn && !s.logs.some(l => /\[globe\]/.test(l)), s);

  // Without the watchdog's help a failed root tile stays failed: check that first (so the test proves something).
  await pg.goto('http://localhost:' + PORT + '/page1.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForTimeout(1500);
  s = await pg.evaluate(() => ({ drawn: drawn(), asked, states: cesiumViewer.scene.globe._surface._levelZeroTiles.map(t => t.state) }));
  ok('a root tile whose terrain failed is not drawn (state failed)', !s.drawn && s.states.includes(3), s);

  // The watchdog asks again (first after ~2 s): the globe shows.
  await pg.waitForFunction(() => drawn(), null, { timeout: 12000 }).catch(() => {});
  await pg.waitForTimeout(1200);                                  // the watchdog's next look
  s = await pg.evaluate(() => ({ drawn: drawn(), asked, logs }));
  ok('watchdog asks for the terrain again and the globe shows', s.drawn && s.asked > 2, s);
  ok('…and says so, with Cesium\'s error', s.logs.some(l => /\[globe\] the world terrain did not load \(.*made-up network error.*\) - asking for it again/.test(l)) &&
     s.logs.some(l => /\[globe\] the world terrain is back after 1 try/.test(l)), s.logs);

  // Several failures in a row (network down for a while): growing waits, still comes back.
  await pg.goto('http://localhost:' + PORT + '/page5.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForFunction(() => drawn(), null, { timeout: 30000 }).catch(() => {});
  s = await pg.evaluate(() => ({ drawn: drawn(), logs: logs.filter(l => /asking/.test(l)).length }));
  ok('a longer outage: comes back after a few tries', s.drawn && s.logs >= 2, s);

  // Back online: asked at once, without waiting for the next try.
  await pg.goto('http://localhost:' + PORT + '/page99.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForTimeout(3500);
  const before = await pg.evaluate(() => asked);
  await pg.evaluate(() => { fails = 0; window.dispatchEvent(new Event('online')); });
  await pg.waitForFunction(() => drawn(), null, { timeout: 3000 }).catch(() => {});
  s = await pg.evaluate(() => ({ drawn: drawn(), asked, logs: logs.filter(l => /back online/.test(l)) }));
  ok('online event: asked at once, globe shows', s.drawn && s.asked > before && s.logs.length === 1, { s, before });

  // The report on demand.
  const line = await pg.evaluate(() => flexGlobeReport());
  ok('flexGlobeReport(): one [globe] line with tiles, camera, layers', /^\[globe\] root tiles: drawn/.test(line) && /camera \d+ m/.test(line) && /layers: none/.test(line) && /online yes/.test(line), line);

  // The watchdog takes such a layer off for a quarter of a second: is it back?
  const shownAgain = async () => { await pg.waitForTimeout(400); return pg.waitForFunction(() => hung.show, null, { timeout: 10000 }).then(() => true, () => false); };
  // A map layer that never answers, with the fast layer's picture in before the terrain mesh.
  await pg.goto('http://localhost:' + PORT + '/layer-shown-nowd.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForTimeout(3000);
  ok('without the watchdog this globe never shows (the test proves something)', !(await pg.evaluate(() => drawn())));
  for (const kind of ['shown', 'hidden']) {
    await pg.goto('http://localhost:' + PORT + '/layer-' + kind + '.html'); await pg.waitForFunction(() => window.cesiumViewer);
    await pg.waitForFunction(() => drawn(), null, { timeout: 15000 }).catch(() => {});
    s = await pg.evaluate(() => ({ drawn: drawn(), logs, show: hung.show }));
    ok('a ' + kind + ' layer that never answers: the globe shows', s.drawn, s);
    if (kind === 'shown') ok('…it is said, and the layer stays shown', s.logs.some(l => /waiting on "Silent map" - showing the globe without it/.test(l)) && (await shownAgain()), s);
    else {
      ok('…it is said, and the layer stays hidden', s.logs.some(l => /the hidden layer "Silent map" never answered/.test(l)) && !s.show, s);
      const a0 = await pg.evaluate(() => hungAsked); await pg.evaluate(() => { hung.show = true; }); await pg.waitForTimeout(600);
      ok('…and shown later it asks its server again', (await pg.evaluate(() => hungAsked)) > a0 && (await pg.evaluate(() => drawn())));
    }
  }

  // The only shown layer never answers; and a layer out of the list whose pictures stayed on the tiles.
  await pg.goto('http://localhost:' + PORT + '/layer-only.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForFunction(() => drawn(), null, { timeout: 15000 }).catch(() => {});
  await shownAgain();
  s = await pg.evaluate(() => ({ drawn: drawn(), logs, show: hung.show }));
  ok('the only shown layer never answers: the globe shows (plain), the layer stays shown', s.drawn && s.show && s.logs.some(l => /waiting on "Silent map"/.test(l)), s);
  await pg.goto('http://localhost:' + PORT + '/layer-gone.html'); await pg.waitForFunction(() => window.cesiumViewer);
  await pg.waitForFunction(() => drawn(), null, { timeout: 15000 }).catch(() => {});
  s = await pg.evaluate(() => ({ drawn: drawn(), logs, n: cesiumViewer.imageryLayers.length }));
  ok('a layer no longer in the list held the tiles: cleared, the globe shows', s.drawn && s.n === 1 && s.logs.some(l => /1 layer no longer in the list still held it back - cleared/.test(l)), s);

  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close();
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERROR', e); process.exit(1); });
