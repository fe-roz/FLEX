// Browser check of leads, inventories and rigging at cave stations (station-marks.js), in the whole app with a real Cesium
// globe and made-up data (leads in the survey file, as a Breakout import has them, and leads, rigging and inventories added
// by hand at the same and at close stations): each thing has its own place and name, nothing covers anything at any distance,
// each opens with a click, and the station under them can be selected. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_station_marks.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const at = n => 'station:c1:' + n;
const lead = (id, st, desc) => ({ op: 'lead.set', lead: id, target: at(st), fields: { status: 'open', desc } });
const inv = (id, st, name) => ({ op: 'inv.set', inv: id, target: at(st), fields: { name, mode: 'log' }, prev: null });
const LOG = [lead('L1', 'P30_50', 'Tight crawl'), lead('L2', 'P30_52', 'High window'), lead('L3', 'P30_52', 'Wet dig'), lead('L4', 'P30_52', 'Side passage'),
  inv('I1', 'P30_52', 'Rope bag'), { op: 'rig.set', rig: 'R1', target: at('P30_52'), fields: { where: 'Short drop', rope: 20 } },
  lead('L5', 'P30_54', 'Dome'), inv('I2', 'P30_54', 'Dry box'), inv('I3', 'P30_54', 'Drill kit'),
  // a crowd: neighbouring stations with several things each
  lead('L6', 'P40_50', 'Added by hand'), lead('L7', 'P40_52', 'Pit, needs rope'), inv('I4', 'P40_52', 'Bolt kit'), inv('I5', 'P41_51', 'Food box'),
  { op: 'rig.set', rig: 'R2', target: at('P40_50'), fields: { where: 'First drop', rope: 20, inplace: 'Yes' } }, { op: 'rig.set', rig: 'R3', target: at('P40_52'), fields: { where: 'Second drop', rope: 30, inplace: 'No' } }];
const FILE = [['P40_50', 'Tight crawl, air'], ['P40_50', 'Climb to a window'], ['P40_51', 'Wet dig below'], ['P40_52', 'Side crawl'], ['P41_51', 'Dome lead that goes up a long way and then some'], ['P41_52', 'Low airspace'], ['P39_51', 'Breakdown'], ['P39_51', 'Canyon continues']]
  .concat(Array.from({ length: 60 }, (_, i) => [`P${i}_${(i * 7 + 3) % 100}`, 'Going lead ' + i])).concat(Array.from({ length: 9 }, (_, i) => ['P20_20', 'Hole ' + i]));
const extra = FILE.map(([s, d]) => `;LEAD\t${s}\t${JSON.stringify({ d, w: 1, h: 1, t: '2000-01-01' })}`).join('\n') + '\n';

(async () => {
  const { b, p, look: fly, at: onPage, state, clear, shot } = await require('./cave_app.js')({ log: LOG, extra });
  await p.waitForFunction(() => window._stationMarks && window.cesiumViewer.dataSources.getByName('station-marks')[0], null, { timeout: 20000 });
  // Every icon and name of the leads, rigging and inventories on the screen, as Cesium draws them.
  const marks = () => p.evaluate(() => {
    const v = window.cesiumViewer, now = Cesium.JulianDate.now(), g = x => (x && x.getValue ? x.getValue(now) : x), c = document.createElement('canvas').getContext('2d'), out = [], r0 = v.canvas.getBoundingClientRect(); c.font = '12px sans-serif';
    const prop = (e, k) => g(e.properties && e.properties[k]);
    const add = (e, ds) => {
      if (!e.show || (ds && !ds.show) || !(prop(e, 'isCaveLead') || prop(e, 'stationName') || prop(e, 'isInventory')) || prop(e, 'isRope')) return;
      const q = g(e.position), w = q && Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, q), d = q && Cesium.Cartesian3.distance(q, v.camera.positionWC); if (!w || w.x < 0 || w.y < 0 || w.x > v.canvas.clientWidth || w.y > v.canvas.clientHeight) return;
      const o = { id: e.id, st: prop(e, 'leadStation') || prop(e, 'stationName') || null, mark: !!prop(e, 'isStationMark'), kind: prop(e, 'isCaveLead') || prop(e, 'leadId') ? 'lead' : prop(e, 'isRigMark') ? 'rope' : prop(e, 'isInventory') ? 'chest' : 'mark', px: r0.left, py: r0.top };
      const near = b => { const n = g(b.distanceDisplayCondition); return !n || d < n.far; }, on = b => b && g(b.show) !== false && near(b), box = (b, W, H) => { const f = g(b.pixelOffset) || { x: 0, y: 0 }, h = g(b.horizontalOrigin) || 0, t = g(b.verticalOrigin) || 0;
        const l = w.x + f.x - (h === 1 ? 0 : h === -1 ? W : W / 2), y = w.y + f.y - (t === 1 ? H : t === -1 ? 0 : H / 2); return [l, y, l + W, y + H]; };
      if (on(e.billboard) && g(e.billboard.rotation) === undefined) o.icon = box(e.billboard, g(e.billboard.width), g(e.billboard.height));
      if (on(e.label)) { o.text = 'a Cesium label'; o.name = o.icon; }
      if (o.icon || o.name) out.push(o);
    };
    v.entities.values.forEach(e => add(e)); ['pj-leads', 'flex-leads', 'pj-rigging', 'flex-inventories', 'station-marks'].forEach(n => { const ds = v.dataSources.getByName(n)[0]; if (ds) ds.entities.values.forEach(e => add(e, ds)); });
    document.querySelectorAll('.sm-name:not(.sm-tip)').forEach(d => { if (d.style.display === 'none') return; const r = d.getBoundingClientRect(), m = out.find(x => x.id === d.dataset.id), n = [r.left - r0.left, r.top - r0.top, r.right - r0.left, r.bottom - r0.top];
      if (m) { m.text = d.textContent; m.name = n; } else out.push({ id: d.textContent, st: null, kind: 'text', text: d.textContent, name: n, px: r0.left, py: r0.top }); });
    return out;
  });
  /** Which of them cover another by more than 2 px. */
  const over = l => { const B = l.flatMap(o => [['icon', o.icon], [o.text, o.name]].filter(x => x[1]).map(([what, r]) => ({ what: o.st + ' ' + what, r }))), out = [];
    B.forEach((a, i) => B.slice(0, i).forEach(b => { if (Math.min(a.r[2], b.r[2]) - Math.max(a.r[0], b.r[0]) > 2 && Math.min(a.r[3], b.r[3]) - Math.max(a.r[1], b.r[1]) > 2) out.push(a.what + ' / ' + b.what); })); return out; };
  /** Click the middle of an icon or a name: { id or text } */
  const clickOn = async (find, part = 'icon') => { const o = (await marks()).find(find); if (!o) return { missing: true }; const r = o[part]; return clickAt(null, o.px + (r[0] + r[2]) / 2, o.py + (r[1] + r[3]) / 2); };
  /** Look at a station, and wait until the camera counts as stopped (a slow computer draws a frame a second). */
  const look = async (...a) => { await p.evaluate(() => { window.__stop = 0; const e = window.cesiumViewer.camera.moveEnd, f = () => { window.__stop = 1; e.removeEventListener(f); }; e.addEventListener(f); });
    await fly(...a); await p.waitForFunction(() => window.__stop, null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(150); };
  /** Click dx, dy pixels from a station. */
  const clickAt = async (st, dx, dy) => { const [x, y] = st ? await onPage(st, 'P30_60', 0) : [0, 0]; await p.mouse.click(x + dx, y + dy); await p.waitForTimeout(700);
    return Object.assign(await state(), await p.evaluate(() => { const e = window.cesiumViewer.selectedEntity, g = k => e && e.properties && e.properties[k] && e.properties[k].getValue(), vis = document.getElementById('flex-inspector');
      return { leadId: g('leadId') || null, invId: g('invId') || null, text: vis && vis.classList.contains('open') ? vis.innerText.replace(/\s+/g, ' ').slice(0, 900) : '' }; })); };
  const press = async sel => { await p.evaluate(sel => { const [q, t] = sel; const e = [...document.querySelectorAll(q)].filter(x => x.offsetParent && x.textContent.includes(t)); e[e.length - 1].click(); }, sel); await p.waitForTimeout(500);
    return p.evaluate(() => { const e = window.cesiumViewer.selectedEntity, g = k => e && e.properties && e.properties[k] && e.properties[k].getValue(); return { leadId: g('leadId') || null, invId: g('invId') || null, station: g('stationName') || null, level: window._sel.level() }; }); };
  let s;

  await look('P30_50', 20); await shot('one-lead');
  s = await clickAt('P30_50', 0, -22);
  ok('one lead: a click on the "?" opens it', s.leadId === 'L1', s);
  ok('… and its card names the station', /Here:.*P30_50/.test(s.text), s.text);
  s = await press(['.sm-here button', 'P30_50']);
  ok('… whose button selects the station', s.level === 'station' && s.station === 'P30_50', s);
  await clear();
  s = await clickAt('P30_50', 0, 0);
  ok('a click at the station under the "?" selects the station', s.level === 'station' && s.station === 'P30_50', s);
  ok('… its card lists the lead', /Tight crawl/.test(s.text), s.text);
  s = await press(['#pj-card .pj-item', 'Tight crawl']);
  ok('… and a click there opens the lead', s.leadId === 'L1', s);

  await clear(); await look('P30_52', 20); await shot('three-leads-chest-rope');
  const here = (await marks()).filter(o => o.st === 'P30_52' || o.kind === 'chest'), names = here.map(o => o.text);
  ok('several things: each has its own icon and its own name', ['High window', 'Wet dig', 'Side passage', 'Rope bag'].every(t => names.includes(t)) && names.some(t => /^Short drop/.test(t)) && here.filter(o => o.text).every(o => o.icon), here);
  ok('… and none covers another', !over(await marks()).length, over(await marks()));
  for (const [t, id] of [['High window', 'L2'], ['Wet dig', 'L3'], ['Side passage', 'L4']]) {
    s = await clickOn(o => o.text === t); ok('a click on the "?" of ' + t + ' opens that lead', s.leadId === id, s); await clear();
  }
  s = await clickOn(o => o.text === 'Wet dig', 'name'); ok('… and so does a click on its name', s.leadId === 'L3', s);
  ok('… and its card has the other things', ['P30_52', 'High window', 'Side passage', 'Short drop', 'Rope bag'].every(t => s.text.includes(t)), s.text);
  await clear();
  s = await clickOn(o => o.text === 'Rope bag'); ok('the chest opens the inventory', s.invId === 'I1', s);
  await clear();
  s = await clickOn(o => /^Short drop/.test(o.text || '')); ok('the carabiner opens the rigging note', /Short drop/.test(s.text) && /Rigging/.test(s.text) && !s.invId && !s.leadId, s);
  await clear();
  s = await clickAt('P30_52', 0, 0);
  ok('the station itself can be clicked', s.level === 'station' && s.station === 'P30_52', s);
  ok('… whose card lists every lead, the rigging and the inventory', ['High window', 'Wet dig', 'Side passage', 'Short drop', 'Rope bag'].every(t => s.text.includes(t)), s.text);

  // A crowd of close stations, with leads from the survey file and things added by hand.
  await clear();
  for (const d of [12, 25, 60, 150, 400, 1200, 2600]) {
    await look('P40_51', d); await p.waitForTimeout(400); await shot('crowd-' + d);
    const l = await marks(), c = over(l);
    ok(`a crowd from ${d} m: nothing covers anything`, l.length > 0 && !c.length, [c.length, c.slice(0, 5)]);
    if (d === 25) ok('… and every one of them has its name', ['Added by hand', 'Tight crawl, air', 'Climb to a window', 'Wet dig below', 'Pit, needs rope', 'Side crawl', 'Bolt kit', 'Dome lead that goes up a…', 'Food box', 'Low airspace', 'Breakdown', 'Canyon continues'].every(t => l.some(o => o.text === t && o.icon)), l.map(o => o.text));
  }
  // Less text: none from farther away; the whole text of what the pointer is at.
  const tip = async find => { const o = (await marks()).find(find); if (!o) return null; await p.mouse.move(o.px + (o.icon[0] + o.icon[2]) / 2, o.py + (o.icon[1] + o.icon[3]) / 2); await p.waitForTimeout(150);
    return p.evaluate(() => { const t = document.querySelector('.sm-tip'); return t.style.display === 'none' ? '' : [...t.children].map(x => x.textContent).join(' / '); }); };
  await look('P40_51', 25); s = await tip(o => /^Dome lead/.test(o.text || '')); await shot('pointer'); ok('pointing at a lead: its whole text', s === 'Dome lead that goes up a long way and then some', s);
  s = await tip(o => o.text === 'Second drop'); ok('pointing at rigging: its rope, and whether it is rigged', /rope 30/.test(s) && /not rigged/.test(s), s);
  await p.mouse.move(500, 690); await p.waitForTimeout(150); ok('… and gone with the pointer', await p.evaluate(() => document.querySelector('.sm-tip').style.display === 'none'));
  await look('P40_51', 120); s = await marks(); ok('from 120 m: icons only', s.length > 0 && !s.some(o => o.name), s.filter(o => o.name));
  s = await tip(o => o.mark && o.icon && o.icon[2] - o.icon[0] > 100); ok('pointing at the mark of several stations: what is in it', /leads? .*rigging notes? .*inventor/.test(s || ''), s);
  await look('P40_51', 3600); await p.waitForTimeout(400);
  ok('beyond 3 km: no leads, no inventories, no rigging', !(await marks()).length, (await marks()).slice(0, 3));

  await look('P40_51', 1200); await p.waitForTimeout(400);
  const height = () => p.evaluate(() => Cesium.Cartesian3.distance(window.cesiumViewer.camera.positionWC, window._pjApi.stationPos('c1', 'P40_51')));
  { const m = (await marks()).filter(o => o.mark && o.icon).sort((a, b) => (b.icon[2] - b.icon[0]) - (a.icon[2] - a.icon[0]))[0]; await p.mouse.click(m.px + (m.icon[0] + m.icon[2]) / 2, m.py + (m.icon[1] + m.icon[3]) / 2); }
  for (let i = 0; i < 60 && await height() >= 900; i++) await p.waitForTimeout(250);            // (a slow computer needs longer to get there)
  ok('the mark of several stations: a click flies closer', await height() < 900, await height());

  await clear(); await look('P20_20', 20);
  s = (await marks()).filter(o => o.st === 'P20_20'); ok('many leads at one station: a short list with the rest as a number', s.length === 5 && (await marks()).some(o => o.text === '+4 more') && !over(await marks()).length, s);
  s = await clickOn(o => o.text === '+4 more', 'name'); ok('… and that selects the station', s.level === 'station' && s.station === 'P20_20', s);
  await clear();

  // Right-click on a marker: what the station offers.
  { const [x, y] = await onPage('P30_50', 'P30_60', 0); await look('P30_50', 20); const [x1, y1] = await onPage('P30_50', 'P30_60', 0);
    const m = await p.evaluate(([x, y]) => { const r = window.cesiumViewer.canvas.getBoundingClientRect(); return window._selMenu(new Cesium.Cartesian2(x - r.left, y - r.top)).map(i => i.label); }, [x1, y1 - 22]);
    ok('right-click on a "?": its station, and adding things there', ['Station P30_50', 'Add lead at P30_50…', 'Add rigging at P30_50…', 'Add inventory here (P30_50)…'].every(t => m.includes(t)), m); }

  // A lead of the survey file that the spreadsheet has too: one marker for both, and none lost when only the file has it.
  const twice = on => p.evaluate(on => {
    const v = window.cesiumViewer, imp = window._caveImports[0], S = window._stationMarks, st = imp.parsed.stations.find(x => x.name === 'P30_50'), v0 = x => (x && x.getValue ? x.getValue(Cesium.JulianDate.now()) : x);
    if (!v.entities.getById('madeFileLead')) {
      imp.parsed.leads = (imp.parsed.leads || []).concat([{ station: 'P30_50', d: 'Tight crawl!' }]);
      v.entities.add({ id: 'madeFileLead', position: imp._convertFn(st.n, st.e, st.v), billboard: window._leadBillboardProps(), label: { text: 'Tight crawl!' }, properties: { isCaveLead: true, surveyName: imp.name, leadStation: 'P30_50', leadD: 'Tight crawl!' } });
      imp.cesiumIds = (imp.cesiumIds || []).concat(['madeFileLead']);
    }
    window._pjApi.leadInSheet = on ? (c, ld) => c === 'c1' && ld.d === 'Tight crawl!' : undefined;
    S.refresh();
    return v0(v.entities.getById('madeFileLead').billboard.show) !== false;
  }, on);
  s = await twice(false); ok('a file lead beside another lead: both are there', s === true, s);
  s = await twice(true); ok('… the same lead in the spreadsheet: one marker for both', s === false, s);
  await p.evaluate(() => { const v = window.cesiumViewer, imp = window._caveImports[0]; v.entities.removeById('madeFileLead'); imp.cesiumIds.pop(); imp.parsed.leads.pop(); window._stationMarks.refresh(); });

  // Switches: with the leads off, the rigging and the chest close up; everything comes back with them.
  await look('P30_52', 20);
  const count = async () => (await marks()).filter(o => o.st === 'P30_52' && o.kind === 'lead' && o.icon).length;
  await p.evaluate(() => window._setCaveLeadsVisible(false)); await p.waitForTimeout(300);
  ok('leads switched off: none left', await count() === 0 && (await marks()).some(o => /^Short drop/.test(o.text || '')), await count());
  await p.evaluate(() => window._setCaveLeadsVisible(true)); await p.waitForTimeout(300);
  ok('… and back on', await count() === 3, await count());
  // A marker drawn again without a word to this module gets its place at the next move of the camera.
  await p.evaluate(() => { const e = window.cesiumViewer.dataSources.getByName('pj-leads')[0].entities.values.find(e => e.properties.leadId.getValue() === 'L3'); Object.assign(e, window._flexLeads.look({ fields: { desc: 'Wet dig' }, station: 'P30_52' })); });
  await look('P30_52', 22); ok('a marker drawn again later is put back in its place', !over(await marks()).length, over(await marks()));
  const ms = await p.evaluate(() => { const t = performance.now(); for (let i = 0; i < 20; i++) window._stationMarks.refresh(); return ((performance.now() - t) / 20).toFixed(1); });
  const ml = await p.evaluate(() => { const t = performance.now(); for (let i = 0; i < 20; i++) window._stationMarks.layout(); return ((performance.now() - t) / 20).toFixed(1); });
  console.log(`${pass} passed, ${fail} failed · placing the markers after a change: ${ms} ms, after a move: ${ml} ms here`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
