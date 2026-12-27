// The inventories of a project's workbook: one tab an inventory, one line an item. What was left, taken and counted in FLEX is
// put into them. The file itself, and saving it, are sheet_files.js's. How a change works on the lines is flexlib's gearStep, the
// same for the page, which shows it before it is saved.
//
//   user_files/sheets/<id>.gear.json          the inventories as last read, shown when the file can't be read
//   user_files/sheets/<id>.gear.waiting.json  changes that are not in the spreadsheet yet
//   user_files/sheets/<id>.gear.sent.json     those that are, until the page has noted it in the project's log
//
// API (/api/sheets/<rest>):
//   GET  gear?sheet=            → { sheet, title, at, ours, tabs: [{ gid, name, lines }] (flexlib readGearTab), waiting, held, check, sent, hold, copies }
//                                 and for an older copy { old: true, error, code }. ours: its FLEX ID column is there
//   POST gear-change {sheet, list: [{ from: { inv, log, upto }, gid, make: { name, cave, where }, was, now }]}: kept on disk first, then saved
//                                 → as GET gear. gid: the tab; without one, the tab of that name, or a new one
//   POST gear-drop   {sheet, qid, again}  forgets a change that could not be sent, or tries it again → as GET gear
//
// gid: a number made from the tab's name. (The number a workbook gives its tabs is no use: other programs count them anew when they save.)
// Counts are added to, not replaced: "took 2" is taken from what the spreadsheet says at that moment. So each line FLEX
// touches keeps marks of the last changes in it (hidden column FLEX ID): a change that two computers
// send is counted once. Nothing is ever deleted: an item that is gone stays with 0.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FL = require('./viewer_build/libs/flexlib.js');
const COLS = [['recent', 'Recently added'], ['notes', 'Notes'], ['id', 'FLEX ID']];
const HEAD = ['Item', 'Qty', 'Cave', 'Where', 'Owner', 'Condition', 'First left', 'Last changed', 'Checked', 'By', 'Notes'];
const SPARE = /^new inventory( \d+)?$/i;

const lower = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const gidOf = name => crypto.createHash('sha1').update(lower(name)).digest().readUInt32BE(0);
/** A name a tab can have. */
const tabName = n => (n.replace(/[[\]:*?/\\]/g, '-').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Inventory');

module.exports = function gear({ CACHE, ID_RE, CHECK_MS, RETRY_MS, bad, readJson, writeJson, forget, inTurn, addColumns, tidy, today, whereIs, withBook, still, last, beside }) {
  const file = (id, what) => path.join(CACHE, `${id}.gear${what}.json`);
  const list = f => { const w = readJson(f); return Array.isArray(w) ? w : []; };
  const waiting = id => list(file(id, '.waiting')), saveWaiting = (id, w) => (w.length ? writeJson(file(id, '.waiting'), w) : forget(file(id, '.waiting')));
  const noted = c => Object.assign({ gid: c.gid }, c.from);
  const saveSent = (id, c) => writeJson(file(id, '.sent'), list(file(id, '.sent')).concat(noted(c)).slice(-500));

  // ── Reading ──────────────────────────────────────────────────────────────
  /** Every tab that is an inventory: { S, tabs: [{ S, tab, gid, L }] }. Hidden ones only if they are spares. */
  function open(S) {
    const tabs = S.book.tabs.filter(t => !t.hidden || SPARE.test(t.name.trim())).map(tab => ({ S, tab, gid: gidOf(tab.name), L: FL.readGearTab(tab.rows) })).filter(t => t.L);
    if (!tabs.length) throw bad('No inventory in that file. FLEX looks for tabs with a line of headings with Item and Qty', 'sheet');
    return { S, tabs };
  }
  const spare = t => SPARE.test(t.tab.name.trim()) && !t.L.lines.length;
  const answer = (id, S, B) => ({ sheet: id, title: S.title, at: new Date().toISOString(), ours: B.tabs.some(t => t.L.cols.id !== undefined), tabs: B.tabs.filter(t => !t.tab.hidden && !spare(t)).map(t => ({ gid: t.gid, name: t.tab.name, lines: t.L.lines })) });
  const withWaiting = o => {
    const w = waiting(o.sheet);
    return Object.assign({}, o, { waiting: w.filter(c => c.state !== 'check'), held: w.map(c => c.from), check: w.filter(c => c.state === 'check').map(noted), sent: list(file(o.sheet, '.sent')) });
  };
  const running = new Map();
  async function read(id, q = {}) {
    const f = whereIs(id, q), key = id + '.gear', same = still(key, f, waiting(id).some(c => c.state !== 'stuck'));
    if (same) return beside(f, withWaiting(same));
    if (running.has(id)) return running.get(id);
    const go = (async () => {
      let o, hold = '';
      try {
        const r = await inTurn(id, () => flush(id, f)); hold = r.hold;
        o = answer(id, r.S, r.B); writeJson(file(id, ''), o); last.set(key, { f, mark: r.S.mark, o });
      } catch (e) {
        if (!/^(missing|sheet|busy)$/.test(e.code || '')) throw e;
        o = Object.assign({ sheet: id, tabs: [] }, readJson(file(id, '')), { old: true, error: e.message, code: e.code });
        last.delete(key);
      }
      return beside(f, Object.assign(withWaiting(o), hold ? { hold } : {}));
    })();
    running.set(id, go);
    try { return await go; } finally { running.delete(id); }
  }

  // ── Sending ──────────────────────────────────────────────────────────────
  const text = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
  function entry(e) {
    if (!e) return null;
    if (!FL.INV.actions.includes(e.action) || !/^\d{4}(-\d\d){0,2}$/.test(e.dk || '')) throw bad('not an entry of an inventory');
    return { action: e.action, all: !!e.all, dk: e.dk, by: text(e.by || e.who, 80), text: text(e.text, 300), items: FL.invItems(e.items).slice(0, 500) };
  }
  function keep(id, o) {
    const w = waiting(id), f = o.from || {}, ok = v => /^[A-Za-z0-9_.-]{1,80}$/.test(v || '');
    if (!ok(f.inv) || !Array.isArray(f.upto) || !f.upto.length || f.upto.length > 500 || (f.log && !ok(f.log))) throw bad('not an inventory of the project');
    if (w.some(c => c.from.inv === f.inv && c.from.log === (f.log || ''))) return;               // already on its way
    const c = { qid: crypto.randomBytes(8).toString('hex'), t: new Date().toISOString(), state: 'waiting', from: { inv: f.inv, log: f.log || '', upto: f.upto.map(x => text(x, 80)) }, was: entry(o.was), now: entry(o.now) };
    if (Number.isInteger(o.gid)) c.gid = o.gid;
    c.make = { name: FL.invName((o.make || {}).name) || 'Inventory', cave: text((o.make || {}).cave, 120), where: text((o.make || {}).where, 120) };
    w.push(c); saveWaiting(id, w);
  }
  /** The tab a change is for; none of that name yet: a spare "New inventory" tab gets the name (a hidden one first, so people keep theirs), or a new tab. */
  function tabFor(B, c) {
    if (c.gid !== undefined) {
      const t = B.tabs.find(x => x.gid === c.gid);
      if (!t) throw bad('That inventory’s tab is not in the spreadsheet any more, or it has another name now', 'line');
      return t;
    }
    const name = tabName(c.make.name), book = B.S.book, named = () => B.tabs.find(x => lower(x.tab.name) === lower(name));
    if (!named()) {
      if (book.names().some(n => lower(n) === lower(name))) throw bad(`The spreadsheet has a tab “${name}” that is not an inventory, or is hidden`, 'line');
      const s = B.tabs.filter(spare).sort((a, b) => !!b.tab.hidden - !!a.tab.hidden)[0], like = B.tabs.find(x => !x.tab.hidden);
      if (s) { relabel(book, s.tab.name, name); book.rename(s.tab, name); } else book.addTab(name, like && { t: like.tab, head: like.L.head }, HEAD);
      B.tabs = open(B.S).tabs;
    }
    const t = named();
    c.gid = t.gid; c.byName = true;
    return t;
  }
  /** Where another tab has "Gear: New inventory" above that tab's lines, the new name. */
  const relabel = (book, was, name) => book.tabs.forEach(t => t.rows.forEach((r, y) => r.forEach((v, x) => { if (v === `Gear: ${was}` && !book.fixed(t, y + 1, x)) book.set(t, y + 1, x, `Gear: ${name}`); })));
  function sendOne(B, c) {
    const t = tabFor(B, c), book = B.S.book;
    if (!c.was && !c.now) return;                                                    // only the tab
    const mark = FL.gearMark(c.from.upto);
    if (t.L.lines.some(l => l.marks.includes(mark))) return;                         // in it already, by another computer or from before FLEX was closed
    addColumns(t, COLS);
    const L = t.L, lines = L.lines.map(l => Object.assign({}, l, { marks: l.marks.slice() })), before = new Map(L.lines.map(l => [l.row, l])), one = k => { const s = new Set(lines.map(l => l[k])); return s.size === 1 ? [...s][0] : ''; };
    const touched = FL.gearStep(lines, { was: c.was, now: c.now }, { cave: one('cave') || c.make.cave, where: lines.length ? one('where') : c.make.where, today: today() });
    let row = t.tab.rows.reduce((m, r, i) => (i >= L.head && ['item', 'qty', 'where', 'notes'].some(k => L.cols[k] !== undefined && String(r[L.cols[k]] === undefined ? '' : r[L.cols[k]]).trim()) ? i + 1 : m), L.head);
    const cells = [];
    touched.forEach(l => {
      const old = before.get(l.row) || {};
      if (!l.row) l.row = ++row;
      const put = (k, v) => { if (L.cols[k] !== undefined && v !== old[k] && !(v === '' && l.fresh)) cells.push([l.row, L.cols[k], v]); };
      ['first', 'changed', 'checked'].forEach(k => put(k, l[k]));
      if (l.fresh) { put('item', l.name); put('cave', l.cave); put('where', l.where); put('recent', l.recent); }
      if (l.fresh || l.q !== old.q) cells.push([l.row, L.cols.qty, l.q]);
      put('by', l.by); put('notes', l.notes);
      put('id', 'x:' + l.marks.concat(mark).slice(-FL.GEAR_MARKS).join(','));
    });
    // All of them, or (one is calculated, or protected) none.
    cells.forEach(([r, k]) => { const why = book.fixed(t.tab, r, k); if (why) throw bad(why, 'line'); });
    cells.forEach(([r, k, v]) => book.set(t.tab, r, k, v));
    t.L = FL.readGearTab(t.tab.rows);
    c.names = touched.map(l => l.name);
  }
  /** Put what is waiting in the workbook, oldest first. → { S, B, hold } (withBook): the workbook as it is then. */
  function flush(id, f) {
    if (!waiting(id).some(c => c.state !== 'stuck')) return withBook(id, f, open);
    return withBook(id, f, open, (S, B) => {
      let w = waiting(id);
      const done = [];
      w = w.filter(c => {
        if (c.state !== 'check') return true;
        const t = B.tabs.find(x => x.gid === c.gid), mark = FL.gearMark(c.from.upto);
        // A synced copy from somewhere else took the place of the file FLEX saved: the change goes in once more.
        const lost = t ? (c.names || []).length && !t.L.lines.some(l => l.marks.includes(mark)) : c.byName;
        if (lost && !c.again && Date.now() - c.sent < 864e5) { c.state = 'waiting'; c.again = true; if (c.byName) delete c.gid; return true; }
        if (Date.now() - c.sent < CHECK_MS) return true;
        done.push(c); return false;
      });
      for (const c of w) {
        if (c.state !== 'waiting') continue;
        try { sendOne(B, c); c.state = 'check'; c.sent = Date.now(); }
        catch (e) { if (e.code !== 'line') throw e; c.state = 'stuck'; c.why = e.message; }
      }
      if (S.book.changed) B.tabs.forEach(t => { if (t.L.cols.recent !== undefined && !t.tab.hidden) tidy(t); });
      return { B: S.book.changed ? open(S) : B, kept: () => { saveWaiting(id, w); done.forEach(c => saveSent(id, c)); } };
    });
  }
  const retry = setInterval(() => {
    let names = []; try { names = fs.readdirSync(CACHE); } catch (_) {}
    names.forEach(n => { const m = /^(.+)\.gear\.waiting\.json$/.exec(n); if (m && ID_RE.test(m[1]) && waiting(m[1]).some(c => c.state !== 'stuck')) read(m[1]).catch(e => console.warn('[gear]', e.message)); });
  }, RETRY_MS);
  if (retry.unref) retry.unref();

  async function change(o, drop) {
    const id = o.sheet;
    whereIs(id, o);
    if (drop) await inTurn(id, () => saveWaiting(id, waiting(id).filter(c => c.qid !== o.qid || (o.again && Object.assign(c, { state: 'waiting', why: undefined })))));
    else await inTurn(id, () => (Array.isArray(o.list) ? o.list : []).slice(0, 1000).forEach(x => keep(id, x)));
    while (running.has(id)) await running.get(id).catch(() => {});               // a read under way began before this change
    return read(id, o);
  }
  return { read, change, has: S => S.book.tabs.some(t => !t.hidden && FL.readGearTab(t.rows)) };
};
