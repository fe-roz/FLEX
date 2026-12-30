/* FLEX Field: pins and private things. In the phone apps only (on() is false in a browser).
 *
 * A pin marks a station, a lead or an area label with a name tag that stays the same size at any zoom. It is always
 * private: no export and no sync file carries it, or its note.
 *
 * A private thing is a note, lead, area label, survey, station (a shot), rigging note, inventory, document or ridgewalking
 * mark whose entries are kept apart from the project's log, in the phone's key/value store. The log is what sync files are
 * made from, so nothing private can get into one by accident. The viewer replays both together (ffReplay), and the
 * exports replay the log alone (publicly) unless the user ticks "Include private".
 *
 *  - ffRecord asks isPrivate(): an entry is private when the user ticked the box, when it changes a private thing, or when
 *    it names one (a shot from a private station, a document tagged to a private lead).
 *  - share() turns entries into ordinary ones in the log, with whatever they need (the shots that lead to a station).
 *  - Surface points and tracks are not in the log; they carry `priv: true` themselves.
 *
 * Loaded by viewer.html before its own script. What it uses from the page (ffRecord, stationMap, el, …) is looked up
 * when it runs.
 */
window.MyThings = (function () {
  'use strict';

  const PINS = 'pins', CHUNK = 150000;            // Android keeps at most 200,000 characters under one key
  const PIN_GAP = 4, STEM = 16, STEM_MAX = 150;   // px
  const NEAR_LABEL_M = 1;                         // a label without an id is known again by its name and place

  let store = { n: 0, proj: [], docs: [] };       // n: the last entry number given out, never reused
  let pins = [];
  let things = new Set(), stations = new Set();   // what exists only here: ids, and "cave id|station name"
  let layer = null, drawn = [];                   // the tags on screen: { pin, box, tag: rect }

  const on = () => !!(window.FF_PHONE_APP || window.FF_MAP_ID);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const redraw = () => { requestRender(); wakeRender(); };

  // ── Keeping them on the phone ───────────────────────────────────────────────
  // A value is written in pieces under a new generation, then the key is pointed at it, so a write that is cut off
  // leaves the old value whole.
  const pieceKey = (key, gen, i) => `${key}|${gen}|${i}`;
  async function readKept(key, fallback) {
    const head = JSON.parse((await ffHost.kvRead(key)) || 'null');
    if (!head) return fallback;
    let text = '';
    for (let i = 0; i < head.pieces; i++) text += (await ffHost.kvRead(pieceKey(key, head.gen, i))) || '';
    return JSON.parse(text);
  }
  async function writeKept(key, value) {
    const put = async (k, v) => { if ((await ffHost.kvSet(k, v)) === false) throw new Error('not saved'); };
    const old = JSON.parse((await ffHost.kvRead(key)) || 'null'), gen = old && old.gen === 0 ? 1 : 0;
    const text = JSON.stringify(value), pieces = Math.ceil(text.length / CHUNK);
    for (let i = 0; i < pieces; i++) await put(pieceKey(key, gen, i), text.slice(i * CHUNK, (i + 1) * CHUNK));
    await put(key, JSON.stringify({ gen, pieces }));
    for (let i = 0; old && i < old.pieces; i++) await put(pieceKey(key, old.gen, i), '');
  }
  let saving = Promise.resolve();                 // one write at a time, in order
  function save(key, value) {
    const copy = JSON.parse(JSON.stringify(value));
    const done = saving.then(() => writeKept(key, copy)).then(() => true, () => { showToast('Could not save on this phone'); return false; });
    saving = done;
    return done;
  }
  const storeKey = () => 'private|' + ffPid;
  // What could not be read when the map opened is never written over: until it can be read again, new things go beside
  // it (under the key + BESIDE), and the two are put together then.
  const BESIDE = '|beside', unread = new Set();
  const saveKey = key => (unread.has(key) ? key + BESIDE : key);
  const saveStore = () => save(saveKey(storeKey()), store);
  const savePins = () => save(saveKey(PINS), pins);

  async function readTwice(key) {
    try { return await readKept(key, null); } catch (_) { await new Promise(done => setTimeout(done, 300)); return readKept(key, null); }
  }
  /** The value under a key. `join(value, beside)` puts what was kept beside it back; `fresh()` is a new, empty value. */
  async function loadKept(key, fresh, join) {
    unread.delete(key);
    let value;
    try { value = await readTwice(key); } catch (e) { console.error(key + ' not read', e); unread.add(key); }
    let beside = null;
    try { beside = await readTwice(key + BESIDE); } catch (e) { console.error(key + BESIDE + ' not read', e); }
    if (unread.has(key)) { showToast('Your pins or private things could not be read. They are still on this phone: open the map again'); return beside || fresh(); }
    if (!beside) return value || fresh();
    value = join(value || fresh(), beside);
    if (await save(key, value)) await save(key + BESIDE, null);
    return value;
  }

  async function load() {
    store = { n: 0, proj: [], docs: [] };
    if (!on()) return;
    await saving;
    try {
      // (entry ids are made from n: beside an unread store it starts far above any number given out before)
      if (ffPid) store = await loadKept(storeKey(), () => ({ n: unread.has(storeKey()) ? Date.now() : 0, proj: [], docs: [] }), (was, more) => {
        const known = new Set(was.proj.concat(was.docs).map(e => e.id)), added = list => list.filter(e => !known.has(e.id));
        return { n: Math.max(was.n, more.n), proj: was.proj.concat(added(more.proj)), docs: was.docs.concat(added(more.docs)) };
      });
    } catch (e) { console.error('private things not read', e); }
    try { pins = await loadKept(PINS, () => [], (was, more) => was.concat(more.filter(p => !was.some(q => q.id === p.id || (q.map === p.map && same(q, p)))))); } catch (e) { console.error('pins not read', e); }
    redraw();
  }

  // ── What is private ─────────────────────────────────────────────────────────
  /** The id of the thing an entry is about. */
  function subject(e) {
    if (/^shot\./.test(e.op)) return e.shotId || (e.shot && e.shot.id);
    if (/^survey\./.test(e.op)) return e.sid || (e.survey && e.survey.id);
    if (e.op === 'arealabel.set') return e.label;
    if (e.op === 'rmark.set') return e.mark;
    return e[e.op.split('.')[0]];                 // note, lead, rig, inv, doc
  }
  const isDoc = e => /^doc\./.test(e.op);
  const stationKey = (cave, name) => `${cave}|${String(name || '').trim()}`;

  /** Works out what exists only on this phone. `mine` is the replay with private things, `log` the one without. */
  function index(mine, log, logEntries) {
    forget();
    things = new Set(store.proj.concat(store.docs).map(subject).filter(Boolean).map(String));
    if (things.size) logEntries.forEach(e => things.delete(String(subject(e))));
    stations = new Set();
    const known = new Set();                      // stations others know: the map's, and those of shared shots
    if (!things.size || !stationMap.size) return;
    const names = sv => sv.shots.flatMap(s => [s.from, s.to]).concat(sv.gpsStart ? [sv.tie] : []);
    const caveOf = sv => ffCaveId(sv.cave || '');
    Object.values(log.surveys).forEach(sv => names(sv).forEach(n => known.add(stationKey(caveOf(sv), n))));
    ffBaseStations().forEach((_, key) => { const i = key.lastIndexOf('|'); known.add(stationKey(ffCaveId(key.slice(0, Math.max(0, i))), key.slice(i + 1))); });
    Object.values(mine.surveys).forEach(sv => {
      const whole = things.has(sv.id);
      names({ ...sv, shots: sv.shots.filter(s => whole || things.has(s.id)), gpsStart: whole && sv.gpsStart })
        .map(n => stationKey(caveOf(sv), n)).filter(k => !known.has(k) && !k.endsWith('|')).forEach(k => stations.add(k));
    });
  }
  const has = id => id != null && things.has(String(id));
  const isStation = (cave, name) => stations.has(stationKey(ffCaveId(cave || ''), name));

  /** The private things and stations an entry names, other than its own subject: { ids, stations }. */
  function names(e) {
    const text = JSON.stringify(e), own = String(subject(e)), found = { ids: new Set(), stations: new Set() };
    things.forEach(id => { if (id !== own && text.includes(id)) found.ids.add(id); });
    if (!stations.size) return found;
    const add = (cave, name) => { const k = stationKey(cave, name); if (stations.has(k)) found.stations.add(k); };
    stations.forEach(k => { const i = k.indexOf('|'); if (text.includes(JSON.stringify(`station:${k.slice(0, i)}:${k.slice(i + 1)}`).slice(1, -1) + '"')) found.stations.add(k); });
    const sv = e.sid != null ? ffP.surveys[e.sid] : null;
    if (sv) [e.shot, e.prev, e.patch].forEach(x => { if (x) [x.from, x.to, x.tie].forEach(n => add(ffCaveId(sv.cave || ''), n)); });
    if (e.survey) [e.survey.tie, ...(e.survey.shots || []).flatMap(s => [s.from, s.to])].forEach(n => add(ffCaveId(e.survey.cave || ''), n));
    const rig = e.rig != null && (e.target || (ffP.rigs[e.rig] || {}).target);
    if (rig) [e.fields, e.prev].forEach(f => { if (f && f.end) add(FL.parseTarget(rig).cave, f.end); });
    return found;
  }
  const hasPrivateShots = sid => store.proj.some(e => e.sid === sid && /^shot\./.test(e.op));

  /** Whether a change is to be kept on this phone. `asked`: the user ticked the box. */
  function isPrivate(op, data, asked) {
    if (asked) return true;
    if (!things.size) return false;
    const e = { ...data, op };
    if (has(subject(e)) || has(e.sid)) return true;
    if (op === 'survey.delete') return false;     // (its private shots are left out of what is logged: forLog)
    if (op === 'survey.set' && e.patch && e.patch.checked && hasPrivateShots(e.sid)) return true;      // what the check found may name a private station
    const n = names(e);
    return n.ids.size + n.stations.size > 0;
  }
  /** A change as the shared log may have it: nothing in it comes from a private entry. */
  function forLog(op, data) {
    if (!store.proj.length && !store.docs.length) return data;
    const d = { ...data }, byId = new Map(store.proj.concat(store.docs).map(e => [e.id, e]));
    const shared = ids => [].concat(ids || []).flatMap(id => (byId.has(id) ? shared(byId.get(id).base) : [id]));
    if (d.base) d.base = [...new Set(shared(d.base))];
    if (op === 'survey.delete' && ffShared().P.surveys[d.sid]) d.prev = ffClone(ffShared().P.surveys[d.sid]);
    return d;
  }
  /** Keeps a change on this phone → its entry. */
  function record(op, data, extra) {
    const seq = ++store.n, dev = 'pv' + ffDev;
    const entry = { t: ffNowIso(), who: ffWho() || 'FLEX Field', ...data, ...extra, op, id: `${dev}.${seq}`, dev, seq, priv: true };
    (isDoc(entry) ? store.docs : store.proj).push(entry);
    saveStore();
    return entry;
  }
  /** A deleted survey came back from the log, which knows nothing of its private shots: put them back too. */
  function restoreShots(sid) {
    const sv = ffP.surveys[sid];
    if (!sv) return;
    const last = new Map();
    store.proj.filter(e => e.sid === sid && /^shot\./.test(e.op)).forEach(e => last.set(subject(e), e.op === 'shot.delete' ? null : e.shot));
    last.forEach(shot => { if (shot && things.has(shot.id) && !sv.shots.some(s => s.id === shot.id)) ffRecord('shot.add', { sid, shot: ffClone(shot) }, { priv: true }); });
  }

  // ── The list of private things ──────────────────────────────────────────────
  // Notes on things the shared project keeps no notes for (a lead, a label…): they can't be shared.
  const NOTE_KINDS = { lead: 'a lead', arealabel: 'an area label', inv: 'an inventory', rig: 'a rigging note', fsurvey: 'a survey', rmark: 'a ridgewalking mark' };
  const onlyHere = n => !!n && String(n.target).split(':')[0] in NOTE_KINDS;
  function targetLabel(target) {
    const s = String(target), kind = s.split(':')[0], id = s.slice(kind.length + 1);
    if (!(kind in NOTE_KINDS)) return null;
    const label = kind === 'arealabel' && areaLabels.find(lb => labelId(lb) === id);
    const rec = kind === 'inv' ? (ffP.inventories || {})[id] : kind === 'fsurvey' ? ffP.surveys[id] : null;
    return label ? `“${label.text}”` : rec && rec.name ? `“${rec.name}”` : NOTE_KINDS[kind];
  }

  /** Every private thing: { ids, icon, text, sub, canShare }. */
  function list() {
    const out = [], add = (id, icon, text, sub, canShare = true) => out.push({ id, icon, text: text || '(no text)', sub, canShare });
    const mine = o => Object.values(o || {}).filter(x => has(x.id) && !x.deleted && !x.removed);
    const at = t => (t ? ' at ' + ffTargetLabel(t) : '');
    mine(ffP.notes).filter(n => n.text).forEach(n => add(n.id, '✏️', n.text, (onlyHere(n) ? 'note on ' : 'note at ') + ffTargetLabel(n.target), !onlyHere(n)));
    mine(ffP.leads).forEach(l => add(l.id, '❓', l.fields.desc || 'Lead', 'lead' + at(l.target)));
    mine(ffP.arealabels).forEach(a => add(a.id, '🏷', a.text, 'area label'));
    ffP.order.map(id => ffP.surveys[id]).filter(Boolean).forEach(sv => {
      if (has(sv.id)) add(sv.id, '📐', sv.name, `survey · ${plural(sv.shots.length, 'shot')}`);
      else sv.shots.filter(s => has(s.id)).forEach(s => add(s.id, '◎', s.to || s.from, `station in ${sv.name}`));
    });
    mine(ffP.rigs).forEach(r => add(r.id, '🪢', ffRigTitle(r.fields), 'rigging' + at(r.target)));
    Object.values(ffP.inventories || {}).filter(i => has(i.id) && !i.deleted).forEach(i => add(i.id, '📦', i.name || 'Inventory', 'inventory'));
    mine(ffD.docs).forEach(d => add(d.id, '📄', d.title, 'document'));
    mine(ffP.rmarks).forEach(m => add(m.id, '🏳', m.note || (FL.RMARK_LABELS || {})[m.kind] || 'Mark', 'ridgewalking mark'));
    field.points.filter(p => p.priv).forEach(p => out.push({ point: p, icon: '📍', text: p.name, sub: 'surface point', canShare: true }));
    field.tracks.filter(t => t.priv).forEach(t => out.push({ point: t, icon: '〰', text: t.name, sub: 'track', canShare: true }));
    return out;
  }
  const loggedCount = () => (on() ? list().filter(x => !x.point).length : 0);      // (surface points and tracks are in exports of their own)
  const markCount = () => (on() ? Object.values(ffP.rmarks || {}).filter(m => has(m.id) && !m.removed).length : 0);
  /** For the row in the Tools sheet. */
  function summary() {
    const p = placed().length, n = list().length;
    return p || n ? `${plural(p, 'pin')} · ${n} private` : 'what only this phone keeps';
  }

  // ── Sharing ─────────────────────────────────────────────────────────────────
  const ownerOf = e => (e.sid != null && has(e.sid) ? String(e.sid) : String(subject(e)));
  /** What has to be shared with these ids: everything their entries name, and so on. */
  function withNeeds(ids) {
    const all = store.proj.concat(store.docs), out = new Set(ids.map(String));
    const makers = new Map();                     // private station → the shots or survey it comes from
    all.forEach(e => [e.shot, ...((e.survey && e.survey.shots) || [])].filter(Boolean).forEach(s => {
      const sv = e.survey || ffP.surveys[e.sid];
      if (sv && s.to) { const k = stationKey(ffCaveId(sv.cave || ''), s.to); if (!makers.has(k)) makers.set(k, ownerOf(e)); }
    }));
    for (let size = -1; size !== out.size;) {
      size = out.size;
      all.filter(e => out.has(ownerOf(e))).forEach(e => {
        const n = names(e);
        n.ids.forEach(id => { const src = all.find(x => String(subject(x)) === id); if (src) out.add(ownerOf(src)); });
        n.stations.forEach(k => { if (makers.has(k)) out.add(makers.get(k)); });
      });
    }
    return out;
  }
  /** The entries to share. A private shot of a shared survey goes in once, as it is now: its earlier entries may be from
   *  before that survey was removed and brought back, and would add it again. */
  function asNow(entries, done) {
    const seen = new Set();
    return entries.map(e => {
      if (!/^shot\./.test(e.op) || has(e.sid)) return e;
      const id = String(subject(e)), sv = ffP.surveys[e.sid], shot = sv && sv.shots.find(s => s.id === id);
      if (seen.has(id) || !shot) { done.add(e.id); return null; }
      seen.add(id);
      return { t: e.t, who: e.who, op: 'shot.add', id: e.id, sid: e.sid, shot };
    }).filter(Boolean);
  }
  /** Moves the entries of these things into the shared log, in order, with new entry ids. true when all were saved. */
  async function share(ids) {
    const chosen = withNeeds(ids), moved = new Map(), done = new Set();
    for (const [where, scope, log] of [['proj', FL.projScope(ffPid), ffEntries.proj], ['docs', FL.DOCS, ffEntries.docs]]) {
      for (const e of asNow(store[where].filter(x => chosen.has(ownerOf(x))), done)) {
        const seq = (ffSeq[scope] || 0) + 1, id = `${ffDev}.${seq}`;
        let text = JSON.stringify({ ...e, priv: undefined });
        moved.forEach((now, was) => { text = text.split(JSON.stringify(was)).join(JSON.stringify(now)); });       // entries that build on, or undo, one moved before
        const entry = { ...JSON.parse(text), id, dev: ffDev, seq };
        let ok = false;
        try { ok = (await ffHost.append(scope, entry)) !== false; } catch (_) {}
        if (!ok) { showToast('Could not save on this phone: not shared'); return finishShare(done, false); }
        ffSeq[scope] = seq;
        log.push(entry); moved.set(e.id, id); done.add(e.id);
      }
    }
    return finishShare(done, true);
  }
  async function finishShare(done, ok) {
    ['proj', 'docs'].forEach(k => { store[k] = store[k].filter(e => !done.has(e.id)); });
    if (done.size) await saveStore();
    refresh();
    return ok;
  }
  const shareable = () => list().filter(x => x.canShare && x.id).map(x => x.id);

  /** Everything on screen that shows logged things, after many changed at once. */
  function refresh() {
    ffAfterLink();
    if (window.ViewerInv) ViewerInv.changed();
    if (window.RidgeMarks && RidgeMarks.active()) RidgeMarks.refresh();
    if (typeof leadsRender === 'function') leadsRender();
    fieldRebuild(); fieldRenderList();
    findIndexBuild();
    redraw();
  }

  // ── The box, and the question an export asks ────────────────────────────────
  function tickBox(text, detail) {
    const row = el('label', 'mt-box'), input = el('input'), words = el('span', '', text + ' ');
    input.type = 'checkbox'; 
    words.appendChild(el('small', '', '· ' + detail));
    row.append(input, words);
    // force(true): ticked for good, as what it hangs on is private; force(false): as the user had it.
    let chosen = false;
    input.addEventListener('change', () => { chosen = input.checked; });
    const force = is => { input.disabled = !!is; input.checked = is || chosen; };
    return { row, input, force, get checked() { return input.checked; } };
  }
  /** The quiet "Private" box for something new: { row, checked }. In a browser there is no row, and nothing is private. */
  function box(forced = false, detail = 'only on this phone', ticked = false) {
    if (!on()) return { row: null, checked: false, force() {} };
    const b = tickBox('Private', detail);
    if (ticked) b.input.checked = true;
    if (forced) b.force(true);
    return b;
  }
  const includeBox = n => tickBox('Include private', n);
  /** New pages become a document, once it is known whether it is private → true when added. A browser adds it at once, as
   *  ever. Until the question is answered the pages wait in the phone's store, and are asked about again when the map
   *  opens: a photo is only lost by pressing Discard. */
  const waitKey = () => 'pages-waiting|' + ffPid;
  const waiting = async () => JSON.parse((await ffHost.kvRead(waitKey())) || '[]');
  const setWaiting = async change => {
    try { await ffHost.kvSet(waitKey(), JSON.stringify(change(await waiting()))); } catch (e) { console.error('pages not kept', e); }
  };
  async function addDocument(data, forced) {
    if (!on()) { ffRecord('doc.add', data, null, 'docs'); return true; }
    const others = list => list.filter(w => w.data.doc !== data.doc);
    await setWaiting(list => others(list).concat({ data, forced: !!forced }));
    const tick = box(forced || isPrivate('doc.add', data)), n = plural(data.pages.length, 'page');
    const r = await ffDialog({ title: `Add ${n} as a new document?`, foot: tick.row, stay: true, buttons: [{ label: 'Discard', value: null, danger: true }, { label: 'Add', value: 'ok', primary: true }] });
    if (r) ffRecord('doc.add', data, { priv: tick.checked }, 'docs');
    await setWaiting(others);
    if (!r) await dropPictures(blobsOf(data.pages));
    return !!r;
  }
  /** Pages whose question was never answered (the app was closed over it): asked again. */
  async function askWaiting() {
    if (!on() || !ffPid) return;
    for (const w of await waiting()) {
      if (ffD.docs[w.data.doc]) await setWaiting(list => list.filter(x => x.data.doc !== w.data.doc));
      else if (await addDocument(w.data, w.forced)) { if (ffDocsOpen) ffRenderDocs(); ffRefreshCard(); }
    }
  }
  /** Before an export: { include } , or null to stop. Asks only when something private could go along. */
  async function askExport(title, n) {
    if (!on() || !n) return { include: false };
    const tick = includeBox(String(n));
    const r = await ffDialog({ title, foot: tick.row, buttons: [{ label: 'Cancel', value: null }, { label: 'Export', value: 'ok', primary: true }] });
    return r && { include: tick.checked };
  }
  const lock = id => (has(id) ? ' · 🔒 only on this phone' : '');

  // ── Private notes on anything ───────────────────────────────────────────────
  async function editNote(target, note) {
    const r = await ffDialog({ title: 'Private note', text: 'Only on this phone.', textarea: { value: note ? note.text : '', placeholder: 'What do you want to remember?' },
      buttons: [{ label: 'Cancel', value: null }, ...(note ? [{ label: 'Remove', value: 'rm', danger: true }] : []), { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    const text = r.button === 'rm' ? '' : r.value.trim();
    if (text === (note ? note.text : '')) return;
    if (!ffPid && !(await ffEnsureProject())) return;
    ffRecord('note.set', { note: note ? note.id : ffUid(), target, text, prev: note ? note.text : '', base: note ? note.heads : [] }, { priv: true });
  }
  /** The private notes on something, and a button to add one, for its card. null in a browser. */
  function notes(target, after) {
    if (!on() || !target) return null;
    const box = el('div', 'mt-notes'), edit = async n => { await editNote(target, n); if (after) after(); };
    (ffPid ? FL.notesOn(ffP, target) : []).filter(n => has(n.id)).forEach(n => {
      const d = noteEl(n.text, 'Private note · only on this phone');
      d.addEventListener('click', ev => { ev.stopPropagation(); edit(n); });
      box.appendChild(d);
    });
    const add = el('button', 'mt-link', '＋ Private note');
    add.addEventListener('click', ev => { ev.stopPropagation(); edit(null); });
    box.appendChild(add);
    return box;
  }
  function noteEl(text, sub) {
    const d = el('div', 'ff-note mt-note');
    d.append(el('div', 'ff-note-t', text), el('div', 'ff-note-m', sub));
    return d;
  }

  // ── Pins ────────────────────────────────────────────────────────────────────
  // A pin remembers names as well as ids, so it is found again on a newer map, or once the map has a project.
  const here = p => (p.pid && p.pid === ffPid) || p.map === MAP_KEY;
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  /** A label's id; one the map brought without any gets the id it would have in the log. */
  function labelId(lb) {
    if (lb.id) return String(lb.id);
    const at = areaLabelAt(new THREE.Vector3(...lb.xyz));
    return FL.areaLabelId('', { text: lb.text, n: at.lat * 1e5, e: at.lon * 1e5, v: at.h });
  }
  const pinOfStation = st => ({ kind: 'station', cave: st.cave || '', cid: ffStCave(st), name: st.name, key: st._key });
  const pinOfLead = (st, it) => ({ ...pinOfStation(st), kind: 'lead', lead: it.id || null, desc: it.fields.desc || '' });
  const pinOfLabel = lb => ({ kind: 'label', label: lb.id || null, text: lb.text, xyz: lb.xyz });

  function findStation(p) {
    const same = st => st.name === p.name && (p.cid ? ffStCave(st) === p.cid : (st.cave || '') === p.cave);
    const st = stationMap.get(p.key);
    if (st && (same(st) || (st.name === p.name && (st.cave || '') === p.cave))) return st;
    for (const s of stationMap.values()) if (same(s)) return s;
    return null;
  }
  const isLead = (p, it) => (p.lead && it.id ? p.lead === it.id : p.desc === (it.fields.desc || ''));
  const isLabel = (p, lb) => (p.label && lb.id ? p.label === lb.id
    : p.text === lb.text && Math.hypot(...p.xyz.map((v, i) => v - lb.xyz[i])) < NEAR_LABEL_M);
  /** What a pin is on, on this map: { pos, st, lead, label }, or null. */
  function resolve(p) {
    if (p.kind === 'label') {
      const lb = areaLabels.find(x => isLabel(p, x));
      return lb ? { label: lb, pos: new THREE.Vector3(...lb.xyz) } : null;
    }
    const st = findStation(p);
    return st && { st, pos: st.pos, lead: p.kind === 'lead' ? ffLeadsAt(st).find(it => isLead(p, it)) || null : null };
  }
  const same = (a, b) => a.kind === b.kind && (a.kind === 'label' ? isLabel(a, { id: b.label, text: b.text, xyz: b.xyz })
    : a.name === b.name && (a.cid && b.cid ? a.cid === b.cid : a.cave === b.cave) && (a.key === b.key || a.map !== b.map)
      && (a.kind !== 'lead' || isLead(a, { id: b.lead, fields: { desc: b.desc } })));
  const pinned = what => pins.find(p => here(p) && same(p, { ...what, map: MAP_KEY }));
  function pinText(p, at) {
    if (p.kind === 'label') return at && at.label ? at.label.text : p.text;
    const desc = at && at.lead ? at.lead.fields.desc : p.desc;
    return p.kind === 'lead' && desc ? `${p.name} · ${clip(desc, 22)}` : p.name || 'station';
  }

  // Resolving looks through the stations' leads, so it is done when something changed, not on every drawn frame.
  let places = null;
  const forget = () => { places = null; };
  const placed = () => places || (places = pins.filter(here).map(pin => ({ pin, at: resolve(pin) })));

  async function toggle(what, after) {
    const p = pinned(what);
    if (p && p.note) {
      const r = await ffDialog({ title: 'Unpin?', text: 'Your note on this pin is deleted too.', buttons: [{ label: 'Cancel', value: null }, { label: 'Unpin', value: 'ok', danger: true }] });
      if (!r) return;
    }
    if (p) pins = pins.filter(x => x !== p);
    else pins.push({ ...what, id: FL.uid(12), pid: ffPid || null, map: MAP_KEY, t: Date.now(), note: '' });
    savePins(); forget(); redraw();
    if (after) after();
  }
  async function editPinNote(p, after) {
    const r = await ffDialog({ title: 'Note on this pin', text: 'Pins and their notes never leave this phone.', textarea: { value: p.note, placeholder: 'What do you want to remember?' },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    p.note = r.value.trim();
    savePins();
    if (after) after();
  }
  function pinButton(what, after, small) {
    const is = !!pinned(what), b = el('button', 'fp-btn mt-pin' + (is ? ' on' : ''), is ? '📌 Pinned' : '📌 Pin');
    if (small) b.classList.add('small');
    b.addEventListener('click', ev => { ev.stopPropagation(); toggle(what, after); });
    return b;
  }
  /** A pin's own note, for the card of what is pinned. */
  function pinNote(what, after) {
    const p = pinned(what);
    if (!p) return null;
    const d = p.note ? noteEl(p.note, 'Pin note · only on this phone') : el('button', 'mt-link', '＋ Note on this pin');
    d.addEventListener('click', ev => { ev.stopPropagation(); editPinNote(p, after); });
    return d;
  }

  // ── The cards ───────────────────────────────────────────────────────────────
  /** Route and Pin at the top of an open card, and the pin's note first in it. */
  function cardTop(what, go, after) {
    const rows = document.getElementById('info-rows'), top = el('div', 'mt-top'), route = el('button', 'fp-btn', '🚩 Route');
    route.addEventListener('click', go);
    top.append(route, pinButton(what, after));
    const note = pinNote(what, after), chips = rows.querySelector('.st-chips');
    if (note) { if (chips) chips.after(note); else rows.prepend(note); }
    rows.prepend(top);
  }
  function stationCard(st) {
    if (!on() || !st.name) return;
    cardTop(pinOfStation(st), () => routeEndAt(st, null), () => selectStation(st));
  }
  function labelCard(sp, card) {
    if (!on()) return;
    const lb = sp.userData.label;
    const again = () => { const s = areaLabelGroup.children.find(x => isLabel(pinOfLabel(lb), x.userData.label)); if (s) areaLabelInfo(s); };
    cardTop(pinOfLabel(lb), () => { const near = nearestStation(sp.position); if (near) routeEndAt(near.st, { text: lb.text, d: near.d }); else showToast('This map has no survey to route along'); }, again);
    if (has(lb.id)) card.prepend(el('div', 'ff-note-m', '🔒 only on this phone'));
    const n = notes('arealabel:' + labelId(lb), again);
    if (n) card.appendChild(n);
  }
  /** On a lead's row in its station's card. */
  function leadRow(row, st, it) {
    if (!on()) return;
    const again = () => selectStation(st), what = pinOfLead(st, it);
    const line = el('div', 'mt-line');
    line.appendChild(pinButton(what, again, true));
    row.appendChild(line);
    const pn = pinNote(what, again), n = it.id && notes('lead:' + it.id, again);
    if (pn) row.appendChild(pn);
    if (n) row.appendChild(n);
  }

  // ── The tags on the map ─────────────────────────────────────────────────────
  /** Places the tags; called with every drawn frame. */
  function place() {
    if (!on() || (!pins.length && !drawn.length)) return;
    if (!layer) { layer = el('div'); layer.id = 'mt-layer'; document.body.appendChild(layer); }
    const at = placed().filter(x => x.at), rect = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3();
    while (layer.children.length > at.length) layer.lastChild.remove();
    while (layer.children.length < at.length) { const d = el('div', 'mt-tag'); d.append(el('b'), el('i'), el('u')); layer.appendChild(d); }
    const seen = at.map(({ pin, at: where }, i) => {
      const node = layer.children[i], text = '📌 ' + pinText(pin, where);
      if (node.firstChild.textContent !== text) { node.firstChild.textContent = text; node._w = 0; }
      v.copy(where.pos).project(camera);
      const x = rect.left + (v.x + 1) / 2 * rect.width, y = rect.top + (1 - v.y) / 2 * rect.height;
      const show = v.z <= 1 && x > rect.left - 40 && x < rect.right + 40 && y > rect.top - 10 && y < rect.bottom + 60;
      node.style.display = show ? '' : 'none';
      if (show && !node._w) { node._w = node.firstChild.offsetWidth; node._h = node.firstChild.offsetHeight; }
      return { pin, node, x, y, show };
    }).filter(s => s.show).sort((a, b) => b.y - a.y);
    // The lowest keeps its short stem; a tag that would cover another is lifted over it, or shows only its dot.
    drawn = [];
    seen.forEach(s => {
      const w = s.node._w, h = s.node._h, spot = stem => ({ left: s.x - w / 2, right: s.x + w / 2, top: s.y - stem - h, bottom: s.y - stem });
      let stem = STEM, hit;
      const clash = r => drawn.find(o => o.tag && r.left < o.tag.right + PIN_GAP && r.right > o.tag.left - PIN_GAP && r.top < o.tag.bottom + PIN_GAP && r.bottom > o.tag.top - PIN_GAP);
      while (stem <= STEM_MAX && (hit = clash(spot(stem)))) stem = s.y - hit.tag.top + PIN_GAP + 1;
      const named = stem <= STEM_MAX;
      s.node.classList.toggle('dot', !named);
      s.node.style.transform = `translate(${s.x}px, ${s.y}px)`;
      s.node.style.setProperty('--stem', (named ? stem : 0) + 'px');
      drawn.push({ pin: s.pin, x: s.x, y: s.y, tag: named ? spot(stem) : null });
    });
  }
  /** The pin under a tap (page pixels), or null. */
  function pinAt(x, y) {
    const inTag = o => o.tag && x >= o.tag.left - 4 && x <= o.tag.right + 4 && y >= o.tag.top - 4 && y <= o.tag.bottom + 4;
    const hit = drawn.find(inTag) || drawn.find(o => Math.hypot(o.x - x, o.y - y) < 12);
    return hit ? hit.pin : null;
  }
  function open(p, fly) {
    const at = resolve(p);
    if (!at) { showToast('That pin isn’t on this map'); return; }
    if (fly) flyToPoint(at.pos, at.label ? 80 : 25);
    if (at.st) { selectStation(at.st); return; }
    const sp = areaLabelSprite(at.label);
    if (sp) areaLabelInfo(sp);
  }

  // ── Routes to pins and labels ───────────────────────────────────────────────
  /** The station nearest a place that a route can start or end at: { st, d }. */
  function nearestStation(pos) {
    let best = null, d = Infinity;
    stationMap.forEach(st => { const q = st.pos.distanceTo(pos); if (q < d && routePickable(st)) { d = q; best = st; } });
    return best && { st: best, d };
  }
  const via = (text, near) => ({ st: near.st, via: { text, d: near.d } });
  function endOf(p) {
    const at = resolve(p);
    if (!at) return null;
    if (at.st && routePickable(at.st)) return { st: at.st, via: null };
    const near = nearestStation(at.pos);
    return near && via(pinText(p, at), near);
  }
  /** Pins, area labels and leads that match what is typed for a route's end (nothing typed: the pins and labels). */
  function routeHits(q, limit) {
    if (!on()) return [];
    const lc = q.trim().toLowerCase(), out = [], match = t => !lc || t.toLowerCase().includes(lc), taken = new Set();
    placed().forEach(({ pin, at }) => {
      const text = pinText(pin, at), end = at && match(text + ' ' + pin.note) && endOf(pin);
      if (!end) return;
      if (at.label) taken.add(at.label);
      out.push({ icon: '📌', text, sub: 'pin' + (end.via ? ' · ' + awayText(end) : ''), ...end });
    });
    for (const lb of areaLabels) {
      if (out.length >= limit) break;
      if ([...taken].some(x => areaLabelSame(x, lb)) || !match(String(lb.text))) continue;
      const near = nearestStation(new THREE.Vector3(...lb.xyz));
      if (near) out.push({ icon: '🏷', text: lb.text, sub: 'area label · ' + awayText(near), ...via(lb.text, near) });
    }
    return out.slice(0, limit);
  }
  const awayText = near => `${U.len(near.via ? near.via.d : near.d)} from ${near.st.name || 'a station'}`;
  /** What a tap picks as a route's end when it lands on a pin or an area label. */
  function routeTap(x, y) {
    if (!on()) return null;
    const p = pinAt(x, y);
    if (p) return endOf(p);
    const sp = areaLabelUnder(x, y), near = sp && nearestStation(sp.position);
    return near ? via(sp.userData.text, near) : null;
  }

  // ── Tools → Pins & private ──────────────────────────────────────────────────
  function openList() {
    ffOpenPanel();
    const panel = ffPanel(), body = panel.querySelector('.fp-body');
    panel.querySelector('.ff-ptitle').textContent = '📌 Pins & 🔒 private';
    body.textContent = '';
    const act = (label, fn) => { const b = el('button', 'fp-btn', label); b.addEventListener('click', async ev => { ev.stopPropagation(); await fn(); openList(); }); return b; };
    const heading = (text, n) => body.appendChild(el('div', 'fp-h', `${text} · ${n}`));
    const all = placed(), mine = list();
    heading('Pins', all.length);
    if (!all.length) body.appendChild(el('div', 'fp-note', 'Tap a station, lead or area label, then 📌 Pin.'));
    all.forEach(({ pin, at }) => {
      const kind = { station: 'station', lead: 'lead', label: 'area label' }[pin.kind];
      body.appendChild(fpRow('📌', pinText(pin, at), [kind, at ? '' : 'not on this map', pin.note].filter(Boolean).join(' · '),
        at ? () => { ffClosePanel(); open(pin, true); } : null, act('Unpin', () => toggle(pin))));
    });
    heading('Private', mine.length);
    if (!mine.length) body.appendChild(el('div', 'fp-note', 'Tick “Private” when you add something to keep it on this phone.'));
    mine.forEach(x => body.appendChild(fpRow(x.icon, x.text, '🔒 ' + x.sub, null, x.canShare ? act('Share', () => shareAsked(x)) : null)));
    if (all.length || mine.length) {
      const clear = act('Clear…', askClear);
      clear.classList.add('ff-danger');
      body.appendChild(clear);
    }
  }
  async function shareAsked(x) {
    const extra = x.point ? [] : [...withNeeds([x.id])].filter(id => id !== String(x.id)), names = list().filter(o => extra.includes(String(o.id))).map(o => o.text);
    const r = await ffDialog({ title: `Share “${clip(x.text, 40)}”?`, text: 'It goes into exports and sync files from now on, and can’t be made private again.' +
      (names.length ? ` It needs these, so they are shared too: ${names.join(', ')}.` : ''),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Share', value: 'ok', primary: true }] });
    if (!r) return;
    if (x.point) { delete x.point.priv; saveField(true); fieldRenderList(); } else if (!(await share([x.id]))) return;
    showToast('Shared');
  }
  async function askClear() {
    if (unread.size) { showToast('Not everything could be read: open the map again, then clear'); return; }
    const p = pins.filter(here).length, n = list().length;
    const what = await ffChoose('Clear what?', 'Anything shared, or from others, stays.', [
      ...(p ? [{ label: `📌 Unpin everything (${p})`, value: 'pins' }] : []),
      ...(n ? [{ label: `🔒 Delete all private things (${n})`, value: 'private' }] : []),
      ...(p && n ? [{ label: 'Both', value: 'both' }] : [])]);
    if (!what) return;
    const text = { pins: `${plural(p, 'pin')} and their notes`, private: plural(n, 'private thing'), both: `${plural(p, 'pin')} and ${plural(n, 'private thing')}` }[what];
    const r = await ffDialog({ title: `Delete ${text}?`, text: 'This can’t be undone.', buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', value: 'ok', danger: true }] });
    if (!r) return;
    if (what !== 'private') { pins = pins.filter(x => !here(x)); savePins(); forget(); }
    if (what !== 'pins') await clearPrivate();
    redraw();
    showToast('Cleared');
  }
  async function clearPrivate() {
    const pictures = blobsOf(store.proj.concat(store.docs));
    store = { n: store.n, proj: [], docs: [] };
    field.points = field.points.filter(p => !p.priv);
    field.tracks = field.tracks.filter(t => !t.priv || t === recTrack);
    saveField(true);
    await saveStore();
    await dropPictures(pictures);
    infoPanel.classList.remove('open'); clearStationHighlight();
    refresh();
  }
  /** Deletes stored pictures, but none that something else on this phone shows: a picture is stored once for all projects. */
  async function dropPictures(names) {
    if (!names.size) return;
    try {
      const kept = blobsOf([ffEntries.proj, ffDocsAll(), store.proj, store.docs, await waiting()]);
      for (const { id } of await ffHost.projects()) {
        if (id === ffPid) continue;
        const theirs = await readKept('private|' + id, null), beside = await readKept('private|' + id + BESIDE, null);
        blobsOf([await ffHost.read(FL.projScope(id)), theirs, beside, JSON.parse((await ffHost.kvRead('pages-waiting|' + id)) || '[]')]).forEach(name => kept.add(name));
      }
      for (const name of names) if (!kept.has(name)) await ffHost.dropBlob(name);
    } catch (e) { console.error('pictures not deleted', e); }      // not known who else shows them: they stay
  }
  /** The stored pictures that entries refer to, as "<hash>.<ext>". */
  function blobsOf(entries) {
    const out = new Set();
    const walk = o => { if (!o || typeof o !== 'object') return; if (typeof o.h === 'string' && /^[0-9a-f]{64}$/.test(o.h)) out.add(`${o.h}.${o.ext || 'jpg'}`); Object.values(o).forEach(walk); };
    entries.forEach(walk);
    return out;
  }

  const css = document.createElement('style');
  css.textContent = `
    .mt-box { display: flex; align-items: center; gap: 7px; margin: 8px 0 2px; font-size: 12px; opacity: .6; cursor: pointer; }
    .mt-box:has(input:checked) { opacity: .9; }
    .mt-box input { width: 16px; height: 16px; margin: 0; accent-color: #b57bff; flex: none; }
    .mt-box small { opacity: .65; font-size: 11px; }
    #info-rows .mt-top { position: absolute; top: 9px; right: 48px; display: flex; gap: 6px; }
    .mt-top .fp-btn { font-size: 13px; padding: 6px 10px; }
    #info-panel:has(.mt-top) #info-title { padding-right: 225px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-height: 30px; }
    .mt-pin.on { background: #b57bff; border-color: #fff; color: #14062b; font-weight: 700; }
    .mt-pin.small { font-size: 11px; padding: 4px 8px; }
    .mt-note { background: rgba(181,123,255,.12); border-left-color: #b57bff; margin: 4px 0; }
    .mt-link { background: none; border: none; color: #cfaeff; font: inherit; font-size: 12px; padding: 7px 0; cursor: pointer; text-align: left; }
    .mt-line { display: flex; gap: 6px; margin-top: 5px; }
    .mt-notes { display: flex; flex-direction: column; align-items: flex-start; }
    .mt-notes .mt-note { align-self: stretch; }
    #mt-layer { position: fixed; inset: 0; z-index: 4; pointer-events: none; overflow: hidden; }
    .mt-tag { position: absolute; left: 0; top: 0; --stem: 16px; }
    .mt-tag b { position: absolute; bottom: var(--stem); left: 0; transform: translateX(-50%); white-space: nowrap; font: 700 13px system-ui, sans-serif;
      background: #b57bff; color: #14062b; border: 2px solid #fff; border-radius: 9px; padding: 3px 8px; box-shadow: 0 2px 8px rgba(0,0,0,.6); }
    .mt-tag i { position: absolute; bottom: 0; left: -1.5px; width: 3px; height: var(--stem); background: #fff; }
    .mt-tag u { position: absolute; left: -7px; top: -7px; width: 10px; height: 10px; border-radius: 50%; background: #b57bff; border: 2px solid #fff; box-shadow: 0 0 0 4px rgba(181,123,255,.35); }
    .mt-tag.dot b, .mt-tag.dot i { display: none; }
  `;
  document.head.appendChild(css);

  return { on, load, index, isPrivate, forLog, record, restoreShots, entries: () => store, has, isStation, lock, list, loggedCount, markCount, summary, share, shareable,
    box, includeBox, askExport, addDocument, askWaiting, notes, editNote, targetLabel, stationCard, labelCard, leadRow, place, forget, pinAt, open, toggle, routeHits, routeTap, openList, clearPrivate, pins: () => pins };
})();
