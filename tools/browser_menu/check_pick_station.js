// Browser check of selecting a cave station, in the whole app with a real Cesium globe and a made-up cave of 6,000 stations:
// close to a station a click goes straight to it, the middle of a shot goes cave then survey, farther away nothing is
// skipped, a click a few pixels off a line still counts, right-click offers the nearer station first, G finds every
// station and marks it. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_pick_station.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

(async () => {
  const { b, p, look, at, state, click, clear, shot } = await require('./cave_app.js')();
  ok('6,000 stations loaded in the project’s cave', await p.evaluate(() => window._caveImports[0].parsed.stations.length === 6000 && window._pjApi.caveFor(window._caveImports[0], 'P30') === 'c1'));
  let s;

  await look('P30_50', 20);
  s = await click('P30_50', 'P30_51', 0.04);
  await shot('near-station');
  ok('close to a station: one click selects it', s.level === 'station' && s.station === 'P30_50' && /P30_50/.test(s.card), s);
  ok('… and it is marked at its own place, not mid-shot', s.markOff === 0, s);
  s = await click('P30_50', 'P30_51', 0.04);
  ok('a second click on it keeps it', s.level === 'station' && s.station === 'P30_50', s);
  s = await click('P30_51', 'P30_50', 0.04);
  ok('a click at the next station goes straight there', s.level === 'station' && s.station === 'P30_51', s);
  s = await click('P30_50', 'P30_51', 0.5);
  ok('the middle of a shot: the cave', s.level === 'cave', s);
  await shot('cave-selected');
  s = await click('P30_50', 'P30_51', 0.5);
  ok('… then the survey', s.level === 'survey' && s.code === 'P30', s);
  s = await click('P30_50', 'P30_51', 0.6);
  ok('… then the nearer station', s.level === 'station' && s.station === 'P30_51', s);
  await clear();
  s = await click('P30_50', 'P30_51', 0.04, 5);
  ok('5 pixels off the line still counts', s.level === 'station' && s.station === 'P30_50', s);
  await clear();
  await clear();
  s = await click('P30_50', 'P30_51', 0.5, 40);
  ok('far off the line selects nothing', !s.level, s);

  // Dots and names: the same.
  await p.evaluate(() => { window._styleAll('showStations', true); window._styleAll('showLabels', true); });
  await look('P30_50', 20); await clear();
  s = await click('P30_50', 'P30_51', 0);
  await shot('dots-and-names');
  ok('on a dot: that station', s.level === 'station' && s.station === 'P30_50', s);
  await clear();
  { const [x, y] = await at('P30_50', 'P30_51', 0); await p.mouse.click(x, y - 14); await p.waitForTimeout(700); s = await state(); }
  ok('on a name: that station', s.level === 'station' && s.station === 'P30_50', s);
  await clear(); await look('P30_50', 150);
  s = await click('P30_50', 'P30_51', 0);
  ok('farther than about 100 ft: the cave first, as before', s.level === 'cave', s);
  await p.evaluate(() => { window._styleAll('showStations', false); window._styleAll('showLabels', false); });

  // In the passage: the camera on the line, the shot's other end behind it.
  await clear();
  await p.evaluate(() => { const v = window.cesiumViewer, A = window._pjApi, a = A.stationPos('c1', 'P30_50'), b = A.stationPos('c1', 'P30_51'), up = Cesium.Cartesian3.normalize(b, new Cesium.Cartesian3());
    const pos = Cesium.Cartesian3.add(Cesium.Cartesian3.lerp(a, b, 0.4, new Cesium.Cartesian3()), Cesium.Cartesian3.multiplyByScalar(up, 1, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    v.camera.setView({ destination: pos, orientation: { direction: Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(b, pos, new Cesium.Cartesian3()), new Cesium.Cartesian3()), up } }); v.scene.requestRender(); });
  await p.waitForTimeout(1200);
  s = await click('P30_51', 'P30_52', 0);
  await shot('in-the-passage');
  ok('from inside the passage: the station ahead', s.level === 'station' && s.station === 'P30_51', s);

  // Right-click: the nearer station's lead and inventory first.
  await clear(); await look('P30_50', 20);
  const menu = async t => { const [x, y] = await at('P30_50', 'P30_51', t, 4); return p.evaluate(([x, y]) => { const r = window.cesiumViewer.canvas.getBoundingClientRect(); return window._selMenu(new Cesium.Cartesian2(x - r.left, y - r.top)).map(i => i.label); }, [x, y]); };
  const m1 = await menu(0.2), m2 = await menu(0.8);
  ok('right-click: the nearer end first', m1.find(l => /^Add lead at/.test(l)) === 'Add lead at P30_50…' && m2.find(l => /^Add lead at/.test(l)) === 'Add lead at P30_51…', { m1, m2 });

  // G: any station of the cave, marked where it is.
  await p.keyboard.press('g'); await p.waitForTimeout(400);
  await p.keyboard.type('P59_99'); await p.waitForTimeout(500); await p.keyboard.press('Enter');
  await p.waitForTimeout(3500);
  s = await state(); await shot('from-G');
  ok('G finds the last station of a large cave, selects and marks it', s.level === 'station' && s.station === 'P59_99' && s.markOff === 0 && /P59_99/.test(s.card), s);
  const ms = await p.evaluate(() => { const v = window.cesiumViewer, c = new Cesium.Cartesian2(300, 300), t = performance.now(); for (let i = 0; i < 10; i++) (window._cavePick ? window._cavePick(c) : v.scene.pick(c)); return Math.round((performance.now() - t) / 10); });
  console.log(`${pass} passed, ${fail} failed · a click that hits nothing costs ${ms} ms here`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
