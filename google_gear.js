// The Inventory spreadsheet: reading a project's gear from a Google Sheet (one tab an inventory, one line an item) and
// putting what was left, taken and counted in FLEX into it. Signing in and the requests to Google are google_sheets.js's.
// How a change works on the lines is flexlib's gearStep, the same for the page, which shows it before it is sent.
//
//   user_files/sheets/<id>.gear.json          the inventories as last read, shown when Google can't be reached
//   user_files/sheets/<id>.gear.waiting.json  changes that are not in the spreadsheet yet
//   user_files/sheets/<id>.gear.sent.json     those that are, until the page has noted it in the project's log
//
// API (/api/google/<rest>):
//   GET  gear?sheet=&fresh=     → { sheet, title, at, ours, tabs: [{ gid, name, lines }] (flexlib readGearTab), waiting, held, check, sent }
//                                 and for an older copy { old: true, error, code }. ours: FLEX has written in it before
//   POST gear-change {sheet, list: [{ from: { inv, log, upto }, gid, make: { name, cave, where }, was, now }]}: kept on disk first, then sent
//                                 → as GET gear. gid: the tab; without one, the tab of that name, or a new one
//   POST gear-drop   {sheet, qid, again}  forgets a change that could not be sent, or tries it again → as GET gear
//
// Counts are added to, not replaced: "took 2" is taken from what the spreadsheet says at that moment. So each line FLEX
// touches keeps marks of the last changes in it (hidden column FLEX ID): a change whose answer got lost, or that two computers
// send, is counted once. Nothing is ever deleted: an item that is gone stays with 0.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FL = require('./viewer_build/libs/flexlib.js');
const COLS = [['recent', 'Recently added'], ['notes', 'Notes'], ['id', 'FLEX ID']];
const HEAD = ['Item', 'Qty', 'Cave', 'Where', 'Owner', 'Condition', 'First left', 'Last changed', 'Checked', 'By', 'Notes'];
const SPARE = /^new inventory( \d+)?$/i;

module.exports = function gear({ SHEETS, CACHE, ID_RE, CHECK_MS, REUSE_MS, RETRY_MS, get, bad, readJson, writeJson, forget, inTurn, addColumns, tidy, quoted, letters, today, signedIn }) {
  const file = (id, what) => path.join(CACHE, `${id}.gear${what}.json`);
  const list = f => { const w = readJson(f); return Array.isArray(w) ? w : []; };
  const waiting = id => list(file(id, '.waiting')), saveWaiting = (id, w) => (w.length ? writeJson(file(id, '.waiting'), w) : forget(file(id, '.waiting')));
  const noted = c => Object.assign({ gid: c.gid }, c.from);
  const saveSent = (id, c) => writeJson(file(id, '.sent'), list(file(id, '.sent')).concat(noted(c)).slice(-500));
  const lower = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  // ── Reading ──────────────────────────────────────────────────────────────
  async function values(id, ranges, how) {
    const o = await get(`${SHEETS}/${id}/values:batchGet?${ranges.map(r => 'ranges=' + encodeURIComponent(r)).join('&')}&valueRenderOption=${how}&dateTimeRenderOption=SERIAL_NUMBER`);
    return ranges.map((_, i) => ((o.valueRanges || [])[i] || {}).values || []);
  }
  /** Every tab that is an inventory: { title, tabs: [{ tab, rows, L }] }. Hidden ones too: a spare may be among them. */
  async function open(id) {
    const o = await get(`${SHEETS}/${id}?fields=${encodeURIComponent('properties.title,sheets(properties(sheetId,title,hidden,sheetType,gridProperties),basicFilter,filterViews,tables(tableId,range))')}`);
    const all = (o.sheets || []).map(s => Object.assign({ s }, s.properties)), grid = all.filter(t => (!t.sheetType || t.sheetType === 'GRID') && (!t.hidden || SPARE.test(t.title))).slice(0, 100);
    const rows = grid.length ? await values(id, grid.map(t => quoted(t.title)), 'UNFORMATTED_VALUE') : [];
    const tabs = grid.map((tab, i) => ({ tab, rows: rows[i], L: FL.readGearTab(rows[i]) })).filter(t => t.L);
    if (!tabs.length) throw bad('No inventory in that spreadsheet. FLEX looks for tabs with a line of headings with Item and Qty', 'sheet');
    return { title: (o.properties || {}).title || 'Spreadsheet', tabs, names: all.map(t => t.title) };
  }
  const spare = t => SPARE.test(t.tab.title) && !t.L.lines.length;
  const answer = (id, B) => ({ sheet: id, title: B.title, at: new Date().toISOString(), ours: B.tabs.some(t => t.L.cols.id !== undefined), tabs: B.tabs.filter(t => !t.tab.hidden && !spare(t)).map(t => ({ gid: t.tab.sheetId, name: t.tab.title, lines: t.L.lines })) });
  const withWaiting = o => {
    const w = waiting(o.sheet);
    return Object.assign({}, o, { waiting: w.filter(c => c.state !== 'check'), held: w.map(c => c.from), check: w.filter(c => c.state === 'check').map(noted), sent: list(file(o.sheet, '.sent')) });
  };
  const running = new Map(), last = new Map();
  async function read(id, fresh) {
    const was = last.get(id);
    if (!fresh && was && Date.now() - was.t < REUSE_MS) return withWaiting(was.o);
    if (running.has(id)) return running.get(id);
    const go = (async () => {
      let o;
      try { o = answer(id, await inTurn(id, () => flush(id))); writeJson(file(id, ''), o); }
      catch (e) {
        if (!e.code || !/^(signin|access|app|sheet|offline)$/.test(e.code)) throw e;
        o = Object.assign({ sheet: id, tabs: [] }, readJson(file(id, '')), { old: true, error: e.message, code: e.code });
      }
      last.set(id, { t: Date.now(), o });
      return withWaiting(o);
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
  async function tabFor(id, B, c) {
    if (c.gid !== undefined) {
      const t = B.tabs.find(x => x.tab.sheetId === c.gid);
      if (!t) throw bad('That inventory’s tab is not in the spreadsheet any more, or hidden', 'line');
      return { B, t };
    }
    const named = X => X.tabs.find(x => lower(x.tab.title) === lower(c.make.name));
    let t = named(B);
    if (!t) {
      if (B.names.some(n => lower(n) === lower(c.make.name))) throw bad(`The spreadsheet has a tab “${c.make.name}” that is not an inventory, or is hidden`, 'line');
      const s = B.tabs.filter(spare).sort((a, b) => !!b.tab.hidden - !!a.tab.hidden)[0];
      if (s) await get(`${SHEETS}/${id}:batchUpdate`, { requests: [{ updateSheetProperties: { properties: { sheetId: s.tab.sheetId, title: c.make.name, hidden: false }, fields: 'title,hidden' } }] });
      else {
        const gid = crypto.randomInt(1e6, 2e9);
        await get(`${SHEETS}/${id}:batchUpdate`, { requests: [{ addSheet: { properties: { sheetId: gid, title: c.make.name, gridProperties: { frozenRowCount: 1 } } } },
          { updateCells: { start: { sheetId: gid, rowIndex: 0, columnIndex: 0 }, rows: [{ values: HEAD.map(h => ({ userEnteredValue: { stringValue: h } })) }], fields: 'userEnteredValue' } }] });
      }
      B = await open(id); t = named(B);
      if (!t) throw bad('Google did not make the new tab', 'line');
    }
    c.gid = t.tab.sheetId;
    return { B, t };
  }
  /** → the state it is in now: 'done', or 'check' (written; looked at once more, as two computers can write in the same second). */
  async function sendOne(id, B, c) {
    let { B: B1, t } = await tabFor(id, B, c);
    if (!c.was && !c.now) return 'done';                                             // only the tab
    const mark = FL.gearMark(c.from.upto);
    if (t.L.lines.some(l => l.marks.includes(mark))) return 'done';                  // sent before, the answer got lost, or by another computer
    if (COLS.some(([k]) => t.L.cols[k] === undefined)) { B1 = await addColumns(id, t, COLS, () => open(id)); t = B1.tabs.find(x => x.tab.sheetId === c.gid); }
    const L = t.L, before = new Map(L.lines.map(l => [l.row, Object.assign({}, l)])), one = k => { const s = new Set(L.lines.map(l => l[k])); return s.size === 1 ? [...s][0] : ''; };
    const touched = FL.gearStep(L.lines, { was: c.was, now: c.now }, { cave: one('cave') || c.make.cave, where: L.lines.length ? one('where') : c.make.where, today: today() });
    if (!touched.length) return 'done';
    let row = t.rows.reduce((m, r, i) => (['item', 'qty', 'where', 'notes'].some(k => L.cols[k] !== undefined && String((r || [])[L.cols[k]] == null ? '' : r[L.cols[k]]).trim()) ? i + 1 : m), L.head);
    const days = [], cells = [], tab = quoted(t.tab.title);
    touched.forEach(l => {
      const old = before.get(l.row) || {};
      if (!l.row) l.row = ++row;
      const put = (to, k, v) => { if (L.cols[k] !== undefined && v !== old[k] && !(v === '' && l.fresh)) to.push({ range: `${tab}!${letters(L.cols[k])}${l.row}`, values: [[v]] }); };
      ['first', 'changed', 'checked'].forEach(k => put(/^\d{4}-\d\d-\d\d$/.test(l[k]) ? days : cells, k, l[k]));
      if (l.fresh) { put(cells, 'item', l.name); put(cells, 'cave', l.cave); put(cells, 'where', l.where); put(cells, 'recent', l.recent); }
      if (l.fresh || l.q !== old.q) cells.push({ range: `${tab}!${letters(L.cols.qty)}${l.row}`, values: [[l.q]] });
      put(cells, 'by', l.by); put(cells, 'notes', l.notes);
      put(cells, 'id', 'x:' + l.marks.concat(mark).slice(-FL.GEAR_MARKS).join(','));
    });
    const have = (t.tab.gridProperties || {}).rowCount || 0;
    if (row > have) await get(`${SHEETS}/${id}:batchUpdate`, { requests: [{ appendDimension: { sheetId: c.gid, dimension: 'ROWS', length: row - have + 20 } }] });
    // A cell that is calculated is never overwritten.
    const at = days.concat(cells).map(d => d.range), now = await values(id, at, 'FORMULA');
    if (now.some(v => /^=/.test(String((v[0] || [])[0] == null ? '' : v[0][0])))) throw bad('That cell is calculated in the spreadsheet', 'line');
    // The days first, as days; then the counts and the marks, together or not at all.
    if (days.length) await get(`${SHEETS}/${id}/values:batchUpdate`, { valueInputOption: 'USER_ENTERED', data: days });
    await get(`${SHEETS}/${id}/values:batchUpdate`, { valueInputOption: 'RAW', data: cells });
    c.names = touched.map(l => l.name); c.sent = Date.now();
    return 'check';
  }
  /** Send what is waiting, oldest first; → the spreadsheet as it is then. Throws (nothing lost) when Google can't be reached. */
  async function flush(id) {
    let B = await open(id), w = waiting(id);
    if (!w.length) return B;
    const keepAll = () => saveWaiting(id, w), touched = new Set();
    w = w.filter(c => {
      if (c.state !== 'check' || Date.now() - c.sent < CHECK_MS) return true;
      const t = B.tabs.find(x => x.tab.sheetId === c.gid), mark = FL.gearMark(c.from.upto), here = t ? t.L.lines.filter(l => (c.names || []).some(n => lower(n) === lower(l.name))) : [];
      // Its mark is written over by another computer's: that one counted from before ours, so ours goes again.
      if (here.length && !t.L.lines.some(l => l.marks.includes(mark)) && here.some(l => l.marks.length)) { c.state = 'waiting'; return true; }
      saveSent(id, c); return false;
    });
    keepAll();
    for (const c of w.slice()) {
      if (c.state !== 'waiting') continue;
      try {
        c.state = await sendOne(id, B, c);
        touched.add(c.gid);
        if (c.state === 'done') { saveSent(id, c); w = w.filter(x => x !== c); }
        keepAll();
      } catch (e) {
        if (!/^(line|look|sheet)$/.test(e.code || '')) { keepAll(); throw e; }
        c.state = 'stuck'; c.why = e.message; keepAll();
      }
      B = await open(id);
    }
    for (const t of B.tabs) if (touched.has(t.tab.sheetId)) await tidy(id, t);
    return B;
  }
  const retry = setInterval(() => {
    let names = []; try { names = fs.readdirSync(CACHE); } catch (_) {}
    names.forEach(n => { const m = /^(.+)\.gear\.waiting\.json$/.exec(n); if (m && ID_RE.test(m[1]) && signedIn() && waiting(m[1]).some(c => c.state !== 'stuck')) read(m[1], true).catch(e => console.warn('[gear]', e.message)); });
  }, RETRY_MS);
  if (retry.unref) retry.unref();

  async function change(o, drop) {
    const id = o.sheet;
    if (drop) await inTurn(id, () => saveWaiting(id, waiting(id).filter(c => c.qid !== o.qid || (o.again && Object.assign(c, { state: 'waiting', why: undefined })))));
    else await inTurn(id, () => (Array.isArray(o.list) ? o.list : []).slice(0, 1000).forEach(x => keep(id, x)));
    while (running.has(id)) await running.get(id).catch(() => {});               // a read under way began before this change
    return read(id, true);
  }
  return { read, change, clear: () => last.clear() };
};
