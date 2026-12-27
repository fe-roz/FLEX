// FLEX project (the Inventory spreadsheet: a Google Sheet with one tab an inventory, shown among the project's inventories).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// The spreadsheet is the main copy of what is there: its counts are read from Google (google_gear.js on this computer) and
// never written into the project's log. What was left, taken and counted in FLEX, or on a phone, is an entry of the log as ever
// (with its photos); its counts are then put in the spreadsheet, at once or when Google can be reached. The rules are in
// flexlib.js ("Inventories kept in the project's Inventory spreadsheet"); inventory.js draws and edits.
// Where it is on the map: chosen by hand (inv.set), else the station most of its lines name under Where.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, choose, record, recordMany, dialog, toast, when } = X, { google, askApp, pick, caveOf, stationIn } = X.gs;
  const EVERY = 5 * 60000;
  const G = { id: null, pid: null, r: null, t: 0, busy: false };      // the open project's Inventory spreadsheet as last read
  const sheet = () => (pj.pid && pj.P.sheets && pj.P.sheets.gear) || null;
  const mine = () => { const s = sheet(); return s && G.id === s.id && G.pid === pj.pid ? G.r : null; };

  // ── What it says, as FLEX's inventories ────────────────────────────────────
  /** The station most lines name under Where ("At OG2", "Far End, PM29"), else their cave, else a place off the map. */
  function placeOf(tab, once) {
    const n = new Map(), cids = new Set();
    tab.lines.forEach(l => {
      const cid = l.cave ? once('c|' + l.cave, () => caveOf(l.cave)) : null;
      cids.add(cid);
      if (!cid || !l.where) return;
      const ps = once('p|' + cid, () => X.partsOf(cid));
      if (!ps.length) return;
      const st = stationIn(ps, l.where) || l.where.split(/[\s,;()]+/).filter(w => /\p{L}/u.test(w) && /\d/.test(w)).map(w => stationIn(ps, w)).find(Boolean);
      if (st) { const t = FL.T.station(cid, st); n.set(t, (n.get(t) || 0) + 1); }
    });
    const best = [...n].sort((a, b) => b[1] - a[1])[0], one = cids.size === 1 ? [...cids][0] : null;
    return best ? best[0] : one ? FL.T.cave(one) : FL.T.place(tab.name);
  }
  /** The log's records already in the counts, and which inventory a tab is (from the log, or what the server just did). */
  function known(r) {
    const s = sheet(), upto = new Set(), tabs = new Map(), done = (r.sent || []).concat(r.check || []);
    done.forEach(c => { c.upto.forEach(x => upto.add(x)); if (pj.P.inventories[c.inv]) tabs.set(c.gid, c.inv); });
    Object.values(pj.P.inventories).sort((a, b) => (a.id < b.id ? 1 : -1)).forEach(I => { if (I.gear && I.gear.id === s.id) tabs.set(I.gear.gid, I.id); });
    return { upto, tabs };
  }
  let kept = null;
  /** The spreadsheet's inventories, as flexlib replays the project's: { …, gear, noCounts, why }. */
  function list() {
    const s = sheet();
    if (!s) return [];
    const r = pj.at ? null : mine(), from = [r, pj.P, pj.at].concat(X.imps().map(i => i.parsed));
    if (kept && kept.from.length === from.length && kept.from.every((x, i) => x === from[i])) return kept.list;
    const memo = new Map(), once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); }, seen = new Set(), out = [];
    if (r) {
      const K = known(r);
      r.tabs.forEach(tab => {
        const id = K.tabs.get(tab.gid) || FL.gearInvId(s.id, tab.gid), rec = pj.P.inventories[id] || null;
        seen.add(id);
        const I = FL.gearRecord(rec, tab, s.id, new Set([...(rec ? rec.sent : []), ...K.upto]));
        if (!(rec && !rec.deleted && rec.byHand && rec.target)) { I.target = placeOf(tab, once); I.byHand = false; }
        out.push(I);
      });
    }
    // Known here, but there are no counts to show: not signed in on this computer, a past day, or its tab is gone.
    FL.liveInventories(pj.P).forEach(I => {
      if (!FL.inGear(pj.P, I) || seen.has(I.id)) return;
      if (r && !r.error && known(r).tabs.get(I.gear.gid) !== I.id) return;             // the tab of another one: its log goes there
      out.push(Object.assign({}, I, { contents: [], gone: [], checked: '', stale: false, noCounts: true, why: pj.at ? 'What was there then is not known: the counts are in the spreadsheet.' : r && !r.error ? 'Its tab is not in the spreadsheet any more, or hidden.' : 'Its counts are in the spreadsheet, which can’t be read now.' }));
    });
    kept = { from, list: out };
    return out;
  }
  const tabUrl = gid => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheet().id)}/edit` + (gid == null ? '' : '#gid=' + gid);
  const openTab = gid => window.open(tabUrl(gid), '_blank', 'noopener');

  // ── Reading ────────────────────────────────────────────────────────────────
  const redraw = () => { X.render(); X.refreshCard(); if (window._inventory) window._inventory.redraw(); if (window._info && window._info.changed) window._info.changed({ op: 'inv.set' }); };
  const sig = o => o && JSON.stringify([o.tabs, o.error, o.title, o.waiting, o.held]);
  function took(pid, id, r) { if (pj.pid !== pid || !sheet() || sheet().id !== id) return; const ch = sig(r) !== sig(G.r); Object.assign(G, { r, id, pid, t: Date.now() }); if (ch) redraw(); }
  async function read(byHand) {
    const s = sheet();
    if (!s || G.busy) return;
    const pid = pj.pid;
    if (G.id !== s.id || G.pid !== pid) Object.assign(G, { r: null, id: s.id, pid });
    G.busy = true; G.t = Date.now();
    if (byHand) X.render();
    let r;
    try { r = await google('gear?sheet=' + encodeURIComponent(s.id) + (byHand ? '&fresh=1' : '')); }
    catch (e) { r = Object.assign({ tabs: [] }, G.r, { old: true, error: e.message, code: e.code }); }
    G.busy = false;
    const now = sheet();
    if (pj.pid !== pid || !now || now.id !== s.id) { G.t = 0; return; }
    const changed = sig(r) !== sig(G.r);
    G.r = r;
    if (changed || byHand) redraw(); else if (stamp && stamp.isConnected) stamp.textContent = readAt();
  }
  setInterval(() => {
    if (!pj.ready || pj.at || document.hidden) return;
    const s = sheet();
    if (s && (G.id !== s.id || G.pid !== pj.pid || Date.now() - G.t > EVERY)) read(false);
    else if (s) sendOn().catch(e => console.warn('[gear]', e));
  }, 2000);

  // ── The log's entries, on to the spreadsheet ───────────────────────────────
  const G2 = { P: null, r: null, busy: false };
  /** What is not in the spreadsheet yet, and not on its way: as google_gear.js takes it. */
  function toSend() {
    const s = sheet(), r = mine();
    if (!s || !r) return [];
    const K = known(r), held = new Set((r.held || []).map(f => f.inv + '|' + f.log)), out = [], gids = new Map([...K.tabs].map(([g, i]) => [i, g]));
    const put = (I, gid, make, t) => { if (!held.has(I.id + '|' + t.log)) out.push(Object.assign({ from: { inv: I.id, log: t.log, upto: t.upto }, make, was: t.was || null, now: t.now || null }, gid === undefined ? {} : { gid })); };
    const todos = I => FL.gearTodos(I, new Set([...I.sent, ...K.upto])).filter(t => !t.none);
    const about = I => { const t = FL.parseTarget(I.target); return { name: I.name, cave: t.cave ? spelled(t.cave) : '', where: t.kind === 'station' ? t.name : t.kind === 'place' ? t.place : '' }; };
    const fresh = new Set(FL.gearNew(pj.P).map(I => I.id));
    Object.values(pj.P.inventories).forEach(I => {
      if (FL.inGear(pj.P, I) || gids.has(I.id)) todos(I).forEach(t => put(I, I.gear ? I.gear.gid : gids.get(I.id), about(I), t));
      else if (fresh.has(I.id)) { put(I, undefined, about(I), { log: '', upto: I.history.slice(0, 1) }); todos(I).forEach(t => put(I, undefined, about(I), t)); }
    });
    return out;
  }
  function spelled(cid) { const r = mine(), l = r && r.tabs.flatMap(t => t.lines).find(x => x.cave && caveOf(x.cave) === cid); return l ? l.cave : X.caveName(cid); }
  /** FLEX has not written in this spreadsheet yet: a person agrees to its columns first. */
  const firstTime = () => { const r = mine(); return !!(r && !r.ours && !(r.waiting || []).length); };
  const askFirst = async () => !!(await dialog({ title: 'The first change FLEX makes in this spreadsheet', text: `When FLEX changes a tab of “${sheet().name}” it adds two columns after the last one: Recently added, and a hidden one that keeps a change from being counted twice. It never deletes a line: what is gone stays with 0.`,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Add them and save', value: 'ok', primary: true }] }));
  /** Send them on, and note in the log what has arrived. byHand: a person asked, so the columns may be asked about. */
  async function sendOn(byHand) {
    const s = sheet(), pid = pj.pid, r0 = mine();
    if (!s || G2.busy || pj.readonly || pj.at || G.busy || !r0 || r0.error || !(byHand || X.who())) return;
    if (!byHand && G2.P === pj.P && G2.r === G.r) return;                              // nothing new since the last look
    G2.busy = true;
    try {
      G2.P = pj.P; G2.r = G.r;
      const there = (r0.sent || []).filter(f => { const I = pj.P.inventories[f.inv]; return I && f.upto.some(id => !I.sent.includes(id)); });
      if (there.length) {
        const ok = await recordMany(there.map(f => ({ op: 'inv.sheet', inv: f.inv, sheet: s.id, gid: f.gid, upto: f.upto })));
        if (ok && pj.pid === pid) X.refresh('inv.sheet');
        if (pj.pid !== pid) return;
        redraw();
      }
      const todo = toSend();
      if (!todo.length || (firstTime() && !(byHand && await askFirst()))) return;
      if (pj.pid !== pid) return;
      const r = await google('gear-change', { sheet: s.id, list: todo });
      took(pid, s.id, r);
      const w = r.waiting || [];
      if (byHand) toast(w.some(c => c.state === 'stuck') ? 'It could not be sent. See Inventories in ❓ Leads' : w.length ? 'Saved here. It goes to the spreadsheet when Google can be reached' : 'Saved in the spreadsheet');
      else if (!w.length) toast(`${todo.length} change${todo.length === 1 ? '' : 's'} to the gear went into the spreadsheet`);
    } finally { G2.busy = false; }
  }
  /** Record for one of the spreadsheet's inventories: the first time, which tab it is goes in the log too; then on to the spreadsheet. */
  async function recordFor(I, op, data) {
    const rec = pj.P.inventories[I.id], list = [];
    if (!rec || rec.orphan) list.push({ op: 'inv.set', inv: I.id, target: I.target, auto: true, gear: I.gear, fields: { name: I.name }, prev: null, base: [] });
    else if (rec.deleted) list.push({ op: 'inv.restore', inv: I.id, base: rec.heads.slice() });
    list.push(Object.assign({ op }, data));
    const ok = await recordMany(list);
    if (!ok) return null;
    X.refresh(op); redraw();
    if (op === 'inv.log') { G2.P = null; sendOn(true).catch(e => toast(e.message)); }
    return ok;
  }
  /** Put one of its inventories at a place on the map by hand (target null: back to where its lines say). */
  function place(I, target) {
    const rec = pj.P.inventories[I.id], has = rec && !rec.orphan;
    return recordFor(I, 'inv.set', Object.assign({ inv: I.id, target: target || I.target, auto: !target, gear: I.gear, fields: has ? {} : { name: I.name }, prev: has ? { target: rec.target } : null, base: has ? rec.heads.slice() : [] }));
  }
  /** For a phone's sync file: every inventory with its counts as they are now. */
  function forPhone() {
    const r = mine(), at = r && r.at;
    if (!at) return [];
    return list().filter(I => !I.noCounts).map(I => Object.assign(FL.invPayload(I, at), /^(station|feature|place)$/.test(FL.parseTarget(I.target).kind) ? {} : { target: FL.T.place(I.name) }));
  }
  /** Inventories kept in FLEX from before the spreadsheet: only when a person says so. */
  const older = () => { const go = new Set(FL.gearNew(pj.P).map(I => I.id)); return FL.liveInventories(pj.P).filter(I => !FL.inGear(pj.P, I) && FL.gearCouldGo(I) && !go.has(I.id)); };
  async function sendOlder(list0) {
    const names = new Set((mine().tabs || []).map(t => FL.invKey(t.name))), same = list0.filter(I => names.has(FL.invKey(I.name))), go = list0.filter(I => !same.includes(I));
    if (same.length) await dialog({ title: 'Already a tab of that name', text: `${same.map(I => `“${I.name}”`).join(', ')}: the spreadsheet has ${same.length === 1 ? 'a tab' : 'tabs'} of that name with counts of its own, so FLEX’s stays in FLEX. Rename one of the two to put it in.`, buttons: [{ label: 'OK', value: 'ok', primary: true }] });
    if (!go.length || !(await recordMany(go.map(I => ({ op: 'inv.sheet', inv: I.id, send: true, upto: [] }))))) return;
    X.refresh('inv.sheet'); await sendOn(true);
  }
  async function drop(c, again) {
    const s = sheet(), pid = pj.pid;
    if (!again && !(await record('inv.sheet', c.from.log || c.gid !== undefined ? { inv: c.from.inv, sheet: s.id, gid: c.gid, upto: c.from.upto } : { inv: c.from.inv, keep: true, upto: [] }))) return;      // or it would go again
    try { took(pid, s.id, await google('gear-drop', { sheet: s.id, qid: c.qid, again: !!again })); } catch (e) { toast(e.message); }
  }

  // ── In ❓ Leads › Inventories ────────────────────────────────────────────────
  async function connect(id) {
    const pid = pj.pid;
    if (!id && pj.readonly) { toast('This project is read-only now'); return; }
    let s; try { s = await google('status'); } catch (e) { toast(e.message); return; }
    if (!s.app && !(await askApp())) return;
    const got = await pick(id, 'Pick the Inventory spreadsheet');
    if (!got || pj.pid !== pid) return;
    if (!id) {
      const r = await google('gear?sheet=' + encodeURIComponent(got) + '&fresh=1').catch(e => ({ old: true, error: e.message }));
      if (r.old) { await dialog({ title: 'That spreadsheet can’t be used yet', text: r.error + '.' }); return; }
      if (pj.pid !== pid || !(await record('sheet.set', { kind: 'gear', sheet: got, name: r.title }))) return;
    }
    await read(true);
  }
  async function more() {
    const old = pj.readonly || !mine() || mine().error ? [] : older();
    const v = await choose('Inventory spreadsheet', '', [
      old.length && { label: `Put the ${old.length === 1 ? 'inventory' : old.length + ' inventories'} kept in FLEX into it`, sub: `From then on the spreadsheet is ${old.length === 1 ? 'its' : 'their'} main copy.`, value: 'old' },
      !pj.readonly && { label: 'Use another spreadsheet…', value: 'other' },
      !pj.readonly && { label: 'Take it away from the project', sub: 'For everyone in the project. The spreadsheet stays as it is.', value: 'rm' }].filter(Boolean));
    if (v === 'other') return connect();
    if (v === 'old') return sendOlder(old);
    if (v === 'rm' && await record('sheet.set', { kind: 'gear', removed: true })) { G.r = null; redraw(); }
    return undefined;
  }
  let stamp = null;
  const readAt = () => (G.r && G.r.at ? 'read ' + when(G.r.at) : '');
  const saysOf = c => { const e = c.now || c.was; return e ? `${FL.INV.labels[e.action]} ${e.items.map(i => `${i.qty} ${i.name}`).join(', ')} · ${e.dk}` : 'a new inventory'; };
  function row(box) {
    if (!pj.pid || pj.at) return;
    const s = sheet();
    if (!s) {
      if (!pj.readonly) box.appendChild(Object.assign(btn(['plus', 'Inventory spreadsheet…'], () => connect(), 'small'), { title: 'Show the gear of a Google Sheet here. What you leave, take or count in FLEX goes there.' })).dataset.f = 'gear-add';
      return;
    }
    const r = mine(), d = el('div', 'pj-sheet'); d.dataset.f = 'gear';
    stamp = el('div', 'pj-sub', G.busy || !r ? 'reading…' : readAt());
    d.append(el('div', 'pj-item-t', (r && r.title) || s.name || 'Inventory spreadsheet'), stamp);
    if (r && r.error) d.appendChild(el('div', 'pj-conflict', ['warn', r.error + (r.at ? '. These are the counts from the last time.' : '.')]));
    const w = (r && r.waiting) || [], n = w.filter(c => c.state !== 'stuck').length, own = r && !pj.readonly ? toSend().length : 0;
    if (n) d.appendChild(el('div', 'pj-sub', `${n} change${n === 1 ? '' : 's'} waiting to be sent`));
    w.filter(c => c.state === 'stuck').slice(0, 10).forEach(c => {
      const q = el('div', 'pj-conflict'), b = el('div', 'pj-row'); q.dataset.f = 'gear-stuck';
      b.append(btn('Try again', () => drop(c, true), 'small'), btn('Forget this change', () => drop(c), 'small'));
      q.append(el('div', '', ['warn', `Not sent: ${c.make.name}. ${c.why}.`]), el('div', 'pj-sub', saysOf(c)), b);
      d.appendChild(q);
    });
    if (own) {
      d.appendChild(el('div', 'pj-sub', `${own} change${own === 1 ? '' : 's'} from the project ${own === 1 ? 'is' : 'are'} not in it yet`));
      if (!r.error && firstTime()) d.appendChild(btn(own === 1 ? 'Put it in' : 'Put them in', () => sendOn(true).catch(e => toast(e.message)), 'small primary'));
    }
    const b = el('div', 'pj-row');
    if (r && /^(signin|access|app)$/.test(r.code || '')) b.appendChild(btn(r.code === 'app' ? 'Google app file…' : 'Sign in and pick it…', async () => { if (r.code !== 'app' || await askApp()) connect(s.id); }, 'small primary'));
    b.append(btn('Open', () => openTab(), 'small'), btn('Read again', () => read(true), 'small'), Object.assign(btn('⋯', more, 'small'), { title: 'Another spreadsheet, take it away' }));
    d.appendChild(b); box.appendChild(d);
  }

  window._pjGear = { list, row, place, recordFor, sendOn, forPhone, read, connect, openTab, toSend, sheet, state: G };
})();
