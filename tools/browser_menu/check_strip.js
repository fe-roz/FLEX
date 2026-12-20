// Browser check of the menu shell (the 7-icon strip and its tabs: flex-rail.js, page-glue.js) against the real panels of index.html,
// with a made-up project and stand-ins for Cesium / the project API. Not part of tools/test_*.js: it needs Playwright
// and Chromium (npm i playwright; the cloud and LidarDungeon have them).
//
//   node tools/browser_menu/check_strip.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8732;
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = p === '/strip.html' ? path.join(__dirname, 'strip.html') : path.join(ROOT, p);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.goto('http://localhost:' + PORT + '/strip.html'); await pg.waitForFunction(() => window.ready, null, { timeout: 15000 });
  const S = () => pg.evaluate(() => ({
    shown: [...document.querySelectorAll('#toolbar > .collapse.show')].map(x => x.id),
    icons: [...document.querySelectorAll('#flex-rail button:not([hidden])')].filter(x => x.offsetParent).map(x => x.textContent.trim()),
    on: [...document.querySelectorAll('#flex-rail button.on:not([hidden])')].map(x => x.textContent.trim()),
    tabs: [...document.querySelectorAll('#toolbar > .collapse.show > .rail-tabs .rail-tab')].map(t => t.textContent + (t.classList.contains('on') ? '*' : '') + (t.disabled ? '(off)' : '')) }));
  let s = await S();
  ok('7 icons + dock', s.icons.join('|') === 'Project|Map|LiDAR|Surface|Caves|Leads|Process|Speed|Settings|Help', s.icons);
  await pg.click('#rail-map'); await pg.waitForTimeout(50); s = await S();
  ok('Map opens Layers', s.shown.join() === 'mapLayersCollapsible' && s.on.join() === 'Map', s);
  ok('Map tabs', s.tabs.join() === 'Layers*,Terrain,Offline', s.tabs);
  await pg.click('#mapLayersCollapsible .rail-tab[data-tab="#terrainCollapsible"]'); await pg.waitForTimeout(50); s = await S();
  ok('Terrain tab', s.shown.join() === 'terrainCollapsible' && s.on.join() === 'Map' && s.tabs.join() === 'Layers,Terrain*,Offline', s);
    await pg.click('#rail-map'); await pg.waitForTimeout(50); s = await S();
  ok('icon closes a later tab', s.shown.length === 0 && s.on.length === 0, s);
  await pg.click('#rail-map'); await pg.waitForTimeout(50); s = await S();
  ok('icon opens the first tab', s.shown.join() === 'mapLayersCollapsible', s);
  await pg.click('#mapLayersCollapsible .rail-tab[data-tab="#terrainCollapsible"]'); await pg.waitForTimeout(50);
  await pg.click('#terrainCollapsible .rail-tab[data-tab="#mapLayersCollapsible"]'); await pg.click('#rail-map'); await pg.waitForTimeout(50); s = await S();
  ok('icon toggles first tab closed', s.shown.length === 0, s);
  // project: no project open, Docs/Review greyed
  await pg.click('#rail-pj'); await pg.waitForTimeout(50); s = await S();
  ok('Project tabs greyed without a project', s.shown.join() === 'projectCollapsible' && s.tabs.join() === 'Project*,Docs(off),Review(off)', s);
  // open a project
  await pg.evaluate(() => { window._pj.pid = 'p1'; window._pj.P = { name: 'Juniper Ridge' }; document.getElementById('rail-pj-name').textContent = 'x'; });
  await pg.waitForTimeout(3200); s = await S();
  ok('tabs live with a project', s.tabs.join() === 'Project*,Docs,Review', s.tabs);
  ok('review dot on Project icon and tab', await pg.evaluate(() => !document.getElementById('rail-pj-dot').hidden && !document.querySelector('#projectCollapsible .rail-tab[data-tab="#reviewCollapsible"] .rail-tab-dot').hidden));
  await pg.click('#projectCollapsible .rail-tab[data-tab="#reviewCollapsible"]'); await pg.waitForTimeout(50); s = await S();
  ok('Review tab', s.shown.join() === 'reviewCollapsible' && s.on.join() === 'Juniper Ridge', s);
    // _rail.open of a member (as Project stats and G do)
  await pg.evaluate(() => window._rail.open('#docsCollapsible')); await pg.waitForTimeout(50); s = await S();
  ok('_rail.open a tab', s.shown.join() === 'docsCollapsible' && s.tabs.includes('Docs*'), s);
  await pg.evaluate(() => window._rail.open('#terrainCollapsible')); await pg.waitForTimeout(50); s = await S();
  ok('_rail.open Terrain', s.shown.join() === 'terrainCollapsible', s);
  // 📁 on its first tab = picker, as before
  await pg.click('#terrainCollapsible .rail-tab[data-tab="#mapLayersCollapsible"]');
  await pg.click('#rail-pj'); await pg.waitForTimeout(50);
  await pg.click('#rail-pj'); await pg.waitForTimeout(50);
  ok('📁 again on Project tab = picker', await pg.evaluate(() => !!document.getElementById('rail-pick')));
  // closing the project closes Docs/Review
  await pg.evaluate(() => { document.getElementById('rail-pick') && document.getElementById('rail-pick').remove(); window._rail.open('#reviewCollapsible'); });
  await pg.waitForTimeout(50);
  await pg.evaluate(() => { window._pj.pid = null; }); await pg.waitForTimeout(3200); s = await S();
  ok('project closed: review panel closed', !s.shown.includes('reviewCollapsible'), s);
  // the look: Instrument (Carbide) by default, Classic with the attribute off
  const look = () => pg.evaluate(async () => {
    await document.fonts.ready;
    const cs = sel => getComputedStyle(document.querySelector(sel));
    return { rail: cs('#flex-rail').backgroundColor, font: cs('#flex-rail button small').fontFamily, mono: document.fonts.check('12px "JetBrains Mono"'),
      bar: getComputedStyle(document.querySelector('#flex-rail button.on') || document.body, '::before').backgroundColor, radius: cs('#toolbar').borderTopLeftRadius };
  });
  await pg.click('#rail-map'); await pg.waitForTimeout(50);
  let L = await look();
  ok('Instrument: graphite strip', L.rail === 'rgb(17, 19, 23)', L);
  ok('Instrument: JetBrains Mono, from the repo', /JetBrains Mono/.test(L.font) && L.mono, L);
  ok('Instrument: flame bar on the open icon', L.bar === 'rgb(255, 107, 61)', L);
  ok('Instrument: 2 px corners', L.radius === '2px', L);
  await pg.evaluate(() => { document.documentElement.dataset.look = 'classic'; });
  L = await look();
  ok('Classic: the old strip and bar', L.rail === 'rgba(12, 15, 21, 0.9)' && L.bar === 'rgb(255, 154, 98)' && !/JetBrains/.test(L.font), L);
  await pg.evaluate(() => { document.documentElement.dataset.look = 'instrument'; });
  // Map › Offline: the offline maps section lives there now (offline-cache.js fills #offline-cache-body)
  await pg.evaluate(() => window._rail.open('#offlineCollapsible')); await pg.waitForTimeout(50); s = await S();
  ok('Offline tab holds Offline maps', s.shown.join() === 'offlineCollapsible' && s.tabs.join() === 'Layers,Terrain,Offline*' && s.on.join() === 'Map' &&
    await pg.evaluate(() => !!document.querySelector('#offlineCollapsible #offline-cache-body') && document.querySelectorAll('#offline-cache-body').length === 1), s);
  // By default a plain map click closes the panel and the strip stays (Felipe: the icons should not hide)
  const rest = () => pg.evaluate(() => document.body.classList.contains('rail-rest'));
  await pg.mouse.click(800, 450); await pg.waitForTimeout(250); s = await S();
  ok('default: map click closes the panel, the strip stays', s.shown.length === 0 && !(await rest()), s);
  // Turned on (Settings › Look): the click folds the strip and the Coordinates box; the left edge brings them back
  await pg.evaluate(() => window._railRest.set(true)); await pg.evaluate(() => window._rail.open('#offlineCollapsible'));
  await pg.mouse.click(800, 450); await pg.waitForTimeout(250); s = await S();
  ok('on: map click closes the panel and folds the strip', s.shown.length === 0 && await rest(), s);
  ok('…the Coordinates box hides with it', await pg.evaluate(() => { const c = document.getElementById('coord_container'); return !c || getComputedStyle(c).display === 'none'; }));
  ok('…the strip is out of the way', await pg.evaluate(() => document.getElementById('flex-rail').getBoundingClientRect().right <= 0 || getComputedStyle(document.getElementById('flex-rail')).opacity === '0'));
  await pg.mouse.move(4, 450); await pg.waitForTimeout(250);
  ok('left edge brings it back', !(await rest()));
  await pg.mouse.click(800, 450); await pg.waitForTimeout(100);
  await pg.evaluate(() => window._rail.open('#caveCollapsible')); await pg.waitForTimeout(100);
  ok('opening a panel (G, a link) brings it back', !(await rest()));
  await pg.mouse.move(800, 300); await pg.mouse.down(); await pg.mouse.move(900, 350, { steps: 5 }); await pg.mouse.up(); await pg.waitForTimeout(100); s = await S();
  ok('a drag on the map changes nothing', s.shown.join() === 'caveCollapsible' && !(await rest()), s);
  await pg.evaluate(() => window._rail.open('#processCollapsible')); await pg.waitForTimeout(50);
  await pg.mouse.click(800, 450); await pg.waitForTimeout(100); s = await S();
  ok('Process stays open, and the strip with it', s.shown.join() === 'processCollapsible' && !(await rest()), s);
  await pg.click('#rail-process').catch(() => pg.evaluate(() => document.getElementById('processCollapsible').classList.remove('show'))); await pg.waitForTimeout(50);
  await pg.evaluate(() => window._railRest.set(false)); await pg.evaluate(() => window._rail.open('#caveCollapsible'));
  await pg.mouse.click(800, 450); await pg.waitForTimeout(100); s = await S();
  ok('setting off again: the click closes the panel, the strip stays', s.shown.length === 0 && !(await rest()), s);
  ok('no page errors', errs.length === 0, errs);
  await b.close(); srv.close(); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
