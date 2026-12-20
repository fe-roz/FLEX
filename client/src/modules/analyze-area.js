// analyze-area.js — 🔬 Analyze by AREA: choose an area and the LiDAR once, tick the tools to run in it, one "Run ticked".
// A finished run keeps the area as a PROCESSED AREA with its results (server: areas_api.js, /api/areas/*), listed here
// with one switch per area and per result; the same switches appear in ⛰ Terrain; bushwhack and ground
// maps are normal layers in 🗺 Layers (area-maps.js), vegetation shapes stay here.
//
//   1 Area     processed / saved areas (a pick list, "processed" tag), the area picker's ways to choose a new one
//              (window._areaPicker: drawn polygon, project footprint + margin, a polygon on the map, the Export box),
//              the current area card (name, km², width × height, a name field for a new one)
//   2 LiDAR    one chooser (keep-box checkboxes): the clouds loaded now + the project's (window._surfRoute.datasets())
//   3 Tools    Ground (locked, first), Terrain + hillshade, Vegetation shapes, Bushwhack / voids: tick, status chip from
//              POST /api/areas/check with its reason, offers when too big; sticky bar "N ticked · about X min" + Run ticked
//   4 Processed areas   GET /api/areas: switch, name, tag, km², date, result chips; opens to one row per result
//
// When /api/areas does not answer (an older server) the pane is left exactly as it was (old sections untouched).
// Shown state is restored LAZILY: the first time Analyze, Layers or Terrain is opened (no fetch at startup).
//
// window._areas = { available(), list(), refresh(), current(), setCurrent(area), lidar(), setLidar(urls), check(),
//   run(tools, options), show(areaId, on), showResult(areaId, result, on), shown(), eyeOf(areaId, result?),
//   remove(areaId), removeResult(areaId, result), runMore(areaId), pure }
// Event: "flex-areas-changed" (detail: { why }).   Node (tools/test_analyze_area.js): module.exports = pure.
(function (root) {
  'use strict';

  // ── Pure ─────────────────────────────────────────────────────────────────
  const TOOLS = [
    { id: 'terrain', name: 'Terrain for the project', icon: '⛰', desc: 'The ground and its hillshade as the project\u2019s own terrain on this map (⛰ Terrain lists it).' },
    { id: 'veg', name: 'Trees and brush', icon: '🌲', desc: 'Light shapes of the trees and the brush, drawn on this map and reused by a map for the phone.' },
    { id: 'bush', name: 'Brush', icon: '∴', desc: 'How thick the brush is, as a map layer, and the returns below the ground. Its settings are under Settings here.' },
    { id: 'prospect', name: 'Prospects (beta)', icon: '◎', desc: 'Possible entrances: hollows, points below the ground, cliff openings. A list to look at, not a ranking.' },
    { id: 'ridge', name: 'Ridgewalking', icon: '🕳', desc: 'What the LiDAR saw below the ground: pits, cracks and openings, as on the phone (shapes, returns, true entrances and guessed openings), drawn on this map.' },
  ];
  const RNAME = { ground: 'Ground', terrain: 'Terrain', veg: 'Trees and brush', bush: 'Brush', prospect: 'Prospects (beta)', ridge: 'Ridgewalking' };
  const RKEYS = ['ground', 'terrain', 'veg', 'bush', 'prospect', 'ridge'];
  const SHOWN_ORDER = ['bush', 'veg', 'ridge', 'prospect', 'terrain'];      // the order of the rows in 3 · What to make (after Ground and maps)
  const SHOWABLE = ['terrain', 'veg', 'bush', 'prospect', 'ridge'];
  const MAPRES = ['bush', 'ground'];      // results drawn as map layers in 🗺 Layers (area-maps.js), not here
  const CHIP = { fits: ['ok', 'Fits'], partly: ['warn', 'Partly covered'], toobig: ['bad', 'Too big'], needslidar: ['bad', 'Needs LiDAR'] };

  /** An offer → the options patch for its tool. { options } wins; else "name=value" / "name:value"; else { [key]: true }. */
  function offerOptions(o) {
    if (!o) return {};
    if (o.options && typeof o.options === 'object') return Object.assign({}, o.options);
    const k = String(o.key || ''), m = k.match(/^([\w-]+)\s*[=:]\s*(.+)$/);
    if (m) { const v = m[2].trim(); return { [m[1]]: /^-?\d+(\.\d+)?$/.test(v) ? +v : v }; }
    return k ? { [k]: true } : {};
  }
  /** The check / run `options` from the applied offers: { tool: offer } → { tool: {…} }. */
  function optionsOf(fix) {
    const out = {};
    Object.keys(fix || {}).forEach(t => { if (fix[t]) out[t] = offerOptions(fix[t]); });
    return out;
  }
  /** The rows of the tools list from a check answer. st.ticks { tool: bool }, st.fix { tool: offer }, st.area (area.json or null). */
  function toolRows(check, st) {
    st = st || {};
    const ticks = st.ticks || {}, fix = st.fix || {}, res = (st.area && st.area.results) || {};
    return TOOLS.map(t => {
      const c = (check && check.tools && check.tools[t.id]) || null;
      const k = c ? (CHIP[c.status] ? c.status : 'fits') : null;
      const chip = k ? CHIP[k] : ['wait', 'Checking…'];
      const bad = chip[0] === 'bad', offers = bad && c && Array.isArray(c.offers) && c.offers.length ? c.offers : null;
      let why = c ? String(c.why || '') : '';
      const used = fix[t.id] && !bad ? fix[t.id] : null;
      if (used) why = (why ? why + ' ' : '') + 'Using: ' + (used.label || used.key) + '.';
      if (res[t.id] && !bad) why = 'Already made ' + shortDate(res[t.id].date) + '; running again replaces it. ' + why;
      return { id: t.id, name: t.name, icon: t.icon, desc: t.desc || '', status: k, st: chip[0], chip: chip[1], why: why.trim(), offers, used,
        minutes: c && +c.minutes || 0, ticked: !!ticks[t.id] && !bad, disabled: !c || (bad && !offers) };
    });
  }
  /** The locked Ground row. */
  function groundRow(check, area) {
    const g = area && area.results && area.results.ground, cg = (check && check.ground) || {};
    if (g) return { st: 'ok', chip: 'Made', why: 'Made ' + shortDate(g.date) + ' for this area. Every tool below reuses it.' };
    if (cg.status === 'needslidar') return { st: 'bad', chip: 'Needs LiDAR', why: cg.why || 'Ground comes from LiDAR, and no ticked cloud covers this area.' };
    const m = +cg.minutes || 0;
    return { st: 'ok', chip: 'First step', why: 'Made once, first, when a ticked tool needs it' + (m ? ' (' + minTxt(m) + ')' : '') + '. Every later run reuses it.' };
  }
  const minTxt = m => m < 1.5 ? 'about 1 min' : 'about ' + Math.round(m) + ' min';
  /** The run bar: { tools, minutes, text }. Ground's minutes count when it is not made yet. */
  function plan(rows, check, area) {
    const tools = rows.filter(r => r.ticked).map(r => r.id);
    let min = rows.filter(r => r.ticked).reduce((a, r) => a + (r.minutes || 0), 0);
    const hasG = !!(area && area.results && area.results.ground);
    if (tools.some(t => t !== 'ridge') && !hasG && check && check.ground && +check.ground.minutes) min += +check.ground.minutes;      // (Ridgewalking alone makes no ground)
    return { tools, minutes: min, text: tools.length ? tools.length + ' ticked · ' + minTxt(min) : 'Tick at least one tool.' };
  }
  /** The switch state: { areas: { id: { on, res: { tool: bool } } } }. One vegetation set drawn at a time. */
  function reduce(state, a) {
    const s = { areas: {} };
    Object.keys((state && state.areas) || {}).forEach(id => { const x = state.areas[id]; s.areas[id] = { on: !!x.on, res: Object.assign({}, x.res) }; });
    const ent = id => (s.areas[id] = s.areas[id] || { on: false, res: {} });
    const vegOff = keep => Object.keys(s.areas).forEach(id => { if (id !== keep && s.areas[id].on && s.areas[id].res.veg !== false) s.areas[id].res.veg = false; });
    if (a.type === 'show') {
      const e = ent(a.id); e.on = !!a.on;
      if (e.on && e.res.veg !== false && (!a.has || a.has.includes('veg'))) vegOff(a.id);
    } else if (a.type === 'showResult') {
      const e = ent(a.id); e.res[a.result] = !!a.on;
      if (a.on) { e.on = true; if (a.result === 'veg') vegOff(a.id); }
    } else if (a.type === 'forget') delete s.areas[a.id];
    else if (a.type === 'forgetResult') { if (s.areas[a.id]) delete s.areas[a.id].res[a.result]; }
    return s;
  }
  /** 'on' | 'half' | '' for an area's switch (no result) or one result's. */
  function eyeOf(state, id, result) {
    const e = state && state.areas && state.areas[id];
    if (!result) return e && e.on ? 'on' : '';
    if (!e || !e.on) return '';
    return e.res[result] === false ? 'half' : 'on';
  }
  /** What should be drawn: [{ id, result }] for areas that exist and have that result. */
  function drawnOf(state, areas) {
    const out = [];
    (areas || []).forEach(a => SHOWABLE.forEach(r => { if (a.results && a.results[r] && eyeOf(state, a.id, r) === 'on') out.push({ id: a.id, result: r }); }));
    return out;
  }
  /** Width × height in km of a [[lon, lat]…] ring. */
  function sizeKm(ring) {
    if (!ring || ring.length < 2) return [0, 0];
    const lons = ring.map(p => p[0]), lats = ring.map(p => p[1]), lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
    return [(Math.max(...lons) - Math.min(...lons)) * 111.32 * Math.cos(lat0 * Math.PI / 180), (Math.max(...lats) - Math.min(...lats)) * 110.54];
  }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function shortDate(d) { const t = new Date(d); return isNaN(t) ? String(d || '') : t.getUTCDate() + ' ' + MON[t.getUTCMonth()]; }
  function fmtMB(b) { b = +b || 0; return b >= 1e8 ? Math.round(b / 1e6) + ' MB' : b >= 1e5 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B'; }
  /** Tools an area has not got yet (Run more tools here ticks these). */
  const missing = area => TOOLS.map(t => t.id).filter(k => !(area && area.results && area.results[k]));

  /** What a map detail costs: { cells, mb, minutes, share (cells with a ground return), sparse, text }. */
  function mapsCost(km2, cell, density) {
    const cells = km2 * 1e6 / (cell * cell), mb = cells * (2 + 2 / 9) / 1e6;
    const minutes = Math.max(1, Math.round((10 * km2 + cells / 4e6) / 60));
    const share = density ? 1 - Math.exp(-0.55 * density * cell * cell) : null, sparse = share != null && share < 0.25;   // 0.55: ground returns cluster along scan lines (a 12 per m² cloud: 41 % of 0.3 m cells)
    const big = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' billion' : n >= 1e6 ? Math.round(n / 1e6) + ' million' : Math.round(n / 1e3) + ' thousand';
    let text = `${big(cells)} cells, about ${mb >= 1000 ? (mb / 1000).toFixed(1) + ' GB' : Math.round(mb) + ' MB'} of maps, about ${minutes} min`;
    if (share != null) text += `; about ${Math.round(share * 100)} % of the cells have a ground return (the rest is filled smoothly between them)`;
    return { cells, mb, minutes, share, sparse, text, minCell: density ? Math.round(Math.sqrt(1 / density) * 100) / 100 : null };
  }
  /** The map detail typed: '' / 'auto' → null (auto); a number 0.2..2 → it; otherwise NaN. */
  function mapsCellOf(v) {
    v = String(v == null ? '' : v).trim().replace(',', '.');
    if (!v || v === 'auto') return null;
    const n = Number(v); return Number.isFinite(n) && n >= 0.2 && n <= 2 ? n : NaN;
  }
  const pure = { mapsCost, mapsCellOf, TOOLS, CHIP, offerOptions, optionsOf, toolRows, groundRow, plan, reduce, eyeOf, drawnOf, sizeKm, shortDate, fmtMB, missing, minTxt };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── Browser ──────────────────────────────────────────────────────────────
  const w = root, doc = root.document;
  const $ = id => doc.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PJ = () => w._pj || {}, V = () => w.cesiumViewer, CL = () => w._customLayers;
  const SKEY = 'flex.areas.shown';
  const lget = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lset = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  const fire = why => w.dispatchEvent(new CustomEvent('flex-areas-changed', { detail: { why } }));
  const post = async (u, body) => { const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return r.json(); };

  let SHOW = { areas: {} };
  try { const o = JSON.parse(lget(SKEY) || 'null'); if (o && o.areas) SHOW = o; } catch (_) {}
  const MKEY = 'flex.areas.mapsCell';
  const S = { mapsCell: lget(MKEY) || '', avail: null, areas: [], cur: null, lidar: null, ticks: {}, fix: {}, check: null, checkErr: '', running: null,
    open: null, delAsk: null, delRes: null, lastRun: null, restored: false, picking: false };
  let picker = null, host = null, checkT = null, checkSeq = 0;

  // ── Toasts: FLEX's one toast (project-ui-kit.js), queued so several notes are each read ──
  const tq = [];
  function toast(msg) {
    tq.push(msg); if (tq.length > 1) return;
    const next = () => { const m = tq[0]; if (m == null) return; try { if (w._pjApi && w._pjApi.toast) w._pjApi.toast(m); else console.log('[areas]', m); } catch (_) {} setTimeout(() => { tq.shift(); next(); }, 2900); };
    next();
  }

  // ── Server ──
  async function refresh() {
    let r;
    try { r = await fetch('/api/areas?project=' + encodeURIComponent(PJ().pid || '')); }
    catch (_) { r = null; }
    if (!r || !r.ok) { if (S.avail !== true) setAvail(false); return S.areas; }
    let j = null; try { j = await r.json(); } catch (_) {}
    if (!j || !j.ok) { if (S.avail !== true) setAvail(false); return S.areas; }
    S.areas = Array.isArray(j.areas) ? j.areas : [];
    try { await syncProject(); } catch (e) { console.warn('[areas] project areas', e); }
    setTimeout(outline, 0);
    if (S.cur && S.cur.id) { const a = S.areas.find(x => x.id === S.cur.id); if (a) S.cur = curOf(a); }
    setAvail(true);
    paint(); fire('list');
    return S.areas;
  }
  const curOf = a => ({ id: a.id, name: a.name, ring: a._fring || a.ring, src: a.results && Object.keys(a.results).length ? 'Processed area' : 'Saved area' });

  // ── Saved areas belong to the project ──
  // A saved area is an area feature in the project's "Process areas" folder (flexlib processAreas): it syncs, shows on
  // the map and in Surface, and can go to CalTopo like any area. What was made for it stays on this computer
  // (areas_api.js), tied to the feature by its id. Here the two are brought together: a project area that has no
  // record on this computer gets one (empty); its name follows the project's; an area whose outline was changed in the
  // project since its results were made is marked out of date (a._state). Everything else on this computer (made
  // without a project, or whose project item is gone) is an "earlier area": usable, and it can be moved into the project.
  const FL = () => w.FlexLib;
  const hasProject = () => !!(PJ().pid && PJ().P && FL() && FL().processAreas);
  const isProjectArea = a => !!(a && a._f);
  async function syncProject() {
    S.areas.forEach(a => { delete a._f; delete a._fring; delete a._state; });
    if (!hasProject()) return;
    const pid = PJ().pid, F = FL(), feats = F.processAreas(PJ().P);
    for (const f of feats) {
      const ring = F.areaRing(f); if (ring.length < 4) continue;
      let a = S.areas.find(x => x.project === pid && x.feature === f.id);
      if (!a) { const j = await post('/api/areas/save', { name: f.name || 'Area', ring, project: pid, feature: f.id }); if (!j || !j.ok) continue; a = j.area; S.areas.unshift(a); }
      else if ((f.name || 'Area') !== a.name) { const j = await post('/api/areas/rename', { id: a.id, name: f.name || 'Area' }); if (j && j.ok) a.name = j.area.name; }
      a._f = f.id; a._fring = ring; a._state = F.processAreaState(f, a);
    }
    // a record of this project whose item is gone and that holds nothing: nothing to keep
    for (const a of S.areas.slice()) {
      if (a.project === pid && a.feature && !a._f && !(a.results && Object.keys(a.results).length)) { await post('/api/areas/delete', { id: a.id }); S.areas.splice(S.areas.indexOf(a), 1); }
    }
  }
  /** The open project's "Process areas" folder, made when first needed → its id. */
  async function processFolder() {
    const F = FL(), A = w._pjApi, g = F.processGroup(PJ().P);
    if (g) return g.id;
    const id = F.uid(10);
    await A.record('group.set', { group: id, name: F.PROCESS_GROUP_NAME, parent: '', kind: F.PROCESS_GROUP_KIND }, null, { quiet: true });
    return id;
  }
  /** Save an outline as an area of the open project → this computer's record of it (or null with the reason toasted). */
  async function saveInProject(name, ring) {
    if (!hasProject() || !w._pjApi) { toast('Open a project first: areas are kept in the project.'); return null; }
    const F = FL(), open = ring.slice(); if (open.length > 1 && open[0][0] === open[open.length - 1][0] && open[0][1] === open[open.length - 1][1]) open.pop();
    if (open.length < 3) return null;
    const group = await processFolder(), fid = F.uid(12);
    await w._pjApi.record('feature.set', { feature: fid, kind: 'area', name: String(name || 'Area').slice(0, 120), coords: open.map(p => [+p[0], +p[1], 0]), group });
    await refresh();
    return S.areas.find(a => a._f === fid) || null;
  }
  /** "Move into this project": an earlier area becomes a project area, keeping what was made for it. */
  async function moveIn(id) {
    const a = areaById(id);
    if (!a || isProjectArea(a)) return null;
    if (!hasProject() || !w._pjApi) { toast('Open a project first.'); return null; }
    const F = FL(), group = await processFolder(), fid = F.uid(12), open = a.ring.slice(0, -1);
    await w._pjApi.record('feature.set', { feature: fid, kind: 'area', name: a.name, coords: open.map(p => [+p[0], +p[1], 0]), group });
    const j = await post('/api/areas/link', { id: a.id, project: PJ().pid, feature: fid });
    if (!j || !j.ok) { await w._pjApi.record('feature.set', { feature: fid, removed: true }, null, { quiet: true }); toast('Could not move it: ' + ((j && j.error) || 'no answer')); }
    await refresh();
    return j && j.ok ? areaById(id) : null;
  }
  async function renameArea(id, name) {
    const a = areaById(id); name = String(name || '').trim().slice(0, 120);
    if (!a || !name) return null;
    if (isProjectArea(a) && w._pjApi) { await w._pjApi.record('feature.set', { feature: a._f, name }); }
    else await post('/api/areas/rename', { id, name });
    await refresh(); return areaById(id);
  }
  const areaById = id => S.areas.find(a => a.id === id) || null;
  const curArea = () => (S.cur && S.cur.id ? areaById(S.cur.id) : null);

  // ── The old pickers go when this is here ──
  function setAvail(on) {
    S.avail = on;
    const pane = $('lidarDeriveCollapsible');
    if (pane) pane.classList.toggle('areas-on', !!on);
    if (host) host.hidden = !on;
    if (on) hideOld();
  }
  /** lidar-derive's Area and Point cloud sections and its button (veg-panel has no build rows of its own since Dec 2026). */
  function hideOld() {
    doc.querySelectorAll('[data-areas-old]').forEach(e => e.classList.add('areas-old'));
  }

  // ── The current area ──
  function current() { return S.cur ? { id: S.cur.id, name: S.cur.name, ring: S.cur.ring } : null; }
  function setCurrent(a) {
    if (!a) { S.cur = null; S.fix = {}; S.check = null; paint(); outline(); fire('current'); return null; }
    if (a.id && areaById(a.id)) S.cur = curOf(areaById(a.id));
    else S.cur = { id: a.id, name: a.name || 'New area', ring: a.ring, src: a.src || 'Drawn' };
    S.fix = {}; S.check = null;
    if (S.cur.id) { S.picking = true; try { if (picker) picker.clear(); } finally { S.picking = false; } outline(); }
    paint(); scheduleCheck(); fire('current');
    return current();
  }
  let ods = null;
  // The areas' outlines, drawn only while the Analyze pane is open: the chosen area bright, the other saved ones dim;
  // green = processed (has results), grey-blue = saved but not processed, orange = chosen and not saved yet.
  const paneOpen = () => { const p = $('lidarDeriveCollapsible'); return !!(p && p.classList.contains('show')); };
  function outline() {
    const v = V(); if (!v || !w.Cesium) return;
    try {
      if (!ods || !v.dataSources.contains(ods)) { ods = new Cesium.CustomDataSource('analyze-area'); v.dataSources.add(ods); }
      ods.entities.removeAll();
      const open = paneOpen(); ods.show = open;
      if (picker && picker.outline && !(picker.isDrawing && picker.isDrawing())) { try { picker.outline(open && !(S.cur && S.cur.id)); } catch (_) {} }
      if (open) {
        const curId = S.cur && S.cur.id;
        const line = (ring, css, sel) => {
          if (!ring || ring.length < 3) return;
          const pos = ring.map(q => Cesium.Cartesian3.fromDegrees(q[0], q[1]));
          ods.entities.add({ polyline: { positions: pos.concat([pos[0]]), width: sel ? 3.5 : 1.5,
            material: Cesium.Color.fromCssColorString(css).withAlpha(sel ? 1 : 0.5), clampToGround: true } });
        };
        (S.areas || []).forEach(a => { if (a.id !== curId) line(a.ring, a.results && Object.keys(a.results).length ? '#6fd49b' : '#9fb4c8', false); });
        if (curId) { const a = areaById(curId); line(S.cur.ring, a ? (a.results && Object.keys(a.results).length ? '#6fd49b' : '#9fb4c8') : '#ff9a62', true); }
      }
      if (v.scene.requestRender) v.scene.requestRender();
    } catch (e) { console.warn('[areas] outline', e); }
  }
  function ensurePicker() {
    if (picker || !w._areaPicker || !$('ar-picker')) return picker;
    picker = w._areaPicker.create({
      host: $('ar-picker'), processedAreas: false,                 // its own list shows them
      hasFootprint: () => !!PJ().pid,
      footprint: async () => { const pj = PJ(); if (!pj.pid || !w._pjx || !w._pjx.info) return []; let nm = ''; try { nm = w._customLayers.api.projectName(); } catch (_) {} return (await w._pjx.info({ id: pj.pid, name: nm })).footprint || []; },
      onChange: a => {
        if (S.picking) return;
        if (!a) { if (S.cur && !S.cur.id) setCurrent(null); return; }
        const ring = a.polygon && a.polygon.length >= 3 ? a.polygon : [[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[1]], [a.bbox[2], a.bbox[3]], [a.bbox[0], a.bbox[3]]];
        S.cur = { name: (S.draftName || '').trim() || 'New area', ring, src: a.label ? a.label.charAt(0).toUpperCase() + a.label.slice(1) : 'Drawn', crossing: a.crossing };
        S.fix = {}; S.check = null; paint(); outline(); scheduleCheck(); fire('current');
      },
    });
    // The picker's drawing banner shares the Surface route banner's class; hidden, it must not look like a live "picking" banner
    // to other tools (they ask "is any .pjf-banner in the page?").
    const bn = $('ar-picker') && $('ar-picker').querySelector('[id$="pick-banner"]');
    if (bn) { const sync = () => bn.classList.toggle('pjf-banner', !bn.hidden); sync(); new MutationObserver(sync).observe(bn, { attributes: true, attributeFilter: ['hidden'] }); }
    return picker;
  }

  // ── LiDAR ──
  function datasets() {
    try { if (w._surfRoute && w._surfRoute.datasets) return w._surfRoute.datasets(); } catch (_) {}
    try { if (w._vegPanel && w._vegPanel.datasets) return w._vegPanel.datasets(); } catch (_) {}
    return [];
  }
  function lidar() {
    const ds = datasets();
    if (S.lidar == null) S.lidar = ds.length ? [ds[0].url] : [];
    S.lidar = S.lidar.filter(u => ds.some(d => d.url === u) || (curArea() && (curArea().lidar || []).includes(u)));
    return S.lidar.slice();
  }
  function setLidar(urls) { S.lidar = (urls || []).slice(); paint(); scheduleCheck(); fire('lidar'); }

  // ── Check ──
  function scheduleCheck() { clearTimeout(checkT); checkT = setTimeout(check, 250); }
  /** The map detail (options.ground.maps_cell: a number in metres; absent = Auto, the ground's own cell). */
  function withMaps(o) {
    const c = mapsCellOf(S.mapsCell);
    if (c) { o = Object.assign({}, o); o.ground = Object.assign({}, o.ground, { maps_cell: c }); }
    return o;
  }
  function setMapsCell(v) { S.mapsCell = String(v || '').trim(); lset(MKEY, S.mapsCell); paintTools(); const i = $('ar-mdv'); if (i && document.activeElement !== i && S.mapsCell) i.focus(); scheduleCheck(); }
  async function check() {
    if (!S.cur || !S.cur.ring || !S.avail) return null;
    const seq = ++checkSeq;
    let j;
    try { j = await post('/api/areas/check', { ring: S.cur.ring, lidar: lidar(), tools: TOOLS.map(t => t.id), options: withMaps(optionsOf(S.fix)), id: S.cur.id }); }
    catch (e) { j = { ok: false, error: e.message || String(e) }; }
    if (seq !== checkSeq) return S.check;
    S.check = j && j.ok ? j : null; S.checkErr = j && j.ok ? '' : ((j && j.error) || 'The check did not answer.');
    paint();
    return S.check;
  }

  // ── Run ──
  async function run(tools, options) {
    if (S.running) return { ok: false, error: 'busy' };
    if (!S.cur || !S.cur.ring) return { ok: false, error: 'no area' };
    const rows = toolRows(S.check, { ticks: S.ticks, fix: S.fix, area: curArea() });
    tools = tools || plan(rows, S.check, curArea()).tools;
    if (!tools.length) return { ok: false, error: 'nothing ticked' };
    const name = S.cur.id ? S.cur.name : ((S.draftName || '').trim() || S.cur.name || 'New area');
    const isNewRun = !S.cur.id;
    if (!S.cur.id) {                                    // a new area: it is saved in the project first (no areas outside a project)
      if (!hasProject()) { toast('Open a project first: areas are kept in the project.'); return { ok: false, error: 'no project' }; }
      const made = await saveInProject(name, S.cur.ring);
      if (!made) return { ok: false, error: 'not saved' };
      S.cur = curOf(made); S.draftName = '';
    }
    const ca0 = curArea();
    const body = Object.assign({ id: S.cur.id }, isProjectArea(ca0) ? { ring: ca0._fring, feature: ca0._f, name: ca0.name } : {}, { project: (ca0 && ca0.project) || PJ().pid || '', lidar: lidar(), tools, options: withMaps(options || optionsOf(S.fix)) });
    if (tools.includes('prospect') && w._areaProspects) { body.options.prospect = Object.assign({ known: await w._areaProspects.known() }, body.options.prospect || {}); }
    if (tools.includes('bush')) body.options.bush = Object.assign(bushParams(), body.options.bush || {});
    if (tools.includes('terrain')) {          // the typed name, the page's height fix and the source (were only in ⛰ Terrain › Generate)
      const T = Object.assign({}, body.options.terrain || {}), bb = w._areaPicker && w._areaPicker.bboxOf && S.cur && S.cur.ring ? w._areaPicker.bboxOf(S.cur.ring) : null;
      if ((S.tname || '').trim()) T.name = S.tname.trim().slice(0, 60);
      if (S.tcloud) T.source = 'cloud';
      const dz = bb && typeof w._pcDatumDz === 'function' ? w._pcDatumDz((bb[1] + bb[3]) / 2, (bb[0] + bb[2]) / 2) : null;
      if (typeof dz === 'number' && Number.isFinite(dz)) T.z_offset = dz;
      body.options.terrain = T;
    }
    if (w._runOn && w._runOn.choice('area') === 'server') {          // Run on: server: a job in the project folder for the worker (run-on.js)
      const r = await w._runOn.submit('area', body, 'Process: ' + name);
      if (!r.ok) { toast('Could not send it to the server: ' + r.error); return r; }
      toast(r.existing ? `The server already has this job for "${name}": its row is in the Jobs panel.` : `Sent "${name}" to ${r.worker || 'the server'}. It runs there; the results come back through the project folder.`);
      return { ok: true, server: true, job: r.job };
    }
    let j;
    try { j = await post('/api/areas/run', body); } catch (e) { j = { ok: false, error: e.message || String(e) }; }
    if (!j || !j.ok) { toast('Could not start: ' + ((j && j.error) || 'no answer')); return j || { ok: false }; }
    S.running = { runId: j.runId, areaId: j.areaId, name, pct: 0, step: '', notes: [], seen: 0 };
    try { if (w._jobs) w._jobs.add({ id: 'area.' + j.runId, kind: 'area', name: 'Process: ' + name, server: true }); } catch (_) {}
    paint(); fire('run');
    return new Promise(resolve => {
      const tick = async () => {
        let st;
        try { st = await (await fetch('/api/areas/status/' + encodeURIComponent(j.runId))).json(); } catch (_) { setTimeout(tick, 1500); return; }
        const R = S.running; if (!R) return resolve({ ok: false });
        R.pct = +st.progress || R.pct; R.step = st.step || R.step; R.message = st.message || '';
        (st.notes || []).slice(R.seen).forEach(n => toast(n)); R.seen = Math.max(R.seen, (st.notes || []).length); R.notes = st.notes || [];
        if (st.status === 'running' || !st.status) { paintRun(); setTimeout(tick, 700); return; }
        S.running = null;
        const aid = st.areaId || j.areaId;
        if (st.status === 'done') {
          const isNew = isNewRun;
          await refresh();
          const a = areaById(aid);
          if (a) {
            S.cur = curOf(a); S.ticks = {}; S.fix = {}; S.open = a.id;
            const made = tools.map(t => RNAME[t]);
            S.lastRun = { text: (made.join(', ') + ' made for ' + a.name + '.') + (R.notes.length ? ' ' + R.notes.join(' ') : '') };
            toast((isNew ? 'Saved "' + a.name + '" as a processed area' : 'Updated processed area "' + a.name + '"') + ': ' + made.join(', '));
            dispatch({ type: 'show', id: a.id, on: true, has: Object.keys(a.results || {}) });
            tools.forEach(t => { if (SHOWABLE.includes(t)) dispatch({ type: 'showResult', id: a.id, result: t, on: true }); });
          }
          scheduleCheck();
        } else toast('The run stopped: ' + (st.error || st.message || 'see the Jobs panel'));
        paint();
        resolve({ ok: st.status === 'done', areaId: aid, notes: R.notes, error: st.error || null });
      };
      tick();
    });
  }
  /** The bushwhack band / void settings from the lidar-derive section (still there under the list). */
  function bushParams() {
    const n = id => { const e = $(id); return e && e.value !== '' ? +e.value : undefined; };
    const o = { veg_band: [n('lidar_veg_lo'), n('lidar_veg_hi')], void_depth: n('lidar_void_depth'), void_min_points: n('lidar_void_min'), low_cut: n('lidar_low_cut') };
    if (o.veg_band[0] == null) delete o.veg_band;
    Object.keys(o).forEach(k => o[k] === undefined && delete o[k]);
    return o;
  }

  // ── What is shown: one state ──
  function dispatch(a) {
    SHOW = reduce(SHOW, a); lset(SKEY, JSON.stringify(SHOW));
    apply(); paint(); fire('shown');
  }
  function show(id, on) { const a = areaById(id); dispatch({ type: 'show', id, on: on !== false, has: a ? Object.keys(a.results || {}) : null }); }
  function showResult(id, result, on) { dispatch({ type: 'showResult', id, result, on: on !== false }); }

  // Drawing what the state says (only what changed).
  const drawn = { veg: null, terrain: {} };
  const fileBase = (id, r) => '/api/areas/file/' + encodeURIComponent(id) + '/' + r + '/';
  async function apply() {
    if (!S.avail) return;
    const want = drawnOf(SHOW, S.areas), on = (id, r) => want.some(x => x.id === id && x.result === r);
    // vegetation: one set at a time (veg-draw.js draws one)
    const vegWant = want.find(x => x.result === 'veg');
    const D = w._vegDraw;
    if (vegWant && drawn.veg !== vegWant.id && D && D.load) {
      drawn.veg = vegWant.id; const base = fileBase(vegWant.id, 'veg');
      try { const L = await D.load(base); if (L && L.ok === false) toast('The vegetation could not be drawn: ' + (L.error || '')); } catch (e) { console.warn('[areas] veg', e); }
      try { if (w._vegPanel && w._vegPanel.adopt) { let veg = {}; try { veg = await (await fetch(base + 'veg.json')).json(); } catch (_) {} w._vegPanel.adopt({ id: 'area:' + vegWant.id, base, veg, sizes: {} }); } } catch (_) {}
    } else if (!vegWant && drawn.veg && D) {
      drawn.veg = null; try { if (D.clear) D.clear(); } catch (_) {}
      try { if (w._vegPanel && w._vegPanel.adopt) w._vegPanel.adopt(null); } catch (_) {}
    }
    const v = V();
    // bushwhack and ground: map layers in 🗺 Layers (area-maps.js lists them while the area is on)
    // terrain: the Terrain panel's layers (custom-layers.js views), ids recorded by the server in results.terrain
    for (const a of S.areas) {
      const t = a.results && a.results.terrain; if (!t || !CL() || !CL().api) continue;
      const ids = terrainIds(t), want1 = on(a.id, 'terrain');
      if (!ids.length || drawn.terrain[a.id] === want1) continue;
      if (drawn.terrain[a.id] === undefined && !want1) { drawn.terrain[a.id] = false; continue; }
      if (want1 && !(await ensureTerrain(a, t))) { drawn.terrain[a.id] = undefined; dispatch({ type: 'showResult', id: a.id, result: 'terrain', on: false }); continue; }
      drawn.terrain[a.id] = want1;
      try { ids.forEach(id => CL().api.setView(id, { show: want1 })); await CL().sync(); if (w._terrainPanel && w._terrainPanel.render) w._terrainPanel.render(true); } catch (e) { console.warn('[areas] terrain', e); }
    }
    try { if (w._areaProspects) w._areaProspects.sync(want, S.areas); } catch (e) { console.warn('[areas] prospect', e); }
    try { if (w._ridgeDraw) w._ridgeDraw.sync(want, S.areas); } catch (e) { console.warn('[areas] ridge', e); }       // ridgewalking on the globe (ridge-draw.js)
    if (v && v.scene && v.scene.requestRender) v.scene.requestRender();
  }
  // The Terrain panel's keep(): the job's patch(es) and hillshade become layer records (project or My data), once.
  async function ensureTerrain(a, t) {
    const J = t.job; if (!J || !J.terrain || !CL() || !CL().api) return true;   // older record: the layers are expected to exist
    const parts = Array.isArray(J.terrains) && J.terrains.length ? J.terrains : [J.terrain];
    const all = await CL().entries(), has = id => all.some(x => x.id === id);
    const tid = 'ter-' + String(J.terrain.blob).slice(0, 12), hid = 'hs-' + String(J.terrain.blob).slice(0, 12);
    if (has(tid) && (!J.tiles || has(hid))) return true;
    const toMine = !a.project || PJ().pid !== a.project;
    if (a.project && PJ().pid !== a.project) { toast('Open the project of this area to show its terrain.'); return false; }
    const rec = (e, v) => CL().api.record(e, Object.assign({ show: false }, v || {}), toMine ? 'mine' : undefined), nm = J.name || a.name;
    const r4 = b => b.map(n => +(+n).toFixed(8));
    try {
      for (const [k, P] of parts.entries()) if (!has('ter-' + P.blob.slice(0, 12))) await rec({ layer: 'ter-' + P.blob.slice(0, 12), kind: 'terrain', blob: P.blob, bounds: r4(P.bounds), name: parts.length > 1 ? nm + ' (part ' + (k + 1) + ')' : nm });
      if (J.tiles && !has(hid)) await rec({ layer: hid, kind: 'tiles', url: J.tiles.url, bounds: r4(J.tiles.bounds), minZoom: J.tiles.minzoom, maxZoom: J.tiles.maxzoom, name: nm + ' hillshade' }, { alpha: 0.75 });
    } catch (e) { toast('The terrain could not be added: ' + e.message); return false; }
    return true;
  }
  function terrainIds(t) {
    if (Array.isArray(t.layers)) return t.layers.slice();
    const ids = []; if (t.blob) { ids.push('ter-' + String(t.blob).slice(0, 12), 'hs-' + String(t.blob).slice(0, 12)); }
    return ids;
  }
  async function restore() {
    if (S.restored) return; S.restored = true;
    if (S.avail == null) await refresh();
    // forget switches of areas that are gone
    let gone = false; Object.keys(SHOW.areas).forEach(id => { if (!areaById(id) && S.avail) { delete SHOW.areas[id]; gone = true; } });
    if (gone) lset(SKEY, JSON.stringify(SHOW));
    apply(); paint();
  }

  // ── Delete ──
  async function remove(id) {
    const gone = areaById(id);
    if (isProjectArea(gone) && w._pjApi) { await w._pjApi.record('feature.set', { feature: gone._f, removed: true }); }
    const j = await post('/api/areas/delete', { id });
    if (j && j.ok) { dispatch({ type: 'show', id, on: false }); await apply(); if (w._areaProspects) w._areaProspects.forget(id); SHOW = reduce(SHOW, { type: 'forget', id }); lset(SKEY, JSON.stringify(SHOW)); if (S.cur && S.cur.id === id) setCurrent(null); }
    S.delAsk = null; await refresh(); return j;
  }
  async function removeResult(id, result) {
    if (SHOWABLE.includes(result)) { dispatch({ type: 'showResult', id, result, on: false }); await apply(); }
    const j = await post('/api/areas/delete-result', { id, result });
    SHOW = reduce(SHOW, { type: 'forgetResult', id, result }); lset(SKEY, JSON.stringify(SHOW));
    if (result === 'terrain') delete drawn.terrain[id];
    if (result === 'prospect' && w._areaProspects) w._areaProspects.forget(id);
    S.delRes = null; await refresh(); return j;
  }
  function runMore(id) {
    const a = areaById(id); if (!a) return;
    setCurrent(a); S.ticks = {}; missing(a).forEach(k => { S.ticks[k] = true; });
    paint();
    const top = $('ar-sec-area'); if (top && top.scrollIntoView) top.scrollIntoView({ block: 'start' });
  }

  // ── Painting ──
  const tagOf = a => a.project ? (((PJ().projects || []).find(p => p.id === a.project) || {}).name || 'Project') : 'My data';
  /** An area's bushwhack / ground switch: on when any of its maps is shown in 🗺 Layers. */
  function mapEye(id, r) { return eyeOf(SHOW, id) === 'on' && w._areaMaps ? (w._areaMaps.resultState(id, r) || 'half') : ''; }
  function eyeBtn(state, act, id, res, label, small) {
    return `<button type="button" class="ui-eye${small ? ' ui-eye-sm' : ''}${state ? ' ' + state : ''}" data-act="${act}" data-id="${esc(id)}"${res ? ` data-res="${res}"` : ''} title="${esc(label)}" aria-label="${esc(label)}"></button>`;
  }
  function paintArea() {
    const box = $('ar-list'); if (!box) return;
    const row = a => {
      const sel = S.cur && S.cur.id === a.id, res = a.results ? RKEYS.filter(k => a.results[k]) : [], pa = isProjectArea(a);
      const tag = a._state === 'outofdate' ? ' <span class="ar-tag ar-stale" title="The outline was changed in the project since this was made">out of date</span>' : res.length ? ' <span class="ar-tag">processed</span>' : '';
      const made = res.length ? res.map(k => RNAME[k]).join(', ') + ' \u00b7 ' + shortDate(a.updated || a.created) : 'nothing made yet';
      const tools = pa ? `<button type="button" class="ar-x ar-edit" data-act="rename" data-id="${esc(a.id)}" title="Rename this area">\u270e</button><button type="button" class="ar-x" data-act="del" data-id="${esc(a.id)}" title="Delete this area">\u2715</button>`
        : (hasProject() ? `<button type="button" class="ar-btn ar-movein" data-act="movein" data-id="${esc(a.id)}" title="Make it an area of the open project, keeping what was made for it">Move into this project</button>` : '')
          + `<button type="button" class="ar-x" data-act="del" data-id="${esc(a.id)}" title="Delete this area">\u2715</button>`;
      const ask = S.delAsk === a.id ? `<div class="ar-ask">Delete \u201c${esc(a.name)}\u201d${res.length ? ' and what was made for it on this computer' : ''}${pa ? ' (it leaves the project too)' : ''}? <button type="button" class="ar-btn ar-danger" data-act="delyes" data-id="${esc(a.id)}">Yes, delete</button><button type="button" class="ar-btn" data-act="delno">No</button></div>` : '';
      return `<div class="ar-rowwrap" data-area="${esc(a.id)}"><button type="button" class="ar-row${sel ? ' sel' : ''}" data-act="pick" data-id="${esc(a.id)}" role="radio" aria-checked="${!!sel}"><span class="ar-radio"></span><span class="ar-grow"><span class="ar-nm">${esc(a.name)}</span>${tag}<br><span class="ar-dim ar-small">${(+a.km2 || 0).toFixed(2)} km\u00b2 \u00b7 ${esc(made)}</span></span></button><span class="ar-rowtools">${tools}</span>${ask}</div>`;
    };
    const mine = S.areas.filter(isProjectArea), earlier = S.areas.filter(a => !isProjectArea(a));
    let lh = '';
    if (hasProject()) lh += mine.length ? mine.map(row).join('') : '<div class="ar-none">No saved areas in this project yet. Choose a new one below.</div>';
    else lh += '<div class="ar-none" id="ar-noproject">Open a project to save and process areas: they are kept in the project.</div>';
    if (earlier.length) lh += `<div class="ar-sub" id="ar-earlier">Earlier areas (no project)</div>` + earlier.map(row).join('');
    box.innerHTML = lh;
    const pk = $('ar-picker'); if (pk) pk.style.display = hasProject() ? '' : 'none';
    const card = $('ar-card'); if (!card) return;
    if (!S.cur) { card.innerHTML = '<div class="ar-dim">No area chosen. Pick a saved one above, or draw one.</div>'; return; }
    const km2 = w._areaPicker ? w._areaPicker.ringKm2(S.cur.ring) : 0, d = sizeKm(S.cur.ring);
    let h = `<div class="ar-dim">Current area</div><b class="ar-cn">${esc(S.cur.id ? S.cur.name : ((S.draftName || '').trim() || S.cur.name))}</b> <span class="ar-dim">· ${esc(S.cur.src || '')}</span>
      <div class="ar-facts"><span><b>${km2.toFixed(1)}</b> km²</span><span><b>${d[0].toFixed(1)} × ${d[1].toFixed(1)}</b> km (width × height)</span></div>`;
    if (w._weather) h += '<button type="button" class="ar-btn" data-act="wx" data-id="' + esc(S.cur.id || '') + '">Weather</button>';
    if (w._lidarLocal && S.cur.id) h += ' <button type="button" class="ar-linkbtn" data-act="lidarlocal" data-id="' + esc(S.cur.id) + '" title="Download the USGS LiDAR over this area and build a point cloud kept on this computer (LiDAR pane, Local LiDAR)">Make a local LiDAR copy</button>';
    if (S.cur.crossing) h += '<div class="ar-bad">Its edges cross: draw it again so they don’t.</div>';
    const ca = curArea();
    if (!S.cur.id) h += `<input type="text" id="ar-name" class="ar-in" maxlength="60" placeholder="Name it" value="${esc(S.draftName || '')}" aria-label="Area name"><div class="ar-offers"><button type="button" class="ar-btn" data-act="savearea" id="ar-save">Save in the project</button></div><div class="ar-dim">A saved area is kept in the project (\ud83d\udccd Surface \u2192 Process areas) and can be sent to CalTopo from there. Processing saves it too.</div>`;
    else if (ca && ca._state === 'outofdate') h += `<div class="ar-why ar-note" id="ar-stale">Its outline was changed in the project since these results were made: they are for the old outline. Process the area again to bring them up to date.</div>`;
    else if (ca && !isProjectArea(ca)) h += `<div class="ar-dim">An earlier area, not in a project.${hasProject() ? ' \u201cMove into this project\u201d keeps what was made for it.' : ''}</div>`;
    else h += `<div class="ar-dim">${ca && Object.keys(ca.results || {}).length ? 'Its results are listed below.' : 'Saved in the project (\ud83d\udccd Surface \u2192 Process areas); nothing made for it yet.'}</div>`;
    if (card.dataset.h !== h) { const f = doc.activeElement && doc.activeElement.id === 'ar-name'; card.dataset.h = h; card.innerHTML = h; if (f) { const i = $('ar-name'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  function paintLidar() {
    const box = $('ar-lidar'); if (!box) return;
    const ds = datasets(), sel = lidar();
    const html = ds.length ? ds.map(d => `<label class="ar-ck"><input type="checkbox" class="keep-box" data-url="${esc(d.url)}"${sel.includes(d.url) ? ' checked' : ''}><span class="ar-grow" title="${esc(d.url)}">${esc(d.name)}</span></label>`).join('')
      : '<div class="ar-none">Load a point cloud (LiDAR panel) or open a project that has one.</div>';
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
    const cov = S.check && S.check.ground && S.check.ground.coverage;
    $('ar-cov').textContent = cov != null && S.cur ? 'Ticked clouds cover ' + Math.round(cov * 100) + ' % of the current area.' : '';
  }
  /** The Map detail control (under the tools): Auto (the ground's cell) or a typed cell in metres, what it costs. */
  function detailHtml(area) {
    const M = (S.check && S.check.maps) || {}, gc = M.groundCell || (area && area.results && area.results.ground && area.results.ground.cell) || null;
    const km2 = (S.check && S.check.km2) || (area && area.km2) || 0, v = mapsCellOf(S.mapsCell), auto = v === null;
    const made = area && area.results && area.results.ground && area.results.ground.maps;
    let line = '', warn = '';
    if (Number.isNaN(v)) warn = 'Type a cell between 0.2 and 2 m, or choose Auto.';
    else if (!auto && km2) { const c = mapsCost(km2, v, M.density); line = c.text + '.'; if (c.sparse) warn = `The LiDAR is sparse for ${v} m (about ${M.density} ground returns per m²): most cells are filled between returns. ${c.minCell} m or more keeps detail honest.`; }
    else line = 'Slope, hillshade and brush at the ground\'s own cell' + (gc ? ' (' + gc + ' m)' : '') + '.';
    const canRemake = area && area.results && area.results.ground && v && !Number.isNaN(v) && !(made && made.cell === v);
    const remake = canRemake ? (M.pointsStored === false ? '<div class="ar-why">The points of this area are not on this computer: the maps can only be remade with Ground (reads the LiDAR).</div>'
      : `<div class="ar-offers"><button type="button" class="ar-btn" data-act="remaps">Remake the maps at ${v} m (the ground and other results stay)</button></div>`) : '';
    return `<div class="ar-detail" id="ar-detail"><div class="ar-hd"><span class="ar-nm">Map detail</span>
      <label class="ar-md"><input type="radio" name="ar-md" value="auto"${auto ? ' checked' : ''}> Auto${gc ? ' (' + gc + ' m)' : ''}</label>
      <label class="ar-md"><input type="radio" name="ar-md" value="m"${auto ? '' : ' checked'}> <input type="text" id="ar-mdv" inputmode="decimal" size="4" placeholder="0.3" value="${esc(auto ? '' : S.mapsCell)}" aria-label="Map detail in metres"> m</label></div>
      <div class="ar-why">${esc(line)}${made ? ' Now: ' + made.cell + ' m.' : ''}</div>${warn ? `<div class="ar-why ar-note">${esc(warn)}</div>` : ''}${remake}</div>`;
  }
  function paintTools() {
    const box = $('ar-tools'); if (!box) return;
    const area = curArea(), g = groundRow(S.check, area), rows = toolRows(S.check, { ticks: S.ticks, fix: S.fix, area });
    if (!S.cur) { const b0 = $('brush_void_settings'); if (b0 && box.contains(b0)) host.appendChild(b0); box.innerHTML = '<div class="ar-none">Choose an area first.</div>'; paintRun(); return; }
    S.q = S.q || {};
    const q = id => `<button type="button" class="ar-q${S.q[id] ? ' on' : ''}" data-act="q" data-id="${id}" title="What is this?" aria-label="What is this?" aria-expanded="${!!S.q[id]}">?</button>`;
    // Show on map: the switch of what was made for this area (the same switch as in the list under Made)
    const eye = k => { if (!area || !area.results || !area.results[k]) return '';
      const maps = MAPRES.includes(k) && w._areaMaps, st = maps ? mapEye(area.id, k) : eyeOf(SHOW, area.id, k);
      return (SHOWABLE.includes(k) || maps) ? `<span class="ar-show">${eyeBtn(st, 'ressw', area.id, k, 'Show ' + RNAME[k] + ' on the map', true)}</span>` : ''; };
    let h = `<div class="ar-item ${g.st}" data-tool="ground"><div class="ar-hd"><span class="ar-lock" title="Always first">🔒</span><span class="ar-nm">Ground and maps</span>${q('ground')}<span class="ar-chip ${g.st}">${g.chip}</span>${eye('ground')}</div>${S.q.ground ? '<div class="ar-why ar-desc">The bare ground from the LiDAR and its maps (hillshade, slope, LiDAR quality). Made once, first; everything else here and a map for the phone reuse it.</div>' : ''}<div class="ar-why">${esc(g.why)}</div></div>`;
    rows.slice().sort((a, b) => SHOWN_ORDER.indexOf(a.id) - SHOWN_ORDER.indexOf(b.id)).forEach(r => {
      h += `<div class="ar-item ${r.st}" data-tool="${r.id}"><div class="ar-hd"><input type="checkbox" class="keep-box" data-act="tick" data-id="${r.id}"${r.ticked ? ' checked' : ''}${r.disabled ? ' disabled' : ''} aria-label="${esc(r.name)}"><span class="ar-ic">${r.icon}</span><span class="ar-nm">${esc(r.name)}</span>${r.desc ? q(r.id) : ''}<span class="ar-chip ${r.st}">${esc(r.chip)}</span>${eye(r.id)}</div>`;
      if (r.desc && S.q[r.id]) h += `<div class="ar-why ar-desc">${esc(r.desc)}</div>`;
      if (r.why) h += `<div class="ar-why">${esc(r.why)}</div>`;
      if (r.offers) h += `<div class="ar-offers">${r.offers.map((o, i) => `<button type="button" class="ar-btn" data-act="fix" data-id="${r.id}" data-i="${i}">${esc(o.label || o.key)}</button>`).join('')}</div>`;
      if (r.used) h += `<div class="ar-offers"><button type="button" class="ar-btn" data-act="unfix" data-id="${r.id}">Back to the normal setting</button></div>`;
      if (r.id === 'terrain') { const tc = String((S.fix.terrain && S.fix.terrain.options && S.fix.terrain.options.cell) || 1);      // cell size (was only in ⛰ Terrain › Generate)
        h += `<div class="ar-set ar-why">Cell <select id="ar-tcell" class="ar-in" aria-label="Terrain cell size">${['0.5', '1', '2'].map(v => `<option value="${v}"${v === tc ? ' selected' : ''}>${v} m</option>`).join('')}</select> Name <input type="text" id="ar-tname" class="ar-in" maxlength="60" placeholder="the area's name" value="${esc(S.tname || '')}" aria-label="Terrain name"><br><label title="Off: made from this area's Ground (faster, matches the other results). On: read from the point cloud itself, exactly as the old ⛰ Generate form did."><input type="checkbox" id="ar-tcloud"${S.tcloud ? ' checked' : ''}> From the point cloud (as the old Generate)</label></div>`; }
      if (r.id === 'bush') h += '<div class="ar-set" id="ar-set-bush"></div>';       // its settings (#brush_void_settings of index.html) fold in here
      h += '</div>';
    });
    h += detailHtml(area);
    if (S.checkErr) h += `<div class="ar-bad">${esc(S.checkErr)}</div>`;
    const bs = $('brush_void_settings'); if (bs && box.contains(bs)) host.appendChild(bs);     // kept while the rows are written again
    box.innerHTML = h;
    const slot = $('ar-set-bush'); if (bs && slot) slot.appendChild(bs);
    paintRun();
  }
  function paintRun() {
    const t = $('ar-runtxt'), b = $('ar-run'); if (!t || !b) return;
    const R = S.running, bar = $('ar-runbar');
    try { if (w._runOn) w._runOn.attach($('ar-runon'), 'area', { lidar: lidar() }); } catch (_) {}     // Run on: this computer / server (run-on.js)
    if (R) { t.textContent = (R.step ? (RNAME[R.step] || R.step) + ': ' : '') + Math.round(R.pct || 0) + ' %'; b.disabled = true; b.textContent = 'Running…'; bar.style.setProperty('--ar-pct', (R.pct || 0) + '%'); bar.classList.add('running'); return; }
    bar.classList.remove('running');
    const p = plan(toolRows(S.check, { ticks: S.ticks, fix: S.fix, area: curArea() }), S.check, curArea());
    t.textContent = S.cur ? p.text : 'Choose an area.'; b.textContent = 'Process area';
    const ca = curArea(), noLidarOk = p.tools.every(t => t === 'prospect') && !!(ca && ca.results && ca.results.ground);   // Prospects reads only the area's ground and points
    b.disabled = !S.cur || !p.tools.length || !!(S.cur && S.cur.crossing) || (!lidar().length && !noLidarOk);
    const lr = $('ar-last'); if (lr) { lr.hidden = !S.lastRun; lr.textContent = S.lastRun ? 'Run finished: ' + S.lastRun.text : ''; }
  }
  function resultRows(a) {
    return RKEYS.filter(k => a.results && a.results[k]).map(k => {
      const r = a.results[k], maps = MAPRES.includes(k) && w._areaMaps && (w._areaMaps.hasMaps(a.id, k) || eyeOf(SHOW, a.id) !== 'on'), showable = SHOWABLE.includes(k) || maps, st = maps ? mapEye(a.id, k) : eyeOf(SHOW, a.id, k);
      const extra = k === 'ground' ? ' · used by the others' + (r.pits ? ' · ' + r.pits + ' possible pits' : '') : '';
      const vegNote = k === 'veg' ? '<div class="ar-dim ar-small">One vegetation set is drawn at a time: showing this one hides another area’s.</div>' : '';
      const notes = (r.notes || []).map(n => `<div class="ar-note">${esc(n)}</div>`).join('');
      const del = S.delRes === a.id + ':' + k
        ? `<button type="button" class="ar-btn ar-danger" data-act="delresyes" data-id="${esc(a.id)}" data-res="${k}">Yes, delete</button><button type="button" class="ar-btn" data-act="delresno">No</button>`
        : `<button type="button" class="ar-x" data-act="delres" data-id="${esc(a.id)}" data-res="${k}" title="Delete this result">✕</button>`;
      const pros = k === 'prospect' ? `<div class="ar-prospect" data-area="${esc(a.id)}"></div>`
        : k === 'ridge' ? `<span class="ar-dim ar-small"> · ${(r.counts && r.counts.features || 0).toLocaleString()} features</span>${r.quality ? `<div><button type="button" class="ar-qual" data-act="quality" data-id="${esc(a.id)}" title="How many passes cover the area, which were flagged, how much ground the LiDAR saw, whether a read failed">LiDAR quality</button><span class="ar-dim ar-small"> · ${r.quality.passes} passes${r.quality.flagged ? ', ' + r.quality.flagged + ' flagged' : ''}${r.quality.tiles_blank ? ', ' + r.quality.tiles_blank + ' tiles blank' : ''}</span></div>` : ''}<div class="ar-ridge" data-area="${esc(a.id)}"></div>` : '';      // its switches (ridge-draw.js mounts them while it is drawn)
      return `<div class="ar-rr" data-res="${k}"><span class="ar-grow">${RNAME[k]}${r.coarse ? ' <span class="ar-coarse" title="Made with a coarser setting">coarse</span>' : ''}<br><span class="ar-dim">${fmtMB(r.bytes)} · ${shortDate(r.date)}${extra}</span>${vegNote}${notes}${pros}</span>${showable ? eyeBtn(st, 'ressw', a.id, k, 'Show ' + RNAME[k] + ' of ' + a.name, true) : '<span class="ar-dim">kept</span>'}${del}</div>`;
    }).join('');
  }
  function paintProcs() {
    const box = $('ar-procs'); if (!box) return;
    const list = S.areas.filter(a => a.results && Object.keys(a.results).length);
    if (!list.length) { box.innerHTML = '<div class="ar-none">Nothing yet. Run a tool and its area is kept here.</div>'; return; }
    const done = () => { try { if (w._areaProspects) w._areaProspects.mount(box); } catch (e) { console.warn('[areas] prospect mount', e); }
      try { if (w._ridgeDraw) w._ridgeDraw.mount(box); } catch (e) { console.warn('[areas] ridge mount', e); } };
    box.innerHTML = list.map(a => {
      const open = S.open === a.id, ks = RKEYS.filter(k => a.results[k]);
      let h = `<div class="ar-proc" data-id="${esc(a.id)}"><div class="ar-ph">${eyeBtn(eyeOf(SHOW, a.id), 'procsw', a.id, null, 'Show ' + a.name + ' on the map')}
        <button type="button" class="ar-pm" data-act="procopen" data-id="${esc(a.id)}" aria-expanded="${open}"><span class="ar-pt"><span class="ar-nm">${esc(a.name)}</span><span class="ar-tag">${esc(tagOf(a))}</span><span class="ar-chev${open ? ' open' : ''}">›</span></span>
        <span class="ar-dim">${(+a.km2 || 0).toFixed(1)} km² · ${shortDate(a.updated || a.created)}</span>
        <span class="ar-chips">${ks.map(k => `<span class="ar-mini">${RNAME[k]}${k === 'prospect' && a.results[k].counts ? ' ' + ['A', 'B', 'C'].map(c => c + ' ' + (a.results[k].counts[c] || 0)).join(' · ') : ''}${a.results[k].coarse ? ' <i title="coarse">◦</i>' : ''}</span>`).join('')}</span></button></div>`;
      if (open) {
        h += `<div class="ar-pb">${resultRows(a)}<div class="ar-btns"><button type="button" class="ar-btn" data-act="more" data-id="${esc(a.id)}">Run more tools here</button>`
          + (w._weather ? `<button type="button" class="ar-btn" data-act="wx" data-id="${esc(a.id)}">Weather</button>` : '')
          + (S.delAsk === a.id ? `<span class="ar-dim">Delete all results?</span><button type="button" class="ar-btn ar-danger" data-act="delyes" data-id="${esc(a.id)}">Yes, delete</button><button type="button" class="ar-btn" data-act="delno">No</button>`
            : `<button type="button" class="ar-btn" data-act="del" data-id="${esc(a.id)}">Delete</button>`) + '</div></div>';
      }
      return h + '</div>';
    }).join('');
    done();
  }
  /** Layers / Terrain groups: rows of loaded (switched on) areas, the same switches. */
  function paintGroups() {
    const row = (a, k, label) => `<div class="ar-grow-row" data-id="${esc(a.id)}" data-res="${k}">${eyeBtn(eyeOf(SHOW, a.id, k), 'ressw', a.id, k, 'Show ' + label + ' of ' + a.name, true)}<span class="ar-grow"><span class="ar-nm">${esc(label)}</span><br><span class="ar-dim">${esc(a.name)} · ${fmtMB(a.results[k].bytes)} · ${shortDate(a.results[k].date)}</span></span></div>`;
    const loaded = S.areas.filter(a => eyeOf(SHOW, a.id) === 'on');
    const T = $('areas-terrain-host');
    if (T) {
      const rows = loaded.filter(a => a.results.terrain).map(a => row(a, 'terrain', 'Terrain + hillshade'));
      T.hidden = !S.avail;
      T.innerHTML = `<div class="lp-section"><div class="lp-section-header"><span class="lp-section-arrow">▾</span> Terrain of loaded areas</div><div class="lp-section-body open ar-box">${rows.join('') || '<div class="ar-none">No loaded area has terrain yet. In 🔬 Analyze, switch a processed area on, or run Terrain + hillshade.</div>'}</div></div>`;
    }
  }
  function paint() {
    if (!host || !S.avail) { paintGroups(); return; }
    paintArea(); paintLidar(); paintTools(); paintProcs(); paintGroups();
  }

  // ── Building ──
  function mk() {
    host = $('areas-host'); if (!host) return;
    host.hidden = true;
    const bs0 = $('brush_void_settings');
    host.innerHTML = `<div class="ar-box">
      <h3 class="ar-h" id="ar-sec-area">1 · Area <small>saved areas, or choose a new one</small></h3>
      <div class="ar-list" id="ar-list" role="radiogroup" aria-label="Saved areas"></div>
      <div id="ar-picker" class="ar-picker"></div>
      <div class="ar-card" id="ar-card"></div>
      <h3 class="ar-h">2 · LiDAR <small>loaded now + project clouds</small></h3>
      <div class="ar-list" id="ar-lidar"></div><div class="ar-dim" id="ar-cov"></div>
      <h3 class="ar-h">3 · What to make <small>tick, then Process area</small></h3>
      <div class="ar-list" id="ar-tools"></div>
      <div class="ar-runbar" id="ar-runbar"><span class="ar-dim" id="ar-runtxt"></span><span id="ar-runon"></span><button type="button" class="ar-btn ar-go" id="ar-run">Process area</button></div>
      <div class="ar-last" id="ar-last" hidden></div>
      <h3 class="ar-h" id="ar-sec-made">Made · Show on map <small>what was made on this computer, a switch each</small></h3>
      <div class="ar-list" id="ar-procs"></div>
      <div class="ar-runbar"><span class="ar-dim" id="ar-imptxt"></span><button type="button" class="ar-btn" data-act="import" id="ar-import" title="An area package (FLEX-area-….zip) made on another FLEX: its ground, vegetation, bushwhack and prospects">Import a processed area…</button></div></div>`;
    if (bs0) host.appendChild(bs0);                 // waits here (hidden) until the Brush row is drawn
    host.addEventListener('click', onClick);
    host.addEventListener('change', e => {
      const t = e.target;
      if (t.closest('#ar-lidar')) setLidar([...host.querySelectorAll('#ar-lidar input:checked')].map(x => x.dataset.url));
      else if (t.dataset.act === 'tick') { S.ticks[t.dataset.id] = t.checked; paintRun(); }
      else if (t.name === 'ar-md') { if (t.value === 'auto') setMapsCell(''); else { const i = $('ar-mdv'); setMapsCell((i && i.value) || '0.5'); } }
      else if (t.id === 'ar-mdv') setMapsCell(t.value);
      else if (t.id === 'ar-tname') S.tname = t.value;
      else if (t.id === 'ar-tcloud') S.tcloud = t.checked;
      else if (t.id === 'ar-tcell') { const v = +t.value; if (v === 1) delete S.fix.terrain; else S.fix.terrain = { key: 'cell-' + v, label: v + ' m cells', options: { cell: v } }; S.ticks.terrain = true; paint(); check(); }
    });
    host.addEventListener('input', e => { if (e.target.id === 'ar-name') { S.draftName = e.target.value; paintRun(); } });
    ['areas-terrain-host'].forEach(id => { const e = $(id); if (e) e.addEventListener('click', onClick); });
  }
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
    const act = b.dataset.act, id = b.dataset.id;
    if (act === 'pick') { const a = areaById(id); if (a) { setCurrent(a); try { const v = V(), bb = w._areaPicker.bboxOf(a.ring); v.camera.flyTo({ destination: Cesium.Rectangle.fromDegrees(bb[0], bb[1], bb[2], bb[3]), duration: 1.2 }); } catch (_) {} } }
    else if (act === 'fix') { const c = S.check && S.check.tools && S.check.tools[id], o = c && c.offers && c.offers[+b.dataset.i]; if (o) { S.fix[id] = o; S.ticks[id] = true; paint(); await check(); } }
    else if (act === 'unfix') { delete S.fix[id]; paint(); await check(); }
    else if (act === 'q') { S.q = S.q || {}; S.q[id] = !S.q[id]; paintTools(); }
    else if (act === 'procsw') show(id, eyeOf(SHOW, id) !== 'on');
    else if (act === 'remaps') { run(['maps']); }
    else if (act === 'quality') { const a = areaById(id); if (w._lidarQuality) w._lidarQuality.open(id, a ? a.name : ''); }
    else if (act === 'ressw' && MAPRES.includes(b.dataset.res) && w._areaMaps) {      // bushwhack / ground: their map layers in 🗺 Layers (area-maps.js)
      const r = b.dataset.res, on = mapEye(id, r) !== 'on';
      if (on && eyeOf(SHOW, id) !== 'on') { show(id, true); await w._areaMaps.refresh(); }
      await w._areaMaps.setResult(id, r, on);
    }
    else if (act === 'ressw') { const r = b.dataset.res; showResult(id, r, eyeOf(SHOW, id, r) !== 'on'); }
    else if (act === 'procopen') { S.open = S.open === id ? null : id; paintProcs(); }
    else if (act === 'more') runMore(id);
    else if (act === 'lidarlocal') { const a = (id && areaById(id)) || S.cur; if (a && w._lidarLocal) w._lidarLocal.open({ name: a.name, ring: a.ring }); }
    else if (act === 'wx') { const a = (id && areaById(id)) || S.cur; if (a && w._weather) w._weather.open({ name: a.name, ring: a.ring }); }
    else if (act === 'del') { S.delAsk = id; paintArea(); paintProcs(); }
    else if (act === 'delno') { S.delAsk = null; paintArea(); paintProcs(); }
    else if (act === 'delyes') remove(id);
    else if (act === 'delres') { S.delRes = id + ':' + b.dataset.res; paintProcs(); }
    else if (act === 'delresno') { S.delRes = null; paintProcs(); }
    else if (act === 'delresyes') removeResult(id, b.dataset.res);
    else if (act === 'import') importArea();
    else if (act === 'savearea') { if (S.cur && !S.cur.id) { const made = await saveInProject((S.draftName || '').trim() || S.cur.name || 'Area', S.cur.ring); if (made) { S.draftName = ''; setCurrent(made); } } }
    else if (act === 'movein') { const a = await moveIn(id); if (a) { setCurrent(a); toast('\u201c' + a.name + '\u201d is now an area of this project.'); } }
    else if (act === 'rename') { const a = areaById(id), ask = w._pjApi && w._pjApi.dialog; if (!a) return;
      let nm = null;
      if (ask) { const r = await ask({ title: 'Rename the area', input: { value: a.name }, buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] }); nm = r && r.button === 'ok' ? r.value : null; } else nm = w.prompt('Name of the area', a.name);
      if (nm && nm.trim()) await renameArea(id, nm); }
  }
  /** An area package (tools/area_pack.js) from another FLEX → POST /api/areas/import; an id already here asks before replacing. */
  function importArea() {
    const inp = doc.createElement('input'); inp.type = 'file'; inp.accept = '.zip,application/zip';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const say = t => { const e = $('ar-imptxt'); if (e) e.textContent = t; };
      const send = over => fetch('/api/areas/import' + (over ? '?overwrite=1' : ''), { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: f }).then(r => r.json().then(j => ({ st: r.status, j })));
      say('Importing ' + f.name + '…');
      try {
        let r = await send(false);
        if (r.st === 409 && w.confirm('This area is already here. Replace it with the one in ' + f.name + '? (The old one is kept in its folder, renamed.)')) r = await send(true);
        if (!r.j.ok) { say(''); toast('Not imported: ' + (r.j.error || 'error')); return; }
        say(''); toast('Imported “' + r.j.area.name + '” (' + r.j.written.length + ' files). Switch it on in Processed areas.');
        await refresh();
      } catch (err) { say(''); toast('Not imported: ' + (err.message || err)); }
    };
    inp.click();
  }
  doc.addEventListener('click', e => { if (e.target && e.target.id === 'ar-run') run(); });
  // A Process area run on the server has come back (run-on.js took its area package in): list it and show it, as after a local run.
  w.addEventListener('flex-worker-collected', async e => {
    const d = e.detail || {}; if (d.kind !== 'area' || !d.job) return;
    const aid = d.job.params && d.job.params.id;
    await refresh();
    const a = aid && areaById(aid); if (!a) return;
    toast('From the server: ' + (d.job.summary || 'results for "' + a.name + '"'));
    dispatch({ type: 'show', id: a.id, on: true, has: Object.keys(a.results || {}) });
    (d.job.params.tools || []).forEach(t => { if (SHOWABLE.includes(t)) dispatch({ type: 'showResult', id: a.id, result: t, on: true }); });
  });

  const css = doc.createElement('style');
  css.textContent = `
  #lidarDeriveCollapsible.areas-on .areas-old { display: none !important; }
  #areas-host[hidden], #areas-terrain-host[hidden] { display: none; }
  .ar-box { color: #e8ece9; font-size: 12px; padding: 2px 2px 6px; }
  .ar-h { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: rgba(255,255,255,.72); margin: 12px 0 5px; }
  .ar-h small { text-transform: none; letter-spacing: 0; font-weight: 400; color: rgba(255,255,255,.5); margin-left: 4px; }
  .ar-list { border: 1px solid rgba(255,255,255,.12); border-radius: 6px; overflow: hidden; }
  .ar-row, .ar-ck { display: flex; align-items: center; gap: 8px; width: 100%; background: none; border: 0; border-top: 1px solid rgba(255,255,255,.12); color: inherit; padding: 6px 9px; text-align: left; cursor: pointer; font: inherit; }
  .ar-list > :first-child { border-top: 0; }
  .ar-row.sel { background: rgba(255,154,98,.12); }
  .ar-radio { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,.5); flex: none; }
  .ar-row.sel .ar-radio { border-color: #ff9a62; box-shadow: inset 0 0 0 3px #1b1d22, inset 0 0 0 6px #ff9a62; }
  .ar-grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .ar-nm { font-weight: 600; }
  .ar-qual { background: none; border: 0; padding: 0; color: #7fd3a3; font-size: 11px; cursor: pointer; text-decoration: underline; }
  .ar-dim { color: rgba(255,255,255,.58); font-size: 11px; } .ar-small { font-size: 10.5px; }
  .ar-none { color: rgba(255,255,255,.45); font-size: 11px; padding: 6px 9px; }
  .ar-tag { font-size: 10px; color: rgba(255,255,255,.6); border: 1px solid rgba(255,255,255,.15); border-radius: 9px; padding: 0 6px; white-space: nowrap; }
  .ar-picker { margin-top: 7px; }
  .ar-rowwrap { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; }
  .ar-rowwrap > .ar-row { flex: 1 1 0; min-width: 0; text-align: left; }
  .ar-rowtools { display: inline-flex; align-items: center; gap: 2px; flex: 0 0 auto; }
  .ar-ask { flex: 1 1 100%; font-size: 11px; padding: 3px 4px 5px; }
  .ar-sub { margin: 8px 0 3px; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; opacity: .6; }
  .ar-tag.ar-stale { background: rgba(232,163,61,.25); color: #f0b65a; }
  .ar-small { font-size: 10px; }
  .ar-q { width: 15px; height: 15px; line-height: 13px; margin-left: 5px; padding: 0; border-radius: 50%; border: 1px solid rgba(255,255,255,.35); background: none; color: rgba(255,255,255,.75); font-size: 10px; cursor: pointer; flex: 0 0 auto; }
  .ar-q.on { background: rgba(255,255,255,.18); }
  .ar-show { margin-left: 6px; display: inline-flex; align-items: center; }
  .ar-set .lp-section { margin: 3px 0 0 21px; }
  #areas-host > #brush_void_settings { display: none; }
  .ar-card { border: 1px solid rgba(255,255,255,.12); border-radius: 6px; padding: 8px 9px; background: rgba(255,255,255,.04); margin-top: 7px; }
  .ar-cn { font-size: 13.5px; } .ar-facts { display: flex; flex-wrap: wrap; gap: 3px 14px; margin: 3px 0; } .ar-facts b { font-size: 14px; font-variant-numeric: tabular-nums; }
  .ar-in { width: 100%; background: #1a1a2e; color: #eee; border: 1px solid #444; border-radius: 4px; padding: 4px 6px; font-size: 11.5px; margin: 5px 0 3px; box-sizing: border-box; }
  .ar-item { border-top: 1px solid rgba(255,255,255,.12); padding: 7px 9px; display: flex; flex-direction: column; gap: 4px; }
  .ar-hd { display: flex; align-items: center; gap: 7px; } .ar-hd .ar-nm { flex: 1; min-width: 0; }
  .ar-lock { width: 13px; font-size: 9px; text-align: center; opacity: .7; } .ar-ic { width: 14px; text-align: center; opacity: .8; }
  .ar-why { color: rgba(255,255,255,.58); font-size: 11px; padding-left: 21px; }
  .ar-item.bad .ar-why { color: #ef7b6e; } .ar-item.warn .ar-why { color: #f2c24e; }
  .ar-chip { font-size: 10px; font-weight: 650; border-radius: 10px; padding: 1px 7px; white-space: nowrap; }
  .ar-chip.ok { background: rgba(63,174,110,.2); color: #6fd49b; } .ar-chip.warn { background: rgba(242,194,78,.2); color: #f2c24e; }
  .ar-chip.bad { background: rgba(239,123,110,.2); color: #ef7b6e; } .ar-chip.wait { background: rgba(255,255,255,.08); color: rgba(255,255,255,.6); }
  .ar-offers, .ar-btns { display: flex; flex-wrap: wrap; gap: 5px; padding-left: 21px; align-items: center; } .ar-btns { padding: 6px 0 2px; }
  .ar-btn { background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.18); color: #e8ece9; border-radius: 5px; padding: 3px 9px; font-size: 11px; cursor: pointer; }
  .ar-offers .ar-btn { border-color: rgba(242,194,78,.5); }
  .ar-linkbtn { background: none; border: 0; padding: 0 2px; color: #8ab4f8; font-size: 10.5px; cursor: pointer; text-decoration: underline; }
  .ar-btn:disabled { opacity: .45; cursor: default; } .ar-danger { border-color: #ef7b6e; color: #ef7b6e; }
  .ar-go { background: #2f8f57; border-color: #3fae6e; color: #fff; font-weight: 600; padding: 5px 12px; }
  .ar-runbar { position: sticky; bottom: 0; z-index: 2; display: flex; gap: 10px; align-items: center; padding: 9px 2px 6px; margin-top: 6px; background: linear-gradient(transparent, rgba(20,22,26,.97) 22%); }
  .ar-runbar .ar-dim { flex: 1; }
  .ar-runbar.running { background: linear-gradient(90deg, rgba(63,174,110,.25) var(--ar-pct, 0%), rgba(20,22,26,.97) var(--ar-pct, 0%)); border-radius: 5px; }
  .ar-last { border-left: 3px solid #3fae6e; padding: 3px 8px; font-size: 11px; color: rgba(255,255,255,.75); margin-top: 6px; }
  .ar-bad { color: #ef7b6e; font-size: 11px; padding: 4px 9px; }
  .ar-proc { border-top: 1px solid rgba(255,255,255,.12); } .ar-proc:first-child { border-top: 0; }
  .ar-ph { display: flex; gap: 8px; align-items: flex-start; padding: 7px 9px; } .ar-ph .ui-eye { margin-top: 2px; }
  .ar-pm { flex: 1; min-width: 0; background: none; border: 0; color: inherit; text-align: left; padding: 0; cursor: pointer; font: inherit; display: flex; flex-direction: column; gap: 3px; }
  .ar-pt { display: flex; gap: 6px; align-items: center; } .ar-pt .ar-nm { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .ar-chev { display: inline-block; transition: transform .15s; color: rgba(255,255,255,.6); } .ar-chev.open { transform: rotate(90deg); }
  .ar-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .ar-mini { background: rgba(255,255,255,.09); border-radius: 9px; padding: 0 7px; font-size: 10px; } .ar-mini i { font-style: normal; color: #f2c24e; }
  .ar-pb { padding: 0 9px 7px 41px; }
  .ar-rr, .ar-grow-row { display: flex; gap: 8px; align-items: center; padding: 5px 0; border-top: 1px solid rgba(255,255,255,.07); }
  .ar-grow-row { padding: 5px 4px; }
  .ar-desc { padding-left: 21px; }
  .ar-note { color: #f2c24e; font-size: 10.5px; }
  .ar-detail { padding: 6px 9px; border-top: 1px solid rgba(255,255,255,.08); } .ar-detail .ar-hd { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; } .ar-md { display: inline-flex; gap: 4px; align-items: center; font-size: 11px; } #ar-mdv { width: 46px; background: rgba(255,255,255,.07); color: inherit; border: 1px solid rgba(255,255,255,.2); border-radius: 4px; padding: 1px 4px; }
  .ar-coarse { font-size: 9.5px; color: #f2c24e; border: 1px solid rgba(242,194,78,.5); border-radius: 8px; padding: 0 5px; }
  .ar-x { background: none; border: 0; color: rgba(255,255,255,.45); cursor: pointer; font-size: 11px; padding: 0 2px; } .ar-x:hover { color: #ef7b6e; }`;
  doc.head.appendChild(css);

  w._areas = { available: () => !!S.avail, list: () => S.areas.slice(), refresh, current, setCurrent, lidar, setLidar, check, run, show, showResult,
    ticks: () => Object.assign({}, S.ticks), setTicks: o => { S.ticks = Object.assign({}, o || {}); paint(); }, mapsCell: () => S.mapsCell, setMapsCell,   // presets (process-panel.js)
    lidarPicked: () => (S.lidar || []).slice(),      // the choice as it stands, without reading the list of clouds again
    projectAreas: () => S.areas.filter(isProjectArea), earlierAreas: () => S.areas.filter(a => !isProjectArea(a)), saveInProject, moveIn, rename: renameArea,
    shown: () => JSON.parse(JSON.stringify(SHOW)), eyeOf: (id, r) => eyeOf(SHOW, id, r), remove, removeResult, runMore, restore, pure,
    state: () => S };

  const start = () => {
    mk();
    const watch = (id, fn) => { const p = $(id); if (p) new MutationObserver(() => { if (p.classList.contains('show')) fn(); }).observe(p, { attributes: true, attributeFilter: ['class'] }); };
    const opened = async () => { await restore(); if (S.avail) { ensurePicker(); hideOld(); await refresh(); if (picker) picker.refresh(); paint(); if (S.cur && !S.check) scheduleCheck(); } };
    watch('lidarDeriveCollapsible', opened);
    { const p = $('lidarDeriveCollapsible'); if (p) new MutationObserver(() => outline()).observe(p, { attributes: true, attributeFilter: ['class'] }); }
    watch('mapLayersCollapsible', () => restore());
    watch('terrainCollapsible', () => restore());
    ['flex-layer-view', 'flex-area-maps'].forEach(ev => w.addEventListener(ev, () => { if (S.avail) paint(); }));
    w.addEventListener('flex-project-changed', () => { if (S.avail != null) { refresh().then(apply); if (picker) picker.refresh(); } });
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : null);
