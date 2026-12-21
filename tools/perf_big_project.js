// How FLEX copes with a very large set of surface features (a whole GPS-app account): made-up data only
// (tools/make_big_features.js), in headless Chromium.
//   NODE_PATH=~/flex-tests/node_modules node tools/perf_big_project.js [options]
//   --points 40000 --tracks 6000 --areas 300 --folders 400   the size of the set (the generator's options), or --shape account
//   --gpu             use the GPU (Vulkan), as on the test machine. Without it Chromium draws in software: the
//                     frame rates are then only good for comparing one run with another, not as real numbers.
//   --import kml|geojson   bring the set in through 📍 Surface › Import (a file) instead of opening it ready-made; times the import
//   --view 1400x860   the window's size; a small one (480x300) makes software drawing bearable when there is no GPU
//   --shot file.png   a picture of the page with the table open (the table step)
//   --secs 6          seconds measured per camera view
//   --skip open,fps,list,search,edit,pick,hover,table,sync    leave steps out
//   --profile import|open|fps|search|edit   a CPU profile of that step (top self-time functions)
//   --kit ~/flex-tests --port 8393 --repo <checkout>
// Prints one line per step, then one JSON line with everything.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), zlib = require('zlib');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const num = k => (arg(k) == null ? undefined : +arg(k));
const KIT = String(arg('kit', path.join(os.homedir(), 'flex-tests'))).replace(/^~/, os.homedir());
const { chromium } = require(path.join(KIT, 'node_modules/playwright'));
const REPO = path.resolve(String(arg('repo', path.join(__dirname, '..'))).replace(/^~/, os.homedir())), CES = path.join(KIT, 'node_modules/cesium/Build/Cesium');
const G = require('./make_big_features.js');
const PORT = +arg('port', 8393), SECS = +arg('secs', 6), GPU = !!arg('gpu', false), SKIP = new Set(String(arg('skip', '')).split(',')), PROFILE = arg('profile', '');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'perf_big_')), APP = path.join(WORK, 'app');
fs.mkdirSync(APP);
cp.execSync(`tar -C "${REPO}" --exclude=./.git --exclude=./node_modules --exclude=./user_files --exclude=./PotreeCopied --exclude=./Tokens.js -cf - . | tar -C "${APP}" -xf -`);
fs.symlinkSync(path.join(REPO, 'PotreeCopied'), path.join(APP, 'PotreeCopied'));
fs.symlinkSync(fs.realpathSync(path.join(REPO, 'node_modules')), path.join(APP, 'node_modules'));
fs.copyFileSync(path.join(REPO, 'Tokens.js.example'), path.join(APP, 'Tokens.js'));
cp.execSync(`sed -i "s/port: 8081/port: ${PORT}/" "${APP}/settings.js"`);

// The made-up project, written as one device's log (what a sync file or an import leaves on disk).
const OUT = {}, say = (k, v) => { OUT[k] = v; console.log(k, JSON.stringify(v)); };
let t0 = Date.now();
const data = G.generate({ shape: arg('shape', undefined), points: num('points'), tracks: num('tracks'), areas: num('areas'), folders: num('folders'), seed: num('seed') });
const LIB = path.join(APP, 'user_files', 'library'), LOGDIR = path.join(LIB, 'p-big');
fs.mkdirSync(LOGDIR, { recursive: true });
const IMPORT = arg('import', '');
const logText = G.toLog(data).join('\n') + '\n';
if (!IMPORT) fs.writeFileSync(path.join(LOGDIR, 'log-bigtest.jsonl'), logText);
else fs.writeFileSync(path.join(APP, 'big.' + IMPORT), IMPORT === 'kml' ? G.toKML(data) : JSON.stringify(G.toGeoJSON(data)));
const home = data.groups[0];                                   // the fullest folder: its home spot is the "zoomed in" view
say('data', { folders: data.groups.length, points: data.features.filter(f => f.kind === 'point').length, tracks: data.features.filter(f => f.kind === 'line').length, areas: data.features.filter(f => f.kind === 'area').length,
  vertices: data.verts, logMB: +(logText.length / 1e6).toFixed(1), logGzipMB: SKIP.has('sync') ? null : +(zlib.gzipSync(logText, { level: 6 }).length / 1e6).toFixed(1), genMs: Date.now() - t0 });
const homeLL = [G.LON0 + home.x / (111320 * Math.cos(G.LAT0 * Math.PI / 180)), G.LAT0 + home.y / 110540];
data.features0 = data.features.filter(f => f.coords.length).length * 0.9;
const somePoint = data.features.find(f => f.kind === 'point' && f.group === home.id && f.name);
data.features.length = 0;

const server = cp.spawn('node', ['server.js', 'perfbig'], { cwd: APP, stdio: 'ignore', env: Object.assign({}, process.env, { FLEX_PROJECT_INDEX: '0' }) });
process.on('exit', () => { try { server.kill(); } catch (_) {} try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (_) {} });

(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(`http://localhost:${PORT}/index.html`); break; } catch (_) { await new Promise(r => setTimeout(r, 250)); } }
  await fetch(`http://localhost:${PORT}/api/lib/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'big', name: 'Big test' }) });
  const b = await chromium.launch({ args: (GPU ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    .concat(['--disable-frame-rate-limit', '--disable-gpu-vsync', '--enable-precise-memory-info', '--js-flags=--max-old-space-size=12000']) });
  const [VW, VH] = String(arg('view', '1400x860')).split('x').map(Number);
  const p = await b.newPage({ viewport: { width: VW, height: VH } });
  let crashed = false;
  p.on('pageerror', e => console.log('PAGE', String(e.stack || e).slice(0, 300)));
  p.on('crash', () => { crashed = true; console.log('PAGE CRASHED'); });
  await p.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(`http://localhost:${PORT}/flex.js`)) { const res = await r.fetch(); let body = await res.text(); body = body.replace(/await Cesium\.createWorldTerrainAsync\(\)/g, 'new Cesium.EllipsoidTerrainProvider()'); return r.fulfill({ response: res, body }); }
    if (u.startsWith(`http://localhost:${PORT}`)) return r.continue();
    if (/bootstrap@4\.0\.0\/dist\/css/.test(u)) return r.fulfill({ path: path.join(KIT, 'node_modules/bootstrap/dist/css/bootstrap.min.css'), contentType: 'text/css' });
    if (/bootstrap@4\.0\.0\/dist\/js/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: '' });   // it needs the page's jQuery, which is not served here (integrity check): it only threw at load
    if (/bucket\.css/.test(u)) {              // Cesium's page template: it gives the map its size (without it the canvas is 0 px high)
      const f = path.join(KIT, 'tests/fixtures/bucket.css'), own = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      return r.fulfill({ contentType: 'text/css', body: own.trim() || 'html{height:100%}body{height:100%;width:100%;margin:0;overflow:hidden;padding:0}.fullSize{display:block;position:absolute;top:0;left:0;border:none;width:100%;height:100%}' });
    }
    const m = u.match(/cesiumjs\/releases\/1\.122\/Build\/Cesium\/(.*)$/);
    if (m) { const f = path.join(CES, m[1].split('?')[0]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); }
    if (/code\.jquery\.com/.test(u)) return r.fulfill({ path: path.join(REPO, 'PotreeCopied/libs/jquery/jquery-3.1.1.min.js') });
    if (/esm\.sh\/egm96/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: 'export const meanSeaLevel = () => 0;' });
    if (/\.js(\?|$)/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: '' });
    if (/\.css(\?|$)/.test(u)) return r.fulfill({ contentType: 'text/css', body: '' });
    return r.abort();
  });
  await p.addInitScript(() => { try { localStorage.setItem('flex.author', 'T'); localStorage.removeItem('flex.project'); } catch (_) {} });
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const heapMB = async () => { try { await cdp.send('HeapProfiler.collectGarbage'); } catch (_) {} const m = (await cdp.send('Performance.getMetrics')).metrics; return Math.round(m.find(x => x.name === 'JSHeapUsedSize').value / 1e6); };
  const profiled = async (name, fn) => {
    if (!String(PROFILE).split(',').includes(name)) return fn();
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
    const r = await fn();
    const prof = (await cdp.send('Profiler.stop')).profile, byId = new Map(prof.nodes.map(n => [n.id, n])), self = {};
    prof.samples.forEach((id, i) => { const n = byId.get(id), k = (n.callFrame.functionName || '(anon)') + ' ' + path.basename(n.callFrame.url) + ':' + n.callFrame.lineNumber; self[k] = (self[k] || 0) + (prof.timeDeltas[i] || 0) / 1000; });
    console.log('profile ' + name + '\n' + Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => Math.round(v) + 'ms ' + k).join('\n'));
    return r;
  };
  const step = async (name, fn, ms = 900000) => {
    if (SKIP.has(name) || crashed) return;
    try { say(name, await Promise.race([profiled(name, fn), new Promise((_, rej) => setTimeout(() => rej(new Error('gave up after ' + ms / 1000 + ' s')), ms))])); }
    catch (e) { say(name, { failed: String(e.message || e).slice(0, 200) }); }
  };

  await p.goto(`http://localhost:${PORT}/index.html`);
  await p.waitForFunction(() => window.cesiumViewer && window._pj && window._pj.ready && window._surfCols, null, { timeout: 120000 });
  await p.waitForTimeout(2500);
  say('emptyHeapMB', await heapMB());

  // 📍 Surface › Import of the whole set as one file (the project is empty before).
  if (IMPORT) await step('import', async () => {
    const r = await p.evaluate(async ext => {
      await window._pj._setProject('big', { keep: true });
      const t = performance.now(), blob = await (await fetch('/big.' + ext)).blob(), fileMB = +(blob.size / 1e6).toFixed(1), t1 = performance.now();
      await window._pjf.importFile('', new File([blob], 'big.' + ext));
      return { fileMB, fetchMs: Math.round(t1 - t), importMs: Math.round(performance.now() - t1), features: Object.keys(window._pj.P.features).length };
    }, IMPORT);
    r.heapMB = await heapMB();
    return r;
  }, 3600000);

  // Opening the project: reading the log, replaying it, drawing every feature.
  if (!IMPORT) await step('open', async () => {
    const r = await p.evaluate(async n => {
      const out = {}, t0 = performance.now();
      const txt = await (await fetch('/api/lib/read?scope=p-big')).text(); out.readMs = Math.round(performance.now() - t0); out.readMB = +(txt.length / 1e6).toFixed(1);
      let t = performance.now();
      const draw = window._pjf.draw; let drawMs = 0, draws = 0;
      window._pjf.draw = function () { const a = performance.now(); const r = draw.apply(this, arguments); drawMs += performance.now() - a; draws++; return r; };
      const rp = FlexLib.replayProject; let replayMs = 0, replays = 0;
      FlexLib.replayProject = function () { const a = performance.now(); const r = rp.apply(this, arguments); replayMs += performance.now() - a; replays++; return r; };
      await window._pj._setProject('big', { keep: true });
      out.setProjectMs = Math.round(performance.now() - t);
      const want = n * 0.98, t1 = performance.now();
      const count = () => (window._pjfState.src ? window._pjfState.src.entities.values.length : 0) + (window._pjfState.dots ? window._pjfState.dots.length : 0) + (window._pjfState.farLines ? window._pjfState.farLines.size : 0);
      while (count() < want && performance.now() - t1 < 600000) await new Promise(r => setTimeout(r, 250));
      out.totalMs = Math.round(performance.now() - t);
      out.replayMs = Math.round(replayMs); out.replays = replays; out.drawMs = Math.round(drawMs); out.draws = draws;
      out.entities = window._pjfState.src ? window._pjfState.src.entities.values.length : 0; out.dots = window._pjfState.dots ? window._pjfState.dots.length : 0; out.farLines = window._pjfState.farLines ? window._pjfState.farLines.size : 0;
      FlexLib.replayProject = rp;
      return out;
    }, data.features0);
    await p.waitForTimeout(3000);
    r.heapMB = await heapMB();
    return r;
  });

  // Frame rate at three heights over the fullest folder: the camera drifts so that every frame is drawn.
  await step('fps', async () => {
    const out = {};
    for (const [name, h, pitch] of [['near_1km', 1000, -50], ['mid_30km', 30000, -90], ['far_400km', 400000, -90]]) {
      await p.evaluate(({ lon, lat, h, pitch }) => { window.cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, h), orientation: { heading: 0, pitch: Cesium.Math.toRadians(pitch), roll: 0 } }); }, { lon: homeLL[0], lat: homeLL[1], h, pitch });
      await p.waitForTimeout(8000);                    // ground lines are built in the background after they come into view
      out[name] = await p.evaluate(({ lon, lat, h, pitch, secs }) => new Promise(res => {
        const v = window.cesiumViewer, C = Cesium, f = []; let t0 = null, last = null;
        const tick = now => {
          if (t0 === null) t0 = now;
          if (last !== null) f.push(now - last); last = now;
          const t = (now - t0) / 1000;
          if (t < secs) { v.camera.setView({ destination: C.Cartesian3.fromDegrees(lon + t * h * 2e-7, lat, h), orientation: { heading: 0, pitch: C.Math.toRadians(pitch), roll: 0 } }); requestAnimationFrame(tick); }
          else { f.sort((a, b) => a - b); const sum = f.reduce((a, b) => a + b, 0), q = x => f[Math.min(f.length - 1, Math.floor(f.length * x))]; res({ canvas: v.scene.canvas.clientWidth + 'x' + v.scene.canvas.clientHeight, fps: +(f.length / (sum / 1000)).toFixed(1), p50ms: +q(0.5).toFixed(1), p95ms: +q(0.95).toFixed(1), maxMs: Math.round(f[f.length - 1]), entities: window._pjfState.src ? window._pjfState.src.entities.values.length : 0, dots: window._pjfState.dots ? window._pjfState.dots.length : 0, farLines: window._pjfState.farLines ? window._pjfState.farLines.size : 0, batchesReady: window._pjfState.lineBatches ? [...window._pjfState.lineBatches.values()].filter(B => B.prim.ready).length + '/' + window._pjfState.lineBatches.size : '' }); }
        };
        requestAnimationFrame(tick);
      }), { lon: homeLL[0], lat: homeLL[1], h, pitch, secs: SECS });
    }
    return out;
  }, 600000);

  // 📍 Surface list: a full render, and how much it puts in the page.
  await step('list', () => p.evaluate(async gid => {
    const before = document.getElementsByTagName('*').length; let t = performance.now();
    window._rail.open('#featuresCollapsible');
    await new Promise(r => setTimeout(r, 300));
    await window._surfCols.render();
    const ms = Math.round(performance.now() - t), n1 = document.getElementsByTagName('*').length;
    // unfold the fullest folder
    t = performance.now();
    window._pjfState.open['g:' + gid] = true;
    await window._surfCols.render();
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    return { openPanelMs: ms, domNodesAdded: n1 - before, unfoldBigFolderMs: Math.round(performance.now() - t), domNodesAfterUnfold: document.getElementsByTagName('*').length, rows: document.querySelectorAll('#surf-cols *').length };
  }, home.id));

  // G: open, type a name, time to the Project column's results.
  await step('search', async () => {
    await p.mouse.click(Math.round(VW / 2), Math.round(VH * 0.6));
    let t = Date.now();
    await p.keyboard.press('g');
    await p.waitForSelector('#go-search.open', { timeout: 60000 });
    const openMs = Date.now() - t;
    const word = (somePoint && somePoint.name) || 'Pit 12';
    t = Date.now();
    await p.keyboard.type(word, { delay: 0 });
    await p.waitForFunction(w => [...document.querySelectorAll('#go-search .go-col')].some((e, i) => i === 1 && e.textContent.includes(w)), word, { timeout: 60000 }).catch(async () => { console.log('search columns', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('#go-search .go-col')].map(c => c.textContent.slice(0, 200))))); throw new Error('no result'); });
    const typeMs = Date.now() - t;
    await p.keyboard.press('Escape');
    return { openMs, typeAndResultsMs: typeMs, word };
  }, 180000);

  // One small edit (renaming a point): the save, and everything FLEX redoes after it.
  await step('edit', () => p.evaluate(async id => {
    const t = performance.now();
    await window._pjApi.record('feature.set', { feature: id, name: 'Renamed' });
    const ms = Math.round(performance.now() - t);
    return { renameOnePointMs: ms };
  }, somePoint && somePoint.id));

  // Picking what is under the mouse (a click on the map).
  await step('pick', () => p.evaluate(({ lon, lat }) => {
    const v = window.cesiumViewer;
    v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, 3000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 } });
    v.scene.render();
    const ts = [];
    for (let i = 0; i < 5; i++) { const t = performance.now(); v.scene.pick(new Cesium.Cartesian2(v.scene.canvas.clientWidth * (0.2 + i * 0.12), v.scene.canvas.clientHeight / 2)); ts.push(performance.now() - t); }
    ts.sort((a, b) => a - b);
    return { pickMs: Math.round(ts[2]) };
  }, { lon: homeLL[0], lat: homeLL[1] }));

  // Many points are drawn as dots: one far from the camera must become a full map object when the mouse comes over it.
  await step('hover', async () => {
    const at = await p.evaluate(({ lon, lat }) => {
      const v = window.cesiumViewer, F = window._pjfState;
      if (!F.light) return { why: 'not light' };
      v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, 150000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 } });
      v.scene.render();
      for (let i = 0; i < F.dots.length; i++) { const d = F.dots.get(i), w = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, d.position); if (w && w.x > v.scene.canvas.clientWidth * 0.4 && w.x < v.scene.canvas.clientWidth * 0.9 && w.y > 60 && w.y < v.scene.canvas.clientHeight - 60) return { x: w.x, y: w.y, id: d.id.pjfDot, before: F.src.entities.values.length }; }
      return { why: 'no dot in view', canvas: [v.scene.canvas.clientWidth, v.scene.canvas.clientHeight], dots: F.dots.length, promoted: F.promoted.size, camH: Math.round(v.camera.positionCartographic.height) };
    }, { lon: homeLL[0], lat: homeLL[1] });
    if (at.why) return at;
    const box = await p.locator('#cesiumContainer canvas').first().boundingBox();
    await p.mouse.move(box.x + at.x - 30, box.y + at.y - 30); await p.mouse.move(box.x + at.x, box.y + at.y, { steps: 4 });
    await p.waitForTimeout(2500);
    return p.evaluate(a => { const e = window._pjf.entityFor(a.id), F = window._pjfState; return { light: true, becameEntity: F.promoted.has(a.id), isEntity: !!(e && e.properties && e.properties.featureId.getValue() === a.id), promoted: F.promoted.size, dots: F.dots.length }; }, at);
  }, 120000);

  // ▦ Table (feature-table.js): open, filter, sort, select everything listed, move it to a new folder in one save.
  await step('table', async () => {
    const r = await p.evaluate(async () => {
      const T = window._featTable; if (!T) return { missing: true };
      const out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
      let t = performance.now(); T.open(); out.openMs = Math.round(performance.now() - t);
      const S = T.state, root = document.getElementById('feat-table');
      out.rows = S.rows.length; out.rowsBuilt = root.querySelectorAll('.ft-r').length;
      const q = root.querySelector('[data-q]'); q.value = 'pit 1'; t = performance.now(); q.dispatchEvent(new Event('input')); await wait(200);
      out.filterMs = Math.round(performance.now() - t - 200); out.listed = S.view.length;
      t = performance.now(); root.querySelector('[data-sort="lat"]').click(); out.sortMs = Math.round(performance.now() - t);
      root.querySelector('[data-act="all"]').click(); out.selected = S.sel.size;
      if (!out.selected) return out;                     // nothing listed (an empty project): nothing to move
      const before = Object.keys(window._pj.P.groups).length;
      t = performance.now(); root.querySelector('[data-act="move"]').click(); await wait(150);
      const box = document.querySelector('.pj-modal'), sel = box.querySelector('select'); sel.value = '+'; sel.dispatchEvent(new Event('change'));
      box.querySelector('input.pj-input').value = 'Sorted pits';
      [...box.querySelectorAll('button')].find(b => /Move/.test(b.textContent)).click();
      for (let i = 0; i < 600 && Object.keys(window._pj.P.groups).length === before; i++) await wait(50);
      await wait(300);
      out.moveMs = Math.round(performance.now() - t - 450);
      const g = Object.values(window._pj.P.groups).find(x => x.name === 'Sorted pits');
      out.moved = g ? Object.values(window._pj.P.features).filter(f => f.group === g.id && !f.removed).length : 0;
      out.stillSelected = S.sel.size;
      return out;
    });
    if (arg('shot', '') && !r.missing) { await p.waitForTimeout(1500); await p.screenshot({ path: String(arg('shot')) }); }
    await p.evaluate(() => window._featTable && window._featTable.close());
    return r;
  }, 300000);

  // A sync file: choosing what goes in it (the zip is about the size of the gzipped log, in "data" above).
  await step('sync', () => p.evaluate(() => {
    const pj = window._pj, t = performance.now();
    const sel = FlexLib.selectForSync(pj.proj, pj.docs, pj.P, pj.D, null, 'all');
    return { selectMs: Math.round(performance.now() - t), changes: sel.count };
  }));

  OUT.heapEndMB = crashed ? null : await heapMB().catch(() => null);
  OUT.gpu = GPU;
  console.log(JSON.stringify(OUT));
  await b.close(); server.kill(); process.exit(0);
})().catch(e => { console.error(e); try { server.kill(); } catch (_) {} process.exit(1); });
