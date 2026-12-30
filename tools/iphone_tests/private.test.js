// Pins and private things in the iPhone app. What is tested: tools/phone_private_things.js, for both apps.
'use strict';
const { MAP_ZIPS, tempFolder, buildApp, serve, openPhone, openApp, importZip } = require('./helpers');

require('../phone_private_things')(async () => {
  const server = await serve(buildApp(tempFolder()));
  const phone = await openPhone(tempFolder());
  const page = await openApp(phone, server.url);
  await importZip(page, MAP_ZIPS.small);
  await page.click('.map a');
  return { page, close: async () => { await phone.close(); await server.stop(); } };
});
