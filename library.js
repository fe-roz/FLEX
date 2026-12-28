// The project library on the PC: what people add to a project (caves,
// documents, notes, leads, field survey), shared with FLEX Field by sync
// files. Same entries as the phone (android/.../LibStore.kt); the rules
// (replay, merge, conflicts, proposals) are in viewer_build/libs/flexlib.js,
// which the page runs. This module only keeps the files.
//
// Every project lives in a folder of its own (its home; doc 14):
//
//   <project folder>/                         readable files: Survey data/, Caves/…, To sort/
//   <project folder>/.flex/project.json        { id, name, created }
//   <project folder>/.flex/logs/project/log-<dev>.jsonl   the project's entries (scope p-<id>)
//   <project folder>/.flex/logs/docs/log-<dev>.jsonl      its documents' entries (scope docs)
//   <project folder>/.flex/renders/<sha256>.jpg           page images: renderings of the
//                                                          originals, made for viewing in FLEX
//   <project folder>/.flex/blobs/<sha256>.<ext>           other stored files (survey files…)
//   <project folder>/.flex/files.json         readable files known by fingerprint:
//                                              { "<sha256>.<ext>": "Caves/…/file.pdf" }
//
// FLEX's own data stays in user_files/library/:
//
//   device.json        this PC's device id
//   projects.json      the projects: [{ id, name, dir, sources }] (dir relative to user_files/ or absolute;
//                      sources: the look-only folders as this computer has them, project_files.js)
//   kv.json            small page settings (last sync file)
//   docs-unassigned/   document entries made with no project open
//   p-<id>/, docs/, blobs/   the library before project folders (read only for projects
//                            that have no folder yet; kept as the backup after migrating)
//
// Scopes stay "p-<project id>" and "docs", so FLEX Field and sync files don't
// change. "docs" is read across all project folders; writes go to the folder
// of the project named in ?project=. The PC writes only its own log files; the
// server numbers its entries. Entries from sync files go to the sending
// devices' files, once each.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const FL = require('./viewer_build/libs/flexlib.js');            // the rules (replay, moves) — the same file the page runs

const ROOT = process.env.FLEX_LIBRARY_DIR || path.join(__dirname, 'user_files', 'library');   // env: tests
const USER_FILES = path.dirname(ROOT);
const PROJECTS_DIR = process.env.FLEX_PROJECTS_DIR || path.join(USER_FILES, 'projects');
const SCOPE_RE = /^(docs|p-[A-Za-z0-9_-]{1,40})$/;
const DEV_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const EXTS = new Set(['jpg', 'png', 'webp', 'pdf', 'plt', 'tif', 'kml', 'kmz', 'json', 'bin']);   // plt: survey files (text); tif: original scans; kml/kmz/json: data files; bin: terrain patches
const IMAGE = new Set(['jpg', 'png', 'webp']);                          // page images → .flex/renders
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', plt: 'text/plain; charset=utf-8', tif: 'image/tiff', bin: 'application/octet-stream',
  kml: 'application/vnd.google-earth.kml+xml', kmz: 'application/vnd.google-earth.kmz', json: 'application/json' };
const MAX_BLOB = 40 << 20;
const MAX_BODY = 64 << 20;

function root() { fs.mkdirSync(ROOT, { recursive: true }); return ROOT; }
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

let _device = null;
function device() {
  if (_device) return _device;
  const f = path.join(root(), 'device.json');
  try { const id = JSON.parse(fs.readFileSync(f, 'utf8')).id; if (DEV_RE.test(id || '')) return (_device = id); } catch (_) {}
  _device = 'pc' + crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(f, JSON.stringify({ id: _device, created: Date.now() }));
  return _device;
}

// ── Projects and their folders ───────────────────────────────────────────────
function projects() { try { const a = JSON.parse(fs.readFileSync(path.join(root(), 'projects.json'), 'utf8')); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
function saveProjects(list) {
  const f = path.join(root(), 'projects.json');
  fs.writeFileSync(f + '.part', JSON.stringify(list, null, 1)); fs.renameSync(f + '.part', f);
}
const absDir = d => (d ? (path.isAbsolute(d) ? d : path.join(USER_FILES, d)) : null);
const relDir = d => { const r = path.relative(USER_FILES, d); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : d; };
/** The project's folder, or null for a project still in the old library. */
function projDir(pid) { const p = projects().find(x => x.id === pid); return p && p.dir ? absDir(p.dir) : null; }
const folderProjects = () => projects().filter(p => p.dir).map(p => ({ id: p.id, dir: absDir(p.dir) }));   // (incl. My data)
/** A folder name Windows, macOS and Linux all accept. */
function safeName(name) {
  const s = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '').replace(/^[. ]+/, '').trim().slice(0, 80);
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) || !s ? 'Project' : s;
}
// The project folder's layout (locked 2026-12-20): every file has one home by what it is; what it is about
// (cave, survey, station, trip) is a FLEX tag. _Originals/ is made only while a project is being sorted.
// Leads, gear, rigging and the file list are in the workbook at the top. Folders made before 2026-12-28 have an older list;
// they stay as they are until "Add shared folder" is pressed.
const LAYOUT = ['Inbox', 'Survey Data', 'Sketches', 'Carto', 'GIS', 'Library', 'Media', 'Trips', 'Misc'];
const LAYOUT_IN = ['Carto/Finished Maps', 'Carto/Finished Maps/Older Maps', 'Carto/Working Carto', 'Trips/Trip Reports'];
const LAYOUT_OLD = ['Trip Reports', 'Trip Packets', 'Leads, Inventory and Rigging', 'Inventory', 'FLEX'];
// A shared folder is for people, with or without FLEX: what FLEX makes for itself goes inside .flex (.flex/made/). A project in
// FLEX's own folder on this computer has it in FLEX/, and so does a shared one from before 2026-12-28 for what is there already.
const ownPlace = d => FILES.within(PROJECTS_DIR, d) || projects().some(p => p.private && p.dir && absDir(p.dir) === d);
const holds = d => { try { return fs.readdirSync(d).length > 0; } catch (_) { return false; } };
/** Where a project's folder keeps one kind of thing FLEX makes: 'Maps', 'Areas', 'Phone files', 'CalTopo backup'. */
function madeDir(pd, kind) {
  const now = path.join(pd, '.flex', 'made', kind), old = path.join(pd, 'FLEX', kind);
  return ownPlace(pd) || (!holds(now) && holds(old)) ? old : now;
}
/** Where one thing of a kind is, wherever that was (an older FLEX on another computer may still add to FLEX/), or null. */
const findMade = (pd, kind, name) => ['.flex/made', 'FLEX'].map(d => path.join(pd, ...d.split('/'), kind, name)).find(f => fs.existsSync(f)) || null;
/** The folder of survey exports, which people ask for: in sight. → its place in the project, "a/b" */
const exportsIn = pd => (ownPlace(pd) || holds(path.join(pd, 'FLEX', 'Survey exports')) ? 'FLEX/Survey exports' : 'Survey Data/Survey exports');
/** Where the copy of a project made for a shared folder has a file that is in FLEX/ here. */
const sharedPlace = r => r.replace(/^FLEX\/(Maps|Areas|Phone files|CalTopo backup)(?=\/|$)/, '.flex/made/$1').replace(/^FLEX\/Survey exports(?=\/|$)/, 'Survey Data/Survey exports');
/** Nothing in it yet that a person would see? */
const isEmptyFolder = d => fs.readdirSync(d).every(n => n.startsWith('.') || /^(desktop\.ini|thumbs\.db|icon\r)$/i.test(n));
/** Make a project's folder (nothing is overwritten; an older folder's To sort/ etc. stay as they are). layout: false
 *  makes no folders to file things in (they appear when FLEX files something): a project only in FLEX, or (shared) one
 *  in a folder people have organized already. */
function makeFolder(dir, id, name, { layout = true, shared = layout } = {}) {
  FILES.guardWrite(dir);
  const older = ['Trip Reports', 'Trip Packets'].some(d => fs.existsSync(path.join(dir, d)));          // its trips have a place: no second one
  for (const d of ['.flex/logs/project', '.flex/logs/docs', '.flex/renders', '.flex/blobs', '.flex/attic'].concat(layout ? LAYOUT.concat(LAYOUT_IN).filter(d => !older || !/^Trips\b/.test(d)) : [])) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const pf = path.join(dir, '.flex', 'project.json');
  if (!fs.existsSync(pf)) fs.writeFileSync(pf, JSON.stringify({ id, name, created: new Date().toISOString(), folders: shared ? 'shared' : 'none' }, null, 1));
  const fi = path.join(dir, '.flex', 'files.json');
  if (!fs.existsSync(fi)) fs.writeFileSync(fi, '{}');
  const rm = path.join(dir, ...(ownPlace(dir) ? [] : ['.flex']), 'Read me.txt');
  if (!fs.existsSync(rm)) { try { fs.writeFileSync(rm, README); } catch (_) {} }
}
/** The shared layout in a folder that is this project already (Add shared folder). */
function makeShared(dir, id, name, { layout = true } = {}) {
  makeFolder(dir, id, name, { layout, shared: true });
  const pf = path.join(dir, '.flex', 'project.json'), o = JSON.parse(fs.readFileSync(pf, 'utf8'));
  if (o.folders !== 'shared') { o.folders = 'shared'; fs.writeFileSync(pf + '.part', JSON.stringify(o, null, 1)); fs.renameSync(pf + '.part', pf); }
}
/** The layout's folders a project has (an older project: the older ones too). */
const layoutOf = pd => LAYOUT.concat(LAYOUT_OLD).filter(d => { try { return fs.statSync(path.join(pd, d)).isDirectory(); } catch (_) { return false; } });
const README = [
  'This folder is a FLEX project.',
  '',
  'Open it in FLEX with Project > Open a project folder... It can live anywhere, a synced',
  'Google Drive or Dropbox folder included: everyone who has the folder opens the same project.',
  '',
  'The .flex folder is FLEX\'s own data. Each computer writes only its own log file there,',
  'so several people can share the folder without overwriting each other. Do not edit or',
  'delete anything in .flex by hand.',
  '',
].join('\r\n');
/**
 * Name a project, or add a new one. A new project is only in FLEX: its folder is
 * user_files/projects/<name>/, without the shared layout; or it is made in `dir`,
 * with the layout. A project already in the
 * old library keeps working from there until it's migrated.
 */
function setProject(id, name, dir) {
  if (!ID_RE.test(id || '')) throw new Error('bad project id');
  const list = projects();
  const p = list.find(x => x.id === id);
  const nm = String(name || '').trim().slice(0, 60);
  if (p) {
    if (nm) p.name = nm;
    if (p.dir) { const pf = path.join(absDir(p.dir), '.flex', 'project.json'); try { const o = JSON.parse(fs.readFileSync(pf, 'utf8')); if (nm) { o.name = nm; fs.writeFileSync(pf, JSON.stringify(o, null, 1)); } } catch (_) {} }
  } else {
    const legacy = fs.existsSync(path.join(root(), 'p-' + id));
    const entry = { id, name: nm };
    if (!legacy) {
      let d = dir ? path.resolve(String(dir)) : path.join(PROJECTS_DIR, safeName(nm || id));
      if (!dir) { let n = 2; const base = d; while (fs.existsSync(d) && !isProjectFolder(d, id)) d = `${base} (${n++})`; }
      makeFolder(d, id, nm, { layout: !!dir });
      entry.dir = relDir(d);
    }
    list.push(entry);
  }
  saveProjects(list);
  return list;
}
function isProjectFolder(d, id) { try { return JSON.parse(fs.readFileSync(path.join(d, '.flex', 'project.json'), 'utf8')).id === id; } catch (_) { return false; } }
/** A private project (My data): has a folder, never listed as a project. */
function registerPrivate(id, name, dir) {
  if (!ID_RE.test(id || '') || !isProjectFolder(dir, id)) throw new Error('not this project’s folder');
  const list = projects();
  if (!list.find(x => x.id === id)) { list.push({ id, name, dir: relDir(path.resolve(dir)), private: true }); saveProjects(list); }
  _seq.clear(); _blobIndex = null;
}
/** Record a readable file by fingerprint in the project's files.json. */
function indexFile(pid, name, rel) {
  const pd = projDir(pid);
  if (!pd || !nameRe.test(name)) return;
  const fi = path.join(pd, '.flex', 'files.json');
  let o = {}; try { o = JSON.parse(fs.readFileSync(fi, 'utf8')) || {}; } catch (_) {}
  if (o[name] === rel) return;
  o[name] = rel;
  fs.writeFileSync(fi + '.part', JSON.stringify(o, null, 1)); fs.renameSync(fi + '.part', fi);
  if (_blobIndex) _blobIndex.set(name, path.join(pd, rel));
}
/** Point a project at its (migrated) folder. */
function adoptFolder(id, dir) {
  if (!ID_RE.test(id || '') || !isProjectFolder(dir, id)) throw new Error('not this project’s folder');
  const list = projects();
  const p = list.find(x => x.id === id);
  if (!p) throw new Error('unknown project');
  p.dir = relDir(path.resolve(dir));
  saveProjects(list);
  _seq.clear(); _blobIndex = null;
}

// ── Open a project folder ───────────────────────────────────────────────────
// A project can live in any folder (a synced Google Drive folder, a USB disk…). "Open a project folder…" lists
// folders on this computer (browse) and either registers a folder that is already a FLEX project (its
// .flex/project.json says which) or makes a chosen folder into a new project (its files stay where they are).
// Nothing is moved or deleted. Only the page on this computer may ask (the server answers 127.0.0.1 only by
// default; a request from elsewhere is refused all the same).
function folderProject(d) {
  try { const o = JSON.parse(fs.readFileSync(path.join(d, '.flex', 'project.json'), 'utf8')); return o && ID_RE.test(o.id || '') ? { id: o.id, name: String(o.name || '').slice(0, 60) || o.id } : null; } catch (_) { return null; }
}
const sameDir = (a, b) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch (_) { return path.resolve(a) === path.resolve(b); } };
/** Good starting places: home, its usual folders, synced-drive folders that exist, drives (Windows), FLEX's own. */
function browseRoots() {
  const home = os.homedir(), out = [], seen = new Set();
  const add = (label, p) => { try { if (!p || seen.has(p) || !fs.statSync(p).isDirectory()) return; } catch (_) { return; } seen.add(p); out.push({ label, path: p }); };
  add('Home', home);
  ['Desktop', 'Documents', 'Google Drive', 'GoogleDrive', 'My Drive', 'Dropbox', 'OneDrive'].forEach(n => add(n, path.join(home, n)));
  try { fs.readdirSync(path.join(home, 'Library', 'CloudStorage')).forEach(n => add(n.replace(/^GoogleDrive-.*/, 'Google Drive'), path.join(home, 'Library', 'CloudStorage', n))); } catch (_) {}   // macOS
  if (process.platform === 'win32') for (const c of 'CDEFGHIJKLMNOPQRSTUVWXYZ') add(c + ':', c + ':\\');
  else add('Computer', '/');
  add('FLEX projects', PROJECTS_DIR);
  return out;
}
/** A folder's sub-folders (names only), and whether each (and it) is a FLEX project. */
function browse(p) {
  const dir = p ? path.resolve(String(p)) : null;
  if (!dir) return { path: null, roots: browseRoots(), dirs: [] };
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { throw new Error('cannot open that folder'); }
  const dirs = ents.filter(e => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.') && !e.name.startsWith('$'))
    .map(e => { const f = path.join(dir, e.name); try { if (!fs.statSync(f).isDirectory()) return null; } catch (_) { return null; } const pr = folderProject(f); return { name: e.name, project: pr ? pr.name : null }; })
    .filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })).slice(0, 2000);
  const up = path.dirname(dir);
  const pr = folderProject(dir), known = pr && projects().find(x => x.id === pr.id);
  return { path: dir, parent: up !== dir ? up : null, project: pr, open: !!(known && known.dir && sameDir(absDir(known.dir), dir)), roots: browseRoots(), dirs };
}
/**
 * Open a folder as a project. A FLEX project folder is added to the list (same id: the same project on every
 * computer). Another folder becomes a new project only with create (named `name`, or after the folder).
 * → { id, name, added | already | moved | created } or { notProject: true }.
 */
function openFolder(p, { create = false, name = '' } = {}) {
  const dir = p ? path.resolve(String(p)) : null;
  try { if (!dir || !fs.statSync(dir).isDirectory()) throw 0; } catch (_) { throw new Error('that folder does not exist'); }
  if (dir.split(path.sep).includes('.flex')) throw new Error('choose the project folder itself, not a folder inside .flex');
  FILES.guardWrite(dir);                               // an open project's folder is written to
  const held = projects().flatMap(x => x.sources || []).find(s => FILES.within(dir, s.dir));
  if (held) throw new Error(`that folder holds “${held.name}”, which is look only`);
  if (sameDir(dir, USER_FILES) || sameDir(dir, ROOT) || sameDir(dir, PROJECTS_DIR)) throw new Error('that is one of FLEX\'s own folders: choose a project folder inside it');
  const list = projects();
  const pr = folderProject(dir);
  if (pr) {
    const p0 = list.find(x => x.id === pr.id);
    if (p0 && p0.private) throw new Error('that folder is My data, which is always open');
    if (p0 && p0.dir && sameDir(absDir(p0.dir), dir)) return { id: pr.id, name: p0.name || pr.name, already: true };
    if (p0 && p0.dir && isProjectFolder(absDir(p0.dir), pr.id)) throw new Error(`this project is already open from another folder (${absDir(p0.dir)}). One computer opens one copy of a project.`);
    if (p0 && !p0.dir) throw new Error('this project is in FLEX\'s old library on this computer: move it to a folder first (tools/migrate_to_project_folders.js), then open this folder');
    if (p0) { p0.dir = relDir(dir); saveProjects(list); _seq.clear(); _blobIndex = null; mirrorArchived(pr.id); return { id: pr.id, name: p0.name || pr.name, moved: true }; }   // its old folder is gone: this is it now
    list.push({ id: pr.id, name: pr.name, dir: relDir(dir) });
    saveProjects(list); _seq.clear(); _blobIndex = null;
    // Nothing is written into a project someone else made just by opening it: this computer's log, the layout's folders
    // and so on appear only when something is actually saved or filed there.
    mirrorArchived(pr.id);
    return { id: pr.id, name: pr.name, added: true };
  }
  if (!create) return { notProject: true, name: path.basename(dir), empty: isEmptyFolder(dir) };
  for (const x of list) if (x.dir) {                   // not inside another project's folder, nor around one
    const r = path.relative(absDir(x.dir), dir), r2 = path.relative(dir, absDir(x.dir));
    if (!r.startsWith('..') && !path.isAbsolute(r)) throw new Error('that folder is inside another project\'s folder');
    if (r2 && !r2.startsWith('..') && !path.isAbsolute(r2)) throw new Error('that folder holds another project\'s folder');
  }
  const id = crypto.randomBytes(8).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || ('p' + Date.now());
  const nm = String(name || '').trim().slice(0, 60) || path.basename(dir).slice(0, 60) || 'Project';
  makeFolder(dir, id, nm, { layout: isEmptyFolder(dir), shared: true });      // a folder with things in it is organized already
  list.push({ id, name: nm, dir: relDir(dir) });
  saveProjects(list);
  return { id, name: nm, created: true };
}
/** A new folder on this computer (the folder list's "New folder here…"): one plain name, never in a look-only folder. */
function newFolder(parent, name) {
  const up = parent ? path.resolve(String(parent)) : null;
  try { if (!up || !fs.statSync(up).isDirectory()) throw 0; } catch (_) { throw new Error('that folder does not exist'); }
  if (!String(name || '').trim()) throw new Error('give the folder a name');
  if (up.split(path.sep).includes('.flex')) throw new Error('not inside .flex');
  const d = path.join(up, safeName(name));
  FILES.guardWrite(d);
  if (fs.existsSync(d)) throw new Error('there is a folder or file with that name already');
  fs.mkdirSync(d);
  return { ok: true, path: d };
}
/** A cheap fingerprint of a project's logs (and every docs log): it changes when another computer's log grows. */
function stamp(pid) {
  const dirs = (pid ? scopeDirs('p-' + pid) || [] : []).concat(scopeDirs('docs') || []);
  const own = `log-${device()}.jsonl`;                 // this PC's own writes don't count: the page has them already
  return dirs.map(d => logFiles(d).filter(n => n !== own).map(n => { try { const st = fs.statSync(path.join(d, n)); return n + ':' + st.size + ':' + Math.round(st.mtimeMs); } catch (_) { return n; } }).join(',')).join('|');
}
const loopback = req => /^(127\.|::1$|::ffff:127\.)/.test(String((req.socket && req.socket.remoteAddress) || ''));

// ── Logs ─────────────────────────────────────────────────────────────────────
/** Every folder a scope's entries live in (for reading). */
function scopeDirs(scope) {
  if (!SCOPE_RE.test(scope || '')) return null;
  if (scope === 'docs') {
    const dirs = folderProjects().map(p => path.join(p.dir, '.flex', 'logs', 'docs'));
    // The old shared docs log counts while some project is still in the old library; once all
    // have folders it is only the backup. (Entries copied to a folder and still here are the
    // same entries, same ids: the replay counts them once.)
    if (!projects().some(p => p.dir && !p.private) || projects().some(p => !p.dir)) dirs.push(path.join(root(), 'docs'));
    dirs.push(path.join(root(), 'docs-unassigned'));
    return dirs;
  }
  const pd = projDir(scope.slice(2));
  return [pd ? path.join(pd, '.flex', 'logs', 'project') : path.join(root(), scope)];
}
/** The folder this PC writes a scope's entries to. */
function writeDir(scope, pid) {
  if (!SCOPE_RE.test(scope || '')) return null;
  let d;
  if (scope === 'docs') {
    const pd = pid && ID_RE.test(pid) ? projDir(pid) : null;
    d = pd ? path.join(pd, '.flex', 'logs', 'docs') : (folderProjects().length ? path.join(root(), 'docs-unassigned') : path.join(root(), 'docs'));
    // (No folders at all yet: the old library as before.)
  } else d = scopeDirs(scope)[0];
  fs.mkdirSync(d, { recursive: true });
  return d;
}
// A device's log is log-<dev>.jsonl. A synced folder (Google Drive, Dropbox…) can leave conflict copies beside it,
// such as "log-<dev> (1).jsonl" or "log-<dev> (conflicted copy).jsonl": they are read too, and an entry found in
// two files counts once (same id). This PC only ever appends to its own plain log-<dev>.jsonl.
const LOG_RE = /^log-([A-Za-z0-9_-]+)(?: [^/\\]*)?\.jsonl$/;
const isCopy = n => !/^log-[A-Za-z0-9_-]+\.jsonl$/.test(n);
const logFiles = d => { try { return fs.readdirSync(d).filter(n => LOG_RE.test(n)).sort((a, b) => isCopy(a) - isCopy(b) || (a < b ? -1 : a > b ? 1 : 0)); } catch (_) { return []; } };
function lines(text) {
  return String(text || '').split('\n').filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
}
const fileText = f => { const t = fs.readFileSync(f, 'utf8'); return t && !t.endsWith('\n') ? t + '\n' : t; };

function read(scope, at) {
  const dirs = scopeDirs(scope);
  if (!dirs) return '';
  const files = dirs.flatMap(d => logFiles(d).map(n => path.join(d, n)));
  let text = files.map(fileText).join('');
  if (files.some(f => isCopy(path.basename(f)))) {          // conflict copies: each entry once
    const seen = new Set();
    text = text.split('\n').filter(l => { if (!l.trim()) return false; let id = null; try { id = JSON.parse(l).id; } catch (_) {} if (id == null) return true; if (seen.has(id)) return false; seen.add(id); return true; }).join('\n') + '\n';
  }
  // A snapshot: only the entries up to a moment (an ISO time, or a day = the end of it).
  if (at) { const t = FL.snapshotTime(at); if (!t) return ''; return lines(text).filter(e => !e.t || e.t <= t).map(e => JSON.stringify(e)).join('\n') + '\n'; }
  return text;
}
const entriesOf = scope => lines(read(scope));

// Numbering: one series per device and scope. For "docs" the series spans
// every project's docs folder (one replay reads them all, so ids must not repeat).
const _seq = new Map();
function nextSeq(scope) {
  if (!_seq.has(scope)) {
    let max = 0;
    const dirs = scope === 'docs' ? [...scopeDirs('docs'), path.join(root(), 'docs')] : scopeDirs(scope);
    for (const d of dirs) {                            // our own file and any conflict copy of it
      for (const n of logFiles(d)) {
        if (LOG_RE.exec(n)[1] !== device()) continue;
        lines(fs.readFileSync(path.join(d, n), 'utf8')).forEach(e => { if (e.dev === device() && e.seq > max) max = e.seq; });
      }
    }
    _seq.set(scope, max);
  }
  const s = _seq.get(scope) + 1;
  _seq.set(scope, s);
  return s;
}
/** An entry this PC made: numbered here, appended to the PC's own file. */
function append(scope, entry, pid) {
  const d = writeDir(scope, pid);
  if (!d) throw new Error('bad scope');
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.op !== 'string' || !entry.op) throw new Error('bad entry');
  const dev = device(), seq = nextSeq(scope);
  const e = Object.assign({}, entry, { id: dev + '.' + seq, dev, seq });
  if (!e.t) e.t = new Date().toISOString();
  fs.appendFileSync(path.join(d, `log-${dev}.jsonl`), JSON.stringify(e) + '\n');
  scheduleIndex(scopeProject(scope) || (pid && ID_RE.test(pid) ? pid : null));
  return e;
}
/** Many entries this PC made at once (an import): numbered in order, written with one append. Answers { dev, first, n, t }:
 *  entry i got seq first + i and id "<dev>.<seq>" (the page builds them, so the answer stays small). */
function appendMany(scope, entries, pid) {
  const d = writeDir(scope, pid);
  if (!d) throw new Error('bad scope');
  if (!Array.isArray(entries) || !entries.length) throw new Error('bad entries');
  if (entries.some(x => !x || typeof x !== 'object' || Array.isArray(x) || typeof x.op !== 'string' || !x.op)) throw new Error('bad entry');
  const dev = device(), t = new Date().toISOString(), out = [];
  let first = 0;
  for (const entry of entries) {
    const seq = nextSeq(scope); if (!first) first = seq;
    const e = Object.assign({}, entry, { id: dev + '.' + seq, dev, seq });
    if (!e.t) e.t = t;
    out.push(JSON.stringify(e));
  }
  fs.appendFileSync(path.join(d, `log-${dev}.jsonl`), out.join('\n') + '\n');
  scheduleIndex(scopeProject(scope) || (pid && ID_RE.test(pid) ? pid : null));
  return { dev, first, n: entries.length, t };
}
/** Entries from a sync file: those not known yet (anywhere in the scope), into their devices' files. */
function merge(scope, entries, pid) {
  const d = writeDir(scope, pid);
  if (!d) throw new Error('bad scope');
  const known = new Set();
  for (const sd of scopeDirs(scope)) logFiles(sd).forEach(n => lines(fs.readFileSync(path.join(sd, n), 'utf8')).forEach(e => known.add(e.id)));
  const fresh = (Array.isArray(entries) ? entries : []).filter(e => e && DEV_RE.test(e.dev || '') && Number.isInteger(e.seq) && e.seq > 0
    && e.id === e.dev + '.' + e.seq && !known.has(e.id) && (known.add(e.id), true));
  fresh.sort((a, b) => (a.dev === b.dev ? a.seq - b.seq : (a.dev < b.dev ? -1 : 1)));
  const byDev = new Map();
  fresh.forEach(e => { if (!byDev.has(e.dev)) byDev.set(e.dev, []); byDev.get(e.dev).push(JSON.stringify(e)); });
  byDev.forEach((ls, dev) => fs.appendFileSync(path.join(d, `log-${dev}.jsonl`), ls.join('\n') + '\n'));
  if (byDev.has(device())) _seq.delete(scope);       // our own entries came back (a restore): renumber from the files
  if (fresh.some(e => e.op === 'project.archive') && scopeProject(scope)) mirrorArchived(scopeProject(scope));   // archived on another device
  if (fresh.length) scheduleIndex(scopeProject(scope) || (pid && ID_RE.test(pid) ? pid : null));
  return fresh.length;
}
const scopeProject = scope => (String(scope).startsWith('p-') ? String(scope).slice(2) : null);

// ── Stored files, by fingerprint ─────────────────────────────────────────────
const nameRe = /^([0-9a-f]{64})\.([a-z]{2,4})$/;
let _blobIndex = null;                                 // "<sha>.<ext>" → absolute path
function blobIndex() {
  if (_blobIndex) return _blobIndex;
  const ix = new Map();
  const add = (dir) => { try { fs.readdirSync(dir).forEach(n => { const m = nameRe.exec(n); if (m && EXTS.has(m[2]) && !ix.has(n)) ix.set(n, path.join(dir, n)); }); } catch (_) {} };
  for (const p of folderProjects()) {
    add(path.join(p.dir, '.flex', 'renders'));
    add(path.join(p.dir, '.flex', 'blobs'));
    try {
      const files = JSON.parse(fs.readFileSync(path.join(p.dir, '.flex', 'files.json'), 'utf8')) || {};
      for (const [n, rel] of Object.entries(files)) {
        const m = nameRe.exec(n); if (!m || !EXTS.has(m[2]) || ix.has(n)) continue;
        const f = String(rel).startsWith('@') ? FILES.resolve(p.id, rel) : path.join(p.dir, rel);     // "@…": in a look-only folder
        if (!f || (!String(rel).startsWith('@') && path.relative(p.dir, f).startsWith('..'))) continue;          // stays inside its project
        ix.set(n, f);
      }
    } catch (_) {}
  }
  add(path.join(root(), 'blobs'));                     // the old library (backup) last
  return (_blobIndex = ix);
}
function blobPath(name) {
  const m = nameRe.exec(name || '');
  if (!m || !EXTS.has(m[2])) return null;
  const f = blobIndex().get(name);
  if (f && fs.existsSync(f)) return f;
  if (f) _blobIndex = null;                            // moved or gone: look again next time
  return null;
}
/** Is f in this folder? Between two Windows drives path.relative gives the whole path (C:\…), with no ".." in it. */
function isIn(dir, f) { const r = path.relative(dir, f); return !path.isAbsolute(r) && r.split(path.sep)[0] !== '..'; }
/** Store bytes by fingerprint: in the project's folder when it has one, else the old library. */
function putBlob(buf, ext, want, pid) {
  if (!EXTS.has(ext)) throw new Error('bad type');
  if (buf.length > MAX_BLOB) throw new Error('page too large');
  const h = sha256(buf);
  if (want && want !== h) throw new Error('hash mismatch');
  const name = h + '.' + ext;
  const have = blobPath(name);
  const pd = pid && ID_RE.test(pid) ? projDir(pid) : null;
  const dir = pd ? path.join(pd, '.flex', IMAGE.has(ext) ? 'renders' : 'blobs') : path.join(root(), 'blobs');
  // Already stored in this project (or, for a project without a folder, anywhere): nothing to do.
  if (have && (!pd || isIn(pd, have))) return { h, ext };
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) { fs.writeFileSync(f + '.part', buf); fs.renameSync(f + '.part', f); }
  if (_blobIndex) _blobIndex.set(name, f);
  return { h, ext };
}

function kv() { try { return JSON.parse(fs.readFileSync(path.join(root(), 'kv.json'), 'utf8')) || {}; } catch (_) { return {}; } }
function kvSet(k, v) {
  if (typeof k !== 'string' || k.length > 200 || typeof v !== 'string' || v.length > 200000) throw new Error('bad setting');
  const o = kv(); o[k] = v;
  fs.writeFileSync(path.join(root(), 'kv.json'), JSON.stringify(o));
}


// ── Lifecycle: archive, move a cave to another project (doc 14, rule 9) ──────
// Archived is recorded in the project's own log (`project.archive`, so every device sees it) and mirrored in
// projects.json so the list and the write guard needn't replay a log. An archived project takes no new entries
// from the page (read-only); sync files still merge into it. Nothing here deletes a file or a folder.
function mirrorArchived(pid) {
  const list = projects(), p = list.find(x => x.id === pid);
  if (!p) return;
  const last = FL.sortEntries(entriesOf('p-' + pid).filter(e => e.op === 'project.archive')).pop();
  const on = !!(last && last.archived !== false);
  if (!!p.archived === on) return;
  if (on) p.archived = true; else delete p.archived;
  saveProjects(list);
}
const isArchived = pid => { const p = projects().find(x => x.id === pid); return !!(p && p.archived); };
function setArchived(pid, on, who, note) {
  if (!projects().some(p => p.id === pid && !p.private)) throw new Error('unknown project');
  const e = append('p-' + pid, { op: 'project.archive', archived: !!on, who: String(who || '').slice(0, 40) || 'FLEX', note: note ? String(note).slice(0, 200) : undefined }, pid);
  mirrorArchived(pid);
  return { ok: true, archived: !!on, entry: e.id };
}
/** Copy a stored file (by fingerprint) into another project's folder; the original stays. */
function copyBlobTo(name, toPid) {
  const m = nameRe.exec(name || ''), src = blobPath(name), pd = projDir(toPid);
  if (!m || !src || !pd) return false;
  const dir = path.join(pd, '.flex', IMAGE.has(m[2]) ? 'renders' : 'blobs'), dest = path.join(dir, name);
  if (fs.existsSync(dest)) return true;
  if (src.startsWith(pd + path.sep)) return true;
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(src, dest + '.part'); fs.renameSync(dest + '.part', dest);
  if (_blobIndex) _blobIndex.set(name, dest);
  return true;
}
/** Copy a folder's files into another (never over an existing file, never a link); returns how many were copied. */
function copyTree(from, to) {
  let n = 0;
  const walk = (a, b) => {
    let ents; try { ents = fs.readdirSync(a, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const x = path.join(a, e.name), y = path.join(b, e.name);
      if (e.isDirectory()) walk(x, y);
      else if (e.isFile() && !fs.existsSync(y)) { fs.mkdirSync(b, { recursive: true }); fs.copyFileSync(x, y + '.part'); fs.renameSync(y + '.part', y); n++; }
    }
  };
  walk(from, to);
  return n;
}
/**
 * Move a project cave, with what hangs on it, from one project to another. The source keeps a record ("moved to …")
 * and the destination one ("moved in from …"). Ids stay the same, so the cave's notes, leads, segments, labels and
 * its documents (tagged by cave id) are the same things on the other side. Files are copied, never deleted.
 * Safe to repeat: `move` is one id per move; what the destination already has is not added again.
 */
function moveCave(from, to, cid, move, who) {
  if (!ID_RE.test(from || '') || !ID_RE.test(to || '') || from === to) throw new Error('two different projects, please');
  if (!ID_RE.test(move || '')) throw new Error('bad move id');
  const all = projects().filter(p => !p.private), pf = all.find(p => p.id === from), pt = all.find(p => p.id === to);
  if (!pf || !pt) throw new Error('unknown project');
  if (isArchived(from) || isArchived(to)) throw new Error('an archived project is read-only: unarchive it first');
  const S = FL.replayProject(entriesOf('p-' + from), from), T = FL.replayProject(entriesOf('p-' + to), to);
  if (S.moves[move] && S.moves[move].dir === 'out') return { ok: true, already: true };           // done before
  const D = FL.replayDocs(entriesOf('docs'));
  const B = FL.caveBundle(S, D, cid);
  if (!B) throw new Error('that cave is not in the project');
  if (B.shared.length) throw new Error('a survey file of this cave also holds another cave; split the file into its caves first');
  const rename = FL.moveRenames(B, T), by = String(who || '').slice(0, 40) || 'FLEX';
  // 1. The files: survey files, document pages and originals, the cave's folder.
  B.blobs.forEach(b => copyBlobTo(b.h + '.' + b.ext, to));
  const spd = projDir(from), tpd = projDir(to);
  let copied = 0;
  if (spd && tpd) {
    B.readable.forEach(r => {
      const rel = String(r.path || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.' && x !== '..').join('/');
      const f = rel && rel.split('/')[0] !== '.flex' ? path.join(spd, rel) : null;            // (one in a look-only folder stays there)
      if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile() || fs.lstatSync(f).isSymbolicLink()) return;
      const dest = FILES.guardWrite(path.join(tpd, rel));
      if (!fs.existsSync(dest)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(f, dest + '.part'); fs.renameSync(dest + '.part', dest); copied++; }
      indexFile(to, r.h + '.' + r.ext, rel);
    });
    const cn = safeName(B.cave.name);
    for (const [a, b] of [['Caves', 'Caves'], [exportsIn(spd), exportsIn(tpd)]])                  // an older cave folder; the survey export
      if (fs.existsSync(path.join(spd, a, cn))) copied += copyTree(path.join(spd, a, cn), FILES.guardWrite(path.join(tpd, b, cn)));
  }
  // 2. The destination: the cave and what hangs on it, then its record.
  const put = (scope, pid, e) => append(scope, Object.assign({ who: by }, e), pid);
  FL.caveMoveEntries(B, T, rename).forEach(e => put('p-' + to, to, e));
  if (!(T.moves[move] && T.moves[move].dir === 'in')) put('p-' + to, to, FL.moveRecord(move, 'in', B, { id: from, name: pf.name }));
  // 3. The source lets it go, and keeps the record.
  FL.caveMoveClear(B, S).forEach(e => put('p-' + from, from, e));
  put('p-' + from, from, FL.moveRecord(move, 'out', B, { id: to, name: pt.name }));
  return { ok: true, already: false, cave: B.cave.name, counts: B.counts, renamed: rename, copiedFiles: copied };
}

// ── HTTP ─────────────────────────────────────────────────────────────────────
function body(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
const pidOf = q => (q && ID_RE.test(String(q.project || '')) ? String(q.project) : null);
/** What the page gets: id, name and where the folder is (for showing; no folder → still in the old library). */
const projectsOut = () => projects().filter(p => !p.private).map(p => {
  const dir = p.dir ? absDir(p.dir) : null, inFlex = !!dir && FILES.within(PROJECTS_DIR, dir);
  let folders = null; try { folders = JSON.parse(fs.readFileSync(path.join(dir, '.flex', 'project.json'), 'utf8')).folders || 'older'; } catch (_) {}
  // folders: 'none' (only in FLEX), 'shared' (the shared layout), 'older' (from before it), null (the folder can't be reached).
  // sources: the look-only folders this computer has.
  return { id: p.id, name: p.name, folder: dir, archived: !!p.archived, folders, inFlex, exportsIn: dir ? exportsIn(dir) : null, sources: (p.sources || []).map(s => ({ id: s.id, name: s.name, dir: s.dir, here: fs.existsSync(s.dir) })) };
});

// ── The project folder, read only (📄 Docs) ────────────────────────────────
const FILE_MIME = Object.assign({}, MIME, { jpeg: 'image/jpeg', tiff: 'image/tiff', gif: 'image/gif', txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8', dat: 'text/plain; charset=utf-8', svx: 'text/plain; charset=utf-8', geojson: 'application/json', gpx: 'application/gpx+xml', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' });
const TREE_MAX = 200000;                               // the same as project_files.js WALK_MAX
/** Every file under a project folder but .flex: [{ p: 'Caves/x.pdf', s: bytes, m: ms }]. */
function listTree(pd) {
  const out = [];
  const walk = rel => {
    if (out.length >= TREE_MAX) return;
    let ents;
    try { ents = fs.readdirSync(path.join(pd, rel), { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (!rel && e.name === '.flex') continue;
      if (e.name.startsWith('.') && e.name !== '.') continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) { try { const st = fs.statSync(path.join(pd, r)); out.push({ p: r, s: st.size, m: Math.round(st.mtimeMs) }); } catch (_) {} }
      if (out.length >= TREE_MAX) return;
    }
  };
  walk('');
  return out;
}
/** Every folder under a project folder but .flex (empty ones too): ['Sketches', 'Sketches/Pit', …]. */
function listDirs(pd) {
  const out = [];
  const walk = rel => {
    if (out.length >= TREE_MAX) return;
    let ents; try { ents = fs.readdirSync(path.join(pd, rel), { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.')) { const r = rel ? rel + '/' + e.name : e.name; out.push(r); walk(r); }
  };
  walk('');
  return out;
}
/** A file inside the project folder (never .flex, never outside it), or null. */
function projFile(pid, rel) {
  if (FILES.isRef(pid, rel)) return FILES.resolve(pid, rel);         // "@<id>/…": a file in a look-only folder, read only
  const pd = projDir(pid);
  if (!pd || !rel || rel.includes('\0')) return null;
  let f, base;
  try { base = fs.realpathSync(pd); f = fs.realpathSync(path.resolve(pd, rel)); } catch (_) { return null; }   // links followed, then checked
  const r = path.relative(base, f);
  if (!r || r.startsWith('..') || path.isAbsolute(r) || r.split(path.sep)[0] === '.flex') return null;
  try { return fs.statSync(f).isFile() ? f : null; } catch (_) { return null; }
}

// ── A cave's survey export (survey-export.js) ───────────────────────────────
// <project folder>/Survey Data/Survey exports/<cave>/<cave>.svx|.csv|.plt (exportsIn) — generated files,
// rewritten each time, never read back (doc 14). Names are single plain path
// parts (no / \ .. ), the folder must resolve inside the project, never .flex.
const EXPORT_EXT = new Set(['svx', 'csv', 'plt']);
const plainPart = s => typeof s === 'string' && !!s.trim() && s.length <= 200 && !/[/\\\0]/.test(s) && !s.includes('..');
function inside(base, f) { const r = path.relative(base, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r) && r.split(path.sep)[0] !== '.flex'; }
function surveyExport(pid, cave, files) {
  const pd = projDir(pid);
  if (!pd) throw new Error('this project has no folder');
  if (!plainPart(cave)) throw new Error('bad cave name');
  if (!Array.isArray(files) || !files.length || files.length > 6) throw new Error('no files');
  const rel = exportsIn(pd).split('/').concat(safeName(cave));
  const base = fs.realpathSync(pd);
  let have = pd, k = 0;                                // the deepest part that exists already must be inside
  for (let i = 1; i <= rel.length && fs.existsSync(path.join(pd, ...rel.slice(0, i))); i++) { have = path.join(pd, ...rel.slice(0, i)); k = i; }
  if (k && !inside(base, fs.realpathSync(have))) throw new Error('bad path');
  const dir = path.join(pd, ...rel);
  fs.mkdirSync(dir, { recursive: true });
  const real = fs.realpathSync(dir);
  if (!inside(base, real)) throw new Error('bad path');
  const out = [];
  for (const f of files) {
    const nm = f && f.name, ext = plainPart(nm) ? path.extname(nm).slice(1).toLowerCase() : '';
    if (!EXPORT_EXT.has(ext) || typeof f.text !== 'string') throw new Error('bad file');
    const n = safeName(nm), dest = path.join(real, n);
    if (fs.existsSync(dest) && (fs.lstatSync(dest).isSymbolicLink() || !fs.statSync(dest).isFile())) throw new Error('bad path');
    fs.writeFileSync(dest + '.part', f.text); fs.renameSync(dest + '.part', dest);
    out.push(n);
  }
  return { ok: true, folder: rel.join('/'), path: real, files: out };
}

// ── Move… (files and folders inside the project folder) ─────────────────────
// Anything that moves in a project folder goes through here, so nothing breaks: the file is renamed on disk,
// FLEX's fingerprint index (.flex/files.json) and the documents whose original it is (doc.file, a new entry by
// this PC; tags are on the document, so they stay) follow it, and every Compass project (.mak) in the folder
// that names a moved survey file (or that moved itself) gets its paths rewritten. Never over an existing file,
// never .flex, never outside the project.
const relClean = r => String(r || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.').join('/');
function safeRel(pd, rel, { dir = false } = {}) {
  const r = relClean(rel);
  if (r.split('/').some(x => x === '..') || (r && r.split('/')[0].toLowerCase() === '.flex')) throw new Error('bad path');
  if (!r && !dir) throw new Error('bad path');
  const f = path.join(pd, ...(r ? r.split('/') : []));
  // The deepest part that exists must resolve inside the project (no links out).
  let up = f; while (!fs.existsSync(up) && up !== pd) up = path.dirname(up);
  const rb = fs.realpathSync(pd), ru = fs.realpathSync(up), rr = path.relative(rb, ru);
  if (rr.startsWith('..') || path.isAbsolute(rr) || rr.split(path.sep)[0] === '.flex') throw new Error('bad path');
  return { r, f };
}
/** The file entries of a Compass project: [{ line, start, end, name }] (start/end: the name's place in the text). */
function makFiles(text) {
  const out = [];
  const re = /(^|;)\s*#([^,;\r\n]+)/g;
  let m;
  while ((m = re.exec(text))) { const name = m[2].trim(); const start = m.index + m[0].indexOf('#') + 1 + (m[2].length - m[2].trimStart().length); out.push({ name, start, end: start + name.length }); }
  return out;
}
/** Rewrite one Compass project's file names after a move. old2new: Map lower-case old rel → new rel. */
function fixMak(pd, makOld, makNew, old2new, keyOf) {
  const f = path.join(pd, ...makNew.split('/'));
  let text; try { text = fs.readFileSync(f, 'latin1'); } catch (_) { return 0; }   // Compass files are 8-bit text: kept byte for byte
  const oldDir = path.posix.dirname(makOld) === '.' ? '' : path.posix.dirname(makOld), newDir = path.posix.dirname(makNew) === '.' ? '' : path.posix.dirname(makNew);
  let n = 0, outText = '', at = 0;
  const ents = makFiles(text);
  // The file's own separator for every name written: back-slashes (Compass's own) unless the file only uses "/".
  const back = ents.some(e => e.name.includes('\\')) || !ents.some(e => e.name.includes('/'));
  for (const e of ents) {
    const target = path.posix.normalize(path.posix.join(oldDir, e.name.replace(/\\/g, '/')));
    if (target.startsWith('..')) continue;
    const moved = old2new.get(keyOf(target));
    const now = moved || target;
    let rel = path.posix.relative(newDir, now);
    if (!moved && oldDir === newDir) continue;
    if (back) rel = rel.replace(/\//g, '\\');
    if (rel === e.name) continue;
    outText += text.slice(at, e.start) + rel; at = e.end; n++;
  }
  if (!n) return 0;
  outText += text.slice(at);
  fs.writeFileSync(f + '.part', outText, 'latin1'); fs.renameSync(f + '.part', f);
  return n;
}
/**
 * Move a file or folder `from` into the folder `to` (both relative to the project folder; to='' is the top).
 * → { ok, path (new), moved: [[old, new]…], docs (doc.file entries written), compass: [{ file, names }] }.
 */
function moveInProject(pid, from, to, who) {
  const pd = projDir(pid);
  if (!pd) throw new Error('this project has no folder');
  if (isArchived(pid)) throw new Error('an archived project is read-only: unarchive it first');
  const src = safeRel(pd, from), dst = safeRel(pd, to, { dir: true });
  if (!fs.existsSync(src.f)) throw new Error('not found');
  const st = fs.lstatSync(src.f);
  if (st.isSymbolicLink()) throw new Error('a link is not moved');
  const isDir = st.isDirectory();
  if (isDir && (dst.r === src.r || dst.r.startsWith(src.r + '/'))) throw new Error('a folder cannot go inside itself');
  const name = path.basename(src.f), newRel = dst.r ? dst.r + '/' + name : name;
  if (newRel === src.r) return { ok: true, path: newRel, moved: [], docs: 0, compass: [], same: true };
  const dest = path.join(pd, ...newRel.split('/'));
  if (fs.existsSync(dest)) throw new Error(`“${newRel}” is there already: rename one of them first`);
  if (dst.r && fs.existsSync(dst.f) && !fs.statSync(dst.f).isDirectory()) throw new Error('the destination is a file');
  // What moves: every file under it, old → new.
  const pairs = [];
  if (isDir) { const walk = (a, b) => { for (const e of fs.readdirSync(path.join(pd, ...a.split('/')), { withFileTypes: true })) { const x = a + '/' + e.name, y = b + '/' + e.name; if (e.isDirectory()) walk(x, y); else if (e.isFile()) pairs.push([x, y]); } }; walk(src.r, newRel); }
  else pairs.push([src.r, newRel]);
  // Compass projects anywhere in the folder, before the move (old places).
  const caseless = process.platform === 'win32' || process.platform === 'darwin';
  const keyOf = r => (caseless ? r.toLowerCase() : r);
  const makOld = listTree(pd).map(x => x.p).filter(p => /\.mak$/i.test(p));
  // 1. The move itself.
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(src.f, dest);
  const old2new = new Map(pairs.map(([a, b]) => [keyOf(a), b]));
  // 2. Compass projects: names of moved survey files; a moved .mak's own names.
  const compass = [];
  for (const m of makOld) {
    const now = old2new.get(keyOf(m)) || m;
    try { const n = fixMak(pd, m, now, old2new, keyOf); if (n) compass.push({ file: now, names: n }); } catch (e) { compass.push({ file: now, error: e.message }); }
  }
  // 3. FLEX's fingerprint index.
  const fi = path.join(pd, '.flex', 'files.json');
  let idx = {}; try { idx = JSON.parse(fs.readFileSync(fi, 'utf8')) || {}; } catch (_) {}
  let ch = false;
  for (const [k, v] of Object.entries(idx)) { const nv = old2new.get(keyOf(relClean(v))); if (nv) { idx[k] = nv; ch = true; } }
  if (ch) { fs.writeFileSync(fi + '.part', JSON.stringify(idx, null, 1)); fs.renameSync(fi + '.part', fi); }
  _blobIndex = null;
  // 4. Documents whose original moved (their tags are on the document: unchanged).
  let docs = 0;
  const P = FL.replayProject(entriesOf('p-' + pid), pid), D = FL.replayDocs(entriesOf('docs'));
  const by = String(who || '').slice(0, 40) || 'FLEX';
  FL.docsOf(D, P).concat(FL.docsOf(D, P, { deleted: true })).forEach(d => {
    const nv = d.file && d.file.path ? old2new.get(keyOf(relClean(d.file.path))) : null;
    if (!nv) return;
    append('docs', { op: 'doc.file', doc: d.id, who: by, file: Object.assign({}, d.file, { path: nv }) }, pid);
    docs++;
  });
  return { ok: true, path: newRel, moved: pairs, docs, compass };
}
/** A file's sha256, read a piece at a time (a video can be gigabytes). */
const hashFile = f => new Promise((resolve, reject) => { const h = crypto.createHash('sha256'), r = fs.createReadStream(f); r.on('error', reject); r.on('data', c => h.update(c)); r.on('end', () => resolve(h.digest('hex'))); });
/**
 * File something from the Inbox, once a person has agreed: moved to its folder, and a document of the project from then on, with
 * what it is and what it is about (doc: { title, kind, date, tags, pages }). A folder (an album, a survey's raw files) is one
 * document: its original is the first file in it. Nothing is written unless the move worked.
 */
async function fileIn(pid, { path: from, to, who, doc = {} }) {
  const pd = projDir(pid);
  if (!pd) throw new Error('this project has no folder');
  const src = safeRel(pd, from), txt = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  if (!/^(Inbox|To sort)\/./.test(src.r)) throw new Error('only from the Inbox');
  if (!relClean(to)) throw new Error('choose a folder');
  if (/^(Inbox|To sort)(\/|$)/i.test(relClean(to))) throw new Error('that is the Inbox itself');
  if (!fs.existsSync(src.f)) throw new Error('not found');
  const dir = fs.statSync(src.f).isDirectory(), inside = dir ? listTree(pd).map(x => x.p).filter(p => p.startsWith(src.r + '/')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [src.r];
  if (!inside.length) throw new Error('that folder is empty');
  // A folder's pages were made from its pictures: the first of those stands for it.
  const first = (dir && inside.find(p => /\.(jpe?g|png|webp|heic|tiff?|pdf)$/i.test(p))) || inside[0], f0 = safeRel(pd, first), size = fs.statSync(f0.f).size, h = await hashFile(f0.f);
  const by = txt(who, 40) || 'FLEX', moved = moveInProject(pid, src.r, to, by), now = (moved.moved.find(([a]) => a === first) || [0, moved.path])[1];
  const name = path.basename(first), id = crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x'), ext = (path.extname(name).slice(1).toLowerCase() || 'bin').replace('jpeg', 'jpg').replace('tiff', 'tif');
  // The same file known to FLEX already (a document made before it was filed): that one, not a second.
  const D = FL.replayDocs(entriesOf('docs')), P = FL.replayProject(entriesOf('p-' + pid), pid), had = FL.docsOf(D, P).find(d => d.file && relClean(d.file.path) === now);
  const tags = [...new Set((Array.isArray(doc.tags) ? doc.tags : []).map(t => txt(t, 300)).filter(t => FL.parseTarget(t).kind))];
  if (had) { tags.filter(t => !had.tags[t]).forEach(t => append('docs', { op: 'doc.tag', doc: had.id, target: t, who: by }, pid)); return { ok: true, path: moved.path, doc: had.id, compass: moved.compass }; }
  const pages = (Array.isArray(doc.pages) ? doc.pages : []).filter(p => p && HASH_RE.test(p.h || '')).slice(0, 500);
  append('docs', Object.assign({ op: 'doc.add', doc: id, who: by, title: txt(doc.title, 80) || path.basename(src.r), kind: txt(doc.kind, 40), date: txt(doc.date, 40), pages, tags: tags.length ? tags : [FL.T.project(pid)] }, dir ? { folder: true } : {}), pid);
  append('docs', { op: 'doc.file', doc: id, who: by, file: { h, ext, name, path: now, size } }, pid);
  indexFile(pid, h + '.' + ext, now);
  return { ok: true, path: moved.path, doc: id, compass: moved.compass };
}
/** Make a folder (for Move… "New folder"). */
function makeDir(pid, rel) {
  const pd = projDir(pid);
  if (!pd) throw new Error('this project has no folder');
  const raw = relClean(rel).split('/').filter(Boolean);
  if (!raw.length || raw.some(x => x === '..' || x.startsWith('.'))) throw new Error('bad path');
  const parts = raw.map(safeName);
  const r = safeRel(pd, parts.join('/'));
  fs.mkdirSync(r.f, { recursive: true });
  return { ok: true, path: r.r };
}

// ── Project index.html and Inventory/*.csv (project_index.js) ───────────────
// For a project in FLEX's own folder on this computer; a shared folder gets neither (it has the spreadsheet), and those
// FLEX put there before 2026-12-28 are put away. Rewritten a moment after any change to the project's records (or to documents), only when its content
// changed. Not for My data. FLEX_PROJECT_INDEX=0 turns it off (tests that count files).
const PIX = require('./project_index');
const _ixTimers = new Map();
function writeIndex(pid) {
  const p = projects().find(x => x.id === pid);
  if (!p || !p.dir || p.private) return null;
  const pd = absDir(p.dir);
  if (!fs.existsSync(path.join(pd, '.flex', 'project.json'))) return null;
  if (!ownPlace(pd)) return { shared: true, putAway: putAwayOld(pd) };
  const es = entriesOf('p-' + pid), P = FL.replayProject(es, pid), D = FL.replayDocs(entriesOf('docs'));
  if (!P.name) P.name = p.name || '';
  const last = es.concat(entriesOf('docs')).reduce((m, e) => (e.t && e.t > m ? e.t : m), '');
  const inv = writeInventoryFiles(pd, P);
  const M = PIX.model(FL, P, D), f = path.join(pd, PIX.NAME);
  // Rewritten only when what it shows changed (not for the "last updated" line alone): a fingerprint of the page
  // without that line rides in the page.
  const key = sha256(Buffer.from(PIX.html(M, last, null))).slice(0, 16);
  try { if (fs.readFileSync(f, 'utf8').includes(`<meta name="flex-index" content="${key}">`)) return { path: f, same: true, inventory: inv }; } catch (_) {}
  // "by": the FLEX name of whoever last made a change on this computer (as in the "added 1 change" note), never the
  // computer's own name: hostnames often hold a person's name, and this page sits in the shared folder.
  const me = device(), mine = es.concat(entriesOf('docs')).filter(e => e.dev === me && e.who).sort((a, b) => String(a.t || '').localeCompare(String(b.t || '')));
  const text = PIX.html(M, last, { at: new Date().toISOString(), by: mine.length ? String(mine[mine.length - 1].who).slice(0, 40) : '' }).replace('<meta name="generator" content="FLEX">', `<meta name="generator" content="FLEX">\n<meta name="flex-index" content="${key}">`);
  fs.writeFileSync(f + '.part', text); fs.renameSync(f + '.part', f);
  return { path: f, same: false, inventory: inv };
}
/** What FLEX wrote at the top of a shared folder before 2026-12-28 goes to .flex/attic: Read me.txt as FLEX wrote it, its page,
 *  its inventory lists and their photo copies. Known by FLEX's own marks; any other file, or one somebody changed the marks of, stays. */
function putAwayOld(pd) {
  const out = [], text = f => { try { return fs.lstatSync(f).isFile() ? fs.readFileSync(f, 'utf8') : ''; } catch (_) { return ''; } };
  const away = rel => {
    const to = path.join(pd, '.flex', 'attic', ...rel.split('/'));
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(FILES.guardWrite(path.join(pd, ...rel.split('/'))), to); out.push(rel); } catch (e) { console.warn('[shared folder]', rel, e.message); }   // (open somewhere: next time)
  };
  if (text(path.join(pd, 'Read me.txt')) === README) away('Read me.txt');
  if (/<meta name="generator" content="FLEX">\n<meta name="flex-index" content="[0-9a-f]{16}">/.test(text(path.join(pd, PIX.NAME)))) away(PIX.NAME);
  const list = d => { try { return fs.readdirSync(path.join(pd, ...d.split('/')), { withFileTypes: true }); } catch (_) { return []; } }, gone = d => { try { fs.rmdirSync(path.join(pd, ...d.split('/'))); } catch (_) {} };   // (only an empty one)
  for (const e of list('Inventory')) {
    if (e.isFile() && /\.csv$/i.test(e.name) && PIX.invMarkOf(text(path.join(pd, 'Inventory', e.name)).slice(0, 200))) away('Inventory/' + e.name);
    if (!e.isDirectory() || !/ photos$/.test(e.name)) continue;
    for (const x of list('Inventory/' + e.name)) { const m = x.isFile() && PIX.PHOTO_RE.exec(x.name); if (m && sha256(fs.readFileSync(path.join(pd, 'Inventory', e.name, x.name))).startsWith(m[2])) away(`Inventory/${e.name}/${x.name}`); }
    if (out.some(r => r.startsWith(`Inventory/${e.name}/`))) gone('Inventory/' + e.name);
  }
  if (out.some(r => r.startsWith('Inventory/'))) gone('Inventory');
  gone('FLEX');
  return out;
}
/** The worker's regular task (server.js periodic 'project-index'): the page and the inventory lists brought up to date
 *  from the records as the shared folder has them now, so changes that only synced in (a friend's FLEX, a phone) reach
 *  the page with no FLEX open on the project. Reads the logs afresh; writes only what changed. → { ok, note } */
function indexTask(pid) {
  const r = writeIndex(pid);
  if (!r) return { ok: true, note: 'No project folder here for this project.' };
  if (r.shared) return { ok: true, note: 'Nothing to write: a shared folder has the project’s spreadsheet.' };
  const inv = r.inventory || {}, n = (inv.written || []).length, ph = ((inv.photos || {}).copied || []).length;
  const parts = [r.same ? 'page unchanged' : 'page rewritten'];
  if (n) parts.push(`${n} inventory list${n === 1 ? '' : 's'} rewritten`);
  if (ph) parts.push(`${ph} photo${ph === 1 ? '' : 's'} copied`);
  return { ok: true, note: parts.join(', ') };
}
/**
 * Inventory/<name>.csv for each of the project's inventories (project_index.js). Only FLEX's own files (marked on their
 * first line) are rewritten or taken away; a file of someone else's with the same name is left, and the CSV gets "(FLEX)".
 */
function writeInventoryFiles(pd, P) {
  const want = PIX.inventoryFiles(FL, P, safeName), dir = FILES.guardWrite(path.join(pd, 'Inventory'));
  const res = { written: [], removed: [] };
  let have = [];
  try { have = fs.readdirSync(dir).filter(n => /\.csv$/i.test(n)); } catch (_) {}
  if (!want.length && !have.length && !fs.existsSync(dir)) return res;
  const mine = new Map();                                 // file name → inventory id, for FLEX's own files
  have.forEach(n => { try { const fd = fs.openSync(path.join(dir, n), 'r'), b = Buffer.alloc(200); const k = fs.readSync(fd, b, 0, 200, 0); fs.closeSync(fd); const id = PIX.invMarkOf(b.slice(0, k).toString('utf8')); if (id) mine.set(n, id); } catch (_) {} });
  const keep = new Set();
  for (const w of want) {
    let n = w.name;
    if (have.includes(n) && !mine.has(n)) n = n.replace(/\.csv$/, ' (FLEX).csv');           // someone's own list by that name
    keep.add(n);
    const f = path.join(dir, n);
    let cur = null; try { cur = fs.readFileSync(f, 'utf8'); } catch (_) {}
    if (cur === w.text) continue;
    if (cur != null && PIX.invMarkOf(cur) == null) continue;                                // never over a file that isn't FLEX's
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(f + '.part', w.text); fs.renameSync(f + '.part', f);
    res.written.push('Inventory/' + n);
  }
  mine.forEach((id, n) => { if (!keep.has(n)) { try { fs.unlinkSync(path.join(dir, n)); res.removed.push('Inventory/' + n); } catch (_) {} } });
  writeInventoryPhotos(dir, want, res);
  return res;
}
/**
 * The dated logs' photos as plain files beside the lists: Inventory/<list> photos/<date> <fingerprint start>.<ext>, copied
 * from the project's pictures (.flex/renders). A photo already there is not copied again. FLEX takes away only its own
 * copies that no list names any more (a photo taken out of an entry, an inventory renamed or removed): a file with its
 * name pattern whose content still has that fingerprint. A folder left empty by that goes too; anything else is never touched.
 */
function writeInventoryPhotos(dir, want, res) {
  res.photos = { copied: [], removed: [], missing: 0 };
  const wanted = new Map();                                     // folder → Set of file names
  for (const w of want) {
    if (!w.photoDir || !w.photos || !w.photos.length) continue;
    const pdir = path.join(dir, w.photoDir), names = wanted.get(w.photoDir) || new Set();
    wanted.set(w.photoDir, names);
    for (const p of w.photos) {
      names.add(p.file);
      const f = path.join(pdir, p.file);
      if (fs.existsSync(f)) continue;
      const src = blobPath(p.h + '.' + p.ext);
      if (!src) { res.photos.missing++; continue; }
      try { fs.mkdirSync(pdir, { recursive: true }); fs.copyFileSync(src, f + '.part'); fs.renameSync(f + '.part', f); res.photos.copied.push('Inventory/' + w.photoDir + '/' + p.file); }
      catch (e) { try { fs.unlinkSync(f + '.part'); } catch (_) {} console.warn('[inventory photos]', e.message); }
    }
  }
  let dirs = [];
  try { dirs = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && / photos$/.test(d.name)).map(d => d.name); } catch (_) {}
  for (const d of dirs) {
    const keep = wanted.get(d) || new Set(), pdir = path.join(dir, d);
    let files = [], took = 0;
    try { files = fs.readdirSync(pdir); } catch (_) { continue; }
    for (const n of files) {
      const m = PIX.PHOTO_RE.exec(n);
      if (!m || keep.has(n)) continue;
      try { if (!sha256(fs.readFileSync(path.join(pdir, n))).startsWith(m[2])) continue; fs.unlinkSync(path.join(pdir, n)); took++; res.photos.removed.push('Inventory/' + d + '/' + n); } catch (_) {}
    }
    if (took) { try { if (!fs.readdirSync(pdir).length) fs.rmdirSync(pdir); } catch (_) {} }
  }
}
function scheduleIndex(pid) {
  if (process.env.FLEX_PROJECT_INDEX === '0') return;
  const ids = pid ? [pid] : folderProjects().filter(x => !(projects().find(p => p.id === x.id) || {}).private).map(x => x.id);
  for (const id of ids) {
    clearTimeout(_ixTimers.get(id));
    const t = setTimeout(() => { _ixTimers.delete(id); try { writeIndex(id); } catch (e) { console.warn('[project index]', id, e.message); } }, 1500);
    if (t.unref) t.unref();
    _ixTimers.set(id, t);
  }
}

// Shared folder, look-only folders, files moved outside FLEX (project_files.js).
// ── Phone files in the project's Inbox ───────────────────────────────────────
// A phone's sync file shared to the project's Inbox (Google Drive…) is brought in by the page (project-inbox.js) and then
// put away (madeDir 'Phone files'): nothing is deleted, and nobody has to file it.
const PHONE_RE = /^FLEX-sync-.*\.zip$/i;
function phoneFiles(pid) {
  const pd = projDir(pid), out = [];
  if (!pd) return out;
  for (const d of ['Inbox', 'To sort']) {
    let ents = []; try { ents = fs.readdirSync(path.join(pd, d), { withFileTypes: true }); } catch (_) { continue; }
    ents.forEach(e => { if (e.isFile() && PHONE_RE.test(e.name)) try { const st = fs.statSync(path.join(pd, d, e.name)); out.push({ p: d + '/' + e.name, s: st.size, m: Math.round(st.mtimeMs) }); } catch (_) {} });
  }
  return out.sort((a, b) => a.m - b.m);
}
function phoneFileDone(pid, rel) {
  const pd = projDir(pid);
  if (!pd || isArchived(pid)) throw new Error('this project can’t be changed now');
  if (!/^(Inbox|To sort)\/[^/\\]+$/.test(rel) || !PHONE_RE.test(path.basename(rel))) throw new Error('bad path');
  const from = FILES.guardWrite(safeRel(pd, rel).f), dir = FILES.guardWrite(madeDir(pd, 'Phone files'));
  if (!fs.existsSync(from)) return { ok: true, gone: true };                                       // a friend's FLEX was first
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(rel).replace(/\.zip$/i, '');
  let to = path.join(dir, base + '.zip');
  for (let n = 2; fs.existsSync(to); n++) to = path.join(dir, `${base} (${n}).zip`);
  try { fs.renameSync(from, to); } catch (e) { if (e.code !== 'ENOENT') throw e; return { ok: true, gone: true }; }
  return { ok: true, path: path.relative(pd, to).split(path.sep).join('/') };
}

const FILES = require('./project_files')({ FL, ID_RE, nameRe, root, projects, saveProjects, absDir, projDir, folderProject, isArchived, entriesOf, appendMany, adoptFolder, makeShared, makFiles, sharedPlace, isEmptyFolder, ownPlace,
  ownFolders: () => [USER_FILES, ROOT, PROJECTS_DIR], forget: () => { _blobIndex = null; } });

/** /api/lib/<rest> */
async function handle(req, res, rest, query) {
  try {
    const q = query || {};
    if (req.method === 'GET' && rest === 'device') return json(res, { id: device() });
    if (req.method === 'GET' && rest === 'read') {
      if (!SCOPE_RE.test(q.scope || '')) return json(res, { error: 'bad scope' }, 400);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(read(q.scope, q.at ? String(q.at) : null));            // at=<time or day>: a snapshot, the entries up to then
    }
    if (req.method === 'POST' && rest === 'append') {
      // An archived project is read-only: nothing is added to it from the page (only un-archiving).
      const sp = scopeProject(q.scope), o = JSON.parse((await body(req, 1 << 20)).toString('utf8'));
      if (((sp && isArchived(sp)) || (q.scope === 'docs' && pidOf(q) && isArchived(pidOf(q)))) && o.op !== 'project.archive') return json(res, { error: 'this project is archived (read-only)' }, 403);
      return json(res, append(q.scope, o, pidOf(q)));
    }
    if (req.method === 'POST' && rest === 'append-many') {         // an import: many entries, one write
      const sp = scopeProject(q.scope), list = JSON.parse((await body(req)).toString('utf8'));
      if ((sp && isArchived(sp)) || (q.scope === 'docs' && pidOf(q) && isArchived(pidOf(q)))) return json(res, { error: 'this project is archived (read-only)' }, 403);
      return json(res, appendMany(q.scope, list, pidOf(q)));
    }
    if (req.method === 'POST' && rest === 'archive' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); return json(res, setArchived(pidOf(q), o.archived !== false, o.who, o.note)); }
    if (req.method === 'POST' && rest === 'move-cave') {
      const o = JSON.parse((await body(req, 1 << 14)).toString('utf8'));
      return json(res, moveCave(String(q.from || ''), String(q.to || ''), String(o.cave || ''), String(o.move || ''), o.who));
    }
    if (req.method === 'GET' && rest === 'move-preview') {          // what would move (counts), for the question before it
      const f = String(q.from || ''), cid = String(q.cave || '');
      if (!ID_RE.test(f)) return json(res, { error: 'bad project' }, 400);
      const B = FL.caveBundle(FL.replayProject(entriesOf('p-' + f), f), FL.replayDocs(entriesOf('docs')), cid);
      return json(res, B ? { name: B.cave.name, counts: B.counts, shared: B.shared } : null);
    }
    if (req.method === 'POST' && rest === 'merge') return json(res, { added: merge(q.scope, JSON.parse((await body(req)).toString('utf8')), pidOf(q)) });
    if (req.method === 'GET' && rest === 'projects') return json(res, projectsOut());
    // Open a project folder…: browse folders on this computer, open (or make) a project in one.
    if (['browse', 'open-folder', 'new-folder', 'add-shared-folder', 'add-source', 'remove-source'].includes(rest) && !loopback(req)) return json(res, { error: 'only on the computer FLEX runs on' }, 403);
    if (req.method === 'GET' && rest === 'browse') return json(res, browse(q.path ? String(q.path) : ''));
    if (req.method === 'POST' && rest === 'open-folder') { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); const r = openFolder(o.path, { create: !!o.create, name: o.name }); if (r.created) scheduleIndex(r.id); return json(res, Object.assign(r, { projects: projectsOut() })); }
    if (req.method === 'POST' && rest === 'new-folder') { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); return json(res, newFolder(o.path, o.name)); }
    // Add shared folder, look-only folders, files moved outside FLEX (project_files.js).
    if (req.method === 'POST' && rest === 'add-shared-folder' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); const r = await FILES.addSharedFolder(pidOf(q), { path: o.path }); scheduleIndex(pidOf(q)); return json(res, Object.assign(r, { projects: projectsOut() })); }
    if (req.method === 'POST' && rest === 'add-source' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); const s = FILES.addSource(pidOf(q), o); _blobIndex = null; return json(res, { source: s, projects: projectsOut() }); }
    if (req.method === 'POST' && rest === 'remove-source' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); FILES.removeSource(pidOf(q), o.id); _blobIndex = null; return json(res, { ok: true, projects: projectsOut() }); }
    if (req.method === 'GET' && rest === 'source-tree' && pidOf(q)) return json(res, await FILES.sourceTree(pidOf(q), String(q.source || '')));
    if (req.method === 'POST' && rest === 'check-files' && pidOf(q)) { await body(req, 1 << 14); return json(res, await FILES.checkFiles(pidOf(q))); }
    if (req.method === 'POST' && rest === 'file-is-at' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); return json(res, await FILES.fileIsAt(pidOf(q), o)); }
    if (req.method === 'GET' && rest === 'stamp') {             // another computer wrote (a shared folder)? (the page checks; that computer writes the index)
      return json(res, { stamp: stamp(pidOf(q)) });
    }
    if (req.method === 'POST' && rest === 'projects') { const o = JSON.parse((await body(req, 1 << 16)).toString('utf8')); setProject(o.id, o.name); return json(res, projectsOut()); }
    // A project's card numbers and footprint (computed by the page from its
    // survey files, kept so the Projects list needn't read them every time).
    // Worked out from the survey files on each computer, so kept on this computer (user_files/library/stats/<id>.json),
    // never in the shared folder. An older .flex/stats.json (or the settings) is still read until this computer has its own.
    if (rest === 'stats' && pidOf(q)) {
      const pd = projDir(pidOf(q)), mine = path.join(root(), 'stats', pidOf(q) + '.json'), old = pd ? path.join(pd, '.flex', 'stats.json') : null;
      if (req.method === 'GET') {
        for (const f of [mine, old]) { if (!f) continue; try { return json(res, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (_) {} }
        try { return json(res, JSON.parse(kv()['stats:' + pidOf(q)] || 'null')); } catch (_) { return json(res, null); }
      }
      if (req.method === 'POST') {
        const o = JSON.parse((await body(req, 4 << 20)).toString('utf8'));
        fs.mkdirSync(path.dirname(mine), { recursive: true }); fs.writeFileSync(mine + '.tmp', JSON.stringify(o)); fs.renameSync(mine + '.tmp', mine);
        return json(res, { ok: true });
      }
    }
    // 📄 Docs: the project folder as it is on disk (not .flex), and a file from it.
    if (req.method === 'GET' && rest === 'tree' && pidOf(q)) {
      const pd = projDir(pidOf(q));
      if (!pd) return json(res, { folder: null, files: [] });
      const w = await FILES.walk(pd);                       // without holding up the server: it can be a large folder
      return json(res, { folder: pd, files: w.files, dirs: w.dirs, more: w.more, layout: layoutOf(pd) });
    }
    if (req.method === 'GET' && rest === 'file' && pidOf(q)) {
      const f = projFile(pidOf(q), String(q.path || ''));
      if (!f) return json(res, { error: 'not found' }, 404);
      const ext = path.extname(f).slice(1).toLowerCase();
      const type = FILE_MIME[ext] || 'application/octet-stream';
      const size = fs.statSync(f).size, head = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes', 'Content-Disposition': (FILE_MIME[ext] ? 'inline' : 'attachment') + '; filename*=UTF-8\'\'' + encodeURIComponent(path.basename(f)) };
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));        // video and audio seek by ranges
      if (m && (m[1] || m[2])) {
        let a = m[1] ? +m[1] : Math.max(0, size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
        if (a > b || a >= size) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
        res.writeHead(206, Object.assign(head, { 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 }));
        return fs.createReadStream(f, { start: a, end: b }).pipe(res);
      }
      res.writeHead(200, Object.assign(head, { 'Content-Length': size }));
      return fs.createReadStream(f).pipe(res);
    }
    // A file written into the project folder (e.g. FLEX maps/…): never .flex, never outside, never over a different file unless overwrite=1.
    if (req.method === 'POST' && rest === 'putfile' && pidOf(q)) {
      const pd = projDir(pidOf(q)); if (!pd) return json(res, { error: 'no folder' }, 404);
      const rel = String(q.path || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.' && x !== '..').map(safeName).join('/');
      if (!rel || rel.split('/')[0].toLowerCase() === '.flex') return json(res, { error: 'bad path' }, 400);
      let dest = FILES.guardWrite(path.join(pd, rel));
      // A scan filed for a document (sketches.js): h=<sha256>&ext=<ext>. The bytes are checked, a different file is never
      // replaced (a free "name (2).ext" is used), and the file is reachable as /api/lib/blob/<h>.<ext> (files.json), one copy.
      if (q.h) {
        const h = String(q.h), x = String(q.ext || '');
        if (!HASH_RE.test(h) || !EXTS.has(x)) return json(res, { error: 'bad file' }, 400);
        const buf = await body(req, MAX_BLOB + 1);
        if (sha256(buf) !== h) return json(res, { error: 'hash mismatch' }, 400);
        let up = path.dirname(dest);                         // the deepest folder that exists must resolve inside the project
        while (!fs.existsSync(up) && up !== pd) up = path.dirname(up);
        const rb = fs.realpathSync(pd), ru = fs.realpathSync(up), rr = path.relative(rb, ru);
        if (rr.startsWith('..') || path.isAbsolute(rr) || rr.split(path.sep)[0] === '.flex') return json(res, { error: 'bad path' }, 400);
        const ex = path.extname(rel), stem = rel.slice(0, rel.length - ex.length);
        let out = rel;
        for (let k = 2; fs.existsSync(dest) && (fs.lstatSync(dest).isSymbolicLink() || sha256(fs.readFileSync(dest)) !== h) && k < 200; k++) { out = `${stem} (${k})${ex}`; dest = path.join(pd, out); }
        if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) return json(res, { error: 'bad path' }, 400);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (!fs.existsSync(dest)) { fs.writeFileSync(dest + '.part', buf); fs.renameSync(dest + '.part', dest); }
        indexFile(pidOf(q), h + '.' + x, out);
        return json(res, { ok: true, path: out });
      }
      if (fs.existsSync(dest) && String(q.overwrite || '') !== '1') return json(res, { ok: true, path: rel, existed: true });
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await body(req, 256 << 20));
      return json(res, { ok: true, path: rel });
    }
    if (req.method === 'POST' && rest === 'move' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 16)).toString('utf8')); return json(res, moveInProject(pidOf(q), o.from, o.to, o.who)); }
    if (req.method === 'POST' && rest === 'file-in' && pidOf(q)) return json(res, await fileIn(pidOf(q), JSON.parse((await body(req, 4 << 20)).toString('utf8'))));
    if (req.method === 'GET' && rest === 'phone-files' && pidOf(q)) return json(res, { files: phoneFiles(pidOf(q)) });
    if (req.method === 'POST' && rest === 'phone-file-done' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); return json(res, phoneFileDone(pidOf(q), String(o.path || ''))); }
    if (req.method === 'POST' && rest === 'mkdir' && pidOf(q)) { const o = JSON.parse((await body(req, 1 << 14)).toString('utf8')); return json(res, makeDir(pidOf(q), o.path)); }
    if (req.method === 'GET' && rest === 'layout') return json(res, { layout: LAYOUT });
    if (req.method === 'POST' && rest === 'index' && pidOf(q)) return json(res, Object.assign({ ok: true }, writeIndex(pidOf(q)) || { none: true }));
    if (req.method === 'POST' && rest === 'survey-export' && pidOf(q)) { const o = JSON.parse((await body(req, 32 << 20)).toString('utf8')); return json(res, surveyExport(pidOf(q), o.cave, o.files)); }
    if (req.method === 'GET' && rest === 'kv') return json(res, { v: kv()[q.k] ?? null });
    if (req.method === 'POST' && rest === 'kv') { const o = JSON.parse((await body(req, 1 << 20)).toString('utf8')); kvSet(o.k, o.v); return json(res, { ok: true }); }
    if (req.method === 'POST' && rest === 'blob') return json(res, putBlob(await body(req, MAX_BLOB + 1), String(q.ext || ''), q.h ? String(q.h) : null, pidOf(q)));
    if (req.method === 'POST' && rest === 'blobs-missing') {
      const o = JSON.parse((await body(req, 4 << 20)).toString('utf8'));
      const pd = pidOf(q) ? projDir(pidOf(q)) : null;
      // For a project with a folder, "missing" means not in that folder yet (pages travel with their project).
      return json(res, { missing: (o.names || []).filter(n => { const m = nameRe.exec(n || ''); if (!m || !EXTS.has(m[2])) return false; const f = blobPath(n); return !f || (pd && !isIn(pd, f)); }) });
    }
    if (req.method === 'GET' && rest.startsWith('blob/')) {
      const f = blobPath(rest.slice(5));
      if (!f) return json(res, { error: 'not found' }, 404);
      res.writeHead(200, { 'Content-Type': MIME[nameRe.exec(rest.slice(5))[2]] || 'application/octet-stream', 'Cache-Control': 'max-age=31536000, immutable' });
      return fs.createReadStream(f).pipe(res);
    }
    return json(res, { error: 'not found' }, 404);
  } catch (e) {
    return json(res, { error: e.message || String(e) }, 400);
  }
}

/** The CalTopo maps a project links (its CalTopo layers) → [{ id, url, name }] (the worker's CalTopo backup). */
function caltopoMaps(pid) {
  if (!ID_RE.test(pid || '')) return [];
  const P = FL.replayProject(entriesOf('p-' + pid), pid), seen = new Set();
  return FL.liveLayers(P).filter(l => l.kind === 'caltopo').map(l => ({ id: (String(l.url || '').match(/\/m\/([A-Za-z0-9]{1,40})/) || [])[1], url: l.url, name: l.name || '' }))
    .filter(m => m.id && !seen.has(m.id) && seen.add(m.id));
}
module.exports = { files: FILES, madeDir, findMade, guardWrite: FILES.guardWrite, newFolder, layoutOf, projectsOut, caltopoMaps, writeIndex, indexTask, scheduleIndex, LAYOUT, moveInProject, makeDir, makFiles, browse, openFolder, stamp, folderProject, copyBlobTo, moveCave, setArchived, isArchived, mirrorArchived, copyTree, listTree, projFile, surveyExport, handle, device, read, append, appendMany, merge, putBlob, blobPath, projects, setProject, adoptFolder, registerPrivate, indexFile, makeFolder, safeName, projDir, kv, kvSet, ROOT, PROJECTS_DIR };
