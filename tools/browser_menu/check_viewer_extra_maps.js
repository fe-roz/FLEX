// The phone viewer and an export's extra maps (caves.json meta extra_maps, tex_x1.jpg …; export_terrain.py --extra-map):
// a made-up export (tools/make_synthetic_export.py) given two flat-coloured extra maps, opened both ways:
//   A  the single-file viewer.html, rebuilt with the maps inline (tools/rebuild_viewer.py);
//   B  as FLEX Field serves it: the bundled viewer with file names, the pictures read as files.
// In both: a button and a sheet choice for each map by its name, picking one puts its picture on the terrain,
// the About card lists them, and an export without extra maps shows none.
//   node tools/browser_menu/check_viewer_extra_maps.js      (FLEX_PYTHON = the Python that has pillow and pygltflib, else python3)
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) { pass++; console.log('ok   ' + l); } else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 500) : '')); } };
const py = (args, input) => { const r = spawnSync(process.env.FLEX_PYTHON || 'python3', args, { cwd: ROOT, input, encoding: 'utf8', maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error(r.stderr || r.stdout); return r.stdout; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xmaps-'));
  const dir = path.join(tmp, 'syn');
  py(['tools/make_synthetic_export.py', dir]);
  const plainHtml = fs.readFileSync(path.join(dir, 'viewer.html'), 'utf8');
  // two extra maps: flat red and flat blue; the second one's name is markup, which must stay text
  py(['-c', `
import sys, json
from PIL import Image
d = sys.argv[1]
Image.new('RGB', (64, 64), (220, 30, 30)).save(d + '/tex_x1.jpg', quality=95)
Image.new('RGB', (64, 64), (30, 30, 220)).save(d + '/tex_x2.jpg', quality=95)
c = json.load(open(d + '/caves.json'))
c['meta']['extra_maps'] = [{'key': 'x1', 'name': 'Old quad 1950', 'file': 'tex_x1.jpg'}, {'key': 'x2', 'name': '<img src=x onerror=window.__bad=1>', 'file': 'tex_x2.jpg'},
                           {'key': 'bad key', 'name': 'Not this', 'file': 'tex_x1.jpg'}, {'key': 'x3', 'name': 'Elsewhere', 'file': '../caves.json'}]
json.dump(c, open(d + '/caves.json', 'w'))
import zipfile, os
z = zipfile.ZipFile(sys.argv[2], 'w')
for n in os.listdir(d):
    if os.path.isfile(d + '/' + n): z.write(d + '/' + n, n)
z.close()`, dir, path.join(tmp, 'in.zip')]);
  py(['tools/rebuild_viewer.py', path.join(tmp, 'in.zip'), '-o', path.join(tmp, 'out.zip')]);
  py(['-c', 'import sys, zipfile; open(sys.argv[2], "wb").write(zipfile.ZipFile(sys.argv[1]).read("viewer.html"))', path.join(tmp, 'out.zip'), path.join(dir, 'single.html')]);
  // B: the bundled viewer as the app hands it out (MainActivity viewerFor)
  const t = fs.readFileSync(path.join(ROOT, 'viewer_build', 'viewer.html'), 'utf8');
  fs.writeFileSync(path.join(dir, 'app.html'), t.replace('"PLACEHOLDER_GLB_B64"', '"terrain.glb"').replace('"PLACEHOLDER_TEX_B64"', '"tex_sat.jpg"')
    .replace('"PLACEHOLDER_HSB_B64"', '""').replace('"PLACEHOLDER_SLOPE_B64"', '""').replace('"PLACEHOLDER_WALLS_B64"', '"walls.bin"')
    .replace('PLACEHOLDER_CAVES_JSON', 'ffSidecarJson("caves.json")').replace('PLACEHOLDER_RIDGE_JSON', 'null').replace('PLACEHOLDER_FEATURES_JSON', 'null')
    .replace('PLACEHOLDER_TREES_JSON', 'null').replace('PLACEHOLDER_BRUSH_JSON', 'null'));
  fs.writeFileSync(path.join(dir, 'plain.html'), plainHtml);
  const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.jpg': 'image/jpeg', '.json': 'application/json' };
  const srv = http.createServer((req, res) => {
    const f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

  async function open(file) {
    const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.goto(base + file);
    await page.waitForFunction(() => typeof terrainGroup !== 'undefined' && terrainGroup && typeof terrainTexSat !== 'undefined' && terrainTexSat, null, { timeout: 60000 });
    return { page, errs };
  }
  // the colour of the picture on the terrain now (the texture's own image, read back)
  const mapColour = page => page.evaluate(() => {
    let img = null; terrainGroup.traverse(o => { if (o.isMesh && !img) { const m = Array.isArray(o.material) ? o.material[0] : o.material; img = m.map && m.map.image; } });
    if (!img) return null;
    const c = document.createElement('canvas'); c.width = c.height = 4; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 4, 4);
    return Array.from(g.getImageData(1, 1, 1, 1).data.slice(0, 3));
  });
  for (const [tag, file] of [['single file', 'single.html'], ['as the app', 'app.html']]) {
    const { page, errs } = await open(file);
    await page.waitForFunction(() => document.getElementById('btn-layer-x1') && document.getElementById('btn-layer-x2'), null, { timeout: 30000 }).catch(() => {});
    const st = await page.evaluate(() => ({ ids: Array.from(document.querySelectorAll('#map-panel-layer .layer-btn')).map(b => b.id), x1: (document.getElementById('btn-layer-x1') || {}).textContent, x2t: (document.getElementById('btn-layer-x2') || {}).title,
      imgs: document.querySelectorAll('#map-panel-layer img').length, bad: !!window.__bad, shown: document.getElementById('map-panel-layer').style.display, mode: texMode, loaded: extraMapsLoaded() }));
    ok(tag + ': a button for each good extra map, none for the bad ones', st.ids.includes('btn-layer-x1') && st.ids.includes('btn-layer-x2') && !st.ids.includes('btn-layer-x3') && st.ids.length === 6, st.ids);
    ok(tag + ': the button carries the map\'s name', /OLD QUAD 1…|OLD QUAD 19/.test(st.x1 || ''), st.x1);
    ok(tag + ': a name is text, never markup', st.imgs === 0 && !st.bad && /<img/.test(st.x2t || ''), st);
    ok(tag + ': the Imagery section shows, the aerial stays the map shown', st.shown === 'block' && st.mode === 'sat', st);
    const before = await mapColour(page);
    await page.evaluate(() => document.getElementById('btn-layer-x1').click());
    const red = await mapColour(page);
    ok(tag + ': picking the first puts its picture on the terrain', red && red[0] > 180 && red[2] < 80 && JSON.stringify(red) !== JSON.stringify(before), { before, red });
    await page.evaluate(() => setTexMode('x2'));
    const blue = await mapColour(page);
    const act = await page.evaluate(() => Array.from(document.querySelectorAll('#map-panel-layer .layer-btn.active')).map(b => b.id));
    ok(tag + ': the second, and only its button is marked', blue && blue[2] > 180 && blue[0] < 80 && act.join() === 'btn-layer-x2', { blue, act });
    await page.evaluate(() => setTexMode('sat'));
    ok(tag + ': back to the aerial', JSON.stringify(await mapColour(page)) === JSON.stringify(before) && await page.evaluate(() => texMode) === 'sat');
    ok(tag + ': a map that is not there cannot be picked', await page.evaluate(() => setTexMode('x3') === false && setTexMode('x9') === false && texMode === 'sat'));
    const facts = await page.evaluate(() => AboutMap.facts({ meta: META, caves: CAVES_DATA, has: { sat: true, extra: extraMapsLoaded().map(m => m.name) } }).filter(r => r.k === 'More maps').map(r => r.v));
    ok(tag + ': About this map lists them', facts.length === 1 && /^Old quad 1950, </.test(facts[0]), facts);
    ok(tag + ': no page errors', errs.length === 0, errs);
    await page.close();
  }
  const { page, errs } = await open('plain.html');
  await page.waitForTimeout(500);
  const st = await page.evaluate(() => ({ n: document.querySelectorAll('#map-panel-layer .layer-btn').length, loaded: extraMapsLoaded().length, x: setTexMode('x1') }));
  ok('an export without extra maps: no extra buttons, nothing to pick', st.n === 4 && st.loaded === 0 && st.x === false && errs.length === 0, { st, errs });
  await browser.close(); await new Promise(r => srv.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
