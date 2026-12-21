// Browser check of the entrance heights check in the real page (index.html) with a made-up project folder: two caves
// placed at entrances (one with a pin) and one placed by its own coordinates. The point cloud is a stand-in with
// Potree's profile-request shape (made-up returns, noise classes among them); the terrain is a stand-in too and must
// never be asked. With no cloud the check says so and judges nothing. With the cloud it lists every placed and pinned
// station against its nearest return, names the classes and the cloud, flags what is far from the LiDAR, changes
// nothing and offers no change of height. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_entrance_heights.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexeh-'));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(T, 'projects');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8741;
const lib = require(path.join(ROOT, 'library.js'));
const { chromium } = require('playwright');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/api/lib/')) return lib.handle(q, r, u.pathname.slice(9), Object.fromEntries(u.searchParams));
  if (u.pathname.startsWith('/api/')) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{"error":"not here"}'); }
  const f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
  if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' }); r.end(b); });
}).listen(PORT, '127.0.0.1');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

// The made-up project: "Sample Hollow" (placed at A1, pinned at B7), "Example Pit" (placed at P1), "By Grid" (own coordinates).
const drive = path.join(T, 'Drive'), proj = path.join(drive, 'Sample Ridge');
const L = path.join(proj, '.flex', 'logs');
fs.mkdirSync(path.join(L, 'project'), { recursive: true });
fs.writeFileSync(path.join(proj, '.flex', 'project.json'), JSON.stringify({ id: 'pp1', name: 'Sample Ridge' }));
const E = (seq, x) => JSON.stringify(Object.assign({ id: 'pcT.' + seq, dev: 'pcT', seq, t: '2026-02-01T10:00:0' + seq + 'Z', who: 'Tester' }, x)) + '\n';
fs.writeFileSync(path.join(L, 'project', 'log-pcT.jsonl'), [
  E(1, { op: 'project.set', name: 'Sample Ridge' }),
  E(2, { op: 'cavefile.set', file: 'Sample Hollow.plt', h: 'a'.repeat(64), ext: 'plt', place: { mode: 'anchor', station: 'A1', lat: 10.0001, lon: 20.0001, elev: 500, controlPoints: [{ station: 'B7', lat: 10.002, lon: 20.003, elev: 512.4 }] } }),
  E(3, { op: 'cavefile.set', file: 'Example Pit.plt', h: 'b'.repeat(64), ext: 'plt', place: { mode: 'anchor', station: 'P1', lat: 10.01, lon: 20.01, elev: 640 } }),
  E(4, { op: 'cavefile.set', file: 'By Grid.plt', h: 'c'.repeat(64), ext: 'plt', place: { mode: 'utm', zone: 10 } }),
].join(''));

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjfState, null, { timeout: 30000 });
  await p.evaluate(d => { localStorage.setItem('flex.author', 'Tester'); localStorage.setItem('flex.openFolder.last', d); window._pjWs = undefined; }, drive);
  await p.evaluate(() => { window._pjApi.openFolder(); });
  await p.waitForSelector('.pjo-dir.pjo-proj');
  await p.click('.pjo-dir.pjo-proj');
  await p.click('.pj-modal button:has-text("Open this folder")');
  await p.waitForFunction(() => window._pj.pid === 'pp1');
  ok('the rules are loaded', await p.evaluate(() => !!window._entranceHeights && typeof window._entranceHeights.read === 'function'));

  // The terrain must never be asked; no point cloud yet.
  await p.evaluate(() => {
    window._terrainAsked = 0;
    window._groundH = Object.assign(window._groundH || {}, { measureMany: async list => { window._terrainAsked++; return list.map(() => ({ h: 999, t: 'world', exact: true })); }, measure: async () => { window._terrainAsked++; return { h: 999, t: 'world', exact: true }; } });
    window.potreeViewer = { scene: { pointclouds: [] } };
    window._pjf.render();
  });
  await p.waitForSelector('#pjf-heights-check', { state: 'attached' });
  ok('the button says what it checks against', /Check 3 entrance heights against the LiDAR/.test(await p.textContent('#pjf-heights-check')));
  ok('the note says every class is read and the terrain is not used', /every return of every class within 3 m/.test(await p.textContent('#pjf-tags')) && /noise included/.test(await p.textContent('#pjf-tags')) && /The terrain is not used/.test(await p.textContent('#pjf-tags')));
  const before = await p.evaluate(() => JSON.stringify(window._pj.P.cavefiles));
  await p.evaluate(() => window._pjfState.checkHeights());
  await p.waitForSelector('.pjf-height', { state: 'attached' });
  let rows = await p.$$eval('.pjf-height', a => a.map(x => ({ c: x.className, t: x.querySelector('.pj-item-t').textContent, s: [...x.querySelectorAll('.pj-sub')].map(q => q.textContent), b: [...x.querySelectorAll('button')].map(q => q.textContent) })));
  ok('no point cloud: every entrance is unknown, none a match, none flagged', rows.length === 4 && rows.filter(r => /pjf-height-unknown/.test(r.c)).length === 3 && rows.every(r => !/pjf-height-(ok|off)/.test(r.c)) && rows.filter(r => /LiDAR unknown: no point cloud is loaded/.test(r.s[0])).length === 3, rows);
  ok('…and the section says to load the LiDAR', /No point cloud is loaded, so nothing could be checked/.test(await p.textContent('#pjf-tags')) && /Entrance heights \(3 unknown\)/.test(await p.textContent('#pjf-tags')));
  ok('…the terrain was not asked instead', await p.evaluate(() => window._terrainAsked === 0));

  // A stand-in cloud in a made-up flat frame (metres east / north of 20, 10): returns around A1 and P1, none at B7.
  await p.evaluate(() => {
    const MX = 111320 * Math.cos(10 * Math.PI / 180), MY = 110540;
    window.proj4 = () => ({ forward: q => [20 + q[0] / MX, 10 + q[1] / MY], inverse: q => [(q[0] - 20) * MX, (q[1] - 10) * MY] });
    window._pcFrame = undefined;
    const at = (lon, lat) => [(lon - 20) * MX, (lat - 10) * MY];
    const A1 = at(20.0001, 10.0001), P1 = at(20.01, 10.01);
    const list = [[A1[0] + 0.3, A1[1], 500.3, 2], [A1[0] - 1, A1[1] + 1, 499.5, 2], [A1[0], A1[1] - 0.5, 497.9, 7], [A1[0] + 2, A1[1], 508, 5],
      [P1[0] + 0.5, P1[1], 651.2, 2], [P1[0], P1[1] + 1, 650.8, 2], [P1[0] - 0.4, P1[1], 646.5, 7], [P1[0] + 1, P1[1] - 1, 646, 7], [P1[0], P1[1] + 2, 660, 18]];
    const pc = { name: 'Sample cloud', visible: true, projection: 'made-up', position: { x: 0, y: 0, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }, profileRequests: [] };
    pc.getPointsInProfile = (profile, maxDepth, cb) => {
      const a = profile.points[0], b = profile.points[1], half = profile.width / 2;
      const inside = list.filter(q => q[0] >= Math.min(a.x, b.x) && q[0] <= Math.max(a.x, b.x) && Math.abs(q[1] - a.y) <= half);
      const req = { pointcloud: pc, cancel() { cb.onCancel(); }, update() {
        const position = new Float32Array(inside.length * 3), classification = new Uint8Array(inside.length);
        inside.forEach((q, i) => { position.set([q[0], q[1], q[2]], i * 3); classification[i] = q[3]; });
        pc.profileRequests.splice(pc.profileRequests.indexOf(req), 1);
        if (inside.length) cb.onProgress({ request: req, points: { segments: [{ points: { numPoints: inside.length, data: { position, classification } } }] } });
        cb.onFinish({ request: req });
      } };
      pc.profileRequests.push(req);
      return req;
    };
    window.potreeViewer = { scene: { pointclouds: [pc, Object.assign({}, pc, { name: 'Hidden cloud', visible: false })] } };
  });
  await p.evaluate(() => window._pjfState.checkHeights());
  await p.waitForFunction(() => /away from the LiDAR/.test(document.getElementById('pjf-tags').textContent));
  rows = await p.$$eval('.pjf-height', a => a.map(x => ({ c: x.className, t: x.querySelector('.pj-item-t').textContent, s: [...x.querySelectorAll('.pj-sub')].map(q => q.textContent), b: [...x.querySelectorAll('button')].map(q => q.textContent) })));
  ok('four rows: the flagged one first, then the unknown pin, the match, the skipped file', rows.length === 4 && /pjf-height-off/.test(rows[0].c) && /Example Pit · station P1/.test(rows[0].t) && /pjf-height-unknown/.test(rows[1].c) && /station B7 · 🎯 pin/.test(rows[1].t) && /pjf-height-ok/.test(rows[2].c) && /pjf-height-skipped/.test(rows[3].c), rows.map(r => r.c + ' ' + r.t));
  ok('the flagged row: stored height, nearest return, how far, its class', /Placed at 640\.0 m · nearest return 6\.\d m away \(6\.\d m below it, low noise\)/.test(rows[0].s[0]), rows[0].s);
  ok('…with every class around it counted, noise included, and the cloud named', /5 returns within 3 m, 646\.0 m to 660\.0 m · ground 2, low noise 2, high noise 1 · Sample cloud/.test(rows[0].s[1]), rows[0].s);
  ok('the match is judged by the LiDAR', /Placed at 500\.0 m · nearest return 0\.\d m away \(0\.3 m below it, ground\)/.test(rows[2].s[0]) && /4 returns within 3 m/.test(rows[2].s[1]) && /low noise 1/.test(rows[2].s[1]) && /high vegetation 1/.test(rows[2].s[1]), rows[2].s);
  ok('a pin with no return near it is unknown, not judged by anything else', /Pinned at 512\.4 m · LiDAR unknown: no return within 3 m in the loaded cloud/.test(rows[1].s[0]), rows[1].s);
  ok('a file placed by its own coordinates is listed as not checked', /By Grid/.test(rows[3].t) && /Not checked/.test(rows[3].s[0]) && !rows[3].b.length, rows[3]);
  ok('no row offers to change a height; only Go there', rows.slice(0, 3).every(r => r.b.join() === 'Go there') && !/ground height/i.test(await p.textContent('#pjf-tags')), rows.map(r => r.b));
  ok('the section names the cloud it read (the hidden one is not read)', /Read from the cloud Sample cloud\./.test(await p.textContent('#pjf-tags')) && !/Hidden cloud/.test(await p.textContent('#pjf-tags')));
  ok('the title counts the flagged ones', /Entrance heights \(1 away from the LiDAR\)/.test(await p.textContent('#pjf-tags')));
  ok('the check changed nothing and never asked the terrain', await p.evaluate(x => JSON.stringify(window._pj.P.cavefiles) === x && window._terrainAsked === 0, before));

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED after ' + pass + ' passed', e.message); process.exit(1); });
