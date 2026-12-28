// Browser check of a project's points, lines and areas, in the whole app with a real Cesium globe and made-up shapes:
// drawing on the map, changing a folder's colour, hiding, a KML file brought in with its folders and written out again, a
// long track kept whole though it is drawn with fewer points, and a cave put at the marker that names it. Not part of
// tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_features.js [--shot folder]
'use strict';
const fs = require('fs');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const LON = -100.567, LAT = 45.124, M = 1 / 111320;      // M: a metre, in degrees north
// A made-up track: 6,000 points, a wide arc with half a metre of shake on it and a step of 4 m aside now and then.
const TRACK = Array.from({ length: 6000 }, (_, i) => [+(LON + 0.004 * Math.cos(i / 1900)).toFixed(7), +(LAT + 0.004 * Math.sin(i / 1900) + (i % 500 === 250 ? 4 : i % 2 ? 0.25 : -0.25) * M).toFixed(7)]);
const mark = (name, body, desc = '') => `<Placemark><name>${name}</name><description>${desc}</description>${body}</Placemark>`;
const KML = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Sample</name>
<Folder><name>Sample trails</name>${mark('Example way', `<LineString><coordinates>${LON},${LAT},0 ${LON + 0.001},${LAT + 0.001},0 ${LON + 0.002},${LAT},0</coordinates></LineString>`)}
<Folder><name>Old ones</name>${mark('Long track', `<LineString><coordinates>${TRACK.map(c => c.join(',') + ',0').join(' ')}</coordinates></LineString>`)}</Folder></Folder>
<Folder><name>Sample spots</name>${mark('Example sink', `<Point><coordinates>${LON},${LAT + 0.002},0</coordinates></Point>`, 'Deeper than 3 m &amp;amp; &amp;lt; 5 m wide')}
${mark('Example meadow', `<Polygon><outerBoundaryIs><LinearRing><coordinates>${LON},${LAT},0 ${LON + 0.001},${LAT},0 ${LON + 0.001},${LAT - 0.001},0 ${LON},${LAT},0</coordinates></LinearRing></outerBoundaryIs></Polygon>`)}</Folder></Document></kml>`;

(async () => {
  const { b, p, shot } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  const until = async (f, a, ms = 30000) => { for (const t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(150)) if (await p.evaluate(f, a)) return true; return false; };
  const feats = () => p.evaluate(() => { const FL = window.FlexLib, P = window._pj.P; return FL.liveFeatures(P).map(f => ({ id: f.id, kind: f.kind, name: f.name, desc: f.desc || '', n: f.coords.length, coords: f.coords.length < 10 ? f.coords : null, path: FL.groupPath(P, f.group).map(g => g.name).join('/') })); });
  const named = async n => (await feats()).find(f => f.name === n);
  /** What stands on the map of a feature: colour and number of points, or null. */
  const drawn = id => p.evaluate(id => { const e = window._pjfState.src && window._pjfState.src.entities.values.find(x => x.properties && x.properties.featureId.getValue() === id); if (!e) return null; const t = Cesium.JulianDate.now(), l = e.polyline;
    return { color: (l ? l.material.color.getValue(t) : e.point ? e.point.color.getValue(t) : e.polygon.material.color.getValue(t)).toCssHexString().slice(0, 7), n: l ? l.positions.getValue(t).length : 1 }; }, id);
  const where = (x, y) => p.evaluate(([x, y]) => { const v = window.cesiumViewer, r = v.canvas.getBoundingClientRect(), k = Cesium.Cartographic.fromCartesian(v.camera.pickEllipsoid(new Cesium.Cartesian2(x - r.left, y - r.top), Cesium.Ellipsoid.WGS84)); return [Cesium.Math.toDegrees(k.longitude), Cesium.Math.toDegrees(k.latitude)]; }, [x, y]);
  const near = (a, q, tol = 3) => !!a && !!q && Math.abs(a[0] - q[0]) < tol * M * 1.5 && Math.abs(a[1] - q[1]) < tol * M;
  const nameIt = async n => { await p.waitForSelector('.pj-modal input.pj-input'); await p.fill('.pj-modal input.pj-input', n); await p.click('.pj-modal button:has-text("Save")'); return until(n => window.FlexLib.liveFeatures(window._pj.P).some(f => f.name === n), n); };
  await p.evaluate(([lon, lat]) => { const v = window.cesiumViewer; v.camera.cancelFlight(); v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, 1200) }); v.scene.requestRender(); }, [LON, LAT]);
  // Until its finer tiles are there the made-up flat globe is a coarse mesh, up to 200 m lower, and a click lands on that.
  await until(() => { const v = window.cesiumViewer; v.scene.requestRender(); return v.scene.globe.tilesLoaded && [[340, 230], [600, 250], [420, 300], [520, 330]].every(([x, y]) => { const c = v.scene.globe.pick(v.camera.getPickRay(new Cesium.Cartesian2(x, y)), v.scene); return c && Math.abs(Cesium.Cartographic.fromCartesian(c).height) < 1; }); }, null, 60000);

  // Drawing
  await p.waitForTimeout(300);
  const spots = [[420, 300], [520, 330], [600, 250]], sky = []; for (const s of spots) sky.push(await where(...s));
  await p.evaluate(() => window._pjf.startDraw('line'));
  for (const [x, y] of spots.concat([[640, 420]])) { await p.mouse.click(x, y); await p.waitForTimeout(500); }
  await p.keyboard.press('Backspace'); await p.keyboard.press('Enter');
  ok('a line drawn, a point too many taken back: kept under its name', await nameIt('Drawn way'));
  let f = await named('Drawn way');
  ok('it has the three points that were clicked, where they were clicked', !!f && f.kind === 'line' && f.n === 3 && f.coords.every((c, i) => near(c, sky[i])), [f, sky]);
  ok('and it is on the map', await until(id => window._pjf.entityFor(id), f && f.id));
  await p.evaluate(() => window._pjf.startDraw('area')); await p.mouse.click(420, 300); await p.keyboard.press('Escape');
  ok('Esc: nothing drawn, nothing kept', (await feats()).length === 1 && !await p.evaluate(() => !!window._pjfState.draw || !!document.querySelector('.pjf-banner:not([hidden]), .pj-modal')));
  await p.evaluate(() => window._pjf.startDraw('point')); await p.mouse.click(600, 250); ok('a point: one click, then its name', await nameIt('Drawn spot'));
  f = await named('Drawn spot'); ok('the point stands where the click was', !!f && f.kind === 'point' && near(f.coords[0], sky[2]), [f, sky[2]]);

  // A file with folders
  await p.evaluate(t => window._pjf.importFile('', new File([t], 'sample.kml')), KML);
  const all = await feats(), of = n => all.find(x => x.name === n) || {};
  ok('a KML file comes in whole, in its folders', all.length === 6 && of('Example way').path === 'sample/Sample trails' && of('Long track').path === 'sample/Sample trails/Old ones' && of('Example sink').path === 'sample/Sample spots' && of('Example meadow').kind === 'area', all.map(x => [x.name, x.kind, x.path]));
  ok('places and words as in the file', near((of('Example sink').coords || [])[0], [LON, LAT + 0.002], 0.01) && of('Example sink').desc === 'Deeper than 3 m & < 5 m wide', of('Example sink'));
  const long = of('Long track');
  ok('a track of 6,000 points is kept whole', long.n === 6000, long.n);
  await until(id => window._pjf.entityFor(id), long.id);
  const off = await p.evaluate(([id, M]) => { const P = window._pj.P.features[id].coords, S = window._pjfState.simplify(P), kx = Math.cos(P[0][1] * Math.PI / 180); let far = 0, k = 0;
    for (const q of P) { let d = 1e9; for (let j = Math.max(0, k - 2); j < Math.min(S.length - 1, k + 3); j++) { const ax = S[j][0] * kx, ay = S[j][1], dx = S[j + 1][0] * kx - ax, dy = S[j + 1][1] - ay, t = Math.max(0, Math.min(1, ((q[0] * kx - ax) * dx + (q[1] - ay) * dy) / (dx * dx + dy * dy))), e = Math.hypot(ax + t * dx - q[0] * kx, ay + t * dy - q[1]) / M; if (e < d) { d = e; k = j; } } far = Math.max(far, d); }
    return { drawn: S.length, far }; }, [long.id, M]);
  const ln = await drawn(long.id);
  ok('drawn with far fewer, never more than about 2 m off', !!ln && ln.n === off.drawn && ln.n < 200 && off.far < 2.2, [ln, off]);

  // Written out and read again
  for (const fmt of ['kml', 'geojson']) {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(fmt => { const P = window._pj.P, g = window.FlexLib.liveGroups(P).find(x => x.name === 'sample'); window._pjf.download(g.id, fmt); }, fmt)]);
    const text = fs.readFileSync(await dl.path(), 'utf8'), had = new Set((await feats()).map(x => x.id));
    await p.evaluate(([t, n]) => window._pjf.importFile('', new File([t], n)), [text, 'again.' + fmt]);
    const back = (await feats()).filter(x => !had.has(x.id)), key = l => l.map(x => [x.name, x.kind, x.n, x.desc, x.coords && x.coords.map(c => [c[0].toFixed(6), c[1].toFixed(6)])]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    ok(`the folder downloaded as ${fmt} and read again: the same four things`, back.length === 4 && JSON.stringify(key(back)) === JSON.stringify(key(all.filter(x => x.path.startsWith('sample')))), [key(back), key(all.filter(x => x.path.startsWith('sample')))].map(x => JSON.stringify(x).slice(0, 700)));
  }

  // A folder's colour, and hiding it
  const gid = n => p.evaluate(n => window.FlexLib.liveGroups(window._pj.P).find(x => x.name === n).id, n);
  const way = of('Example way'), sink = of('Example sink'), was = (await drawn(way.id)).color, trails = await gid('Sample trails');
  p.evaluate(id => { window._pjf.editGroup(id); }, trails); await p.waitForSelector('.pj-modal input[type=color]');
  await p.evaluate(() => { const c = document.querySelector('.pj-modal input[type=color]'); c.value = '#3366cc'; c.dispatchEvent(new Event('input', { bubbles: true })); }); await p.click('.pj-modal button:has-text("Save")');
  const col = async id => ((await drawn(id)) || {}).color;
  const blue = await until(id => { const e = window._pjf.entityFor(id); return e && e.polyline.material.color.getValue().toCssHexString().slice(0, 7) === '#3366cc'; }, way.id);
  ok('a folder\'s colour is on what is in it, also in the folder inside', blue && await col(long.id) === '#3366cc', [await col(way.id), await col(long.id)]);
  ok('and on nothing else', await col(sink.id) === was, [await col(sink.id), was]); await shot('coloured');
  const n0 = (await feats()).length;
  await p.evaluate(id => { window._pjf.setHidden('g:' + id, true); window._pjf.draw(); }, trails);
  ok('a hidden folder is off the map with the folder inside; the rest stays', !await drawn(way.id) && !await drawn(long.id) && !!await drawn(sink.id));
  ok('hiding takes nothing out of the project', (await feats()).length === n0);
  await p.evaluate(id => { window._pjf.setHidden('g:' + id, false); window._pjf.draw(); }, trails);
  ok('shown again', !!await drawn(way.id) && !!await drawn(long.id));

  // Moved to My data, a description is still words, never page code
  await p.evaluate(t => window._pjf.importFile('', new File([t], 'words.kml')), `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${mark('Worded way', `<LineString><coordinates>${LON},${LAT},0 ${LON + 0.001},${LAT + 0.001},0</coordinates></LineString>`, 'pit &amp;lt;b&amp;gt;3 m wide')}</Document></kml>`);
  const words = await named('Worded way');
  await p.evaluate(async o => { await window._pjWs.queueFeatures([{ id: 'f:' + o.id, name: o.name }]); await window._pjWs.save(); }, words);
  const said = await p.evaluate(id => { const e = window._myData.shapeEntity('pf-' + id); return e && e.description.getValue(); }, words.id);
  ok('a "<" in a description is still a "<" in My data', words.desc === 'pit <b>3 m wide' && !!said && said.startsWith('pit &lt;b&gt;3 m wide') && !(await named('Worded way')), [words, said]);

  // A marker that names the cave and a station: the cave is put there
  const CAVE = 'Example Cave';
  await p.evaluate(async n => { await window._pjWs.moveCave(n, 'in'); await window._pjWs.save(); }, CAVE);
  await p.evaluate(([la, lo]) => window._pjf.importFile('', new File([`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Way in</name><description>flex: cave=Example Cave; station=P5_5</description><Point><coordinates>${lo},${la},0</coordinates></Point></Placemark></Document></kml>`], 'entrance.kml')), [LAT + 0.003, LON]);
  const tag = await until(() => { window._pjf.scanTags(); return window._pjfState.tags.some(t => t.station === 'P5_5' && t.file === 'Example Cave'); });
  ok('a marker that names a cave and a station is found', tag, await p.evaluate(() => window._pjfState.tags.map(t => [t.cave, t.station, t.file])));
  if (tag) await p.evaluate(() => window._pjf.placeAtTag(window._pjfState.tags.find(t => t.station === 'P5_5')));
  const at = await p.evaluate(() => { const c = Cesium.Cartographic.fromCartesian(window._pjApi.stationPos(window._pjfState.tags.find(t => t.station === 'P5_5').cid, 'P5_5') || new Cesium.Cartesian3(1, 1, 1)); return { st: [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude)], place: window._pj.P.cavefiles['Example Cave'].place }; });
  ok('the cave is put with that station at the marker, in the project too', near(at.st, [LON, LAT + 0.003], 0.5) && at.place.station === 'P5_5' && near([at.place.lon, at.place.lat], [LON, LAT + 0.003], 0.01), at);

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
