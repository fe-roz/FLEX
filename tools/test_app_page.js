// The whole desktop app in a real browser: it starts without errors, takes a survey, and is as you left it after a
// reload. Runs on a copy of FLEX in a temp folder with a made-up cave. No internet: other sites are blocked.
// Needs node_modules/cesium and PotreeCopied/build (tools/ci/README.md).   node tools/test_app_page.js
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');
const { ROOT, startFlexCopy } = require('./flex_copy');

const CESIUM = path.join(ROOT, 'node_modules', 'cesium', 'Build', 'Cesium'), POTREE = path.join(ROOT, 'PotreeCopied', 'build');
const missing = [CESIUM, POTREE].filter(folder => !fs.existsSync(folder));
if (missing.length) {
  console.log('SKIPPED: not here: ' + missing.join(', '));
  process.exit(process.env.CI ? 1 : 0);
}

const SURVEY = ['Z 0 60 0 60 -8 0', 'SCAVE RIDGE', 'NA D 7 15 1994 C main line', 'M 0 0 0 SA1 P 1 2 3 4 I 0', 'D 30 0 0 SA2 P 1 1 1 1 I 30',
  'D 60 0 -5 SA3 P 1 1 1 1 I 60', 'D 60 30 -8 SA4 P 1 1 1 1 I 90', 'X 0 60 0 30 -8 0'].join('\r\n');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };

let flex, browser, page;
const errors = [];

/** Cesium comes from node_modules, and every other site is off. */
function answerForOtherSites(route) {
  const address = new URL(route.request().url()), headers = { 'Access-Control-Allow-Origin': '*' };
  const [, file] = address.pathname.match(/\/Build\/Cesium\/(.+)/) || [];
  if (file && fs.existsSync(path.join(CESIUM, file))) {
    return route.fulfill({ path: path.join(CESIUM, file), headers, contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  }
  if (address.hostname === 'esm.sh') return route.fulfill({ body: 'export const meanSeaLevel = () => 0;', headers, contentType: 'text/javascript' });
  return route.abort();
}

const started = () => page.waitForFunction(() => window.cesiumViewer && window.potreeViewer && window._ws && window._sessionSave, null, { timeout: 60000 });
const reload = async () => { await page.reload(); await started(); };

before(async () => {
  flex = await startFlexCopy();
  fs.cpSync(POTREE, path.join(flex.folder, 'PotreeCopied', 'build'), { recursive: true });
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.route(address => address.hostname !== '127.0.0.1', answerForOtherSites);
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.stack));
  await Promise.all([page.waitForResponse('**/flex.js'), page.goto(flex.url + '/index.html')]);
  await started();
});
after(async () => { await browser?.close(); flex?.stop(); });

test('the app starts without errors', () => assert.deepEqual(errors, []));

test('importing a survey: it asks for what is missing, then puts the cave where you said', async () => {
  await page.evaluate(() => window._importCavePLT());
  await page.setInputFiles('#cwiz-file-input', { name: 'Cave Ridge.plt', mimeType: 'text/plain', buffer: Buffer.from(SURVEY) });
  await page.getByText('4 stations').waitFor();
  await page.check('#cwiz-radio-anchor');
  await page.fill('#cwiz-anc-lat', '95');
  await page.fill('#cwiz-anc-lon', '-100.5678');
  await page.click('#cwiz-load');
  assert.match(await page.textContent('#cwiz-error'), /valid latitude/);

  await page.fill('#cwiz-anc-lat', '45.1234');
  await page.fill('#cwiz-anc-elev', '500');
  await page.click('#cwiz-load');
  assert.match(await page.textContent('#cwiz-error'), /select a survey station/);
  assert.deepEqual(await page.evaluate(() => window._ws.caves()), [], 'nothing is loaded until it is all there');

  await page.selectOption('#cwiz-station-select', { index: 1 });
  await page.click('#cwiz-load');
  await page.waitForFunction(() => window._ws.caves().length === 1);
  const [cave] = await page.evaluate(() => window._ws.caves());
  assert.equal(cave.name, 'Cave Ridge');
  assert.deepEqual([cave.georef.mode, cave.georef.lat, cave.georef.lon, cave.georef.elev], ['anchor', 45.1234, -100.5678, 500]);
});

test('after a reload the view and the imported cave are still there', async () => {
  const camera = () => page.evaluate(() => {
    const { longitude, latitude, height } = window.cesiumViewer.camera.positionCartographic;
    return { lon: longitude * 180 / Math.PI, lat: latitude * 180 / Math.PI, height };
  });
  await page.evaluate(() => {
    window.cesiumViewer.camera.cancelFlight();
    window.cesiumViewer.camera.setView({ destination: window.Cesium.Cartesian3.fromDegrees(-100.57, 45.12, 3000) });
    window._sessionSave();
  });
  await reload();
  const now = await camera();
  assert.ok(Math.abs(now.lon + 100.57) < 1e-3 && Math.abs(now.lat - 45.12) < 1e-3 && Math.abs(now.height - 3000) < 5, JSON.stringify(now));
  assert.deepEqual(await page.evaluate(() => window._ws.recents().map(cave => cave.name)), ['Cave Ridge']);
  assert.equal(await page.evaluate(() => window._ws.recentText('Cave Ridge')), SURVEY);
});

test('a damaged saved session does not keep the app from starting', async () => {
  // Written as the page opens: the page saves a good one when it closes.
  await page.addInitScript(() => localStorage.setItem('flex_session_v1', '{"schemaVersion":3,"camera":'));
  await reload();
  assert.deepEqual(errors, []);
});
