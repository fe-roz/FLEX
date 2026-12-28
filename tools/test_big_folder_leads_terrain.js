// Tests of: every file of a large folder is listed (project_files.js, library.js: the project's own folder and a look-only
// one), a lead that both a survey file and the spreadsheet have is listed once (flexlib sameLeads), and what FLEX says when
// Cesium's terrain does not come (cesium-viewer.js terrainTrouble). Made-up data, a temp folder.
//
//   node tools/test_big_folder_leads_terrain.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..'), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexbig-')));
Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(dir, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(dir, 'user', 'projects') });
const lib = require(path.join(root, 'library.js')), FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js'));
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
const eq = (l, a, b) => ok(l, JSON.stringify(a) === JSON.stringify(b), a);
/** n empty files in folders of 3000. */
function fill(d, n) { for (let i = 0; i < n; i++) { const f = path.join(d, 'part ' + Math.floor(i / 3000)); if (!(i % 3000)) fs.mkdirSync(f, { recursive: true }); fs.closeSync(fs.openSync(path.join(f, `sample ${i}.txt`), 'w')); } }

(async () => {
  // ── A large folder ───────────────────────────────────────────────────────
  const N = 20500, big = path.join(dir, 'Big Drive');
  fill(big, N); fs.mkdirSync(path.join(big, 'Empty'));
  lib.setProject('p1', 'Sample Ridge');
  lib.files.addSource('p1', { id: 's1', name: 'Big', path: big });
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); lib.handle(q, r, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const get = async u => (await fetch(`http://127.0.0.1:${srv.address().port}/${u}`)).json();
  const o = await get('source-tree?project=p1&source=s1');
  ok('look-only: every file past 20,000, and it says none is left out', o.files.length === N && o.more === false, [o.files.length, o.more]);
  ok('look-only: every folder, an empty one too', o.dirs.length === Math.ceil(N / 3000) + 1 && o.dirs.includes('Empty'), o.dirs);
  const w = await lib.files.walk(big, { max: 5000 });
  ok('a folder over the limit says so', w.more === true && w.files.length === 5000, [w.files.length, w.more]);
  const home = lib.projDir('p1');
  fs.mkdirSync(path.join(home, 'Sketches'), { recursive: true }); fs.writeFileSync(path.join(home, 'Sketches', 'plan.txt'), 'x'); fs.writeFileSync(path.join(home, '.hidden'), 'x');
  const t = await get('tree?project=p1');
  ok('the project\'s own folder: its files, without FLEX\'s records or hidden files', t.files.some(f => f.p === 'Sketches/plan.txt' && f.s === 1 && f.m > 0) && !t.files.some(f => /(^|\/)\./.test(f.p)) && t.dirs.includes('Sketches') && t.more === false && Array.isArray(t.layout), t);
  srv.close();

  // ── The same lead in a survey file and in the spreadsheet ────────────────
  const at = (id, st, fields, cave = 'c1') => ({ id, target: FL.T.station(cave, st), fields });
  const same = (a, b) => [...FL.sameLeads(a, b)];
  const L = { desc: 'Low crawl, air', w: 0.61, h: 1.22, found: '2020-01-02' };
  eq('the same station and words: once', same([at('x1', 'ZZ1', L)], [at('s1', 'ZZ1', { desc: ' low  crawl, AIR', w: 0.6096, h: 1.2192, found: 'A Tester, 2020-01-02' })]), ['x1']);
  eq('a size or date only one of them has does not matter', same([at('x1', 'ZZ1', L)], [at('s1', 'ZZ1', { desc: L.desc })]), ['x1']);
  eq('closed in the spreadsheet: still the same lead', same([at('x1', 'ZZ1', L)], [at('s1', 'ZZ1', { desc: L.desc, status: 'dead' })]), ['x1']);
  eq('not sure, so both stay: other words, station, cave, date, size', ['desc:Low crawl', 'st:ZZ2', 'cave:c2', 'found:2021-05-05', 'w:3'].map(k => {
    const [a, v] = k.split(':'), f = Object.assign({}, L, a === 'st' || a === 'cave' ? {} : { [a]: a === 'w' ? +v : v });
    return same([at('x1', 'ZZ1', L)], [at('s1', a === 'st' ? v : 'ZZ1', f, a === 'cave' ? v : 'c1')]).length; }), [0, 0, 0, 0, 0]);
  eq('no words: never the same', same([at('x1', 'ZZ1', {})], [at('s1', 'ZZ1', {})]), []);
  eq('one line stands for one lead', same([at('x1', 'ZZ1', { desc: 'Dome', w: 1 }), at('x2', 'ZZ1', { desc: 'dome' })], [at('s1', 'ZZ1', { desc: 'Dome' })]), ['x1']);
  eq('no spreadsheet', same([at('x1', 'ZZ1', L)], []), []);
  const a = [at('x1', 'ZZ1', L)], b = [at('s1', 'ZZ1', L)], was = JSON.stringify([a, b]); FL.sameLeads(a, b);
  ok('neither is changed', JSON.stringify([a, b]) === was);

  // ── No terrain ───────────────────────────────────────────────────────────
  const { terrainTrouble: T } = require(path.join(root, 'client', 'src', 'modules', 'cesium-viewer.js')), said = (e, k) => T(e, k).title;
  ok('no key: the example\'s words, or none', [said({ statusCode: 401 }, 'PasteAPIKeyHere'), said({}, ''), said(null, undefined)].every(x => /No Cesium key yet/.test(x)));
  ok('a key Cesium refuses', /does not accept the key/.test(said({ statusCode: 401 }, 'made-up')));
  ok('a key without World Terrain', /World Terrain/.test(said({ statusCode: 404 }, 'made-up')));
  ok('no internet', /can’t be reached/.test(said(new Error('x'), 'made-up')) && /500/.test(T({ statusCode: 500 }, 'made-up').text));
  ok('the key itself is never shown', !JSON.stringify([401, 404, 500, 0].map(c => T({ statusCode: c }, 'made-up-key'))).includes('made-up-key'));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
