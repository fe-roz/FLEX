// veg-panel.js — 🔬 Analyze → "Trees and brush": the look of the tree and brush shapes drawn on the globe (green, mostly
// see-through). The shapes are made by Process → "Trees and brush" for a saved area (analyze-area.js, areas_api.js → veg_shapes.py);
// analyze-area.js draws an area's result with window._vegDraw.load() and hands it here with adopt(), and this panel shows its
// counts, the top-down picture and the controls: the look (Tree shapes / Off), sliders (Transparency, Edges, Fill, Hide lower
// than), switches (Trees, Brush, Follow the terrain shown, Colour by height) and Fly there.
// Dec 2026: the panel's own Area / LiDAR / Detail / Build, Keep and Saved list went with veg_api.js (the kept sets became
// processed areas when the server starts, veg_migrate.js), and the Canopy cloud look went too.
//   The drawing is window._vegDraw (veg-draw.js), used only through set({...}) / get(); without it the controls are disabled
//   with a short note.
//
// window._vegPanel = { refresh, adopt(r), state, datasets, settings(), pure }   (datasets(): the LiDAR there is, a fallback list for analyze-area.js)
// Node (tools/test_veg_panel.js): module.exports = pure helpers.
(function (root) {
  'use strict';

  // ── Pure helpers ──────────────────────────────────────────────────────────
  /** 12340 → "12 340". */
  const fmtN = n => String(Math.round(+n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  /** Bytes → "0.5 MB" / "12 KB". */
  function fmtBytes(b) {
    b = +b || 0;
    if (b >= 1e5) return (b / 1e6).toFixed(1) + ' MB';
    if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
    return b + ' B';
  }
  const plural = (n, one, many) => fmtN(n) + ' ' + (Math.round(n) === 1 ? one : many);
  /** The line under a result: "Tree shapes: 12 340 trees, 5 120 brush patches, 0.5 MB". */
  function countLines(veg, sizes) {
    veg = veg || {}; sizes = sizes || {};
    const out = [];
    if (veg.shapes) out.push(`Tree shapes: ${plural(veg.shapes.trees || 0, 'tree', 'trees')}, ${plural(veg.shapes.brush || 0, 'brush patch', 'brush patches')}, ${fmtBytes(sizes['shapes.bin'])}`);
    return out;
  }
  const pure = { fmtN, fmtBytes, countLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── The panel ─────────────────────────────────────────────────────────────
  const w = root, doc = root.document;
  const V = () => w.cesiumViewer, D = () => w._vegDraw;
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const $ = id => doc.getElementById(id);
  const LOOKS = [['shapes', 'Tree shapes'], ['off', 'Off']];
  const S = { result: null };
  let host = null;

  /** The LiDAR there is: Surface route's list when it is there (a call, not a copy), else the clouds the export list holds. */
  function datasets() {
    try { if (w._surfRoute && w._surfRoute.datasets) return w._surfRoute.datasets(); } catch (_) {}
    const out = [], seen = new Set(), sel = $('export_ept_select');
    try { if (w._refreshEptDatasets) w._refreshEptDatasets(); } catch (_) {}
    if (sel) [...sel.options].forEach(o => { if (/^https?:\/\//i.test(o.value) && !seen.has(o.value)) { seen.add(o.value); out.push({ url: o.value, name: o.textContent }); } });
    return out;
  }
  const settings = () => { try { return D() && D().get ? D().get() : {}; } catch (_) { return {}; } };
  const setDraw = o => { try { if (D() && D().set) D().set(o); } catch (e) { console.warn('[veg] set', e); } };
  const redraw = () => { const v = V(); if (v && v.scene && v.scene.requestRender) v.scene.requestRender(); };

  // ── Painting ──
  function paintResult() {
    const box = $('vg-result'); if (!box) return;
    const r = S.result;
    box.hidden = !r;
    const none = $('vg-none'); if (none) none.hidden = !!r;
    if (!r) return;
    const cn = $('vg-counts'); cn.textContent = '';
    countLines(r.veg, r.sizes).forEach(l => cn.appendChild(el('div', 'vg-count', l)));
    const pv = $('vg-preview');
    if (r.base) { pv.onerror = () => { pv.hidden = true; }; pv.src = r.base + 'preview.png'; pv.hidden = false; } else pv.hidden = true;
    paintControls();
  }
  function paintControls() {
    const on = !!(D() && D().set), s = settings(), r = S.result || {}, veg = r.veg || {};
    $('vg-nodraw').hidden = on;
    const ctl = $('vg-controls'); if (!ctl) return;
    ctl.classList.toggle('off', !on);
    ctl.querySelectorAll('input,button').forEach(x => { x.disabled = !on; });
    ctl.querySelectorAll('[data-look]').forEach(b => {
      const k = b.dataset.look; b.classList.toggle('on', (s.look || 'shapes') === k);
      b.disabled = !on || (k === 'shapes' && !veg.shapes);
    });
    const val = (id, v, txt) => { const i = $(id); if (i && v != null) { i.value = v; const t = $(id + '-v'); if (t) t.textContent = txt; } };
    val('vg-s-transp', Math.round((1 - (s.opacity != null ? s.opacity : 0.35)) * 100), Math.round((1 - (s.opacity != null ? s.opacity : 0.35)) * 100) + '%');
    val('vg-s-edge', s.edge != null ? s.edge : 0.5, Math.round((s.edge != null ? s.edge : 0.5) * 100) + '%');
    val('vg-s-fill', s.fill != null ? s.fill : 0.5, Math.round((s.fill != null ? s.fill : 0.5) * 100) + '%');
    val('vg-s-minh', s.minHeight != null ? s.minHeight : 0.5, (s.minHeight != null ? s.minHeight : 0.5).toFixed(1) + ' m');
    [['vg-sw-trees', s.trees !== false], ['vg-sw-brush', s.brush !== false], ['vg-sw-terrain', s.onTerrain !== false], ['vg-sw-tint', s.tint !== 'plain']].forEach(([id, v]) => { const i = $(id); if (i) i.checked = v; });
  }
  function refresh() { paintResult(); paintControls(); }

  // ── Building the section ──
  function mk() {
    host = $('vegshapes-host'); if (!host) return;
    host.textContent = '';
    const sec = el('div', 'lp-section'), head = el('div', 'lp-section-header'); head.id = 'vg-head';
    head.innerHTML = '<span class="lp-section-arrow" style="transform: rotate(-90deg)">▾</span> Trees and brush';
    const b = el('div', 'lp-section-body'); b.id = 'vg-body';
    head.addEventListener('click', () => { if (w._lpToggle) w._lpToggle(head); if (b.classList.contains('open')) refresh(); });
    sec.append(head, b); host.appendChild(sec);
    const h = (t, tip) => { const e = el('div', 'vg-h', t); if (tip) e.title = tip; return e; };
    b.appendChild(el('div', 'vg-note', 'The look of the tree and brush shapes shown on the map: light green shapes made from the LiDAR, much lighter than the points. Make them with Trees and brush in Tools to run in this area, above.'));
    const no = el('div', 'vg-none', 'Choose a processed area that has trees and brush to show them here.'); no.id = 'vg-none'; b.appendChild(no);

    const res = el('div'); res.id = 'vg-result'; res.hidden = true;
    res.appendChild(h('Shown'));
    const cn = el('div'); cn.id = 'vg-counts'; res.appendChild(cn);
    const pv = el('img', 'vg-preview'); pv.id = 'vg-preview'; pv.alt = 'Top-down picture of the vegetation'; pv.hidden = true; res.appendChild(pv);
    const nd = el('div', 'vg-note', 'The drawing part is not loaded, so the controls are off.'); nd.id = 'vg-nodraw'; nd.hidden = true; res.appendChild(nd);
    const ctl = el('div'); ctl.id = 'vg-controls'; res.appendChild(ctl);
    ctl.appendChild(h('Show'));
    const lk = el('div', 'vg-looks');
    LOOKS.forEach(([k, t]) => { const x = el('button', 'vg-pre', t); x.type = 'button'; x.dataset.look = k; x.addEventListener('click', () => { setDraw({ look: k }); paintControls(); redraw(); }); lk.appendChild(x); });
    ctl.appendChild(lk);
    const slider = (id, label, min, max, step, tip, onv) => {
      const r = el('div', 'vg-sl'); r.title = tip;
      const i = el('input'); i.type = 'range'; i.id = id; i.min = min; i.max = max; i.step = step;
      const v = el('span', 'vg-sl-v'); v.id = id + '-v';
      i.addEventListener('input', () => { onv(+i.value); paintControls(); redraw(); });
      r.append(el('span', null, label), i, v); ctl.appendChild(r);
    };
    slider('vg-s-transp', 'Transparency', 0, 95, 5, 'How see-through the shapes are', v => setDraw({ opacity: +(1 - v / 100).toFixed(2) }));
    slider('vg-s-edge', 'Edges', 0, 1, 0.05, 'How strongly the rims of the shapes are lit', v => setDraw({ edge: v }));
    slider('vg-s-fill', 'Fill', 0, 1, 0.05, 'How solid the faces are', v => setDraw({ fill: v }));
    slider('vg-s-minh', 'Hide lower than', 0, 10, 0.1, 'Vegetation lower than this above the ground is hidden (metres)', v => setDraw({ minHeight: v }));
    const sw = (id, label, tip, fn) => ctl.appendChild(w.uiSwitch(true, on => { fn(on); redraw(); }, label, { small: true, id, title: tip }));
    sw('vg-sw-trees', 'Trees', 'Show the trees', on => setDraw({ trees: on }));
    sw('vg-sw-brush', 'Brush', 'Show the low vegetation', on => setDraw({ brush: on }));
    sw('vg-sw-terrain', 'Follow the terrain shown', 'Move the shapes onto the terrain you are looking at (instead of the ground the LiDAR found)', on => setDraw({ onTerrain: on }));
    sw('vg-sw-tint', 'Colour by height', 'Darker green low, lighter high; off = one green', on => setDraw({ tint: on ? 'height' : 'plain' }));
    const fl = el('div', 'vg-row'); const fb = el('button', 'vg-btn', 'Fly there'); fb.type = 'button'; fb.id = 'vg-fly'; fb.addEventListener('click', () => { try { if (D() && D().flyTo) D().flyTo(); } catch (_) {} });
    fl.appendChild(fb); ctl.appendChild(fl);
    b.appendChild(res);
    paintResult(); paintControls();
  }

  const css = doc.createElement('style');
  css.textContent = `
  #vegshapes-host .vg-note { font-size: 10.5px; color: rgba(255,255,255,.55); margin: 2px 0 4px; }
  #vegshapes-host .vg-h { font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: rgba(255,255,255,.5); margin: 9px 0 3px; }
  #vegshapes-host .vg-row { display: flex; gap: 5px; align-items: center; margin: 3px 0; }
  #vegshapes-host .vg-in { background: #222; color: #eee; border: 1px solid #444; border-radius: 3px; padding: 3px 5px; font-size: 11px; min-width: 0; flex: 1; }
  #vegshapes-host .vg-l { font-size: 11px; color: rgba(255,255,255,.7); }
  #vegshapes-host .vg-btn { background: #222; color: #eee; border: 1px solid #555; border-radius: 3px; padding: 3px 8px; font-size: 11px; cursor: pointer; white-space: nowrap; }
  #vegshapes-host .vg-btn:hover:not(:disabled) { border-color: #999; } #vegshapes-host .vg-btn:disabled { opacity: .45; cursor: default; }
  #vegshapes-host .vg-none { font-size: 10.5px; color: rgba(255,255,255,.35); }
  #vegshapes-host .vg-count { font-size: 11px; color: #e8e8ee; margin: 1px 0; }
  #vegshapes-host .vg-preview { width: 100%; max-height: 160px; object-fit: contain; margin: 5px 0; border-radius: 3px; background: rgba(255,255,255,.05); }
  #vegshapes-host .vg-looks { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
  #vegshapes-host .vg-pre { background: none; color: #ddd; border: 1px solid #555; border-radius: 10px; padding: 1px 9px; font-size: 11px; cursor: pointer; }
  #vegshapes-host .vg-pre.on { border-color: #7bd88f; color: #7bd88f; } #vegshapes-host .vg-pre:disabled { opacity: .35; cursor: default; }
  #vegshapes-host .vg-sl { display: grid; grid-template-columns: 98px 1fr 46px; gap: 6px; align-items: center; font-size: 11px; margin-top: 3px; }
  #vegshapes-host .vg-sl input { width: 100%; margin: 0; } #vegshapes-host .vg-sl-v { text-align: right; color: rgba(255,255,255,.7); font-size: 10.5px; }
  #vegshapes-host #vg-controls.off { opacity: .5; }`;
  doc.head.appendChild(css);

  /** analyze-area.js drew an area's trees and brush (_vegDraw.load): show its counts and the look controls for it (null = none). */
  function adopt(r) { S.result = r ? { id: r.id, veg: r.veg || {}, sizes: r.sizes || {}, base: r.base } : null; paintResult(); }
  w._vegPanel = { refresh, adopt, state: () => S, datasets, settings, pure };
  w.addEventListener('flex-veg-changed', () => { paintControls(); });
  const start = () => {
    mk();
    const pane = $('lidarDeriveCollapsible');
    if (pane) new MutationObserver(() => { if (pane.classList.contains('show')) paintControls(); }).observe(pane, { attributes: true, attributeFilter: ['class'] });
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : this);
