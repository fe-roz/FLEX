// Browser check of Compare with scan in the real page (index.html) with a made-up project folder: a survey file in
// Survey Data/, a field book with two scanned pages tagged to the survey and one of its stations. The view opens from
// a page in Documents, finds the survey in the .dat, flags the splay, corrects a value, marks a shot on the page, sets
// the page's status, asks Save / Discard / Keep editing on close, and never touches the .dat. The map's keys do nothing
// behind it. Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_scan_compare.js          (SHOT=view.png also saves a picture of the view)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), zlib = require('zlib'), crypto = require('crypto');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'flexsc-'));
process.env.FLEX_LIBRARY_DIR = path.join(T, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(T, 'projects');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8736;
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

// A grey page with dark lines (a made-up scan), as PNG.
function png(w, h, seed) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (y % 40 === 0 || (x + seed) % 97 === 0) ? 60 : 235; }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32 ? zlib.crc32(td) : crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function crc(b) { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const P1 = png(600, 800, 1), P2 = png(600, 800, 7);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const h1 = sha(P1), h2 = sha(P2);

// The made-up project: cave "Sample Hollow", survey B in Survey Data/Sample Hollow/SH.DAT.
const drive = path.join(T, 'Drive'), proj = path.join(drive, 'Sample Ridge');
const L = path.join(proj, '.flex', 'logs');
fs.mkdirSync(path.join(L, 'project'), { recursive: true }); fs.mkdirSync(path.join(L, 'docs'), { recursive: true });
fs.mkdirSync(path.join(proj, 'Survey Data', 'Sample Hollow'), { recursive: true });
fs.writeFileSync(path.join(proj, '.flex', 'project.json'), JSON.stringify({ id: 'pp1', name: 'Sample Ridge' }));
const DAT = ['Sample Hollow', 'SURVEY NAME: B', 'SURVEY DATE: 7 10 1994  COMMENT:made-up', 'SURVEY TEAM:', 'A. Caver', ' ',
  'DECLINATION: 10.50  FORMAT: DDDDLUDRLADNF  CORRECTIONS: 0.00 0.00 0.00', '', 'FROM TO LENGTH BEARING INC LEFT UP DOWN RIGHT', '',
  'B1 B2 10.00 90.00 -5.00 1 2 3 4  #|# ', 'B2 B3 20.00 180.00 0.00 1 1 1 1  #|# ', 'B2 B2- 3.00 45.00 10.00 -999 -999 -999 -999  #|# ',
  'B3 B4 5.00 270.00 2.00 1 1 1 1  #|L# ', 'B4 B5 7.00 0.00 0.00 1 1 1 1  #|# '].join('\r\n') + '\r\n\f\x1a';
const datFile = path.join(proj, 'Survey Data', 'Sample Hollow', 'SH.DAT');
fs.writeFileSync(datFile, DAT, 'latin1');
const E = (seq, x) => JSON.stringify(Object.assign({ id: 'pcT.' + seq, dev: 'pcT', seq, t: '2026-02-01T10:00:0' + seq + 'Z', who: 'Tester' }, x)) + '\n';
fs.writeFileSync(path.join(L, 'project', 'log-pcT.jsonl'), E(1, { op: 'project.set', name: 'Sample Ridge' }) + E(2, { op: 'cave.set', cave: 'c1', name: 'Sample Hollow', sources: [{ file: 'SH.plt' }] }));
fs.writeFileSync(path.join(L, 'docs', 'log-pcT.jsonl'), [
  E(1, { op: 'doc.add', doc: 'd1', title: 'Field book 2', kind: 'notes', pages: [{ h: h1, ext: 'png' }, { h: h2, ext: 'png' }], tags: ['project:pp1'] }),
  E(2, { op: 'doc.pagetag', doc: 'd1', h: h1, target: 'survey:c1:B' }),
  E(3, { op: 'doc.pagetag', doc: 'd1', h: h2, target: 'station:c1:B4' }),
].join(''));
const parsed = { surveys: [{ code: 'B' }], stations: ['B1', 'B2', 'B3', 'B4', 'B5'].map(n => ({ name: n, survey: 'B' })), segments: [] };

(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._scanCompare, null, { timeout: 30000 });
  await p.evaluate(d => { localStorage.setItem('flex.author', 'Tester'); localStorage.setItem('flex.openFolder.last', d); window._pjWs = undefined; }, drive);
  await p.evaluate(() => { window._pjApi.openFolder(); });
  await p.waitForSelector('.pjo-dir.pjo-proj');
  await p.click('.pjo-dir.pjo-proj');
  await p.click('.pj-modal button:has-text("Open this folder")');
  await p.waitForFunction(() => window._pj.pid === 'pp1' && window._pj.D && window._pj.D.docs.d1);      // its records are read too
  for (const buf of [P1, P2]) {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/lib/blob?ext=png&project=pp1`, { method: 'POST', body: buf });
    ok('page image stored', r.ok);
  }
  await p.evaluate(pa => { window._caveImports = (window._caveImports || []).concat([{ name: 'SH.plt', visible: true, parsed: pa }]); }, parsed);

  ok('canCompare: survey B has tagged pages, survey Z none', await p.evaluate(() => window._scanCompare.canCompare('c1', 'B') && !window._scanCompare.canCompare('c1', 'Z')));
  ok('pagesFor: the survey\'s page and its station\'s page', await p.evaluate(() => window._scanCompare.pagesFor('c1', 'B').map(x => x.via).join()) === 'survey,station');

  // From Documents: the page's "Compare with survey".
  await p.evaluate(() => window._pjApi.docOpen('d1', 1));
  await p.click('#pj-gallery [data-act="compare"]');
  await p.waitForSelector('#scan-compare tbody tr');
  const rows = await p.$$eval('#scan-compare tbody tr', a => a.length);
  ok('the survey\'s shots from the .dat', rows === 5, rows);
  const head = await p.textContent('#scan-compare .scx-head');
  ok('header: cave, survey, date, source file, length without splay and L shot', /Sample Hollow › Survey B · 1994-07-10/.test(head) && /Survey Data\/Sample Hollow\/SH\.DAT/.test(head) && /Length 37 ft/.test(head) && /1 splay left out/.test(head) && /1 flagged left out/.test(head), head);
  ok('it opened on the page it came from (page 2)', await p.evaluate(() => window._scanCompare._state().pi === 1));
  const splay = await p.textContent('#scan-compare tbody tr[data-n="2"]');
  ok('the splay is flagged', /Splay, not in length/.test(splay), splay);

  // The map's keys stop at the view.
  await p.evaluate(() => { window.__keys = []; document.addEventListener('keydown', e => window.__keys.push(e.key)); });
  await p.keyboard.press('z'); await p.keyboard.press('x');
  ok('Z / X do not reach the map behind the view', await p.evaluate(() => window.__keys.length === 0));

  // Correct a length: double-click, type, Enter.
  await p.click('#scan-compare tbody tr[data-n="1"]');
  await p.dblclick('#scan-compare tbody tr[data-n="1"] td[data-k="len"]');
  await p.keyboard.press('Control+A'); await p.keyboard.type('21.5'); await p.keyboard.press('Enter');
  const cell = await p.$eval('#scan-compare tbody tr[data-n="1"] td[data-k="len"]', td => [td.textContent, td.className]);
  ok('the correction shows, not saved yet', cell[0] === '21.5' && /fix pend/.test(cell[1]), cell);
  ok('the length counts it', /Length 38\.5 ft/.test(await p.textContent('#scan-compare .scx-head')));
  await p.dblclick('#scan-compare tbody tr[data-n="1"] td[data-k="az"]');
  await p.keyboard.press('Control+A'); await p.keyboard.type('400'); await p.keyboard.press('Enter');
  ok('a value out of range is refused and the editor stays', await p.evaluate(() => !!document.querySelector('#scan-compare td[data-k="az"] input')));
  await p.keyboard.press('Escape');
  ok('Esc leaves the editor, the view stays', await p.evaluate(() => !document.querySelector('#scan-compare td input') && !!document.getElementById('scan-compare')));

  // Mark where shot 2 is written on page 1, set the page's status.
  await p.click('#scan-compare .scx-pg >> nth=0');
  await p.waitForFunction(() => window._scanCompare._state().pi === 0 && document.querySelector('#scan-compare .scx-sheet img').naturalWidth > 0);
  await p.click('#scan-compare tbody tr[data-n="1"]');
  const box = await p.$eval('#scan-compare .scx-sheet', s => { const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.25 }; });
  await p.mouse.click(box.x, box.y);
  const st = await p.evaluate(() => { const V = window._scanCompare._state(); return { sel: V.sel, pins: [...V.pend.pins.values()] }; });
  ok('a click on the page marks the shot and moves on to the next', st.sel === 2 && st.pins.length === 1 && Math.abs(st.pins[0] - 0.25) < 0.01, st);
  await p.click('#scan-compare tbody tr[data-n="1"]');
  ok('the marked shot lights up on the page', await p.evaluate(() => !document.querySelector('#scan-compare .scx-band').hidden));
  await p.click('#scan-compare .scx-status button[data-status="confirmed"]');
  ok('status buttons: four, Confirmed picked', await p.evaluate(() => [...document.querySelectorAll('#scan-compare .scx-status button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join()) === 'Not looked at,Digitized,Confirmed*,No shots');

  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });          // SHOT=file.png: a picture of the view
  ok('before saving it says the check will carry your name', /Checked by you once saved/.test(await p.textContent('#scan-compare .scx-by')));
  // Close: Keep editing, then Save.
  await p.keyboard.press('Escape');
  await p.waitForSelector('.pj-modal');
  const q = await p.textContent('.pj-modal');
  ok('closing asks Save / Discard / Keep editing', /Keep editing/.test(q) && /Discard/.test(q) && /Save/.test(q) && /1 correction, 1 page status, 1 mark on pages/.test(q), q);
  await p.click('.pj-modal button:has-text("Keep editing")');
  ok('Keep editing: still open', await p.evaluate(() => window._scanCompare.isOpen()));
  await p.keyboard.press('Escape');
  await p.click('.pj-modal button:has-text("Save")');
  await p.waitForFunction(() => !window._scanCompare.isOpen());
  const saved = await p.evaluate(() => ({ fixes: Object.values(window._pj.P.scanfixes).map(f => [f.field, f.was, f.now, f.from, f.to]), pins: Object.keys(window._pj.P.scanpins).length,
    scan: window._pj.D.docs.d1.pages[0].scan }));
  ok('saved: the correction, the mark, the page confirmed', JSON.stringify(saved.fixes) === '[["len","20","21.5","B2","B3"]]' && saved.pins === 1 && saved.scan === 'confirmed', saved);
  ok('the .dat is unchanged', fs.readFileSync(datFile, 'latin1') === DAT);
  const logs = fs.readdirSync(path.join(L, 'project')).map(f => fs.readFileSync(path.join(L, 'project', f), 'utf8')).join('');
  ok('the correction is in the project\'s own log (.flex)', /"op":"scanfix.set"/.test(logs) && /"now":"21.5"/.test(logs));
  ok('nothing new outside .flex but the .dat folder as it was', fs.readdirSync(proj).sort().join() === '.flex,Survey Data' && fs.readdirSync(path.join(proj, 'Survey Data', 'Sample Hollow')).join() === 'SH.DAT', fs.readdirSync(proj));
  const bar = await p.evaluate(() => window._pjApi.FL.scanStatus(window._pjApi.FL.docsOf(window._pj.D, window._pj.P)));
  ok('the survey data bar counts the confirmed page', bar.scans === 2 && bar.confirmed === 1, bar);

  // Again: the saved correction shows as kept; a change discarded leaves nothing.
  await p.evaluate(() => window._scanCompare.open({ cid: 'c1', code: 'B' }));
  await p.waitForSelector('#scan-compare tbody tr');
  const kept = await p.$eval('#scan-compare tbody tr[data-n="1"] td[data-k="len"]', td => [td.textContent, td.className]);
  ok('reopened: the saved correction, kept', kept[0] === '21.5' && /fix/.test(kept[1]) && !/pend/.test(kept[1]), kept);
  const byLine = await p.textContent('#scan-compare .scx-by');
  ok('reopened: the page says who checked it', /Checked by Tester, /.test(byLine), byLine);
  const n0 = await p.evaluate(() => window._pj.proj.length + window._pj.docs.length);
  await p.click('#scan-compare .scx-status button[data-status="noshots"]');
  await p.keyboard.press('Escape');
  await p.click('.pj-modal button:has-text("Discard")');
  await p.waitForFunction(() => !window._scanCompare.isOpen());
  ok('Discard: nothing written', await p.evaluate(n => window._pj.proj.length + window._pj.docs.length === n && window._pj.D.docs.d1.pages[0].scan === 'confirmed', n0));
  ok('the gallery is still there underneath', await p.evaluate(() => document.getElementById('pj-gallery').classList.contains('open')));

  ok('no page errors', !errs.length, errs.slice(0, 5));
  await b.close(); srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
