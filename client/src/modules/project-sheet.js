// FLEX project (the Leads and Rigging spreadsheets: tabs of an Excel file in the project's folder, shown among the project's leads and rigging notes).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// Both work the same way (sheetList below, once for each; flexlib LISTS); what is said here of a lead goes for a rigging note.
// The list of the project's files is a third one (project-filelist.js): K.view and what follows it there are its own ways.
// The spreadsheet is the main copy of its leads: they are read from the file (sheet_files.js on this computer) when the
// project opens, every minute if it has changed, and with Read again, and are never written into the project's log. A lead is shown at
// the station its line names, once that cave is loaded. One changed here, or added at a station, goes to the spreadsheet
// (sheet_files.js "Sending changes"): at once, or when nobody has the file open in Excel; until then it shows as waiting.
// A lead found or changed on a phone comes in the project's log (project-inbox.js, a sync file) and is sent on from here
// (flexlib sheetOutbox). Once it is in the spreadsheet the log says so (lead.sheet), and the spreadsheet's line is shown.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, choose, record, recordMany, dialog, toast, when } = X;
  const render = (...a) => X.render(...a);
  const EVERY = 60000;                     // (the server looks only whether the file has changed)
  /** Ask this computer's FLEX (sheet_files.js). s: the project's spreadsheet { id, file }, or null. body: to change something. */
  async function ask(rest, s, body) {
    const at = s ? { sheet: s.id, project: pj.pid, file: s.file } : {}, q = body ? '' : new URLSearchParams(at).toString();
    const r = await fetch('/api/sheets/' + rest + (q ? (rest.includes('?') ? '&' : '?') + q : ''), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign(at, body)) } : undefined);
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(o.error || 'FLEX’s server did not answer'), { code: o.code });
    return o;
  }

  // ── Which cave and station a line means ────────────────────────────────────
  const plain = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const short = s => plain(s).replace(/ (cave|caves|pit)$/, '');
  /** The project's cave of that name (its other names count too); without "Cave" at the end only if just one fits. */
  function caveOf(name) {
    if (!plain(name)) return null;
    const all = FL.liveCaves(pj.P).map(c => [c.id, c.name]).concat(Object.entries(pj.P.aliases).filter(([, id]) => pj.P.caves[id] && !pj.P.caves[id].removed).map(([a, id]) => [id, a.replace(/\.[a-z]{2,4}$/i, '')]));
    const one = f => { const ids = new Set(all.filter(([, n]) => f(n) === f(name)).map(x => x[0])); return ids.size === 1 ? [...ids][0] : null; };
    return one(plain) || one(short);
  }
  const names = new WeakMap();             // a loaded file's stations: '=' + name, and name in small letters → { name, codes: the surveys it is in }
  function stationsByName(imp) {
    let m = names.get(imp.parsed);
    if (m) return m;
    m = new Map();
    const put = (name, survey) => ['=' + name, String(name).toLowerCase()].forEach(k => { const o = m.get(k) || { name, codes: new Set() }; o.codes.add(survey || ''); m.set(k, o); });
    (imp.parsed.stations || []).forEach(s => put(s.name, s.survey));
    (imp.parsed.segments || []).forEach(g => g.points.forEach(p => { if (p.name) put(p.name, g.survey); }));
    names.set(imp.parsed, m);
    return m;
  }
  /** The station a line names, in the cave's loaded files (parts); of two ("A1, A2") the first there is. null: none.
   *  A cave can have both "ABc1" and "ABC1": the name exactly as written comes first, then in other letter case. */
  function stationIn(parts, text) {
    const tries = [text].concat(text.split(/[,;]| and | to /i)).map(s => s.trim()).filter(Boolean).flatMap(s => ['=' + s, s.toLowerCase()]);
    for (const t of tries) for (const { imp, codes } of parts) { const o = stationsByName(imp).get(t); if (o && [...o.codes].some(c => codes.has(c))) return o.name; }
    return null;
  }

  const tidy = f => Object.fromEntries(Object.entries(f).filter(([, v]) => v != null));

  // ── The file ───────────────────────────────────────────────────────────────
  const KINDS = { leads: 'leads', rigging: 'rigging notes', gear: 'inventories', files: 'the list of files' };
  const nameOf = f => f.split('/').pop().replace(/\.xlsx$/i, '');
  /**
   * Which Excel file of the project's folder it is, noted in the project's log. was: the spreadsheet whose file is gone, picked anew:
   * it stays the same spreadsheet. A workbook often has several of the lists, so those are offered with it. → true when connected
   */
  async function connectFile(kind, was) {
    const pid = pj.pid, words = KINDS[kind];
    if (pj.readonly) { toast('This project is read-only now'); return false; }
    let list; try { list = (await ask('find?project=' + encodeURIComponent(pid))).files; } catch (e) { await dialog({ title: 'No Excel file to connect', text: e.message + '. Add a shared folder to the project first.' }); return false; }
    if (pj.pid !== pid) return false;
    const fit = list.filter(f => f.has.includes(kind)), odd = list.filter(f => f.error);
    if (!fit.length) {
      await dialog({ title: `No Excel file with ${words}`, text: `Put the project’s Excel file (.xlsx) in the project’s folder, at the top or one folder down, and try again. A Google Sheet has to be saved as Excel first: File › Download › Microsoft Excel.${odd.length ? ` Could not be read: ${odd.map(f => `${f.file} (${f.error})`).join(', ')}.` : ''}` });
      return false;
    }
    const file = fit.length === 1 ? fit[0] : await choose(`Which file has the ${words.replace(/^the /, '')}?`, '', fit.map(f => ({ label: nameOf(f.file), sub: f.file, value: f })));
    if (!file || pj.pid !== pid) return false;
    let kinds = was ? Object.keys(KINDS).filter(k => k === kind || (pj.P.sheets[k] && pj.P.sheets[k].id === was.id)) : [kind];
    const more = was ? [] : file.has.filter(k => k !== kind && !pj.P.sheets[k]);
    if (!was) {
      const v = await choose(`Use “${nameOf(file.file)}”?`, 'The spreadsheet is the main copy. What you change in FLEX is saved in that file.', [
        more.length && { label: 'Use everything in it', sub: [kind].concat(more).map(k => KINDS[k]).join(', '), value: 'all' }, { label: more.length ? `Only ${words}` : 'Use it', value: 'one' }].filter(Boolean));
      if (!v || pj.pid !== pid) return false;
      if (v === 'all') kinds = kinds.concat(more);
    }
    if (!(await recordMany(kinds.map(k => ({ op: 'sheet.set', kind: k, sheet: was ? was.id : file.sheet, file: file.file, name: nameOf(file.file) }))))) return false;
    X.refresh('sheet.set');
    return true;
  }
  /** Open it in Excel, or whatever opens such files here. older: the folder with the copies FLEX kept. */
  async function openFile(s, older) { try { await ask('open', s, older ? { older: true } : {}); } catch (e) { toast(e.message); } }
  /** What is wrong with it, for its box in a list. r: as last read. */
  function trouble(box, r, many) {
    if (r.error) box.appendChild(el('div', 'pj-conflict', ['warn', r.error + (r.at ? `. These are the ${many} from the last time.` : '.')]));
    if ((r.copies || []).length) { const d = el('div', 'pj-conflict', ['warn', `There is a second copy: ${r.copies.map(n => `“${n}”`).join(', ')}. Two people probably saved at once. Look what is different in it, put that in the main file, then delete the copy.`]); d.dataset.f = 'copies'; box.appendChild(d); }
  }

  // ── One of the two lists ───────────────────────────────────────────────────
  // K: flexlib LISTS, with the words for it. sheet* are what the lists and the window of a lead or a rigging note use.
  function sheetList(K) {
    const G = { id: null, pid: null, r: null, t: 0, busy: false };      // the open project's spreadsheet as last read
    const sheet = () => (pj.pid && pj.P.sheets && pj.P.sheets[K.kind]) || null;

    /** The spreadsheet's leads as FLEX lists them: { id, fields, active, target, sheet: the line, where, why }. why: no place on the map, and the reason. */
    let kept = null;                         // the last answer: asked for often (every station of a list), the same until something changes
    function sheetLeads() {
      const s = sheet();
      if (!s || pj.at || !G.r || G.id !== s.id || G.pid !== pj.pid) return [];        // a snapshot shows a past day: the spreadsheet is now
      const from = [G.r, pj.P].concat(X.imps().map(i => i.parsed));
      if (kept && kept.from.length === from.length && kept.from.every((x, i) => x === from[i])) return kept.list;
      const caves = new Map(), parts = new Map(), once = (m, k, f) => { if (!m.has(k)) m.set(k, f(k)); return m.get(k); };
      const list = K.view ? withWaiting(G.r).map(K.view) : withWaiting(G.r).map(L => {
        const cid = once(caves, L.cave, caveOf), ps = cid ? once(parts, cid, X.partsOf) : [], st = L.station && ps.length ? stationIn(ps, L.station) : null;
        const why = !L.cave ? 'no cave given' : !cid ? 'no cave of that name in this project' : !L.station ? 'no station given' : ps.length && !st ? 'no station of that name in the cave' : '';
        return { id: 'sheet-' + (L.id || L.row), own: L.id && pj.P[K.theirs][L.id] ? L.id : null, sheet: L, fields: L.fields, active: L.open, why,
          where: [L.station || L.area, L.cave].filter(Boolean).join(' · ') || 'No place given',
          target: !cid ? FL.T.project(pj.pid) : L.station ? FL.T.station(cid, st || L.station) : FL.T.cave(cid) };
      });
      kept = { from, list };
      return list;
    }
    /** The lines, with the changes made here that are not in the spreadsheet yet (L.waiting). */
    function withWaiting(r) {
      // A lead of the project's on its way there: FLEX's own is shown until the log says it is in the spreadsheet.
      const ours = id => { const L = id && K.own && pj.P[K.own][id]; return !!L && !L.deleted; };
      const out = (r.leads || []).filter(l => !ours(l.id));
      (r.waiting || []).forEach(c => {
        if (ours(c.id)) return;
        if (c.add) { if (!out.some(l => l.id === c.id)) out.push({ row: 0, id: c.id, cave: c.add.cave, station: c.add.station, area: '', scan: '', checked: '', fields: Object.assign(K.rig ? {} : { status: 'open' }, tidy(c.fields)), open: K.rig || FL.leadActive({ fields: c.fields }), waiting: c }); return; }
        const w = c.was, i = out.findIndex(l => (w.id ? l.id === w.id : l.row === w.row && l.cave === w.cave && l.station === w.station));
        if (i < 0) return;
        const fields = tidy(Object.assign({}, out[i].fields, c.fields));
        if (!K.rig && !fields.status) fields.status = 'open';
        out[i] = Object.assign({}, out[i], { fields, station: (c.station && (!out[i].station || out[i].station === w.station) ? c.station : out[i].station) || '', open: c.fields.status !== undefined ? FL.leadActive({ fields }) : out[i].open, waiting: c });
      });
      return out;
    }
    /** Where it is from, in a list. */
    const sheetSays = x => { const L = x.sheet; return (L.waiting ? (L.waiting.state === 'stuck' ? 'could not be sent to the spreadsheet' : 'waiting to be sent to the spreadsheet') : 'from the spreadsheet') + (L.recent ? ` · recently added: ${L.recent}` : ''); };
    const openLine = row => { if (row) toast(`It is line ${row}${G.r && G.r.tab ? ` of the tab “${G.r.tab}”` : ''}`); openFile(sheet()); };

    // ── Reading ────────────────────────────────────────────────────────────────
    const redraw = () => { render(); X.refreshCard(); X.drawLeads(); if (window._info && window._info.changed) window._info.changed({ op: K.op + '.set' }); };
    const sig = o => o && JSON.stringify([o.leads, o.error, o.title, o.waiting, o.hold, o.copies]);
    async function read(byHand) {
      const s = sheet();
      if (!s || G.busy) return;
      const pid = pj.pid;
      if (G.id !== s.id || G.pid !== pid) { G.r = null; G.id = s.id; G.pid = pid; }
      G.busy = true; G.t = Date.now();
      if (byHand) render();
      let r;
      try { r = await ask('leads?kind=' + K.kind, s); }
      catch (e) { r = Object.assign({ leads: [] }, G.r, { old: true, error: e.message, code: e.code }); }
      G.busy = false;
      const now = sheet();
      if (pj.pid !== pid || !now || now.id !== s.id) { G.t = 0; return; }                // another project or spreadsheet meanwhile: read that one at the next tick
      const changed = sig(r) !== sig(G.r);
      G.r = r;
      if (changed || byHand) redraw(); else if (stamp && stamp.isConnected) stamp.textContent = readAt();
    }
    setInterval(() => {
      if (!pj.ready || pj.at || document.hidden) return;
      const s = sheet();
      if (s && (G.id !== s.id || G.pid !== pj.pid || Date.now() - G.t > EVERY)) read(false);
      else if (s) sendOn().catch(e => console.warn('[sheet]', e));
    }, 2000);

    // ── Changing and adding ────────────────────────────────────────────────────
    /** FLEX has not written in this spreadsheet yet: a person agrees to its three columns first. */
    const firstTime = () => !!(G.r && G.r.cols && G.r.cols.id === undefined && !(G.r.waiting || []).length);
    async function askFirst() {
      const s = sheet();
      return !!(await dialog({ title: 'The first change FLEX makes in this spreadsheet', text: K.first ? K.first(s) : `FLEX adds three columns after the last one in “${s.name}”: Recently added, Notes, and a hidden one that tells it which line is which ${K.one}. It never deletes or moves a line.`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Add them and save', value: 'ok', primary: true }] }));
    }
    /** The cave as the spreadsheet spells it. */
    function spelled(cid) { const known = (G.r && G.r.leads || []).find(x => caveOf(x.cave) === cid); return known ? known.cave : X.caveName(cid); }
    /** Can this lead (none: a new one) be kept in the spreadsheet from here? */
    const sheetTakes = item => { const s = sheet(); return !!(s && !pj.at && !pj.readonly && (!item || item.sheet) && (item ? G.r && G.r.cols : true)); };
    /** Where the lead window (project-caves.js editLead) puts it: { P, record, caveName, … }. item: a lead of the spreadsheet, or null for a new one. */
    function sheetStore(item, cid) {
      const L = item && item.sheet, s = sheet(), pid = pj.pid;
      const about = el('div', 'pj-form'), line = (k, v) => { if (!v) return; const d = el('div', 'pj-f'); d.append(el('div', 'pj-f-l', k), el('div', 'pj-item-t', v)); about.appendChild(d); };
      if (item && item.why) about.appendChild(el('div', 'pj-conflict', ['warn', 'Not on the map: ' + item.why + '.']));
      if (L) { line('Area', L.area); line('Scan', L.scan); line('Checked', L.checked); line('Recently added', L.recent); line('Notes', L.notes); }
      return {
        P: pj.P, about, title: item ? K.At + item.where : null, text: !L ? `It goes into the spreadsheet “${s.name}”.` : L.row ? `From the spreadsheet, line ${L.row}.` : 'Waiting to be sent to the spreadsheet.',
        caveName: X.caveName, open: L && L.row ? () => openLine(L.row) : null,
        has: k => !(G.r && G.r.cols) || G.r.cols[k] !== undefined,
        async record(op, data) {
          if (op !== K.op + '.set') return record(op, data);                  // a new choice for one of the project's lists
          if (pj.pid !== pid) return null;
          if (firstTime() && !(await askFirst())) return null;
          const body = { kind: K.kind, who: X.who(), fields: data.fields };
          const at = FL.parseTarget(data.target), to = at.kind === 'station' ? at.name : '';
          if (L) Object.assign(body, data.prevTarget && to ? { station: to } : {}, { base: data.prev, was: { id: L.id, row: L.row, cave: L.cave, station: L.station, fields: item.fields } });
          else body.add = { cave: spelled(cid), station: to };
          let r;
          try { r = await ask('change', s, body); } catch (e) { toast('Could not save: ' + e.message); return null; }
          took(pid, s.id, r);
          const left = (r.waiting || []).length;
          toast(r.waiting.some(c => c.state === 'stuck') ? 'It could not be sent. See ' + (K.see || '❓ Leads') : left ? 'Saved here. It goes in the spreadsheet later' + (r.hold ? ': ' + r.hold.charAt(0).toLowerCase() + r.hold.slice(1) : '') : 'Saved in the spreadsheet');
          return r;
        },
      };
    }
    function took(pid, id, r) { if (pj.pid !== pid || !sheet() || sheet().id !== id) return; G.r = r; G.id = id; G.pid = pid; G.t = Date.now(); redraw(); }
    // ── The project's own leads, on to the spreadsheet ─────────────────────────
    const G2 = { P: null, r: null, busy: false };
    /** What the log has that is not in the spreadsheet, and not on its way. */
    function toSend() { const held = new Set((G.r && G.r.held) || []); if (K.toSend) return G.r && G.r.leads ? K.toSend(G.r).filter(o => !held.has(o.lead)) : []; return FL.sheetOutbox(pj.P, K).filter(o => !held.has(o.lead) && pj.P.caves[FL.parseTarget(o.target).cave]); }
    /** Send them on, and note in the log what has arrived. byHand: a person asked, so the three columns may be asked about. */
    async function sendOn(byHand) {
      const s = sheet(), pid = pj.pid;
      if (!s || G2.busy || pj.readonly || pj.at || G.busy || !G.r || G.r.error || !G.r.cols || G.id !== s.id || G.pid !== pid || !(byHand || X.who())) return;
      if (!byHand && G2.P === pj.P && G2.r === G.r) return;                              // nothing new since the last look
      G2.busy = true;
      try {
        G2.P = pj.P; G2.r = G.r;
        const there = K.arrived ? K.arrived(G.r.sent || []) : (G.r.sent || []).filter(f => { const L = pj.P[K.own][f.lead] || pj.P[K.theirs][f.lead]; return L && f.upto.some(id => L.history.includes(id) && !(L.sent || []).includes(id)); });
        if (there.length) {
          const ok = await (K.note ? K.note(there, s.id) : recordMany(there.map(f => ({ op: K.op + '.sheet', [K.op]: f.lead, upto: f.upto, sheet: s.id }))));
          if (ok && pj.pid === pid) X.refresh(K.op + '.sheet');
          if (pj.pid !== pid) return;
          redraw();
        }
        const list = toSend();
        if (!list.length || (firstTime() && !(byHand && await askFirst()))) return;
        if (pj.pid !== pid) return;
        const r = await ask('change', s, { kind: K.kind, list: list.map(o => {
          if (K.toSend) return { from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields, was: o.was, base: o.base, add: o.add };
          const t = FL.parseTarget(o.target), c = { from: { lead: o.lead, upto: o.upto }, who: o.who, fields: o.fields };
          return Object.assign(c, o.was ? Object.assign({ was: o.was, base: o.base }, o.station ? { station: o.station } : {}) : { add: { cave: spelled(t.cave), station: t.kind === 'station' ? t.name : '' } });
        }) });
        took(pid, s.id, r);
        const left = list.filter(o => (r.held || []).includes(o.lead) && (r.waiting || []).some(c => c.from && c.from.lead === o.lead)).length, n = list.length - left;
        if (n) toast(`${n} ${n === 1 ? K.one : K.many} from the project went into the spreadsheet`);
      } finally { G2.busy = false; }
    }
    /** The spreadsheet's open leads for a phone (and the rigging notes that name only a cave): in the map made for it, and in a sync file. */
    function forPhone() {
      const seen = new Set(), at = (G.r && G.r.at) || '';
      return { at, leads: sheetLeads().filter(x => x.active && (FL.parseTarget(x.target).kind === 'station' || (K.rig && FL.parseTarget(x.target).kind === 'cave'))).map(x => {
        const L = x.sheet;
        let id = L.id || 'h' + FL.sheetIdCell('', L.cave, `${L.station}|${JSON.stringify(L.fields)}`).slice(1);      // no ID yet: by what it says
        while (seen.has(id)) id += '_';
        seen.add(id);
        return { id: 'sheet-' + id, target: x.target, fields: x.fields, sheet: { id: L.id, row: L.row, cave: L.cave, station: L.station, at } };
      }) };
    }
    /** Leads kept in FLEX from before the spreadsheet: only when a person says so. */
    const older = () => (K.older ? K.older() : Object.values(pj.P[K.own]).filter(L => FL.couldGo(L) && !L.send && pj.P.caves[FL.parseTarget(L.target).cave] && !FL.sheetOutbox(pj.P, K).some(o => o.lead === L.id)));

    async function drop(c, again) {
      const s = sheet(), pid = pj.pid;
      if (!again && c.from && !(K.note ? await K.note([c.from], s.id) : await record(K.op + '.sheet', c.add ? { [K.op]: c.from.lead, upto: c.from.upto, keep: true } : { [K.op]: c.from.lead, upto: c.from.upto, sheet: s.id }))) return;      // or it would go again
      try { took(pid, s.id, await ask('drop', s, { kind: K.kind, qid: c.qid, again: !!again })); } catch (e) { toast(e.message); }
    }
    /** The changes that are not in the spreadsheet yet. */
    function waitingRows(box, r) {
      const w = r.waiting || [], n = w.filter(c => c.state !== 'stuck').length;
      if (n) box.appendChild(el('div', 'pj-sub', `${n} change${n === 1 ? '' : 's'} waiting to be saved in it${r.hold ? '. ' + r.hold : ''}.`));
      w.filter(c => c.state === 'stuck').slice(0, 10).forEach(c => {
        const d = el('div', 'pj-conflict'), p = c.add || c.was; d.dataset.f = 'stuck';
        d.append(el('div', '', ['warn', `Not sent: ${[p.station, p.cave].filter(Boolean).join(' · ')}. ${c.why}.`]),
          el('div', 'pj-sub', Object.keys(c.fields).map(k => `${(K.fields.find(f => f.k === k) || {}).label || k}: ${k === 'status' ? FL.statusLabel(c.fields[k]) : [].concat(c.fields[k] == null ? '(empty)' : c.fields[k]).join(', ')}`).join(' · ')));
        const b = el('div', 'pj-row'); b.append(btn('Try again', () => drop(c, true), 'small'), btn('Forget this change', () => drop(c), 'small')); d.appendChild(b);
        box.appendChild(d);
      });
    }

    // ── Connecting ─────────────────────────────────────────────────────────────
    async function connect(was) { if (await connectFile(K.kind, was)) { redraw(); await read(true); } }
    async function more() {
      const old = pj.readonly ? [] : older();
      const v = await choose(K.title || K.what + ' spreadsheet', '', [
        old.length && { label: `Put the ${old.length === 1 ? K.one : old.length + ' ' + K.many} kept in FLEX into it`, sub: `From then on the spreadsheet is ${old.length === 1 ? 'its' : 'their'} main copy.`, value: 'old' },
        { label: 'Older copies…', sub: 'The file as it was each time before FLEX saved in it.', value: 'older' },
        !pj.readonly && { label: 'Use another file…', value: 'other' },
        !pj.readonly && { label: 'Take it away from the project', sub: 'For everyone in the project. The spreadsheet stays as it is.', value: 'rm' }].filter(Boolean));
      if (v === 'older') return openFile(sheet(), true);
      if (v === 'other') return connect();
      if (v === 'old' && K.sendOlder) return K.sendOlder(old);
      if (v === 'old') { if (!(await recordMany(old.map(L => ({ op: K.op + '.sheet', [K.op]: L.id, send: true, upto: [] }))))) return undefined; X.refresh(K.op + '.sheet'); return sendOn(true); }
      if (v === 'rm') { if (await record('sheet.set', { kind: K.kind, removed: true })) { G.r = null; redraw(); } }
      return undefined;
    }

    // ── In ❓ Leads ─────────────────────────────────────────────────────────────
    let stamp = null;
    const readAt = () => (G.r && G.r.at ? 'read ' + when(G.r.at) : '');
    function sheetRow(box) {
      if (!pj.pid || pj.at) return;
      const s = sheet();
      if (!s) {
        if (!pj.readonly) box.appendChild(Object.assign(btn(['plus', (K.title || K.what + ' spreadsheet') + '…'], () => connect(), 'small'), { title: K.about || `Show the ${K.many} of an Excel file in the project’s folder here. What you change or add in FLEX goes there.` })).dataset.f = K.f + '-add';
        return;
      }
      const mine = G.id === s.id && G.pid === pj.pid ? G.r : null, r = el('div', 'pj-sheet'); r.dataset.f = K.f;
      const t = el('div', 'pj-item-t', (mine && mine.title) || s.name || K.what + ' spreadsheet');
      stamp = el('div', 'pj-sub', G.busy || !mine ? 'reading…' : readAt());
      r.append(t, stamp);
      if (mine) trouble(r, mine, K.many);
      if (mine && !mine.error && !mine.leads.length) r.appendChild(el('div', 'pj-sub', `No ${K.many} in it yet.`));
      if (mine) waitingRows(r, mine);
      const own = pj.readonly ? 0 : toSend().length;
      if (own) {
        r.appendChild(Object.assign(el('div', 'pj-sub', `${own} ${own === 1 ? K.one : K.many} from the project ${own === 1 ? 'is' : 'are'} not in it yet`), { title: K.view ? 'Files added since the list was connected, and tags given to them' : 'Found or changed on a phone, or chosen here' }));
        if (mine && !mine.error && firstTime()) r.appendChild(btn(own === 1 ? 'Put it in' : 'Put them in', () => sendOn(true).catch(e => toast(e.message)), 'small primary'));
      }
      const b = el('div', 'pj-row');
      if (mine && mine.code === 'missing' && !pj.readonly) b.appendChild(btn('Pick the file…', () => connect(s), 'small primary'));
      b.append(btn('Open', () => openLine(), 'small'), btn('Read again', () => read(true), 'small'), Object.assign(btn('⋯', more, 'small'), { title: 'Older copies, another file, take it away' }));
      r.appendChild(b); box.appendChild(r);
    }
    /** One lead of the spreadsheet: every field, and the way to its line. */
    async function sheetLead(x) {
      const L = x.sheet, body = el('div', 'pj-form'), line = (k, v) => { if (v == null || v === '' || (Array.isArray(v) && !v.length)) return; const d = el('div', 'pj-f'); d.append(el('div', 'pj-f-l', k), el('div', 'pj-item-t', Array.isArray(v) ? v.join(', ') : String(v))); body.appendChild(d); };
      if (x.why) body.appendChild(el('div', 'pj-conflict', ['warn', 'Not on the map: ' + x.why + '.']));
      line('Area', L.area);
      K.fields.forEach(f => line(f.label, f.k === 'status' ? FL.statusLabel(x.fields.status) : x.fields[f.k]));
      line('Scan', L.scan); line('Checked', L.checked); line('Recently added', L.recent); line('Notes', L.notes);
      const r = await dialog({ title: K.At + x.where, body, wide: true, text: `From the spreadsheet, line ${L.row}. Change it there.`,
        buttons: [{ label: 'Close', value: null }, { label: 'Open in the spreadsheet', value: 'go', primary: true }] });
      if (r) openLine(L.row);
    }

    return { K, forPhone, sendOn, toSend, took, askFirst, firstTime, sheet, openLine, sheetLeads, sheetLead, sheetRow, sheetTakes, sheetStore, sheetSays, read, connect, state: G };
  }

  const st = document.createElement('style');
  st.textContent = `.pj-sheet { padding: 6px 8px; margin: 4px 0; border: 1px solid rgba(255,255,255,.15); border-radius: 7px; }`;
  document.head.appendChild(st);

  X.gs = { ask, connectFile, openFile, trouble, caveOf, stationIn, sheetList };      // for the Inventory spreadsheet (project-gear.js) and the list of files (project-filelist.js)
  const leads = sheetList(Object.assign({ what: 'Leads', one: 'lead', many: 'leads', At: 'Lead at ', f: 'sheet' }, FL.LISTS.leads));
  const rigs = sheetList(Object.assign({ rig: true, what: 'Rigging', one: 'rigging note', many: 'rigging notes', At: 'Rigging at ', f: 'rigsheet' }, FL.LISTS.rigging));
  X.sheets = { leads, rigging: rigs };
  const { forPhone, sheetLeads, sheetRow, sheetSays } = leads;
  Object.assign(X, { forPhone, sheetLeads, sheetRow, sheetSays });
  window._pjSheet = { forPhone, sendOn: leads.sendOn, leads: sheetLeads, open: x => X.editLead(null, x.where, x), read: leads.read, connect: leads.connect, state: leads.state };
  window._pjRigSheet = { sendOn: rigs.sendOn, lines: rigs.sheetLeads, read: rigs.read, connect: rigs.connect, state: rigs.state };
})();
