// Browser check of Review leads in the real page (index.html) with a made-up lead file at a made-up place: opening it
// (with a stand-in for the browser's file picker, so writing back into the opened file is checked too), an answer in
// one click, sureness, a long comment, Next and Back, the words, a failed save that is tried again, closing and going
// on later, a KMZ. With Cesium on this computer the map part is checked as well: the mark is at the LiDAR's height as
// the cloud is drawn (not on the terrain), Below looks up from underground, a lead with no height takes it from the
// (stand-in) cloud, and Z / X / C still belong to the map. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_lead_review.js
//   CESIUM_DIR=<…/node_modules/cesium/Build/Cesium> node tools/browser_menu/check_lead_review.js      with the map part
//       (POTREE_BUILD=<…/PotreeCopied/build> when Potree is built somewhere else)
//   SHOT=panel.png  also saves a picture
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexlr-'));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'library'); process.env.FLEX_PROJECTS_DIR = path.join(T, 'projects');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8747, CES = process.env.CESIUM_DIR;
const lib = require(path.join(ROOT, 'library.js')), leads = require(path.join(ROOT, 'lead_reviews.js'))({ root: path.join(T, 'lead-reviews') });
const { chromium } = require('playwright');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', wasm: 'application/wasm', jpg: 'image/jpeg' };
let down = false;
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/api/lib/')) return lib.handle(q, r, u.pathname.slice(9), Object.fromEntries(u.searchParams));
  if (u.pathname.startsWith('/api/leads/')) { if (down && q.method === 'POST') { r.writeHead(500, { 'Content-Type': 'application/json' }); return r.end('{"error":"disk full"}'); } return leads.handle(q, r, u.pathname.slice(11), Object.fromEntries(u.searchParams)); }
  if (u.pathname.startsWith('/api/')) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{"error":"not here"}'); }
  const BUILT = process.env.POTREE_BUILD && u.pathname.startsWith('/PotreeCopied/build/') ? path.join(process.env.POTREE_BUILD, decodeURIComponent(u.pathname.slice(20))) : null;
  let f = BUILT || path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
  if (u.pathname === '/Tokens.js') f = path.join(ROOT, 'Tokens.js.example');                       // no keys needed, none used
  if (!BUILT && !f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(u.pathname === '/' ? 'x.html' : u.pathname).slice(1)] || 'application/octet-stream' }); r.end(u.pathname === '/flex.js' ? flat(b) : b); });
}).listen(PORT, '127.0.0.1');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };

const F = (n, dx, dy, o) => ({ type: 'Feature', id: 'made-up-' + n, geometry: { type: 'Point', coordinates: [20 + dx, 10 + dy] }, properties: Object.assign({ id: 'made-up-' + n, name: 'C00' + n, group: n < 4 ? 'C group 01, 3 leads' : 'C group 02, 2 leads', rank: n, score: 1 - n / 10, why: 'Made-up reason: 4 low noise returns 6 m under the ground, seen by 2 flight lines' }, o) });
const file = JSON.stringify({ type: 'FeatureCollection', flex_leads: { version: 1, name: 'Sample round', vertical_datum: 'NAVD88 (EPSG:5703)' }, features: [
  F(1, 0, 0, { ground_elev_m: 500, feature_elev_m: 488, guess: 'pit', guess_sure: 'medium', was: 'B012', setting_guess: 'cliff_middle', slope_deg: 72 }), F(2, 0.0003, 0.0001, { ground_elev_m: 505, feature_elev_m: 501, guess: 'noise', guess_sure: 'high' }),
  F(3, 0.0006, 0, { guess: null }), F(4, 0.004, 0.003, { ground_elev_m: 520 }), F(5, 0.0045, 0.003, {})] });
const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Old list</name><Placemark><name>D001</name><description>My notes: \n\nwhy\nscore 0.4\nid k1</description><Point><coordinates>20,10,0</coordinates></Point></Placemark></Document></kml>`;

// The world terrain needs a key and the internet: a flat globe instead.
const flat = b => Buffer.from(b.toString('utf8').replace('await Cesium.createWorldTerrainAsync()', 'new Cesium.EllipsoidTerrainProvider()'));
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), ctx = await b.newContext({ viewport: CES ? { width: 1000, height: 700 } : { width: 1400, height: 900 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 }), p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => {
    const u = r.request().url(), m = /cesium\.com\/downloads\/cesiumjs\/releases\/[^/]+\/Build\/Cesium\/([^?]+)/.exec(u);
    if (CES && m && fs.existsSync(path.join(CES, m[1]))) return r.fulfill({ body: fs.readFileSync(path.join(CES, m[1])), contentType: TYPES[path.extname(m[1]).slice(1)] || 'application/octet-stream', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (/bucket\.css/.test(u)) return r.fulfill({ body: 'html, body, #cesiumContainer { width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }', contentType: 'text/css' });   // without it the map is 0 px high
    if (/egm96/.test(u)) return r.fulfill({ body: 'export const meanSeaLevel = () => -30;', contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' } });
    return r.abort();
  });
  const boot = async () => {
    await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window._pj && window._pj.ready && window._leadReview, null, { timeout: 30000 });
    if (CES) await p.waitForFunction(() => window.cesiumViewer && window._pcFrame && window.potreeViewer, null, { timeout: 30000 });
  };
  // without a graphics card a frame takes long: the map draws once a second until the map part needs it
  if (CES) await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window._idle = true; window.requestAnimationFrame = f => window._idle ? setTimeout(() => raf(f), 1000) : raf(f); });
  await p.addInitScript(() => { if (!localStorage.getItem('flex.author')) localStorage.setItem('flex.author', 'Tester'); });
  await boot();
  await p.evaluate(t => {
    window._disk = { text: t, m: 1, writes: 0 };
    const h = { name: 'sample.geojson', getFile: async () => ({ name: 'sample.geojson', lastModified: window._disk.m, arrayBuffer: async () => new TextEncoder().encode(window._disk.text).buffer }), requestPermission: async () => 'granted',
      createWritable: async () => { let d; return { write: async x => { d = x; }, close: async () => { window._disk.text = d; window._disk.m++; window._disk.writes++; } }; } };
    window.showOpenFilePicker = async () => [h];
  }, file);
  await p.$eval('[data-target="#leadsCollapsible"]', e => e.click());
  await p.waitForSelector('#pj-leads-panel button:has-text("Open a lead file…")', { state: 'attached' });
  await p.$eval('#pj-leads-panel .primary', e => e.click());               // (without the web's stylesheets the minimap lies over it)
  await p.waitForSelector('#lead-review');
  const txt = s => p.textContent('#lead-review ' + s), disk = () => p.evaluate(() => JSON.parse(window._disk.text).features.map(f => f.properties));
  ok('opens at the first lead, nothing looked at', /C001/.test(await txt('.lr-name')) && /0 of 5 looked at/.test(await txt('.lr-n')) && /Sample round/.test(await txt('.lr-head')));
  ok('the guess, the reason, its old name', /Guess in the file: Real pit \(medium confidence\)/.test(await txt('.lr-guess')) && /4 low noise returns/.test(await txt('.lr-why')) && /was B012/.test(await p.$eval('#lead-review .lr-body > .lr-sub', e => e.textContent)));
  ok('the height, against the ground, with its datum', /488\.0 m, 12\.0 m below the ground · NAVD88/.test(await txt('.lr-h')), await txt('.lr-h'));
  ok('fourteen words to click, in five groups', (await p.$$('#lead-review [data-kind]')).length === 14 && (await p.$$('#lead-review .lr-side > span')).length === 5);

  await p.click('#lead-review [data-kind="block_crack"]'); await p.click('#lead-review [data-sure="4"]');
  ok('where it sits: the guess is only a guess', await p.getAttribute('#lead-review [data-setting="cliff_middle"]', 'class') === 'guess' && /slope 72°/.test(await txt('.lr-slope')));
  await p.click('#lead-review [data-setting="cliff_bottom"]');
  const long = 'Long words about it. ' + 'More of them. '.repeat(40);
  await p.fill('#lead-review .lr-c', long);
  await p.click('#lead-review .lr-next');                       // straight on, without leaving the box first
  ok('Next goes on', /C002/.test(await txt('.lr-name')) && /1 of 5 looked at/.test(await txt('.lr-n')) && await p.inputValue('#lead-review .lr-c') === '');
  await p.waitForFunction(() => /also in the file/.test(document.querySelector('.lr-status').textContent) && window._disk.writes > 0 && /review_comment/.test(window._disk.text));
  let d = await disk();
  ok('the opened file has the answer, whole', d[0].review_kind === 'block_crack' && d[0].review_sure === 4 && d[0].review_setting === 'cliff_bottom' && d[0].setting_guess === 'cliff_middle' && d[0].review_comment === long.trim() && d[0].review_by === 'Tester' && d[0].why && !('review_at' in d[1]), d[0]);
  await p.click('#lead-review .lr-agree'); ok('Agree says the guess', await p.getAttribute('#lead-review [data-kind="noise"]', 'aria-pressed') === 'true');
  await p.click('#lead-review [data-kind="noise"]'); ok('a second click takes it back: not looked at', /1 of 5 looked at/.test(await txt('.lr-n')));
  await p.click('#lead-review .lr-prev'); ok('Back: the lead before, with what was said', /C001/.test(await txt('.lr-name')) && await p.inputValue('#lead-review .lr-c') === long.trim());

  // saving fails, then works again
  down = true; await p.click('#lead-review [data-sure="5"]');
  await p.waitForSelector('#lead-review .lr-status.bad'); ok('a failed save says so and is not lost', /Not saved \(disk full\)/.test(await txt('.lr-status')));
  down = false; await p.waitForFunction(() => /^Saved/.test(document.querySelector('.lr-status').textContent), null, { timeout: 10000 });
  ok('…and goes through when it can', leads.list().length === 1 && await p.evaluate(() => fetch('/api/leads/open?id=' + window._leadReview.state().id).then(r => r.json()).then(j => j.reviews['made-up-1'].sure)) === 5);

  // the list and the words
  await p.click('#lead-review .lr-name'); ok('the list: folders and leads not looked at', (await p.$$('#lead-review .lr-item')).length === 4 && /C group 02/.test(await txt('.lr-rows')));
  if (process.env.SHOT) await p.click('#lead-review .lr-name');
  await p.click('#lead-review .lr-foot button:has-text("Edit words…")');
  await p.fill('.lr-words .lr-w:nth-of-type(9) input >> nth=0', 'Stray returns'); await p.click('.lr-words button:has-text("Add one")');
  await p.fill('.lr-words .lr-w >> nth=-1 >> input >> nth=0', 'Old road cut'); await p.click('.pj-modal button:has-text("Save")');
  await p.waitForSelector('#lead-review [data-kind="old_road_cut"]');
  ok('the words: one reworded (its key stays), one added', /Stray returns/.test(await p.textContent('#lead-review [data-kind="noise"]')));
  // typing in the comment is not a map key
  const pts = () => p.evaluate(() => (window.cesiumViewer ? window.cesiumViewer.entities.values.length : 0));
  const n0 = await pts(); await p.focus('#lead-review .lr-c'); await p.keyboard.type('zxc'); ok('typing Z X C in the comment places no point', await pts() === n0);
  await p.keyboard.press('Escape');

  if (CES) {
    const at = () => p.evaluate(() => { const S = window._leadReview.state(), l = S.by.get(S.cur), c = Cesium.Cartographic.fromCartesian(window._leadReview.spot(l).pos), k = window.cesiumViewer.camera.positionCartographic; return { h: c.height, cam: k.height, pitch: window.cesiumViewer.camera.pitch * 57.2958, dz: window._pcFrame.heightShift(l.lon, l.lat).dz }; });
    const still = async () => { await p.evaluate(() => new Promise(done => { window._idle = false; const v = window.cesiumViewer; let n = 0; const off = v.scene.postRender.addEventListener(() => { if (!v.scene.tweens.length && ++n > 3) { off(); window._idle = true; done(); } }); })); };   // flown there, and drawn
    await still();
    let q = await at(); ok('the mark is at the LiDAR height as the cloud is drawn, not on the terrain', Math.abs(q.h - (488 + q.dz)) < 0.05 && q.dz === -32, q);
    await p.click('#lead-review [data-view="below"]'); await still(); q = await at();
    ok('Below: under it, looking up', q.cam < q.h - 10 && q.pitch > 20, q);
    await p.click('#lead-review [data-view="side"]'); await still(); q = await at();
    ok('Side: level with it', Math.abs(q.cam - q.h) < 5 && Math.abs(q.pitch) < 6, q);
    ok('nothing of ours lies on the feature', await p.evaluate(() => { const o = document.querySelector('.lr-dot.cur').getBoundingClientRect(), c = [o.left, o.top]; return [...document.querySelectorAll('.lr-dot.cur *')].every(e => { const r = e.getBoundingClientRect(); return r.left > c[0] + 20 || r.bottom < c[1] - 20; }); }));
    const ring = await p.$eval('.lr-dot.cur', e => { const r = e.getBoundingClientRect(); return [r.left, r.top]; });
    ok('its place is in the middle of the view', Math.abs(ring[0] - 500) < 40 && Math.abs(ring[1] - 350) < 40, ring);
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
    ok('the lead beside it is marked too (the others are out of view)', (await p.$$('.lr-dot')).length === 2);
    await p.evaluate(() => { document.activeElement.blur(); }); await p.keyboard.press('z'); ok('Z still places a point at the camera', await pts() === n0 + 1);
    // a lead with no height: from the cloud there
    await p.evaluate(() => { const F = window._pcFrame, o = F.heightShift; F.heightShift = (a, b) => Object.assign(o(a, b), { cloud: { name: 'Stand-in cloud' } }); window._entranceHeights.read = async () => [{ n: 5, z: [470, 470.2, 470.4, 461, 460], cls: [2, 2, 2, 7, 1] }]; window._leadReview.go('made-up-3'); });
    ok('no height in the file: says so', /No height in the file/.test(await txt('.lr-h')));
    await p.waitForFunction(() => /from the loaded LiDAR/.test(document.querySelector('.lr-h').textContent));
    ok('…then the LiDAR\'s, back in its own datum, noise counted', /492\.5 m, 9\.7 m below the ground/.test(await txt('.lr-h')) && /5 returns within 3 m, 2 of them below the ground/.test(await txt('.lr-h')), await txt('.lr-h'));
  }

  // another program changed the file: it is left alone
  await p.evaluate(() => { window._disk.m = 99; window._disk.text = 'theirs'; window._leadReview.answer('made-up-4', { kind: 'sink' }); });
  await p.waitForFunction(() => /not in the file/.test(document.querySelector('.lr-status').textContent));
  ok('a file changed by something else is not written over', await p.evaluate(() => window._disk.text) === 'theirs');
  const seen = await p.evaluate(() => window._leadReview.close().then(() => !document.getElementById('lead-review') && !document.getElementById('lead-review-marks')));
  ok('closes and leaves nothing on the map', seen);

  await boot(); await p.$eval('[data-target="#leadsCollapsible"]', e => e.click());
  await p.waitForSelector('.lr-kept', { state: 'attached' }); await p.$eval('.lr-kept', e => e.click()); await p.waitForSelector('#lead-review');
  ok('after a reload it goes on where it was', /2 of 5 looked at/.test(await txt('.lr-n')) && /Stray returns/.test(await txt('.lr-kinds')), await txt('.lr-n'));
  ok('…with FLEX as the place it is saved', /^Saved in FLEX$/.test(await txt('.lr-status')));

  // a KMZ, and the copy with the answers in it
  const got = await p.evaluate(async t => {
    const z = new JSZip(); z.file('doc.kml', t); z.file('files/a.png', 'picture');
    await window._leadReview.openText(await z.generateAsync({ type: 'uint8array' }), 'old.kmz', null);
    window._leadReview.answer('k1', { kind: 'mine', comment: 'a < b' }); await window._leadReview.flush();
    return window._leadReview.state().name;
  }, kml);
  const [dl] = await Promise.all([p.waitForEvent('download'), (async () => { await p.click('#lead-review button:has-text("Save a copy…")'); await p.click('.pj-modal button:has-text("Same kind")'); })()]);
  const bytes = fs.readFileSync(await dl.path());
  const back = await p.evaluate(async a => { const z = await JSZip.loadAsync(new Uint8Array(a)); return [await z.file('doc.kml').async('string'), await z.file('files/a.png').async('string')]; }, [...bytes]);
  ok('KMZ: the copy has the answers, and the other files in it', got === 'Old list' && dl.suggestedFilename() === 'old reviewed.kmz' && /review_kind"><value>mine/.test(back[0]) && /My notes: Mine: a &lt; b/.test(back[0]) && back[1] === 'picture', back);
  ok('no page errors', !errs.filter(e => !CES ? !/Cesium|Potree|proj4/.test(e) : true).length, errs.slice(0, 5));
  await b.close(); srv.close(); leads.flush(); fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED after ' + pass + ' passed', e.message); process.exit(1); });
