// A project's folders beyond the plain one, and files that moved outside FLEX (library.js uses this):
//
//   - Add shared folder: a project that lived only in FLEX gets the shared layout, in the folder it has or copied to
//     one you choose. The copy is complete before FLEX switches to it; the old folder stays as it was.
//   - Look-only folders: folders a project points to but FLEX never writes in (a Drive that belongs to someone else).
//     The project knows each by an id and a name (source.set in its log); where the copy is on this computer is kept
//     on this computer only (projects.json: sources [{ id, name, dir }]). A file in one is written "@<id>/<path>".
//   - Files moved or renamed outside FLEX: looked for by size and name first, and only the likely ones are read and
//     compared by fingerprint, so a synced folder is not downloaded. Only FLEX's own records are corrected
//     (.flex/files.json and the documents' originals); no file is moved, changed or deleted.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WALK_MAX = 200000;                               // files looked through in one folder
const READ_MAX = 300 << 20;                            // a bigger file is not read to compare it: you are asked instead

const real = p => { try { return fs.realpathSync.native(p); } catch (_) { return path.resolve(p); } };
const fold = p => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
/** Is b the folder a, or inside it (links followed)? */
function within(a, b) {
  const r = path.relative(fold(real(a)), fold(real(b)));
  return !r || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
}
const slash = r => String(r || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.').join('/');
const extOf = p => path.posix.extname(p).slice(1).toLowerCase();
const baseOf = p => path.posix.basename(p).toLowerCase();

/** Every file and folder under dir, without holding up the server: { files: [{ p, s, m }], dirs, more }. */
async function walk(dir, { max = WALK_MAX, hidden = false } = {}) {
  const files = [], dirs = [], todo = [''];
  while (todo.length && files.length < max) {
    const rel = todo.pop();
    let ents; try { ents = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true }); } catch (_) { continue; }
    const here = [];
    for (const e of ents) {
      if (!hidden && e.name.startsWith('.')) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { dirs.push(r); todo.push(r); } else if (e.isFile()) here.push(r);
    }
    for (let i = 0; i < here.length; i += 32) {
      await Promise.all(here.slice(i, i + 32).map(async r => { try { const st = await fs.promises.stat(path.join(dir, r)); files.push({ p: r, s: st.size, m: Math.round(st.mtimeMs) }); } catch (_) {} }));
    }
  }
  return { files: files.slice(0, max), dirs, more: todo.length > 0 || files.length > max };
}
function hashFile(f) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(f).on('data', d => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

module.exports = function (L) {
  const { FL, ID_RE, projects, saveProjects, absDir, projDir, folderProject, isArchived, entriesOf, appendMany, ownFolders } = L;

  // ── Look-only folders ──────────────────────────────────────────────────────
  const sourcesOf = pid => ((projects().find(p => p.id === pid) || {}).sources || []);
  const allSources = () => projects().flatMap(p => (p.sources || []).map(s => Object.assign({ pid: p.id, project: p.name }, s)));
  /** The look-only folder a path is in (links followed, the path itself need not exist yet), or null. */
  function lookOnlyAt(f) {
    const all = allSources(); if (!all.length) return null;
    let up = path.resolve(f); while (!fs.existsSync(up) && path.dirname(up) !== up) up = path.dirname(up);
    return all.find(s => within(s.dir, up)) || null;
  }
  /** Every write into a folder of someone's passes here: refused in a look-only folder. */
  function guardWrite(f) {
    const s = lookOnlyAt(f);
    if (s) throw new Error(`“${s.name}” is look only: FLEX saves, moves and makes nothing in it`);
    return f;
  }
  function addSource(pid, { id, name, path: p } = {}) {
    const list = projects(), pr = list.find(x => x.id === pid && !x.private);
    if (!pr) throw new Error('unknown project');
    if (!ID_RE.test(id || '')) throw new Error('bad folder id');
    const dir = p ? path.resolve(String(p)) : null;
    try { if (!dir || !fs.statSync(dir).isDirectory()) throw 0; } catch (_) { throw new Error('that folder does not exist'); }
    // It may not overlap a folder FLEX writes in: the promise that nothing is written there must hold.
    if (ownFolders().some(d => within(d, dir) || within(dir, d))) throw new Error('FLEX keeps its own files in or under that folder: choose another one');
    const hit = list.find(x => x.dir && (within(absDir(x.dir), dir) || within(dir, absDir(x.dir))));
    if (hit) throw new Error(`the project “${hit.name || hit.id}” is in or under that folder, and FLEX writes there: choose a folder without a project in it`);
    pr.sources = (pr.sources || []).filter(s => s.id !== id);
    if (pr.sources.some(s => fold(real(s.dir)) === fold(real(dir)))) throw new Error('that folder is on this project already');
    const s = { id, name: String(name || '').trim().slice(0, 80) || path.basename(dir) || dir, dir };
    pr.sources.push(s);
    saveProjects(list);
    return s;
  }
  function removeSource(pid, id) {
    const list = projects(), pr = list.find(x => x.id === pid);
    if (!pr) throw new Error('unknown project');
    pr.sources = (pr.sources || []).filter(s => s.id !== id);
    if (!pr.sources.length) delete pr.sources;
    saveProjects(list);
    return { ok: true };
  }
  /** "@<id>/<path>" → { source, rel }; null for a path in the project's own folder. */
  function sourceRef(pid, rel) {
    const m = /^@([A-Za-z0-9_-]{1,40})\/(.+)$/.exec(slash(rel));
    return m ? { id: m[1], source: sourcesOf(pid).find(s => s.id === m[1]) || null, rel: m[2] } : null;
  }
  const isRef = (pid, rel) => { const r = sourceRef(pid, rel); return !!(r && r.source); };
  /** A project path (its own folder, or "@<id>/…") on this disk, or null: never outside that folder, never .flex. */
  function resolve(pid, rel) {
    const ref = sourceRef(pid, rel);
    // A folder of the project's own that happens to start with "@" stays an ordinary folder.
    const pd = projDir(pid), base = ref && ref.source ? ref.source.dir : pd, r = ref && ref.source ? ref.rel : slash(rel);
    if (!base || !r || r.includes('\0')) return null;
    let f; try { f = fs.realpathSync(path.join(base, ...r.split('/'))); } catch (_) { return null; }
    const back = path.relative(fs.realpathSync(base), f);
    if (!back || back === '..' || back.startsWith('..' + path.sep) || path.isAbsolute(back) || back.split(path.sep)[0] === '.flex') return null;
    try { return fs.statSync(f).isFile() ? f : null; } catch (_) { return null; }
  }
  async function sourceTree(pid, id) {
    const s = sourcesOf(pid).find(x => x.id === id);
    if (!s) return { here: false, files: [], dirs: [] };
    if (!fs.existsSync(s.dir)) return { here: false, folder: s.dir, files: [], dirs: [] };
    const w = await walk(s.dir, { max: 20000 });
    return { here: true, folder: s.dir, files: w.files, dirs: w.dirs, more: w.more };
  }

  // ── Add shared folder ──────────────────────────────────────────────────────
  const REMADE = new Set(['Read me.txt', 'Project index.html']);      // FLEX's own, at the top of a project in its folder: a shared folder doesn't get them
  const busy = new Set();
  /** Give a project the shared layout: in its own folder (no path), or copied to `path`, which FLEX uses from then on. */
  async function addSharedFolder(pid, { path: p } = {}) {
    const pr = projects().find(x => x.id === pid && !x.private), from = projDir(pid);
    if (!pr) throw new Error('unknown project');
    if (!from) throw new Error('this project is in FLEX\'s old library on this computer: move it to a folder first (tools/migrate_to_project_folders.js)');
    if (!folderProject(from)) throw new Error('the project\'s folder can\'t be reached right now');
    if (isArchived(pid)) throw new Error('an archived project is read-only: unarchive it first');
    if (!p) { guardWrite(from); L.makeShared(from, pid, pr.name); return { ok: true, folder: from }; }
    const to = path.resolve(String(p));
    try { if (!fs.statSync(to).isDirectory()) throw 0; } catch (_) { throw new Error('that folder does not exist'); }
    if (to.split(path.sep).includes('.flex')) throw new Error('choose a folder outside .flex');
    guardWrite(to);
    const other = folderProject(to);
    if (other) throw new Error(`that folder is already the FLEX project “${other.name}”`);
    if (ownFolders().some(d => within(d, to) || within(to, d))) throw new Error('that is one of FLEX\'s own folders: choose one outside FLEX');
    const hit = projects().find(x => x.dir && (within(absDir(x.dir), to) || within(to, absDir(x.dir))));
    if (hit) throw new Error(`that folder is in or around the project “${hit.name || hit.id}”: choose another one`);
    if (busy.has(pid)) throw new Error('already copying this project');
    busy.add(pid);
    const made = [], madeDirs = [], done = new Map(), abs = (d, r) => path.join(d, ...r.split('/'));
    const mk = r => { const parts = r.split('/'); for (let i = 1; i <= parts.length; i++) { const d = abs(to, parts.slice(0, i).join('/')); if (!fs.existsSync(d)) { fs.mkdirSync(d); madeDirs.push(d); } } };
    const wanted = f => !/\.part$/.test(f.p) && f.p !== '.flex/project.json';
    try {
      const layout = L.isEmptyFolder(to), place = L.ownPlace(from) ? L.sharedPlace : r => r;       // (folders are only made in an empty one)
      const w = await walk(from, { max: Infinity, hidden: true });
      const files = w.files.filter(wanted), clash = [], skip = new Set();
      for (const f of files) {                         // a file that is there already: the same one is fine, another is not
        if (REMADE.has(f.p)) { skip.add(f.p); continue; }
        const t = abs(to, place(f.p)); if (!fs.existsSync(t)) continue;
        skip.add(f.p);
        const st = fs.statSync(t);
        if (!st.isFile() || st.size !== f.s || (await hashFile(t)) !== (await hashFile(abs(from, f.p)))) clash.push(f.p);
      }
      if (clash.length) throw new Error(`${clash.length} file${clash.length > 1 ? 's' : ''} of this project ${clash.length > 1 ? 'are' : 'is'} there already with other contents (${clash.slice(0, 3).join(', ')}${clash.length > 3 ? '…' : ''}). Choose an empty folder.`);
      w.dirs.map(place).filter(d => d !== 'FLEX').forEach(mk);
      const copy = async f => {
        const p = place(f.p), t = abs(to, p), i = p.lastIndexOf('/');
        if (i > 0) mk(p.slice(0, i));
        if (!done.has(f.p)) made.push(t);
        await fs.promises.copyFile(abs(from, f.p), t + '.part');
        await fs.promises.rename(t + '.part', t);
        done.set(f.p, f);
      };
      for (const f of files) if (!skip.has(f.p)) await copy(f);
      // What FLEX wrote meanwhile: again until nothing changed, then switch with nothing in between.
      for (let i = 0; ; i++) {
        const now = (await walk(from, { max: Infinity, hidden: true })).files.filter(wanted).filter(f => { const d = done.get(f.p); return !skip.has(f.p) && (!d || d.s !== f.s || d.m !== f.m); });
        if (!now.length) break;
        if (i > 20) throw new Error('the project keeps changing: try again when nothing is running');
        for (const f of now) await copy(f);
      }
      for (const [r, d] of done) if (r.startsWith('.flex/logs/')) {        // the records, once more, right before the switch
        const st = fs.statSync(abs(from, r)); if (st.size !== d.s) fs.copyFileSync(abs(from, r), abs(to, r));
      }
      for (const f of made) if (!fs.existsSync(f)) throw new Error('a copied file is gone again: ' + path.basename(f));
      const pj = path.join(to, '.flex', 'project.json');
      fs.copyFileSync(path.join(from, '.flex', 'project.json'), pj); made.push(pj);
      L.makeShared(to, pid, pr.name, { layout });
      L.adoptFolder(pid, to);
    } catch (e) {                                      // only what this copy made is taken away again
      if (projDir(pid) !== to) {
        made.forEach(f => { for (const x of [f, f + '.part']) try { fs.unlinkSync(x); } catch (_) {} });
        madeDirs.reverse().forEach(d => { try { fs.rmdirSync(d); } catch (_) {} });
      }
      throw e;
    } finally { busy.delete(pid); }
    return { ok: true, folder: to, old: from, copied: done.size };
  }

  // ── Files moved outside FLEX ───────────────────────────────────────────────
  const sizesFile = pid => path.join(L.root(), 'sizes', pid + '.json');       // sizes seen on this computer, for files.json's entries
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (_) { return {}; } };
  const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.part', JSON.stringify(o, null, 1)); fs.renameSync(f + '.part', f); };
  const docsOf = pid => {
    const P = FL.replayProject(entriesOf('p-' + pid), pid), D = FL.replayDocs(entriesOf('docs'));
    return FL.docsOf(D, P).concat(FL.docsOf(D, P, { deleted: true })).filter(d => d.file && d.file.path);
  };
  /** The files FLEX knows by fingerprint: Map "<sha>|<path>" → { h, ext, path, size }. */
  function known(pid) {
    const out = new Map(), sizes = readJson(sizesFile(pid));
    const add = (h, ext, p, size) => { p = slash(p); if (!p) return; const k = h + '|' + p, x = out.get(k); if (x) { if (!x.size) x.size = size || 0; } else out.set(k, { h, ext, path: p, size: size || sizes[h] || 0 }); };
    Object.entries(readJson(path.join(projDir(pid), '.flex', 'files.json'))).forEach(([n, rel]) => { const m = L.nameRe.exec(n); if (m && typeof rel === 'string') add(m[1], m[2], rel, 0); });
    docsOf(pid).forEach(d => add(d.file.h, d.file.ext, d.file.path, d.file.size));
    return out;
  }
  /** Write where files are now into FLEX's own records. moves: [{ h, from, to }]. */
  function relink(pid, moves) {
    if (!moves.length) return 0;
    const key = new Map(moves.map(m => [m.h + '|' + m.from, m.to]));
    const fi = path.join(projDir(pid), '.flex', 'files.json'), idx = readJson(fi);
    let ch = false;
    for (const [n, rel] of Object.entries(idx)) { const to = typeof rel === 'string' && key.get(n.slice(0, 64) + '|' + slash(rel)); if (to) { idx[n] = to; ch = true; } }
    if (ch) writeJson(fi, idx);
    const es = docsOf(pid).map(d => { const to = key.get(d.file.h + '|' + slash(d.file.path)); return to && { op: 'doc.file', doc: d.id, who: 'FLEX', file: Object.assign({}, d.file, { path: to }) }; }).filter(Boolean);
    if (es.length) appendMany('docs', es, pid);
    L.forget();
    return es.length;
  }
  const running = new Map();
  /** Look for the files that are no longer where FLEX last saw them.
   *  → { ok, checked, moved: [{ from, to }], ask: [{ h, from, options: [{ p, s, sure }] }], missing: [{ from, near }], away, mak } */
  function checkFiles(pid) {
    if (!running.has(pid)) running.set(pid, check(pid).finally(() => running.delete(pid)));
    return running.get(pid);
  }
  async function check(pid) {
    const pd = projDir(pid), out = { ok: true, checked: 0, moved: [], ask: [], missing: [], away: [], mak: [] };
    if (!pd) return out;
    if (!folderProject(pd)) return Object.assign(out, { ok: false, offline: true });      // the drive isn't there: nothing is "missing"
    const src = sourcesOf(pid), live = src.filter(s => fs.existsSync(s.dir));
    out.away = src.filter(s => !live.includes(s)).map(s => s.name);
    const K = known(pid), gone = [], sizes = readJson(sizesFile(pid)); let newSize = false;
    out.checked = K.size;
    for (const x of K.values()) {
      const f = resolve(pid, x.path);
      if (f) { x.here = true; const s = fs.statSync(f).size; if (sizes[x.h] == null) { sizes[x.h] = s; newSize = true; } continue; }
      const ref = sourceRef(pid, x.path);
      if (ref && !live.includes(ref.source)) continue;                                   // in a look-only folder this computer hasn't got
      // A document shared with another project has its original in that one's folder.
      if (projects().some(p => { if (!p.dir || p.id === pid) return false; const o = resolve(p.id, x.path); return !!o && (fs.statSync(o).size === x.size || readJson(path.join(absDir(p.dir), '.flex', 'files.json'))[x.h + '.' + x.ext] === x.path); })) continue;
      gone.push(x);
    }
    if (newSize) writeJson(sizesFile(pid), sizes);
    const own = await walk(pd);
    out.mak = await brokenMaks(pd, own.files);
    if (!gone.length) return out;
    const all = own.files.slice(); out.more = own.more;
    for (const s of live) { const w = await walk(s.dir); w.files.forEach(f => all.push(Object.assign(f, { p: '@' + s.id + '/' + f.p }))); out.more = out.more || w.more; }
    const at = new Map(); K.forEach(x => { if (x.here) at.set(x.path, x.h); });
    const bySize = new Map(), byName = new Map(), push = (m, k, f) => { const l = m.get(k); if (l) l.push(f); else m.set(k, [f]); };
    all.forEach(f => { push(bySize, f.s, f); push(byName, baseOf(f.p), f); });
    const hashes = new Map();
    const hashOf = async f => {                        // null: too big to read (or unreadable)
      if (at.has(f.p)) return at.get(f.p);             // FLEX knows this one already
      if (!hashes.has(f.p)) { let h = null; const full = resolve(pid, f.p); if (full && f.s <= READ_MAX) { try { h = await hashFile(full); } catch (_) {} } hashes.set(f.p, h); }
      return hashes.get(f.p);
    };
    const moves = [];
    for (const x of gone) {
      const name = baseOf(x.path), named = byName.get(name) || [];
      const like = (x.size ? bySize.get(x.size) || [] : named).filter(f => f.s > 0 && extOf(f.p) === extOf(x.path));
      const same = [], maybe = [];
      const test = async f => { const h = await hashOf(f); if (h === x.h) same.push(f); else if (h == null) maybe.push(f); };
      for (const f of like) if (baseOf(f.p) === name) await test(f);
      if (!same.length) for (const f of like) if (baseOf(f.p) !== name) await test(f);     // renamed too
      // A copy in the project's own folder comes before one in a look-only folder.
      const mine = same.filter(f => !f.p.startsWith('@')), best = mine.length ? mine : same;
      if (best.length === 1) moves.push({ h: x.h, from: x.path, to: best[0].p });
      else if (best.length || maybe.length) out.ask.push({ h: x.h, from: x.path, options: best.map(f => ({ p: f.p, s: f.s, sure: true })).concat(best.length ? [] : maybe.map(f => ({ p: f.p, s: f.s, sure: false }))).slice(0, 20) });
      else out.missing.push({ from: x.path, near: named.map(f => f.p).slice(0, 3) });
    }
    if (isArchived(pid)) { out.missing.push(...moves.map(m => ({ from: m.from, near: [m.to] }))); return out; }      // read-only: said, not written
    // Looking took a while: only what still holds is written.
    const still = moves.filter(m => !resolve(pid, m.from) && resolve(pid, m.to));
    relink(pid, still);
    out.moved = still.map(m => ({ from: m.from, to: m.to }));
    return out;
  }
  /** Compass projects in the folder that name a survey file that isn't there (said only: a .mak is never changed here). */
  async function brokenMaks(pd, files) {
    const lower = new Set(files.map(f => f.p.toLowerCase())), out = [];
    for (const m of files.filter(f => /\.mak$/i.test(f.p) && f.s < (4 << 20)).slice(0, 200)) {
      let text; try { text = await fs.promises.readFile(path.join(pd, ...m.p.split('/')), 'latin1'); } catch (_) { continue; }
      const dir = path.posix.dirname(m.p), gone = [];
      for (const e of L.makFiles(text)) {
        const n = e.name.replace(/\\/g, '/');
        if (/^([a-z]:|\/)/i.test(n)) continue;         // a full path on someone's computer: not ours to judge
        const t = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, n));
        if (t.startsWith('..') || lower.has(t.toLowerCase())) continue;
        gone.push({ name: e.name, now: files.filter(f => baseOf(f.p) === baseOf(t)).map(f => f.p).slice(0, 3) });
      }
      if (gone.length) out.push({ file: m.p, gone });
    }
    return out;
  }
  /** You said which file it is. */
  async function fileIsAt(pid, { h, from, to } = {}) {
    if (isArchived(pid)) throw new Error('an archived project is read-only: unarchive it first');
    const x = projDir(pid) && known(pid).get(h + '|' + slash(from)), f = resolve(pid, to);
    if (!x) throw new Error('FLEX no longer looks for that file');
    if (!f) throw new Error('that file is not there');
    const s = fs.statSync(f).size;
    if (s <= READ_MAX ? (await hashFile(f)) !== h : x.size && s !== x.size) throw new Error('that file has other contents');
    relink(pid, [{ h, from: slash(from), to: slash(to) }]);
    return { ok: true };
  }

  return { sourcesOf, lookOnlyAt, guardWrite, addSource, removeSource, isRef, resolve, sourceTree, addSharedFolder, checkFiles, fileIsAt, within };
};
