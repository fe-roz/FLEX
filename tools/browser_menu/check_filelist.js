// Browser check of the list of files and of filing from the Inbox in the real page (index.html), with a stand-in for Google:
// connecting it, the files on a cave's and a station's card, in search, opening and changing one; suggestions for what is in the
// Inbox, OK and Choose…, and the new file's own line in the spreadsheet. Made-up data, no CDN. Not part of tools/test_*.js: it
// needs Playwright and Chromium.
//
//   node tools/browser_menu/check_filelist.js          (SHOT=folder also saves pictures)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexfi-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_GOOGLE_DIR: path.join(T, 'google'), FLEX_GOOGLE_CHECK_MS: '1' });
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8752;
const { chromium } = require('playwright'), fake = require('../fake_google.js');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

(async () => {
  const G = await fake(), BOOK = 'madeUpSpreadsheet05', rows = fake.FILES();
  G.state.books[BOOK] = { title: 'Sample Ridge - Overview', tabs: [{ title: 'Caves', rows: [['Cave', 'Status'], ['Lantern Cave'], ['Bell Pit'], ['Paper Moon Cave']] }, { title: 'All files', rows }] }; G.state.picks = BOOK;
  Object.assign(process.env, G.env);
  const lib = require(path.join(ROOT, 'library.js')), gs = require(path.join(ROOT, 'google_sheets.js'));
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname.startsWith('/api/lib/')) return lib.handle(q, r, u.pathname.slice(9), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/google/')) return gs.handle(q, r, u.pathname.slice(12), Object.fromEntries(u.searchParams));
    if (u.pathname.startsWith('/api/')) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{"error":"not here"}'); }
    const f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' }); r.end(b); });
  }).listen(PORT, '127.0.0.1');
  const pd = path.join(T, 'Sample Ridge'), put = (rel, b) => { const f = path.join(pd, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }, is = rel => fs.existsSync(path.join(pd, ...rel.split('/')));
  lib.setProject('p1', 'Sample Ridge', pd);
  const rec = o => lib.append('p-p1', Object.assign({ who: 'Tester', t: '2026-01-01T00:00:00Z' }, o));
  rec({ op: 'project.set', name: 'Sample Ridge' }); rec({ op: 'cave.set', cave: 'c1', name: 'Lantern Cave', sources: [{ file: 'LC.plt' }] });
  put('Inbox/Lantern BW1-BW14 2026-08-22 sketch.png', PNG); put('Inbox/stuff.docx', 'made up'); put('Inbox/Lantern Cave photos/a.png', PNG); put('Inbox/Lantern Cave photos/b.png', PNG); put('Sketches/Bell pitch drawing.pdf', '%PDF');

  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
  p.setDefaultTimeout(15000);
  if (process.env.LOG) p.on('console', m => console.log('page:', m.text().slice(0, 200)));
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window._pj && window._pj.ready && window._pjApi && window._pjFileList && window._pjSort, null, { timeout: 30000 });
  await p.evaluate(async () => {
    localStorage.setItem('flex.author', 'Tester');
    const st = (name, n) => ({ name, n, e: 0, v: 0, survey: /^BW/.test(name) ? 'BW' : 'OG' });
    window._caveImports = [{ name: 'LC.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [st('BW1', 1), st('BW14', 14), st('OG1', 3), st('OG7', 4), st('OG12', 5)], surveys: [{ code: 'BW' }, { code: 'OG' }], segments: [], leads: [] } }];
    window.__opened = []; window.open = u => { window.__opened.push(u); return null; };
    window._pjWs = undefined; await window._pj._setProject('p1'); window._pjApi.render();
  });
  const press = (sel, t) => p.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].filter(q => q.textContent.includes(x)).pop(); if (!e) throw new Error('no ' + x); e.click(); }, [sel, t]);
  const shot = async (n, sel) => { if (process.env.SHOT) await p.locator(sel).last().screenshot({ path: path.join(process.env.SHOT, n + '.png') }).catch(e => console.log('no picture', n, e.message.split('\n')[0])); };
  const idle = () => p.waitForFunction(() => !document.querySelector('.pj-modal')), lines = () => p.evaluate(() => window._pjFileList.all().map(x => [x.name, x.tags.join(' ')]));

  // 1. The Inbox, before there is a spreadsheet
  const inbox = () => p.evaluate(() => { window._pjx && window._pjx.paintLive && window._pjx.paintLive(); return [...document.querySelectorAll('.pjx-sort-list [data-inbox]')].map(e => e.textContent.replace(/\s+/g, ' ')); });
  await p.waitForFunction(() => document.querySelectorAll('.pjx-sort-list [data-inbox]').length === 3, null, { timeout: 20000 });
  let s = await inbox();
  ok('says what each looks to be, and where it would go', s.some(t => /sketch\.png.*Sketch \(plan\) of .*BW1.*BW14.*2026-08-22\. Put it in Sketches\/Lantern Cave\?/.test(t)) && s.some(t => /photos \(2 files\).*Photo of Lantern Cave\. Put it in Media\?/.test(t)), s);
  ok('and when it can\'t tell', s.some(t => /stuff\.docx.*can’t tell where this goes/.test(t)), s);
  ok('nothing has moved', is('Inbox/stuff.docx') && is('Inbox/Lantern Cave photos/a.png') && !is('Sketches/Lantern Cave'));
  await p.evaluate(() => { document.getElementById('projectCollapsible').classList.contains('show') || window._rail.open('#projectCollapsible'); }); await p.waitForTimeout(2500);
  const same = await p.evaluate(async () => { const e = document.querySelector('.pjx-sort-list [data-inbox]'); await new Promise(r => setTimeout(r, 4500)); return e.isConnected; });
  ok('not drawn again while nothing changes', same); await p.evaluate(() => window._rail.open('#docsCollapsible')); await p.waitForTimeout(500);
  ok('and at the top of Docs', await p.evaluate(() => [...document.querySelectorAll('#docsCollapsible [data-inbox]')].filter(e => e.offsetParent).length) === 3); await shot('inbox', '.lp-section:has([data-inbox]):not(:has(.lp-section)):not(:has(.pjx-sort-list))');

  // 2. The list of files
  await press('button', 'List of files…');
  await p.locator('[data-f=googleapp]').setInputFiles({ name: 'app.json', mimeType: 'application/json', buffer: Buffer.from(G.app) }); await press('.pj-modal button', 'Use this file');
  await p.waitForFunction(() => window.__opened.some(u => /\/auth\?/.test(u)));
  await fetch(await p.evaluate(() => window.__opened.pop()));
  await p.waitForFunction(() => window._pjFileList.all().length === 4); await idle();
  s = await lines();
  ok('the words are tags', s[1][1] === 'cave:c1 area:c1:OG1~OG12 survey:c1:BW' && s[3][1] === 'cave:c1 station:c1:BW14 survey:c1:BW' && s[0][1] === '', s);
  const card = c => p.evaluate(o => { window._pjApi.openCard(Object.assign({ imp: window._caveImports[0], cid: 'c1' }, o)); return window._pjFileList.about(window._pj.card || o).map(x => x.name); }, c);
  ok('on the cards: a station in a range, a survey, the cave', (await card({ code: 'OG', name: 'OG7' })).join() === 'Lantern BW scans' && (await card({ code: 'BW', name: 'BW14' })).join() === 'Bell pitch drawing.pdf' && (await card({ code: 'BW', name: 'BW1' })).length === 0, [await card({ code: 'OG', name: 'OG7' })]);
  await card({ code: 'BW', name: 'BW14' });
  ok('shown there', await p.evaluate(() => [...document.querySelectorAll('[data-file]')].filter(e => /Bell pitch/.test(e.textContent)).length) >= 2);
  const open = async n => { await p.evaluate(() => { window.__opened = []; }); await p.evaluate(x => window._pjFileList.open(window._pjFileList.all().find(q => q.name === x)), n); return (await p.evaluate(() => window.__opened))[0] || ''; };
  ok('a file that is here opens from here, else its link', /api\/lib\/file.*Bell%20pitch/.test(await open('Bell pitch drawing.pdf')) && (await open('Sample area map')) === 'https://example.com/map');
  const find = t => p.evaluate(x => { const i = document.querySelector('[data-f=filefind]'); i.value = x; i.dispatchEvent(new Event('input')); }, t);
  await find('og1 paper');
  ok('found by what it is about', await p.evaluate(() => [...document.querySelector('[data-f=filefind]').parentElement.querySelectorAll('[data-file]')].map(e => e.querySelector('.pj-item-t').textContent).join()) === 'Lantern BW scans');
  await find('');
  await p.evaluate(() => window._rail && window._rail.open('#docsCollapsible')); await p.waitForTimeout(600); await shot('list of files', '.lp-section:has([data-f=filesheet]):not(:has(.lp-section))');
  await p.evaluate(() => { window._pjFileList.edit(window._pjFileList.all()[0]); });
  await p.locator('.pj-modal-box [data-k=about]').fill('Contours, trails and springs'); await shot('a file', '.pj-modal-box'); await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => [...document.querySelectorAll('.pj-modal button')].some(e => /Add them and save/.test(e.textContent)));
  ok('asked before the first change', rows[1][3] === 'Contours and trails'); await press('.pj-modal button', 'Add them and save');
  await p.waitForFunction(() => window._pjFileList.all()[0].fields.about === 'Contours, trails and springs'); await idle();
  ok('changed in the spreadsheet', rows[1][3] === 'Contours, trails and springs' && rows[0].includes('FLEX ID'), rows[1]);

  // 3. OK, and Choose…
  await p.evaluate(() => [...document.querySelectorAll('.pjx-sort-list [data-inbox]')].find(e => /sketch\.png/.test(e.textContent)).querySelectorAll('button')[0].click());
  await p.waitForFunction(() => Object.values(window._pj.D.docs).length === 1).catch(async e => { console.log(await p.evaluate(() => [...document.querySelectorAll('[class*=toast]')].map(x => x.textContent)), await inbox()); throw e; });
  const d = await p.evaluate(() => Object.values(window._pj.D.docs)[0]);
  ok('OK: moved, a document with its page and tags', is('Sketches/Lantern Cave/Lantern BW1-BW14 2026-08-22 sketch.png') && !is('Inbox/Lantern BW1-BW14 2026-08-22 sketch.png') && d.pages.length === 1 && d.tagList.join() === 'area:c1:BW1~BW14' && d.date === '2026-08-22', d);
  await p.waitForFunction(() => window._pjFileList.all().length === 5, null, { timeout: 20000 });
  ok('and it has a line in the spreadsheet by itself', rows[5][0] === 'Lantern BW1-BW14 2026-08-22 sketch.png' && rows[5][1] === 'Survey scan' && rows[5][2] === 'Lantern Cave' && rows[5][3] === 'BW1 to BW14' && rows[5][6] === 'In Sketches/Lantern Cave' && /^Tester, /.test(rows[5][8]), rows[5]);
  await p.waitForTimeout(50); await p.evaluate(() => window._pjFileList.read(true));      // (looked at once more, then noted in the log)
  await p.waitForFunction(() => Object.values(window._pj.D.docs)[0].listed);
  await p.evaluate(() => window._pjApi.record('doc.tag', { doc: Object.keys(window._pj.D.docs)[0], target: 'station:c1:OG7' }, 'docs') && 0);
  await p.waitForFunction(() => window._pjFileList.all().some(x => /OG7/.test(x.fields.about || '')), null, { timeout: 20000 });
  ok('a tag given later is added to its line', rows[5][3] === 'BW1 to BW14, OG7' && rows.length === 6, rows[5]);
  ok('not twice on a card', !(await card({ code: 'BW', name: 'BW14' })).some(n => /sketch/.test(n)));
  await p.evaluate(() => document.getElementById('projectCollapsible').classList.add('show'));
  await p.waitForFunction(() => document.querySelectorAll('.pjx-sort-list [data-inbox]').length === 2, null, { timeout: 20000 });
  await p.evaluate(() => [...document.querySelectorAll('.pjx-sort-list [data-inbox]')].find(e => /stuff/.test(e.textContent)).querySelectorAll('button')[0].click());
  await p.waitForSelector('[data-f=sortto]'); await shot('choose', '.pj-modal-box'); await press('.pj-modal button', 'File it');
  await p.waitForFunction(() => /Say which folder/.test((document.querySelector('.pj-modal') || {}).textContent || ''));
  ok('Choose… without a folder asks for one', is('Inbox/stuff.docx'));
  await p.fill('[data-f=sortto]', 'Library/Old papers'); await press('.pj-modal button', 'File it');
  await p.waitForFunction(() => Object.values(window._pj.D.docs).length === 2);
  ok('Choose…: where the person said', is('Library/Old papers/stuff.docx') && !is('Inbox/stuff.docx'));
  await p.waitForFunction(() => document.querySelectorAll('.pjx-sort-list [data-inbox]').length === 1, null, { timeout: 20000 });
  await p.evaluate(() => document.querySelector('.pjx-sort-list [data-inbox] button').click());
  await p.waitForFunction(() => window._pjFileList.all().some(x => x.name === 'Lantern Cave photos'), null, { timeout: 20000 });
  ok('a folder of photos: one album, one line', is('Media/Lantern Cave photos/b.png') && rows[7][0] === 'Lantern Cave photos' && rows[7][1] === 'Photo album' && await p.evaluate(() => Object.values(window._pj.D.docs).find(x => x.folder).pages.length) === 1, rows.slice(6));

  // 4. Caves the spreadsheet names, and a valley's survey file sorted by its surveys' names
  await p.evaluate(() => { window._rail.open('#docsCollapsible'); window._pjApi.render(); });
  await p.waitForSelector('[data-f=newcaves]');
  ok('says which caves are not in the project', /1 cave named here is not/.test(await p.textContent('[data-f=newcaves]')));
  await p.evaluate(() => document.querySelector('[data-f=newcaves] button').click());
  await p.waitForSelector('.pjl-caves'); await shot('add caves', '.pj-modal-box');
  ok('with those of its Caves tab', (await p.evaluate(() => [...document.querySelectorAll('.pjl-caves label span:first-of-type')].map(e => e.textContent).join())) === 'Bell Pit,Paper Moon Cave');
  await press('.pj-modal button', 'Add them');
  await p.waitForFunction(() => Object.values(window._pj.P.caves).length === 3); await p.waitForFunction(() => !document.querySelector('[data-f=newcaves]'));
  ok('its files are that cave\'s now', await p.evaluate(() => { const c = Object.values(window._pj.P.caves).find(x => x.name === 'Paper Moon Cave'); return window._pjFileList.all().some(x => x.cids.includes(c.id)); }));
  await p.evaluate(async () => {
    const pt = name => ({ name, n: 0, e: 0, v: 0 }), sv = [['LA', 'Lantern'], ['LB', 'Side leads -Lantern Cave'], ['PM', 'Paper Moon Cave'], ['BP', 'Bell Pit- to do'], ['NH', 'New Hole'], ['RS', 'Ridge surface survey']];
    await window._pjApi.record('cavefile.set', { file: 'VALLEY.plt', name: 'VALLEY.plt' });
    const imp = { name: 'VALLEY.plt', visible: true, _convertFn: (n, e, v) => ({ x: n, y: e, z: v }), parsed: { stations: [], leads: [], surveys: sv.map(([code, desc]) => ({ code, desc })), segments: sv.map(([c]) => ({ survey: c, points: [pt('RS1'), pt(c + '2')] })) } };
    window._caveImports.push(imp); window._pjMulti.multiCave(imp);
  });
  await p.waitForSelector('.pj-modal-box select'); await shot('caves of a file', '.pj-modal-box');
  ok('one to look at first', /The first name is from the survey file only/.test(await p.textContent('.pj-modal-box')) && await p.evaluate(() => document.querySelector('.pj-modal-box input').value) === 'New Hole');
  await press('.pj-modal button', 'Save');
  await p.waitForFunction(() => Object.values(window._pj.P.caves).length === 4);
  const cv = await p.evaluate(() => Object.fromEntries(Object.values(window._pj.P.caves).map(c => [c.name, (c.sources || []).filter(x => x.file === 'VALLEY.plt').flatMap(x => x.surveys).join()])));
  ok('each survey in the cave it is named for, the project\'s own ones used', JSON.stringify(cv) === JSON.stringify({ 'Lantern Cave': 'LA,LB', 'Bell Pit': 'BP', 'Paper Moon Cave': 'PM', 'New Hole': 'NH' }) && await p.evaluate(() => window._pj.P.cavefiles['VALLEY.plt'].surface.join()) === 'RS', cv);

  const h = await p.evaluate(() => window._pj.docs.map(e => window._pjApi.describe(e)));
  ok('history says it in words', h.some(t => /in the list of files now/.test(t)) && !h.some(t => /doc\.|undefined/.test(t)), h);
  ok('no errors on the page', !errs.length, errs);
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); srv.close(); G.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
