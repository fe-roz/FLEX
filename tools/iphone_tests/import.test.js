// The map list: importing, refusing bad zips, replacing, deleting, and updating the app.
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { MAP_ZIPS, tempFolder, makeZip, buildApp, serve, openPhone, openApp, importZip, waitForStatus } = require('./helpers');

let server, phone, page, appFolder;
before(async () => { appFolder = buildApp(tempFolder()); server = await serve(appFolder); });
after(() => server.stop());
beforeEach(async () => { phone = await openPhone(tempFolder()); page = await openApp(phone, server.url); });
afterEach(() => phone.close());

const mapNames = () => page.locator('.map strong').allTextContents();
const storedFiles = () => page.evaluate(async () => {
  const requests = await (await caches.open('flex-maps')).keys();
  return requests.map(request => request.url.split('/').pop()).sort();
});
const answerDialogs = accept => page.on('dialog', dialog => (accept ? dialog.accept() : dialog.dismiss()));

test('a full export is stored complete, without the desktop viewer', async () => {
  await importZip(page, MAP_ZIPS.small);
  assert.deepEqual(await mapNames(), ['Cave Ridge']);
  const files = await storedFiles();
  for (const name of ['terrain.glb', 'caves.json', 'tex_sat.jpg', 'walls.bin', 'docs.json', 'manifest.json', 'map.json']) {
    assert.ok(files.includes(name), name);
  }
  assert.ok(files.some(name => /^docs_[0-9a-f]{64}\.jpg$/.test(name)), 'document pages');
  assert.ok(!files.some(name => name === 'viewer.html' || name.endsWith('.js')));
});

const REFUSED = {
  'a file that is not a zip': [Buffer.from('hello'), 'not a zip'],
  'a zip of something else': [makeZip({ 'photo.jpg': 'x' }), 'not a full FLEX map export'],
  'an export from before data files existed': [makeZip({ 'viewer.html': 'x' }), 'older version of FLEX'],
  'an update-only zip': [makeZip({ 'update.json': '{}', 'terrain.glb': 'x', 'caves.json': '{}' }), 'only holds changes'],
  'a map with unreadable survey data': [makeZip({ 'terrain.glb': 'x', 'caves.json': '{broken' }), 'Import failed'],
};
test('bad zips are refused with a reason and leave nothing behind', async () => {
  for (const [what, [zip, reason]] of Object.entries(REFUSED)) {
    await importZip(page, zip, reason);
    assert.deepEqual(await storedFiles(), [], what);
  }
  await importZip(page, MAP_ZIPS.small);       // and a good one still works afterwards
  assert.deepEqual(await mapNames(), ['Cave Ridge']);
});

test('a map the phone silently fails to save is never called ready', async () => {
  await page.evaluate(() => {
    const put = Cache.prototype.put;
    Cache.prototype.put = function (url, response) { return url.endsWith('walls.bin') ? undefined : put.call(this, url, response); };
  });
  await importZip(page, MAP_ZIPS.small, 'did not save walls.bin');
  assert.deepEqual(await mapNames(), []);
  assert.deepEqual(await storedFiles(), []);
});

test('running out of space is explained and leaves nothing behind', async () => {
  await page.evaluate(() => {
    const put = Cache.prototype.put;
    Cache.prototype.put = function (url, response) {
      if (url.endsWith('walls.bin')) throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, url, response);
    };
  });
  await importZip(page, MAP_ZIPS.small, 'not enough free space');
  assert.deepEqual(await storedFiles(), []);
});

test('importing a map again replaces it when asked', async () => {
  answerDialogs(true);
  await importZip(page, MAP_ZIPS.small);
  const before = await storedFiles();
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await importZip(page, MAP_ZIPS.small);
  assert.deepEqual(await mapNames(), ['Cave Ridge']);
  assert.deepEqual(await storedFiles(), before);
});

test('importing a map again keeps both when declined', async () => {
  answerDialogs(false);
  await importZip(page, MAP_ZIPS.small);
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await importZip(page, MAP_ZIPS.small);
  assert.deepEqual(await mapNames(), ['Cave Ridge', 'Cave Ridge']);
});

test('deleting asks first, then removes every file', async () => {
  await importZip(page, MAP_ZIPS.small);
  page.once('dialog', dialog => dialog.dismiss());
  await page.click('.map button');
  assert.deepEqual(await mapNames(), ['Cave Ridge']);
  page.once('dialog', dialog => dialog.accept());
  await page.click('.map button');
  await page.waitForSelector('text=No maps yet');
  assert.deepEqual(await storedFiles(), []);
});

test('Safari is told to add the app to the Home Screen; the installed app is not', async () => {
  assert.ok(await page.isVisible('#install'));
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await page.reload();
  await waitForStatus(page, 'Ready');
  assert.ok(await page.isHidden('#install'));
});

test('an app update keeps the maps and clears the old app files', async () => {
  await importZip(page, MAP_ZIPS.small);
  const worker = path.join(appFolder, 'sw.js'), original = fs.readFileSync(worker, 'utf8');
  try {
    fs.writeFileSync(worker, original.replace(/const BUILD = '\w+'/, "const BUILD = 'newer'"));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForFunction(async () => (await caches.keys()).sort().join() === 'flex-app-newer,flex-maps');
  } finally { fs.writeFileSync(worker, original); }
  await page.reload();
  await page.waitForSelector('.map');
  assert.deepEqual(await mapNames(), ['Cave Ridge']);
});
