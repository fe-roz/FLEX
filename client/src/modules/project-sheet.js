// FLEX project (the Leads spreadsheet: a Google Sheet people fill in, shown among the project's leads. Read only).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// The spreadsheet is the main copy of its leads: they are read from Google (google_sheets.js on this computer) when the
// project opens, every few minutes and with Read again, and are never written into the project's log. A lead is shown at
// the station its line names, once that cave is loaded. Changing one happens in the spreadsheet.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, choose, record, dialog, toast, when } = X;
  const render = (...a) => X.render(...a);
  const EVERY = 5 * 60000;
  const G = { id: null, pid: null, r: null, t: 0, busy: false };      // the open project's spreadsheet as last read
  const sheet = () => (pj.pid && pj.P.sheets && pj.P.sheets.leads) || null;
  async function google(rest, body) {
    const r = await fetch('/api/google/' + rest, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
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
  const names = new WeakMap();             // a loaded file's stations: name in small letters → { name, codes: the surveys it is in }
  function stationsByName(imp) {
    let m = names.get(imp.parsed);
    if (m) return m;
    m = new Map();
    const put = (name, survey) => { const k = String(name).toLowerCase(), o = m.get(k) || { name, codes: new Set() }; o.codes.add(survey || ''); m.set(k, o); };
    (imp.parsed.stations || []).forEach(s => put(s.name, s.survey));
    (imp.parsed.segments || []).forEach(g => g.points.forEach(p => { if (p.name) put(p.name, g.survey); }));
    names.set(imp.parsed, m);
    return m;
  }
  /** The station a line names, in the cave's loaded files (parts); of two ("A1, A2") the first there is. null: none. */
  function stationIn(parts, text) {
    const tries = [text].concat(text.split(/[,;]| and | to /i)).map(s => s.trim().toLowerCase()).filter(Boolean);
    for (const t of tries) for (const { imp, codes } of parts) { const o = stationsByName(imp).get(t); if (o && [...o.codes].some(c => codes.has(c))) return o.name; }
    return null;
  }
  /** The spreadsheet's leads as FLEX lists them: { id, fields, active, target, sheet: the line, where, why }. why: no place on the map, and the reason. */
  let kept = null;                         // the last answer: asked for often (every station of a list), the same until something changes
  function sheetLeads() {
    const s = sheet();
    if (!s || pj.at || !G.r || G.id !== s.id || G.pid !== pj.pid) return [];        // a snapshot shows a past day: the spreadsheet is now
    const from = [G.r, pj.P].concat(X.imps().map(i => i.parsed));
    if (kept && kept.from.length === from.length && kept.from.every((x, i) => x === from[i])) return kept.list;
    const caves = new Map(), parts = new Map(), once = (m, k, f) => { if (!m.has(k)) m.set(k, f(k)); return m.get(k); };
    const list = (G.r.leads || []).map(L => {
      const cid = once(caves, L.cave, caveOf), ps = cid ? once(parts, cid, X.partsOf) : [], st = L.station && ps.length ? stationIn(ps, L.station) : null;
      const why = !L.cave ? 'no cave given' : !cid ? 'no cave of that name in this project' : !L.station ? 'no station given' : ps.length && !st ? 'no station of that name in the cave' : '';
      return { id: 'sheet-' + L.row, sheet: L, fields: L.fields, active: L.open, why,
        where: [L.station || L.area, L.cave].filter(Boolean).join(' · ') || 'No place given',
        target: !cid ? FL.T.project(pj.pid) : L.station ? FL.T.station(cid, st || L.station) : FL.T.cave(cid) };
    });
    kept = { from, list };
    return list;
  }
  const lineUrl = row => { const s = sheet(); return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(s.id)}/edit` + (G.r && G.r.gid != null ? `#gid=${G.r.gid}` + (row ? `&range=${row}:${row}` : '') : ''); };
  const openLine = row => window.open(lineUrl(row), '_blank', 'noopener');

  // ── Reading ────────────────────────────────────────────────────────────────
  const redraw = () => { render(); X.refreshCard(); X.drawLeads(); if (window._info && window._info.changed) window._info.changed({ op: 'lead.set' }); };
  async function read(byHand) {
    const s = sheet();
    if (!s || G.busy) return;
    const pid = pj.pid;
    if (G.id !== s.id || G.pid !== pid) { G.r = null; G.id = s.id; G.pid = pid; }
    G.busy = true; G.t = Date.now();
    if (byHand) render();
    let r;
    try { r = await google('leads?sheet=' + encodeURIComponent(s.id) + (byHand ? '&fresh=1' : '')); }
    catch (e) { r = Object.assign({ leads: [] }, G.r, { old: true, error: e.message, code: e.code }); }
    G.busy = false;
    const now = sheet();
    if (pj.pid !== pid || !now || now.id !== s.id) { G.t = 0; return; }                // another project or spreadsheet meanwhile: read that one at the next tick
    const same = o => o && JSON.stringify([o.leads, o.error, o.title]);
    const changed = same(r) !== same(G.r);
    G.r = r;
    if (changed || byHand) redraw(); else if (stamp && stamp.isConnected) stamp.textContent = readAt();
  }
  setInterval(() => {
    if (!pj.ready || pj.at || document.hidden) return;
    const s = sheet();
    if (s && (G.id !== s.id || G.pid !== pj.pid || Date.now() - G.t > EVERY)) read(false);
  }, 2000);

  // ── Connecting ─────────────────────────────────────────────────────────────
  /** The Google app's file, once per computer. */
  async function askApp() {
    const body = el('div', 'pj-form'), f = el('input'); f.type = 'file'; f.accept = '.json,application/json'; f.dataset.f = 'googleapp';
    const how = el('a', '', 'How to get this file'); how.href = 'help.html#leadsheet'; how.target = '_blank'; how.style.color = '#8ec5ff';
    const err = el('div', 'pjs-err'); err.setAttribute('role', 'alert');
    body.append(f, how, err);
    for (;;) {
      const r = await dialog({ title: 'Google sign-in, once on this computer', body, buttons: [{ label: 'Cancel', value: null }, { label: 'Use this file', value: 'ok', primary: true }],
        text: 'Choose FLEX’s Google app file. One person in the group makes it, and everyone else gets it from them. It stays on this computer.' });
      if (!r) return false;
      const file = f.files && f.files[0];
      if (!file) { err.textContent = 'Choose the file first.'; continue; }
      try { await google('app', { text: await file.text() }); return true; } catch (e) { err.textContent = e.message; }
    }
  }
  /** Google's page in a new tab. id: only that spreadsheet is offered. → the picked spreadsheet's id, or null. */
  async function pick(id) {
    let go;
    try { go = await google('start', id ? { sheet: id } : {}); } catch (e) { toast(e.message); return null; }
    const tab = window.open(go.url, '_blank');
    if (tab) try { tab.opener = null; } catch (_) {}
    const body = el('div', 'pj-form'), a = el('a', '', tab ? 'Open Google’s page again' : 'Open Google’s page'); a.href = go.url; a.target = '_blank'; a.rel = 'noopener'; a.style.color = '#8ec5ff';
    body.append(a);
    let open = true, out = null;
    const d = dialog({ title: id ? 'Sign in and pick the spreadsheet' : 'Pick the Leads spreadsheet', body, buttons: [{ label: 'Cancel', value: null }],
      text: 'Sign in on Google’s page and pick it there. FLEX can open only what you pick, and does not change it.' }).then(() => { open = false; });
    while (open) {
      await new Promise(r => setTimeout(r, 1200));
      if (!open) break;
      const r = await google('picked?state=' + encodeURIComponent(go.state)).catch(() => null);
      if (!r || r.state === 'waiting') continue;
      if (r.state === 'done') out = r.sheet.id; else toast(r.error || 'That didn’t work');
      if (open) body.closest('.pj-modal').querySelector('.pj-modal-btns button').click();
      break;
    }
    await d;
    return out;
  }
  async function connect(id) {
    const pid = pj.pid;
    if (!id && pj.readonly) { toast('This project is read-only now'); return; }
    let s; try { s = await google('status'); } catch (e) { toast(e.message); return; }
    if (!s.app && !(await askApp())) return;
    const got = await pick(id);
    if (!got || pj.pid !== pid) return;
    if (!id) {
      const r = await google('leads?sheet=' + encodeURIComponent(got) + '&fresh=1').catch(e => ({ old: true, error: e.message }));
      if (r.old) { await dialog({ title: 'That spreadsheet can’t be used yet', text: r.error + '.' }); return; }
      if (pj.pid !== pid || !(await record('sheet.set', { kind: 'leads', sheet: got, name: r.title }))) return;
    }
    await read(true);
  }
  async function more() {
    const v = await choose('Leads spreadsheet', '', [
      !pj.readonly && { label: 'Use another spreadsheet…', value: 'other' },
      !pj.readonly && { label: 'Take it away from the project', sub: 'For everyone in the project. The spreadsheet stays as it is.', value: 'rm' },
      { label: 'Sign out of Google on this computer', value: 'out' }].filter(Boolean));
    if (v === 'other') return connect();
    if (v === 'rm') { if (await record('sheet.set', { kind: 'leads', removed: true })) { G.r = null; redraw(); } }
    if (v === 'out') { try { await google('signout', {}); } catch (e) { toast(e.message); } await read(true); }
  }

  // ── In ❓ Leads ─────────────────────────────────────────────────────────────
  let stamp = null;
  const readAt = () => (G.r && G.r.at ? 'read ' + when(G.r.at) : '');
  function sheetRow(box) {
    if (!pj.pid || pj.at) return;
    const s = sheet();
    if (!s) {
      if (!pj.readonly) box.appendChild(Object.assign(btn(['plus', 'Leads spreadsheet…'], () => connect(), 'small'), { title: 'Show the leads of a Google Sheet here. FLEX reads it and does not change it.' })).dataset.f = 'sheet-add';
      return;
    }
    const mine = G.id === s.id && G.pid === pj.pid ? G.r : null, r = el('div', 'pj-sheet'); r.dataset.f = 'sheet';
    const t = el('div', 'pj-item-t', (mine && mine.title) || s.name || 'Leads spreadsheet');
    stamp = el('div', 'pj-sub', G.busy || !mine ? 'reading…' : readAt());
    r.append(t, stamp);
    if (mine && mine.error) {
      const c = el('div', 'pj-conflict', ['warn', mine.error + (mine.at ? '. These are the leads from the last time.' : '.')]); r.appendChild(c);
    } else if (mine && !mine.leads.length) r.appendChild(el('div', 'pj-sub', 'No leads in it yet.'));
    const b = el('div', 'pj-row');
    if (mine && /^(signin|access|app)$/.test(mine.code || '')) b.appendChild(btn(mine.code === 'app' ? 'Google app file…' : 'Sign in and pick it…', async () => { if (mine.code !== 'app' || await askApp()) connect(s.id); }, 'small primary'));
    b.append(btn('Open', () => openLine(), 'small'), btn('Read again', () => read(true), 'small'), Object.assign(btn('⋯', more, 'small'), { title: 'Another spreadsheet, take it away, sign out' }));
    r.appendChild(b); box.appendChild(r);
  }
  /** One lead of the spreadsheet: every field, and the way to its line. */
  async function sheetLead(x) {
    const L = x.sheet, body = el('div', 'pj-form'), line = (k, v) => { if (v == null || v === '' || (Array.isArray(v) && !v.length)) return; const d = el('div', 'pj-f'); d.append(el('div', 'pj-f-l', k), el('div', 'pj-item-t', Array.isArray(v) ? v.join(', ') : String(v))); body.appendChild(d); };
    if (x.why) body.appendChild(el('div', 'pj-conflict', ['warn', 'Not on the map: ' + x.why + '.']));
    line('Area', L.area);
    FL.LEAD_FIELDS.forEach(f => line(f.label, f.k === 'status' ? FL.statusLabel(x.fields.status) : x.fields[f.k]));
    line('Scan', L.scan); line('Checked', L.checked);
    const r = await dialog({ title: 'Lead at ' + x.where, body, wide: true, text: `From the spreadsheet, line ${L.row}. Change it there.`,
      buttons: [{ label: 'Close', value: null }, { label: 'Open in the spreadsheet', value: 'go', primary: true }] });
    if (r) openLine(L.row);
  }

  const st = document.createElement('style');
  st.textContent = `.pj-sheet { padding: 6px 8px; margin: 4px 0; border: 1px solid rgba(255,255,255,.15); border-radius: 7px; }`;
  document.head.appendChild(st);

  Object.assign(X, { sheetLeads, sheetLead, sheetRow });
  window._pjSheet = { leads: sheetLeads, open: sheetLead, read, connect, state: G };
})();
