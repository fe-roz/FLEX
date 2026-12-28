// Browser check of My data and of moving things between it and a project, in the whole app with a real Cesium globe and
// made-up points and a made-up map file: a point is kept where the camera is, points and files are still there after a
// reload, and what moves into a project or out of it waits for Save and ends up in one place, never in both and never in
// neither. Read from what the server stored, not only from the screen. Not part of tools/test_*.js; what it needs and its
// options: cave_app.js.
//
//   node tools/browser_menu/check_my_data.js [--shot folder]
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const KML = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Sample track</name>
<Placemark><name>Example stop</name><Point><coordinates>-100.5670,45.1240,0</coordinates></Point></Placemark>
<Placemark><name>Example way</name><LineString><coordinates>-100.5670,45.1240,0 -100.5660,45.1250,0</coordinates></LineString></Placemark></Document></kml>`;

(async () => {
  const { b, p, shot } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  const until = async (f, a, ms = 30000) => { for (const t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(150)) if (await p.evaluate(f, a)) return true; return false; };      // f may be async
  /** What is stored, and what is on the map: names of points, and of data files. */
  const all = () => p.evaluate(async () => {
    const M = window._myData, S = await M.state(true), P = window._pj.P, FL = window.FlexLib, V = window.cesiumViewer, on = pid => !!pid;
    return { my: Object.values(S.features).filter(f => !f.removed).map(f => f.name).sort(), myFiles: Object.values(S.layers).filter(l => !l.removed && l.kind === 'file').map(l => l.name),
      pj: on(window._pj.pid) ? FL.liveFeatures(P).map(f => f.name).sort() : [], pjFiles: on(window._pj.pid) ? FL.liveLayers(P).filter(l => l.kind === 'file').map(l => l.name) : [],
      map: V.entities.values.filter(e => e.properties && e.properties.myFeature).map(e => e.name || (e.label && e.label.text.getValue())).length, loaded: window._ws.dataFiles().map(f => [f.label, f.items]) };
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const button = () => p.evaluate(() => { const x = document.getElementById('session_save_btn'); return (x.querySelector('.tb-l') || x).textContent.trim(); });
  const save = () => p.evaluate(() => window._pjWs.save());
  const move = m => p.evaluate(m => window._pjWs.moveItem(m), m);
  const reload = async () => {
    const pid = await p.evaluate(() => { window._sessionSave(); return localStorage.getItem('flex.project'); });
    await p.addInitScript(k => { if (k) localStorage.setItem('flex.project', k); else localStorage.removeItem('flex.project'); }, pid);
    await p.reload(); await p.waitForFunction(pid => window.cesiumViewer && window._ws && window._myData && window._pj && window._pj.ready && (window._pj.pid || null) === pid && !window._pjWsState.entering, pid, { timeout: 120000 });
  };

  // Points: Z keeps one at once, C asks for a name first
  await p.evaluate(() => { window._pjWsState.moves = []; const V = window.cesiumViewer; V.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(-100.5665, 45.1238, 900) }); });
  await p.mouse.click(500, 640); await p.keyboard.press('Escape');
  await p.keyboard.press('z'); ok('Z keeps a point', await until(async () => Object.values((await window._myData.state(true)).features).length === 1));
  await p.keyboard.press('c'); await until(() => !!document.activeElement && document.activeElement.matches('.pj-modal .pj-input')); await p.keyboard.type('Example hollow'); await p.keyboard.press('Enter');
  ok('C keeps one under the name typed', await until(async () => Object.values((await window._myData.state(true)).features).some(f => /Example hollow/.test(f.name))), await all());
  const pts = await p.evaluate(async () => { const c = window.cesiumViewer.camera.positionCartographic, d = Cesium.Math.toDegrees; return { cam: [d(c.longitude), d(c.latitude)], at: (await window._myData.points()).map(q => [q.lon, q.lat, q.group]) }; });
  ok('both stand where the camera is, not where the mouse is', pts.at.length === 2 && pts.at.every(q => Math.abs(q[0] - pts.cam[0]) < 1e-6 && Math.abs(q[1] - pts.cam[1]) < 1e-6), pts);
  ok('in one group, this sitting\'s', new Set(pts.at.map(q => q[2])).size === 1 && /^Points /.test(pts.at[0][2]), pts.at);

  // A map file from the disk
  const [pick] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => { window._addDataFile(); })]);
  await pick.setFiles({ name: 'sample-track.kml', mimeType: 'application/vnd.google-earth.kml+xml', buffer: Buffer.from(KML) });
  ok('a map file is kept', await until(async () => Object.values((await window._myData.state(true)).layers).length === 1), await all());
  const before = await all();
  ok('nothing of it is in the project', !before.pj.length && !before.pjFiles.length && await button() === 'Save', before);

  await reload();
  ok('after a reload both points are on the map again', await until(() => window.cesiumViewer.entities.values.filter(e => e.properties && e.properties.myFeature).length === 2), await all());
  ok('and the file with what is in it', await until(() => window._ws.dataFiles().some(f => f.label === 'sample-track.kml' && f.items >= 2)), await all());
  let a = await all();
  ok('stored once each, as before', same(a.my, before.my) && same(a.myFiles, before.myFiles) && a.map === 2, a);

  // Into the project
  const ids = await p.evaluate(async () => { const S = await window._myData.state(true), f = Object.values(S.features).find(x => /Example hollow/.test(x.name)), l = Object.values(S.layers)[0]; return { point: f.id, name: f.name, file: l.id, url: '/api/lib/blob/' + l.blob, blob: l.blob }; });
  await move({ kind: 'point', id: ids.point, name: ids.name, dir: 'in' });
  await move({ kind: 'file', id: ids.file, name: 'sample-track.kml', url: ids.url, dir: 'in' });
  a = await all();
  ok('moved into the project: two changes wait, all is where it was', await button() === 'Save · 2' && same(a.my, before.my) && same(a.myFiles, before.myFiles) && !a.pj.length && !a.pjFiles.length, [await button(), a]);
  await move({ kind: 'file', id: ids.file, name: 'sample-track.kml', url: ids.url, dir: 'in' });
  ok('the same again calls it off', await button() === 'Save · 1', await button());
  await move({ kind: 'file', id: ids.file, name: 'sample-track.kml', url: ids.url, dir: 'in' });
  await save(); a = await all();
  ok('saved: the point is the project\'s and no longer in My data', same(a.pj, [ids.name]) && a.my.length === 1 && a.my[0] !== ids.name && a.map === 1, a);
  ok('the file too, on the map once', same(a.pjFiles, ['sample-track.kml']) && !a.myFiles.length && a.loaded.length === 1, a);
  ok('nothing waits any more', await button() === 'Save', await button());
  await reload();
  ok('after a reload it is still so', await until(() => window._ws.dataFiles().length === 1 && window._ws.dataFiles()[0].items >= 2) && await until(() => window.cesiumViewer.entities.values.filter(e => e.properties && e.properties.myFeature).length === 1), await all());
  const b2 = await all(); ok('…in the project once, in My data not', same([a.my, a.myFiles, a.pj, a.pjFiles], [b2.my, b2.myFiles, b2.pj, b2.pjFiles]), b2);

  // And out again
  const out = await p.evaluate(() => { const FL = window.FlexLib, P = window._pj.P, f = FL.liveFeatures(P)[0], l = FL.liveLayers(P).find(x => x.kind === 'file'); return { f: f.id, name: f.name, at: f.coords[0], l: l.id, url: l.url }; });
  await p.evaluate(o => window._pjWs.queueFeatures([{ id: 'f:' + o.f, name: o.name }]), out);
  await move({ kind: 'file', id: out.l, name: 'sample-track.kml', url: out.url, dir: 'out' });
  a = await all();
  ok('back to My data: waits for Save as well', await button() === 'Save · 2' && same(a.pj, [ids.name]) && same(a.pjFiles, ['sample-track.kml']), [await button(), a]);
  await save(); a = await all();
  ok('saved: all in My data again, nothing left in the project', same(a.my, before.my) && same(a.myFiles, before.myFiles) && !a.pj.length && !a.pjFiles.length && a.map === 2 && a.loaded.length === 1, a);
  const back = await p.evaluate(async n => (await window._myData.points()).find(q => q.name === n), ids.name);
  ok('the point stands where it stood', !!back && Math.abs(back.lon - out.at[0]) < 1e-7 && Math.abs(back.lat - out.at[1]) < 1e-7 && Math.abs(back.lon - pts.cam[0]) < 1e-6, [back, out.at]); await shot('back');

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
