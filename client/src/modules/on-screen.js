// on-screen.js — the "On screen: N" pill at the top of the map (menu redesign, piece 4).
//
// One small pill says how many things are on the map right now; a click unfolds them as chips, one per
// thing, each with × to turn it off (the same as its switch in its own panel). Folded by default;
// Settings › Look › "On screen" can keep it open or hide it. It only reads and switches what the panels
// already switch: nothing new is stored and nothing is sent anywhere.
//
// What it lists (sources, in order; each is skipped when its part of FLEX is not there):
//   Map      the imagery layers in the Layers list (base maps, by their kind in the catalog, without ×)
//   LiDAR    each point cloud that is showing; one chip for hidden classes (× shows them all again)
//   Terrain  each terrain patch that is showing (× hides it, like its eye in Map › Terrain)
//   Caves    the cave surveys that are showing (× hides them all, like the Caves panel's eye)
// More sources can be added with window._onScreen.add(fn), fn() → [{ id, group, name, off? }].
//
// window._onScreen = { add, refresh, items, mode, setMode }   Pure, for node tests: collect(sources).
(function (root) {
  'use strict';
  /** Every item of every source, in order; a source that throws is skipped. */
  function collect(sources) {
    const out = [];
    (sources || []).forEach(fn => {
      let got = [];
      try { got = fn() || []; } catch (_) { got = []; }
      got.forEach(it => { if (it && it.name) out.push({ id: String(it.id || it.group + ':' + it.name), group: it.group || '', name: String(it.name), off: typeof it.off === 'function' ? it.off : null }); });
    });
    return out;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { collect };
  if (typeof document === 'undefined') return;

  const MODE_KEY = 'flex.onScreen';                    // 'folded' (default) | 'open' | 'hidden'
  const mode = () => { try { const v = localStorage.getItem(MODE_KEY); return v === 'open' || v === 'hidden' ? v : 'folded'; } catch (_) { return 'folded'; } };
  const W = root;

  // ── The sources ──
  const sources = [
    function mapLayers() {
      const vm = W._layerVm; if (!vm || !vm.layers) return [];
      // A base map is one of the catalog's base maps (layers.js: base: true; OpenStreetMaps, Bing, ArcGIS
      // streets, USGS relief), whatever its place in the list; it gets no ×. Everything else is an overlay.
      const ls = vm.layers.filter(l => l && l.name && l.show && (l.alpha == null || l.alpha > 0));
      const baseNames = new Set((W._layerCatalog || []).filter(d => d && d.base).map(d => d.name));
      return ls.map(l => { const base = baseNames.has(l.name); return { id: 'map:' + l.name, group: base ? 'Base map' : 'Map', name: l.name + (l.alpha != null && l.alpha < 1 ? ' ' + Math.round(l.alpha * 100) + '%' : ''),
        off: base ? null : () => { l.show = false; if (W._renderLayerList) W._renderLayerList(); } }; });
    },
    function clouds() {
      const pcs = (W.potreeViewer && W.potreeViewer.scene && W.potreeViewer.scene.pointclouds) || [];
      return pcs.filter(pc => pc && pc.visible !== false).map((pc, i) => ({ id: 'pc:' + (pc.name || i), group: 'LiDAR', name: pc.name || 'Point cloud ' + (i + 1),
        off: () => { pc.visible = false; if (W._renderPcList) W._renderPcList(); } }));
    },
    function classes() {
      const o = W._pcOptions; if (!o || !o.get) return [];
      const pcs = (W.potreeViewer && W.potreeViewer.scene && W.potreeViewer.scene.pointclouds) || [];
      const h = (o.get().hidden || []).length;
      if (!h || !pcs.length) return [];
      return [{ id: 'pc:classes', group: 'LiDAR', name: h + ' class' + (h === 1 ? '' : 'es') + ' hidden', off: () => o.set({ hidden: [] }) }];
    },
    // Terrain patches (Map › Terrain) that are showing; × hides that patch, like its eye. The list is read
    // from the Terrain panel without waiting (the last answer is used, a fresh one asked for next time).
    (function () {
      let cache = [], asking = false;
      return function terrain() {
        const tp = W._terrainPanel, cl = W._customLayers;
        if (!tp || !tp.items || !cl || !cl.api || !cl.api.viewOf) return [];
        if (!asking) { asking = true; Promise.resolve().then(() => tp.items()).then(its => { cache = its || []; }).catch(() => {}).then(() => { asking = false; }); }
        return cache.filter(it => it.terrains && it.terrains.length && cl.api.viewOf(it.terrains[0].id).show).map(it => ({ id: 'terrain:' + it.key, group: 'Terrain', name: it.name || 'Terrain',
          off: () => { it.terrains.forEach(l => cl.api.setView(l.id, { show: false })); Promise.resolve(cl.sync && cl.sync()).then(() => tp.render && tp.render(true)); } }));
      };
    })(),
    function caves() {
      const cs = (W._caveImports || []).filter(c => c && c.visible !== false);
      if (!cs.length) return [];
      return [{ id: 'caves', group: 'Caves', name: cs.length === 1 ? (cs[0].name || '1 cave') : cs.length + ' caves', off: W._setCaveSurveyVisible ? () => W._setCaveSurveyVisible(false) : null }];
    },
  ];
  function add(fn) { if (typeof fn === 'function') sources.push(fn); refresh(); }
  const items = () => collect(sources);

  // ── The pill ──
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let host = null, open = false, sig = '';
  function build() {
    host = el('div'); host.id = 'on-screen'; host.setAttribute('role', 'region'); host.setAttribute('aria-label', 'On screen');
    document.body.appendChild(host);
    const st = el('style'); st.textContent = `
  #on-screen { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: center; max-width: min(760px, calc(100% - 420px)); font: 12px system-ui, sans-serif; pointer-events: none; }
  #on-screen[hidden] { display: none; }
  #on-screen > * { pointer-events: auto; }
  #on-screen .os-pill, #on-screen .os-chip { background: rgba(20,22,30,.92); color: #e8ece9; border: 1px solid rgba(255,255,255,.16); border-radius: 14px; padding: 4px 11px; font: inherit; cursor: pointer; white-space: nowrap; }
  #on-screen .os-pill:hover { border-color: rgba(255,255,255,.35); }
  #on-screen .os-chip { cursor: default; display: inline-flex; align-items: center; gap: 6px; padding: 3px 4px 3px 10px; }
  #on-screen .os-g { font-size: 9.5px; letter-spacing: .06em; text-transform: uppercase; opacity: .55; }
  #on-screen .os-x { background: none; border: none; color: inherit; opacity: .6; cursor: pointer; padding: 0 5px; font-size: 13px; line-height: 1; }
  #on-screen .os-x:hover { opacity: 1; }
  #on-screen .os-chip.os-fixed { padding-right: 10px; }
  html[data-look="instrument"] #on-screen .os-pill, html[data-look="instrument"] #on-screen .os-chip { background: var(--fx-panel, rgba(27,30,36,.97)); border-color: var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); font-family: var(--fx-font, inherit); color: var(--fx-text, #eceef2); }
  html[data-look="instrument"] #on-screen .os-pill b { color: var(--fx-accent, #ff6b3d); }`;
    document.head.appendChild(st);
  }
  // Clear of the north compass at the top centre (#north_compass_overlay): beside it on its right, or under it
  // when there is no room there.
  /** Top left of the map, just right of the strip, any open pane and the Save / Coordinates boxes (Felipe 2026-12-20), clear of the north compass. */
  function leftEdge() {
    let x = 0;
    for (const sel of ['#flex-rail', '#toolbar > .collapse.show', '#flex-topbar', '#coord_container']) {      // Save / Updates and Coordinates sit at the top left too (tester, PR 24)
      const e = document.querySelector(sel), r = e && e.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' && r.left < window.innerWidth / 2 && r.top < 200) x = Math.max(x, r.right);
    }
    return Math.round(x + 12);
  }
  function place() {
    if (!host || host.hidden) return;
    const left = leftEdge(), c = document.getElementById('north_compass_overlay');
    const r = c && c.getBoundingClientRect(), vis = r && r.width > 0 && r.height > 0 && getComputedStyle(c).display !== 'none';
    host.style.left = left + 'px'; host.style.transform = 'none'; host.style.justifyContent = 'flex-start';
    const before = vis ? r.left - 12 - left : window.innerWidth - 12 - left;      // room between the pane and the compass
    if (before >= 220 || !vis) { host.style.top = '10px'; host.style.maxWidth = Math.max(160, Math.min(760, before)) + 'px'; }
    else { host.style.top = Math.round(r.bottom + 6) + 'px'; host.style.maxWidth = Math.max(160, Math.min(760, window.innerWidth - 12 - left)) + 'px'; }   // narrow window: under the compass, still from the left
  }
  function paint(force) {
    if (!host) build();
    place();
    const m = mode(), its = items();
    const s = m + '|' + open + '|' + its.map(i => i.id + '=' + i.name).join(',');
    if (!force && s === sig) return; sig = s;
    host.hidden = m === 'hidden' || !its.length;
    host.textContent = '';
    if (host.hidden) return;
    const unfolded = m === 'open' || open;
    if (m !== 'open') {
      const p = el('button', 'os-pill'); p.type = 'button'; p.setAttribute('aria-expanded', String(unfolded));
      p.title = unfolded ? 'Fold the list' : 'Show what is on the map';
      p.append(document.createTextNode('On screen: '), el('b', '', String(its.length)), document.createTextNode(unfolded ? ' ‹' : ' ›'));
      p.addEventListener('click', () => { open = !open; paint(true); });
      host.appendChild(p);
    }
    if (!unfolded) return;
    its.forEach(it => {
      const c = el('span', 'os-chip' + (it.off ? '' : ' os-fixed')); c.dataset.id = it.id;
      c.append(el('span', 'os-g', it.group), el('span', 'os-n', it.name));
      if (it.off) {
        const x = el('button', 'os-x', '×'); x.type = 'button'; x.title = 'Turn off ' + it.name; x.setAttribute('aria-label', 'Turn off ' + it.name);
        x.addEventListener('click', () => { try { it.off(); } catch (e) { console.warn('[on-screen]', e); } setTimeout(() => paint(true), 0); });
        c.appendChild(x);
      }
      host.appendChild(c);
    });
    place();
  }
  function refresh() { paint(true); }
  function setMode(v) { try { localStorage.setItem(MODE_KEY, v === 'open' || v === 'hidden' ? v : 'folded'); } catch (_) {} refresh(); }

  W._onScreen = { add, refresh, items, mode, setMode, collect };
  window.addEventListener('resize', place);
  // a pane opening or closing moves the left edge
  const tb = document.getElementById('toolbar');
  if (tb && typeof MutationObserver === 'function') new MutationObserver(() => place()).observe(tb, { subtree: true, attributes: true, attributeFilter: ['class'] });
  document.body && typeof MutationObserver === 'function' && new MutationObserver(() => place()).observe(document.body, { attributes: true, attributeFilter: ['class'] });   // the strip folding (rail-rest)
  const start = () => { paint(true); setInterval(() => { if (!document.hidden) paint(false); }, 1500); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : globalThis);
