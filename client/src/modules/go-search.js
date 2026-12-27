// go-search.js — G: one search box for FLEX's functions, the project's items and places on the map.
//
// Press G on the map (not while typing). A box opens at the top with three columns side by side:
//   Functions — every panel, section and button of the menus, and the keyboard keys, each with where it lives
//               ("LiDAR › Incidence Angle"). Picking one opens its panel, unfolds its section and points at it;
//               nothing is pressed for you. A key is only shown ("press Z"): keys act at the camera, so they
//               stay on the keyboard.
//   Project   — caves, stations of the loaded caves, leads, surface features and documents of the open project.
//               Picking one flies there and opens its card (or the document).
//   Map       — typed coordinates (lat, long in decimal degrees, or UTM "14T 500000 5000000"), read here on
//               this computer, and a row "Search places online for …". Nothing typed in G leaves this computer
//               while you type (a cave name typed to find it must never reach an online service): Cesium's place
//               search (the same as the box at the top right) runs only when you pick that row, by Enter in the
//               Map column or a click. Picking a place or coordinates drops a search pin there and flies in, as
//               that box does (search-pins.js).
// Every result says what it is (Panel, Button, Key, Cave, Lead, Place …). ↑ ↓ move, Tab / Shift+Tab change
// column, Enter picks, Esc closes. The online row is never selected for you (not by typing, not by Tab): it
// takes ↓ in the Map column, then Enter, or a click. With nothing typed, Functions lists the panels (a way to browse) and
// Project lists the caves.
//
// Pure exports (node-testable): PANELS, KEYS, normalize, scoreText, searchItems, parseCoordinates, mapRows, sectionPath.
// Setup: setupGoSearch({ Cesium, cesiumViewer, dropSearchPin }) -> { open, close, isOpen }

import { utmToLatLon } from './compass-plt.js';

// ── The menu tree as the strip shows it today ───────────────────────────────
// sel: the panel's element (what window._rail.open takes); dock: opens in the dock at the bottom left;
// tab: a tab of the icon named (📁 Project holds Project / Docs / Review, Map holds Layers / Terrain; flex-rail.js).
// words: other names people look for it by. pj: needs a project open.
export const PANELS = [
  { sel: '#projectCollapsible', name: 'Project', words: 'projects open switch new folder stats open a project folder shared google drive dropbox' },
  { sel: '#mapLayersCollapsible', name: 'Layers', tab: 'Map', words: 'map layers base overlay imagery satellite opacity' },
  { sel: '#terrainCollapsible', name: 'Terrain', tab: 'Map', words: 'map dem ground elevation hillshade' },
  { sel: '#offlineCollapsible', name: 'Offline maps', tab: 'Map', words: 'map offline cache save tiles point clouds browse no signal' },
  { sel: '#lidarCollapsible', name: 'LiDAR', words: 'point cloud classes incidence splat scene' },
  { sel: '#featuresCollapsible', name: 'Surface', words: 'points lines areas caltopo kml gpx geojson data files' },
  { sel: '#caveCollapsible', name: 'Caves', words: 'survey plt dat compass import stations' },
  { sel: '#docsCollapsible', name: 'Docs', tab: 'Project', pj: true, words: 'documents files folder scans sketches photos inbox' },
  { sel: '#leadsCollapsible', name: 'Leads', words: 'leads inventory review lead file classify' },
  { sel: '#reviewCollapsible', name: 'Review', tab: 'Project', pj: true, words: 'suggestions segments approve' },
  { sel: '#processCollapsible', name: 'Process', words: 'area ground brush trees ridgewalking prospects phone map jobs' },
  { sel: '#perfCollapsible', name: 'Speed', dock: 'perf', words: 'performance frame rate slow fps' },
  { sel: '#settingsCollapsible', name: 'Settings', dock: 'settings', words: 'units spacemouse look classic preferences' },
  { sel: '#flex-guide', name: 'Help', dock: 'help', words: 'guide manual keys' },
];

// ── The keys (cesium-interactions.js, plus Esc and G) ──────────────────────
// Shown in Functions so they can be found; picking one only says which key to press.
export const KEYS = [
  { key: 'F', name: 'Fly mode on/off', words: 'fly flight' },
  { key: 'W A S D', name: 'Fly forward / left / back / right', words: 'move fly' },
  { key: 'Q E', name: 'Fly down / up', words: 'move fly altitude' },
  { key: 'H', name: 'Hide or show the globe and sky', words: 'terrain globe hide' },
  { key: 'L', name: 'LiDAR datasets on/off', words: 'lidar' },
  { key: 'O', name: 'OpenTopo datasets on/off', words: 'opentopo' },
  { key: 'N', name: 'Compass style', words: 'compass north' },
  { key: 'M', name: 'Minimap show/hide', words: 'minimap mini map' },
  { key: 'Z', name: 'Small point at the camera (no name)', words: 'point poi mark camera' },
  { key: 'X', name: 'Medium point at the camera (asks for a name)', words: 'point poi mark camera' },
  { key: 'C', name: 'Large point at the camera (asks for a name)', words: 'point poi mark camera' },
  { key: 'R', name: 'Start or finish a route line at the camera (finishing saves it as a line)', words: 'route line camera path save plan' },
  { key: 'B', name: 'Add a route point at the camera', words: 'route waypoint camera' },
  { key: 'V', name: 'Depth measurement on/off', words: 'measure depth distance' },
  { key: '1–5', name: 'Point classes on/off (Show classes)', words: 'classes ground vegetation noise lidar' },
  { key: '0', name: 'Remove all point clouds (asks first)', words: 'remove clouds clear lidar' },
  { key: 'Esc', name: 'Clear the selection, cancel drawing', words: 'escape cancel deselect' },
  { key: 'G', name: 'This search', words: 'search find go to' },
];

// ── Matching ────────────────────────────────────────────────────────────────
export const normalize = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9.\-]+/g, ' ').trim();

/** How well q matches a text: 0 = not at all. Every word of q must start a word of the text (or sit inside
 *  one, which counts less). The whole query at the start of the text scores best. */
export function scoreText(q, text) {
  const nq = normalize(q), nt = normalize(text);
  if (!nq) return 1;
  if (!nt) return 0;
  return scoreNorm(nq, nq.split(' '), nt, nt.split(' '));
}
// The same on texts already normalized (and split into words).
function scoreNorm(nq, qWords, nt, words) {
  let score = 0;
  for (const w of qWords) {
    if (words.some(x => x.startsWith(w))) score += 10;
    else if (nt.includes(w)) score += 4;
    else return 0;
  }
  if (nt.startsWith(nq)) score += 8;
  if (nt === nq) score += 6;
  return score;
}

/** items: [{label, words?, ...}]; the label counts double. Best first, then by label; at most limit.
 *  An item's texts are normalized once and kept with it (a project of tens of thousands of features is searched at
 *  every key typed). */
const _norm = new WeakMap();
export function searchItems(items, q, limit = 30) {
  const nq = normalize(q);
  if (!nq) return items.slice(0, limit);
  const qWords = nq.split(' '), out = [];
  for (const it of items) {
    let n = _norm.get(it);
    if (!n) { const a = normalize(it.label), b = normalize([it.label, it.sub, it.words].filter(Boolean).join(' ')); _norm.set(it, n = { a, aw: a.split(' '), b, bw: b.split(' ') }); }
    if (!n.b) continue;
    const s = Math.max(n.a ? scoreNorm(nq, qWords, n.a, n.aw) * 2 : 0, scoreNorm(nq, qWords, n.b, n.bw));
    if (s > 0) out.push([s, it]);
  }
  out.sort((a, b) => b[0] - a[0] || String(a[1].label).localeCompare(String(b[1].label)));
  return out.slice(0, limit).map(x => x[1]);
}

/** Typed coordinates -> { lat, lon, label } or null.
 *  Decimal degrees: "45.5, -100.25", "45.5 -100.25", "45.5N 100.25W".
 *  UTM: "14T 500000 5000000", "11 N 345678 4123456", "11 345678E 4123456N" (a band letter C–M is south, N–X north). */
export function parseCoordinates(q) {
  const s = String(q || '').trim().toUpperCase().replace(/[°,;]+/g, ' ').replace(/\s+/g, ' ');
  if (!s) return null;
  // UTM: zone (1–60) with an optional band or N/S, then easting and northing.
  let m = s.match(/^(\d{1,2}) ?([C-X])? (\d{5,7}(?:\.\d+)?) ?E? (\d{6,8}(?:\.\d+)?) ?N?$/);
  if (m) {
    const zone = +m[1], band = m[2], e = +m[3], n = +m[4];
    if (zone < 1 || zone > 60 || e < 100000 || e > 900000 || n > 10000000) return null;
    const north = band ? band >= 'N' : true;   // a latitude band: C–M south, N–X north (so 14S or 14T is north, not south)
    const ll = utmToLatLon(e, n, zone, north);
    if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lon)) return null;
    return { lat: ll.lat, lon: ll.lon, label: `UTM ${zone}${band || ''} ${Math.round(e)} ${Math.round(n)}` };
  }
  // Decimal degrees with optional hemisphere letters.
  m = s.match(/^(-?\d{1,2}(?:\.\d+)?) ?([NS])? (-?\d{1,3}(?:\.\d+)?) ?([EW])?$/);
  if (m) {
    let lat = +m[1], lon = +m[3];
    if (m[2] === 'S') lat = -Math.abs(lat);
    if (m[4] === 'W') lon = -Math.abs(lon);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    if (!/\./.test(m[1]) && !/\./.test(m[3]) && !m[2] && !m[4]) return null;   // "12 34" is more likely a station
    return { lat, lon, label: `${lat.toFixed(6)}, ${lon.toFixed(6)}` };
  }
  return null;
}

/** The Map column while typing: typed coordinates, else (3 letters or more) the row that searches places online
 *  when picked. Never a place result: those come only from that row (nothing typed is sent while typing). */
export function mapRows(q) {
  const c = parseCoordinates(q);
  if (c) return [{ type: 'Coordinates', label: c.label, sub: 'drop a pin and fly there', lat: c.lat, lon: c.lon }];
  const t = String(q || '').trim();
  if (normalize(t).length < 3) return [];
  return [{ type: 'Online', online: true, label: 'Search places online for “' + (t.length > 40 ? t.slice(0, 40) + '…' : t) + '”', sub: 'sends these words to Cesium ion’s place search', query: t }];
}

/** "Panel › Section" for a found control. */
export const sectionPath = (panel, section) => [panel, section].filter(Boolean).join(' › ');

// ── Setup: the box, the three columns, picking ─────────────────────────────
export function setupGoSearch({ Cesium, cesiumViewer, dropSearchPin }) {
  const doc = document, w = window;
  const $ = id => doc.getElementById(id);
  let root = null, input = null, cols = null, lists = [[], [], []], at = [0, -1, -1], col = 0, seq = 0;

  // Functions: the panels, every section header and button found in them now, and the keys.
  const clean = t => String(t || '').replace(/\s+/g, ' ').replace(/^[▸▾►▼\s]+/, '').trim();
  function headerOf(elm, panel) {
    const sec = elm.closest('.lp-section');
    if (sec && panel.contains(sec)) { const h = sec.querySelector(':scope > .lp-section-header'); if (h) return clean(h.textContent); }
    const det = elm.closest('details');
    if (det && panel.contains(det)) { const s = det.querySelector(':scope > summary'); if (s) return clean(s.textContent); }
    return '';
  }
  function functionItems() {
    const pjOpen = !!(w._pj && w._pj.pid);
    const out = [];
    PANELS.forEach(p => {
      const panel = doc.querySelector(p.sel);
      if (!panel) return;
      const off = p.pj && !pjOpen;
      const home = p.tab ? p.tab + ' › ' + p.name : p.name;
      out.push({ type: 'Panel', label: p.name, sub: off ? 'needs a project open' : (p.dock ? 'bottom of the strip' : p.tab ? 'a tab of ' + p.tab : 'the strip'), words: p.words + (p.tab ? ' ' + p.tab : ''), run: () => openPanel(p), off });
      if (off) return;
      const seen = new Set();
      panel.querySelectorAll('.lp-section-header').forEach(h => {
        const t = clean(h.textContent); if (!t || seen.has('s' + t)) return; seen.add('s' + t);
        out.push({ type: 'Section', label: t, sub: home, run: () => reveal(p, h) });
      });
      panel.querySelectorAll('button, [role="button"], label.lp-toggle, a.btn').forEach(b => {
        const t = clean(b.getAttribute('aria-label') || b.textContent || b.title);
        if (!t || t.length < 2 || t.length > 70 || /^[×✕+\-−]$/.test(t) || b.closest('#go-search, .rail-tabs')) return;
        const sec = headerOf(b, panel), k = sec + '|' + t;
        if (seen.has(k)) return; seen.add(k);
        out.push({ type: 'Button', label: t, sub: sectionPath(home, sec), words: b.title || '', run: () => reveal(p, b) });
      });
    });
    KEYS.forEach(k => out.push({ type: 'Key', label: k.name, sub: 'press ' + k.key, words: k.words + ' key ' + k.key, run: () => toast('Press ' + k.key + ' on the map') }));
    return out;
  }

  // Project: caves, stations of loaded caves, leads, features, documents.
  function projectItems() {
    const pj = w._pj, A = w._pjApi;
    if (!pj || !pj.pid || !pj.P || !A) return [];
    const P = pj.P, out = [];
    const caves = P.caves || {};
    Object.keys(caves).forEach(cid => {
      const c = caves[cid]; if (!c || c.removed) return;
      out.push({ type: 'Cave', label: c.name || 'Cave', sub: 'cave', run: () => goCave(cid) });
      const seen = new Set();                              // a station is listed again wherever a chain of shots starts
      try {
        A.partsOf(cid).forEach(({ imp, codes }) => (imp.parsed.stations || []).forEach(s => {
          if (!s.name || seen.has(s.name) || (codes && !codes.has(s.survey || ''))) return;
          seen.add(s.name);
          out.push({ type: 'Station', label: s.name, sub: (c.name || '') + (s.survey ? ' › ' + s.survey : ''), rank: -1, run: () => A.flyTo(cid, s.name) });
        }));
      } catch (_) {}
    });
    Object.values(P.leads || {}).forEach(L => {
      if (!L || L.deleted) return;
      let where = ''; try { where = A.targetLabel(L.target); } catch (_) {}
      const desc = (L.fields && (L.fields.desc || L.fields.name)) || '';
      out.push({ type: 'Lead', label: desc ? String(desc).slice(0, 80) : 'Lead at ' + where, sub: where, words: JSON.stringify(L.fields || {}), run: () => goLead(L) });
    });
    if (window._pjSheet) window._pjSheet.leads().forEach(x => out.push({ type: 'Lead', label: x.fields.desc ? String(x.fields.desc).slice(0, 80) : 'Lead at ' + x.where, sub: x.where + ' · spreadsheet', words: JSON.stringify(x.fields), run: () => window._pjSheet.open(x) }));
    if (window._pjFileList) window._pjFileList.all().forEach(x => out.push({ type: 'File', label: x.name, sub: [x.fields.type, x.fields.about].filter(Boolean).join(' · '), words: Object.values(x.fields).flat().join(' '), run: () => window._pjFileList.open(x) }));
    if (window._pjRig) window._pjRig.all().forEach(x => { const t = A.FL.parseTarget(x.target), where = x.sheet ? x.where : A.targetLabel(x.target); out.push({ type: 'Rigging', label: x.fields.where || 'Rigging at ' + where, sub: [where, A.FL.ropeLine(x.fields)].filter(Boolean).join(' · '), words: JSON.stringify(x.fields), run: () => window._pjRig.edit(t.cave, t.name || where, x) }); });
    try {
      (A.FL.liveFeatures ? A.FL.liveFeatures(P) : Object.values(P.features || {})).forEach(f => {
        if (!f || f.removed) return;
        out.push({ type: { point: 'Point', line: 'Line', area: 'Area' }[f.kind] || 'Feature', label: f.name || 'Unnamed ' + (f.kind || 'feature'), sub: 'surface', words: f.desc || '', run: () => goFeature(f) });
      });
    } catch (_) {}
    try {
      Object.values((pj.D && pj.D.docs) || {}).forEach(d => {
        if (!d || d.deleted) return;
        out.push({ type: 'Document', label: d.title || 'Untitled', sub: (d.pages || []).length + ' page(s)', run: () => A.docOpen(d.id, 0) });
      });
    } catch (_) {}
    return out;
  }

  // ── Going there ──
  function openPanel(p) {
    const R = w._rail; if (!R) return;
    R.open(p.sel);
  }
  function reveal(p, target) {
    openPanel(p);
    setTimeout(() => {
      const sec = target.closest('.lp-section');
      const head = sec && sec.querySelector(':scope > .lp-section-header');
      const body = head && head.nextElementSibling;
      if (body && !body.classList.contains('open') && typeof w._lpToggle === 'function') w._lpToggle(head);   // unfold its section
      const det = target.closest('details'); if (det) det.open = true;
      try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { target.scrollIntoView(); }
      target.classList.add('go-flash'); setTimeout(() => target.classList.remove('go-flash'), 2200);
      if (target.tagName === 'BUTTON' || target.tagName === 'INPUT') try { target.focus({ preventScroll: true }); } catch (_) {}
    }, 60);
  }
  function goCave(cid) {
    const A = w._pjApi;
    try {
      const part = A.partsOf(cid)[0];
      const s = part && (part.imp.parsed.stations || [])[0];
      if (s) { A.flyTo(cid, s.name); return; }
    } catch (_) {}
    toast('That cave isn’t loaded: open it in Caves');
    openPanel(PANELS.find(p => p.name === 'Caves'));
  }
  function goFeature(f) {
    const c = f.coords && f.coords.length ? f.coords[f.coords.length >> 1] : null;
    if (!c) { toast('That feature has no place on the map'); return; }
    flyToLonLat(c[0], c[1], f.kind === 'point' ? 300 : 1200);
  }
  function goLead(L) {
    const A = w._pjApi;
    let p = null; try { p = A.FL.parseTarget(L.target); } catch (_) {}
    if (p && (p.kind === 'station') && p.cave && p.name) { A.flyTo(p.cave, p.name); return; }
    if (p && p.kind === 'feature') { const f = (w._pj.P.features || {})[p.feature]; if (f) { goFeature(f); return; } }
    if (p && p.cave) { goCave(p.cave); return; }
    openPanel(PANELS.find(x => x.name === 'Leads'));
  }
  function flyToLonLat(lon, lat, range) {
    const V = cesiumViewer; if (!V) return;
    const h = V.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat)) || 0;
    V.camera.flyToBoundingSphere(new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(lon, lat, h), 0),
      { offset: new Cesium.HeadingPitchRange(V.camera.heading, Cesium.Math.toRadians(-40), range), duration: 2 });
  }
  function pinAt(name, carto) {
    if (typeof dropSearchPin === 'function') dropSearchPin(name, carto);
    else flyToLonLat(Cesium.Math.toDegrees(carto.longitude), Cesium.Math.toDegrees(carto.latitude), 300);
  }
  function toast(t) {
    const A = w._pjApi;
    if (A && A.toast) { A.toast(t); return; }
    console.log('[G] ' + t);
  }

  // Map: typed coordinates now, places after a pause in typing.
  function mapItems(q) {
    return mapRows(q).map(r => r.online ? Object.assign(r, { run: () => searchOnline(r.query) })
      : Object.assign(r, { run: () => pinAt(r.label, Cesium.Cartographic.fromDegrees(r.lon, r.lat)) }));
  }
  // Only from the "Search places online" row: the one place where G sends anything out.
  async function searchOnline(q) {
    const my = ++seq;
    lists[2] = []; at[2] = -1; col = 2;
    paint(2, q, true);
    const got = await placeItems(q);
    if (my !== seq || !isOpen()) return;
    lists[2] = got; at[2] = got.length ? 0 : -1;
    paint(2, q, false);
  }
  function geocoders() {
    const gvm = cesiumViewer && cesiumViewer.geocoder && cesiumViewer.geocoder.viewModel;
    const own = gvm && gvm._geocoderServices;
    if (own && own.length) return own.filter(s => s && typeof s.geocode === 'function' && !(Cesium.CartographicGeocoderService && s instanceof Cesium.CartographicGeocoderService));
    try { return [new Cesium.IonGeocoderService({ scene: cesiumViewer.scene })]; } catch (_) { return []; }
  }
  async function placeItems(q) {
    const out = [];
    for (const g of geocoders()) {
      let res = [];
      try { res = await g.geocode(q, Cesium.GeocodeType && Cesium.GeocodeType.AUTOCOMPLETE); }
      catch (_) { try { res = await g.geocode(q); } catch (e) { console.warn('[G] place search failed', e); } }
      (res || []).slice(0, 12).forEach(r => {
        if (!r || !r.destination) return;
        const carto = r.destination instanceof Cesium.Rectangle ? Cesium.Rectangle.center(r.destination) : Cesium.Cartographic.fromCartesian(r.destination);
        out.push({ type: 'Place', label: r.displayName || 'Place', sub: 'drop a pin and fly there', run: () => pinAt(r.displayName || 'Search result', carto) });
      });
      if (out.length) break;
    }
    return out;
  }

  // ── The box ──
  function build() {
    if (root) return;
    const st = doc.createElement('style');
    st.textContent = `
    #go-search { position: fixed; inset: 0; z-index: 9990; display: none; background: rgba(0,0,0,.25); }
    #go-search.open { display: block; }
    #go-search .go-box { position: absolute; left: 50%; top: 9vh; transform: translateX(-50%); width: min(1040px, 94vw); max-height: 76vh; display: flex; flex-direction: column;
      background: rgba(20,22,30,.98); color: #e8ece9; border: 1px solid rgba(255,255,255,.16); border-radius: 10px; box-shadow: 0 16px 48px rgba(0,0,0,.55); font: 13px system-ui, sans-serif; overflow: hidden; }
    #go-search input { box-sizing: border-box; width: 100%; border: none; border-bottom: 1px solid rgba(255,255,255,.12); background: transparent; color: inherit; font: 16px system-ui, sans-serif; padding: 14px 16px; outline: none; }
    #go-search .go-cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); min-height: 0; flex: 1; }
    #go-search .go-col { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid rgba(255,255,255,.08); }
    #go-search .go-col:last-child { border-right: none; }
    #go-search .go-h { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: rgba(255,255,255,.5); font-weight: 700; padding: 9px 12px 5px; display: flex; justify-content: space-between; }
    #go-search .go-col.cur .go-h { color: #ff9a62; }
    #go-search .go-list { overflow: auto; padding: 0 6px 8px; min-height: 120px; max-height: 62vh; }
    #go-search .go-i { display: flex; flex-direction: column; gap: 1px; width: 100%; text-align: left; background: none; border: none; color: inherit; padding: 6px 8px; border-radius: 6px; cursor: pointer; font: inherit; }
    #go-search .go-i:hover, #go-search .go-i.on { background: rgba(255,255,255,.09); }
    #go-search .go-i.off { opacity: .45; }
    #go-search .go-top { display: flex; gap: 8px; align-items: baseline; }
    #go-search .go-t { font-size: 10px; color: #12161a; background: rgba(255,255,255,.55); border-radius: 3px; padding: 0 5px; flex: none; }
    #go-search .go-t.k-Panel, #go-search .go-t.k-Section, #go-search .go-t.k-Button, #go-search .go-t.k-Key { background: #8ab4ec; }
    #go-search .go-t.k-Place, #go-search .go-t.k-Coordinates { background: #6fd39a; }
    #go-search .go-t.k-Online { background: #f2994e; }
    #go-search .go-t.k-Cave, #go-search .go-t.k-Station, #go-search .go-t.k-Lead, #go-search .go-t.k-Point, #go-search .go-t.k-Line, #go-search .go-t.k-Area, #go-search .go-t.k-Document { background: #f2c24e; }
    #go-search .go-l { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #go-search .go-s { font-size: 11px; color: rgba(255,255,255,.5); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #go-search .go-empty { color: rgba(255,255,255,.45); padding: 6px 8px; font-size: 12px; line-height: 1.5; }
    #go-search .go-foot { font-size: 11px; color: rgba(255,255,255,.45); padding: 6px 12px; border-top: 1px solid rgba(255,255,255,.08); }
    .go-flash { outline: 2px solid #ff9a62 !important; outline-offset: 2px; transition: outline-color .4s; }`;
    doc.head.appendChild(st);
    root = doc.createElement('div'); root.id = 'go-search';
    root.innerHTML = `<div class="go-box" role="dialog" aria-label="Search FLEX, the project and the map">
      <input type="text" spellcheck="false" autocomplete="off" placeholder="Search functions, the project, places, lat long or UTM…" aria-label="Search">
      <div class="go-cols">${['Functions', 'Project', 'Map'].map((t, i) => `<div class="go-col" data-col="${i}"><div class="go-h"><span>${t}</span><span class="go-n"></span></div><div class="go-list" role="listbox"></div></div>`).join('')}</div>
      <div class="go-foot">↑ ↓ move · Tab next column · Enter go · Esc close</div></div>`;
    doc.body.appendChild(root);
    input = root.querySelector('input');
    cols = [...root.querySelectorAll('.go-col')];
    root.addEventListener('mousedown', e => { if (e.target === root) close(); });
    input.addEventListener('input', () => refresh());
    input.addEventListener('keydown', onKey);
  }
  function emptyText(i, q) {
    if (i === 0) return 'No function by that name.';
    if (i === 1) return w._pj && w._pj.pid ? 'Nothing in the project matches.' : 'Open a project to search its caves, leads, points and documents.';
    return q ? 'Searching places online…' : 'Type lat, long or UTM (14T 500000 5000000), or a place name, then pick “Search places online”.';
  }
  function paint(i, q, pending) {
    const list = cols[i].querySelector('.go-list'), items = lists[i];
    list.innerHTML = '';
    cols[i].querySelector('.go-n').textContent = items.length ? String(items.length) : '';
    if (!items.length) { const e = doc.createElement('div'); e.className = 'go-empty'; e.textContent = i === 2 && q && !pending ? (normalize(q).length < 3 ? emptyText(2, '') : 'No place found.') : emptyText(i, q); list.appendChild(e); }
    items.forEach((it, j) => {
      const b = doc.createElement('button'); b.type = 'button'; b.className = 'go-i' + (it.off ? ' off' : ''); b.setAttribute('role', 'option');
      b.innerHTML = '<span class="go-top"><span class="go-t"></span><span class="go-l"></span></span><span class="go-s"></span>';
      b.querySelector('.go-t').textContent = it.type; b.querySelector('.go-t').classList.add('k-' + it.type);
      b.querySelector('.go-l').textContent = it.label; b.querySelector('.go-s').textContent = it.sub || '';
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => pick(i, j));
      list.appendChild(b);
    });
    mark();
  }
  function mark() {
    cols.forEach((c, i) => {
      c.classList.toggle('cur', i === col);
      c.querySelectorAll('.go-i').forEach((b, j) => {
        const on = i === col && j === at[i];
        b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
        if (on) b.scrollIntoView({ block: 'nearest' });
      });
    });
  }
  let fnCache = null, pjCache = null, pjKey = null;
  function refresh() {
    const q = input.value; seq++;                       // typing on cancels an online search still on its way
    const fns = fnCache || (fnCache = functionItems());
    const pjs = pjCache || (pjCache = projectItems());
    lists[0] = normalize(q) ? searchItems(fns, q, 40) : fns.filter(f => f.type === 'Panel');
    lists[1] = normalize(q) ? searchItems(pjs, q, 40) : pjs.filter(f => f.type === 'Cave').slice(0, 40);
    lists[2] = mapItems(q);
    at = lists.map(l => (l.length && !l[0].online ? 0 : -1));   // the online row is never chosen for you: ↓ or a click
    // Stay in the column you are in. Otherwise the first column with results, but never the online row
    // alone: Enter must not send what you typed out unless you went to the Map column yourself.
    const local = i => lists[i].some(it => !it.online);
    if (!lists[col].length || (col !== 2 && !local(col))) { const n = [0, 1, 2].find(local); col = n === undefined ? 0 : n; }
    [0, 1, 2].forEach(i => paint(i, q, false));
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      col = (col + (e.shiftKey ? 2 : 1)) % 3;            // every column, empty ones too: Tab, Enter never reaches the online row
      if (lists[col].length && lists[col][0].online) at[col] = -1;
      mark(); return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = lists[col].length; if (!n) return;
      at[col] = (at[col] + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; mark(); return;
    }
    if (e.key === 'Enter') { e.preventDefault(); if (at[col] >= 0) pick(col, at[col]); }
  }
  function pick(i, j) {
    const it = lists[i][j]; if (!it) return;
    if (it.off) { toast('Open a project first'); return; }
    if (it.online) { col = 2; it.run(); return; }        // stays open: the places replace the row
    close();
    try { it.run(); } catch (e) { console.warn('[G] could not go there', e); toast('Could not go there'); }
  }
  const isOpen = () => !!(root && root.classList.contains('open'));
  function open() {
    build();
    if (window._railRest) window._railRest.unfold();   // the strip comes back with G (flex-rail.js, At rest)
    fnCache = null;
    // The project's items are kept while the project, its documents and the loaded caves are the same as last time:
    // listing tens of thousands of features again at every G took seconds.
    const pjw = w._pj || {}, key = [pjw.pid, (w._caveImports || []).length].join('|');
    if (!(pjKey && pjKey.P === pjw.P && pjKey.D === pjw.D && pjKey.key === key)) { pjCache = null; pjKey = { P: pjw.P, D: pjw.D, key }; }
    root.classList.add('open');
    input.value = ''; col = 0;
    refresh();
    input.focus();
  }
  function close() { if (!root) return; root.classList.remove('open'); seq++; if (doc.activeElement === input) input.blur(); }

  // G on the map (not while typing, not with a dialog or menu on top, no modifier keys).
  doc.addEventListener('keydown', e => {
    if (e.key !== 'g' && e.key !== 'G') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isOpen()) return;
    const a = doc.activeElement, tag = a && a.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (a && a.isContentEditable)) return;
    if (doc.querySelector('.pj-modal, #row-menu, #rail-pick')) return;
    e.preventDefault();
    open();
  });

  return { open, close, isOpen };
}
