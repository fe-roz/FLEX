// Browser check of Colour by → Scans, computer and phone, all made up: lines, dots and walls are green where a survey scan is
// tagged and red where none is; a scan added or removed recolours them; on the phone a map made without documents says so and
// paints nothing red. Not part of tools/test_*.js; what it needs: see check_scans.js.
//
//   node tools/browser_menu/check_scan_colours.js [--shot folder] [--python <python>] [--only computer | phone]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..'), FL = require('../../viewer_build/libs/flexlib.js');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const H = n => String(n).repeat(64);
const doc = (cave, id, spec) => ({ op: 'doc.add', doc: id, who: 'T', title: 'Survey ' + id + ' (made up)', kind: 'notes', pages: [{ h: H(1), ext: 'jpg', w: 10, ht: 10, name: 'page 1' }], tags: [`area:${cave}:${spec}`] });

(async () => {
  const only = arg('only', '');
  // ── On the computer ──
  if (only !== 'phone') {
  const { b, p, look, shot } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.evaluate(() => { const imp = window._caveImports[0]; Object.assign(imp.displayOptions, { passageMode: 'smooth', showStations: true, passageOpacity: 0.6 }); window._setCaveColourMode('scan'); });
  // What is drawn: the walls' colours as handed to Cesium, the dots', and the answer for a shot.
  const seen = () => p.evaluate(() => {
    const imp = window._caveImports[0], S = window._caveScans(imp), kind = c => (c[1] > 0.7 ? 'green' : c[0] > 0.9 ? 'red' : 'grey'), n = { green: 0, red: 0, grey: 0 }, dots = {};
    const pts = imp._stationLayer.points; for (let i = 0; i < pts.length; i++) { const c = pts.get(i).color; n[kind([c.red, c.green, c.blue])]++; }
    [['P30_10', 'P30_11'], ['P30_40', 'P30_41'], ['P31_10', 'P31_11']].forEach(([a, c]) => { dots[a] = kind(S.shot(a, c, a.split('_')[0])); });
    return { n, dots, legend: document.getElementById('lp-cave-colour-legend').textContent };
  });
  let s = await seen();
  ok('no scans: all missing', s.n.green === 0 && s.n.red > 5000 && /\(0%/.test(s.legend) && /Missing/.test(s.legend), s);
  await p.evaluate(async e => { await window._pjApi.recordMany(e, 'docs'); window._pjApi.refresh('doc.add'); }, [doc('c1', 'one', 'P30_0~P30_30'), doc('c1', 'two', 'P31_0~P31_99')]);
  await p.waitForTimeout(3000);
  s = await seen();
  ok('scans added: their stations turn green, the rest stays red', s.n.green === 131 && s.dots.P30_10 === 'green' && s.dots.P30_40 === 'red' && s.dots.P31_10 === 'green', s);
  ok('the legend says how much', /\([12]%/.test(s.legend), s.legend);
  await look('P30_30', 70); await shot('computer'); await look('P30_30', 9, -35); await shot('computer-walls');
  // Green and red on the screen where the walls are: the picture itself.
  const px = await p.evaluate(() => new Promise(done => { const v = window.cesiumViewer; const off = v.scene.postRender.addEventListener(() => { off(); const c = document.createElement('canvas'); c.width = v.canvas.width; c.height = v.canvas.height; const g = c.getContext('2d'); g.drawImage(v.canvas, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, n = { green: 0, red: 0 }; for (let i = 0; i < d.length; i += 4) { const [r, G, B] = [d[i], d[i + 1], d[i + 2]]; if (G > 60 && G > 1.6 * r) n.green++; else if (r > 60 && r > 2 * G) n.red++; } done(n); }); v.scene.requestRender(); }));
  ok('the walls are drawn green and red', px.green > 2000 && px.red > 2000, px);
  await p.evaluate(() => window._pjApi.record('doc.del', { doc: 'two' }, 'docs')); await p.waitForTimeout(3000);
  s = await seen(); ok('a scan removed: red again', s.n.green === 31 && s.dots.P31_10 === 'red', s);
  await p.evaluate(() => { const l = document.getElementById('lp-cave-colour-modes'); for (let e = l; e; e = e.parentElement) if (e.classList && e.classList.contains('collapse')) e.classList.add('show'); l.scrollIntoView(); });
  await p.waitForTimeout(400); await shot('computer-panel');
  ok('another colour, and back to surveys', await p.evaluate(() => { window._setCaveColourMode('elev'); window._setCaveColourMode('survey'); return document.getElementById('lp-cave-colour-legend').style.display === 'none'; }));
  ok('computer: no errors', !errs.length, errs);
  await b.close();
  }

  // ── On the phone ──
  if (only !== 'computer') {
  const b = await require(path.join(String(arg('kit', path.join(os.homedir(), 'flex-tests'))).replace(/^~/, os.homedir()), 'node_modules/playwright')).chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexscancol-')), CID = 'cavetest01';
  const E = (seq, x) => Object.assign({ id: 't.' + seq, dev: 't', seq, t: '2026-10-04T00:00:00Z' }, x);
  const inp = path.join(T, 'in.json'), jpg = path.join(T, 'p.jpg');
  fs.writeFileSync(jpg, Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const input = { project: { id: 'pjtest0001', name: 'Made up' }, caves: [{ id: CID, name: 'Cave Ridge' }], entries: [E(1, doc(CID, 'one', 'A1~A4'))], pages: [{ h: H(1), ext: 'jpg', path: jpg, size: fs.statSync(jpg).size }], docs: 1, groups: [], summary: [], skipped: {}, bytes: 1 };
  fs.writeFileSync(inp, JSON.stringify(input));
  const none = path.join(T, 'none.json'); fs.writeFileSync(none, JSON.stringify(Object.assign({}, input, { entries: [], pages: [], docs: 0 })));
  const mk = (n, ...a) => cp.execFileSync(arg('python', 'python3'), [path.join(ROOT, 'tools/make_synthetic_export.py'), path.join(T, n), ...a], { stdio: 'ignore' });
  mk('with', '--docs', '--docs-input', inp); mk('without', '--docs', '--docs-input', none);
  const srv = http.createServer((q, a) => { const f = path.join(T, path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); fs.readFile(f, (e, d) => { a.writeHead(e ? 404 : 200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg' }[path.extname(f)] || 'application/octet-stream' }); a.end(e ? '' : d); }); });
  await new Promise(done => srv.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${srv.address().port}`;
  const open = async n => {
    const cx = await b.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }), m = await cx.newPage(); m.errs = [];
    m.on('pageerror', e => m.errs.push(String(e)));
    await m.route('**/*', q => (q.request().url().startsWith(at) || /^(data|blob):/.test(q.request().url()) ? q.continue() : q.abort()));
    await m.goto(`${at}/${n}/viewer.html`);
    await m.waitForFunction('typeof stationMap !== "undefined" && stationMap.size > 5 && ffReady && passageMesh', null, { timeout: 60000 });
    await m.waitForTimeout(800); await m.evaluate('ffClearHelp()');
    return m;
  };
  const state = m => m.evaluate(() => {
    const kind = (A, i) => (A[i + 1] > 0.7 ? 'green' : A[i] > 0.9 ? 'red' : 'grey'), n = { green: 0, red: 0, grey: 0 }, L = caveLines.geometry.attributes.color.array, w = Object.assign({}, n), W = passageMesh.userData.meshes[0].geometry.attributes.color.array;
    for (let v = 0; v < L.length / 4; v += 2) n[kind(L, 4 * v)]++;
    for (let v = 0; v < W.length / 4; v++) w[kind(W, 4 * v)]++;
    return { mode: colourMode, n, w, dot: ['A2', 'A6'].map(x => stationMap.get('Cave Ridge|' + x)._dispColor), legend: document.getElementById('depth-legend').innerText.replace(/\s+/g, ' ') };
  });
  const m = await open('with');
  const boxes = () => m.evaluate(() => { const I = passageMesh.userData.fullIndex, C = passageMesh.userData.meshes[0].geometry.attributes.color.array, k = v => (C[4 * v + 1] > 0.7 ? 1 : 0); let mixed = 0; for (let i = 0; i < I.length; i += 3) if (k(I[i]) !== k(I[i + 1]) || k(I[i]) !== k(I[i + 2])) mixed++; return { mixed, tris: I.length / 3 }; });
  const base = await m.evaluate(() => { colourMode = 0; applyColourMode(); return [...passageMesh.userData.meshes[0].geometry.attributes.color.array.slice(0, 400)].join(); });
  await m.evaluate(() => { colourMode = 3; document.getElementById('btn-colour').click(); });
  let q = await state(m);
  ok('phone: the colour button reaches Scans; lines and walls green and red', q.mode === 4 && q.n.green >= 3 && q.n.red >= 3 && q.w.green >= 24 && q.w.red >= 24 && q.n.grey === 0, q);
  { const x = await boxes(); ok('phone: a shot’s box is one colour, end to end', x.mixed === 0, x); }
  ok('phone: dots and legend too', q.dot[0] === '#3ccf6e' && q.dot[1] === '#ff3b47' && /Have a scan \(\d+%\) Missing/.test(q.legend), q);
  if (arg('shot')) { await m.evaluate(() => { wallMode = 0; applyWallMode(); const x = stationMap.get('Cave Ridge|A4'); flyToPoint(x.pos, 70); }); await m.waitForTimeout(2500); await m.screenshot({ path: path.join(arg('shot'), 'phone.png') });
    await m.evaluate(() => { if (typeof openSheet === 'function') openSheet('display'); }); await m.waitForTimeout(500); await m.screenshot({ path: path.join(arg('shot'), 'phone-sheet.png') }); await m.evaluate('closeSheet()'); }
  await m.evaluate(cid => ffRecord('doc.add', { doc: 'mine', title: 'New (made up)', kind: 'notes', pages: [{ h: '2'.repeat(64), ext: 'jpg' }], tags: [`area:${cid}:A5~A9`] }, null, 'docs'), CID);
  await m.waitForTimeout(300);
  const q2 = await state(m); ok('phone: a scan added on the phone turns its part green', q2.n.green > q.n.green && q2.dot[1] === '#3ccf6e', q2);
  // Nothing keeps drawing once it is shown.
  await m.waitForTimeout(3000);
  const draws = await m.evaluate(() => new Promise(done => { const r = renderer.info.render.frame; setTimeout(() => done(renderer.info.render.frame - r), 2000); }));
  ok('phone: no redraws while nothing changes', draws <= 1, draws);
  ok('phone: back to survey colours, as they were', await m.evaluate(base => { ffRebuildCave(); colourMode = 0; applyColourMode(); return [...passageMesh.userData.meshes[0].geometry.attributes.color.array.slice(0, 400)].join() === base; }, base));
  const o = await open('without');
  await o.evaluate(() => { colourMode = 3; document.getElementById('btn-colour').click(); });
  ok('phone, a map without documents: the button passes Scans by', (await state(o)).mode === 5);
  await o.evaluate(() => { colourMode = 4; applyColourMode(); });
  const w = await state(o); ok('…and a kept choice shows grey and says why, never red', w.n.red === 0 && w.n.green === 0 && w.w.red === 0 && /made without scans/.test(w.legend), w);
  ok('phone: no errors', !m.errs.length && !o.errs.length, [m.errs, o.errs]);
  srv.close(); fs.rmSync(T, { recursive: true, force: true });
  await b.close();
  }
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
