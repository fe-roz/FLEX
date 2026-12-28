// Away from the Mac that hosts the app, requests get no answer at all instead of failing at once.
// Going back and forth between the map list and a map must not wait for one.
'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { MAP_ZIPS, tempFolder, buildApp, serve, serveSilence, openPhone, openApp, importZip } = require('./helpers');

let phone, page, silence;

before(async () => {
  const profile = tempFolder();
  const server = await serve(buildApp(tempFolder()));
  phone = await openPhone(profile);
  await importZip(await openApp(phone, server.url), MAP_ZIPS.small);
  await phone.close();
  await server.stop();
  silence = await serveSilence(server.port);
  phone = await openPhone(profile);
  page = await openApp(phone, server.url);
});
after(async () => { await phone.close(); await silence.stop(); });

test('the list comes back every time a map is closed, and can still import', async () => {
  for (let visit = 1; visit <= 3; visit++) {
    await page.click('.map a');
    await page.waitForFunction(() => {
      try { return Boolean(terrainGroup && terrainTexSat); } catch { return false; }   // still loading
    });
    await page.waitForTimeout(1500);   // the phone starts its update check shortly after a page opens
    if (visit === 1) await page.click('#help-close');
    await page.click('text=‹ Maps');
    await page.waitForSelector('.map', { timeout: 5000 });
  }
  await page.waitForFunction(() => !document.getElementById('import').disabled);
  assert.match(await page.textContent('#status'), /^Ready/);
});
