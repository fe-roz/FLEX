// Browser check of the ring menu (context-menu.js) with a stand-in Cesium viewer: right-click opens the ring,
// More… the full list (as before), the buttons run their actions, a right-drag opens nothing, the setting brings
// back the list at once. Made-up names. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_ring_menu.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8737;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = (html.match(/\.map-context-menu \{[\s\S]*?\.map-ring \.map-ring-dot[^\n]*\n/) || [''])[0];
const PAGE = `<!doctype html><html data-look="instrument"><head><meta charset="utf-8"><link rel="stylesheet" href="/flex_look.css"><style>${css}</style></head>
<body style="margin:0;height:100vh;background:#223;overflow:hidden">
<canvas id="map" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
<script>
window.ran = [];
const deg = r => r * 180 / Math.PI;
window.Cesium = {
  Cartesian2: function (x, y) { this.x = x; this.y = y; },
  Cartographic: { fromCartesian: c => ({ latitude: 0.79412, longitude: -1.75029, height: 0 }) },
  Math: { toDegrees: deg }, defined: x => x != null,
  ScreenSpaceEventType: { RIGHT_CLICK: 'R' },
};
window.cesiumViewer = {
  canvas: document.getElementById('map'),
  scene: { globe: { pick: () => ({ x: 1 }), ellipsoid: { cartesianToCartographic: () => ({ latitude: 0.79412, longitude: -1.75029, height: 1200 }) } }, pickPosition: () => null },
  camera: { getPickRay: () => ({}), positionWC: {} },
  screenSpaceEventHandler: { setInputAction() {} },
};
window._pj = { pid: 'p1' };
window._pjf = { startDraw: k => ran.push('draw:' + k) };
window._lidarSection = { start: () => ran.push('section') };
window._toggleMeasure = () => ran.push('depth');
window._selMenu = () => [{ label: 'Station B12', run: () => ran.push('station') }, { lead: true, label: 'Add lead at B12…', run: () => ran.push('lead') }];
window.open = u => ran.push('open:' + u.split('#')[0]);
</script>
<script type="module">
import { initializeContextMenu } from '/client/src/modules/context-menu.js';
window.cm = initializeContextMenu({ Cesium, cesiumViewer });
window.ready = true;
</script></body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForFunction(() => window.ready);
  const ring = () => pg.evaluate(() => { const r = document.getElementById('mapRing'); return { vis: !!r && r.classList.contains('visible'), keys: r ? [...r.querySelectorAll('.map-ring-i')].map(x => x.dataset.key + ':' + x.textContent) : [], list: document.getElementById('mapContextMenu').classList.contains('visible') }; });
  const rclick = async (x, y) => { await pg.mouse.move(x, y); await pg.mouse.down({ button: 'right' }); await pg.mouse.up({ button: 'right' }); await pg.waitForTimeout(80); };
  await rclick(700, 450);
  let s = await ring();
  ok('right-click opens the ring, not the list', s.vis && !s.list, s);
  ok('ring: the spot\'s lead first, then the fixed actions, then the station', s.keys.join('|') === 'lead:Lead at B12…|copy:Copy coords|point:＋ Point…|line:＋ Line…|section:Section…|measure:Depth|caltopo:CalTopo ↗|sel:Station B12', s.keys);
  const geo = await pg.evaluate(() => { const r = document.getElementById('mapRing'); const bs = [...r.querySelectorAll('.map-ring-i')].map(x => x.getBoundingClientRect()); return { top: bs[0].top < 450 && Math.abs((bs[0].left + bs[0].right) / 2 - 700) < 2, inside: bs.every(q => q.left >= 0 && q.right <= 1400 && q.top >= 0 && q.bottom <= 900) }; });
  ok('buttons around the spot, the first at the top, all inside the window', geo.top && geo.inside, geo);
  await pg.click('#mapRing [data-key="line"]');
  s = await ring();
  ok('a button runs its action and closes the ring', !s.vis && await pg.evaluate(() => ran.join() === 'draw:line'), await pg.evaluate(() => ran));
  await rclick(700, 450); await pg.click('#mapRing [data-key="measure"]');
  await rclick(700, 450); await pg.click('#mapRing [data-key="caltopo"]');
  ok('Depth and CalTopo', await pg.evaluate(() => ran.slice(1).join() === 'depth,open:https://caltopo.com/map.html'), await pg.evaluate(() => ran));
  await rclick(700, 450); await pg.click('#mapRing .map-ring-more');
  s = await ring();
  ok('More… opens the full list (as before)', !s.vis && s.list, s);
  const txt = await pg.textContent('#mapContextMenu');
  ok('…with everything it had: select, leads, coordinates, the map links', /Station B12/.test(txt) && /Add lead at B12/.test(txt) && /45\.\d+, -100\.\d+/.test(txt) && /Google Maps/.test(txt) && /GeoHack/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 300));
  await pg.keyboard.press('Escape');
  await rclick(1390, 890); 
  const edge = await pg.evaluate(() => [...document.querySelectorAll('#mapRing button')].every(x => { const q = x.getBoundingClientRect(); return q.left >= 0 && q.right <= 1400 && q.top >= 0 && q.bottom <= 900; }));
  ok('in a corner the ring stays inside the window', edge);
  await pg.keyboard.press('Escape');
  ok('Esc closes it', !(await ring()).vis);
  await pg.mouse.move(600, 400); await pg.mouse.down({ button: 'right' }); await pg.mouse.move(680, 440, { steps: 6 }); await pg.mouse.up({ button: 'right' }); await pg.waitForTimeout(80);
  s = await ring();
  ok('a right-drag (orbit) opens nothing', !s.vis && !s.list, s);
  await rclick(700, 450); await pg.mouse.click(300, 200); await pg.waitForTimeout(50);
  ok('a click elsewhere closes it', !(await ring()).vis);
  await pg.evaluate(() => { localStorage.setItem('flex.ring', '0'); window._pj.pid = null; });
  await rclick(700, 450); s = await ring();
  ok('setting off: the full list at once', !s.vis && s.list, s);
  await pg.evaluate(() => localStorage.removeItem('flex.ring'));
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close(); console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
