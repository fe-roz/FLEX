// The project's workbook: leads, rigging notes, inventories and the list of files in one Excel file (.xlsx) in the project's
// folder, which people also open in Excel or in the browser. FLEX reads it from this computer and saves changes back into it.
// Nobody signs in to anything: Google Drive, Dropbox or the like brings the file here and takes it away again.
// How a change made in two places is settled: "Sending changes" below. The Excel file itself: xlsx_file.js.
//
//   user_files/sheets/files.json          which file each spreadsheet is on this computer: id → { project, file (inside the project's folder) }
//   user_files/sheets/<id>.json           the leads as last read, shown when the file can't be read
//   user_files/sheets/<id>.waiting.json   changes made here that are not in the spreadsheet yet
//   user_files/sheets/<id>.rigging.…      the same for rigging notes, <id>.files.… for the list of the project's files
//   user_files/sheets/older/<id>/         the workbook as it was before FLEX saved: the last 10, and one a day for 30 days
//
// API, only from the computer FLEX runs on (/api/sheets/<rest>). `project` and `file` say which file `sheet` is; they may be left out later:
//   GET  find?project=         → { files: [{ file, sheet, has: ['leads', 'rigging', 'files', 'gear'], error? }] }: the workbooks in the project's folder
//   GET  leads?sheet=&project=&file=&fresh=   → { sheet, title, tab, at, leads, … (flexlib readSheet) } and, when it is an older
//                                copy, { old: true, error, code }. code: 'missing' | 'sheet' (no such list) | 'busy' (can't be read now);
//                                waiting: the changes not saved yet (see "Sending changes"); hold: why they are not; copies: files a
//                                Drive made beside it when two people saved at once
//   POST change    {sheet, who, fields, base, was} a lead's changed fields; {sheet, who, fields, add: {cave, station}} a
//                              new one. Kept on disk first, then saved in the workbook → as GET leads
//   leads, change and drop take kind=rigging or kind=files (in the address, or in what is posted) for the rigging notes or the list of files
//   GET caves?sheet=           → { caves: [names] }: its Caves tab
//   GET gear, POST gear-change, POST gear-drop: the inventories, in sheet_gear.js
//   POST drop      {sheet, qid} forgets a change that could not be sent; {…, again: true} tries it once more → as GET leads
//   POST open      {sheet, older?}  opens the workbook in this computer's own program, or the folder with its older copies
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFile } = require('child_process');
const FL = require('./viewer_build/libs/flexlib.js'), LIB = require('./library.js'), XF = require('./xlsx_file.js');

const CACHE = path.join(process.env.FLEX_SHEETS_DIR || path.join(__dirname, 'user_files'), 'sheets'), PLACES = path.join(CACHE, 'files.json');
const ID_RE = /^[A-Za-z0-9_-]{10,120}$/;
const RETRY_MS = +process.env.FLEX_SHEETS_RETRY_MS || 60000;      // waiting changes are tried again this often
const CHECK_MS = +process.env.FLEX_SHEETS_CHECK_MS || 5 * 60000;  // what was saved is looked after this long: a synced copy may still replace it

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
function writeJson(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
const forget = f => { try { fs.unlinkSync(f); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
const bad = (message, code) => Object.assign(new Error(message), { code });

// ── The file ─────────────────────────────────────────────────────────────────
const sheetId = (project, file) => 'x' + crypto.createHash('sha1').update(project + '|' + file.toLowerCase()).digest('hex').slice(0, 20);
/** A workbook inside the project's own folder: where it is here. Never one in a look-only folder, FLEX saves in it. */
function inProject(project, file) {
  const pd = LIB.projDir(project), rel = String(file || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.');
  if (!pd) throw bad('This project has no folder on this computer yet', 'missing');
  if (!rel.length || rel.includes('..') || /^(\.flex$|@)/i.test(rel[0]) || !/\.xlsx$/i.test(rel[rel.length - 1])) throw bad('not an Excel file (.xlsx) of the project');
  const f = path.join(pd, ...rel);
  if (fs.existsSync(f)) { const r = path.relative(fs.realpathSync(pd), fs.realpathSync(f)); if (r.startsWith('..') || path.isAbsolute(r)) throw bad('That file is a link out of the project’s folder'); }
  return LIB.guardWrite(f);
}
/** Which file a spreadsheet is, as the page says or as it said before. */
function whereIs(id, o = {}) {
  const all = readJson(PLACES) || {}, was = all[id];
  if (o.project && o.file) {
    inProject(o.project, o.file);
    if (!was || was.project !== o.project || was.file !== o.file) { all[id] = { project: String(o.project), file: String(o.file) }; writeJson(PLACES, all); }
  }
  const p = o.project && o.file ? o : was;
  if (!p) throw bad('Pick the spreadsheet’s file again', 'missing');
  return inProject(p.project, p.file);
}
const mark = f => { const s = fs.statSync(f); return s.mtimeMs + '|' + s.size; };
/** The workbook as it is on disk now: { f, bytes, mark, book, title }. */
async function openBook(f) {
  let bytes, m;
  try { m = mark(f); bytes = fs.readFileSync(f); }
  catch (e) { throw e.code === 'ENOENT' ? bad(`“${path.basename(f)}” is not in the project’s folder any more. It may have been renamed or moved`, 'missing') : bad('The file can’t be read right now. It may still be syncing', 'busy'); }
  return { f, bytes, mark: m, book: await XF.load(bytes), title: path.basename(f).replace(/\.xlsx$/i, '') };
}
/** Files a Drive or Dropbox makes when two people saved at once: "Name (1).xlsx", "Name (conflicted copy …).xlsx". */
function copiesOf(f) {
  const stem = path.basename(f).replace(/\.xlsx$/i, '').toLowerCase();
  let names = []; try { names = fs.readdirSync(path.dirname(f)); } catch (_) {}
  return names.filter(n => /\.xlsx$/i.test(n) && n.toLowerCase().startsWith(stem) && /^\s*(\(\d+\)|[-_ ([].*conflict.*)$/i.test(n.slice(stem.length, -5)));
}
const OPEN = 'The file is open in Excel or another program. FLEX saves when it is closed';
/** Somebody on this computer has it open? Their program would write its own copy over FLEX's changes, or refuse FLEX's. */
function openElsewhere(f) {
  const dir = path.dirname(f), n = path.basename(f);
  for (const l of ['~$' + n, `.~lock.${n}#`]) {
    let s; try { s = fs.statSync(path.join(dir, l)); } catch (_) { continue; }
    if (process.platform === 'win32' && l[0] === '~') { try { fs.closeSync(fs.openSync(f, 'r+')); continue; } catch (_) { return true; } }      // (left behind by a crash: the file itself is free)
    if (Date.now() - s.mtimeMs < 2 * 864e5) return true;
  }
  return false;
}
function keepOlder(id, S) {
  const dir = path.join(CACHE, 'older', id), d = new Date(), two = n => String(n).padStart(2, '0');
  fs.mkdirSync(dir, { recursive: true });
  const t = `${today()} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
  let n = 0, to; do { to = path.join(dir, `${t}${n ? ' ' + (n + 1) : ''} ${path.basename(S.f)}`); n++; } while (fs.existsSync(to));
  fs.writeFileSync(to, S.bytes);
  const all = fs.readdirSync(dir).filter(x => /^\d{4}-\d\d-\d\d /.test(x)).sort().reverse(), days = new Set();
  all.forEach((x, i) => { const day = x.slice(0, 10), first = !days.has(day); days.add(day); if (i >= 10 && !(first && Date.now() - Date.parse(day) < 30 * 864e5)) fs.unlinkSync(path.join(dir, x)); });
}
/**
 * Put the changed workbook in the place of the one it was read from. → '' when done, 'again' when the file has changed since (read it
 * anew), or why it can't be saved now. It is written into the same file, not beside it and renamed: a Drive then knows it as the
 * same file, and links to it and people's access stay.
 */
async function saveBook(id, S) {
  const out = await S.book.save();
  await XF.load(out);                                                            // it must read back before it replaces anything
  let now; try { now = mark(S.f) === S.mark && fs.readFileSync(S.f); } catch (_) { return 'again'; }
  if (!now || !now.equals(S.bytes)) return 'again';
  if (openElsewhere(S.f)) return OPEN;
  LIB.guardWrite(S.f);
  let fd; try { fd = fs.openSync(S.f, 'r+'); }
  catch (e) { return /^(EBUSY|EPERM|EACCES|EROFS)$/.test(e.code) ? 'The file can’t be changed now. It may be open in another program, or you may only look at it' : 'The file can’t be saved now: ' + e.code; }
  const put = b => { let n = 0; while (n < b.length) n += fs.writeSync(fd, b, n, b.length - n, n); fs.ftruncateSync(fd, b.length); fs.fsyncSync(fd); };
  let begun = false;
  try { keepOlder(id, S); begun = true; put(out); }
  catch (e) { if (begun) try { put(S.bytes); } catch (_) {} return 'The file can’t be saved now: ' + e.code; }
  finally { fs.closeSync(fd); }
  S.mark = mark(S.f);
  return '';
}
let kept = null;                       // the workbook read last, for the next list that is in it: only to look at
async function sameBook(f) {
  let m = ''; try { m = mark(f); } catch (_) {}
  if (!kept || kept.f !== f || kept.mark !== m) { kept = await openBook(f); const mine = kept, t = setTimeout(() => { if (kept === mine) kept = null; }, 20000); if (t.unref) t.unref(); }
  return kept;
}
/**
 * Read a workbook and make the changes that wait for it. work(S) changes S.book and returns { kept, B }: kept() is called once they are
 * in the file. → { S, B, hold }: hold says why nothing could be saved; B is then the workbook without them.
 */
async function withBook(id, f, look, work) {
  if (!work) { const S = await sameBook(f); return { S, B: look(S), hold: '' }; }
  let hold = '';
  for (let i = 0; i < 4 && !hold; i++) {
    const S = await openBook(f), B = look(S);
    if (openElsewhere(f)) return { S, B, hold: OPEN };
    const r = work(S, B);
    if (S.book.changed) { hold = await saveBook(id, S); if (hold === 'again') { hold = i === 3 ? 'The file is being changed by somebody else right now' : ''; continue; } if (hold) break; }
    r.kept();
    return { S, B: r.B, hold };
  }
  const S = await openBook(f);
  return { S, B: look(S), hold };
}

// ── Reading ──────────────────────────────────────────────────────────────────
// The two lists read and written line by line (flexlib LISTS). ext: in the names of their files here.
const LEADS = Object.assign({ ext: '', tab: 'leads', word: /lead/i, none: 'No list of leads in that file. FLEX looks for a line of headings with Cave, Station and Status' }, FL.LISTS.leads);
const RIGS = Object.assign({ ext: '.rigging', tab: 'rigging', word: /rig/i, none: 'No rigging notes in that file. FLEX looks for a line of headings with Cave, Station and Rope or Drop' }, FL.LISTS.rigging);
// The list of a project's files (flexlib FILE_LIST).
const FILES = Object.assign({ ext: '.files', tab: 'all files', word: /file/i, none: 'No list of files in that file. FLEX looks for a line of headings with File and Caves or About' }, FL.FILE_LIST);
const kindOf = k => (k === 'rigging' ? RIGS : k === 'files' ? FILES : LEADS);
[LEADS, RIGS, FILES].forEach(K => { K.keys = K.fields.map(f => f.k); K.label = Object.fromEntries(K.fields.map(f => [f.k, f.label.replace(/(,| \().*$/, '')])); });
/** The tab with the list: { S, tab, L: flexlib readSheet }, or null. */
function listIn(K, S) {
  const rank = t => (t.name.trim().toLowerCase() === K.tab ? 0 : K.word.test(t.name) ? 1 : 2);
  for (const tab of S.book.tabs.filter(t => !t.hidden && !/^select cave$/i.test(t.name.trim())).sort((a, b) => rank(a) - rank(b))) {
    const L = FL.readSheet(tab.rows, K);
    if (L) return { S, tab, L };
  }
  return null;
}
const theList = K => S => { const B = listIn(K, S); if (!B) throw bad(K.none, 'sheet'); return B; };
/** The caves a workbook lists (its "Caves" tab), for a project that hasn't got them yet: names, or none. */
async function cavesOf(f) {
  const t = (await sameBook(f)).book.tabs.find(x => !x.hidden && /^(caves|cave list)$/i.test(x.name.trim()));
  return (t && FL.readCaveSheet(t.rows)) || [];
}
/** The workbooks at the top of the project's folder and in the folders there, and what FLEX finds in each. */
async function find(project) {
  const pd = LIB.projDir(project), out = [];
  if (!pd) throw bad('This project has no folder on this computer yet', 'missing');
  const list = d => { try { return fs.readdirSync(path.join(pd, d), { withFileTypes: true }); } catch (_) { return []; } }, top = list('');
  const take = d => e => { if (e.isFile() && /\.xlsx$/i.test(e.name) && !/^(~\$|\.)/.test(e.name)) out.push(d + e.name); };
  top.forEach(take('')); top.filter(e => e.isDirectory() && e.name[0] !== '.').forEach(e => list(e.name).forEach(take(e.name + '/')));
  const files = [];
  for (const file of out.slice(0, 40)) {
    const o = { file, sheet: sheetId(project, file), has: [] };
    try {
      const S = await openBook(inProject(project, file));
      o.has = [LEADS, RIGS, FILES].filter(K => listIn(K, S)).map(K => K.kind);
      if (gear.has(S)) o.has.push('gear');
    } catch (e) { o.error = e.message; }
    files.push(o);
  }
  return { files };
}
const answer = (id, S, B) => Object.assign({ sheet: id, title: S.title, tab: B.tab.name, at: new Date().toISOString() }, B.L);
const running = new Map(), last = new Map();
/** Nothing waits, and the file is the one read last: no need to read it again. */
const still = (key, f, wait) => { const was = last.get(key); if (!was || was.f !== f || wait || was.o.old) return null; try { return mark(f) === was.mark ? Object.assign(was.o, { at: new Date().toISOString() }) : null; } catch (_) { return null; } };
const beside = (f, o) => Object.assign(o, { copies: copiesOf(f) });
async function leads(id, o = {}, K = LEADS) {
  const f = whereIs(id, o), key = id + K.ext, file = path.join(CACHE, key + '.json'), same = still(key, f, waiting(K, id).some(c => c.state !== 'stuck'));
  if (same) return beside(f, withWaiting(K, same));
  if (running.has(key)) return running.get(key);
  const go = (async () => {
    let a, hold = '';
    try {
      const r = await inTurn(id, () => flush(K, id, f)); hold = r.hold;
      a = answer(id, r.S, r.B); writeJson(file, a);
      last.set(key, { f, mark: r.S.mark, o: a });
    } catch (e) {
      if (!/^(missing|sheet|busy)$/.test(e.code || '')) throw e;
      a = Object.assign({ sheet: id, leads: [] }, readJson(file), { old: true, error: e.message, code: e.code });
      last.delete(key);
    }
    return beside(f, Object.assign(withWaiting(K, a), hold ? { hold } : {}));
  })();
  running.set(key, go);
  try { return await go; } finally { running.delete(key); }
}

// ── Sending changes ──────────────────────────────────────────────────────────
// The spreadsheet is the main copy. A change made in FLEX is kept on disk, then saved in the file: at once, or as
// soon as nobody on this computer has it open. Right before, FLEX looks if the file has changed and starts from the new one.
//   - Only the cells of the fields that changed are written, never a whole line. Nothing is ever deleted or moved.
//   - Changed in the spreadsheet meanwhile: other fields combine; for the same field the spreadsheet's stays, and FLEX's goes
//     in Notes as "check this".
//   - A line is known by its FLEX ID; one without (typed by hand) by its contents, and gets an ID with its first change.
//   - What was saved is looked after for five minutes. If a synced copy from somewhere else has replaced the file and FLEX's
//     change is not in it, the change goes in once more. (Two people saving in the same moment can still lose one.)
//   - A line without a station can be given one (`station`); one that has another by then keeps it, and FLEX's goes in Notes.
//   - If FLEX can't tell which line it is, it writes nothing and says so (state 'stuck'), and the person decides.
// The first change adds the columns that are missing, after the last one: Recently added, Notes, FLEX ID (hidden). The tab's
// filter is widened over them, so sorting with it keeps each line together.
const NEW_COLS = [['recent', 'Recently added'], ['notes', 'Notes'], ['id', 'FLEX ID']];
const waitFile = (K, id) => path.join(CACHE, id + K.ext + '.waiting.json');
const waiting = (K, id) => { const w = readJson(waitFile(K, id)); return Array.isArray(w) ? w : []; };
const saveWaiting = (K, id, w) => (w.length ? writeJson(waitFile(K, id), w) : forget(waitFile(K, id)));
// Leads and changes that came from the project's log (a phone's) carry `from`: { lead, upto }. held: the ones still here;
// sent: those done, kept a while so the page can note it in the log even if it was closed meanwhile.
const sentFile = (K, id) => path.join(CACHE, id + K.ext + '.sent.json');
const sent = (K, id) => { const s = readJson(sentFile(K, id)); return Array.isArray(s) ? s : []; };
const saveSent = (K, id, c) => { if (c.from) writeJson(sentFile(K, id), sent(K, id).concat(c.from).slice(-500)); };
const withWaiting = (K, o) => { const w = waiting(K, o.sheet); return Object.assign({}, o, { waiting: w.filter(c => c.state !== 'check'), held: w.filter(c => c.from).map(c => c.from.lead), sent: sent(K, o.sheet) }); };
const turns = new Map();               // one at a time for each workbook
function inTurn(id, f) { const p = (turns.get(id) || Promise.resolve()).then(f, f); turns.set(id, p.catch(() => {})); return p; }
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const same = (a, b) => { const n = v => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : Array.isArray(v) ? v.map(String).sort() : String(v)); return JSON.stringify(n(a)) === JSON.stringify(n(b)); };
const lower = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

function cleanFields(K, o) {
  const out = {};
  K.keys.forEach(k => {
    if (!o || !(k in o)) return;
    const v = o[k], t = x => String(x).replace(/\s+/g, ' ').trim().slice(0, 2000);
    out[k] = v == null ? null : Array.isArray(v) ? v.slice(0, 30).map(t).filter(Boolean) : typeof v === 'number' && isFinite(v) ? v : t(v);
  });
  return out;
}
function keepChange(K, o) {
  const t = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n), w = waiting(K, o.sheet);
  const c = { qid: crypto.randomBytes(8).toString('hex'), t: new Date().toISOString(), day: today(), who: t(o.who, 60) || 'someone', state: 'waiting', fields: cleanFields(K, o.fields) };
  if (o.station && !o.add && K === RIGS) c.station = t(o.station, 80);
  if (o.from) {
    const f = o.from;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(f.lead || '') || !Array.isArray(f.upto) || f.upto.length > 500) throw bad('not a lead of the project');
    if (w.some(x => x.from && x.from.lead === f.lead)) return;                                   // already on its way
    c.from = { lead: f.lead, upto: f.upto.map(x => t(x, 400)) };
  }
  if (o.add) {
    c.id = c.from ? c.from.lead : 'f' + crypto.randomBytes(6).toString('hex'); c.add = { cave: t(o.add.cave, 120), station: t(o.add.station, K === FILES ? 200 : 80) };
    if (!c.add.cave && K !== FILES) throw bad('Which cave is it in?');
  } else {
    const was = o.was || {}, mine = was.id && w.find(x => x.add && x.id === was.id && x.state === 'waiting');
    if (mine && !mine.from) { Object.assign(mine.fields, c.fields); if (c.station) mine.add.station = c.station; return saveWaiting(K, o.sheet, w); }          // its new line isn't sent yet: it goes with these
    c.base = cleanFields(K, o.base); c.was = { id: was.id ? t(was.id, 80) : undefined, row: was.row | 0, cave: t(was.cave, 200), station: t(was.station, 200), fields: cleanFields(K, was.fields) };
  }
  w.push(c); saveWaiting(K, o.sheet, w);
}

/** The line a change is about, or null when there is none or more than one. */
function lineOf(K, leads, was) {
  if (was.id) { const x = leads.find(l => l.id === was.id); if (x) return x; }
  const place = leads.filter(l => lower(l.cave) === lower(was.cave) && lower(l.station) === lower(was.station) && !(was.id && l.id));
  const all = place.filter(l => K.keys.every(k => same(l.fields[k], was.fields[k])));
  if (all.length) return all.find(l => l.row === was.row) || (all.length === 1 ? all[0] : null);
  const named = K === RIGS ? 'where' : K === FILES ? 'link' : 'desc', desc = place.filter(l => same(l.fields[named], was.fields[named]));
  if (desc.length) return desc.length === 1 ? desc[0] : null;
  // Reworded since (a phone's change can be days old): the only one at that station, and most of the rest still as it was.
  const had = K.keys.filter(k => k !== 'status' && k !== named && !same(was.fields[k], null)), still = place.length === 1 && lower(was.station) ? had.filter(k => same(place[0].fields[k], was.fields[k])) : [];
  return still.length >= 2 && still.length * 2 > had.length ? place[0] : null;
}
/** FLEX's columns (three in a list), where they are missing. */
function addColumns(B, cols) {
  const need = cols.filter(([k]) => B.L.cols[k] === undefined);
  if (!need.length) return;
  const from = B.tab.rows.reduce((m, r) => Math.max(m, r.length), 0);
  B.S.book.addColumns(B.tab, B.L.head, need.map(([k, title]) => ({ title, hidden: k === 'id' })));
  need.forEach(([k], i) => { B.L.cols[k] = from + i; });
}
/** Write these cells of a line: all of them, or (one is calculated, or protected) none. */
function writeCells(B, row, cells) {
  const at = Object.keys(cells).map(k => [B.L.cols[k], cells[k]]);
  at.forEach(([c]) => { const why = B.S.book.fixed(B.tab, row, c); if (why) throw bad(why, 'line'); });
  at.forEach(([c, v]) => B.S.book.set(B.tab, row, c, v));
}
/** The line as it reads now, in the place of what was read before. */
function readLine(K, B, row) {
  const L = B.L, h = B.tab.rows.slice(0, L.head), x = ((FL.readSheet(h.concat([B.tab.rows[row - 1]]), K) || {}).leads || [])[0], i = L.leads.findIndex(l => l.row >= row), had = i >= 0 && L.leads[i].row === row;
  if (x) x.row = row;
  L.leads.splice(i < 0 ? L.leads.length : i, had ? 1 : 0, ...(x ? [x] : []));
}
/** The cells for these fields; `found` is two columns in some spreadsheets (who, and the day). */
function cellsFor(L, fields, now) {
  const out = {}, left = [];
  Object.keys(fields).forEach(k => {
    if (L.cols[k] === undefined) { if (!same(fields[k], null)) left.push(k); return; }
    if (k === 'found' && L.cols.foundOn !== undefined) {
      const v = String(fields.found || ''), on = now && now.foundOn, m = /^(.*?),?\s*(\d{4}-\d\d-\d\d)$/.exec(v);
      if (on && (v === on || v.endsWith(', ' + on))) out.found = v.slice(0, -on.length).replace(/, $/, '');
      else { out.found = m ? m[1] : v; if (m || on) out.foundOn = m ? m[2] : ''; }
      return;
    }
    out[k] = FL.leadSheetCell(L, k, fields[k]);
  });
  return { cells: out, left };
}
const said = (K, L, k, v) => `${K.label[k]} ${FL.leadSheetCell({ feet: [] }, k, v) || '(empty)'}`;
const plus = (old, more) => (!more || String(old || '').includes(more) ? null : [old, more].filter(Boolean).join(' · '));
/** One change, on the workbook as just read. c.put: the fields it wrote, as they were before. */
function sendOne(K, B, c) {
  const L = B.L, by = `${c.who}, ${c.day}`;
  if (c.add) {
    if (L.leads.some(l => l.id === c.id)) return;                              // saved before, but FLEX was closed before it could note that
    const here = L.leads.find(l => l.open && lower(l.cave) === lower(c.add.cave) && lower(l.station) === lower(c.add.station) && (K === LEADS || same(l.fields.where, c.fields.where)));      // (two drops can start at one station)
    if (K === FILES) {
      // Somebody listed that file already: the line gets what it has nothing about, and keeps the rest.
      let all = L.leads.filter(l => FL.sameFile(l.station, c.add.station));
      if (all.length > 1 && c.fields.dir) all = all.filter(l => FL.inFolder(`${c.fields.dir}/x`, l.fields.dir));      // several of that name: the one in its folder
      const x = all.length === 1 && !all[0].id && all[0];
      if (x) {
        const { cells } = cellsFor(L, Object.fromEntries(Object.entries(c.fields).filter(([k, v]) => same(x.fields[k], null) || (k === 'notes' && /^In [^,;.·]+$/i.test(x.fields.notes) && /^In /.test(v)))));       // ("In Inbox": it isn't any more)
        cells.id = FL.sheetIdCell(c.id, x.cave, x.station);
        writeCells(B, x.row, cells); readLine(K, B, x.row);
        return;
      }
    }
    const { cells, left } = cellsFor(L, c.fields), row = lastLine(B) + 1;
    if (L.cols.cave !== undefined) cells.cave = c.add.cave;
    Object.assign(cells, { recent: by, id: FL.sheetIdCell(c.id, c.add.cave, L.cols.station === undefined ? '' : c.add.station) });
    if (L.cols.station !== undefined) cells.station = c.add.station; else left.unshift('station');
    if (K === LEADS && !cells.status && L.cols.status !== undefined) cells.status = 'Open';
    const notes = [cells.notes, here && `maybe the same ${K === RIGS ? 'drop' : K === FILES ? 'file' : 'lead'} as another one here`, left.length && left.map(k => (k === 'station' ? 'Station ' + c.add.station : said(K, L, k, c.fields[k]))).join(', ')].filter(Boolean).join(' · ');
    if (notes) cells.notes = notes;
    Object.keys(cells).forEach(k => { if (cells[k] === '') delete cells[k]; });
    writeCells(B, row, cells); readLine(K, B, row);
    B.used = row;
    return;
  }
  const x = lineOf(K, L.leads, c.was);
  if (!x) throw bad('FLEX can’t find that line in the spreadsheet any more. It may have been deleted or changed a lot', 'line');
  const put = {}, clash = [];
  c.put = {}; c.was.id = x.id || c.was.id;
  Object.keys(c.fields).forEach(k => {
    const mine = c.fields[k], now = x.fields[k];
    if (same(now, mine)) return;
    if (same(now, c.base[k])) { put[k] = mine; c.put[k] = now === undefined ? null : now; } else clash.push(k);
  });
  const { cells, left } = cellsFor(L, put, x), odd = clash.concat(left).map(k => said(K, L, k, c.fields[k]));
  const place = c.station && lower(c.station) !== lower(x.station), sits = place && (!x.station || lower(x.station) === lower(c.was.station)) && L.cols.station !== undefined;      // (somebody gave it another one meanwhile: theirs stays)
  if (sits) cells.station = c.station; else if (place) odd.push('Station ' + c.station);
  if (odd.length) { const n = plus(cells.notes !== undefined ? cells.notes : x.notes, `check this: ${odd.join(', ')} (${by})`); if (n) cells.notes = n; }
  if (Object.keys(cells).length) {
    if (!x.id) c.was.id = 'f' + crypto.randomBytes(6).toString('hex');
    if (!x.id || sits) cells.id = FL.sheetIdCell(c.was.id, x.cave, sits ? c.station : x.station);          // (the ID has a mark of the cave and station)
    writeCells(B, x.row, cells); readLine(K, B, x.row);
  }
}
/** The last line with something in it. (A line with only formulas or a number in it is still free.) */
function lastLine(B) {
  const c = Object.keys(B.L.cols).filter(k => k !== 'open' && k !== 'no').map(k => B.L.cols[k]);
  if (B.used === undefined) B.used = B.tab.rows.reduce((m, r, i) => (i >= B.L.head && c.some(k => String(r[k] === undefined ? '' : r[k]).trim()) ? i + 1 : m), B.L.head);
  return B.used;
}
/** Is what this change wrote gone again, as if it had never been saved? */
function undone(K, L, c) {
  if (c.add) return !L.leads.some(l => l.id === c.id);
  const k = Object.keys(c.put || {}), x = k.length && lineOf(K, L.leads, c.was);
  return !!x && k.every(f => same(x.fields[f], c.put[f]) && !same(c.put[f], c.fields[f]));
}
/** Put what is waiting in the workbook, oldest first. → { S, B, hold } (withBook): the workbook as it is then. */
async function flush(K, id, f) {
  if (!waiting(K, id).some(c => c.state !== 'stuck')) return withBook(id, f, theList(K));
  return withBook(id, f, theList(K), (S, B) => {
    let w = waiting(K, id);
    const done = [];
    w = w.filter(c => {
      if (c.state !== 'check') return true;
      if (!c.again && Date.now() - c.sent < 864e5 && undone(K, B.L, c)) { c.state = 'waiting'; c.again = true; return true; }          // (once: gone a second time, somebody meant it)
      if (Date.now() - c.sent < CHECK_MS) return true;
      done.push(c); return false;
    });
    for (const c of w) {
      if (c.state !== 'waiting') continue;
      try { addColumns(B, NEW_COLS); sendOne(K, B, c); c.state = 'check'; c.sent = Date.now(); }
      catch (e) { if (e.code !== 'line') throw e; c.state = 'stuck'; c.why = e.message; }
    }
    if (S.book.changed) tidy(B);
    return { B: S.book.changed ? theList(K)(S) : B, kept: () => { saveWaiting(K, id, w); done.forEach(c => saveSent(K, id, c)); } };
  });
}
/** "Recently added" marks older than 30 days are cleared, when FLEX is writing anyway. */
function tidy(B) {
  const k = B.L.cols.recent;
  if (k !== undefined) B.tab.rows.forEach((r, i) => { if (i >= B.L.head && FL.recentIsOld(r[k]) && !B.S.book.fixed(B.tab, i + 1, k)) B.S.book.set(B.tab, i + 1, k, ''); });
}
const retry = setInterval(() => {
  let names = []; try { names = fs.readdirSync(CACHE); } catch (_) {}
  names.forEach(n => { const m = /^([^.]+)(\.rigging|\.files)?\.waiting\.json$/.exec(n), K = kindOf(m && m[2] ? m[2].slice(1) : ''); if (m && ID_RE.test(m[1]) && waiting(K, m[1]).some(c => c.state !== 'stuck')) leads(m[1], {}, K).catch(e => console.warn('[sheets]', e.message)); });
}, RETRY_MS);
if (retry.unref) retry.unref();

// The inventories (sheet_gear.js): in the same workbook, or in one of their own.
const gear = require('./sheet_gear.js')({ CACHE, ID_RE, CHECK_MS, RETRY_MS, bad, readJson, writeJson, forget, inTurn, addColumns, tidy, today, whereIs, withBook, still, last, beside });

/** Open it as a double click would. */
function openHere(f) {
  const [cmd, a] = process.platform === 'win32' ? ['explorer.exe', [f]] : process.platform === 'darwin' ? ['open', [f]] : ['xdg-open', [f]];
  execFile(cmd, a, () => {});                                                    // (explorer.exe says 1 when all went well)
}

// ── /api/sheets/<rest> ───────────────────────────────────────────────────────
const LOCAL = /^(127\.|::1$|::ffff:127\.)/, LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
/** Only this computer, and only FLEX's own page: not another website open in the browser. */
function own(req) {
  const h = req.headers || {}, o = h.origin;
  if (!LOCAL.test(String((req.socket && req.socket.remoteAddress) || '')) || !LOCAL_HOST.test(h.host || '')) return false;
  if (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') return false;
  return !o || o === 'http://' + h.host;
}
function body(req, max = 65536) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > max) { reject(bad('too long')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (_) { reject(bad('not JSON')); } });
    req.on('error', reject);
  });
}
async function handle(req, res, rest, q = {}) {
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!own(req)) return json({ error: 'only on the computer FLEX runs on' }, 403);
  try {
    const at = req.method + ' ' + rest;
    if (at === 'GET find') return json(await find(String(q.project || '')));
    const o = req.method === 'POST' ? await body(req, 4 << 20) : q, id = o.sheet, K = kindOf(o.kind);
    if (!ID_RE.test(id || '')) throw bad('not a spreadsheet id');
    if (at === 'GET leads') return json(await leads(id, o, K));
    if (at === 'GET caves') return json({ caves: await cavesOf(whereIs(id, o)) });
    if (at === 'GET gear') return json(await gear.read(id, o));
    if (at === 'POST gear-change' || at === 'POST gear-drop') return json(await gear.change(o, rest === 'gear-drop'));
    if (at === 'POST change' || at === 'POST drop') {
      whereIs(id, o);
      if (rest === 'drop') await inTurn(id, () => saveWaiting(K, id, waiting(K, id).filter(c => c.qid !== o.qid || (o.again && Object.assign(c, { state: 'waiting', why: undefined })))));
      else await inTurn(id, () => (Array.isArray(o.list) ? o.list.slice(0, 1000).forEach(x => keepChange(K, Object.assign({}, x, { sheet: id }))) : keepChange(K, o)));
      while (running.has(id + K.ext)) await running.get(id + K.ext).catch(() => {});       // a read under way began before this change
      return json(await leads(id, o, K));
    }
    if (at === 'POST open') {
      const f = whereIs(id, o), dir = path.join(CACHE, 'older', id);
      if (o.older && !fs.existsSync(dir)) throw bad('No older copies yet. FLEX keeps one each time before it saves');
      if (!o.older && !fs.existsSync(f)) throw bad(`“${path.basename(f)}” is not in the project’s folder any more`, 'missing');
      openHere(o.older ? dir : f);
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) { return json({ error: e.message, code: e.code }, 400); }
}

module.exports = { handle, leads, find, sheetId, CACHE };
