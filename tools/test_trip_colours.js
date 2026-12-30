// Colour by → Trips and Last seen in FLEX Field, and marking the entrance they are counted from. Made-up map, simulated app.
'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
require('playwright');              // (a browser test: tools/run_tests.js goes by this line)
const { openAndroidMap } = require('./android_simulator');

let phone, page;
const errors = [];
const counted = () => page.waitForFunction(() => { const d = TripColours.data(); return d && d.any && d.doors === JSON.stringify([...stationMap].filter(([, s]) => TripColours.isEntrance(s)).map(([k]) => k).sort()); });
const colourAt = name => page.evaluate(n => { colourMode && applyColourMode(); return stationMap.get('Cave Ridge|' + n)._dispColor; }, name);
const legend = () => page.evaluate(() => document.getElementById('depth-legend').innerText);
const mode = m => page.evaluate(k => { colourMode = k; applyColourMode(); }, m);

before(async () => {
  phone = await openAndroidMap();
  page = phone.page;
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForFunction(() => { try { return terrainGroup && terrainTexSat && stationMap.size && ffReady; } catch { return false; } });
  await page.evaluate(() => {
    ffSetAuthor('Tester'); document.getElementById('help-overlay').classList.add('hidden');
    CAVES_DATA.surveys[0].name += ' (1980-05-01)'; CAVES_DATA.surveys[1].date = '2020-05-01';      // the two ways a map has dates
    ffRebuildCave();
  });
});
after(() => phone && phone.close());

test('without an entrance the map asks for one and colours nothing', async () => {
  await mode(5);
  await page.waitForFunction(() => /Mark as entrance/.test(document.getElementById('depth-legend').innerText));
  assert.equal(await colourAt('A6'), await page.evaluate(() => '#' + RAMP_UNKNOWN.getHexString()));
});
test('the entrance is marked on its station’s card, and the passages take their colours', async () => {
  await page.evaluate(() => selectStation(stationMap.get('Cave Ridge|A1')));
  await page.locator('#info-rows .tc-entrance').click();
  await counted();
  const seen = await page.evaluate(() => {
    const d = TripColours.data(), C = caveLines.geometry.attributes.color.array, hex = s => PassageTrips.hex(PassageTrips.tripsT(s.count));
    const line = v => '#' + [0, 1, 2].map(i => Math.round(C[8 * v + i] * 255).toString(16).padStart(2, '0')).join('');
    const wall = passageMesh.userData.meshes[0], W = wall.geometry.attributes.color.array, tones = new Set();
    for (let v = 0; v < W.length; v += 4) tones.add([0, 1, 2].map(i => Math.round(W[v + i] * 255)).join());
    return { max: Math.max(...d.r.count), min: Math.min(...d.r.count), dot: stationMap.get('Cave Ridge|A1')._dispColor, lines: caveEdges.every((e, i) => line(e[3]) === hex({ count: d.r.count[i] })), walls: tones.size };
  });
  assert.deepEqual([seen.max, seen.min, seen.dot, seen.lines], [2, 1, '#00e5ff', true]);
  assert.ok(seen.walls >= 2, `the walls have ${seen.walls} colours`);
  assert.match(await legend(), /Known trips[\s\S]*1[\s\S]*80\+[\s\S]*Entrance/);
  assert.match(await page.evaluate(() => document.getElementById('info-rows').innerText), /Entrance[\s\S]*known trip/);
});
test('last seen runs from the oldest survey of the map to now', async () => {
  await mode(6);
  const r = await page.evaluate(() => { const d = TripColours.data(); return { from: d.r.from, days: [...new Set(d.r.last)].sort() }; });
  assert.deepEqual(r, { from: '1980-05-01', days: ['1980-05-01', '2020-05-01'] });
  assert.match(await legend(), /Last seen\s+1980[\s\S]*now/);
});
test('Display has both, and the 🌈 button goes through them', async () => {
  await page.evaluate(() => { colourMode = 5; applyColourMode(); document.getElementById('btn-colour').click(); });
  assert.equal(await page.evaluate(() => colourMode), 6);
  await page.evaluate(() => document.getElementById('btn-colour').click());
  assert.equal(await page.evaluate(() => colourMode), 0);
  await page.evaluate(() => { openSheet('display'); });
  await page.locator('#ui-sheet button', { hasText: /^Trips$/ }).click();
  await page.locator('#ui-sheet button', { hasText: 'maybe' }).click();
  assert.deepEqual(await page.evaluate(() => [colourMode, TripColours.maybeOn(), dispCollect().tripMaybe]), [5, true, true]);
  await page.locator('#ui-sheet button', { hasText: 'maybe' }).click();
  await page.evaluate(() => closeSheet());
});
test('a route shows over the colours, and the counts are not worked out again for it', async () => {
  const r = await page.evaluate(() => {
    const d = TripColours.data(), wall = passageMesh.userData.meshes[0];
    routeEndAt(stationMap.get('Cave Ridge|A1'), null); routePicked(stationMap.get('Cave Ridge|A4'));
    const shown = { routes: routes.length, over: !!wall.userData.rgbOverride };
    routeClear();
    return { ...shown, same: TripColours.data() === d, after: !!wall.userData.rgbOverride };
  });
  assert.ok(r.routes >= 1);
  assert.deepEqual([r.over, r.same, r.after], [true, true, false]);
});
test('it is in the log and in a sync file, and undo takes it back', async () => {
  const r = await page.evaluate(() => {
    const e = ffLog.filter(x => x.op === 'entrance.set').pop(), text = ffDescribe(e);
    const sent = FL.selectForSync(ffEntries.proj, ffEntries.docs, ffP, ffD, null, 'all').entries[FL.projScope(ffPid)].some(x => x.id === e.id);
    ffUndo(e);
    return { text, sent, on: TripColours.isEntrance(stationMap.get('Cave Ridge|A1')) };
  });
  assert.match(r.text, /A1 .*marked as an entrance/);
  assert.deepEqual([r.sent, r.on], [true, false]);
});
test('an entrance that came with the map counts, until somebody takes it away', async () => {
  await page.evaluate(() => { CAVES_DATA.surveys[0].stations.find(s => s.name === 'A0' || s.name === 'A2').entrance = true; ffRebuildCave(); });
  const name = await page.evaluate(() => [...stationMap.values()].find(s => s.entrance).name);
  await counted();
  await page.evaluate(n => { const s = stationMap.get('Cave Ridge|' + n); ffRecord('entrance.set', FL.entranceBody(ffP, ffStTarget(s), false)); }, name);
  assert.equal(await page.evaluate(n => TripColours.isEntrance(stationMap.get('Cave Ridge|' + n)), name), false);
});
test('nothing is redrawn while nothing changes, and there were no errors', async () => {
  await page.waitForTimeout(1500);
  const draws = await page.evaluate(async () => { const was = renderer.info.render.frame; await new Promise(r => setTimeout(r, 1000)); return renderer.info.render.frame - was; });
  assert.ok(draws <= 1, `${draws} pictures drawn`);
  assert.deepEqual(errors, []);
});
