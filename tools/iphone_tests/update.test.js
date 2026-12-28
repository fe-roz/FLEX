// "Get latest version": the new app is downloaded and shown without closing the app, and maps stay.
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const { MAP_ZIPS, tempFolder, buildApp, serve, serveSilence, openPhone, openApp, importZip, waitForStatus } = require('./helpers');

let phone, page, server, app;
const states = [];
const button = async () => [await page.getAttribute('#update', 'data-state'), await page.textContent('#update')];
const screenshot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); };
const shownBuild = () => page.evaluate(() => document.getElementById('version').dataset.build);

/** Publishes a changed app the way a real build does: another build id, and another map list page. */
function publish(build) {
  const [, old] = /const BUILD = '(\w+)'/.exec(fs.readFileSync(path.join(app, 'sw.js'), 'utf8'));
  for (const file of ['sw.js', 'index.html']) {
    const target = path.join(app, file);
    fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replaceAll(old, build));
  }
}

before(async () => {
  app = buildApp(tempFolder());
  server = await serve(app);
  phone = await openPhone(tempFolder());
  page = await openApp(phone, server.url);
  await importZip(page, MAP_ZIPS.small);
});
after(async () => { await phone.close(); await server.stop(); });

test('says so when there is nothing newer', async () => {
  await page.click('#update');
  await waitForStatus(page, 'already have the latest');
  assert.deepEqual(await button(), ['latest', '✓ Latest version']);
  assert.equal(await page.isEnabled('#update'), true);
});

test('one tap gets the new version, shows each step, and keeps the maps', async () => {
  publish('aaaabbbbcccc');
  await page.exposeFunction('sawState', state => states.push(state));
  await page.evaluate(() => new MutationObserver(() => window.sawState(document.getElementById('update').dataset.state))
    .observe(document.getElementById('update'), { attributeFilter: ['data-state'] }));
  await page.click('#update');
  await page.waitForSelector('#update[data-state=downloading]');
  await screenshot('downloading');
  await page.waitForFunction(() => document.getElementById('version').dataset.build === 'aaaabbbbcccc');
  await waitForStatus(page, 'Updated to v');
  assert.deepEqual(states, ['checking', 'downloading']);
  assert.deepEqual(await button(), ['latest', '✓ Latest version']);
  await page.waitForSelector('.map');
  await screenshot('latest');
});

test('works when the phone already fetched the new version in the background', async () => {
  publish('ddddeeeeffff');
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.waitForFunction(async () => (await caches.keys()).filter(name => name.startsWith('flex-app-')).join() === 'flex-app-ddddeeeeffff');
  assert.equal(await shownBuild(), 'aaaabbbbcccc', 'the open page is still the old one');
  await page.click('#update');
  await page.waitForFunction(() => document.getElementById('version').dataset.build === 'ddddeeeeffff');
});

test('something else at that address is not mistaken for the app', async () => {
  await waitForStatus(page, 'Ready');
  const script = path.join(app, 'sw.js'), original = fs.readFileSync(script);
  fs.writeFileSync(script, 'hello');
  await page.click('#update');
  await waitForStatus(page, 'not hosting FLEX Field');
  fs.writeFileSync(script, original);
});

test('a phone without any connection is told to join the wifi', async () => {
  await phone.setOffline(true);
  await page.click('#update');
  await waitForStatus(page, 'no connection');
  assert.deepEqual(await button(), ['failed', 'Try again']);
  await phone.setOffline(false);
});

test('a Mac that is not hosting: the message says what to check', async () => {
  await server.stop();
  await page.click('#update');
  await waitForStatus(page, 'Could not reach localhost');
  assert.match(await page.textContent('#status'), /same wifi[^]*hosting/);
  assert.match(await page.getAttribute('#status', 'class'), /error/);
  await screenshot('failed');
});

test('a Mac that never answers gives the same message, and the app keeps working', async () => {
  const silence = await serveSilence(server.port);
  await page.click('#update');
  await waitForStatus(page, 'Looking for');
  await waitForStatus(page, 'Could not reach');
  assert.deepEqual(await button(), ['failed', 'Try again']);
  assert.equal(await page.isEnabled('#import'), true);
  assert.equal(await page.locator('.map').count(), 1);
  await silence.stop();
});
