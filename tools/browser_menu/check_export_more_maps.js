// Browser check of the export panel's "More maps for the phone" (custom-layers.js fillExtraMaps / exportExtras): a tick box
// for each layer that can be baked in, none ticked to start, at most four, and what goes into the export request.
// Stand-in layers with made-up names and example.com links. Needs Playwright and Chromium.
//
//   node tools/browser_menu/check_export_more_maps.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8743;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<select id="export_satellite_source"><option value="bing">Bing</option></select>
<select id="export_hillshade_mode"><option value="lidar">LiDAR</option></select>
<div id="export_maps_section" style="display:none"><div id="export_maps_list"></div></div>
<script>
window._pjApi = { toast: () => {} };
window._myData = { record: async () => {}, state: async () => ({ layers: {} }) };
const B = [-100.3, 45.4, -100.2, 45.5], blob = n => String(n).repeat(64).slice(0, 64) + '.webp';
window.LAYERS = [
  { id: 'a', kind: 'imagery', blob: blob('a'), bounds: B, name: 'Old quad 1950' },
  { id: 'b', kind: 'tiles', url: 'https://tiles.example.com/{z}/{x}/{y}.png', name: 'Geology <b>' },
  { id: 'c', kind: 'tiles', url: '/api/mbtiles/t/mine/Quad/{z}/{x}/{y}', maxZoom: 14, bounds: B, name: 'Quad file' },
  { id: 'd', kind: 'tiles', url: 'https://wms.example.com/wms?BBOX={westProjected},{southProjected},{eastProjected},{northProjected}', name: 'By box' },
  { id: 'e', kind: 'imagery', blob: blob('e'), bounds: B, name: 'Fifth' },
  { id: 'f', kind: 'features', url: 'https://gis.example.com/arcgis/rest/services/X/FeatureServer/0', name: 'Shapes, not a picture' },
  { id: 'g', kind: 'terrain', blob: 'x.bin', bounds: B, name: 'Terrain patch' },
];
window._ctLayers = { list: () => window.LAYERS };
</script>
<script src="/client/src/modules/layer-links.js"></script>
<script src="/client/src/modules/custom-layers.js"></script>
</body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': 'text/javascript' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForFunction('window._customLayers && window._customLayers.fillExtraMaps');
  const C = 'window._customLayers';
  await pg.evaluate(`(async () => ${C}.fillExport(await ${C}.entries()))()`);
  const rows = () => pg.evaluate(() => Array.from(document.querySelectorAll('#export_maps_list label')).map(l => ({ t: l.textContent.trim(), on: l.firstChild.checked, off: l.firstChild.disabled, key: l.firstChild.dataset.map })));
  let r = await rows();
  ok('a tick box for each layer that can be baked: pictures, tile links, a map file, a by-box link', r.map(x => x.key).join() === 'c:a,c:b,c:c,c:d,c:e', r);
  ok('none ticked to start, the section shows', r.every(x => !x.on && !x.off) && await pg.evaluate(() => document.getElementById('export_maps_section').style.display) === '', r);
  ok('a link FLEX goes online for says so; a map file on this computer and a picture do not', /needs internet/.test(r[1].t) && /needs internet/.test(r[3].t) && !/needs internet/.test(r[2].t) && !/needs internet/.test(r[0].t), r.map(x => x.t));
  ok('a name is text, never markup', /Geology <b>/.test(r[1].t) && await pg.evaluate(() => document.querySelectorAll('#export_maps_list b').length) === 0);
  for (const k of ['c:a', 'c:b', 'c:c', 'c:d']) await pg.click(`#export_maps_list input[data-map="${k}"]`);
  r = await rows();
  ok('at four ticked the fifth cannot be ticked', r.filter(x => x.on).length === 4 && r[4].off && !r[0].off, r);
  let body = await pg.evaluate(`${C}.exportExtras({}, { w: -100.3, s: 45.4, e: -100.2, n: 45.5, satelliteSource: 'bing', hillshadeMode: 'lidar' })`);
  ok('the request carries the four, as the server reads them', body.extra_maps && body.extra_maps.length === 4 && body.extra_maps[0].kind === 'imagery' && /^a+\.webp$/.test(body.extra_maps[0].blob) && body.extra_maps[0].bounds.length === 4
    && body.extra_maps[1].url === 'https://tiles.example.com/{z}/{x}/{y}.png' && body.extra_maps[2].maxZoom === 14 && body.extra_maps[2].name === 'Quad file' && body.extra_maps[1].maxZoom === undefined, body);
  await pg.click('#export_maps_list input[data-map="c:d"]');
  ok('unticking one frees the fifth', !(await rows())[4].off);
  await pg.evaluate(() => { const s = document.getElementById('export_satellite_source'); s.value = 'layer:c:a'; });
  body = await pg.evaluate(`${C}.exportExtras({}, { w: -100.3, s: 45.4, e: -100.2, n: 45.5, satelliteSource: 'layer:c:a', hillshadeMode: 'layer:c:c' })`);
  ok('a layer that is the aerial or the hillshade is not carried twice', body.satellite_source === 'layer' && body.hillshade_mode === 'layer' && body.hillshade_layer.maxZoom === 14 && body.extra_maps.length === 1 && body.extra_maps[0].name === 'Geology <b>', body);
  // the list is rebuilt when the layers change: ticks stay on the layers that are still there
  await pg.evaluate(`(async () => { window.LAYERS = window.LAYERS.filter(l => l.id !== 'a'); ${C}.fillExport(await ${C}.entries()); })()`);
  r = await rows();
  ok('layers changed: the ticks stay with the layers still there', r.map(x => x.key).join() === 'c:b,c:c,c:d,c:e' && r[0].on && r[1].on && !r[2].on, r);
  await pg.evaluate(`(async () => { window.LAYERS = []; ${C}.fillExport(await ${C}.entries()); })()`);
  body = await pg.evaluate(`${C}.exportExtras({}, { w: 0, s: 0, e: 1, n: 1, satelliteSource: 'bing', hillshadeMode: 'lidar' })`);
  ok('no layers: the section hides, the request carries none', await pg.evaluate(() => document.getElementById('export_maps_section').style.display) === 'none' && !('extra_maps' in body), body);
  ok('no page errors', errs.length === 0, errs);
  await b.close(); srv.close();
  console.log(fail ? 'FAILED' : 'ok', pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
