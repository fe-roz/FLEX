// The whole app in a browser with a real Cesium globe (no network) and a made-up cave of 6,000 stations in a made-up
// project, for the checks of what a click on a cave does (check_pick_station.js, check_station_marks.js). Needs a kit with
// node_modules (cesium 1.122, bootstrap, http-proxy, playwright) and a built PotreeCopied.
//   options of both: [--kit ~/flex-tests] [--shot folder] [--repo <checkout>] [--potree <built PotreeCopied>] [--gpu]
// require('./cave_app.js')({ log: [entries of the project's log], extra: more survey lines }) -> { b, p, look, at, state, click, clear, shot, PORT, LIB (the made-up project's folder) }
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const KIT = String(arg('kit', path.join(os.homedir(), 'flex-tests'))).replace(/^~/, os.homedir());
if (!fs.existsSync(path.join(KIT, 'node_modules/cesium'))) { console.log('SKIPPED: no kit in ' + KIT + ' (tools/ci/README.md)'); process.exit(process.env.CI ? 1 : 0); }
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

module.exports = async ({ log = [], extra = '' } = {}) => {      // extra: more lines of the made-up .plt
if (log.length) fs.appendFileSync(path.join(LIB, 'log-t.jsonl'), log.map((e, i) => JSON.stringify(Object.assign({ t: '2000-01-01T00:00:00.000Z', who: 'T', dev: 't', seq: i + 2, id: 't.' + (i + 2) }, e))).join('\n') + '\n');
const server = cp.spawn('node', ['server.js', 'pickstation'], { cwd: APP, stdio: 'ignore', env: Object.assign({}, process.env, { FLEX_PROJECT_INDEX: '0' }) });
process.on('exit', () => { try { server.kill(); } catch (_) {} try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (_) {} });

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
  }, PLT + extra);
  await p.waitForFunction(() => { const i = (window._caveImports || [])[0]; window.cesiumViewer.scene.requestRender(); return i && i._linePrim && i._linePrim.ready; }, null, { timeout: 60000 });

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
  await p.addStyleTag({ content: '#flex-inspector, #flex-inspector * { pointer-events: none !important; }' });       // the card may stand over the next place to click
  return { b, p, look, at, state, click, clear, shot, PORT, LIB };
};
