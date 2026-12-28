// Tests of "Project index.html" (project_index.js + library.js writeIndex): caves, their leads (open first,
// closed apart), links to the files tagged to them, surface leads, untagged project files, escaping, nothing
// fetched from elsewhere, the same file on every computer. Synthetic data (made-up names), a temp folder.
//
//   node tools/test_project_index.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexpix-'));
process.env.FLEX_LIBRARY_DIR = path.join(dir, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(dir, 'projects');
const lib = require(path.join(__dirname, '..', 'library.js'));
const PIX = require(path.join(__dirname, '..', 'project_index.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const H = '0'.repeat(63);

(async () => {
  lib.setProject('px1', 'Test Basin', path.join(process.env.FLEX_PROJECTS_DIR, 'Test Basin'));
  fs.mkdirSync(path.join(process.env.FLEX_PROJECTS_DIR, 'Test Basin', 'Inventory'));      // as an older project has it
  const pd = lib.projDir('px1'), sc = 'p-px1', w = { who: 'Tester' };
  const add = (op, x) => lib.append(sc, Object.assign({ op }, w, x));
  const doc = (op, x) => lib.append('docs', Object.assign({ op }, w, x), 'px1');
  add('project.set', { name: 'Test Basin', desc: 'A made-up project' });
  add('cave.set', { cave: 'c1', name: 'Sample Pit' });
  add('cave.set', { cave: 'c2', name: 'Fake <Hollow> & Co' });
  add('lead.set', { lead: 'L1', target: 'station:c1:A4', fields: { status: 'open', desc: 'Tight crawl, blowing', priority: '2' } });
  add('lead.set', { lead: 'L2', target: 'station:c1:B2', fields: { status: 'deadend', desc: 'Went 10 m and pinched' } });
  add('lead.set', { lead: 'L3', target: 'feature:f1', fields: { desc: 'Dig on the ridge' } });
  add('lead.set', { lead: 'L4', target: 'station:c1:Z9', fields: { status: 'open', desc: 'gone' } }); add('lead.del', { lead: 'L4' });
  doc('doc.add', { doc: 'd1', kind: 'sketch-plan', title: 'A survey plan', pages: [], tags: ['survey:c1:A'] });
  doc('doc.file', { doc: 'd1', file: { h: '1' + H, ext: 'pdf', name: 'plan.pdf', path: 'Sketches/Sample Pit/A plan #1.pdf' } });
  doc('doc.add', { doc: 'd2', kind: 'photo', title: 'Entrance photo', pages: [], tags: ['station:c1:A1', 'station:c2:X1'] });
  doc('doc.file', { doc: 'd2', file: { h: '2' + H, ext: 'jpg', name: 'e.jpg', path: 'Media/entrance.jpg' } });
  doc('doc.add', { doc: 'd3', kind: 'letter', title: 'Permit letter', pages: [], tags: ['project:px1'] });
  doc('doc.file', { doc: 'd3', file: { h: '3' + H, ext: 'pdf', name: 'permit.pdf', path: 'Library/permit.pdf' } });
  doc('doc.add', { doc: 'd4', kind: 'notes', title: 'Old notes (pages only)', pages: [], tags: ['cave:c2'] });
  doc('doc.add', { doc: 'd5', kind: 'other', title: 'Other project doc', pages: [], tags: ['project:elsewhere'] });

  const P = FL.replayProject(lib.read(sc).split('\n').filter(Boolean).map(JSON.parse), 'px1');
  const D = FL.replayDocs(lib.read('docs').split('\n').filter(Boolean).map(JSON.parse));
  const M = PIX.model(FL, P, D);
  const c1 = M.caves.find(c => c.name === 'Sample Pit'), c2 = M.caves.find(c => c.id === 'c2');
  ok('model: the caves, A–Z', M.caves.map(c => c.id).join() === 'c2,c1', M.caves.map(c => c.name));
  ok('model: a cave\'s leads, open first, deleted ones out', c1.leads.length === 2 && c1.leads[0].open && c1.leads[0].where === 'A4' && !c1.leads[1].open, c1.leads);
  ok('model: lead fields with their labels', c1.leads[0].fields.some(([k, v]) => k === 'Description' && v === 'Tight crawl, blowing') && c1.leads[0].fields.some(([k]) => /Priority/.test(k)));
  ok('model: files tagged to a survey or a station of the cave', c1.files.map(f => f.path).join('|') === 'Media/entrance.jpg|Sketches/Sample Pit/A plan #1.pdf' && c1.files[1].about === 'survey A', c1.files);
  ok('model: one file under every cave it is about', c2.files.map(f => f.path).join() === 'Media/entrance.jpg' && c2.files[0].about === 'station X1');
  ok('model: a document with no file in the folder is listed apart', c2.noFile.length === 1 && c2.noFile[0].title === 'Old notes (pages only)');
  ok('model: surface leads', M.surface.length === 1 && /Dig/.test(M.surface[0].fields.map(x => x[1]).join()));
  ok('model: project files tagged to no cave; another project\'s left out', M.other.files.map(f => f.path).join() === 'Library/permit.pdf' && !JSON.stringify(M).includes('Other project doc'));

  const page = PIX.html(M, '2026-03-04T05:06:07Z');
  ok('page: names escaped', page.includes('Fake &lt;Hollow&gt; &amp; Co') && !page.includes('<Hollow>'));
  ok('page: relative links, each part encoded', page.includes('href="Sketches/Sample%20Pit/A%20plan%20%231.pdf"') && page.includes('href="Media/entrance.jpg"'));
  ok('page: nothing from elsewhere (no http, no src=)', !/https?:\/\//.test(page) && !/\ssrc=/.test(page));
  ok('page: a search box', page.includes('id="q"'));
  const page2 = PIX.html(M, '2026-03-04T05:06:07Z', { at: '2026-03-05T10:20:30Z', by: 'Tester' });
  ok('page: last updated, date and the FLEX name, and the last change', page2.includes('Last updated 2026-03-05 10:20 UTC by FLEX for Tester') && page2.includes('last change in the project 2026-03-04'));
  ok('page: "1 file", "1 open lead"', page.includes('1 open lead · 2 files') && page.includes('0 open leads · 1 file<'), page.match(/class="cc">[^<]*/g));

  // Written into the folder by the server, a moment after a change; the same content is not written again
  const r1 = lib.writeIndex('px1');
  const f = path.join(pd, 'Project index.html');
  ok('writeIndex: at the top of the project, with the FLEX name of who changed it here', r1 && r1.path === f && fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('Sample Pit') && fs.readFileSync(f, 'utf8').includes('by FLEX for ' + w.who));
  ok('writeIndex: the computer\'s own name is not in the shared page', !fs.readFileSync(f, 'utf8').includes(os.hostname()));
  ok('writeIndex: unchanged → not written again', lib.writeIndex('px1').same === true);
  add('lead.set', { lead: 'L5', target: 'station:c2:X1', fields: { status: 'open', desc: 'New one' } });
  await new Promise(r => setTimeout(r, 1800));
  ok('a change rewrites it by itself', fs.readFileSync(f, 'utf8').includes('New one'));
  // Inventory/<name>.csv: one per inventory, a cache off the map too
  add('inv.set', { inv: 'i1', target: 'station:c1:A4', fields: { name: 'Rope cache', desc: 'Dry bag behind the rock', mode: 'log' }, prev: null });
  add('inv.log', { inv: 'i1', log: 'g1', date: '2026-02-01', by: 'Tester', action: 'left', items: [{ name: 'Rope 30 m', qty: 2 }, { name: 'Bolts', qty: 10 }] });
  add('inv.log', { inv: 'i1', log: 'g2', date: '2026-02-09', by: 'Tester B', action: 'took', items: [{ name: 'Bolts', qty: 4 }], text: 'used, "=1+1" not a formula' });
  add('inv.set', { inv: 'i2', target: FL.T.place('Storage unit'), fields: { name: 'Garage shelf', mode: 'list', list: 'Helmets x3\nSpare lights' }, prev: null });
  ok('a place off the map is a target', FL.parseTarget(FL.T.place('Storage unit')).kind === 'place' && FL.parseTarget('place:Storage unit').place === 'Storage unit');
  fs.writeFileSync(path.join(pd, 'Inventory', 'Garage shelf.csv'), 'my own list');           // someone's own file by that name
  const r2 = lib.writeIndex('px1');
  const rope = fs.readFileSync(path.join(pd, 'Inventory', 'Rope cache.csv'), 'utf8');
  ok('inventory csv: marked, where, contents and log', rope.startsWith('Made by FLEX') && rope.includes('At,"Sample Pit, station A4"') && rope.includes('Rope 30 m,2,2026-02-01') && rope.includes('Bolts,6,') &&
    rope.includes('2026-02-09,Tester B,took,4 × Bolts'), rope);
  ok('inventory csv: no formula in a cell', rope.includes('"used, ""=1+1"" not a formula"') && !/,=/.test(rope));
  ok('inventory csv: someone\'s own file is left; FLEX\'s gets (FLEX)', fs.readFileSync(path.join(pd, 'Inventory', 'Garage shelf.csv'), 'utf8') === 'my own list' &&
    fs.readFileSync(path.join(pd, 'Inventory', 'Garage shelf (FLEX).csv'), 'utf8').includes('Storage unit (off the map)') && r2.inventory.written.length === 2, r2.inventory);
  // Photos of the log: copied beside the list, named by date and fingerprint, listed in the CSV's log
  const img1 = Buffer.from('fake jpeg one'), img2 = Buffer.from('fake png two');
  const b1 = lib.putBlob(img1, 'jpg', null, 'px1'), b2 = lib.putBlob(img2, 'png', null, 'px1'), gone = { h: 'f'.repeat(64), ext: 'jpg' };
  add('inv.log', { inv: 'i1', log: 'g3', date: '2026-02-10', by: 'Tester', action: 'note', text: 'pictures', photos: [b1, b2, gone] });
  add('inv.log', { inv: 'i1', log: 'g4', date: '2026-02-11', by: 'Tester', action: 'checked', photos: [b1] });
  const r3 = lib.writeIndex('px1'), pdir = path.join(pd, 'Inventory', 'Rope cache photos');
  const n1 = '2026-02-10 ' + b1.h.slice(0, 10) + '.jpg', n2 = '2026-02-10 ' + b2.h.slice(0, 10) + '.png';
  ok('photos: copied into Inventory/<list> photos/, each once, named by date + fingerprint', fs.existsSync(path.join(pdir, n1)) && fs.readFileSync(path.join(pdir, n2)).equals(img2) &&
    fs.readdirSync(pdir).length === 2 && r3.inventory.photos.copied.length === 2, [fs.readdirSync(pdir), r3.inventory.photos]);
  ok('photos: one not on this computer is counted, not made up', r3.inventory.photos.missing === 1);
  const rope2 = fs.readFileSync(path.join(pd, 'Inventory', 'Rope cache.csv'), 'utf8');
  ok('photos: the CSV log names the files and their folder', rope2.includes('Photos (in ""Rope cache photos"")') && rope2.includes(n1 + '; ' + n2) && rope2.includes('checked,,,' + n1), rope2);
  ok('photos: unchanged → not copied again', lib.writeIndex('px1').inventory.photos.copied.length === 0);
  fs.writeFileSync(path.join(pdir, 'my own picture.jpg'), 'mine');
  fs.writeFileSync(path.join(pdir, '2026-01-01 0123456789.jpg'), 'looks like FLEX but is not');
  add('inv.set', { inv: 'i1', fields: { name: 'Rope dump' }, prev: { name: 'Rope cache' } });
  lib.writeIndex('px1');
  ok('inventory renamed: new file, FLEX\'s old one taken away', fs.existsSync(path.join(pd, 'Inventory', 'Rope dump.csv')) && !fs.existsSync(path.join(pd, 'Inventory', 'Rope cache.csv')));
  ok('inventory renamed: photos copied to the new folder; FLEX\'s copies leave the old one, other files stay', fs.existsSync(path.join(pd, 'Inventory', 'Rope dump photos', n1)) &&
    !fs.existsSync(path.join(pdir, n1)) && !fs.existsSync(path.join(pdir, n2)) && fs.existsSync(path.join(pdir, 'my own picture.jpg')) && fs.existsSync(path.join(pdir, '2026-01-01 0123456789.jpg')), fs.readdirSync(pdir));
  add('inv.log', { inv: 'i1', log: 'g4', date: '2026-02-11', by: 'Tester', action: 'checked', photos: [] });
  add('inv.log', { inv: 'i1', log: 'g3', date: '2026-02-10', by: 'Tester', action: 'note', text: 'pictures', photos: [b2] });
  lib.writeIndex('px1');
  ok('a photo taken out of its entries: FLEX\'s copy goes; an emptied folder goes', fs.readdirSync(path.join(pd, 'Inventory', 'Rope dump photos')).join() === n2);
  add('inv.log', { inv: 'i1', log: 'g3', date: '2026-02-10', by: 'Tester', action: 'note', text: 'pictures', photos: [] });
  lib.writeIndex('px1');
  ok('no photos left: the folder goes', !fs.existsSync(path.join(pd, 'Inventory', 'Rope dump photos')));
  add('inv.del', { inv: 'i2' });
  lib.writeIndex('px1');
  ok('inventory removed: its file goes, the other file stays', !fs.existsSync(path.join(pd, 'Inventory', 'Garage shelf (FLEX).csv')) && fs.existsSync(path.join(pd, 'Inventory', 'Garage shelf.csv')));
  ok('unchanged: nothing written', lib.writeIndex('px1').inventory.written.length === 0);

  // The worker's regular task: a change that only synced in (another computer's log file) reaches the page.
  ok('indexTask: nothing new says so and writes nothing', (t => t.ok && t.note === 'page unchanged')(lib.indexTask('px1')), lib.indexTask('px1'));
  const before = fs.statSync(f).mtimeMs;
  fs.writeFileSync(path.join(pd, '.flex', 'logs', 'project', 'log-otherpc.jsonl'), JSON.stringify({ id: 'otherpc.1', dev: 'otherpc', seq: 1, t: '2026-03-06T08:00:00Z', who: 'A. Friend', op: 'lead.set', lead: 'L9', target: 'station:c2:X2', fields: { status: 'open', desc: 'Synced in from elsewhere' } }) + '\n');
  const it = lib.indexTask('px1');
  ok('indexTask: a synced-in change is picked up', it.ok && /page rewritten/.test(it.note) && fs.readFileSync(f, 'utf8').includes('Synced in from elsewhere'), it);
  ok('indexTask: then quiet again', lib.indexTask('px1').note === 'page unchanged' && fs.statSync(f).mtimeMs >= before);
  ok('indexTask: a project with no folder here is not an error', (t => t.ok && /No project folder/.test(t.note))(lib.indexTask('nope')));

  lib.makeFolder(path.join(dir, 'md'), 'md1', 'My data'); lib.registerPrivate('md1', 'My data', path.join(dir, 'md'));
  ok('My data gets no index', lib.writeIndex('md1') === null && !fs.existsSync(path.join(dir, 'md', 'Project index.html')));

  // In a shared folder: neither, and what an older FLEX put there is put away; anything of somebody's stays.
  const photo = Buffer.from('a made-up photo'), ph = lib.putBlob(photo, 'jpg', null, 'px1');
  add('inv.set', { inv: 'gs', target: FL.T.place('Shed'), fields: { name: 'Shed box', mode: 'log' }, prev: null }); add('inv.log', { inv: 'gs', log: 'gl', date: '2026-04-01', action: 'left', items: [{ name: 'Rope', qty: 1 }], photos: [ph] });
  lib.writeIndex('px1');
  const sh = path.join(dir, 'Drive', 'Test Basin'), S = (...p) => path.join(sh, ...p); fs.cpSync(pd, sh, { recursive: true }); fs.rmSync(pd, { recursive: true });
  const boxPhoto = fs.readdirSync(S('Inventory', 'Shed box photos'))[0];
  fs.writeFileSync(S('Inventory', 'Shed box photos', 'mine.jpg'), 'by hand'); fs.mkdirSync(S('FLEX')); fs.writeFileSync(S('budget.txt'), 'by hand');
  lib.openFolder(sh);
  ok('shared: opening it changes nothing', fs.existsSync(S('Project index.html')) && fs.existsSync(S('Inventory', 'Shed box.csv')));
  const pa = lib.writeIndex('px1');
  ok('shared: FLEX\'s page, Read me, lists and photo copies are in .flex/attic, no page is written', ['Read me.txt', 'Project index.html', 'Inventory/Shed box.csv', 'Inventory/Shed box photos/' + boxPhoto].every(r => pa.putAway.includes(r) && !fs.existsSync(S(r)) && fs.existsSync(S('.flex', 'attic', r))) && !fs.existsSync(S('FLEX')), pa);
  ok('shared: people\'s own files stay', fs.readFileSync(S('Inventory', 'Garage shelf.csv'), 'utf8') === 'my own list' && fs.existsSync(S('Inventory', 'Shed box photos', 'mine.jpg')) && fs.existsSync(S('budget.txt')));
  fs.writeFileSync(S('Read me.txt'), 'Welcome to our project'); fs.writeFileSync(S('Project index.html'), '<h1>ours</h1>'); fs.mkdirSync(S('FLEX')); fs.writeFileSync(S('FLEX', 'x.txt'), 'x');
  ok('shared: files of those names that aren\'t FLEX\'s stay, a FLEX folder with something in it too', lib.writeIndex('px1').putAway.length === 0 && fs.existsSync(S('Read me.txt')) && fs.existsSync(S('Project index.html')) && fs.existsSync(S('FLEX', 'x.txt')));
  // Where things FLEX makes go
  ok('shared: into .flex/made', lib.madeDir(sh, 'Maps') === S('.flex', 'made', 'Maps') && lib.projectsOut().find(p => p.id === 'px1').exportsIn === 'Survey Data/Survey exports');
  fs.mkdirSync(S('FLEX', 'Maps', 'Hill'), { recursive: true });
  ok('shared, from before: goes on in FLEX/, and is found', lib.madeDir(sh, 'Maps') === S('FLEX', 'Maps') && lib.findMade(sh, 'Maps', 'Hill') === S('FLEX', 'Maps', 'Hill'));
  fs.mkdirSync(S('.flex', 'made', 'Maps', 'Dale'), { recursive: true });
  ok('shared: in both places, both are found', lib.madeDir(sh, 'Maps') === S('.flex', 'made', 'Maps') && lib.findMade(sh, 'Maps', 'Hill') === S('FLEX', 'Maps', 'Hill') && lib.findMade(sh, 'Maps', 'Dale') === S('.flex', 'made', 'Maps', 'Dale') && lib.findMade(sh, 'Maps', 'No') === null);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
