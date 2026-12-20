// Browser check of the minimap's top bar (minimap.js initMiniMapBar, minimap-view.js show) on the real minimap
// window of index.html with OpenLayers (PotreeCopied/libs/openlayers3) and a stand-in for Cesium; map tiles are not
// fetched. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_minimap_bar.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8738;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const box = html.slice(html.indexOf('<div id="mini_map_container">'), html.indexOf('<div id="html_label_container">'));
const css = [...html.matchAll(/^\s*#mini_map_[\s\S]*?\}\s*$/gm)].map(m => m[0]).join('\n');
const PAGE = `<!doctype html><html data-look="instrument"><head><meta charset="utf-8"><link rel="stylesheet" href="/PotreeCopied/libs/openlayers3/ol.css"><link rel="stylesheet" href="/flex_look.css">
<style>body{margin:0;height:100vh;background:#223;overflow:hidden} #mini_map_container{position:absolute;background:#111} ${css}</style></head><body>
${box}
<script src="/PotreeCopied/libs/openlayers3/ol.js"></script>
<script>
window.ProxyUrlGenerator = { generateProxyUrl: () => null };
window.Cesium = { Math: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, JulianDate: { now: () => 0 },
  ScreenSpaceEventHandler: function () { this.setInputAction = () => {}; }, ScreenSpaceEventType: { MOUSE_MOVE: 'M' } };
</script>
<script src="/client/src/modules/minimap-view.js"></script>
<script type="module">
import { setupMinimap } from '/client/src/modules/navigation-aids/minimap.js';
const state = {};
window.mm = setupMinimap({ Cesium, ol, cesiumViewer: { scene: { canvas: document.body, pick: () => null }, canvas: document.body }, state });
window.mm.initMiniMap();
window.mmState = state;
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
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForFunction(() => window.ready, null, { timeout: 15000 });
  const bar = await pg.evaluate(() => [...document.querySelectorAll('#mini_map_titlebar > *')].map(e => e.id || e.className) .concat([...document.querySelectorAll('#mini_map_titlebar .mm-tools button')].map(x => x.textContent)));
  ok('bar: base name · Layers · − + · ✕', bar.join('|') === 'mini_map_title_text|mm-tools|mini_map_close_btn|Layers ▾|−|+', bar);
  ok('title is the base map (Aerial at first)', (await pg.textContent('#mini_map_title_text')) === 'Aerial');
  ok('the old select row is out of the way', await pg.$eval('#mini_map_controls', e => getComputedStyle(e).display === 'none'));
  ok('the window starts at the bottom right, 260 × 285', await pg.$eval('#mini_map_container', e => { const r = e.getBoundingClientRect(); return Math.abs(r.right - (1400 - 18)) <= 2 && Math.abs(r.bottom - (900 - 18)) <= 2 && Math.abs(r.width - 260) <= 2; }));
  await pg.click('.mm-zoom-in'); await pg.click('.mm-zoom-in'); await pg.click('.mm-zoom-out');
  ok('− / + change the zoom', await pg.evaluate(() => _minimapBar.zoomOffset() === 1));
  await pg.click('.mm-layers');
  ok('Layers opens the picker', await pg.$eval('#mini_map_picker', e => !e.hidden));
  const pk = await pg.evaluate(() => ({ base: [...document.querySelectorAll('#mini_map_picker input[name="mm-base"]')].map(i => i.parentElement.textContent.trim() + (i.checked ? '*' : '')), ov: [...document.querySelectorAll('#mini_map_picker input[data-ov]')].map(i => i.dataset.ov + (i.checked ? '*' : '')) }));
  ok('picker: the 5 base maps, Aerial chosen', pk.base.join() === 'Aerial*,OSM,Slope,US karst,NGMDB', pk);
  ok('…overlays on: CalTopo, camera view, outlines', pk.ov.join() === 'caltopo*,fov*,outlines*', pk);
  await pg.click('#mini_map_picker input[value="Slope Angle"]');
  ok('choosing a base changes the map and the title, and is kept', (await pg.textContent('#mini_map_title_text')) === 'Slope' && await pg.evaluate(() => JSON.parse(localStorage.getItem('flex.mm.v1')).base === 'Slope Angle' && /caltopo\.com\/tile\/sg/.test(mmState.miniMapMap.getLayers().item(0).getSource().getUrls()[0])));
  await pg.click('#mini_map_picker input[data-ov="caltopo"]');
  await pg.click('#mini_map_picker input[data-ov="fov"]');
  ok('CalTopo off hides its layer', await pg.evaluate(() => mmState.miniMapMap.getLayers().getArray().filter(l => l.getSource && l.getSource() === mmState.miniMapCaltopoSource)[0].getVisible() === false));
  ok('camera view off (kept)', await pg.evaluate(() => JSON.parse(localStorage.getItem('flex.mm.v1')).fov === false));
  await pg.click('#mini_map_picker input[value="north"]');
  ok('North up kept', await pg.evaluate(() => mm.shared.miniMapNorthUp === true));
  await pg.mouse.click(300, 300);
  ok('a click elsewhere closes the picker', await pg.$eval('#mini_map_picker', e => e.hidden));
  // drag by the bar still moves the window; the buttons do not start a drag
  const before = await pg.$eval('#mini_map_container', e => e.getBoundingClientRect().left);
  const t = await pg.$eval('#mini_map_title_text', e => { const r = e.getBoundingClientRect(); return { x: r.left + 4, y: r.top + 6 }; });
  await pg.mouse.move(t.x, t.y); await pg.mouse.down(); await pg.mouse.move(t.x - 200, t.y - 100, { steps: 5 }); await pg.mouse.up();
  const after = await pg.$eval('#mini_map_container', e => e.getBoundingClientRect().left);
  ok('the bar still drags the window', Math.round(before - after) === 200, [before, after]);
  const z = await pg.$eval('.mm-zoom-in', e => { const r = e.getBoundingClientRect(); return { x: r.left + 3, y: r.top + 5 }; });
  await pg.mouse.move(z.x, z.y); await pg.mouse.down(); await pg.mouse.move(z.x - 100, z.y, { steps: 4 }); await pg.mouse.up();
  ok('…but not from its buttons', Math.round(await pg.$eval('#mini_map_container', e => e.getBoundingClientRect().left)) === Math.round(after));
  // reload: everything kept
  await pg.reload(); await pg.waitForFunction(() => window.ready);
  ok('after a reload: Slope, CalTopo off, North up', (await pg.textContent('#mini_map_title_text')) === 'Slope' && await pg.evaluate(() => mm.shared.miniMapNorthUp && mmState.miniMapMap.getLayers().getArray().some(l => l.getSource && l.getSource() === mmState.miniMapCaltopoSource && !l.getVisible())));
  // Settings › Look › Minimap top bar off: the window as before
  await pg.evaluate(() => _minimapBar.setBar(false));
  ok('bar off: title "Minimap", no tools, the select row back, heading up', await pg.evaluate(() => document.getElementById('mini_map_title_text').textContent === 'Minimap' && document.querySelector('.mm-tools').offsetParent === null &&
    getComputedStyle(document.getElementById('mini_map_controls')).display !== 'none' && mm.shared.miniMapNorthUp === false));
  ok('…and CalTopo back on', await pg.evaluate(() => mmState.miniMapMap.getLayers().getArray().some(l => l.getSource && l.getSource() === mmState.miniMapCaltopoSource && l.getVisible())));
  await pg.reload(); await pg.waitForFunction(() => window.ready);
  ok('…kept after a reload', await pg.evaluate(() => document.getElementById('mini_map_title_text').textContent === 'Minimap' && document.querySelector('.mm-tools').offsetParent === null));
  await pg.evaluate(() => _minimapBar.setBar(true));
  ok('bar on again: Slope, CalTopo off, North up as chosen', (await pg.textContent('#mini_map_title_text')) === 'Slope' && await pg.evaluate(() => mm.shared.miniMapNorthUp && mmState.miniMapMap.getLayers().getArray().some(l => l.getSource && l.getSource() === mmState.miniMapCaltopoSource && !l.getVisible())));
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close(); console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
