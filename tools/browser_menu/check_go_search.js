// Browser check of the menu shell (G: go-search.js) against the real panels of index.html,
// with a made-up project and stand-ins for Cesium / the project API. Not part of tools/test_*.js: it needs Playwright
// and Chromium (npm i playwright; the cloud and LidarDungeon have them).
//
//   node tools/browser_menu/check_go_search.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8731;
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = p === '/go_search.html' ? path.join(__dirname, 'go_search.html') : path.join(ROOT, p);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await pg.goto('http://localhost:' + PORT + '/go_search.html'); await pg.waitForFunction(() => window.ready, null, { timeout: 15000 });
  await pg.evaluate(() => { window._railRest = { unfold: () => { window.unfolded = (window.unfolded || 0) + 1; } }; });
  await pg.keyboard.press('g');
  ok('G opens', await pg.evaluate(() => G.isOpen()));
  ok('G brings the folded strip back (_railRest.unfold)', await pg.evaluate(() => window.unfolded === 1));
  const cols = () => pg.evaluate(() => [...document.querySelectorAll('#go-search .go-col')].map(c => [...c.querySelectorAll('.go-i')].map(b => b.querySelector('.go-t').textContent + ':' + b.querySelector('.go-l').textContent)));
  let c = await cols();
  ok('empty: panels listed', c[0].length === 14 && c[0].every(x => x.startsWith('Panel:')), c[0]);
  ok('empty: caves listed', c[1].join() === 'Cave:Owl Hollow Cave,Cave:Lantern Sink', c[1]);
  ok('typing g did not land in the box', await pg.inputValue('#go-search input') === '');
  await pg.keyboard.type('incidence');
  c = await cols();
  ok('functions find Incidence Angle', c[0].some(x => /Section:Incidence Angle/.test(x)), c[0].slice(0, 6));
    await pg.keyboard.press('Enter');
  ok('Enter closes', !(await pg.evaluate(() => G.isOpen())));
  await pg.waitForTimeout(150);
  ok('LiDAR panel opened', (await pg.evaluate(() => opened)).includes('#lidarCollapsible'));
  ok('section unfolded', await pg.evaluate(() => { const h = [...document.querySelectorAll('#lidarCollapsible .lp-section-header')].find(x => /Incidence Angle/.test(x.textContent)); return h.nextElementSibling.classList.contains('open'); }));
  // project
  await pg.mouse.click(1200, 800); await pg.keyboard.press('g'); await pg.keyboard.type('b12');
  c = await cols();
  ok('station found', c[1][0] === 'Station:B12', c[1]);
  ok('Project is the column with results', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) === '1');
  await pg.keyboard.press('Enter');
  ok('flew to station', (await pg.evaluate(() => flown)).includes('c1:B12'));
  await pg.keyboard.press('g'); await pg.keyboard.type('rope'); c = await cols();
  ok('lead found by its words', c[1][0] === 'Lead:Tight crawl, needs rope', c[1]);
  await pg.keyboard.press('Escape'); ok('Esc closes', !(await pg.evaluate(() => G.isOpen())));
  // map: coordinates and places
  await pg.keyboard.press('g'); await pg.keyboard.type('14T 500000 5000000'); c = await cols();
  ok('utm parsed', c[2][0] && c[2][0].startsWith('Coordinates:UTM 14T'), c[2]);
  ok('coordinates (local) are chosen by themselves', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) === '2');
  await pg.keyboard.press('Enter');
  const pins = await pg.evaluate(() => pins);
  ok('pin dropped at utm', pins.length === 1 && Math.abs(pins[0][2] + 99) < 0.01 && Math.abs(pins[0][1] - 45.15) < 0.02, pins);
  // nothing typed goes online: words typed (a cave name, function names) make no geocoder call
  await pg.evaluate(() => { window.geoCalls = []; });
  for (const w of ['Lantern Sink', 'route', 'section', 'terrain', 'mount ex']) {
    await pg.keyboard.press('g'); await pg.keyboard.type(w); await pg.waitForTimeout(900);
    if (w === 'Lantern Sink') { await pg.keyboard.press('Enter'); await pg.waitForTimeout(400); }   // Enter in Project, not Map
    else await pg.keyboard.press('Escape');
  }
  ok('no geocoder call while typing', (await pg.evaluate(() => geoCalls)).length === 0, await pg.evaluate(() => geoCalls));
  await pg.keyboard.press('g'); await pg.keyboard.type('mount ex'); c = await cols();
  ok('Map shows the online row', c[2].length === 1 && c[2][0].startsWith('Online:Search places online for'), c[2]);
  ok('the online row is not selected by itself', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) !== '2');
  // Tab stops on every column, empty ones too, so "Tab, Enter" never reaches the online row
  await pg.keyboard.press('Tab');
  ok('one Tab with no matches stops on the empty Project column', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) === '1');
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(400);
  ok('Tab, Enter sends nothing', (await pg.evaluate(() => geoCalls)).length === 0 && await pg.evaluate(() => G.isOpen()), await pg.evaluate(() => geoCalls));
  await pg.keyboard.press('Tab');
  ok('second Tab reaches Map', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) === '2');
  ok('the online row is not chosen on arrival', await pg.evaluate(() => !document.querySelector('#go-search .go-col.cur .go-i.on')));
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(400);
  ok('Tab, Tab, Enter sends nothing', (await pg.evaluate(() => geoCalls)).length === 0, await pg.evaluate(() => geoCalls));
  await pg.keyboard.press('Shift+Tab'); await pg.keyboard.press('Shift+Tab'); await pg.keyboard.press('Shift+Tab');
  ok('Shift+Tab wraps back to Map', await pg.evaluate(() => document.querySelector('#go-search .go-col.cur').dataset.col) === '2');
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(300);
  ok('Shift+Tab, Enter sends nothing', (await pg.evaluate(() => geoCalls)).length === 0, await pg.evaluate(() => geoCalls));
  await pg.keyboard.press('ArrowDown');
  ok('↓ chooses the online row', await pg.evaluate(() => /Search places online/.test((document.querySelector('#go-search .go-col.cur .go-i.on') || {}).textContent || '')));
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(200); c = await cols();
  ok('one geocoder call, only on ↓ Enter in Map', (await pg.evaluate(() => geoCalls)).join('|') === 'mount ex', await pg.evaluate(() => geoCalls));
  ok('place found', c[2][0] === 'Place:Mount Example, California', c[2]);
    await pg.keyboard.press('Enter'); await pg.waitForTimeout(100);
  ok('picking a place drops a pin', (await pg.evaluate(() => pins)).length === 2, await pg.evaluate(() => pins));
  // keys and buttons in functions
  await pg.keyboard.press('g'); await pg.keyboard.type('point camera'); c = await cols();
  ok('Z X C listed as keys at the camera', ['Small', 'Medium', 'Large'].every(s => c[0].some(x => x.startsWith('Key:' + s + ' point at the camera'))), c[0]);
  await pg.keyboard.press('Escape');
  // G while typing in a box does nothing
  await pg.evaluate(() => { const i = document.createElement('input'); i.id = 'tx'; document.body.appendChild(i); });
  await pg.focus('#tx'); await pg.keyboard.press('g');
  ok('G in a text box types g', !(await pg.evaluate(() => G.isOpen())) && await pg.inputValue('#tx') === 'g');
  ok('no page errors', errs.length === 0, errs);
  await b.close(); srv.close();
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
