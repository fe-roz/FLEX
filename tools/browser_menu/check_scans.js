// Browser check of survey scans, computer and phone, all made up: a two-page scan tagged to a range of stations the way an
// import adds it (POST blob, append-many), then a click on a station lists it, opens it at the page of that station, zoom,
// drag, turn pages; and the same document in an export opened as on the phone with no network: tap, pinch, double tap,
// turn pages, Back closes the scan and not the map. Not part of tools/test_*.js; what it needs: cave_app.js, and Python
// with numpy, Pillow and pygltflib for the made-up export.
//
//   node tools/browser_menu/check_scans.js [--shot folder] [--python <python>]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..'), FL = require('../../viewer_build/libs/flexlib.js'), { collect } = require('../../export_docs.js');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const near = (a, b, d = 3) => Math.abs(a - b) <= d;

(async () => {
  const { b, p, look, click, shot } = await require('./cave_app.js')();
  // Two made-up pages of small handwriting-sized numbers, 1850 x 2400.
  const pages = [];
  for (const n of [1, 2]) pages.push(Buffer.from((await p.evaluate(n => { const c = document.createElement('canvas'); c.width = 1850; c.height = 2400; const g = c.getContext('2d');
    g.fillStyle = '#fdfcf4'; g.fillRect(0, 0, 1850, 2400); g.fillStyle = '#223'; g.font = 'italic 34px serif'; g.fillText('Made-up page ' + n, 80, 90);
    for (let r = 0; r < 40; r++) g.fillText([`X${r}`, `X${r + 1}`, (r * 7.3 % 90).toFixed(1), (r * 37 % 360).toFixed(1), (r * 3 % 40 - 20).toFixed(1)].join('          '), 80, 170 + r * 55);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1]; }, n)), 'base64'));
  const h = pages.map(sha), base = new URL(p.url()).origin;
  const entry = (cave, a, c, d) => ({ op: 'doc.add', doc: 'scan000000000001', who: 'T', title: 'Survey X (made up)', kind: 'notes', date: '2026-10-03',
    pages: [{ h: h[0], ext: 'jpg', w: 1850, ht: 2400, name: 'page 1', targets: [`area:${cave}:${a}~${c}`] }, { h: h[1], ext: 'jpg', w: 1850, ht: 2400, name: 'page 2', targets: [`area:${cave}:${d}`] }], tags: [`area:${cave}:${a}~${c},${d}`] });

  // ── On the computer ──
  for (const x of pages) await fetch(base + '/api/lib/blob?ext=jpg&project=big', { method: 'POST', body: x });
  const r = await (await fetch(base + '/api/lib/append-many?scope=docs&project=big', { method: 'POST', body: JSON.stringify([entry('c1', 'P30_40', 'P30_49', 'P30_50')]) })).json();
  ok('added through the server', r.n === 1, r);
  await p.evaluate(() => window._pj._setProject('big', { keep: true }));
  await p.addStyleTag({ content: '#pj-card, #pj-card * { pointer-events: auto !important; }' });
  await look('P30_50', 20);
  let s = await click('P30_50', 'P30_51', 0.04);
  ok('a click selects the station', s.station === 'P30_50', s);
  const row = p.locator('[data-doc="scan000000000001"]:visible').first();
  ok('its scan is listed, with the page', /Survey X/.test(await row.innerText()) && /page 2/.test(await row.innerText()));
  await shot('station');
  await row.evaluate(e => e.click());
  const view = () => p.evaluate(() => { const im = document.querySelector('#pj-gallery .pjg-img'), r = im.getBoundingClientRect(), f = im.parentElement.getBoundingClientRect(); return { w: r.width, x: r.x, y: r.y, r: r.right, b: r.bottom, nat: im.naturalWidth, n: document.querySelector('.pjg-title').textContent, f: [f.x, f.y, f.right, f.bottom] }; });
  await p.waitForFunction(() => (document.querySelector('#pj-gallery .pjg-img') || {}).naturalWidth > 0);
  const v0 = await view();
  ok('it opens at the page of that station, whole', /2 \/ 2/.test(v0.n) && v0.nat === 1850 && v0.b <= v0.f[3] + 1, v0);
  await shot('page');
  const P = [v0.x + v0.w * 0.25, v0.y + (v0.b - v0.y) * 0.3];
  await p.mouse.move(...P); for (let i = 0; i < 8; i++) await p.mouse.wheel(0, -120);
  const v1 = await view(), z = v1.w / v0.w;
  ok('the wheel zooms at the pointer', z > 4 && near(v1.x + v1.w * 0.25, P[0]) && near(v1.y + (v1.b - v1.y) * 0.3, P[1]), { z, v1 });
  await shot('zoomed');
  await p.mouse.down(); await p.mouse.move(P[0] - 60, P[1] - 40, { steps: 4 }); await p.mouse.up();
  const v2 = await view();
  ok('dragging moves it', near(v2.x, v1.x - 60) && near(v2.y, v1.y - 40), { v1, v2 });
  await p.mouse.down(); await p.mouse.move(P[0] + 5000, P[1], { steps: 3 }); await p.mouse.up();
  ok('it cannot be dragged out of sight', (await view()).x <= (v0.f[0] + v0.f[2]) / 2 + 3, await view());
  await p.mouse.dblclick(...P);
  ok('double click: the whole page again', near((await view()).w, v0.w));
  await p.mouse.dblclick(...P); await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('#pj-gallery .pjg-img').naturalWidth > 0);
  const v3 = await view(); ok('the other page starts whole', /1 \/ 2/.test(v3.n) && near(v3.w, v0.w), v3);
  await p.keyboard.press('Escape');
  ok('Esc closes it', await p.evaluate(() => !document.getElementById('pj-gallery').classList.contains('open')));
  const info = await (await fetch(base + '/api/export/docs-info?project=big')).json();
  ok('a phone map would carry it', info.docs === 1 && info.pages === 2 && info.bytes === pages[0].length + pages[1].length, info);

  await p.close();                     // (it draws a globe: the taps below are timed)

  // ── On the phone: the export's own rules pick the pages, the made-up export carries them ──
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexscans-')), PID = 'pjtest0001', CID = 'cavetest01';
  const file = i => { const f = path.join(T, h[i] + '.jpg'); fs.writeFileSync(f, pages[i]); return f; }, files = { [h[0] + '.jpg']: file(0), [h[1] + '.jpg']: file(1) };
  const E = (seq, x) => JSON.stringify(Object.assign({ id: 't.' + seq, dev: 't', seq, t: '2026-10-04T00:00:00Z', who: 'T' }, x));
  const lib = { read: sc => (sc === FL.DOCS ? [E(1, entry(CID, 'A1', 'A4', 'A5'))] : [E(1, { op: 'project.set', name: 'Made up' }), E(2, { op: 'cave.set', cave: CID, name: 'Cave Ridge' })]).join('\n'), blobPath: n => files[n] || null };
  const inp = path.join(T, 'in.json'), out = path.join(T, 'export');
  fs.writeFileSync(inp, JSON.stringify(collect(lib, PID, [CID])));
  cp.execFileSync(arg('python', 'python3'), [path.join(ROOT, 'tools/make_synthetic_export.py'), out, '--docs', '--docs-input', inp, '--docs-inline-cap', '0'], { stdio: 'ignore' });
  const srv = http.createServer((q, a) => { const f = path.join(out, path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); fs.readFile(f, (e, d) => { a.writeHead(e ? 404 : 200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.json': 'application/json' }[path.extname(f)] || 'application/octet-stream' }); a.end(d); }); });
  await new Promise(done => srv.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${srv.address().port}`, cx = await b.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true }), m = await cx.newPage(), errs = [];
  m.on('pageerror', e => errs.push(String(e)));
  await m.route('**/*', q => (q.request().url().startsWith(at) || /^(data|blob):/.test(q.request().url()) ? q.continue() : q.abort()));      // no network
  await m.goto(at + '/libs/flexlib.js'); await m.goto(at + '/viewer.html');
  await m.waitForFunction('typeof stationMap !== "undefined" && stationMap.size > 5 && ffReady', null, { timeout: 60000 }).catch(() => {});
  await m.waitForTimeout(1000);
  await m.evaluate('ffClearHelp()'); await m.waitForTimeout(400);
  await m.evaluate('selectStation(stationMap.get("Cave Ridge|A3"))');
  const mr = m.locator('.ffd-doc[data-doc="scan000000000001"]:visible').first();
  await mr.waitFor({ timeout: 10000 });
  ok('phone: the station lists its scan, with the page', /page 1/.test(await mr.innerText()), await mr.innerText());
  await mr.scrollIntoViewIfNeeded(); await m.waitForTimeout(300);
  if (arg('shot')) await m.screenshot({ path: path.join(arg('shot'), 'phone-station.png') });
  await mr.tap();
  await m.waitForFunction(() => (document.querySelector('.ffg-img') || {}).naturalWidth > 0);
  const mv = () => m.evaluate(() => { const r = document.querySelector('.ffg-img').getBoundingClientRect(), f = document.querySelector('.ffg-stage').getBoundingClientRect(); return { w: r.width, h: r.height, x: r.x, y: r.y, n: document.querySelector('.ffg-count').textContent, open: document.getElementById('ff-gallery').classList.contains('open'), f: [f.x, f.y, f.right, f.bottom] }; });
  const m0 = await mv(); ok('phone: opens page 1, whole', /1 \/ 2/.test(m0.n) && m0.w <= 412.5, m0);
  if (arg('shot')) await m.screenshot({ path: path.join(arg('shot'), 'phone-page.png') });
  const cdp = await cx.newCDPSession(m), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const Q = [m0.x + m0.w * 0.3, m0.y + m0.h * 0.3];
  await touch('touchStart', [[Q[0] - 20, Q[1]]]); await touch('touchStart', [[Q[0] - 20, Q[1]], [Q[0] + 20, Q[1]]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[Q[0] - 20 - 10 * i, Q[1]], [Q[0] + 20 + 10 * i, Q[1]]]);
  await touch('touchEnd', []); await m.waitForTimeout(200);
  const m1 = await mv(); ok('phone: a pinch zooms between the fingers', m1.w / m0.w > 3.5 && near(m1.x + m1.w * 0.3, Q[0], 6) && near(m1.y + m1.h * 0.3, Q[1], 6), { m0, m1 });
  if (arg('shot')) await m.screenshot({ path: path.join(arg('shot'), 'phone-zoomed.png') });
  const dbl = async (x, y) => { for (let i = 0; i < 2; i++) { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); await m.waitForTimeout(80); } await m.waitForTimeout(150); };
  await dbl(...Q); ok('phone: double tap, the whole page', near((await mv()).w, m0.w), await mv());
  await dbl(...Q); ok('phone: double tap again, closer', near((await mv()).w, m0.w * 3, 5), await mv());
  await m.tap('.ffg-next'); await m.waitForTimeout(400);
  const m2 = await mv(); ok('phone: the next page, whole', /2 \/ 2/.test(m2.n) && near(m2.w, m0.w), m2);
  await touch('touchStart', [[100, 400]]); for (let x = 100; x <= 300; x += 40) await touch('touchMove', [[x, 400]]); await touch('touchEnd', []); await m.waitForTimeout(400);
  ok('phone: a swipe turns back', /1 \/ 2/.test((await mv()).n), await mv());
  await m.goBack(); await m.waitForTimeout(300);
  ok('phone: Back closes the scan and stays in the map', /viewer\.html/.test(m.url()) && !(await mv()).open);
  ok('phone: the page picture is let go', await m.evaluate(() => !document.querySelector('.ffg-img').getAttribute('src')));
  await mr.tap(); await m.waitForTimeout(300); await m.tap('.ffg-x'); await m.waitForTimeout(300);
  await mr.tap(); await m.waitForTimeout(300); ok('phone: opens again after ✕', (await mv()).open);
  await m.tap('.ffg-x'); await m.waitForTimeout(300);
  ok('phone: ✕ leaves nothing behind for Back', await m.evaluate(() => !(history.state && history.state.ffScan)) && !(await mv()).open);
  await m.goBack(); ok('phone: Back then leaves the map, as before', !/viewer\.html/.test(m.url()), m.url());
  ok('phone: no errors', !errs.length, errs);
  console.log(`${pass} passed, ${fail} failed`);
  srv.close(); fs.rmSync(T, { recursive: true, force: true });
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
