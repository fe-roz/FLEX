// station-pick.js — "Pick on map": a click on the map fills in a station, instead of typing its name. For the windows that
// ask for one (project-caves.js stationInput: rigging notes, inventories of a whole cave).
//
// The window steps aside, the map stays free to move, and the station that a click would take is ringed and named under
// the mouse. Only stations of that cave answer, however far away they are: a lead, a chest, a rope or the cave itself
// under the mouse is never taken instead. For a rope, it is drawn to that station as the mouse moves (project-rigging.js
// preview). Esc or the button in the bar goes back to the window with nothing changed. Keys other than Esc do what they
// always do (Z, X and C place points at the camera).
//
// The places are worked out once, when picking starts; a mouse move only projects them, and draws only when the station
// under it changed. Pure (node-testable): nearestOnScreen(places, M, W, H, x, y, r).
// window._stationPick = { start({ cid, title, skip, not, preview }) → Promise<name | null>, can(cid), on() }
(function () {
  'use strict';
  const REACH_PX = 60, SAME_PX = 5;                  // a click takes the nearest station within this; of those as near as this to each other, the one closest to the camera
  /** places: [{ x, y, z, … }], M: the view-projection matrix (column-major), W × H: the map in pixels. The place nearest to x, y on the screen, or null. */
  function nearestOnScreen(places, M, W, H, x, y, r) {
    const near = []; let bd = r;
    for (const p of places) {
      const w = M[3] * p.x + M[7] * p.y + M[11] * p.z + M[15]; if (!(w > 0)) continue;          // behind the camera
      const sx = ((M[0] * p.x + M[4] * p.y + M[8] * p.z + M[12]) / w + 1) / 2 * W, sy = (1 - (M[1] * p.x + M[5] * p.y + M[9] * p.z + M[13]) / w) / 2 * H, d = Math.hypot(sx - x, sy - y);
      if (d <= bd + SAME_PX && d <= r) { near.push([d, w, p]); if (d < bd) bd = d; }
    }
    return near.filter(q => q[0] <= bd + SAME_PX).reduce((a, q) => (!a || q[1] < a[1] ? q : a), null)?.[2] || null;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { nearestOnScreen }; return; }

  const V = () => window.cesiumViewer, A = window._pjApi;
  let now = null;                                    // while picking: { stop }

  /** The stations of a cave that are on the map: [{ name, x, y, z }], one for each name. */
  function places(cid) {
    const out = new Map();
    A.partsOf(cid).forEach(({ imp, codes }) => {
      if (typeof imp._convertFn !== 'function') return;
      (imp.parsed.stations || []).forEach(s => { if (!s.name || out.has(s.name) || !codes.has(s.survey || '')) return; const p = imp._convertFn(s.n, s.e, s.v); if (p) out.set(s.name, { name: s.name, x: p.x, y: p.y, z: p.z }); });
    });
    (A.pj.fieldPos || new Map()).forEach((p, k) => { const n = k.slice(cid.length + 1); if (p && k.startsWith(cid + '|') && !out.has(n)) out.set(n, { name: n, x: p.x, y: p.y, z: p.z }); });      // from phones
    return [...out.values()];
  }
  const can = cid => !!(V() && window.Cesium && A.partsOf(cid).some(p => typeof p.imp._convertFn === 'function' && (p.imp.parsed.stations || []).length));

  /** Ask for a station of the cave. title: what for; skip: the button that goes on without one; not: a name that can't be it;
   *  preview(name | null): draw what it would make. */
  function start({ cid, title, skip, not, preview }) {
    if (now) now.stop(null);
    const v = V(), C = window.Cesium, list = places(cid).filter(p => p.name !== not);
    if (!list.length) { A.toast('No other station of this cave is on the map'); return Promise.resolve(null); }
    return new Promise(resolve => {
      const canvas = v.scene.canvas, h = new C.ScreenSpaceEventHandler(canvas), def = v.screenSpaceEventHandler, T = C.ScreenSpaceEventType, cursor = canvas.style.cursor;
      const saved = [T.LEFT_CLICK, T.LEFT_DOUBLE_CLICK].map(t => [t, def.getInputAction(t)]);
      saved.forEach(([t]) => def.removeInputAction(t));
      const bar = A.el('div', 'sp-bar'), said = A.el('b', 'sp-name', '');
      bar.append(A.el('span', null, title), said, A.btn(skip || 'Back', () => stop(null), 'small'), A.el('span', 'sp-esc', 'Esc'));
      document.body.appendChild(bar);
      const ring = v.entities.add({ show: false, position: C.Cartesian3.ZERO,
        point: { pixelSize: 18, color: C.Color.WHITE.withAlpha(0.15), outlineColor: C.Color.fromCssColorString('#ffe600'), outlineWidth: 3, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: { text: '', font: '700 14px sans-serif', fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 4, style: C.LabelStyle.FILL_AND_OUTLINE, verticalOrigin: C.VerticalOrigin.TOP, pixelOffset: new C.Cartesian2(0, 14), disableDepthTestDistance: Number.POSITIVE_INFINITY } });
      let at = null;
      const find = pos => { const c = v.scene.camera, M = C.Matrix4.multiply(c.frustum.projectionMatrix, c.viewMatrix, new C.Matrix4()); return nearestOnScreen(list, M, canvas.clientWidth, canvas.clientHeight, pos.x, pos.y, REACH_PX); };
      const show = p => {
        if (p === at) return;
        at = p; said.textContent = p ? p.name : ''; ring.show = !!p;
        if (p) { ring.position = new C.Cartesian3(p.x, p.y, p.z); ring.label.text = p.name; }
        if (preview) preview(p ? p.name : null);
        if (v.scene.requestRender) v.scene.requestRender();
      };
      const key = e => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopImmediatePropagation(); stop(null); };
      function stop(name) {
        if (!now) return;
        now = null; h.destroy(); v.entities.remove(ring); bar.remove(); canvas.style.cursor = cursor; window.removeEventListener('keydown', key, true);
        saved.forEach(([t, fn]) => { if (fn) def.setInputAction(fn, t); });
        if (preview) preview(null);
        if (v.scene.requestRender) v.scene.requestRender();
        resolve(name);
      }
      now = { stop };
      canvas.style.cursor = 'crosshair';
      window.addEventListener('keydown', key, true);              // before the window that asks, which would close at Esc
      h.setInputAction(e => show(find(e.endPosition)), T.MOUSE_MOVE);
      h.setInputAction(e => { const p = find(e.position); if (p) stop(p.name); else A.toast('No station there. Click closer to one'); }, T.LEFT_CLICK);
    });
  }
  window._stationPick = { start, can, on: () => !!now };
})();
