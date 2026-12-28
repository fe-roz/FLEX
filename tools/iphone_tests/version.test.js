// The version in the corner of the map list: the shared FLEX Field number, then a code that changes with the files.
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test, after } = require('node:test');
const { ROOT, tempFolder, buildApp, serve, openPhone, openApp } = require('./helpers');

let phone, server;
after(async () => { if (phone) await phone.close(); if (server) await server.stop(); });

test('the map list shows the version at the top right', async () => {
  const app = buildApp(tempFolder());
  const gradle = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle.kts'), 'utf8');
  const [, number] = /versionName\s*=\s*"([^"]+)"/.exec(gradle);
  const [, build] = /const BUILD = '(\w+)'/.exec(fs.readFileSync(path.join(app, 'sw.js'), 'utf8'));

  server = await serve(app);
  phone = await openPhone(tempFolder());
  const page = await openApp(phone, server.url);
  assert.equal(await page.textContent('#version'), `v${number} · ${build.slice(0, 4)}`);

  const box = await page.locator('#version').boundingBox(), screen = page.viewportSize();
  assert.ok(box.y < 60 && box.x > screen.width / 2 && box.x + box.width <= screen.width, JSON.stringify(box));
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
});
