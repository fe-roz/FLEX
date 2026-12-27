// Underground: the server is switched off, the app is closed and reopened, and maps must still work.
'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { MAP_ZIPS, PLACE, tempFolder, buildApp, serve, openPhone, openApp, importZip } = require('./helpers');

let phone, page, url;
const profile = tempFolder();
const problems = [];

/** Closes the app completely and opens it again. */
async function restart() {
  if (phone) await phone.close();
  phone = await openPhone(profile);
  page = await openApp(phone, url);
  page.on('pageerror', error => problems.push(error.message));
}
async function openMapNamed(name) {
  await page.goto(url);
  await page.click(`.map a:has-text("${name}")`);
  await page.waitForFunction(() => {
    try { return Boolean(terrainGroup && terrainTexSat); } catch { return false; }   // still loading
  });
}

before(async () => {
  const server = await serve(buildApp(tempFolder()));
  url = server.url;
  await restart();
  await importZip(page, MAP_ZIPS.small);
  await importZip(page, MAP_ZIPS.tiled, 'Tiled Ridge is ready');
  await server.stop();
  await assert.rejects(fetch(url), 'the server is really off');
  await restart();
});
after(() => phone.close());

test('the map list opens', async () => {
  assert.deepEqual((await page.locator('.map strong').allTextContents()).sort(), ['Cave Ridge', 'Tiled Ridge']);
});

test('terrain, imagery, cave walls, surveys and documents all load', async () => {
  await openMapNamed('Cave Ridge');
  await page.waitForFunction(() => Boolean(passageMesh && ffExp));
  const map = await page.evaluate(async () => {
    const pageHash = ffExp.pages[0].h;
    return {
      surveys: CAVES_DATA.surveys.length,
      documents: ffExp.entries.length,
      documentPage: (await fetch(await ffBlobUrl(pageHash, 'jpg'))).ok,
      imagery: terrainTexSat.image.width,
    };
  });
  assert.ok(map.surveys >= 2 && map.documents > 0 && map.documentPage && map.imagery > 0, JSON.stringify(map));
});

test('something is actually drawn on screen', async () => {
  await openMapNamed('Cave Ridge');
  const colours = await page.evaluate(() => {
    renderer.render(scene, camera);
    const gl = renderer.getContext(), { width, height } = gl.canvas, pixel = new Uint8Array(4), seen = new Set();
    for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
      gl.readPixels(width * i / 20, height * j / 20, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      seen.add(pixel.join());
    }
    return seen.size;
  });
  assert.ok(colours > 10, `${colours} colours`);
});

test('a big tiled map loads every tile, at a size iOS can hold', async () => {
  await openMapNamed('Tiled Ridge');
  const tiles = await page.evaluate(() => META.texture_tiles.cols * META.texture_tiles.rows);
  assert.ok(tiles > 1);
  await page.waitForFunction(count => TT.sat.size === count && TT.hs.size === count, tiles);
  assert.equal(await page.evaluate(() => TT.failed), false);
  assert.ok(await page.evaluate(() => _maxTexSize) < 4096);
});

test('GPS puts the marker at the right place', async () => {
  await openMapNamed('Cave Ridge');
  await page.evaluate(() => startGps());
  await page.waitForFunction(() => Boolean(gpsMarker));
  assert.match(await page.textContent('#gps-badge'), new RegExp(`${PLACE.latitude}`));
  const offCentre = await page.evaluate(() => Math.hypot(gpsScenePos.x, gpsScenePos.y));
  assert.ok(offCentre < 5, `${offCentre} m from the map centre`);
});

test('the compass asks permission and follows the iPhone heading', async () => {
  await openMapNamed('Cave Ridge');
  const result = await page.evaluate(async () => {
    let asked = 0;
    window.DeviceOrientationEvent = { requestPermission: async () => { asked++; return 'granted'; } };
    startCompass();
    await new Promise(resolve => setTimeout(resolve, 50));
    window.dispatchEvent(Object.assign(new Event('deviceorientation'), { webkitCompassHeading: 90, alpha: 10 }));
    return { asked, heading: compassRaw };
  });
  assert.deepEqual(result, { asked: 1, heading: 90 });
});

test('files go to the share sheet, and download if sharing fails', async () => {
  await openMapNamed('Cave Ridge');
  const share = failure => page.evaluate(async errorName => {
    const shared = [], downloads = [];
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
      if (errorName) throw new DOMException('no', errorName);
      shared.push(files[0].name);
    } });
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    try { await saveBlob('track.gpx', new Blob(['x'], { type: 'application/gpx+xml' })); }
    finally { HTMLAnchorElement.prototype.click = click; }
    return { shared, downloads };
  }, failure);
  assert.deepEqual(await share(null), { shared: ['track.gpx'], downloads: [] });
  assert.deepEqual(await share('AbortError'), { shared: [], downloads: [] }, 'closing the sheet is not an error');
  assert.deepEqual(await share('NotAllowedError'), { shared: [], downloads: ['track.gpx'] });
});

test('what people add survives closing the app', async () => {
  await openMapNamed('Cave Ridge');
  await page.evaluate(async () => {
    localStorage.setItem('flexfield_author', 'Tester');
    await ffHostIdb.append('p-test', { id: 'd.1', op: 'note', text: 'tight squeeze' });
  });
  await restart();
  await openMapNamed('Cave Ridge');
  const [note] = await page.evaluate(() => ffHostIdb.read('p-test'));
  assert.equal(note.text, 'tight squeeze');
  assert.equal(await page.evaluate(() => ffWho()), 'Tester');
});

test('closing the help card uncovers the Maps link, which goes back to the list', async () => {
  await openMapNamed('Cave Ridge');
  await page.click('#help-close');
  await page.click('text=‹ Maps', { timeout: 3000 });
  await page.waitForSelector('.map');
});

test('no page had a script error', () => assert.deepEqual(problems, []));
