// Browser check of setting up a project in the real page (index.html): New project (a shared folder, a folder that may
// not be changed, only in FLEX, a CalTopo link), Add shared folder, the look-only folder in Docs, and files moved
// outside FLEX (found, asked, not found). Made-up folders; no Cesium, no CDN. Not part of tools/test_*.js: it needs
// Playwright and Chromium.
//
//   node tools/browser_menu/check_project_setup.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexps-')));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'user', 'library');
process.env.FLEX_PROJECTS_DIR = path.join(T, 'user', 'projects');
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
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return crypto.createHash('sha256').update(t).digest('hex'); };
const snap = d => { const out = []; const w = r => fs.readdirSync(path.join(d, r)).sort().forEach(n => { const x = path.join(r, n), st = fs.statSync(path.join(d, x)); out.push(x + st.size + st.mtimeMs); if (st.isDirectory()) w(x); }); w(''); return out.join(); };
const drive = path.join(T, 'Drive'), theirs = path.join(T, 'Their Drive');
fs.mkdirSync(drive); put(path.join(theirs, 'Old maps', 'map one.txt'), 'their map'); put(path.join(theirs, 'notes.txt'), 'their notes');

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjFiles, null, { timeout: 30000 });
  await p.evaluate(d => { localStorage.setItem('flex.author', 'Tester'); localStorage.setItem('flex.openFolder.last', d); window._pjWs = undefined; }, drive);
  const shot = async (n, sel) => { if (process.env.SHOT) await (sel ? p.locator(sel).last() : p).screenshot({ path: path.join(process.env.SHOT, n + '.png') }); };
  const btn = t => p.locator('.pj-modal').last().locator(`button:has-text("${t}")`).first();
  const start = () => p.evaluate(() => { window._pjApi.newProject(); });
  const at = d => p.evaluate(x => localStorage.setItem('flex.openFolder.last', x), d);
  const isOpen = nm => p.waitForFunction(x => window._pj.pid && window._pj.P.name === x, nm);
  const files = () => p.evaluate(() => { const b = document.createElement('div'); window._pjFiles.filesRows(b); return [...b.querySelectorAll('[data-f]')].map(r => r.dataset.f + ': ' + r.textContent); });

  // 1. In a shared folder, with a CalTopo link
  await start(); await p.waitForSelector('.pjs');
  await btn('Create').click();
  ok('no name: said, the form stays', /Give the project a name/.test(await p.textContent('.pjs-err')));
  await p.fill('[data-f=name]', 'Sample Ridge');
  await btn('Create').click();
  ok('no folder chosen: said', /Choose the folder/.test(await p.textContent('.pjs-err')) && await p.inputValue('[data-f=name]') === 'Sample Ridge');
  await shot('new-project', '.pj-modal-box');
  await btn('Choose the folder').click();
  await p.waitForSelector('.pjo-new');
  await btn('New folder here').click();
  ok('the new folder gets the project\'s name', await p.locator('.pj-modal').last().locator('input').inputValue() === 'Sample Ridge');
  await p.keyboard.press('Escape');
  ok('Esc closes only the window on top', await p.locator('.pj-modal').count() === 2, await p.locator('.pj-modal').count());
  await btn('New folder here').click();
  await btn('Make it').click();
  const sr = path.join(drive, 'Sample Ridge');
  await p.waitForFunction(d => document.querySelector('.pjo-path').value === d, sr);
  await btn('Use this folder').click();
  await p.fill('[data-f=caltopo]', 'not a map link');
  await btn('Create').click();
  ok('a wrong CalTopo link: said', /CalTopo/.test(await p.textContent('.pjs-err')));
  await p.fill('[data-f=caltopo]', 'https://caltopo.com/m/TEST1');
  await btn('Create').click();
  await isOpen('Sample Ridge');
  await p.waitForFunction(() => Object.values(window._pj.P.layers).some(l => l.kind === 'caltopo' && /TEST1/.test(l.url)));
  ok('made in the shared folder, with its folders and the map', lib.LAYOUT.every(d => fs.existsSync(path.join(sr, d))) && lib.projectsOut()[0].folder === sr);
  const r1 = await files();
  ok('nothing to add for it', !r1.some(x => /^shared/.test(x)), r1);

  // 2. In a folder that may not be changed
  const before = snap(theirs);
  await at(theirs); await start(); await p.waitForSelector('.pjs');
  await p.fill('[data-f=name]', 'Test Valley'); await p.click('[data-where=look]');
  await btn('Choose the folder').click(); await p.waitForSelector('.pjo-list');
  ok('look only: no New folder button', await p.locator('.pjo-new').count() === 0);
  await p.waitForFunction(d => document.querySelector('.pjo-path').value === d, theirs);
  await btn('Use this folder').click(); await btn('Create').click();
  await isOpen('Test Valley');
  await p.waitForFunction(() => window._pjFiles.looks().some(s => s.here));
  const r2 = await files();
  ok('look only: said so in Files and index', r2.some(x => /^look: .*Their Drive.*changes nothing here/.test(x)) && r2.some(x => /^shared: /.test(x)), r2);
  await p.waitForFunction(() => /map one|Old maps/.test((document.getElementById('pj-docs-panel') || document.body).textContent));
  const docs = await p.evaluate(() => { const s = [...document.querySelectorAll('.lp-section')].find(x => /Look-only: Their Drive/.test(x.textContent) && !x.querySelector('.lp-section')); return s && { t: s.textContent, mv: s.querySelectorAll('.pjd-mv').length }; });
  ok('look only: its files in Docs, without Move…', docs && /Old maps/.test(docs.t) && /notes\.txt/.test(docs.t) && docs.mv === 0, docs);
  const one = await p.evaluate(async () => { const s = window._pjFiles.looks()[0]; const r = await fetch('/api/lib/file?project=' + window._pj.pid + '&path=' + encodeURIComponent('@' + s.id + '/Old maps/map one.txt')); return r.text(); });
  ok('look only: a file opens', one === 'their map');
  ok('nothing was changed in it', snap(theirs) === before);

  // 3. Only in FLEX, then Add shared folder
  await start(); await p.waitForSelector('.pjs'); await p.fill('[data-f=name]', 'Made up Hills'); await p.click('[data-where=none]'); await btn('Create').click();
  await isOpen('Made up Hills');
  const pid = await p.evaluate(() => window._pj.pid), home = lib.projDir(pid);
  ok('only in FLEX: no folders', !fs.existsSync(path.join(home, 'Survey Data')));
  const doc = (id, rel, text) => { const h = put(path.join(lib.projDir(pid), rel), text); lib.indexFile(pid, h + '.pdf', rel);
    lib.append('docs', { op: 'doc.add', doc: id, title: id, pages: [], tags: ['project:' + pid], who: 'Tester' }, pid); lib.append('docs', { op: 'doc.file', doc: id, file: { h, ext: 'pdf', name: path.basename(rel), path: rel, size: text.length }, who: 'Tester' }, pid); };
  doc('d1', 'Inbox/one.pdf', '%PDF one'); doc('d2', 'Inbox/two.pdf', '%PDF number two'); doc('d3', 'Inbox/three.pdf', '%PDF the third one');
  const mh = path.join(drive, 'Hills'); fs.mkdirSync(mh); await at(mh);
  await p.evaluate(() => { window._pjFiles.addSharedFolder(); });
  await btn('In a folder I share').click(); await p.waitForFunction(d => (document.querySelector('.pjo-path') || {}).value === d, mh); await btn('Use this folder').click();
  await p.waitForSelector('text=The project now lives in the shared folder');
  await btn('OK').click();
  ok('Add shared folder: copied, opens from there', lib.projDir(pid) === mh && fs.existsSync(path.join(mh, 'Inbox', 'one.pdf')) && fs.existsSync(path.join(mh, 'GIS')) && fs.existsSync(path.join(home, 'Inbox', 'one.pdf')));

  // 4. Files moved outside FLEX
  fs.renameSync(path.join(mh, 'Inbox', 'one.pdf'), path.join(mh, 'Library', 'renamed.pdf'));
  fs.renameSync(path.join(mh, 'Inbox', 'two.pdf'), path.join(mh, 'Library', 'two b.pdf')); fs.copyFileSync(path.join(mh, 'Library', 'two b.pdf'), path.join(mh, 'Misc', 'two c.pdf'));
  fs.rmSync(path.join(mh, 'Inbox', 'three.pdf'));
  await p.evaluate(() => window._pjFiles.checkFiles(true));
  const r3 = await files();
  ok('moved: found, asked, not found', r3.some(x => /^moved: .*1 moved file found.*renamed\.pdf/.test(x)) && r3.some(x => /^ask: .*two\.pdf.*in 2 places/.test(x)) && r3.some(x => /^missing: .*1 file not found/.test(x)), r3);
  ok('the document follows on the page', await p.evaluate(() => window._pj.D.docs.d1.file.path === 'Library/renamed.pdf'));
  await p.evaluate(() => { document.querySelectorAll('.lp-section-header').forEach(h => { if (/Files and index/.test(h.textContent) && !h.nextSibling.classList.contains('open')) h.click(); }); const r = document.querySelector('#rail-pj'); if (r && !document.querySelector('#projectCollapsible.show')) r.click(); });
  await p.waitForTimeout(700); await shot('pane');
  await p.evaluate(() => { const x = [...document.querySelectorAll('[data-f=ask] button')][0]; x.click(); });
  await shot('which', '.pj-modal-box');
  await btn('two c.pdf').click();
  await p.waitForFunction(() => window._pj.D.docs.d2.file.path === 'Misc/two c.pdf');
  ok('your pick is used, the question goes away', !(await files()).some(x => /^ask/.test(x)));
  await p.evaluate(() => { [...document.querySelectorAll('[data-f=missing] button')][0].click(); });
  ok('the list of files not found', /three\.pdf/.test(await p.textContent('.pjs-list')));
  await btn('OK').click();

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
