// Browser check of LiDAR › Sources (lidar-sources.js) on the real LiDAR pane of index.html with the real Local LiDAR
// section (lidar-local.js); the server is a stand-in (made-up copies), nothing goes online. Not part of tools/test_*.js:
// it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_lidar_sources.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8741;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const a = html.indexOf('<div class="collapse" id="lidarCollapsible">');
const pane = html.slice(a, html.indexOf('<!-- Scene toggles -->', a)) + html.slice(html.indexOf('<!-- Scene toggles -->', a), html.indexOf('<!-- Point cloud look', a)) + '</div></div>';
const PAGE = `<!doctype html><html data-look="instrument"><head><meta charset="utf-8"><link rel="stylesheet" href="/flex_look.css">
<style>body{margin:0;background:#223;color:#eee;font:12px sans-serif} #lidarCollapsible{width:340px} .collapse:not(.show){display:none} .lp-section-body:not(.open){display:none}</style></head><body>
<button data-target="#lidarCollapsible" onclick="document.getElementById('lidarCollapsible').classList.toggle('show')">LiDAR</button>
${pane}
<script>
window._lpToggle = h => h.nextElementSibling.classList.toggle('open');
window._entwineCalls = 0; window._entwineBtn = () => { window._entwineCalls++; };
let linked = { linked: false };
window._setLinked = v => { linked = v; };
const realFetch = window.fetch;
window.fetch = async (u, o) => {
  const j = x => new Response(JSON.stringify(x), { headers: { 'Content-Type': 'application/json' } });
  if (/\\/api\\/entwine\\/config/.test(u)) return j(linked);
  if (/lidar-local\\/status/.test(u)) return j({ ok: true, dir: '/data/lidar', used: 3.2e9, limit: 50e9, limitGb: 50, free: 400e9, parallel: 4, entwine: { found: true, path: 'entwine' } });
  if (/lidar-local\\/datasets/.test(u)) return j({ ok: true, datasets: [{ id: 'd1', name: 'Test Ridge', state: 'Ready', files: 4, bytes: 2e9 }, { id: 'd2', name: 'Sample Flats', state: 'Downloaded', files: 2, bytes: 1.2e9 }] });
  return realFetch(u, o);
};
document.getElementById('lp-showlidar-chk').addEventListener('change', () => { window._usgsFlips = (window._usgsFlips || 0) + 1; });
</script>
<script src="/client/src/modules/lidar-local.js"></script>
<script src="/client/src/modules/lidar-sources.js"></script></body></html>`;
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 900, height: 1000 } });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForSelector('#lidar-sources .ls-card', { state: 'attached' }); await pg.waitForTimeout(300);
  const order = await pg.$$eval('#lidarCollapsible .lp-panel-wrap > *', a => a.map(x => x.id || (x.querySelector('.lp-section-header') || x).textContent.trim().slice(0, 14)));
  ok('Sources sits after Point Clouds, before Local LiDAR', order.indexOf('lidar-sources') === 1 && order.indexOf('lidarlocal-host') === 2, order);
  ok('one card per source', (await pg.$$eval('#lidar-sources .ls-card', a => a.map(c => c.dataset.src))).join() === 'usgs,ot,local,own,lan');
  ok('the USGS and OpenTopography switches are in their cards, ids kept', await pg.evaluate(() => !!document.querySelector('#lidar-sources [data-src="usgs"] #lp-showlidar-chk') && !!document.querySelector('#lidar-sources [data-src="ot"] #lp-showopentopo-chk') && !document.querySelector('#lp-scene-body #lp-showlidar-chk')));
  ok('your own scans and the LAN server are in their cards', await pg.evaluate(() => !!document.querySelector('[data-src="own"] #entwine-btn') && !!document.querySelector('[data-src="lan"] #ll-lan') && !document.querySelector('#ll-body #ll-own')));
  await pg.click('[data-target="#lidarCollapsible"]'); await pg.waitForTimeout(400);
  const st = () => pg.evaluate(() => Object.fromEntries(_lidarSources.cards().map(c => [c.k, c.status])));
  let s = await st();
  ok('lines when the pane opens', s.usgs === 'footprints off' && s.local === '2 copies · 1 ready' && s.own === 'not linked' && s.lan === 'no address', s);
  ok('Local LiDAR room used', (await pg.textContent('#ls-local-line')) === '3.2 GB of 50 GB used');
  await pg.click('#lp-showlidar-chk'); await pg.waitForTimeout(50);
  s = await st();
  ok('the USGS switch still works and its line follows', s.usgs === 'footprints on' && await pg.evaluate(() => window._usgsFlips === 1), s);
  await pg.click('#entwine-btn');
  ok('Add my own scans… still calls entwine-local', await pg.evaluate(() => window._entwineCalls === 1));
  await pg.evaluate(() => _setLinked({ path: '/x', url: 'http://localhost:8083', enabled: true })); await pg.waitForTimeout(1700);
  ok('own scans line after linking', (await st()).own === 'linked · served', await st());
  await pg.click('#ls-local-open'); await pg.waitForTimeout(100);
  ok('Open Local LiDAR opens its section', await pg.evaluate(() => document.getElementById('ll-body').classList.contains('open')));
  await pg.evaluate(() => _lidarSources.set(false));
  ok('off: switches back under Scene, own scans and LAN back in Local LiDAR, no Sources', await pg.evaluate(() => !!document.querySelector('#lp-scene-body #lp-showlidar-chk') && !!document.querySelector('#lp-scene-body #lp-showopentopo-chk') &&
    !!document.querySelector('#ll-body #ll-own #entwine-btn') && !!document.querySelector('#ll-body #ll-lan-box') && document.getElementById('lidar-sources').hidden && localStorage.getItem('flex.lidar.sources') === '0'));
  ok('off: Scene order as before (USGS row first)', await pg.evaluate(() => document.querySelector('#lp-scene-body').firstElementChild.contains(document.getElementById('lp-showlidar-chk'))));
  await pg.evaluate(() => _lidarSources.set(true));
  ok('on again: back in the cards', await pg.evaluate(() => !!document.querySelector('[data-src="usgs"] #lp-showlidar-chk') && !document.getElementById('lidar-sources').hidden));
  await pg.screenshot({ path: process.env.SHOT || '/tmp/lidar_sources.png', clip: { x: 0, y: 0, width: 360, height: 900 } });
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close();
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
