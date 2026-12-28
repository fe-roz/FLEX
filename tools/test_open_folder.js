// Tests of "Open a project folder…" (library.js): browsing folders, opening a folder that is already a FLEX
// project (a shared Drive folder), making a chosen folder into a new project, refusals, Drive conflict copies
// of a log, the log stamp, and the HTTP routes. Synthetic data, a temp folder.
//
//   node tools/test_open_folder.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexopen-'));
process.env.FLEX_LIBRARY_DIR = path.join(dir, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(dir, 'projects');
const lib = require(path.join(__dirname, '..', 'library.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const lines = t => t.split('\n').filter(Boolean).map(JSON.parse);
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

(async () => {
  const dev = lib.device();
  // A friend's project folder, as a synced drive brings it: .flex with the project and the friend's log.
  const drive = path.join(dir, 'Drive', 'My Drive');
  const shared = path.join(drive, 'Sample Ridge');
  fs.mkdirSync(path.join(shared, '.flex', 'logs', 'project'), { recursive: true });
  fs.writeFileSync(path.join(shared, '.flex', 'project.json'), JSON.stringify({ id: 'shr1', name: 'Sample Ridge', created: '2026-01-01T00:00:00Z' }));
  const friend = (seq, op, x) => JSON.stringify(Object.assign({ id: 'pcFRIEND.' + seq, dev: 'pcFRIEND', seq, t: '2026-02-0' + seq + 'T10:00:00Z', who: 'Tester B', op }, x));
  fs.writeFileSync(path.join(shared, '.flex', 'logs', 'project', 'log-pcFRIEND.jsonl'), [friend(1, 'project.set', { name: 'Sample Ridge' }), friend(2, 'note.set', { note: 'n1', target: 'station:c1:A1', text: 'drip' })].join('\n') + '\n');
  const plain = path.join(drive, 'Plain folder');
  fs.mkdirSync(plain, { recursive: true });
  fs.writeFileSync(path.join(plain, 'notes.txt'), 'keep me');

  // Browse
  const top = lib.browse('');
  ok('browse: no path → starting places, home first', top.path === null && top.roots.length && top.roots[0].label === 'Home');
  const b = lib.browse(drive);
  ok('browse: sub-folders, project folders named', b.path === drive && b.dirs.map(d => d.name).join() === 'Plain folder,Sample Ridge' && b.dirs[1].project === 'Sample Ridge' && b.dirs[0].project === null, b.dirs);
  ok('browse: parent', b.parent === path.dirname(drive));
  ok('browse: a project folder says so, not open yet', lib.browse(shared).project.id === 'shr1' && lib.browse(shared).open === false);
  ok('browse: hidden folders (.flex) left out', !lib.browse(shared).dirs.some(d => d.name === '.flex'));
  ok('browse: missing folder refused', throws(() => lib.browse(path.join(dir, 'nope'))));

  // Open a folder that is a project
  const r1 = lib.openFolder(shared);
  ok('open: a project folder is added with its own id and name', r1.added && r1.id === 'shr1' && r1.name === 'Sample Ridge' && lib.projDir('shr1') === shared, r1);
  ok('open: the friend\'s entries are read', lines(lib.read('p-shr1')).length === 2 && FL.replayProject(lines(lib.read('p-shr1')), 'shr1').name === 'Sample Ridge');
  ok('open: nothing is written into someone else\'s project folder by opening it', !fs.existsSync(path.join(shared, '.flex', 'files.json')) && !fs.existsSync(path.join(shared, 'Read me.txt')) &&
    !fs.existsSync(path.join(shared, 'Inbox')) && !fs.existsSync(path.join(shared, 'Project index.html')) && fs.readdirSync(path.join(shared, '.flex', 'logs', 'project')).join() === 'log-pcFRIEND.jsonl' &&
    JSON.parse(fs.readFileSync(path.join(shared, '.flex', 'project.json'), 'utf8')).created === '2026-01-01T00:00:00Z', fs.readdirSync(shared));
  ok('open: again → already', lib.openFolder(shared).already === true && lib.projects().filter(p => p.id === 'shr1').length === 1);
  ok('browse: now open', lib.browse(shared).open === true);
  const mine = lib.append('p-shr1', { op: 'note.set', note: 'n2', target: 'station:c1:A2', text: 'mine', who: 'Tester A' });
  ok('open: this PC writes its own log in the shared folder', fs.existsSync(path.join(shared, '.flex', 'logs', 'project', `log-${dev}.jsonl`)) && mine.seq === 1);

  // A second copy of the same project elsewhere: refused while the first is there; taken when the first is gone
  const copy = path.join(dir, 'Copy of ridge');
  fs.cpSync(shared, copy, { recursive: true });
  ok('open: another copy of an open project refused', throws(() => lib.openFolder(copy), /already open from another folder/));
  fs.rmSync(shared, { recursive: true, force: true });
  const r2 = lib.openFolder(copy);
  ok('open: its folder gone (moved) → the new place is taken', r2.moved && lib.projDir('shr1') === copy, r2);

  // A plain folder
  const r3 = lib.openFolder(plain);
  ok('open: a plain folder is not made a project without asking', r3.notProject === true && r3.name === 'Plain folder' && !fs.existsSync(path.join(plain, '.flex')));
  const had = fs.readdirSync(plain), r4 = lib.openFolder(plain, { create: true, name: 'Test Valley' });
  ok('create: a folder with files in it gets .flex and nothing else', r3.empty === false && fs.readdirSync(plain).filter(n => !had.includes(n)).join() === '.flex' && fs.existsSync(path.join(plain, '.flex', 'Read me.txt')) && lib.projectsOut().find(p => p.id === r4.id).folders === 'shared', fs.readdirSync(plain));
  const bare = path.join(dir, 'New area'); fs.mkdirSync(bare); fs.writeFileSync(path.join(bare, 'desktop.ini'), '');
  ok('create: an empty folder gets the layout, and nothing of FLEX\'s in sight', lib.openFolder(bare).empty === true && lib.openFolder(bare, { create: true }).created && fs.readdirSync(bare).sort().join() === lib.LAYOUT.concat('.flex', 'desktop.ini').sort().join() && !lib.LAYOUT.includes('FLEX'), fs.readdirSync(bare));
  ok('create: a new project in that folder, its files stay', r4.created && r4.name === 'Test Valley' && lib.projDir(r4.id) === plain && fs.readFileSync(path.join(plain, 'notes.txt'), 'utf8') === 'keep me' &&
    JSON.parse(fs.readFileSync(path.join(plain, '.flex', 'project.json'), 'utf8')).id === r4.id, r4);
  ok('create: no name → the folder\'s name', (() => { const d = path.join(dir, 'Unnamed spot'); fs.mkdirSync(d); return lib.openFolder(d, { create: true }).name === 'Unnamed spot'; })());
  const inner = path.join(plain, 'Sub');
  fs.mkdirSync(inner);
  ok('create: refused inside another project\'s folder', throws(() => lib.openFolder(inner, { create: true }), /inside another project/));
  ok('create: refused around another project\'s folder', throws(() => lib.openFolder(drive, { create: true }), /holds another project/));
  ok('open: refused inside .flex', throws(() => lib.openFolder(path.join(plain, '.flex'), { create: true }), /\.flex/));
  fs.mkdirSync(process.env.FLEX_PROJECTS_DIR, { recursive: true });
  ok('open: refused for FLEX\'s own folders', throws(() => lib.openFolder(process.env.FLEX_PROJECTS_DIR, { create: true }), /FLEX's own/));
  ok('open: missing folder refused', throws(() => lib.openFolder(path.join(dir, 'nope')), /does not exist/));

  // My data (a private project with a folder) is never opened as a project
  const md = path.join(dir, 'mydata');
  lib.makeFolder(md, 'mine01', 'My data');
  lib.registerPrivate('mine01', 'My data', md);
  ok('open: My data refused', throws(() => lib.openFolder(md), /My data/));

  // Drive conflict copies of a log: read, each entry once; numbering continues past them
  const logDir = path.join(copy, '.flex', 'logs', 'project');
  fs.writeFileSync(path.join(logDir, 'log-pcFRIEND (1).jsonl'), [friend(2, 'note.set', { note: 'n1', target: 'station:c1:A1', text: 'drip' }), friend(3, 'lead.set', { lead: 'L1', target: 'station:c1:A3', fields: { status: 'open' } })].join('\n') + '\n');
  const all = lines(lib.read('p-shr1'));
  ok('conflict copy: its new entry read, the repeated one once', all.length === 4 && all.filter(e => e.id === 'pcFRIEND.2').length === 1 && all.some(e => e.id === 'pcFRIEND.3'), all.map(e => e.id));
  fs.writeFileSync(path.join(logDir, `log-${dev} (conflicted copy).jsonl`), JSON.stringify({ id: dev + '.7', dev, seq: 7, op: 'note.set', note: 'n9', text: 'from a copy' }) + '\n');
  delete require.cache[require.resolve(path.join(__dirname, '..', 'library.js'))];
  const L2 = require(path.join(__dirname, '..', 'library.js'));       // a fresh start: numbering read from the files
  const e8 = L2.append('p-shr1', { op: 'note.set', note: 'n3', text: 'after' });
  ok('conflict copy of our own log: numbering continues past it', e8.seq === 8, e8.id);
  ok('our new entry goes to our plain file only', fs.readFileSync(path.join(logDir, `log-${dev}.jsonl`), 'utf8').includes(e8.id) && !fs.readFileSync(path.join(logDir, `log-${dev} (conflicted copy).jsonl`), 'utf8').includes(e8.id));
  ok('merge: an id found in a conflict copy is known', L2.merge('p-shr1', [JSON.parse(friend(3, 'lead.set', { lead: 'L1' }))]) === 0);

  // Stamp: changes when any computer's log grows
  const s1 = L2.stamp('shr1');
  fs.appendFileSync(path.join(logDir, 'log-pcFRIEND.jsonl'), friend(4, 'note.set', { note: 'n4', text: 'later' }) + '\n');
  ok('stamp: changes when another computer\'s log grows', L2.stamp('shr1') !== s1 && typeof s1 === 'string' && s1.length > 0);
  const s2 = L2.stamp('shr1');
  L2.append('p-shr1', { op: 'note.set', note: 'n5', text: 'own' });
  ok('stamp: our own writes leave it alone', L2.stamp('shr1') === s2);

  // HTTP
  const srv = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); L2.handle(req, res, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const j = async (p, o) => (await fetch(base + p, o)).json();
  const hb = await j('browse?path=' + encodeURIComponent(drive));
  ok('http browse', hb.dirs && hb.dirs.some(d => d.name === 'Plain folder'), hb);
  const other = path.join(drive, 'Http made');
  fs.mkdirSync(other);
  const ho = await j('open-folder', { method: 'POST', body: JSON.stringify({ path: other }) });
  ok('http open-folder: plain folder → notProject', ho.notProject === true);
  const hc = await j('open-folder', { method: 'POST', body: JSON.stringify({ path: other, create: true, name: 'Made over http' }) });
  ok('http open-folder create → id, and the list', hc.created && hc.projects.some(p => p.id === hc.id && p.folder === other), hc);
  const hs = await j('stamp?project=shr1');
  ok('http stamp', typeof hs.stamp === 'string' && hs.stamp.includes('log-pcFRIEND'));
  await fetch(base + 'stats?project=shr1', { method: 'POST', body: JSON.stringify({ v: 1, caves: {}, footprint: [] }) });
  ok('stats: kept on this computer, not in the shared folder', fs.existsSync(path.join(process.env.FLEX_LIBRARY_DIR, 'stats', 'shr1.json')) && !fs.existsSync(path.join(copy, '.flex', 'stats.json')) &&
    (await j('stats?project=shr1')).v === 1);
  const bad = await fetch(base + 'open-folder', { method: 'POST', body: JSON.stringify({ path: path.join(dir, 'nope') }) });
  ok('http open-folder: error → 400 with a message', bad.status === 400 && /does not exist/.test((await bad.json()).error));
  srv.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
