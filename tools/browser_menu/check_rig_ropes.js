// Browser check of the ropes of rigging notes (project-rigging.js) in the whole app with a real Cesium globe and a made-up
// cave with a shaft: a rope along the survey for each state, its mark, what a click on it opens, a station it passes, the
// window with start and end station. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_rig_ropes.js [--shot folder]
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const ft = m => (m / 0.3048).toFixed(2), at = n => 'station:c1:' + n;
// The shaft, beside the 60 passages: [name, north, east, up] in metres.
const ST = [['S0', -30, 0, 0], ['S1', -34, 3, -1], ['S2', -36, 5, -14], ['S3', -40, 9, -15], ['S4', -46, 14, -16], ['S5', -48, 15, -34], ['S6', -54, 20, -35], ['S7', -62, 23, -36], ['S8', -63, 25, -47], ['S9', -70, 30, -48]];
const extra = ['NSH D 1 1 2000 Cshaft'].concat(ST.map(([n, a, b, c], i) => `${i ? 'D' : 'M'} ${ft(a)} ${ft(b)} ${ft(c)} S${n} P 2 2 2 2`)).join('\n') + '\n';
const rig = (id, st, fields) => ({ op: 'rig.set', rig: id, target: at(st), fields });
const LOG = [rig('R1', 'S1', { no: 1, where: 'Bell pitch', drop: 13, rope: 20, inplace: 'Yes', end: 's2' }), rig('R2', 'S3', { no: 2, where: 'Long drop', drop: 18, rope: 32, inplace: 'No', end: 'S5' }),
  rig('R3', 'S6', { no: 3, where: 'Traverse', rope: 12, inplace: 'Partly', end: 'S7' }), rig('R4', 'S7', { no: 4, where: 'Last drop', rope: 15, end: 'S8' }), rig('R5', 'S9', { where: 'Old bolt' }), rig('R6', 'S0', { where: 'Odd', end: 'P5_5', inplace: 'No' }), rig('R7', 'P9_9', { where: 'Typo', end: 'nowhere' })];

(async () => {
  const { b, p, look, state, clear, shot } = await require('./cave_app.js')({ log: LOG, extra });
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400))); p.on('console', m => { if (/shader|GLSL|DeveloperError/i.test(m.text())) errs.push(m.text().slice(0, 600)); });
  await p.waitForFunction(() => { const d = window.cesiumViewer.dataSources.getByName('pj-rigging')[0]; return d && d.entities.values.length > 5; }, null, { timeout: 20000 });
  const E = () => p.evaluate(() => { const t = Cesium.JulianDate.now(), v = x => x && x.getValue(t), g = (e, k) => e.properties[k] && e.properties[k].getValue();
    return window.cesiumViewer.dataSources.getByName('pj-rigging')[0].entities.values.map(e => ({ id: e.id, mark: !!g(e, 'isRigMark'), rope: !!g(e, 'isRope'), st: g(e, 'stationName'), state: g(e, 'rigState'), text: e.label ? v(e.label.text) : null, n: e.polyline ? v(e.polyline.positions).length : 0, gap: e.polyline ? v(e.polyline.material).gap : null, color: e.polyline ? v(e.polyline.material).color.toCssHexString() : null })); });
  let e = await E(); const by = id => e.find(x => x.id === id) || {};
  ok('a mark at each start; no rope without an end, or to a station that is not there', ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'].every(i => by('rig-' + i).mark) && e.filter(x => x.n).map(x => x.id).sort().join() === 'rope-R1,rope-R2,rope-R3,rope-R4,rope-R6', e.map(x => x.id));
  ok('green unbroken, red dashed, orange short gaps, plain when nobody said', by('rope-R1').color === '#3ddc6e' && by('rope-R1').gap === 0 && by('rope-R2').color === '#ff5050' && by('rope-R2').gap > 0.4 && by('rope-R3').color === '#ffb02e' && by('rope-R3').gap > 0 && by('rope-R4').color === '#d8c7a0' && by('rig-R4').state === '', e);
  ok('in words too', by('rig-R1').text === 'Bell pitch · rope 20 m · rigged' && by('rig-R2').text === 'Long drop · rope 32 m · not rigged' && by('rig-R4').text === 'Last drop · rope 15 m', e.map(x => x.text));
  const facts = id => p.evaluate(i => { const s = window._pjRig.subject(i); return s.facts.map(f => f.join(': ')).concat(s.line); }, id);
  ok('two stations no survey joins: straight, and said', (await facts('R6')).some(t => /straight: the survey does not join/.test(t)), await facts('R6'));
  ok('an end that is not there is said', (await facts('R7')).some(t => /no station nowhere/.test(t)), await facts('R7'));
  // Along the survey: every point of the long rope is near a shot
  const far = await p.evaluate(() => { const P = window.cesiumViewer.dataSources.getByName('pj-rigging')[0].entities.getById('rope-R2').polyline.positions.getValue(Cesium.JulianDate.now()), S = ['S3', 'S4', 'S5'].map(n => window._pjApi.stationPos('c1', n)), D = Cesium.Cartesian3; let m = 0;
    P.forEach(q => { let d = 1e9; for (let i = 0; i < 2; i++) { const u = D.subtract(S[i + 1], S[i], new D()), w = D.subtract(q, S[i], new D()), t = Math.max(0, Math.min(1, D.dot(u, w) / D.dot(u, u))); d = Math.min(d, D.distance(q, D.add(S[i], D.multiplyByScalar(u, t, new D()), new D()))); } m = Math.max(m, d); }); return m; });
  ok('it follows the shots, a little beside them', far > 0.2 && far < 0.8, far);

  const px = (q, t) => p.evaluate(([id, t]) => { const v = window.cesiumViewer, P = v.dataSources.getByName('pj-rigging')[0].entities.getById(id).polyline.positions.getValue(Cesium.JulianDate.now()), w = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, P[Math.round((P.length - 1) * t)]), r = v.canvas.getBoundingClientRect(); return [r.left + w.x, r.top + w.y]; }, [q, t]);
  const sel = () => p.evaluate(() => { const e = window.cesiumViewer.selectedEntity, g = k => e && e.properties && e.properties[k] && e.properties[k].getValue(), i = document.getElementById('flex-inspector'); return { rig: g('rigId') || null, text: i && i.classList.contains('open') ? i.innerText.replace(/\s+/g, ' ').slice(0, 500) : '' }; });
  // Cesium's word that the camera has stopped can come seconds late (with a graphics card). Here it never comes: the marks must not wait for it.
  await p.evaluate(() => { window.cesiumViewer.camera.moveEnd.raiseEvent = () => {}; });
  await look('S4', 70, -12); await shot('ropes');
  // A click straight after a jump: where the mark of the Typo note stood before it, the rope is now.
  const early = await p.evaluate(() => { const v = window.cesiumViewer, C = Cesium, q = window._pjApi.stationPos('c1', 'S2'), P = v.dataSources.getByName('pj-rigging')[0].entities.getById('rope-R1').polyline.positions.getValue(C.JulianDate.now());
    v.camera.lookAt(q, new C.HeadingPitchRange(0.5, C.Math.toRadians(-10), 26)); v.camera.lookAtTransform(C.Matrix4.IDENTITY); v.scene.render();
    return window._stationMarks.clickAt(C.SceneTransforms.worldToWindowCoordinates(v.scene, P[Math.round((P.length - 1) * 0.5)])); });
  ok('a click straight after a jump of the camera is not held against the marks of the view before', early === false, early);
  await look('S2', 26, -10);
  const named = await p.waitForFunction(() => [...document.querySelectorAll('.sm-name')].some(d => d.style.display !== 'none' && d.textContent === 'Bell pitch'), null, { timeout: 15000 }).then(() => true, () => false);
  ok('the marks get their places in the new view, also without word that the camera stopped', named); await shot('rope-close');
  // What is on the screen, not only what was asked for: green at the middle of the rigged rope.
  const seen = await (async () => { const [cx, cy] = await px('rope-R1', 0.3), png = (await p.screenshot({ clip: { x: Math.round(cx) - 5, y: Math.round(cy) - 5, width: 11, height: 11 } })).toString('base64');
    return p.evaluate(async d => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const q = g.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < q.length; k += 4) if (q[k + 1] > 90 && q[k + 1] > q[k] * 1.6 && q[k + 1] > q[k + 2] * 1.2) n++; return n; }, png); })();
  ok('the rigged rope is green on the screen', seen > 15, seen);
  let [x, y] = await px('rope-R1', 0.5); await p.mouse.click(x, y); await p.waitForTimeout(700);
  let s = await sel(); ok('a click on the rope opens its note', s.rig === 'R1' && /Bell pitch.*S1 to S2.*rigged/.test(s.text), s); await shot('rope-card');
  await clear();
  [x, y] = await px('rope-R1', 1); await p.mouse.click(x, y); await p.waitForTimeout(700);
  s = await state(); ok('right at a station of the rope: the station', s.level === 'station' && s.station === 'S2', s);
  await clear();

  // Its window: start and end, changed; the rope follows
  // What was saved is in the log and drawn (slow without a graphics card).
  const settled = async () => { let n = -1; for (let i = 0; i < 12; i++) { const m = await p.evaluate(() => window._pj.proj.length + '|' + window.cesiumViewer.dataSources.getByName('pj-rigging')[0].entities.values.map(q => q._rigSig).join()); if (m === n && i > 2) return; n = m; await p.waitForTimeout(300); } };
  const win = async (id, f) => { await p.evaluate(i => { const x = window._pjRig.all().find(o => o.id === i), t = window._pjApi.FL.parseTarget(x.target); window._pjRig.edit(t.cave, t.name, x); }, id); await p.waitForSelector('.pj-modal-box [data-k=end]'); await f(); await p.waitForTimeout(100); await p.evaluate(() => [...document.querySelectorAll('.pj-modal button')].filter(q => q.textContent.trim() === 'Save').pop().click()); await p.waitForTimeout(600); await settled(); };
  const val = k => p.inputValue(`.pj-modal-box [data-k=${k}]`), put = (k, v) => p.fill(`.pj-modal-box [data-k=${k}]`, v);
  const n0 = await p.evaluate(() => window._pj.proj.length);
  await win('R1', async () => { ok('the window has both', await val('station') === 'S1' && await val('end') === 's2'); await shot('rope-window'); });
  await win('R2', async () => {});
  ok('saved without a change: at most the end’s spelling is put right', await p.evaluate(n => window._pj.proj.slice(n).every(q => JSON.stringify(q.fields) === '{"end":"S2"}'), n0), await p.evaluate(n => window._pj.proj.slice(n), n0));
  await win('R5', async () => { await put('station', 's8'); await put('end', 's9'); });
  const r5 = await p.evaluate(() => window._pj.P.rigs.R5); e = await E();
  ok('start moved, end given: a rope at once', r5.target === at('S8') && r5.fields.end === 'S9' && by('rope-R5').n > 5 && by('rig-R5').st === 'S8', [r5, by('rig-R5')]);
  await win('R5', async () => { await put('end', ''); }); e = await E();
  ok('the end taken away: the mark stays', by('rig-R5').mark && !by('rope-R5').id && await p.evaluate(() => window._pj.P.rigs.R5.fields.end == null));
  await win('R2', async () => { await p.evaluate(() => [...document.querySelectorAll('.pj-modal-box .pj-chips button')].find(q => q.textContent.trim() === 'Yes').click()); }); e = await E();
  ok('rigged now: green, unbroken', by('rope-R2').color === '#3ddc6e' && by('rope-R2').gap === 0, by('rope-R2'));
  // Picked on the map: the window steps aside, a click takes the nearest station, whatever is on it
  const pt = st => p.evaluate(n => { const v = window.cesiumViewer, w = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, window._pjApi.stationPos('c1', n)), r = v.canvas.getBoundingClientRect(); return [r.left + w.x, r.top + w.y]; }, st);
  const picking = () => p.evaluate(() => ({ on: window._stationPick.on(), bar: (document.querySelector('.sp-bar') || {}).textContent || '', name: (document.querySelector('.sp-name') || {}).textContent || '', modal: [...document.querySelectorAll('.pj-modal')].filter(q => q.style.display !== 'none').length, rope: window.cesiumViewer.entities.values.filter(q => q.polyline && q.polyline.material.getType && q.polyline.material.getType() === 'FlexRope').length }));
  const onMap = k => p.evaluate(k => document.querySelector(`.pj-modal-box [data-k=${k}]`).closest('.pj-f').querySelector('[data-act=pick-station]').click(), k);
  const press = t => p.evaluate(t => [...document.querySelectorAll('.pj-modal button')].find(q => q.textContent.trim() === t).click(), t);
  await look('S4', 70, -12); await clear();
  const n1 = await p.evaluate(() => { window._pjRig.edit('c1', 'S3', null); return window._pjRig.all().length; }); await p.waitForSelector('.sp-bar');
  let k = await picking(); ok('a new note at a station: straight to its end, the window out of the way', k.on && /end station, from S3/.test(k.bar) && !k.modal, k);
  [x, y] = await pt('S5'); await p.mouse.move(x + 30, y + 12); await p.waitForTimeout(300); await p.mouse.move(x + 22, y + 9); await p.waitForTimeout(600);
  k = await picking(); ok('under the mouse: the station named, the rope drawn to it', k.name === 'S5' && k.rope === 1, k); await shot('pick-end');
  await p.mouse.click(x + 22, y + 9); await p.waitForTimeout(500);
  k = await picking(); ok('a click beside it takes it', !k.on && !k.bar && k.modal === 1 && !k.rope && await val('end') === 'S5' && await val('station') === 'S3', [k, await val('end')]); await shot('pick-window');
  // the start, at a station with a carabiner on it
  await onMap('station'); [x, y] = await pt('S6'); await p.mouse.move(x, y - 20); await p.waitForTimeout(400); await p.mouse.click(x, y - 20); await p.waitForTimeout(500);
  ok('a click on a carabiner takes its station', await val('station') === 'S6' && !(await picking()).on, await val('station'));
  await onMap('station'); await p.keyboard.press('Escape'); await p.waitForTimeout(200); k = await picking();
  ok('Esc: back in the window, nothing changed', !k.on && k.modal === 1 && await val('station') === 'S6', k);
  await onMap('end'); await p.mouse.click(520, 660); await p.waitForTimeout(300); k = await picking();
  ok('no station there: still picking', k.on && !k.modal, k);
  const views = () => p.evaluate(() => { const c = window.cesiumViewer.camera.positionWC; return [c.x, c.y, c.z].map(Math.round).join(); }), v0 = await views();
  await p.mouse.move(400, 400); await p.mouse.down({ button: 'right' }); await p.mouse.move(400, 330, { steps: 4 }); await p.mouse.up({ button: 'right' }); await p.waitForTimeout(400);
  await p.mouse.wheel(0, -400); await p.waitForTimeout(700);
  ok('the map still moves while picking', (await views()) !== v0 && (await picking()).on, [v0, await views()]);
  await p.keyboard.press('Escape'); await press('Cancel'); await p.waitForTimeout(200);
  ok('cancelled: nothing kept', await p.evaluate(() => window._pjRig.all().length) === n1 && !(await p.evaluate(() => document.querySelector('.pj-modal'))));
  await clear(); await look('S4', 70, -12); [x, y] = await pt('S4'); await p.mouse.click(x, y); await p.waitForTimeout(700); s = await state();
  ok('and clicks select again', s.level === 'station' && s.station === 'S4', s);
  await p.evaluate(() => { window._pjRig.edit('c1', 'S4', null); }); await p.waitForSelector('.sp-bar'); await p.evaluate(() => [...document.querySelectorAll('.sp-bar button')].find(q => /No end station/.test(q.textContent)).click()); await p.waitForTimeout(200);
  ok('"No end station" goes on without', await val('end') === '' && (await picking()).modal === 1); await press('Cancel');
  ok('no errors, the shader compiles', !errs.length, errs);
  console.log(`${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
