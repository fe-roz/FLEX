// Tests of Move… (library.js moveInProject): a file or folder moves inside the project folder; FLEX's
// fingerprint index, the documents' originals (doc.file) and the Compass projects (.mak) follow it.
// Synthetic data (made-up names), a temp folder.
//
//   node tools/test_move.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexmove-'));
process.env.FLEX_LIBRARY_DIR = path.join(dir, 'library');
process.env.FLEX_PROJECTS_DIR = path.join(dir, 'projects');
const lib = require(path.join(__dirname, '..', 'library.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const lines = t => t.split('\n').filter(Boolean).map(JSON.parse);
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

(async () => {
  fs.mkdirSync(path.join(dir, 'Test Hills'));
  lib.setProject('mv1', 'Test Hills', path.join(dir, 'Test Hills'));
  const pd = lib.projDir('mv1');
  const P = (...a) => path.join(pd, ...a);
  ok('new folder: the locked layout', lib.LAYOUT.every(d => fs.existsSync(P(d))) && !fs.existsSync(P('To sort')) && fs.existsSync(P('.flex', 'Read me.txt')) && !fs.existsSync(P('Read me.txt')));

  // A scan in Inbox that FLEX knows as a document (tagged to a cave)
  const scan = Buffer.from('%PDF-1.4 a made-up scan');
  fs.writeFileSync(P('Inbox', 'scan 1.pdf'), scan);
  const h = sha(scan);
  lib.indexFile('mv1', h + '.pdf', 'Inbox/scan 1.pdf');
  lib.append('p-mv1', { op: 'project.set', name: 'Test Hills', who: 'Tester' });
  lib.append('docs', { op: 'doc.add', doc: 'dA', kind: 'sketch-plan', title: 'Plan', pages: [], tags: ['project:mv1'], who: 'Tester' }, 'mv1');
  lib.append('docs', { op: 'doc.tag', doc: 'dA', target: 'cave:c1', who: 'Tester' }, 'mv1');
  lib.append('docs', { op: 'doc.file', doc: 'dA', file: { h, ext: 'pdf', name: 'scan 1.pdf', path: 'Inbox/scan 1.pdf', size: scan.length }, who: 'Tester' }, 'mv1');
  const D0 = FL.replayDocs(lines(lib.read('docs')));
  ok('setup: the document is the project\'s', FL.docsOf(D0, FL.replayProject(lines(lib.read('p-mv1')), 'mv1')).some(d => d.id === 'dA'));

  const r1 = lib.moveInProject('mv1', 'Inbox/scan 1.pdf', 'Sketches/Sample Pit', 'Tester');
  ok('move a file: on disk', r1.ok && r1.path === 'Sketches/Sample Pit/scan 1.pdf' && fs.existsSync(P('Sketches', 'Sample Pit', 'scan 1.pdf')) && !fs.existsSync(P('Inbox', 'scan 1.pdf')), r1);
  ok('move a file: the fingerprint index follows', lib.blobPath(h + '.pdf') === P('Sketches', 'Sample Pit', 'scan 1.pdf') && JSON.parse(fs.readFileSync(P('.flex', 'files.json'), 'utf8'))[h + '.pdf'] === 'Sketches/Sample Pit/scan 1.pdf');
  const D1 = FL.replayDocs(lines(lib.read('docs')));
  ok('move a file: the document\'s original follows, its tags stay', r1.docs === 1 && D1.docs.dA.file.path === 'Sketches/Sample Pit/scan 1.pdf' && D1.docs.dA.file.h === h && D1.docs.dA.tags['cave:c1'], D1.docs.dA);

  // A Compass project and its survey files
  fs.mkdirSync(P('Survey Data', 'Sample Pit'), { recursive: true });
  fs.writeFileSync(P('Survey Data', 'MASTER.MAK'), '/ made-up project\r\n@500000.000,5000000.000,100.000,14,0.000;\r\n&North American 1983;\r\n#Sample Pit\\SP1.DAT,\r\n A1[m,500000.000,5000000.000,100.000];\r\n#Inbox-free.dat;\r\n#OTHER.DAT;\r\n');
  fs.writeFileSync(P('Survey Data', 'Sample Pit', 'SP1.DAT'), 'made-up survey text');
  fs.writeFileSync(P('Survey Data', 'OTHER.DAT'), 'made-up survey text 2');
  fs.writeFileSync(P('Inbox', 'SP2.DAT'), 'made-up survey text 3');
  ok('makFiles: names and places', lib.makFiles(fs.readFileSync(P('Survey Data', 'MASTER.MAK'), 'latin1')).map(e => e.name).join('|') === 'Sample Pit\\SP1.DAT|Inbox-free.dat|OTHER.DAT');

  const r2 = lib.moveInProject('mv1', 'Survey Data/OTHER.DAT', 'Survey Data/Sample Pit', 'Tester');
  const mak2 = fs.readFileSync(P('Survey Data', 'MASTER.MAK'), 'latin1');
  ok('move a survey file: the Compass project names its new place', r2.compass.length === 1 && r2.compass[0].names === 1 && mak2.includes('#Sample Pit\\OTHER.DAT;') && mak2.includes('#Sample Pit\\SP1.DAT,') && mak2.includes(' A1[m,500000.000,5000000.000,100.000];'), mak2);

  const r3 = lib.moveInProject('mv1', 'Survey Data/Sample Pit', 'Survey Data/Caves', 'Tester');
  const mak3 = fs.readFileSync(P('Survey Data', 'MASTER.MAK'), 'latin1');
  ok('move a folder: every file under it, and the Compass project (its own back-slashes)', r3.moved.length === 2 && mak3.includes('#Caves\\Sample Pit\\SP1.DAT,') && mak3.includes('#Caves\\Sample Pit\\OTHER.DAT;') && fs.existsSync(P('Survey Data', 'Caves', 'Sample Pit', 'SP1.DAT')), [r3, mak3]);
  ok('…and nothing else in the file changed (line endings, header, link stations)', mak3 === '/ made-up project\r\n@500000.000,5000000.000,100.000,14,0.000;\r\n&North American 1983;\r\n#Caves\\Sample Pit\\SP1.DAT,\r\n A1[m,500000.000,5000000.000,100.000];\r\n#Inbox-free.dat;\r\n#Caves\\Sample Pit\\OTHER.DAT;\r\n', mak3);

  const r4 = lib.moveInProject('mv1', 'Survey Data/MASTER.MAK', 'Survey Data/Caves', 'Tester');
  const mak4 = fs.readFileSync(P('Survey Data', 'Caves', 'MASTER.MAK'), 'latin1');
  ok('move the Compass project itself: its names now start from its new place', mak4.includes('#Sample Pit\\SP1.DAT,') && mak4.includes('#Sample Pit\\OTHER.DAT;') && mak4.includes('#..\\Inbox-free.dat;'), mak4);
  ok('the rest of the Compass project is unchanged', mak4.startsWith('/ made-up project\r\n@500000.000,5000000.000,100.000,14,0.000;\r\n&North American 1983;\r\n'));

  // A Compass project that uses "/" keeps "/"; LF line endings stay LF
  fs.writeFileSync(P('Survey Data', 'Caves', 'FWD.MAK'), '#Sample Pit/SP1.DAT;\n#Sample Pit/OTHER.DAT;\n');
  lib.moveInProject('mv1', 'Survey Data/Caves/Sample Pit/OTHER.DAT', 'Survey Data/Caves', 'Tester');
  const fwd = fs.readFileSync(P('Survey Data', 'Caves', 'FWD.MAK'), 'latin1'), back2 = fs.readFileSync(P('Survey Data', 'Caves', 'MASTER.MAK'), 'latin1');
  ok('a "/" Compass project stays "/", LF stays LF', fwd === '#Sample Pit/SP1.DAT;\n#OTHER.DAT;\n', fwd);
  ok('…while the "\\" one beside it is updated too', back2.includes('#OTHER.DAT;') && back2.includes('#Sample Pit\\SP1.DAT,'), back2);

  // Refusals
  ok('refused: over an existing file', (() => { fs.writeFileSync(P('Misc', 'SP2.DAT'), 'x'); return throws(() => lib.moveInProject('mv1', 'Inbox/SP2.DAT', 'Misc'), /is there already/); })());
  ok('refused: a folder into itself', throws(() => lib.moveInProject('mv1', 'Survey Data', 'Survey Data/Caves'), /inside itself/));
  ok('refused: .flex', throws(() => lib.moveInProject('mv1', '.flex/files.json', 'Misc'), /bad path/) && throws(() => lib.moveInProject('mv1', 'Inbox/SP2.DAT', '.flex'), /bad path/));
  ok('refused: outside the project', throws(() => lib.moveInProject('mv1', '../x', 'Misc'), /bad path/) && throws(() => lib.moveInProject('mv1', 'Inbox/SP2.DAT', '../../elsewhere'), /bad path/));
  ok('refused: missing file', throws(() => lib.moveInProject('mv1', 'Inbox/none.txt', 'Misc'), /not found/));
  ok('same place: nothing to do', lib.moveInProject('mv1', 'Inbox/SP2.DAT', 'Inbox').same === true);
  ok('to the top', lib.moveInProject('mv1', 'Inbox/SP2.DAT', '').path === 'SP2.DAT' && fs.existsSync(P('SP2.DAT')));
  ok('mkdir: a new folder, names made safe', lib.makeDir('mv1', 'Library/Permits: 2026').path === 'Library/Permits- 2026' && fs.existsSync(P('Library', 'Permits- 2026')));
  ok('mkdir: refused in .flex', throws(() => lib.makeDir('mv1', '.flex/x')));
  lib.setArchived('mv1', true, 'Tester');
  ok('refused: an archived project', throws(() => lib.moveInProject('mv1', 'SP2.DAT', 'Misc'), /archived/));
  lib.setArchived('mv1', false, 'Tester');

  // HTTP
  const srv = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); lib.handle(req, res, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const j = async (p, o) => { const r = await fetch(base + p, o); return Object.assign(await r.json(), { _status: r.status }); };
  const hm = await j('move?project=mv1', { method: 'POST', body: JSON.stringify({ from: 'SP2.DAT', to: 'Survey Data', who: 'Tester' }) });
  ok('http move', hm.ok && hm.path === 'Survey Data/SP2.DAT', hm);
  const hb = await j('move?project=mv1', { method: 'POST', body: JSON.stringify({ from: 'nope', to: 'Misc' }) });
  ok('http move: error → 400', hb._status === 400 && /not found/.test(hb.error));
  const hl = await j('layout');
  ok('http layout', hl.layout.join() === lib.LAYOUT.join());
  srv.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
