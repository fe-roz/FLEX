// Browser check of selecting a cave station, in the whole app with a real Cesium globe and a made-up cave of 6,000 stations:
// close to a station a click goes straight to it, the middle of a shot goes cave then survey, farther away nothing is
// skipped, a click a few pixels off a line still counts, right-click offers the nearer station first, G finds every
// station and marks it. Not part of tools/test_*.js: it needs Playwright, Chromium and a kit with node_modules
// (cesium 1.122, bootstrap, http-proxy, playwright). No network.
//
//   node tools/browser_menu/check_pick_station.js [--kit ~/flex-tests] [--shot folder] [--repo <checkout>] [--potree <built PotreeCopied>] [--gpu]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const KIT = String(arg('kit', path.join(os.homedir(), 'flex-tests'))).replace(/^~/, os.homedir());
const { chromium } = require(path.join(KIT, 'node_modules/playwright'));
const REPO = path.resolve(String(arg('repo', path.join(__dirname, '..', '..')))), CES = path.join(KIT, 'node_modules/cesium/Build/Cesium');
const PORT = +(process.env.PORT || 8397), SHOT = arg('shot', '');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'pick_station_')), APP = path.join(WORK, 'app');
fs.mkdirSync(APP);
cp.execSync(`tar -C "${REPO}" --exclude=./.git --exclude=./node_modules --exclude=./user_files --exclude=./PotreeCopied --exclude=./Tokens.js -cf - . | tar -C "${APP}" -xf -`);
const POT = String(arg('potree', path.join(REPO, 'PotreeCopied')));      // it must be built (build/potree/potree.js)
fs.symlinkSync(POT, path.join(APP, 'PotreeCopied'));
fs.symlinkSync(path.join(KIT, 'node_modules'), path.join(APP, 'node_modules'));
fs.copyFileSync(path.join(REPO, 'Tokens.js.example'), path.join(APP, 'Tokens.js'));
fs.writeFileSync(path.join(APP, 'settings.js'), fs.readFileSync(path.join(APP, 'settings.js'), 'utf8').replace('port: 8081', 'port: ' + PORT));
const LIB = path.join(APP, 'user_files', 'library', 'p-big');
fs.mkdirSync(LIB, { recursive: true });
fs.writeFileSync(path.join(LIB, 'log-t.jsonl'), JSON.stringify({ t: '2000-01-01T00:00:00.000Z', who: 'T', op: 'cave.set', cave: 'c1', name: 'Example Cave', id: 't.1', dev: 't', seq: 1 }) + '\n');

// 60 passages side by side, 8 m apart, 100 stations each, 8 m shots: station P<passage>_<number>.
const N_P = 60, N_S = 100, ft = m => (m / 0.3048).toFixed(2), rows = ['Z 0 0 0 0 0 0'];
for (let p = 0; p < N_P; p++) {
  rows.push(`NP${p} D 1 1 2000 Cpassage ${p}`);
  for (let s = 0; s < N_S; s++) rows.push(`${s ? 'D' : 'M'} ${ft(s * 8)} ${ft(p * 8)} ${ft((p % 3) * 2)} SP${p}_${s} P 1 1 1 1`);
}
const PLT = rows.join('\n') + '\n';

let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const server = cp.spawn('node', ['server.js', 'pickstation'], { cwd: APP, stdio: 'ignore', env: Object.assign({}, process.env, { FLEX_PROJECT_INDEX: '0' }) });
process.on('exit', () => { try { server.kill(); } catch (_) {} try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (_) {} });

(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(`http://localhost:${PORT}/index.html`); break; } catch (_) { await new Promise(r => setTimeout(r, 250)); } }
  await fetch(`http://localhost:${PORT}/api/lib/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'big', name: 'Big test' }) });
  const b = await chromium.launch({ args: arg('gpu', false) ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
  p.setDefaultTimeout(60000);
  p.on('pageerror', e => { if (process.env.VERBOSE) console.log('PAGE', String(e.stack || e).slice(0, 300)); });
  await p.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(`http://localhost:${PORT}/flex.js`)) { const res = await r.fetch(); const body = (await res.text()).replace(/await Cesium\.createWorldTerrainAsync\(\)/g, 'new Cesium.EllipsoidTerrainProvider()'); return r.fulfill({ response: res, body }); }
    if (u.startsWith(`http://localhost:${PORT}`)) return r.continue();
    if (/bootstrap@4\.0\.0\/dist\/css/.test(u)) return r.fulfill({ path: path.join(KIT, 'node_modules/bootstrap/dist/css/bootstrap.min.css'), contentType: 'text/css' });
    if (/bucket\.css/.test(u)) return r.fulfill({ contentType: 'text/css', body: 'html{height:100%}body{height:100%;width:100%;margin:0;overflow:hidden;padding:0}.fullSize{display:block;position:absolute;top:0;left:0;border:none;width:100%;height:100%}' });
    const m = u.match(/cesiumjs\/releases\/1\.122\/Build\/Cesium\/(.*)$/);
    if (m) { const f = path.join(CES, m[1].split('?')[0]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); }
    if (/code\.jquery\.com/.test(u)) return r.fulfill({ path: path.join(POT, 'libs/jquery/jquery-3.1.1.min.js') });
    if (/esm\.sh\/egm96/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: 'export const meanSeaLevel = () => 0;' });
    if (/\.js(\?|$)/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: '' });
    if (/\.css(\?|$)/.test(u)) return r.fulfill({ contentType: 'text/css', body: '' });
    return r.abort();
  });
  await p.addInitScript(() => { try { localStorage.setItem('flex.author', 'T'); localStorage.removeItem('flex.project'); } catch (_) {} });
  await p.goto(`http://localhost:${PORT}/index.html`);
  await p.waitForFunction(() => window.cesiumViewer && window._pj && window._pj.ready && window._ws && window._sel, null, { timeout: 120000 });
  await p.evaluate(async plt => {
    await window._pj._setProject('big', { keep: true });
    window._ws.loadCave('Example Cave', plt, { mode: 'anchor', station: 'P0_0', survey: 'P0', lat: 45.1234, lon: -100.5678, elev: 600, declination: 0 }, null);
    window.cesiumViewer.camera.cancelFlight();
  }, PLT);
  await p.waitForFunction(() => window._caveImports[0] && window._caveImports[0]._linePrim, null, { timeout: 60000 });
  ok('6,000 stations loaded in the project’s cave', await p.evaluate(() => window._caveImports[0].parsed.stations.length === 6000 && window._pjApi.caveFor(window._caveImports[0], 'P30') === 'c1'));

  // Look down at a station from dist metres, tilted; the picture settled.
  const look = async (st, dist, pitch = -60) => {
    await p.evaluate(({ st, dist, pitch }) => { const v = window.cesiumViewer, q = window._pjApi.stationPos('c1', st); v.camera.cancelFlight();
      v.camera.lookAt(q, new Cesium.HeadingPitchRange(0.5, Cesium.Math.toRadians(pitch), dist)); v.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); v.scene.requestRender(); }, { st, dist, pitch });
    await p.waitForTimeout(1200);
  };
  /** Where on the page: a fraction t from station a toward station c, moved off pixels to the side of the line. */
  const at = (a, c, t, off = 0) => p.evaluate(({ a, c, t, off }) => { const v = window.cesiumViewer, A = window._pjApi, w = x => Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, x), P = w(A.stationPos('c1', a)), Q = w(A.stationPos('c1', c));
    const L = Math.hypot(Q.x - P.x, Q.y - P.y), r = v.canvas.getBoundingClientRect(); return [r.left + P.x + (Q.x - P.x) * t - (Q.y - P.y) / L * off, r.top + P.y + (Q.y - P.y) * t + (Q.x - P.x) / L * off]; }, { a, c, t, off });
  const state = () => p.evaluate(() => { const s = window._sel.state(), c = document.getElementById('pj-card'), e = window.cesiumViewer.selectedEntity;
    const q = e && e.position && e.position.getValue(Cesium.JulianDate.now()), st = s && s.station && window._pjApi.stationPos('c1', s.station);
    return { level: s && s.level, station: s && s.station, code: s && s.hit.code, card: c && c.classList.contains('open') ? c.querySelector('.pj-card-t').textContent.trim() : null, markOff: q && st ? +Cesium.Cartesian3.distance(q, st).toFixed(2) : null }; });
  const click = async (a, c, t, off) => { const [x, y] = await at(a, c, t, off); await p.mouse.click(x, y); await p.waitForTimeout(700); return state(); };
  const clear = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(150); };
  const shot = async n => { if (SHOT) { fs.mkdirSync(SHOT, { recursive: true }); await p.screenshot({ path: path.join(SHOT, n + '.png') }); } };
  let s;
  await p.addStyleTag({ content: '#flex-inspector, #flex-inspector * { pointer-events: none !important; }' });       // the card may stand over the next place to click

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
