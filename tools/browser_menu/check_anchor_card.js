// Browser check of the card beside the selection (anchor-card.js) on the real details panel (inspector.js), with a
// stand-in for Cesium whose "world" positions are screen pixels (so the thing can be moved around and off screen).
// Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_anchor_card.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8736;
const PAGE = `<!doctype html><html data-look="instrument"><head><meta charset="utf-8"><link rel="stylesheet" href="/flex_look.css"></head>
<body style="margin:0;height:100vh;background:#223;overflow:hidden">
<canvas id="map" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
<div id="mini_map_container" style="position:fixed;right:8px;bottom:8px;width:260px;height:285px;background:#456"></div>
<script>
const V3 = (x, y, z) => ({ x, y, z: z || 0 });
window.Cesium = {
  SceneTransforms: { worldToWindowCoordinates: (scene, p) => ({ x: p.x, y: p.y }) },
  Cartesian2: function (x, y) { this.x = x; this.y = y; },
  Cartesian3: Object.assign(function () { this.x = 0; this.y = 0; this.z = 0; }, {
    subtract: (a, b, r) => { r.x = a.x - b.x; r.y = a.y - b.y; r.z = a.z - b.z; return r; }, dot: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z }),
  BoundingSphere: function (c, r) { this.center = c; this.radius = r; },
  JulianDate: { now: () => 0 },
};
const frames = [];
window.flown = null;
window.cesiumViewer = {
  scene: { canvas: document.getElementById('map'), pickPositionSupported: true, pickPosition: w => V3(w.x, w.y, 1), postRender: { addEventListener: f => frames.push(f) } },
  camera: { position: V3(0, 0, -100), direction: V3(0, 0, 1), flyToBoundingSphere: s => { window.flown = s; } },
  clock: { currentTime: 0 }, selectedEntity: undefined,
};
window.frame = () => frames.forEach(f => f());
</script>
<script src="/client/src/modules/icons.js"></script>
<script src="/client/src/modules/inspector.js"></script>
<script src="/client/src/modules/anchor-card.js"></script>
<script>
// what a click shows: the brief (info-panel.js does this)
window.showBrief = () => { const n = document.createElement('div'); n.style.height = '180px'; n.textContent = 'A made-up point'; _inspector.setBrief({ node: n, title: 'Owl Hollow Cave entrance' }); };
document.getElementById('map').addEventListener('pointerup', () => setTimeout(showBrief, 10));
</script></body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForFunction(() => window._anchorCard && window._inspector);
  await pg.waitForTimeout(600);                                   // the frame hook
  const R = () => pg.evaluate(() => { frame(); const b = document.getElementById('flex-inspector').getBoundingClientRect(), l = document.querySelector('#anchor-line line');
    return { open: document.getElementById('flex-inspector').classList.contains('open'), anch: document.getElementById('flex-inspector').classList.contains('ins-anchored'),
      left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width), shown: b.width > 0,
      line: getComputedStyle(document.getElementById('anchor-line')).display !== 'none' ? [l.getAttribute('x1'), l.getAttribute('y1'), l.getAttribute('x2')].map(Number) : null,
      tab: !document.getElementById('anchor-tab').hidden }; });
  await pg.mouse.click(500, 400); await pg.waitForTimeout(150);
  let s = await R();
  ok('a click opens the card beside the thing, to its right', s.open && s.anch && s.left === 526 && s.top >= 52 && s.top <= 400 && s.bottom >= 400, s);
  ok('…with a line from the thing to the card', s.line && s.line[0] === 500 && s.line[1] === 400 && s.line[2] === 526, s);
  await pg.evaluate(() => { _anchorCard.anchor().x = 300; _anchorCard.anchor().y = 300; }); s = await R();
  ok('follows the thing when the camera moves', s.left === 326 && s.line[0] === 300, s);
  await pg.evaluate(() => { _anchorCard.anchor().x = 1300; }); s = await R();
  ok('near the right edge: on its left side', s.right === 1300 - 26 && s.line[2] === 1274, s);
  await pg.evaluate(() => { _anchorCard.anchor().x = 950; _anchorCard.anchor().y = 760; }); s = await R();
  ok('would cover the minimap: on its left side', s.right === 950 - 26 && s.bottom <= 892, s);
  await pg.evaluate(() => { _anchorCard.anchor().x = 2400; _anchorCard.anchor().y = 450; }); s = await R();
  ok('off screen: the card folds to a tab on the edge', !s.shown && s.tab && !s.line, s);
  const t = await pg.evaluate(() => { const e = document.getElementById('anchor-tab'); return { x: parseFloat(e.style.left), txt: e.textContent }; });
  ok('…on the right edge, named', t.x > 1300 && /Owl Hollow Cave entrance/.test(t.txt), t);
  await pg.click('#anchor-tab');
  ok('…a click on the tab flies back', await pg.evaluate(() => !!flown && flown.center.x === 2400));
  await pg.evaluate(() => { _anchorCard.anchor().x = 400; _anchorCard.anchor().y = 300; }); s = await R();
  ok('back on screen: the card again', s.shown && !s.tab && s.left === 426, s);
  await pg.mouse.move(470, s.top + 12); await pg.mouse.down(); await pg.mouse.move(800, 140, { steps: 6 }); await pg.mouse.up();
  await pg.evaluate(() => { _anchorCard.anchor().x = 100; }); s = await R();
  ok('dragged by its header: pinned where it was dropped, no line', await pg.evaluate(() => _anchorCard.pinned()) && !s.line && s.left !== 126, s);
  await pg.mouse.click(600, 500); await pg.waitForTimeout(150); s = await R();
  ok('a new click: beside the new thing again', s.left === 626 && s.line && s.line[0] === 600, s);
  await pg.evaluate(() => { _inspector.close(); _inspector.setBrief(null); }); await pg.waitForTimeout(50); s = await R();
  ok('closed: no line, no tab', !s.open && !s.line && !s.tab, s);
  await pg.evaluate(() => _anchorCard.set(false)); await pg.mouse.click(500, 400); await pg.waitForTimeout(150); s = await R();
  ok('setting off: the details stay on the right', s.open && !s.anch && s.right === 1392 && !s.line, s);
  await pg.evaluate(() => _anchorCard.set(true));
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close(); console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
