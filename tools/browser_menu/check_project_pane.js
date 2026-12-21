// Browser check of the slimmer Project pane in the real page (index.html) with a made-up project folder: the card
// keeps the 12 stat tiles and adds the survey data bar (scans · digitized · confirmed, TopoDroid apart), and the rest
// folds into four rows: Files and index, Connected, History, Share and more. Not part of tools/test_*.js: it needs
// Playwright and Chromium.
//
//   node tools/browser_menu/check_project_pane.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexpp-'));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(T, 'projects');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8734;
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

// A made-up project in a folder: 3 scan pages (1 digitized, 1 confirmed), a photo, and a TopoDroid export.
const drive = path.join(T, 'Drive'), proj = path.join(drive, 'Sample Ridge');
const L = path.join(proj, '.flex', 'logs');
fs.mkdirSync(path.join(L, 'project'), { recursive: true }); fs.mkdirSync(path.join(L, 'docs'), { recursive: true });
fs.writeFileSync(path.join(proj, '.flex', 'project.json'), JSON.stringify({ id: 'pp1', name: 'Sample Ridge' }));
const E = (seq, x) => JSON.stringify(Object.assign({ id: 'pcT.' + seq, dev: 'pcT', seq, t: '2026-02-01T10:00:0' + seq + 'Z', who: 'Tester' }, x)) + '\n';
fs.writeFileSync(path.join(L, 'project', 'log-pcT.jsonl'), E(1, { op: 'project.set', name: 'Sample Ridge' }));
const tag = ['project:pp1'];
fs.writeFileSync(path.join(L, 'docs', 'log-pcT.jsonl'), [
  E(1, { op: 'doc.add', doc: 'd1', title: 'Field book 1', kind: 'shot-table', pages: [{ h: 'h1' }, { h: 'h2' }], tags: tag }),
  E(2, { op: 'doc.add', doc: 'd2', title: 'Plan sketch', kind: 'sketch-plan', pages: [{ h: 'h3' }], tags: tag }),
  E(3, { op: 'doc.add', doc: 'd3', title: 'Entrance photo', kind: 'photo', pages: [{ h: 'h4' }], tags: tag }),
  E(4, { op: 'doc.add', doc: 'd4', title: 'Survey B export', kind: 'topodroid', pages: [{ h: 'h5' }], tags: tag }),
  E(5, { op: 'doc.page', doc: 'd1', h: 'h1', fields: { scan: 'confirmed' } }),
  E(6, { op: 'doc.page', doc: 'd1', h: 'h2', fields: { scan: 'digitized' } }),
].join(''));

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi, null, { timeout: 30000 });
  await p.evaluate(d => { localStorage.setItem('flex.author', 'Tester'); localStorage.setItem('flex.openFolder.last', d); window._pjWs = undefined; }, drive);
  await p.evaluate(() => { window._pjApi.openFolder(); });
  await p.waitForSelector('.pjo-dir.pjo-proj');
  await p.click('.pjo-dir.pjo-proj');
  await p.click('.pj-modal button:has-text("Open this folder")');
  await p.waitForFunction(() => window._pj.pid === 'pp1');
  await p.evaluate(() => window._rail && window._rail.open('#projectCollapsible'));
  await p.waitForSelector('#pj-panel .pjx-scans');

  const stats = await p.$$eval('#pj-panel .pjx-stat span', a => a.map(x => x.textContent));
  ok('the card keeps today\'s stat tiles (11, plus "to review" when there is something to review)', stats.length === 11 && /cave/.test(stats[0]) && /last change/.test(stats[10]), stats);
  const scan = await p.textContent('#pj-panel .pjx-scans');
  ok('scan bar: 3 scans · 2 digitized · 1 confirmed', /3 scans · 2 digitized · 1 confirmed/.test(scan), scan);
  ok('…TopoDroid counted apart', /\+ 1 TopoDroid survey \(digital/.test(scan), scan);
  const w = await p.evaluate(() => [document.querySelector('.pjx-sc-ok').style.width, document.querySelector('.pjx-sc-dig').style.width]);
  ok('…bar widths (confirmed 1/3, digitized-only 1/3)', w[0] === '33.33%' && w[1] === '33.33%', w);
  const heads = await p.$$eval('#pj-panel > .lp-section > .lp-section-header', a => a.map(x => x.textContent.replace(/[▾▸]/g, '').trim()));
  ok('four folded rows under the card', ['Files and index', 'Connected', 'History', 'Share and more'].every(h => heads.includes(h)), heads);
  const folded = await p.$$eval('#pj-panel > .lp-section', a => a.filter(s => /Files and index|Connected|History|Share and more/.test(s.querySelector('.lp-section-header').textContent)).map(s => s.querySelector('.lp-section-body').classList.contains('open')));
  ok('…all folded at first', folded.length === 4 && folded.every(o => !o), folded);
  await p.click('#pj-panel .lp-section-header:has-text("Share and more")');
  const share = await p.textContent('#pj-panel .lp-section:has(.lp-section-header:has-text("Share and more")) .lp-section-body');
  ok('Share and more holds Field survey, Sync files and Manage', /Field survey/i.test(share) && /Sync files/i.test(share) && /Manage/.test(share), share.slice(0, 300));
  await p.click('#pj-panel .pjx-stat:has-text("last change")');
  ok('the "last change" tile unfolds History', await p.evaluate(() => document.querySelector('#pj-history .lp-section-body').classList.contains('open')));
  await p.click('#pj-panel .pjx-scans');
  ok('clicking the scan bar opens Docs', await p.evaluate(() => { const d = document.getElementById('pj-docs-panel'); return !!d && d.offsetParent !== null; }));
  // Docs › Scans: the scan pages by status.
  await p.waitForSelector('.pj-scan-filter');
  const chips = await p.$$eval('.pj-scan-filter button', a => a.map(x => x.textContent + (x.classList.contains('on') ? '*' : '')));
  ok('…on the Scans tab, with the status filter and its counts', chips.join() === 'All (3)*,Not looked at (1),Digitized (1),Confirmed (1),No shots (0)', chips);
  await p.click('.pj-scan-filter button[data-scan=""]');
  const rows1 = await p.$$eval('.pj-scan-filter ~ .pj-doc', a => a.map(x => x.textContent));
  ok('Not looked at: only the sketch', rows1.length === 1 && /Plan sketch/.test(rows1[0]) && /1 not looked at/.test(rows1[0]), rows1);
  await p.click('.pj-scan-filter button[data-scan="digitized"]');
  const rows2 = await p.$$eval('.pj-scan-filter ~ .pj-doc', a => a.map(x => x.textContent));
  ok('Digitized: the field book, opening at its page 2', rows2.length === 1 && /Field book 1/.test(rows2[0]) && /opens at page 2/.test(rows2[0]), rows2);
  await p.click('.pj-scan-filter button[data-scan="noshots"]');
  ok('an empty status says so', /No scan pages with this status/.test(await p.textContent('#pj-docs-panel')));

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
