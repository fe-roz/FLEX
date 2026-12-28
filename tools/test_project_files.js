// Tests of project setup and moved files (library.js, project_files.js): a project only in FLEX, the shared folder
// list, Add shared folder (in place, and copied to a chosen folder), look-only folders (nothing is ever written there),
// and finding files that were moved or renamed outside FLEX. Made-up data, a temp folder.
//
//   node tools/test_project_files.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flexpfs-')));
process.env.FLEX_LIBRARY_DIR = path.join(dir, 'user', 'library');
process.env.FLEX_PROJECTS_DIR = path.join(dir, 'user', 'projects');
const lib = require(path.join(__dirname, '..', 'library.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const refused = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) || e.message : true; } };
const lines = t => t.split('\n').filter(Boolean).map(JSON.parse);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return sha(fs.readFileSync(f)); };
/** Everything in a folder with its size and time: it must not change. */
const snap = d => { const out = []; const w = r => fs.readdirSync(path.join(d, r)).sort().forEach(n => { const x = path.join(r, n), st = fs.statSync(path.join(d, x)); out.push([x, st.size, st.mtimeMs, st.isDirectory()]); if (st.isDirectory()) w(x); }); w(''); return JSON.stringify(out); };
const F = lib.files;
const docPath = (pid, id) => { const D = FL.replayDocs(lines(lib.read('docs'))); return D.docs[id].file.path; };
const index = pid => JSON.parse(fs.readFileSync(path.join(lib.projDir(pid), '.flex', 'files.json'), 'utf8'));
let nDoc = 0;
/** A file FLEX knows as a document's original. */
function doc(pid, rel, text) {
  const h = put(path.join(lib.projDir(pid), rel), text), ext = rel.split('.').pop(), id = 'd' + (++nDoc);
  lib.indexFile(pid, h + '.' + ext, rel);
  lib.append('docs', { op: 'doc.add', doc: id, title: id, pages: [], tags: ['project:' + pid], who: 'Tester' }, pid);
  lib.append('docs', { op: 'doc.file', doc: id, file: { h, ext, name: path.basename(rel), path: rel, size: text.length }, who: 'Tester' }, pid);
  return { id, h, ext };
}

(async () => {
  // ── Only in FLEX ─────────────────────────────────────────────────────────
  lib.setProject('p1', 'Sample Ridge');
  const home = lib.projDir('p1'), out1 = () => lib.projectsOut().find(p => p.id === 'p1');
  ok('only in FLEX: records, no folders to file in', fs.existsSync(path.join(home, '.flex', 'project.json')) && fs.readdirSync(home).filter(n => fs.statSync(path.join(home, n)).isDirectory()).join() === '.flex', fs.readdirSync(home));
  ok('only in FLEX: said so, in FLEX\'s own place', out1().folders === 'none' && out1().inFlex === true && out1().sources.length === 0, out1());
  lib.append('p-p1', { op: 'project.set', name: 'Sample Ridge', who: 'Tester' });
  const a = doc('p1', 'Sketches/Pit A/plan.pdf', '%PDF made-up plan');
  lib.putBlob(Buffer.from('picture'), 'png', null, 'p1');

  // ── Add shared folder ────────────────────────────────────────────────────
  const drive = mk(dir, 'Drive'), to = mk(drive, 'Sample Ridge');
  put(path.join(home, 'FLEX/Maps/Hill/1/2/3.png'), 'tile'); put(path.join(home, 'FLEX/Survey exports/Pit A/Pit A.csv'), 'shots'); put(path.join(home, 'FLEX/mine too.txt'), 'by hand'); put(path.join(home, 'Project index.html'), 'page');
  put(path.join(to, 'mine.txt'), 'already here');
  put(path.join(to, 'Sketches/Pit A/plan.pdf'), 'another plan');
  const before = snap(to), homeBefore = snap(home);
  ok('add shared folder: another file in the way is refused', await refused(() => F.addSharedFolder('p1', { path: to }), /already with other contents/) === true);
  ok('…and nothing changed there, nor in the project', snap(to) === before && lib.projDir('p1') === home);
  fs.rmSync(path.join(to, 'Sketches'), { recursive: true });
  ok('refused: inside FLEX\'s own folders', await refused(() => F.addSharedFolder('p1', { path: mk(dir, 'user', 'projects', 'x') }), /FLEX's own|in or around/) === true);
  const r = await F.addSharedFolder('p1', { path: to });
  ok('add shared folder: opens from there', r.ok && lib.projDir('p1') === to && out1().folders === 'shared' && out1().inFlex === false, r);
  const at = (...p) => fs.existsSync(path.join(to, ...p));
  ok('a folder with files in it already: no folders added', !at('GIS') && !at('Carto') && !at('Inbox') && !at('Trip Packets'), fs.readdirSync(to));
  ok('what FLEX made goes inside .flex, a survey export stays in sight, a file made by hand where it was', at('.flex', 'made', 'Maps', 'Hill', '1', '2', '3.png') && !at('FLEX', 'Maps') && at('Survey Data', 'Survey exports', 'Pit A', 'Pit A.csv') && at('FLEX', 'mine too.txt') && !at('Read me.txt') && !at('Project index.html') && at('.flex', 'Read me.txt'));
  lib.setProject('p5', 'New Area'); const to5 = mk(drive, 'New Area'); await F.addSharedFolder('p5', { path: to5 });
  ok('an empty folder gets the folder list', lib.LAYOUT.join() === 'Inbox,Survey Data,Sketches,Carto,GIS,Library,Media,Trips,Misc' && lib.LAYOUT.every(d => fs.existsSync(path.join(to5, d))) && ['Carto/Finished Maps/Older Maps', 'Carto/Working Carto', 'GIS', 'Trips/Trip Reports'].every(d => fs.existsSync(path.join(to5, d))) && fs.readdirSync(to5).sort().join() === lib.LAYOUT.concat('.flex').sort().join(), fs.readdirSync(to5));
  ok('its files and records came along; what was there stayed', lib.blobPath(a.h + '.pdf') === path.join(to, 'Sketches', 'Pit A', 'plan.pdf') && lines(lib.read('p-p1')).length === 1 && docPath('p1', a.id) === 'Sketches/Pit A/plan.pdf' && fs.readFileSync(path.join(to, 'mine.txt'), 'utf8') === 'already here');
  ok('the old folder stays as it was', snap(home) === homeBefore);
  const e = lib.append('p-p1', { op: 'note.set', note: 'n1', target: 'station:c1:A1', text: 'after', who: 'Tester' });
  ok('numbering goes on, in the new folder', e.seq === 2 && fs.readFileSync(path.join(to, '.flex', 'logs', 'project', `log-${lib.device()}.jsonl`), 'utf8').includes('"after"'), e);
  lib.setProject('p9', 'Other'); mk(lib.projDir('p9'), 'x');
  ok('refused: a folder that is a project already', await refused(() => F.addSharedFolder('p9', { path: to }), /already the FLEX project/) === true);

  // An older project gets the new folders only when asked, in place
  const old = mk(dir, 'user', 'projects', 'Older one');
  ['Survey Data', 'Trip Packets', 'Inventory', 'Inbox'].forEach(d => mk(old, d));
  put(path.join(old, '.flex', 'project.json'), JSON.stringify({ id: 'old1', name: 'Older one' })); mk(old, '.flex', 'logs', 'project');
  lib.openFolder(old);
  ok('an older project: left alone, its own folders protected', lib.projectsOut().find(p => p.id === 'old1').folders === 'older' && lib.layoutOf(old).join() === 'Inbox,Survey Data,Trip Packets,Inventory' && !fs.existsSync(path.join(old, 'GIS')), lib.layoutOf(old));
  await F.addSharedFolder('old1');
  ok('…until Add shared folder, in place: the missing ones are added, none taken away', fs.existsSync(path.join(old, 'GIS')) && fs.existsSync(path.join(old, 'Trip Packets')) && !fs.existsSync(path.join(old, 'Trips')) && lib.projDir('old1') === old && lib.projectsOut().find(p => p.id === 'old1').folders === 'shared');

  // ── Look-only folders ────────────────────────────────────────────────────
  const theirs = mk(dir, 'Their Drive');
  put(path.join(theirs, 'Maps', 'old map.pdf'), '%PDF their map'); put(path.join(theirs, 'data', 'x.dat'), 'x'); put(path.join(theirs, '.flex', 'secret.txt'), 's');
  const s0 = snap(theirs);
  const src = F.addSource('p1', { id: 'src1', name: 'Their Drive', path: theirs });
  ok('look only: added, the path kept on this computer only', src.dir === theirs && out1().sources[0].here === true && !lib.read('p-p1').includes(JSON.stringify(theirs).slice(1, -1)));
  const tr = await F.sourceTree('p1', 'src1');
  ok('look only: its files are listed, hidden ones not', tr.here && tr.files.map(f => f.p).sort().join() === 'Maps/old map.pdf,data/x.dat', tr);
  ok('look only: a file opens', lib.projFile('p1', '@src1/Maps/old map.pdf') === path.join(theirs, 'Maps', 'old map.pdf'));
  ok('look only: never outside it, never .flex', !lib.projFile('p1', '@src1/../Drive/Sample Ridge/mine.txt') && !lib.projFile('p1', '@src1/.flex/secret.txt') && !lib.projFile('p1', '@nope/Maps/old map.pdf'));
  ok('look only: no project made or opened in it', await refused(() => lib.openFolder(path.join(theirs, 'Maps'), { create: true }), /look only/) === true && await refused(() => lib.openFolder(theirs, { create: true }), /look only/) === true);
  ok('look only: no project around it', await refused(() => lib.openFolder(dir, { create: true }), /look only|holds/) === true);
  ok('look only: no new folder, no shared folder in it', await refused(() => lib.newFolder(theirs, 'New'), /look only/) === true && await refused(() => F.addSharedFolder('p9', { path: path.join(theirs, 'Maps') }), /look only/) === true);
  ok('look only: a new project can\'t be put there', await refused(() => lib.setProject('p8', 'X', path.join(theirs, 'X')), /look only/) === true && !lib.projDir('p8'));
  ok('look only: Move… can\'t take from it or put into it', await refused(() => lib.moveInProject('p1', '@src1/data/x.dat', 'Misc')) === true && await refused(() => lib.moveInProject('p1', '../../Their Drive/data/x.dat', 'Misc')) === true);
  if (process.platform !== 'win32') {                  // a link in the project that leads there
    fs.symlinkSync(theirs, path.join(to, 'Linked'));
    ok('look only: no writing through a link', await refused(() => lib.moveInProject('p1', 'mine.txt', 'Linked')) === true && await refused(() => lib.makeDir('p1', 'Linked/New')) === true && await refused(() => lib.guardWrite(path.join(to, 'Linked', 'a', 'b.txt')), /look only/) === true);
  }
  ok('a folder with a project in it can\'t be look only (FLEX writes there)', await refused(() => F.addSource('p1', { id: 's2', path: drive }), /FLEX writes there/) === true && await refused(() => F.addSource('p1', { id: 's2', path: path.join(to, 'Survey Data') }), /FLEX writes there/) === true);
  ok('nor one with FLEX\'s own files', await refused(() => F.addSource('p1', { id: 's2', path: path.join(dir, 'user') }), /own files/) === true);

  // ── HTTP ─────────────────────────────────────────────────────────────────
  const srv = http.createServer((q, s) => { const u = new URL(q.url, 'http://x'); lib.handle(q, s, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(res => srv.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const j = async (p, body) => { const x = await fetch(base + p, body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); return Object.assign(await x.json(), { _s: x.status }); };
  if (process.platform !== 'win32') ok('http: a file saved through a link is refused', /look only/.test((await j('putfile?project=p1&path=' + encodeURIComponent('Linked/new.txt'), 'x')).error));
  ok('http: the look-only list', (await j('source-tree?project=p1&source=src1')).files.length === 2);
  const nf = await j('new-folder', { path: drive, name: 'New: one' });
  ok('http: new folder, a safe name', nf.ok && nf.path === path.join(drive, 'New- one') && fs.existsSync(nf.path), nf);
  ok('http: the same name again is refused', (await j('new-folder', { path: drive, name: 'New- one' }))._s === 400);
  ok('nothing was written in the look-only folder', snap(theirs) === s0);

  // ── Moved outside FLEX ───────────────────────────────────────────────────
  const T = (...x) => path.join(to, ...x), mv = (x, y) => { fs.mkdirSync(path.dirname(T(y)), { recursive: true }); fs.renameSync(T(x), T(y)); };
  const b = doc('p1', 'Inbox/scan 1.pdf', '%PDF scan one'), c = doc('p1', 'Inbox/scan 2.pdf', '%PDF scan two'), d = doc('p1', 'Inbox/scan 3.pdf', '%PDF scan three'), g = doc('p1', 'Inbox/gone.pdf', '%PDF it is gone');
  let k = await F.checkFiles('p1');
  ok('nothing moved: nothing to do', k.ok && k.checked === 5 && !k.moved.length && !k.ask.length && !k.missing.length, k);
  put(T('Library', 'decoy.pdf'), '%PDF scan 0ne');                          // same size as scan 1, other contents
  mv('Inbox/scan 1.pdf', 'Sketches/Pit A/scan 1.pdf');                      // moved
  mv('Inbox/scan 2.pdf', 'Sketches/Pit A/field book.pdf');                  // moved and renamed
  mv('Inbox/scan 3.pdf', 'Sketches/Pit A/one.pdf'); fs.copyFileSync(T('Sketches/Pit A/one.pdf'), T('Library/two.pdf'));      // in two places now
  fs.rmSync(T('Inbox/gone.pdf')); put(T('Misc/gone.pdf'), '%PDF same name, other text');
  k = await F.checkFiles('p1');
  ok('moved, and moved with a new name: found', docPath('p1', b.id) === 'Sketches/Pit A/scan 1.pdf' && docPath('p1', c.id) === 'Sketches/Pit A/field book.pdf' && k.moved.length === 2, k);
  ok('…in FLEX\'s index too, and the file opens', index('p1')[b.h + '.pdf'] === 'Sketches/Pit A/scan 1.pdf' && lib.blobPath(c.h + '.pdf') === T('Sketches', 'Pit A', 'field book.pdf'));
  ok('in two places: asked, not guessed', k.ask.length === 1 && k.ask[0].from === 'Inbox/scan 3.pdf' && k.ask[0].options.map(o => o.p).sort().join() === 'Library/two.pdf,Sketches/Pit A/one.pdf' && docPath('p1', d.id) === 'Inbox/scan 3.pdf', k.ask);
  ok('not found: said, with the file of that name that is other', k.missing.length === 1 && k.missing[0].from === 'Inbox/gone.pdf' && k.missing[0].near.join() === 'Misc/gone.pdf' && docPath('p1', g.id) === 'Inbox/gone.pdf', k.missing);
  ok('a wrong pick is refused', /other contents/.test((await j('file-is-at?project=p1', { h: d.h, from: 'Inbox/scan 3.pdf', to: 'Misc/gone.pdf' })).error));
  await j('file-is-at?project=p1', { h: d.h, from: 'Inbox/scan 3.pdf', to: 'Sketches/Pit A/one.pdf' });
  ok('your pick is kept', docPath('p1', d.id) === 'Sketches/Pit A/one.pdf' && index('p1')[d.h + '.pdf'] === 'Sketches/Pit A/one.pdf');
  k = await j('check-files?project=p1', {});
  ok('again: only the lost one', !k.moved.length && !k.ask.length && k.missing.length === 1);
  // A file FLEX only knows from its index (no document): its size was noted while it was there
  const hx = put(T('Media', 'photo.png'), 'a made-up photo'); lib.indexFile('p1', hx + '.png', 'Media/photo.png');
  await F.checkFiles('p1'); mv('Media/photo.png', 'Media/2026-01-01 trip/first.png');
  k = await F.checkFiles('p1');
  ok('an indexed file, renamed: found by the size noted before', index('p1')[hx + '.png'] === 'Media/2026-01-01 trip/first.png', k);
  // Into the look-only folder (someone moved it to their Drive)
  fs.renameSync(T('Sketches/Pit A/scan 1.pdf'), path.join(theirs, 'Maps', 'scan 1.pdf')); const s1 = snap(theirs);
  await F.checkFiles('p1');
  ok('found in a look-only folder', docPath('p1', b.id) === '@src1/Maps/scan 1.pdf' && lib.blobPath(b.h + '.pdf') === path.join(theirs, 'Maps', 'scan 1.pdf') && snap(theirs) === s1, docPath('p1', b.id));
  fs.renameSync(theirs, theirs + ' off');
  k = await F.checkFiles('p1');
  ok('that folder not there (unplugged): not called lost', k.away.join() === 'Their Drive' && !k.missing.some(m => m.from.startsWith('@')) && docPath('p1', b.id) === '@src1/Maps/scan 1.pdf', k);
  fs.renameSync(theirs + ' off', theirs);
  // The project's own drive not there
  fs.renameSync(to, to + ' off');
  k = await F.checkFiles('p1');
  ok('the project\'s folder not there: nothing looked for, nothing changed', k.offline === true && !k.missing.length);
  fs.renameSync(to + ' off', to);
  // Compass projects: said, never changed
  put(T('Survey Data', 'Pit A', 'Pit A.dat'), 'made-up'); const mak = '#Pit A\\Pit A.dat;\r\n#Pit B\\Pit B.dat;\r\n#C:\\else\\where.dat;\r\n'; put(T('Survey Data', 'Whole area.mak'), mak);
  put(T('Survey Data', 'Older', 'Pit B.dat'), 'made-up b');
  k = await F.checkFiles('p1');
  ok('a Compass project that names a moved survey: said, with where it is now', k.mak.length === 1 && k.mak[0].gone.length === 1 && k.mak[0].gone[0].name === 'Pit B\\Pit B.dat' && k.mak[0].gone[0].now.join() === 'Survey Data/Older/Pit B.dat' && fs.readFileSync(T('Survey Data', 'Whole area.mak'), 'utf8') === mak, k.mak);
  // Archived: read-only
  lib.setArchived('p1', true, 'Tester'); mv('Sketches/Pit A/field book.pdf', 'Library/field book.pdf');
  k = await F.checkFiles('p1');
  ok('archived: said, not written', k.missing.some(m => m.near.join() === 'Library/field book.pdf') && docPath('p1', c.id) === 'Sketches/Pit A/field book.pdf', k);
  lib.setArchived('p1', false, 'Tester');
  F.removeSource('p1', 'src1');
  ok('look only taken away: the folder itself untouched', out1().sources.length === 0 && snap(theirs) === s1);
  srv.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
