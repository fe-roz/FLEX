// Browser check of the minimap in the whole app with a real Cesium globe: it stands over the camera with the way you look
// up, the shape of what the camera sees is where that is on the ground, M and × hide it and M brings it back, it goes when
// the camera is far up, and terrain patches and point clouds have their outlines. Its top bar: check_minimap_bar.js.
// Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_minimap.js [--shot folder]
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const LON = -100.5678, LAT = 45.1234, M = 1 / 111320;

(async () => {
  const { b, p, shot } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  const until = async (f, a, ms = 30000) => { for (const t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(150)) if (await p.evaluate(f, a)) return true; return false; };
  const seen = () => p.evaluate(() => { const e = document.getElementById('mini_map_container'); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 100; });
  /** One more picture of the globe drawn: the minimap follows it, and a slow computer can take seconds for one. */
  const drawn = () => p.evaluate(() => new Promise(r => { const s = window.cesiumViewer.scene, off = s.postRender.addEventListener(() => { off(); setTimeout(r, 50); }); s.requestRender(); }));
  /** The camera somewhere, looking somewhere (degrees), and the minimap caught up with it. */
  const stand = async (h, heading, pitch, lon = LON, lat = LAT) => {
    await p.evaluate(([lon, lat, h, hd, pt]) => { const v = window.cesiumViewer, r = Cesium.Math.toRadians; v.camera.cancelFlight(); v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, h), orientation: { heading: r(hd), pitch: r(pt), roll: 0 } }); v.scene.requestRender(); }, [lon, lat, h, heading, pitch]);
    await until(() => { window.cesiumViewer.scene.requestRender(); return window.cesiumViewer.scene.globe.tilesLoaded; });
    let was = ''; for (let i = 0; i < 40; i++) { await p.waitForTimeout(500); await drawn(); const s = JSON.stringify(await map()); if (s === was && i > 2) break; was = s; }
  };
  /** What the minimap shows: centre, turn, compass, and the seen shape's corners, all in degrees. */
  const map = () => p.evaluate(() => { const v = window._miniMapOl.getView(), s = window._minimapView.state(), d = q => ol.proj.toLonLat(q); return { at: d(v.getCenter()), turn: Cesium.Math.toDegrees(Cesium.Math.negativePiToPi(v.getRotation())), scale: v.getResolution(), compass: s.compassTransform, mode: s.fovMode, ring: s.fovCoords[0].map(d), legend: s.legend, patches: s.patches, clouds: s.clouds }; });
  /** Where the picture's corners are on the ground: bottom left, bottom right, top right, top left. */
  const corners = () => p.evaluate(() => { const v = window.cesiumViewer, W = v.canvas.clientWidth, H = v.canvas.clientHeight; return [[0, H], [W, H], [W, 0], [0, 0]].map(([x, y]) => { const c = v.camera.pickEllipsoid(new Cesium.Cartesian2(x, y), Cesium.Ellipsoid.WGS84); if (!c) return null; const k = Cesium.Cartographic.fromCartesian(c); return [Cesium.Math.toDegrees(k.longitude), Cesium.Math.toDegrees(k.latitude)]; }); });
  const metres = (a, c) => Math.hypot((a[0] - c[0]) * Math.cos(LAT * Math.PI / 180), a[1] - c[1]) / M;
  const turnOf = (a, from) => (Math.atan2((a[0] - from[0]) * Math.cos(LAT * Math.PI / 180), a[1] - from[1]) * 180 / Math.PI + 360) % 360;

  // Looking down
  await stand(1000, 0, -90); ok('the minimap is there', await seen());
  let m = await map(), c = await corners();
  ok('it stands over the camera, north up', metres(m.at, [LON, LAT]) < 2 && Math.abs(m.turn) < 0.1, m);
  ok('looking down: the shape is the ground in the picture, each corner within 2%', m.mode === 'quad' && c.every((q, i) => q && metres(q, m.ring[i]) < 0.02 * metres(q, [LON, LAT])), [m.ring, c]); await shot('down');
  const z = m.scale; await stand(4000, 0, -90); m = await map(); ok('higher up it shows more', m.scale > 2 * z, [z, m.scale]);

  // Tilted, and along the ground
  await stand(1000, 60, -45); m = await map(); c = await corners();
  ok('tilted: still the ground in the picture', c.every((q, i) => q && metres(q, m.ring[i]) < 0.03 * metres(q, [LON, LAT]) + 20), [m.mode, m.ring, c]);
  ok('the way you look is up, and the compass says where north is', Math.abs(m.turn + 60) < 0.2 && /rotate\(-60(\.0)?deg\)/.test(m.compass), [m.turn, m.compass]); await shot('tilted');
  await stand(1000, 120, -5); m = await map(); const far = m.ring.slice(1, 5);
  ok('toward the horizon: a wedge from the camera the way it looks', m.mode === 'wedge' && metres(m.ring[0], [LON, LAT]) < 2 && far.some(q => metres(q, [LON, LAT]) > 5000) && far.every(q => Math.abs(turnOf(q, [LON, LAT]) - 120) < 50), m.ring); await shot('ahead');

  // Hidden and back
  await stand(1000, 0, -90); await p.mouse.click(500, 20); await p.keyboard.press('Escape');
  await p.keyboard.press('m'); ok('M hides it', await until(() => document.getElementById('mini_map_container').style.display === 'none'));
  await stand(1100, 0, -90); ok('and it stays hidden when the camera moves', !await seen());
  await p.keyboard.press('m'); ok('M brings it back', await until(() => document.getElementById('mini_map_container').style.display !== 'none') && await seen());
  await p.click('#mini_map_close_btn'); ok('its × hides it too', await until(() => document.getElementById('mini_map_container').style.display === 'none'));
  await p.keyboard.press('m'); await until(() => document.getElementById('mini_map_container').style.display !== 'none');
  await p.keyboard.press('g'); await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'INPUT'); await p.keyboard.type('mm'); await p.waitForTimeout(400);
  ok('an m typed in a box is only a letter', await seen()); await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await stand(40000, 0, -90); ok('far up it goes by itself', await until(() => { window.cesiumViewer.scene.requestRender(); return document.getElementById('mini_map_container').style.display === 'none'; })); await stand(1000, 0, -90); ok('and comes back below', await until(() => { window.cesiumViewer.scene.requestRender(); return document.getElementById('mini_map_container').style.display !== 'none'; }) && await seen());

  // Outlines
  const box = [LON - 0.004, LAT - 0.003, LON + 0.004, LAT + 0.003];
  const file = await p.evaluate(([w, s, e, n]) => { const g = new Float32Array(81 * 81).fill(5), u = window._terrainPatch.pack({ west: w, south: s, east: e, north: n, nx: 81, ny: 81, name: 'Sample patch' }, g); return Array.from(new Uint8Array(u.buffer, u.byteOffset, u.byteLength)); }, box);
  await p.route('**/sample-patch.bin', r => r.fulfill({ contentType: 'application/octet-stream', body: Buffer.from(file) }));
  await p.evaluate(async () => { window.__patch = await window._terrainPatch.install(window.cesiumViewer, '/sample-patch.bin'); window.cesiumViewer.scene.requestRender(); });
  const ringOf = kind => p.evaluate(kind => { for (const l of window._miniMapOl.getLayers().getArray()) { const s = l.getSource && l.getSource(), f = s && s.getFeatures && s.getFeatures().find(f => f.get('mmKind') === kind); if (f) return f.getGeometry().getCoordinates()[0].map(q => ol.proj.toLonLat(q)); } return null; }, kind);
  const on = (r, [w, s, e, n]) => !!r && [[w, s], [e, s], [e, n], [w, n]].every(q => r.some(x => metres(x, q) < 1));
  /** Until the minimap says so, with the picture drawn meanwhile (it only follows a drawn one). */
  const draw = async f => { for (let i = 0; i < 60; i++) { if (await p.evaluate(f)) return true; await p.evaluate(() => window.cesiumViewer.scene.requestRender()); await p.waitForTimeout(250); } return false; };
  ok('a terrain patch has its outline and its line in the legend', await draw(() => window._minimapView.state().patches.length === 1) && on(await ringOf('patch'), box) && /Terrain patch/.test((await map()).legend), await map());
  await p.evaluate(([w, s, e, n]) => { const a = ol.proj.fromLonLat([w, s]), c = ol.proj.fromLonLat([e, n]), pc = { name: 'Sample cloud', visible: true, projection: 'EPSG:3857', getBoundingBoxWorld: () => ({ min: { x: a[0], y: a[1], z: 0 }, max: { x: c[0], y: c[1], z: 9 } }) };
    const real = window.potreeViewer; window.__pc = pc; window.__back = () => { window.potreeViewer = real; }; window.potreeViewer = Object.create(real || {}, { scene: { value: Object.create((real && real.scene) || {}, { pointclouds: { value: [pc] } }) } }); }, box);
  ok('a point cloud has its own', await draw(() => window._minimapView.state().clouds.length === 1) && on(await ringOf('cloud'), box) && /Point cloud/.test((await map()).legend), await map()); await shot('outlines');
  await p.evaluate(() => { window.__pc.visible = false; }); ok('a hidden cloud has none', await draw(() => window._minimapView.state().clouds.length === 0));
  await p.evaluate(() => { window.__back(); window._terrainPatch.uninstallAll(window.cesiumViewer); }); ok('and a patch taken away neither', await draw(() => window._minimapView.state().patches.length === 0) && !/patch/.test((await map()).legend));

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
