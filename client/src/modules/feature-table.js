// feature-table.js — the Surface table: every point, line and area of the open project in one sortable, filterable
// list, to organise many at once. Opened with "▦ Table" in 📍 Surface (and "Surface table" in G).
//
// A sheet over the lower part of the window, so the map stays in sight (⤢ makes it full height):
//   filters   words (name, description, folder), kind (points / lines / areas), a folder (with or without its
//             subfolders, or "not in a folder"), "In view" (only what the map shows now), "Twins" (same kind, name and
//             place: entered twice; never by distance alone, separate things can be a metre apart)
//   columns   click a heading to sort; again to reverse
//   rows      click selects, Ctrl-click adds or removes, Shift-click takes the range, Ctrl+A all that are listed;
//             double-click flies there. Only the rows in sight are built, so 50 000 features scroll like 50.
//   selected  shown on the map as white rings (the first 5 000); Move to folder…, Colour…, Delete…, Edit (one).
//             A bulk change is one save (recordMany) and can be undone in 📁 History like any other.
// Nothing here leaves the computer. It only reads the project and writes feature.set records.
//
// window._featTable = { open, close, isOpen, state }
(function () {
  'use strict';
  const A = window._pjApi, C = window._featTableCore;
  if (!A || !C) return;
  const { pj, FL, el, esc, toast, dialog } = A;
  const V = () => window.cesiumViewer, PF = () => window._pjf;
  const ROW = 24, RING_MAX = 5000;
  const COLS = [['kind', '', 28], ['name', 'Name', 240], ['folder', 'Folder', 220], ['desc', 'Description', 280], ['n', 'Pts', 56], ['lat', 'Lat', 92], ['lon', 'Long', 100], ['updated', 'Changed', 130]];
  const ICON = { point: '●', line: '〰', area: '▱' };
  const S = { root: null, rows: [], view: [], sel: new Set(), anchor: null, sort: 'name', dir: 'asc', q: '', kinds: new Set(), group: undefined, sub: true, inView: false, twins: false, P: null, full: false, rings: null, poll: null };

  function css() {
    if (document.getElementById('ft-css')) return;
    const st = document.createElement('style'); st.id = 'ft-css';
    st.textContent = `
#feat-table{position:fixed;left:0;right:0;bottom:0;height:44vh;z-index:900;display:none;flex-direction:column;background:rgba(18,20,22,.97);color:var(--ui-text,#ddd);border-top:1px solid rgba(255,255,255,.25);font-size:12px}
#feat-table.open{display:flex}#feat-table.full{height:100vh}
#feat-table .ft-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 8px;border-bottom:1px solid rgba(255,255,255,.12)}
#feat-table .ft-bar b{letter-spacing:.06em;text-transform:uppercase;font-size:11px}
#feat-table .ft-bar input[type=text],#feat-table .ft-bar select{background:rgba(255,255,255,.08);color:inherit;border:1px solid rgba(255,255,255,.2);border-radius:2px;padding:2px 6px;font:inherit;height:24px}
#feat-table .ft-bar input[type=text]{width:220px}#feat-table .ft-bar select{max-width:230px}
#feat-table button{background:rgba(255,255,255,.08);color:inherit;border:1px solid rgba(255,255,255,.2);border-radius:2px;padding:1px 8px;font:inherit;height:24px;cursor:pointer}
#feat-table button:hover:not(:disabled){background:rgba(255,255,255,.18)}#feat-table button:disabled{opacity:.4;cursor:default}
#feat-table button.on{background:var(--ui-on,#3fae6e);border-color:transparent;color:#fff}#feat-table button.danger{border-color:rgba(255,120,110,.6)}
#feat-table .ft-n{margin-left:auto;opacity:.8;white-space:nowrap}
#feat-table .ft-head{display:flex;border-bottom:1px solid rgba(255,255,255,.2);font-size:11px;text-transform:uppercase;letter-spacing:.05em;user-select:none;overflow:hidden}
#feat-table .ft-head span{flex:0 0 auto;padding:3px 6px;cursor:pointer;white-space:nowrap;overflow:hidden}#feat-table .ft-head span:hover{background:rgba(255,255,255,.1)}
#feat-table .ft-body{flex:1;overflow:auto;position:relative;outline:none}
#feat-table .ft-r{position:absolute;left:0;display:flex;height:${ROW}px;line-height:${ROW}px;cursor:default;white-space:nowrap}
#feat-table .ft-r:hover{background:rgba(255,255,255,.07)}#feat-table .ft-r.sel{background:rgba(120,170,240,.32)}
#feat-table .ft-r span{flex:0 0 auto;padding:0 6px;overflow:hidden;text-overflow:ellipsis}
#feat-table .ft-r .num{text-align:right;font-variant-numeric:tabular-nums}
#feat-table .ft-empty{padding:14px;opacity:.7}`;
    document.head.appendChild(st);
  }

  // ── Building ─────────────────────────────────────────────────────────────
  function build() {
    if (S.root) return;
    css();
    const r = S.root = el('div'); r.id = 'feat-table';
    r.innerHTML = `<div class="ft-bar"><b>Surface table</b>
      <input type="text" data-q placeholder="Filter: name, description, folder" spellcheck="false">
      <button type="button" data-kind="point" title="Points">● Points</button><button type="button" data-kind="line" title="Lines and tracks">〰 Lines</button><button type="button" data-kind="area" title="Areas">▱ Areas</button>
      <select data-group title="Folder"></select>
      <button type="button" data-sub class="on" title="With the folders inside the chosen folder">+ subfolders</button>
      <button type="button" data-inview title="Only what the map shows now (turn it off and on again after moving the map)">In view</button>
      <button type="button" data-twins title="Same kind, same name and the same place: probably entered twice. Never by distance alone.">Twins</button>
      <span class="ft-n" data-count></span>
      <button type="button" data-full title="Full height / lower part">⤢</button><button type="button" data-close title="Close (Esc)">✕</button></div>
      <div class="ft-bar" data-acts><span data-seln></span>
      <button type="button" data-act="all" title="Select every row listed (Ctrl+A)">Select all listed</button><button type="button" data-act="none">Clear</button>
      <button type="button" data-act="move" title="Move the selected features into a folder">Move to folder…</button>
      <button type="button" data-act="colour" title="Give the selected features a colour, or their folder's colour back">Colour…</button>
      <button type="button" data-act="edit" title="Name, description, folder and colour of the one selected">✏️ Edit</button>
      <button type="button" data-act="fly" title="Fly to the selected">⌖ Fly to</button>
      <button type="button" data-act="del" class="danger" title="Delete the selected features (undo in 📁 History)">Delete…</button></div>
      <div class="ft-head" data-head></div><div class="ft-body" data-body tabindex="0"><div data-pad></div></div>`;
    document.body.appendChild(r);
    const $ = s => r.querySelector(s);
    $('[data-head]').innerHTML = `<span style="width:${COLS[0][2]}px"></span>` + COLS.slice(1).map(c => `<span data-sort="${c[0]}" style="width:${c[2]}px">${c[1]}</span>`).join('');
    let qt = null;
    $('[data-q]').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value; apply(); }, 120); });
    $('[data-group]').addEventListener('change', e => { const v = e.target.value; S.group = v === '*' ? undefined : v === '-' ? '' : v; apply(); });
    r.addEventListener('click', e => {
      const b = e.target.closest('button,[data-sort]'); if (!b) return;
      const d = b.dataset;
      if (d.kind) { S.kinds.has(d.kind) ? S.kinds.delete(d.kind) : S.kinds.add(d.kind); b.classList.toggle('on', S.kinds.has(d.kind)); apply(); }
      else if ('sub' in d) { S.sub = !S.sub; b.classList.toggle('on', S.sub); apply(); }
      else if ('inview' in d) { S.inView = !S.inView; b.classList.toggle('on', S.inView); S.box = S.inView ? viewBox() : null; if (S.inView && !S.box) { S.inView = false; b.classList.remove('on'); toast('The map shows the whole globe: zoom in first'); } apply(); }
      else if ('twins' in d) { S.twins = !S.twins; b.classList.toggle('on', S.twins); apply(); }
      else if ('full' in d) { S.full = !S.full; r.classList.toggle('full', S.full); paint(); }
      else if ('close' in d) close();
      else if (d.sort) { if (S.sort === d.sort) S.dir = S.dir === 'asc' ? 'desc' : 'asc'; else { S.sort = d.sort; S.dir = 'asc'; } apply(); }
      else if (d.act) act(d.act);
    });
    const body = $('[data-body]');
    let raf = 0;
    body.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); $('[data-head]').scrollLeft = body.scrollLeft; });
    body.addEventListener('click', e => {
      const row = e.target.closest('.ft-r'); if (!row) return;
      const id = row.dataset.id;
      if (e.shiftKey && S.anchor) { if (!(e.ctrlKey || e.metaKey)) S.sel.clear(); C.rangeIds(S.view, S.anchor, id).forEach(x => S.sel.add(x)); }
      else if (e.ctrlKey || e.metaKey) { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); S.anchor = id; }
      else { S.sel.clear(); S.sel.add(id); S.anchor = id; }
      selChanged();
    });
    body.addEventListener('dblclick', e => { const row = e.target.closest('.ft-r'); if (row) fly(row.dataset.id); });
    // Keys while the table has the focus stay in the table (the map's keys act at the camera: they must not fire from here).
    r.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A') && e.target.tagName !== 'INPUT') { e.preventDefault(); act('all'); }
    });
    ['keyup', 'keypress'].forEach(t => r.addEventListener(t, e => e.stopPropagation()));
    window.addEventListener('resize', () => { if (isOpen()) paint(); });
  }
  function viewBox() {
    const v = V(); if (!v) return null;
    let rc = null; try { rc = v.camera.computeViewRectangle(v.scene.globe.ellipsoid); } catch (_) { rc = null; }
    if (!rc || rc.east - rc.west > Math.PI * 1.5 || rc.north - rc.south > Math.PI * 0.8) return null;
    const D = 180 / Math.PI;
    return { w: rc.west * D, e: rc.east * D, s: rc.south * D, n: rc.north * D };
  }
  function folderOptions(sel, cur, first) {
    sel.innerHTML = '';
    first.forEach(([v, t]) => sel.appendChild(new Option(t, v)));
    const groups = FL.liveGroups(pj.P), kids = new Map();
    groups.forEach(g => { const p = g.parent || ''; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(g); });
    const add = (pid, depth) => (kids.get(pid) || []).forEach(g => { sel.appendChild(new Option('\u00a0\u00a0'.repeat(depth) + (g.name || 'Folder'), g.id)); add(g.id, depth + 1); });
    add('', 0);
    sel.value = cur; if (sel.value !== cur) sel.value = first[0][0];
  }

  // ── Rows ─────────────────────────────────────────────────────────────────
  function load() {
    S.P = pj.P;
    S.rows = pj.pid ? C.rowsOf(FL, pj.P) : [];
    const have = new Set(S.rows.map(r => r.id));
    for (const id of [...S.sel]) if (!have.has(id)) S.sel.delete(id);
    if (S.group && !(pj.P.groups[S.group] && !pj.P.groups[S.group].removed)) S.group = undefined;
    folderOptions(S.root.querySelector('[data-group]'), S.group === undefined ? '*' : S.group === '' ? '-' : S.group, [['*', 'Every folder'], ['-', 'Not in a folder']]);
    apply();
  }
  function apply() {
    let rows = C.filterRows(S.rows, { q: S.q, kinds: S.kinds, group: S.group, sub: S.sub && !!S.group, under: S.group ? C.groupsUnder(pj.P, S.group) : null, box: S.inView ? S.box : null });
    if (S.twins) { const t = C.twins(rows); rows = rows.filter(r => t.has(r.id)); }
    S.view = C.sortRows(rows, S.sort, S.dir);
    S.root.querySelectorAll('[data-sort]').forEach(h => { const c = COLS.find(x => x[0] === h.dataset.sort); h.textContent = c[1] + (S.sort === c[0] ? (S.dir === 'asc' ? ' ▲' : ' ▼') : ''); });
    S.root.querySelector('[data-count]').textContent = `${S.view.length.toLocaleString()} of ${S.rows.length.toLocaleString()} listed`;
    const body = S.root.querySelector('[data-body]');
    body.querySelector('[data-pad]').style.cssText = `height:${S.view.length * ROW}px;width:${COLS.reduce((a, c) => a + c[2], 0)}px`;
    paint(); selChanged(true);
  }
  const fmt = (r, k) => (k === 'kind' ? `<i style="color:${esc(PF() && pj.P.features[r.id] ? PF().colorOf(pj.P.features[r.id]) : '#ffb020')};font-style:normal">${ICON[r.kind] || '•'}</i>`
    : k === 'lat' || k === 'lon' ? r[k].toFixed(6) : k === 'n' ? (r.kind === 'point' ? '' : r.n.toLocaleString()) : k === 'updated' ? esc(String(r.updated).slice(0, 16).replace('T', ' ')) : k === 'name' ? esc(r.name || '(no name)') : esc(String(r[k] || '').replace(/\s+/g, ' ').slice(0, 160)));
  function paint() {
    if (!isOpen()) return;
    const body = S.root.querySelector('[data-body]');
    const a = Math.max(0, Math.floor(body.scrollTop / ROW) - 8), b = Math.min(S.view.length, Math.ceil((body.scrollTop + body.clientHeight) / ROW) + 8);
    body.querySelectorAll('.ft-r,.ft-empty').forEach(n => n.remove());
    if (!S.view.length) { const e = el('div', 'ft-empty', pj.pid ? (S.rows.length ? 'Nothing matches the filters.' : 'This project has no surface features yet.') : 'Open a project to list its surface features.'); body.appendChild(e); return; }
    let html = '';
    for (let i = a; i < b; i++) {
      const r = S.view[i];
      html += `<div class="ft-r${S.sel.has(r.id) ? ' sel' : ''}" data-id="${esc(r.id)}" style="top:${i * ROW}px">` + COLS.map(c => `<span${c[0] === 'lat' || c[0] === 'lon' || c[0] === 'n' ? ' class="num"' : ''} style="width:${c[2]}px"${c[0] === 'name' || c[0] === 'desc' || c[0] === 'folder' ? ` title="${esc(String(r[c[0]] || '').slice(0, 400))}"` : ''}>${fmt(r, c[0])}</span>`).join('') + '</div>';
    }
    body.insertAdjacentHTML('beforeend', html);
  }

  // ── Selection, on the table and on the map ───────────────────────────────
  function selChanged(keepRows) {
    const n = S.sel.size, r = S.root;
    r.querySelector('[data-seln]').textContent = n ? `${n.toLocaleString()} selected` : 'Nothing selected';
    r.querySelectorAll('[data-act]').forEach(b => { const a = b.dataset.act; b.disabled = a === 'all' ? !S.view.length : a === 'edit' ? n !== 1 : a === 'none' ? !n : !n; });
    if (!keepRows) r.querySelectorAll('.ft-r').forEach(x => x.classList.toggle('sel', S.sel.has(x.dataset.id)));
    rings();
  }
  function rings() {
    const v = V(); if (!v || !window.Cesium) return;
    if (!S.rings) S.rings = v.scene.primitives.add(new Cesium.PointPrimitiveCollection());
    S.rings.removeAll();
    if (isOpen()) {
      let k = 0;
      for (const id of S.sel) {
        if (k++ >= RING_MAX) break;
        const f = pj.P.features[id]; if (!f || !f.coords || !f.coords.length) continue;
        const c = f.coords[f.kind === 'point' ? 0 : f.coords.length >> 1];
        S.rings.add({ position: Cesium.Cartesian3.fromDegrees(c[0], c[1], c[2] || 0), pixelSize: 15, color: Cesium.Color.WHITE.withAlpha(0.01), outlineColor: Cesium.Color.WHITE, outlineWidth: 2.5, disableDepthTestDistance: Number.POSITIVE_INFINITY });
      }
    }
    v.scene.requestRender && v.scene.requestRender();
  }
  function fly(id) { const f = pj.P.features[id]; if (f && PF()) PF().highlight({ kind: f.kind, coords: f.coords, key: 'f:' + f.id }, true); }

  // ── Actions ──────────────────────────────────────────────────────────────
  async function save(ops, done) {
    if (!ops.length) { toast('Nothing to change'); return; }
    const saved = await A.recordMany(ops);
    if (!saved) return;
    A.refresh('feature.set');
    toast(done(saved.length));
    load();
  }
  async function act(a) {
    const ids = [...S.sel];
    if (a === 'all') { S.view.forEach(r => S.sel.add(r.id)); selChanged(); return; }
    if (a === 'none') { S.sel.clear(); selChanged(); return; }
    if (!ids.length || !pj.pid) return;
    if (a === 'fly') {
      if (ids.length === 1) { fly(ids[0]); return; }
      const v = V(); let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      ids.forEach(id => { const f = pj.P.features[id]; if (f) f.coords.forEach(c => { if (c[0] < w) w = c[0]; if (c[0] > e) e = c[0]; if (c[1] < s) s = c[1]; if (c[1] > n) n = c[1]; }); });
      if (v && isFinite(w)) { const px = Math.max(0.002, (e - w) * 0.15), py = Math.max(0.002, (n - s) * 0.15); v.camera.flyTo({ destination: Cesium.Rectangle.fromDegrees(w - px, s - py, e + px, n + py), duration: 1.2 }); }
      return;
    }
    if (a === 'edit') { if (PF()) await PF().editFeature(ids[0]); return; }
    if (a === 'move') {
      const body = el('div', 'pj-form'), sel = el('select', 'pj-input'), nm = el('input', 'pj-input');
      folderOptions(sel, '-', [['-', '(top level: not in a folder)'], ['+', '＋ A new folder…']]);
      nm.placeholder = 'Name of the new folder'; nm.style.display = 'none'; nm.style.marginTop = '6px';
      sel.addEventListener('change', () => { nm.style.display = sel.value === '+' ? '' : 'none'; if (sel.value === '+') nm.focus(); });
      body.append(sel, nm);
      const r = await dialog({ title: `Move ${ids.length.toLocaleString()} feature${ids.length === 1 ? '' : 's'} to`, body, buttons: [{ label: 'Cancel', value: null }, { label: 'Move', value: 'ok', primary: true }] });
      if (!r) return;
      let g = sel.value === '-' ? '' : sel.value; const ops = [];
      if (g === '+') { const name = nm.value.trim().slice(0, 80); if (!name) { toast('The new folder needs a name'); return; } g = FL.uid(10); ops.push({ op: 'group.set', group: g, name, parent: '' }); }
      const mv = C.moveOps(pj.P, ids, g);
      if (!mv.length) { toast('They are already there'); return; }
      await save(ops.concat(mv), () => `Moved ${mv.length.toLocaleString()} (undo in 📁 History)`);
      return;
    }
    if (a === 'colour') {
      const body = el('div', 'pj-form'), col = el('input'); col.type = 'color'; col.value = '#ffb020'; body.appendChild(col);
      const r = await dialog({ title: `Colour of ${ids.length.toLocaleString()} feature${ids.length === 1 ? '' : 's'}`, body, buttons: [{ label: 'Cancel', value: null }, { label: 'Their folder’s colour', value: 'none' }, { label: 'Use this colour', value: 'ok', primary: true }] });
      if (!r) return;
      await save(C.colourOps(pj.P, ids, r.button === 'none' ? '' : col.value.toLowerCase()), n => `Recoloured ${n.toLocaleString()}`);
      return;
    }
    if (a === 'del') {
      const r = await dialog({ title: `Delete ${ids.length.toLocaleString()} feature${ids.length === 1 ? '' : 's'}?`, text: 'They leave the map and the lists. Nothing is lost: 📁 History can bring them back.', buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', value: 'rm', danger: true }] });
      if (!r) return;
      await save(C.removeOps(pj.P, ids), n => `Deleted ${n.toLocaleString()} (undo in 📁 History)`);
    }
  }

  // ── Open / close ─────────────────────────────────────────────────────────
  const isOpen = () => !!(S.root && S.root.classList.contains('open'));
  function open(opts) {
    build();
    if (opts && opts.group !== undefined) S.group = opts.group;
    S.root.classList.add('open');
    load();
    clearInterval(S.poll);
    S.poll = setInterval(() => { if (isOpen() && pj.P !== S.P) load(); }, 500);       // the project changed (an edit elsewhere, another project)
    setTimeout(() => { const q = S.root.querySelector('[data-q]'); if (q) q.focus(); }, 30);
  }
  function close() {
    if (!S.root) return;
    S.root.classList.remove('open'); clearInterval(S.poll); S.poll = null;
    if (S.rings) S.rings.removeAll();
    const v = V(); v && v.scene.requestRender && v.scene.requestRender();
    if (document.activeElement && S.root.contains(document.activeElement)) document.activeElement.blur();
  }
  window._featTable = { open, close, isOpen, state: S };
})();
