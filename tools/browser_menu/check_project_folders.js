// Browser check of phase 1's project folders in the real page (index.html) with a made-up shared folder:
// Open a project folder… (the folder list, opening a FLEX project, nothing written into it by opening it), and a
// change written by "another computer" right after opening is noticed (the baseline is taken when the project loads).
// The project library is library.js on a temp folder; other /api/ routes answer 404 (no Cesium, no CDN: the 3D
// workspace is stood in for). Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_project_folders.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexpf-'));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(T, 'projects');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8733;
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

// A friend's project, as a synced drive brings it.
const drive = path.join(T, 'Drive'), shared = path.join(drive, 'Sample Ridge'), logs = path.join(shared, '.flex', 'logs', 'project');
fs.mkdirSync(logs, { recursive: true });
fs.writeFileSync(path.join(shared, '.flex', 'project.json'), JSON.stringify({ id: 'shr1', name: 'Sample Ridge' }));
const friend = (seq, x) => JSON.stringify(Object.assign({ id: 'pcFRIEND.' + seq, dev: 'pcFRIEND', seq, t: '2026-02-0' + seq + 'T10:00:00Z', who: 'Tester B' }, x)) + '\n';
fs.writeFileSync(path.join(logs, 'log-pcFRIEND.jsonl'), friend(1, { op: 'project.set', name: 'Sample Ridge' }));
fs.mkdirSync(path.join(drive, 'Plain')); fs.writeFileSync(path.join(drive, 'Plain', 'notes.txt'), 'made up');
const snap = d => { const out = []; const w = r => fs.readdirSync(path.join(d, r)).forEach(n => { const x = r ? r + '/' + n : n; out.push(x); if (fs.statSync(path.join(d, x)).isDirectory()) w(x); }); w(''); return out.sort().join('|'); };

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi, null, { timeout: 30000 });
  await p.evaluate(d => { localStorage.setItem('flex.author', 'Tester'); localStorage.setItem('flex.openFolder.last', d); window._pjWs = undefined; }, drive);
  const before = snap(shared);

  await p.evaluate(() => { window._pjApi.openFolder(); });
  await p.waitForSelector('.pjo-dir');
  ok('the folder list: both folders, the project marked', (await p.$$eval('.pjo-dir', a => a.map(x => x.textContent))).join('|') === 'Plain|Sample RidgeFLEX project', await p.$$eval('.pjo-dir', a => a.map(x => x.textContent)));
  await p.click('.pjo-dir.pjo-proj');
  await p.waitForFunction(() => /FLEX project “Sample Ridge”/.test(document.querySelector('.pjo-what').textContent));
  await p.click('.pj-modal button:has-text("Open this folder")');
  await p.waitForFunction(() => window._pj.pid === 'shr1' && window._pj.stamp && window._pj.stamp.pid === 'shr1');
  ok('opened, the baseline taken at load', await p.evaluate(() => window._pj.P.name === 'Sample Ridge'));
  // Another computer writes at once (well before the first 10 s check)
  fs.appendFileSync(path.join(logs, 'log-pcFRIEND.jsonl'), friend(2, { op: 'note.set', note: 'n1', target: 'station:c1:A1', text: 'drip' }));
  await p.waitForFunction(() => /Tester B added 1 change/.test((document.getElementById('pj-toast') || {}).textContent || ''), null, { timeout: 14000 }).catch(() => {});
  ok('a change from another computer right after opening is noticed', await p.evaluate(() => !!window._pj.P.notes.n1));
  await p.waitForTimeout(2000);
  const after = snap(shared);
  ok('opening wrote nothing into the shared folder', after === before, { before, after });

  await p.evaluate(d => { localStorage.setItem('flex.openFolder.last', d); window._pjApi.openFolder(); }, path.join(drive, 'Plain'));
  await p.waitForFunction(() => /Not a FLEX project/.test((document.querySelector('.pjo-what') || {}).textContent || ''));
  await p.click('.pj-modal button:has-text("Open this folder")');
  await p.waitForSelector('text=Make this folder a project?');
  const txt = await p.textContent('.pj-modal');
  ok('"Make this folder a project?" says it only adds .flex to a folder with files in it', /\.flex/.test(txt) && /makes no other folders/.test(txt) && !/Read me|Project index|Sketches/.test(txt), txt);
  await p.click('.pj-modal button:has-text("Cancel")');

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
