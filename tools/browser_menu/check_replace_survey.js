// Browser check of "Replace survey file…" and of importing a Breakout file whose cave is already loaded, with the real
// cave-import.js in a page and a flat stand-in for the globe (metres instead of a sphere). Made-up survey only.
// Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_replace_survey.js          (SHOT=dialog.png also saves a picture of the question)
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8741;
const PAGE = `<!doctype html><meta charset="utf-8"><body style="background:#223"><script type="module">
import { setupCaveImport } from '/client/src/modules/cave-import.js';
import { isBreakoutFile, breakoutToPlt } from '/client/src/modules/breakout.js';
import { defaultDisplayOptions } from '/client/src/modules/cave-display.js';
const imps = window._caveImports = [];
window._ws = { switching: false }; window.unloaded = [];
window._pjWs = { owns: () => true, removed: (k, n) => window.unloaded.push(n) };
window._pjApi = { tiedToStations: (imp, gone) => gone.includes('A2') ? [{ station: 'A2', what: 'a lead' }] : [] };
// Flat: the file's metres, moved by one control point, lifted 25 m unless the heights are "as in the file".
window._rerenderCave = i => { const m = imps[i], g = m.georef, cp = (g.controlPoints || [])[0], st = cp && m.parsed.stations.find(s => s.name === cp.station);
  const d = st ? [cp.lon - st.e, cp.lat - st.n, cp.elev - st.v] : [0, 0, g.heights === 'file' ? 0 : -25];
  m._convertFn = (n, e, v) => ({ x: e + d[0], y: n + d[1], z: v + d[2] }); };
window._removeCaveImport = i => { const m = imps[i]; if (!window._ws.switching) window._pjWs.removed('cave', m.name); imps.splice(i, 1); };
window._toggleCaveImport = (i, v) => { imps[i].visible = v; };
const no = () => {};
const api = setupCaveImport({ Cesium: { Cartesian3: { distance: (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) } }, cesiumViewer: { canvas: {} }, viewModel: {}, caveImports: imps,
  state: { recents: { ept: [], plt: [], pltSets: [] } }, isWallsSelection: () => false, isBreakoutFile, breakoutToPlt,
  caveColourChanged: no, notifyCaveVisibilityChanged: no, rerenderCave: i => window._rerenderCave(i), renderCaveList: no, defaultDisplayOptions, escapeHtml: String, icon: () => '' });
window.load0 = (text, georef) => { const c = breakoutToPlt(JSON.parse(text))[0], m = { name: c.name }; const P = window.parsePLT(c.plt); P._rawText = c.plt; api.placeCave(c.name, P, georef, null); };
import { parsePLT } from '/client/src/modules/compass-plt.js'; window.parsePLT = parsePLT;
window.ready = true;
</script>
<div id="cave-wizard-overlay" style="display:none"><input type="file" id="cwiz-file-input"><div id="cwiz-file-info"></div><div id="cwiz-step-georef"></div><div id="cwiz-stats"></div><div id="cwiz-error"></div>
<button id="cwiz-load"></button><div id="cwiz-utm-zone-row"></div><div id="cwiz-anchor-body"></div><div id="cwiz-utm-hint"></div><input type="radio" id="cwiz-radio-utm"><input type="radio" id="cwiz-radio-anchor">${"cwiz-anc-elev cwiz-anc-lat cwiz-anc-lon cwiz-cancel cwiz-decl-fetch cwiz-decl-input cwiz-decl-status cwiz-hemi-input cwiz-pick-cesium cwiz-pick-manual cwiz-pick-potree cwiz-pick-screen-center cwiz-station-select cwiz-zone-input".split(" ").map(i => `<button id="${i}"></button>`).join("")}</div>`;
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x').pathname;
  if (u === '/') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || u.startsWith('/api')) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': 'text/javascript' }); r.end(fs.readFileSync(f));
}).listen(PORT, '127.0.0.1');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

const trip = (name, date, names) => ({ name, date, distUnit: 'm', angleUnit: 'deg', survey: names.flatMap((s, i) => (i ? [{ measurements: [{ dir: 'fs', dist: '10', azm: '90', inc: '0' }] }, { station: s }] : [{ station: s }])) });
const file = (trips, pos, off = [0, 0, 0], leads = []) => JSON.stringify({ caves: { 'Sample Cave': { trips, leads, fixedStations: [{ utmZone: 16, distUnit: 'm',
  stations: Object.fromEntries(Object.entries(pos).map(([k, p]) => [k, { east: String(p[0] + off[0]), north: String(p[1] + off[1]), elev: String(p[2] + off[2]) }])) }] } } });
const P = { A1: [1000, 2000, 100], A2: [1010, 2000, 100], A3: [1020, 2000, 100] };
const T1 = trip('First', '2020-01-01', ['A1', 'A2', 'A3']), T0 = trip('Earlier', '2019-01-01', ['A1', 'C1']);
const OLD = file([T1], P), NEW = file([T0, T1], { ...P, C1: [1000, 2010, 100] }, [0, 0, 0], [{ station: 'C1', description: 'dig' }]);

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 900, height: 700 } });
  p.setDefaultTimeout(8000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const fresh = async georef => { await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForFunction(() => window.ready); await p.evaluate(([t, g]) => window.load0(t, g), [OLD, georef]); };
  const give = async (text, viaImport) => {
    const f = { name: 'new.json', mimeType: 'application/json', buffer: Buffer.from(text) };
    if (viaImport) { await p.evaluate(() => window._importCavePLT()); await p.setInputFiles('#cwiz-file-input', f); }
    else { await p.evaluate(() => window._replaceCaveSurvey(0)); await p.setInputFiles('#cave-replace-input', f); }
  };
  const look = () => p.evaluate(() => window._caveImports.map(m => ({ name: m.name, codes: m.parsed.surveys.map(s => s.code + ' ' + s.desc), georef: m.georef, colors: Object.keys(m.displayOptions.surveyColors),
    hidden: m.displayOptions.hiddenSurveys, visible: m.visible, a3: (s => m._convertFn(s.n, s.e, s.v))(m.parsed.stations.find(s => s.name === 'A3')) })));
  const said = () => p.evaluate(() => document.body.innerText);
  const near = (a, b) => Math.abs(a - b) < 0.01;

  // A control point and a hidden trip: both stay, the new trip comes on top.
  const g = { mode: 'utm', zone: 16, south: false, controlPoints: [{ station: 'A1', lon: 1007, lat: 2003, elev: 90 }] };
  await fresh(g);
  await p.evaluate(() => { window._caveImports[0].displayOptions.hiddenSurveys = { T0001: true }; });
  const before = (await look())[0];
  await give(NEW);
  await p.waitForSelector('button:has-text("Replace")');
  let t = await said();
  ok('says what is new', /1 as before, 1 new/.test(t) && /1 new, 0 now done/.test(t), t);
  await p.click('button:has-text("Replace")');
  await p.waitForSelector('button:has-text("Keep the new one")');
  t = await said();
  ok('checks the place on the map', /middle one moved 0\.00 m and none more than 5 cm/.test(t.replace(/\s+/g, ' ')), t);
  await p.click('button:has-text("Keep the new one")');
  let L = await look();
  ok('one cave, same place, same control point', L.length === 1 && near(L[0].a3.x, before.a3.x) && near(L[0].a3.z, before.a3.z) && L[0].georef.controlPoints[0].station === 'A1', L);
  ok('the hidden trip is still the first one', /^T0001 First/.test(L[0].codes.find(c => c.startsWith('T0001'))) && L[0].hidden.T0001, L[0]);
  ok('the new trip has a code and a colour', L[0].codes.some(c => c.startsWith('T0002 Earlier')) && L[0].colors.includes('T0002'), L[0]);
  ok('no "Unloaded" message', !(await p.evaluate(() => window.unloaded.length)));

  // Placed by the file, heights as in the file; the new file is 40 m off: kept, or taken when asked.
  const OFF = file([T0, T1], { ...P, C1: [1000, 2010, 100] }, [40, 0, 0]);
  for (const how of ['keep', 'file']) {
    await fresh({ mode: 'utm', zone: 16, south: false, heights: 'file' });
    await give(OFF);
    await p.waitForSelector('input[name="cave-replace-at"]');
    if (how === 'keep' && process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
    await p.check(`input[name="cave-replace-at"][value="${how}"]`);
    await p.click('button:has-text("Replace")');
    await p.click('button:has-text("Keep the new one")');
    L = await look();
    ok('40 m off, ' + how, L.length === 1 && near(L[0].a3.x, how === 'keep' ? 1020 : 1060) && near(L[0].a3.z, 100) && L[0].georef.heights === 'file', L);
  }

  // A station with a lead is gone; put back afterwards.
  await fresh(g);
  await give(file([trip('First', '2020-01-01', ['A1', 'A3'])], { A1: P.A1, A3: P.A3 }));
  await p.waitForSelector('button:has-text("Replace")');
  ok('names what is tied to it', /1 thing is tied to stations[\s\S]*a lead at A2/.test(await said()), await said());
  await p.click('button:has-text("Replace")');
  await p.click('button:has-text("Put the old survey back")');
  await p.waitForFunction(() => window._caveImports.length === 1 && window._caveImports[0].parsed.stations.some(s => s.name === 'A2'));
  ok('the old survey is back in place', near((await look())[0].a3.x, before.a3.x));

  // + Import with the same cave loaded: asks, never a second copy placed by the file.
  await fresh(g);
  await give(NEW, true);
  await p.click('button:has-text("Replace")');
  await p.click('button:has-text("Keep the new one")');
  L = await look();
  ok('import updates the loaded cave', L.length === 1 && near(L[0].a3.x, before.a3.x) && L[0].codes.length === 2, L);
  await fresh(g);
  await give(OLD, true);
  await p.waitForSelector('text=Nothing new in one cave');
  ok('the same file again changes nothing', (await look()).length === 1);
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close();
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
