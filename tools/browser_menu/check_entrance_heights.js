// Browser check of the entrance heights check in the real page (index.html) with a made-up project folder: two caves
// placed at entrances (one with a pin) and one placed by its own coordinates. The ground is a stand-in for
// ground-height.js (no terrain is fetched). The check lists every placed and pinned station against the ground, flags
// the ones further than the tolerance, changes nothing by itself, and "Set to the ground height…" stores the new
// height only after the question. Not part of tools/test_*.js: it needs Playwright and Chromium.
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
  ok('the rules are loaded', await p.evaluate(() => !!window._entranceHeights && typeof window._entranceHeights.rows === 'function'));

  // The ground: A1 fits (500.6), B7 fits (512.0), P1 is 11 m under a project DEM (651).
  await p.evaluate(() => {
    const H = { '20.0001,10.0001': 500.6, '20.003,10.002': 512, '20.01,10.01': 651 };
    window._asked = 0;
    window._groundH = Object.assign(window._groundH || {}, { measureMany: async list => { window._asked++; return list.map(c => ({ h: H[c[0] + ',' + c[1]], t: c[0] === 20.01 ? 'world+abc' : 'world', exact: true })); } });
    window._pjf && window._pjf.render && window._pjf.render();
  });
  await p.waitForSelector('#pjf-heights-check', { state: 'attached' });
  ok('the button names what it will check; nothing is asked before it is pressed', /Check 3 entrance heights/.test(await p.textContent('#pjf-heights-check')) && await p.evaluate(() => window._asked === 0));
  const before = await p.evaluate(() => JSON.stringify(window._pj.P.cavefiles));
  await p.evaluate(() => window._pjfState.checkHeights());
  await p.waitForSelector('.pjf-height', { state: 'attached' });
  const rows = await p.$$eval('.pjf-height', a => a.map(x => ({ c: x.className, t: x.querySelector('.pj-item-t').textContent, s: x.querySelector('.pj-sub').textContent, b: [...x.querySelectorAll('button')].map(q => q.textContent) })));
  ok('four rows, the flagged one first, the skipped one last', rows.length === 4 && /pjf-height-off/.test(rows[0].c) && /Example Pit · station P1/.test(rows[0].t) && /pjf-height-skipped/.test(rows[3].c), rows);
  ok('the flagged row says how far and which terrain', /Placed at 640\.0 m · ground now 651\.0 m \(project DEM\) · 11\.0 m below the ground/.test(rows[0].s), rows[0].s);
  ok('…and offers the ground height; the rows that fit do not', rows[0].b.join() === 'Go there,Set to the ground height…' && rows[1].b.join() === 'Go there' && rows[2].b.join() === 'Go there', rows.map(r => r.b));
  ok('the pin is its own row', rows.some(r => /Sample Hollow · station B7 · 🎯 pin/.test(r.t) && /Pinned at 512\.4 m/.test(r.s)), rows);
  ok('a file placed by its own coordinates is listed as not checked', /By Grid/.test(rows[3].t) && /Not checked/.test(rows[3].s) && !rows[3].b.length, rows[3]);
  ok('the section title counts the flagged ones', /Entrance heights \(1 off the ground\)/.test(await p.textContent('#pjf-tags')));
  ok('the check changed nothing, in one batch', await p.evaluate(x => JSON.stringify(window._pj.P.cavefiles) === x && window._asked === 1, before));

  // Set to the ground height: asked first; Cancel keeps the height.
  await p.evaluate(() => document.querySelector('.pjf-height-off button:nth-of-type(2)').click());
  await p.waitForSelector('.pj-modal');
  const q = await p.textContent('.pj-modal');
  ok('the question gives both heights and what moves', /Stored now: 640\.0 m/.test(q) && /Ground now: 651\.0 m \(project DEM\)/.test(q) && /whole cave moves/.test(q), q);
  await p.click('.pj-modal button:has-text("Cancel")');
  ok('Cancel keeps the height', await p.evaluate(() => window._pj.P.cavefiles['Example Pit.plt'].place.elev === 640));
  await p.evaluate(() => document.querySelector('.pjf-height-off button:nth-of-type(2)').click());
  await p.click('.pj-modal button:has-text("Set to 651.0 m")');
  await p.waitForFunction(() => window._pj.P.cavefiles['Example Pit.plt'].place.elev === 651);
  ok('the placement keeps everything else', await p.evaluate(() => { const pl = window._pj.P.cavefiles['Example Pit.plt'].place; return pl.mode === 'anchor' && pl.station === 'P1' && pl.lat === 10.01 && pl.lon === 20.01; }));
  await p.waitForFunction(() => /all on the ground/.test(document.getElementById('pjf-tags').textContent));
  ok('the other cave was not touched', await p.evaluate(() => { const pl = window._pj.P.cavefiles['Sample Hollow.plt'].place; return pl.elev === 500 && pl.controlPoints[0].elev === 512.4; }));

  // New terrain: the old answer is dropped.
  await p.evaluate(() => window.dispatchEvent(new Event('flex-terrain-changed')));
  ok('a terrain change clears the result', await p.evaluate(() => !document.querySelector('.pjf-height') || !window._pjfState.heights));

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED after ' + pass + ' passed', e.message); process.exit(1); });
