// Browser check of leads, inventories and rigging at cave stations (station-marks.js), in the whole app with a real Cesium
// globe and made-up data: the station under a lead can be selected, a station with several things shows all of them, and
// each of them opens with a click. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_station_marks.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const at = n => 'station:c1:' + n;
const lead = (id, st, desc) => ({ op: 'lead.set', lead: id, target: at(st), fields: { status: 'open', desc } });
const inv = (id, st, name) => ({ op: 'inv.set', inv: id, target: at(st), fields: { name, mode: 'log' }, prev: null });
const LOG = [lead('L1', 'P30_50', 'Tight crawl'), lead('L2', 'P30_52', 'High window'), lead('L3', 'P30_52', 'Wet dig'), lead('L4', 'P30_52', 'Side passage'),
  inv('I1', 'P30_52', 'Rope bag'), { op: 'rig.set', rig: 'R1', target: at('P30_52'), fields: { where: 'Short drop', rope: 20 } },
  lead('L5', 'P30_54', 'Dome'), inv('I2', 'P30_54', 'Dry box'), inv('I3', 'P30_54', 'Drill kit')];

(async () => {
  const { b, p, look, at: onPage, state, clear, shot } = await require('./cave_app.js')({ log: LOG });
  await p.waitForFunction(() => window._stationMarks && window.cesiumViewer.dataSources.getByName('station-marks')[0], null, { timeout: 20000 });
  /** Click dx, dy pixels from a station. */
  const clickAt = async (st, dx, dy) => { const [x, y] = await onPage(st, 'P30_60', 0); await p.mouse.click(x + dx, y + dy); await p.waitForTimeout(700);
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
  const drawn = await p.evaluate(() => { const E = window.cesiumViewer.dataSources.getByName('station-marks')[0].entities.values, v = x => x && x.getValue(Cesium.JulianDate.now());
    return E.map(e => ({ st: e.properties.stationName.getValue(), icon: !!e.billboard, text: e.label ? v(e.label.text) : null })); });
  ok('several things: one numbered "?" and one list', drawn.filter(d => d.st === 'P30_52').length === 2 && drawn.some(d => d.st === 'P30_52' && ['High window', 'Wet dig', 'Side passage', 'Rope bag'].every(t => (d.text || '').includes(t))), drawn);
  ok('a station with one thing keeps its own marker', !drawn.some(d => d.st === 'P30_50'), drawn);
  s = await clickAt('P30_52', -35, -22);
  ok('the numbered "?" selects the station', s.level === 'station' && s.station === 'P30_52', s);
  ok('… whose card lists every lead, the rigging and the inventory', ['High window', 'Wet dig', 'Side passage', 'Short drop', 'Rope bag'].every(t => s.text.includes(t)), s.text);
  s = await press(['#pj-card .pj-item', 'Wet dig']);
  ok('… each lead opens from there', s.leadId === 'L3', s);
  await clear();
  s = await clickAt('P30_52', 35, -22);
  ok('the chest at the other end opens the inventory', s.invId === 'I1', s);
  ok('… and its card has the other things', ['P30_52', 'High window', 'Wet dig', 'Side passage', 'Short drop'].every(t => s.text.includes(t)), s.text);
  await clear();
  s = await clickAt('P30_52', 0, -22);
  ok('the carabiner between them opens the rigging note', /Short drop/.test(s.text) && /Rigging/.test(s.text) && !s.invId && !s.leadId, s);
  await clear();
  s = await clickAt('P30_52', 0, 0);
  ok('the station itself can be clicked', s.level === 'station' && s.station === 'P30_52', s);

  await clear(); await look('P30_54', 20); await shot('lead-two-chests');
  s = await clickAt('P30_54', -17, -22); ok('one lead beside two chests: the lead', s.leadId === 'L5', s);
  await clear();
  s = await clickAt('P30_54', 17, -20); ok('the numbered chest: the station', s.level === 'station' && s.station === 'P30_54', s);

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
    return { file: v0(v.entities.getById('madeFileLead').billboard.show), marks: v.dataSources.getByName('station-marks')[0].entities.values.filter(e => e.properties.stationName.getValue() === 'P30_50').length };
  }, on);
  s = await twice(false); ok('a file lead beside another lead: numbered', s.file === false && s.marks === 2, s);
  s = await twice(true); ok('… the same lead in the spreadsheet: one plain marker, not counted twice', s.file === false && s.marks === 0, s);
  await p.evaluate(() => { const v = window.cesiumViewer, imp = window._caveImports[0]; v.entities.removeById('madeFileLead'); imp.cesiumIds.pop(); imp.parsed.leads.pop(); window._stationMarks.refresh(); });

  // Switches: with the leads off, the rigging and the chest keep one list and no numbered marker; everything comes back with them.
  const count = () => p.evaluate(() => window.cesiumViewer.dataSources.getByName('station-marks')[0].entities.values.filter(e => e.properties.stationName.getValue() === 'P30_52').length);
  await p.evaluate(() => window._setCaveLeadsVisible(false)); await p.waitForTimeout(200);
  ok('leads switched off: no numbered marker left', await count() === 1, await count());
  await p.evaluate(() => window._setCaveLeadsVisible(true)); await p.waitForTimeout(200);
  ok('… and back on', await count() === 2, await count());
  const ms = await p.evaluate(() => { const t = performance.now(); for (let i = 0; i < 20; i++) window._stationMarks.refresh(); return ((performance.now() - t) / 20).toFixed(1); });
  console.log(`${pass} passed, ${fail} failed · placing the markers after a change: ${ms} ms here`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
