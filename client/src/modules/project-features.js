// Surface features (📍 Features panel) — project doc 13, section 2–3.
//
//   Project features   the open project's own points, lines and areas, in
//                      folders that nest ("FLEX only — not in CalTopo"): draw
//                      on the map, import GPX / KML / GeoJSON, edit, download a
//                      folder (GeoJSON / KML / GPX) to upload to CalTopo by hand.
//                      Kept in the project library (feature.set / group.set),
//                      so they travel in sync files. Needs a project — a local
//                      one is fine (no CalTopo needed).
//   Overlay folders    the folders of the loaded CalTopo map and KML / GeoJSON
//                      files, each with show / hide. Works without a project.
//   Cave entrances     a point whose description has a line
//                        flex: cave=<cave name>; station=<entrance station>; z=<metres>; id=<cave id>
//                      (z and id are optional; caltopo-send.js reads and writes the line)
//                      (a CalTopo marker, or a project point) places that cave
//                      at it, when you say so.
//
// Uses project.js (window._pjApi) and flex.js (window._ws). Without a project
// only the overlay folders show; FLEX is otherwise unchanged.
(function () {
  'use strict';
  const A = window._pjApi;
  if (!A) { console.warn('[features] project.js missing'); return; }
  const { pj, FL, el, btn, esc, toast, dialog, record } = A;
  const ws = () => window._ws;
  const V = () => window.cesiumViewer;
  const ROOT_COLOR = '#ffb020';
  const F = { src: null, draw: null, open: {}, srcOpen: {}, tags: [] };
  window._pjfState = F;                           // tests

  // ── Per-project (or no-project) view settings: hidden folders ────────────
  const hk = () => 'flex.pjf.hidden.' + (pj.pid || 'none');
  const hidden = () => { try { return JSON.parse(localStorage.getItem(hk()) || '{}'); } catch (_) { return {}; } };
  const setHidden = (k, v) => { const h = hidden(); if (v) h[k] = true; else delete h[k]; try { localStorage.setItem(hk(), JSON.stringify(h)); } catch (_) {} };

  // ── Drawing the project's features ───────────────────────────────────────
  const colorOf = f => (f.style && f.style.color) || (f.group && pj.P.groups[f.group] && groupColor(f.group)) || ROOT_COLOR;
  function groupColor(id) { for (const g of FL.groupPath(pj.P, id).reverse()) if (g.color) return g.color; return ROOT_COLOR; }
  function groupHidden(id) { const h = hidden(); if (h['root']) return true; return FL.groupPath(pj.P, id).some(g => h['g:' + g.id]); }
  // Lines and areas are drawn simplified: a GPS track of 10 000 points draped
  // on the terrain slows everything down, and points closer than SIMPLIFY_M to
  // the drawn line change nothing you can see. The project keeps every point.
  const SIMPLIFY_M = 2, MAX_DRAWN = 2000;
  function simplify(coords, tol0, maxPts) {
    if (coords.length <= 3) return coords;
    const lat0 = coords[0][1] * Math.PI / 180, mx = 111320 * Math.cos(lat0), my = 110540;
    const xy = coords.map(c => [c[0] * mx, c[1] * my]);
    const run = tol => {
      const keep = new Uint8Array(xy.length); keep[0] = keep[xy.length - 1] = 1;
      const stack = [[0, xy.length - 1]], t2 = tol * tol;
      while (stack.length) {
        const [a, b] = stack.pop();
        const [ax, ay] = xy[a], dx = xy[b][0] - ax, dy = xy[b][1] - ay, L2 = dx * dx + dy * dy;
        let best = -1, bd = t2;
        for (let i = a + 1; i < b; i++) {
          const px = xy[i][0] - ax, py = xy[i][1] - ay;
          let d2;
          if (!L2) d2 = px * px + py * py;
          else { const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L2)); const qx = px - t * dx, qy = py - t * dy; d2 = qx * qx + qy * qy; }
          if (d2 > bd) { bd = d2; best = i; }
        }
        if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
      }
      return coords.filter((_, i) => keep[i]);
    };
    let tol = tol0 || SIMPLIFY_M, out = run(tol);
    while (out.length > (maxPts || MAX_DRAWN) && tol < 200) { tol *= 2; out = run(tol); }
    return out;
  }
  F.simplify = simplify;                               // tests
  // ── Heights (height-model.js) ────────────────────────────────────────────
  const HM = () => window._heightModel;
  // Points made before heights were stored (no hsrc) and not linked to CalTopo are drawn on the ground (measured, kept in the
  // _groundH cache) and nothing is written when a project opens: height-model.js offers "Store heights for N older points",
  // and the record is written on that click or when the point is edited or moved.
  const heightItems = () => (!pj.pid || !pj.P ? [] : FL.liveFeatures(pj.P).filter(f => f.kind === 'point' && f.hsrc && !(f.style && f.style.ct) && f.coords && f.coords[0])
    .map(f => ({ id: f.id, lon: f.coords[0][0], lat: f.coords[0][1], hsrc: f.hsrc })));
  const oldItems = () => (!pj.pid || !pj.P ? [] : FL.liveFeatures(pj.P).filter(f => f.kind === 'point' && !f.hsrc && !(f.style && f.style.ct) && f.coords && f.coords[0])
    .map(f => ({ id: f.id, lon: f.coords[0][0], lat: f.coords[0][1] })));
  const storeHeights = async ups => { for (const u of ups) await record('feature.set', { feature: u.id, coords: u.coords, hsrc: u.hsrc }, null, { quiet: true }); A.refresh('feature.set'); };
  const regHeights = setInterval(() => { if (!HM()) return; clearInterval(regHeights); HM().register('project', { list: heightItems, old: oldItems, store: storeHeights }); }, 300);

  // Drawn entities per feature, rebuilt only when the feature (or its colour) changed.
  const drawn = new Map();                             // feature id → { sig, ents }
  const sigOf = (f, color) => { const c = f.coords || [], m = c[c.length >> 1]; return [f.kind, f.name, f.desc, color, c.length, c[0], m, c[c.length - 1], window._pjfLabelSig || '', !!(f.style && f.style.label === false), f.hsrc || null, !!(f.style && f.style.ct)].map(x => JSON.stringify(x)).join('|'); };
  // ── Many points: plain dots, full map objects only near the camera ───────
  // A map object (a Cesium entity) per point is looked at by Cesium at every frame; with tens of thousands of points
  // that alone costs most of each frame. From LIGHT_FROM points shown, points are drawn as one collection of dots
  // (same size, colour and outline), and only the points near the camera (at most NEAR_CAP, those in view first), the
  // selected one and the ones the mouse rests on are full entities, with their name, ground following and folder
  // look. A dot becomes an entity when the mouse comes over it, so a click finds an entity as before. Below
  // LIGHT_FROM nothing changes: every point is an entity. Lines and areas are entities in both cases.
  // Lines the same way, from LINES_FROM lines shown: a line draped on the terrain is the most expensive thing on the map
  // (thousands of GPS tracks stop it), so the lines are drawn as plain thin lines at their own heights, more simplified,
  // in a few batches (always visible, also where the terrain is in front); the lines near the camera (at most
  // NEAR_LINES) and the one under the mouse are draped entities as before.
  const LIGHT_FROM = 3000, NEAR_CAP = 1500, STICKY_MAX = 60, LINES_FROM = 300, NEAR_LINES = 60, FAR_TOL_M = 8, FAR_MAX = 400, BATCH_LINES = 400;
  const farLines = new Map();                          // feature id → { coords, col, batch }
  const batches = new Map();                           // batch number → { sig, prim, ids }
  let lightLines = [];                                 // [{ id, w, s, e, n }] of every line shown, in light mode
  const lineInfo = new WeakMap();                      // a feature's coords array → { w, s, e, n, far: positions }, worked out once
  function infoOf(coords) {
    let o = lineInfo.get(coords);
    if (!o) {
      let w = Infinity, s2 = Infinity, e = -Infinity, n = -Infinity;
      for (const c of coords) { if (c[0] < w) w = c[0]; if (c[0] > e) e = c[0]; if (c[1] < s2) s2 = c[1]; if (c[1] > n) n = c[1]; }
      o = { w, s: s2, e, n, far: null };
      lineInfo.set(coords, o);
    }
    return o;
  }
  const batchOf = id => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h; };
  F.lineBatches = batches; F.farLines = farLines;      // tests, and 📍 Surface's on/off switch
  const dots = new Map();                              // feature id → { dot, coords, col }
  const promoted = new Set(), sticky = [];             // ids drawn as entities in light mode; sticky: hovered / asked for, newest last
  let lightPts = [];                                   // light mode: [{ id, lon, lat }] of every point shown
  F.light = false; F.lightLines = false; F.dots = null; F.promoted = promoted;   // tests
  const dotScale = () => new Cesium.NearFarScalar(2e4, 1, 6e5, 0.5);
  // A dot's or far line's colour with its folders' look (folder-style.js: colour and opacity; a symbol or names need the
  // entity, which the point gets near the camera): "<css colour>|<opacity>", worked out once per folder in a draw.
  function lightKey(f, col, memo) {
    const k = f.group || '';
    let st = memo.get(k);
    if (st === undefined) { st = null; const FS = window._folderStyle; if (FS && FS.effective) { try { st = FS.effective({ properties: { isProjectFeature: true, featureId: f.id } }) || null; } catch (_) { st = null; } } memo.set(k, st); }
    return ((st && st.color) || col) + '|' + (st && st.opacity != null ? st.opacity : 1);
  }
  const lightColor = key => { const i = key.lastIndexOf('|'), c = Cesium.Color.fromCssColorString(key.slice(0, i)), a = +key.slice(i + 1); return a === 1 ? c : c.withAlpha(c.alpha * a); };
  function dotPos(f) {
    const p = f.coords[0], own = HM() && HM().isOwn(f);
    let h = p[2] || 0;
    if (!own && window._groundH && window._groundH.get) { const g = window._groundH.get(p[0], p[1]); if (g !== undefined) h = g; }
    return Cesium.Cartesian3.fromDegrees(p[0], p[1], h);
  }
  function addEntities(f, col) {
    const c = Cesium.Color.fromCssColorString(col);
    const props = { isProjectFeature: true, featureId: f.id };
    const pts = f.kind === 'point' ? f.coords : simplify(f.coords);
    const pos = pts.map(p => Cesium.Cartesian3.fromDegrees(p[0], p[1], p[2] || 0));
    const base = { name: f.name || ({ point: 'Point', line: 'Line', area: 'Area' }[f.kind]), description: esc(f.desc || '').replace(/\n/g, '<br>'), properties: props };
    const ents = [];
    if (f.kind === 'point') {
      // No Cesium per-frame clamping (height-model.js). A point with its own stored height (hsrc) is drawn at it; one linked
      // to CalTopo (style.ct) follows the ground, sampled once and kept (ground-height.js); an old one with neither is drawn on
      // the ground until its height is stored (the offer in height-model.js).
      const own = HM() && HM().isOwn(f);
      const pe = F.src.entities.add(Object.assign(base, { position: pos[0],
        point: { pixelSize: 9, color: c, outlineColor: Cesium.Color.BLACK, outlineWidth: 1.5, disableDepthTestDistance: 5000 },
        label: f.style && f.style.label === false ? undefined : window._pjfLabel(f.name || '') }));          // name off: feature-editor.js
      if (!own && window._groundH) window._groundH.track(pe, f.coords[0][0], f.coords[0][1]);
      ents.push(pe);
    } else if (f.kind === 'line') {
      ents.push(F.src.entities.add(Object.assign(base, { polyline: { positions: pos, width: 3, material: c, clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN } })));
    } else {
      ents.push(F.src.entities.add(Object.assign(base, { polygon: { classificationType: Cesium.ClassificationType.TERRAIN, hierarchy: pos, material: c.withAlpha(0.25), heightReference: Cesium.HeightReference.CLAMP_TO_TERRAIN } })));
      ents.push(F.src.entities.add({ polyline: { positions: pos.concat([pos[0]]), width: 2, material: c, clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN }, properties: props }));
    }
    return ents;
  }
  const dropEntities = d => d.ents.forEach(e => { if (window._groundH && window._groundH.untrack) window._groundH.untrack(e); F.src.entities.remove(e); });
  function draw() {
    const v = V();
    if (!v || !window.Cesium) return;
    if (!F.src) { F.src = new Cesium.CustomDataSource('pj-features'); v.dataSources.add(F.src); }
    HL.divs.forEach(d => d.remove()); HL.divs.clear(); HL.mode = null;
    const want = new Set(), wantDot = new Set(), hid = hidden();            // hid['f:<id>']: that feature hidden on its own (📍 Surface)
    const ghid = new Map(), gHidden = g => { if (!g) return !!hid['root']; let r = ghid.get(g); if (r === undefined) { r = !!hid['root'] || FL.groupPath(pj.P, g).some(x => hid['g:' + x.id]); ghid.set(g, r); } return r; };
    const gcol = new Map(), colOf = f => { if (f.style && f.style.color) return f.style.color; if (!(f.group && pj.P.groups[f.group])) return ROOT_COLOR; let c = gcol.get(f.group); if (c === undefined) { c = groupColor(f.group); gcol.set(f.group, c); } return c; };
    const shown = pj.pid ? FL.liveFeatures(pj.P).filter(f => !(hid['f:' + f.id] || gHidden(f.group) || !f.coords || !f.coords.length)) : [];
    let nPts = 0; for (const f of shown) if (f.kind === 'point') nPts++;
    const light = nPts > LIGHT_FROM;
    if (light !== F.light) { F.light = light; if (!light) { promoted.clear(); sticky.length = 0; } }
    if (light && !F.dots) { F.dots = v.scene.primitives.add(new Cesium.PointPrimitiveCollection()); F.dots.show = F.src.show !== false; }
    if (light) lightHooks(v);
    let nLines = 0; for (const f of shown) if (f.kind === 'line') nLines++;
    const lightL = nLines > LINES_FROM, nBatch = Math.max(1, Math.ceil(nLines / BATCH_LINES));
    if (lightL !== F.lightLines) { F.lightLines = lightL; if (!lightL) { for (const id of [...promoted]) if (farLines.has(id)) promoted.delete(id); } }
    if (lightL) lightHooks(v);
    lightPts = []; lightLines = [];
    const wantLine = new Set(), bsig = new Map();
    const lmemo = new Map();
    shown.forEach(f => {
      let col = colOf(f);
      if (lightL && f.kind === 'line') {
        const ecol = col; col = lightKey(f, col, lmemo);
        const o = infoOf(f.coords), b = batchOf(f.id) % nBatch;
        lightLines.push({ id: f.id, w: o.w, s: o.s, e: o.e, n: o.n });
        wantLine.add(f.id);
        farLines.set(f.id, { coords: f.coords, col, batch: b });
        let g = bsig.get(b); if (!g) bsig.set(b, g = { fs: [], sig: [] });
        g.fs.push(f); g.sig.push(f.id, col, o);
        if (!promoted.has(f.id)) { const had = drawn.get(f.id); if (had) { dropEntities(had); drawn.delete(f.id); } return; }
        col = ecol;
      }
      if (light && f.kind === 'point') {
        lightPts.push({ id: f.id, lon: f.coords[0][0], lat: f.coords[0][1] });
        if (!promoted.has(f.id)) {
          wantDot.add(f.id);
          col = lightKey(f, col, lmemo);
          const had = dots.get(f.id);
          if (had && had.coords === f.coords && had.col === col && had.hk === (f.hsrc ? f.hsrc.k : '')) return;
          if (had) F.dots.remove(had.dot);
          const dot = F.dots.add({ position: dotPos(f), color: lightColor(col), pixelSize: 9, outlineColor: Cesium.Color.BLACK, outlineWidth: 1.5, disableDepthTestDistance: Number.POSITIVE_INFINITY, scaleByDistance: dotScale(), id: { pjfDot: f.id } });
          dots.set(f.id, { dot, coords: f.coords, col, hk: f.hsrc ? f.hsrc.k : '' });
          return;
        }
      }
      want.add(f.id);
      const sig = sigOf(f, col), had = drawn.get(f.id);
      if (had && had.sig === sig) return;
      if (had) dropEntities(had);
      drawn.set(f.id, { sig, ents: addEntities(f, col) });
    });
    for (const [id, d] of drawn) if (!want.has(id)) { dropEntities(d); drawn.delete(id); }
    for (const [id, d] of dots) if (!wantDot.has(id)) { F.dots.remove(d.dot); dots.delete(id); }
    for (const id of [...farLines.keys()]) if (!wantLine.has(id)) farLines.delete(id);
    // The far lines' batches: one is rebuilt only when a line in it (its place, its colour) changed.
    for (const [b, old] of batches) if (!bsig.has(b)) { v.scene.primitives.remove(old.prim); batches.delete(b); }
    bsig.forEach((g, b) => {
      const old = batches.get(b);
      if (old && old.sig.length === g.sig.length && old.sig.every((x, i) => x === g.sig[i])) return;
      if (old) v.scene.primitives.remove(old.prim);
      const idObj = new Map(), shownNow = new Map();
      const inst = g.fs.map(f => {
        const o = infoOf(f.coords), idO = { pjfLine: f.id };
        idObj.set(f.id, idO); shownNow.set(f.id, !promoted.has(f.id));
        if (!o.far) o.far = simplify(f.coords, FAR_TOL_M, FAR_MAX).map(p => Cesium.Cartesian3.fromDegrees(p[0], p[1], p[2] || 0));
        return new Cesium.GeometryInstance({ id: idO, geometry: new Cesium.PolylineGeometry({ positions: o.far, width: 2, vertexFormat: Cesium.PolylineColorAppearance.VERTEX_FORMAT, arcType: Cesium.ArcType.NONE }),
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(lightColor(farLines.get(f.id).col)), show: new Cesium.ShowGeometryInstanceAttribute(!promoted.has(f.id)) } });
      });
      const prim = v.scene.primitives.add(new Cesium.Primitive({ geometryInstances: inst, appearance: new Cesium.PolylineColorAppearance({ translucent: false }), depthFailAppearance: new Cesium.PolylineColorAppearance({ translucent: false }), asynchronous: true, allowPicking: true, show: F.src.show !== false }));
      batches.set(b, { sig: g.sig, prim, idObj, shown: shownNow });
    });
    if (lightL) lineShowSoon();
    if (HM()) HM().soon();                                          // older points without a stored height: the offer (height-model.js)
    if (window._folderStyle) window._folderStyle.apply();           // folders' display settings (folder-style.js)
    if (window._labelCull) window._labelCull.soon(150);               // new entities start with their label shown: keep only the readable ones (label-cull.js)
    v.scene.requestRender && v.scene.requestRender();
    if (light || lightL) nearSoon();
  }
  // Which points are entities in light mode: those in view nearest the camera (at most NEAR_CAP), the selected one, the sticky ones.
  let nearT = null, hookedOn = null;
  const nearSoon = () => { clearTimeout(nearT); nearT = setTimeout(nearNow, 200); };
  function nearNow() {
    const v = V(); if (!v || !(F.light || F.lightLines)) return;
    const next = new Set(sticky);
    const sel = v.selectedEntity, sid = sel && sel.properties && sel.properties.featureId && sel.properties.featureId.getValue ? sel.properties.featureId.getValue() : null;
    if (sid) next.add(sid);
    let rect = null; try { rect = v.camera.computeViewRectangle(v.scene.globe.ellipsoid); } catch (_) { rect = null; }
    const cam = Cesium.Cartographic.fromCartesian(v.camera.positionWC);
    if (rect && cam && cam.height < 60000) {
      const D = Cesium.Math.DEGREES_PER_RADIAN, w = rect.west * D, e = rect.east * D, sth = rect.south * D, n = rect.north * D, clon = cam.longitude * D, clat = cam.latitude * D, kx = Math.cos(cam.latitude);
      const inLon = w <= e ? (x => x >= w && x <= e) : (x => x >= w || x <= e);
      const near = [];
      for (const q of lightPts) if (q.lat >= sth && q.lat <= n && inLon(q.lon)) { const dx = (q.lon - clon) * kx, dy = q.lat - clat; near.push([dx * dx + dy * dy, q.id]); }
      if (near.length > NEAR_CAP) near.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < near.length && i < NEAR_CAP; i++) next.add(near[i][1]);
      // lines: those whose extent meets the view, nearest first (the distance to the extent, 0 inside it)
      if (cam.height < 15000) {
        const nl = [];
        for (const q of lightLines) {
          if (q.n < sth || q.s > n || !(w <= e ? (q.e >= w && q.w <= e) : (q.e >= w || q.w <= e))) continue;
          const dx = Math.max(q.w - clon, 0, clon - q.e) * kx, dy = Math.max(q.s - clat, 0, clat - q.n);
          nl.push([dx * dx + dy * dy, q.id]);
        }
        if (nl.length > NEAR_LINES) nl.sort((a, b) => a[0] - b[0]);
        for (let i = 0; i < nl.length && i < NEAR_LINES; i++) next.add(nl[i][1]);
      }
    }
    let same = next.size === promoted.size;
    if (same) for (const id of next) if (!promoted.has(id)) { same = false; break; }
    if (same) return;
    promoted.clear(); next.forEach(id => promoted.add(id));
    draw();
  }
  // A far line that is an entity now is hidden in its batch (and shown again after); a batch still being built is tried again.
  let lsT = null;
  const lineShowSoon = () => { clearTimeout(lsT); lsT = setTimeout(lineShowNow, 120); };
  function lineShowNow() {
    let waiting = false;
    batches.forEach(B => {
      if (!B.prim.ready) { waiting = true; return; }
      B.idObj.forEach((obj, id) => {
        const want = !promoted.has(id);
        if (B.shown.get(id) === want) return;
        const a = B.prim.getGeometryInstanceAttributes(obj);
        if (a) { a.show = Cesium.ShowGeometryInstanceAttribute.toValue(want, a.show); B.shown.set(id, want); }
      });
    });
    if (waiting) { clearTimeout(lsT); lsT = setTimeout(lineShowNow, 400); }
    const v = V(); v && v.scene.requestRender && v.scene.requestRender();
  }
  function stick(id) {
    const i = sticky.indexOf(id); if (i >= 0) sticky.splice(i, 1);
    sticky.push(id); while (sticky.length > STICKY_MAX) sticky.shift();
  }
  /** The entity a project feature is drawn as. In light mode a point that is only a dot is made an entity first. */
  function entityFor(id) {
    let d = drawn.get(id);
    if (!d && ((F.light && dots.has(id)) || (F.lightLines && farLines.has(id)))) { stick(id); promoted.add(id); draw(); d = drawn.get(id); }
    return d ? d.ents[0] : null;
  }
  window.addEventListener('flex-folder-style', () => { if (!(F.light || F.lightLines)) return; clearTimeout(nearT); nearT = setTimeout(() => draw(), 60); });   // a folder's look changed: the dots and far lines take it
  // Light mode only: the camera stopping re-chooses the near points; the mouse resting on a dot (or pressing on it) makes it an entity.
  function lightHooks(v) {
    if (hookedOn === v) return; hookedOn = v;
    v.camera.moveEnd.addEventListener(() => { if (F.light || F.lightLines) nearSoon(); });
    const h = new Cesium.ScreenSpaceEventHandler(v.scene.canvas);
    const at = pos => {
      if (!(F.light || F.lightLines) || F.src.show === false || !pos) return;
      let p = null; try { p = v.scene.pick(pos); } catch (_) { p = null; }
      const id = p && p.id && (p.id.pjfDot || p.id.pjfLine);
      if (id && (dots.has(id) || (farLines.has(id) && !promoted.has(id)))) { stick(id); promoted.add(id); draw(); }
    };
    let mt = null;
    h.setInputAction(ev => { if (!(F.light || F.lightLines)) return; clearTimeout(mt); const pos = Cesium.Cartesian2.clone(ev.endPosition); mt = setTimeout(() => at(pos), 90); }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    h.setInputAction(ev => at(ev.position), Cesium.ScreenSpaceEventType.LEFT_DOWN);
    h.setInputAction(ev => at(ev.position), Cesium.ScreenSpaceEventType.RIGHT_DOWN);
  }

  // ── Picking a spot on the map ────────────────────────────────────────────
  function lonLatAt(screen) {
    const v = V(), ray = v.camera.getPickRay(screen);
    let c = null;
    try { c = ray && v.scene.globe.pick(ray, v.scene); } catch (_) { c = null; }
    // Terrain not loaded there yet (a tile skirt reads kilometres underground): the ellipsoid instead.
    if (c && Cesium.Cartographic.fromCartesian(c).height < -1000) c = null;
    if (!c) { try { c = v.camera.pickEllipsoid(screen, v.scene.globe.ellipsoid); } catch (_) { c = null; } }
    if (!c) return null;
    const k = Cesium.Cartographic.fromCartesian(c);
    return [+Cesium.Math.toDegrees(k.longitude).toFixed(7), +Cesium.Math.toDegrees(k.latitude).toFixed(7), +k.height.toFixed(1)];
  }
  // kind: point | line | area. Click to add; double-click or Enter to finish;
  // Backspace undoes a point; Esc or right-click cancels. A point can also go "At the camera": where the camera is,
  // in mid-air or underground, with that height kept (hsrc { k: 'camera' }; the keys Z, X, C do the same into My data).
  function startDraw(kind, group) {
    const v = V();
    if (!v) return;
    stopDraw();
    const pts = [];
    const banner = el('div', 'pjf-banner');
    const btext = el('span'), atCam = kind === 'point' ? el('button', 'pjf-bbtn', 'At the camera') : null;
    const say = () => { btext.textContent = kind === 'point' ? 'Click on the map to place the point, or put it where the camera is · Esc to cancel '
      : `Click to add points (${pts.length}) · double-click or Enter to finish · Backspace undo · Esc cancel`; };
    banner.appendChild(btext); if (atCam) { atCam.type = 'button'; atCam.title = 'A point where the camera is now, in mid-air or underground, at that height'; banner.appendChild(atCam); }
    say(); document.body.appendChild(banner);
    const h = new Cesium.ScreenSpaceEventHandler(v.scene.canvas);
    const def = v.screenSpaceEventHandler;
    const saved = [Cesium.ScreenSpaceEventType.LEFT_CLICK, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK].map(t => [t, def.getInputAction(t)]);
    saved.forEach(([t]) => def.removeInputAction(t));           // no picking / zooming while drawing
    const temp = kind === 'point' ? null : v.entities.add({ polyline: { positions: new Cesium.CallbackProperty(() => pts.concat(kind === 'area' && pts.length > 2 ? [pts[0]] : []).map(p => Cesium.Cartesian3.fromDegrees(p[0], p[1], p[2])), false),
      width: 3, material: Cesium.Color.fromCssColorString(ROOT_COLOR), clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN } });
    const finish = async () => {
      const need = kind === 'line' ? 2 : kind === 'area' ? 3 : 1;
      if (pts.length < need) { toast(`A ${kind} needs at least ${need} points`); return; }
      const coords = pts.slice();
      stopDraw();
      await editFeature(null, { kind, coords, group: group || '' });
    };
    if (atCam) atCam.addEventListener('click', async () => {
      const k = Cesium.Cartographic.fromCartesian(v.camera.positionWC || v.camera.position);
      const p = [+Cesium.Math.toDegrees(k.longitude).toFixed(7), +Cesium.Math.toDegrees(k.latitude).toFixed(7), +k.height.toFixed(2)];
      stopDraw();
      await editFeature(null, { kind: 'point', coords: [p], group: group || '', hsrc: { k: 'camera' } });
    });
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); stopDraw(); }
      else if (e.key === 'Enter') { e.preventDefault(); finish(); }
      else if (e.key === 'Backspace' && pts.length) { e.preventDefault(); pts.pop(); say(); }
    };
    document.addEventListener('keydown', key, true);
    h.setInputAction(ev => {
      const p = lonLatAt(ev.position);
      if (!p) return;
      if (kind === 'point') { pts.push(p); finish(); return; }
      const last = pts[pts.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);          // a double-click's second click
      say();
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    h.setInputAction(() => finish(), Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    h.setInputAction(() => stopDraw(), Cesium.ScreenSpaceEventType.RIGHT_CLICK);
    F.draw = { kind, pts, stop() { h.destroy(); if (temp) v.entities.remove(temp); banner.remove(); document.removeEventListener('keydown', key, true); saved.forEach(([t, fn]) => { if (fn) def.setInputAction(fn, t); }); } };
  }
  function stopDraw() { if (F.draw) { const d = F.draw; F.draw = null; d.stop(); } }

  // ── Editing ──────────────────────────────────────────────────────────────
  function groupSelect(cur) {
    const s = el('select', 'pj-input');
    s.appendChild(new Option('(top level)', ''));
    const add = (pid, depth) => FL.liveGroups(pj.P).filter(g => (g.parent || '') === pid).forEach(g => {
      s.appendChild(new Option('  '.repeat(depth) + g.name, g.id, false, g.id === cur)); add(g.id, depth + 1);
    });
    add('', 0);
    s.value = cur || '';
    return s;
  }
  async function editFeature(id, fresh) {
    if (!pj.pid) return;
    const f = id ? pj.P.features[id] : fresh;
    if (!f) return;
    const body = el('div', 'pj-form');
    const name = el('input', 'pj-input'); name.value = f.name || ''; name.placeholder = 'Name';
    const desc = el('textarea', 'pj-input'); desc.rows = 4; desc.value = f.desc || ''; desc.placeholder = 'Description (a line “flex: cave=…; station=…” marks a cave entrance)';
    const grp = groupSelect(f.group || '');
    const col = el('input'); col.type = 'color'; col.value = (f.style && f.style.color) || (f.group ? groupColor(f.group) : ROOT_COLOR);
    const lab = (t, x) => { const r = el('div', 'pj-f'); r.appendChild(el('div', 'pj-f-l', t)); r.appendChild(x); return r; };
    body.append(lab('Name', name), lab('Description', desc), lab('Folder', grp), lab('Colour', col));
    if (f.coords && f.kind === 'point') body.appendChild(el('div', 'pj-sub', `${f.coords[0][1].toFixed(6)}, ${f.coords[0][0].toFixed(6)}` + (f.hsrc && f.hsrc.k === 'camera' && f.coords[0][2] != null ? `, ${(+f.coords[0][2]).toFixed(1)} m (at the camera)` : '')));
    if (f.coords && f.kind !== 'point') body.appendChild(el('div', 'pj-sub', `${f.coords.length} points`));
    setTimeout(() => name.focus(), 50);
    // A point can carry a lead (a dig, a blowing hole): the "?" sits on it.
    const leadOn = id && f.kind === 'point' ? Object.values(pj.P.leads).find(L => !L.deleted && L.target === FL.T.feature(id)) : null;
    const r = await dialog({ title: (id ? '' : 'New ') + ({ point: 'point', line: 'line', area: 'area' }[f.kind]) + (id ? ` “${f.name || ''}”` : ''), body, wide: true,
      buttons: [{ label: 'Cancel', value: null }, ...(id ? [{ label: 'Delete', value: 'rm', danger: true }] : []),
        ...(id && f.kind === 'point' ? [{ label: leadOn ? '❓ Its lead…' : '❓ Make it a lead…', value: 'lead' }] : []), { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    if (r.button === 'lead') {
      const nm = '“' + (f.name || 'surface point') + '” (surface)';
      if (leadOn) A.editLead(null, nm, { id: leadOn.id, rec: leadOn, fields: leadOn.fields, active: FL.leadActive(leadOn) });
      else A.editLead(null, nm, { target: FL.T.feature(id), fields: { status: 'open', desc: f.desc || '' } });
      return;
    }
    if (r.button === 'rm') { await record('feature.set', { feature: id, removed: true }); return; }
    const data = { feature: id || FL.uid(12), kind: f.kind, name: name.value.trim().slice(0, 120), desc: desc.value.trim().slice(0, 4000), group: grp.value };
    const colour = col.value.toLowerCase();
    if (colour !== (grp.value ? groupColor(grp.value) : ROOT_COLOR).toLowerCase() || (f.style && f.style.color)) data.style = { color: colour };
    if (!id) {
      data.coords = f.coords;
      if (f.kind === 'point' && f.hsrc && f.hsrc.k === 'camera') data.hsrc = { k: 'camera' };                       // at the camera: that height, not the ground
      else if (f.kind === 'point' && HM()) { const m = await HM().stamp(f.coords[0][0], f.coords[0][1]); data.coords = m.coords; data.hsrc = m.hsrc; }     // its own height, measured now
    }
    await record('feature.set', data);
  }
  async function editGroup(id, parent) {
    const g = id ? pj.P.groups[id] : { name: '', parent: parent || '' };
    const body = el('div', 'pj-form');
    const name = el('input', 'pj-input'); name.value = g.name || ''; name.placeholder = 'Folder name';
    const par = groupSelect(g.parent || '');
    if (id) [...par.options].forEach(o => { if (o.value === id || FL.groupPath(pj.P, o.value).some(x => x.id === id)) o.disabled = true; });
    const col = el('input'); col.type = 'color'; col.value = g.color || (g.parent ? groupColor(g.parent) : ROOT_COLOR);
    const lab = (t, x) => { const r = el('div', 'pj-f'); r.appendChild(el('div', 'pj-f-l', t)); r.appendChild(x); return r; };
    body.append(lab('Name', name), lab('Inside', par), lab('Colour (for its features)', col));
    // Lines, points or subfolders inside with a colour of their own keep it
    // over the folder's; changing the colour offers to give them this one.
    const inside = id ? FL.liveFeatures(pj.P).filter(f => f.style && f.style.color && FL.groupPath(pj.P, f.group).some(x => x.id === id)) : [];
    const subs = id ? FL.liveGroups(pj.P).filter(x => x.id !== id && x.color && FL.groupPath(pj.P, x.id).some(y => y.id === id)) : [];
    let all = null;
    if (inside.length || subs.length) {
      const row = el('label', 'pj-row pj-sub'); row.style.display = 'none';
      all = el('input'); all.type = 'checkbox'; all.checked = true;
      const what = [inside.length ? `${inside.length} ${inside.length === 1 ? 'item' : 'items'} with a colour of their own` : '', subs.length ? `${subs.length} subfolder${subs.length === 1 ? '' : 's'} with its own colour` : ''].filter(Boolean).join(' and ');
      row.append(all, ' Also recolour the ' + what);
      body.appendChild(row);
      const was = col.value;
      col.addEventListener('input', () => { row.style.display = col.value !== was ? '' : 'none'; });
    }
    setTimeout(() => name.focus(), 50);
    const r = await dialog({ title: id ? `Folder “${g.name}”` : 'New folder', body,
      buttons: [{ label: 'Cancel', value: null }, ...(id ? [{ label: 'Delete folder', value: 'rm', danger: true }] : []), { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    if (r.button === 'rm') {
      const n = FL.liveFeatures(pj.P).filter(f => FL.groupPath(pj.P, f.group).some(x => x.id === id)).length;
      const ok = !n || await dialog({ title: `Delete “${g.name}”?`, text: `Its ${n} feature(s) move to the top level (nothing is lost; undo in 📁 History).`, buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', value: 'rm', danger: true }] });
      if (ok) await record('group.set', { group: id, removed: true });
      return;
    }
    if (!name.value.trim()) return;
    const recolour = id && all && all.checked && col.value.toLowerCase() !== String(g.color || (g.parent ? groupColor(g.parent) : ROOT_COLOR)).toLowerCase();
    await record('group.set', { group: id || FL.uid(10), name: name.value.trim().slice(0, 80), parent: par.value, color: col.value }, null, recolour ? { quiet: true } : undefined);
    if (recolour) {
      // All at once: one by one, a folder of many tracks took seconds to answer Save.
      await Promise.all(inside.map(f => record('feature.set', { feature: f.id, style: {} }, null, { quiet: true }))
        .concat(subs.map(x => record('group.set', { group: x.id, color: '' }, null, { quiet: true }))));
      A.refresh('feature.set');
      toast(`“${name.value.trim()}” and everything in it now ${col.value}`);
    }
  }

  // ── Import and download ──────────────────────────────────────────────────
  function pick(accept) {
    return new Promise(res => { const i = el('input'); i.type = 'file'; i.accept = accept; i.style.display = 'none'; i.addEventListener('change', () => { res(i.files[0] || null); i.remove(); }); document.body.appendChild(i); i.click(); });
  }
  const lonlat = c => { const k = Cesium.Cartographic.fromCartesian(c); return [+Cesium.Math.toDegrees(k.longitude).toFixed(7), +Cesium.Math.toDegrees(k.latitude).toFixed(7), +k.height.toFixed(1)]; };
  const CHARS = { nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };
  /** Cesium hands a file's description over as HTML: its words, with "&" and "<" as they were written. */
  const plain = h => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_, c) => CHARS[c]).trim();
  // Features of a loaded data source (KML / GPX / GeoJSON), with their folder path.
  function walk(ds, ext) {
    const now = Cesium.JulianDate.now(), out = [];
    const val = p => (p && p.getValue ? p.getValue(now) : p);
    ds.entities.values.forEach(e => {
      const path = []; let p = e.parent; while (p) { if (p.name) path.unshift(p.name); p = p.parent; }
      let kind = null, coords = null, cls = null;
      if (e.polygon) { const h = val(e.polygon.hierarchy); if (h && h.positions && h.positions.length > 2) { kind = 'area'; coords = h.positions.map(lonlat); } }
      else if (e.polyline) { const ps = val(e.polyline.positions); if (ps && ps.length > 1) { kind = 'line'; coords = ps.map(lonlat); } }
      else if (e.position && (e.billboard || e.point || e.label || !e.entityCollection || true)) { const ps = val(e.position); if (ps) { kind = 'point'; coords = [lonlat(ps)]; cls = HM() ? HM().classify(e, ext) : null; } }
      if (!kind) return;
      if (kind === 'area' && coords.length > 3) { const a = coords[0], b = coords[coords.length - 1]; if (a[0] === b[0] && a[1] === b[1]) coords.pop(); }
      out.push({ kind, coords, name: e.name || '', desc: plain(val(e.description)), path, cls });
    });
    return out;
  }
  async function loadFile(file) {
    const n = file.name.toLowerCase();
    if (/\.gpx$/.test(n)) return Cesium.GpxDataSource.load(file, { clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN });
    if (/\.(geo)?json$/.test(n)) return Cesium.GeoJsonDataSource.load(JSON.parse(await file.text()));
    return Cesium.KmlDataSource.load(file, { camera: V().scene.camera, canvas: V().scene.canvas, clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN });
  }
  // Imported points: the ground measured once from the best terrain and stored as the point's own height; the file's height
  // kept next to it (hsrc.fileH). A KMZ point with an absolute altitude keeps the file's height (hsrc.k 'file'). Lines and
  // areas stay draped: no heights added.
  const BULK = 200;                                   // from here on a file is "large": one save for all of it, no guessed heights
  async function stampImported(items) {
    const pts = items.filter(it => it.kind === 'point' && it.cls);
    const asks = pts.filter(it => it.cls.k !== 'file');
    // The usual 12 s, and 15 ms more per point for a large file (at most 10 minutes). A point the terrain did not answer
    // for in that time is not given a guessed height: it stays without one (drawn on the ground like an older point, and
    // "Store heights for N older points" measures it later).
    const ms = asks.length && HM() ? await HM().stampMany(asks.map(it => [it.coords[0][0], it.coords[0][1]]), Math.min(600000, 12000 + 15 * asks.length)) : [];
    pts.forEach(it => {
      const c = it.cls, lon = it.coords[0][0], lat = it.coords[0][1];
      if (c.k === 'file') { it.coords = [[lon, lat, c.fileH]]; it.hsrc = { k: 'file', fileH: c.fileH }; return; }
      const m = ms[asks.indexOf(it)];
      if (!m || (m.exact === false && asks.length > BULK)) return;
      it.coords = [[lon, lat, +m.h.toFixed(2)]];
      it.hsrc = HM().ground(m.t);
      if (c.fileH != null) it.hsrc.fileH = c.fileH;
    });
  }
  async function importFile(parent, given) {
    if (!pj.pid) return;
    const file = given || await pick('.gpx,.kml,.kmz,.geojson,.json');
    if (!file) return;
    let items;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    try { items = walk(await loadFile(file), ext); } catch (e) { dialog({ title: 'Could not read the file', text: e.message || String(e) }); return; }
    if (!items.length) { toast('No points, lines or areas in that file'); return; }
    toast(`Importing ${items.length} feature(s)…`);
    // Everything is saved together (recordMany: a few large writes), not one item at a time: a file of thousands of points
    // took a save, and a wait for the answer, per point.
    const top = FL.uid(10), list = [];
    list.push({ op: 'group.set', group: top, name: file.name.replace(/\.[^.]+$/, '').slice(0, 80), parent: parent || '' });
    const groups = new Map([['', top]]);
    const groupFor = path => {
      let id = top, key = '';
      for (const nm of path) {
        key += '/' + nm;
        if (!groups.has(key)) { const g = FL.uid(10); list.push({ op: 'group.set', group: g, name: nm.slice(0, 80), parent: id }); groups.set(key, g); }
        id = groups.get(key);
      }
      return id;
    };
    if (items.filter(it => it.kind === 'point').length > BULK) toast('Measuring the ground under the points…');
    await stampImported(items);
    for (const it of items) { const group = groupFor(it.path); list.push(Object.assign({ op: 'feature.set', feature: FL.uid(12), kind: it.kind, coords: it.coords, name: it.name.slice(0, 120), desc: it.desc.slice(0, 4000), group }, it.hsrc ? { hsrc: it.hsrc } : {})); }
    const saved = await A.recordMany(list);
    if (!saved) return;
    if (saved.length < list.length) { A.refresh('feature.set'); return; }      // the save stopped part-way (recordMany said so); what was saved shows
    F.open['g:' + top] = true;
    A.refresh('feature.set');
    toast(`Imported ${items.length} feature(s) into “${file.name}”`);
  }
  function download(gid, fmt) {
    const g = gid ? pj.P.groups[gid] : null;
    const base = ((g && g.name) || (pj.P.name || 'project') + ' features').replace(/[^\w.-]+/g, '-');
    const [text, type, ext] = fmt === 'kml' ? [FL.featuresKML(pj.P, gid, g ? g.name : (pj.P.name || 'FLEX') + ' — FLEX only'), 'application/vnd.google-earth.kml+xml', 'kml']
      : fmt === 'gpx' ? [FL.featuresGPX(pj.P, gid), 'application/gpx+xml', 'gpx']
      : [JSON.stringify(FL.featuresGeoJSON(pj.P, gid), null, 1), 'application/geo+json', 'geojson'];
    const a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = `${base}.${ext}`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function downloadMenu(gid) {
    const r = await A.choose('Download for CalTopo', 'CalTopo imports any of these (Import… in its map menu). KML keeps the folders; GPX is the most widely read.', [
      { label: 'KML (keeps folders)', value: 'kml', primary: true }, { label: 'GeoJSON', value: 'geojson' }, { label: 'GPX', value: 'gpx' }]);
    if (r) download(gid, r);
  }
  // The map's unsaved points (right-click → add) into the project.
  async function adoptPoints() {
    const v = V(), now = Cesium.JulianDate.now();
    const es = v.entities.values.filter(e => e.properties && e.properties.isUserLabel && e.position);
    for (const e of es) {
      const nm = e.label && e.label.text ? (e.label.text.getValue ? e.label.text.getValue(now) : e.label.text) : (e.name || 'Point');
      const at = lonlat(e.position.getValue(now)), m = HM() ? await HM().stamp(at[0], at[1]) : null;
      await record('feature.set', Object.assign({ feature: FL.uid(12), kind: 'point', coords: m ? m.coords : [at], name: String(nm).slice(0, 120), group: '' }, m ? { hsrc: m.hsrc } : {}), null, { quiet: true });
      if (window._myData) await window._myData.forgetPoint(e, 'moved');      // moved out of My data
      v.entities.remove(e);
    }
    A.refresh('feature.set');
    toast(`${es.length} point(s) are now in the project`);
  }

  // ── Overlay folders (CalTopo map, data files) ────────────────────────────
  function overlayTree(src) {
    // Folder entities are those other entities hang under; Cesium hides a
    // folder's children with it.
    const kids = new Map();
    src.ds.entities.values.forEach(e => { const p = e.parent || null; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(e); });
    return kids;
  }
  const srcKey = (src, path) => 's:' + (src.url || src.name) + '|' + path;
  function applyOverlayHidden() {
    const w = ws(); if (!w) return;
    const h = hidden();
    w.vectorSources().forEach(src => {
      const kids = overlayTree(src);
      const visit = (parent, path) => (kids.get(parent) || []).forEach(e => {
        const p = path + '/' + (e.name || e.id);
        e.show = !h[srcKey(src, p)];
        visit(e, p);
      });
      visit(null, '');
    });
  }

  // ── Cave entrances from point descriptions ───────────────────────────────
  // The tag with its optional z and id (caltopo-send.js); the plain reader when that module is missing.
  const tagOf = d => (window._ctSend ? window._ctSend.parseTag(d) : FL.flexTag(d));
  function scanTags() {
    const out = [], w = ws(), now = window.Cesium ? Cesium.JulianDate.now() : null;
    if (!pj.pid || !w) return out;
    w.vectorSources().forEach(src => src.ds.entities.values.forEach(e => {
      if (!e.position) return;
      const d = e.description && (e.description.getValue ? e.description.getValue(now) : e.description);
      const t = tagOf(d);
      if (!t) return;
      const p = e.position.getValue(now); if (!p) return;
      out.push(Object.assign({ from: src.kind === 'caltopo' ? 'CalTopo' : src.name, point: e.name || '', at: lonlat(p) }, t));
    }));
    FL.liveFeatures(pj.P).forEach(f => { const t = tagOf(f.desc); if (t && f.kind === 'point') out.push(Object.assign({ from: 'this project', point: f.name, at: f.coords[0] }, t)); });
    out.forEach(t => {
      const byId = t.id && pj.P.caves[t.id] && !pj.P.caves[t.id].removed ? t.id : null;      // the id wins: the cave may have been renamed
      const cid = byId || FL.caveForName(pj.P, t.cave);
      const cv = cid && pj.P.caves[cid];
      t.cid = cid || null;
      t.file = cv ? ((cv.sources || []).map(s => s.file).find(fl => pj.P.cavefiles[fl] && !pj.P.cavefiles[fl].removed) || null) : (pj.P.cavefiles[t.cave] ? t.cave : null);
      const place = t.file && pj.P.cavefiles[t.file].place;
      t.placedHere = !!(place && place.mode === 'anchor' && place.station === t.station &&
        Math.abs(place.lat - t.at[1]) < 1e-5 && Math.abs(place.lon - t.at[0]) < 1e-5);
    });
    // Several entrances per cave (doc 14, rule 3): markers with the same cave id; the first is the main entrance.
    const byCave = {};
    out.forEach(t => { if (t.cid) (byCave[t.cid] || (byCave[t.cid] = [])).push(t); });
    Object.keys(byCave).forEach(cid => {
      const e = FL.entrancesOf(byCave[cid], cid), same = (t, x) => x.at === t.at && x.station === t.station;
      byCave[cid].forEach(t => { const k = e.findIndex(x => same(t, x)); t.main = k === 0; t.entrance = k + 1; t.entrances = e.length; });
    });
    // One marker places a file; the others (extra entrances, other caves of a multi-cave file) pin it.
    const byFile = {};
    out.forEach(t => { if (t.cid && t.file) (byFile[t.file] || (byFile[t.file] = [])).push(t); });
    Object.values(byFile).forEach(l => { const m = l.find(t => t.placedHere) || l.find(t => t.main) || l[0]; l.forEach(t => { t.fileMain = t === m; }); });
    out.forEach(t => {
      const pl = t.file && pj.P.cavefiles[t.file].place;
      t.pinned = !!(pl && (pl.controlPoints || []).some(cp => cp.station === t.station && Math.abs(cp.lat - t.at[1]) < 1e-5 && Math.abs(cp.lon - t.at[0]) < 1e-5));
    });
    F.tags = out;
    return out;
  }
  // The height of an entrance: the tag's z when it has one (else the marker's own); the terrain's reading wins only when it has one
  // worth using (no terrain loaded reads 0, which must not override a z).
  async function entranceElev(t) {
    const zTag = isFinite(t.z) ? t.z : (t.at[2] || 0);
    let elev = zTag;
    try {
      const k = [Cesium.Cartographic.fromDegrees(t.at[0], t.at[1])];
      const s = await Cesium.sampleTerrainMostDetailed(V().terrainProvider, k);
      if (s && s[0] && isFinite(s[0].height) && !(Math.abs(s[0].height) < 0.01 && zTag)) elev = s[0].height;
    } catch (_) {}
    return +elev.toFixed(1);
  }
  // Save a file's placement and redraw it there.
  async function placeFile(file, place) {
    const w = ws(), cf = pj.P.cavefiles[file];
    await record('cavefile.set', { file, place });
    F.heights = null;                                   // a check made before this no longer describes the placement
    const r = await fetch('/api/lib/blob/' + cf.h + '.' + (cf.ext || 'plt'));
    if (!r.ok) { toast('The survey file isn’t on this computer'); return false; }
    const style = (w.caveState().find(c => c.name === file) || {}).displayOptions || null;
    w.switching = true;
    try { w.removeCave(file); w.loadCave(file, await r.text(), place, style); } finally { w.switching = false; }
    return true;
  }
  async function placeAtTag(t) {
    const cf = pj.P.cavefiles[t.file];
    if (!cf) return;
    const elev = await entranceElev(t);
    const old = cf.place || {};
    const place = { mode: 'anchor', station: t.station, lat: t.at[1], lon: t.at[0], elev, survey: '', declination: old.declination ?? null };
    if (old.heights) place.heights = old.heights;
    if (old.mode === 'anchor' && old.station === t.station && old.controlPoints) place.controlPoints = old.controlPoints;
    if (await placeFile(t.file, place)) toast(`${t.cave} placed at ${t.point || 'the marker'} (station ${t.station})`);
  }
  // Another entrance (of this cave, or of another cave in the same file) held where its marker is: a 🎯 pin, so the file follows.
  async function pinAtTag(t) {
    const cf = pj.P.cavefiles[t.file];
    if (!cf) return;
    if (!cf.place || cf.place.mode !== 'anchor') { toast('Place the cave at its main entrance first'); return; }
    const cp = { station: t.station, lat: t.at[1], lon: t.at[0], elev: await entranceElev(t) };
    const place = Object.assign({}, cf.place, { controlPoints: (cf.place.controlPoints || []).filter(x => x.station !== t.station).concat([cp]) });
    if (await placeFile(t.file, place)) toast(`Pinned station ${t.station} at ${t.point || 'the marker'}`);
  }
  // Place a file at its first entrance and pin every other entrance of its caves, so the whole file fits the markers.
  async function fitFileToEntrances(file) {
    const cf = pj.P.cavefiles[file];
    const tags = F.tags.filter(t => t.file === file && t.cid && t.station);
    const order = tags.filter(t => t.placedHere).concat(tags.filter(t => t.main && !t.placedHere), tags.filter(t => !t.main && !t.placedHere));
    const imp = (window._caveImports || []).find(i => i && i.parsed && i.name === file);
    const fit = FL.entranceFit(order, imp ? new Set(imp.parsed.stations.map(s => s.name)) : null);
    if (!cf || !fit) { toast('None of the entrance markers is on a station of this file'); return; }
    const old = cf.place || {};
    const place = { mode: 'anchor', station: fit.main.station, lat: fit.main.at[1], lon: fit.main.at[0], elev: await entranceElev(fit.main), survey: '', declination: old.declination ?? null };
    if (old.heights) place.heights = old.heights;
    if (fit.pins.length) place.controlPoints = fit.pins;
    if (await placeFile(file, place)) toast(`${file} fitted to ${fit.pins.length + 1} entrance${fit.pins.length ? 's' : ''}`);
  }
  // For the workspace list: the tag to paste into a CalTopo marker.
  function copyTag(file) {
    const cv = FL.liveCaves(pj.P).find(c => (c.sources || []).some(s => s.file === file));
    const place = (pj.P.cavefiles[file] || {}).place;
    const imp = (window._caveImports || []).find(i => i.name === file);
    const st = (place && place.station && place.station !== '__first__' && place.station) || (imp && imp.parsed.stations[0] && imp.parsed.stations[0].name) || '?';
    const z = place && isFinite(place.elev) && place.mode === 'anchor' ? place.elev : undefined;
    const mk = window._ctSend ? window._ctSend.makeTag : (c, s) => FL.makeFlexTag(c, s);
    const tag = mk(cv ? cv.name : file.replace(/\.plt$/i, ''), st, { z, id: cv ? cv.id : undefined });
    (navigator.clipboard ? navigator.clipboard.writeText(tag) : Promise.reject()).then(() => toast('Copied: ' + tag), () => dialog({ title: 'CalTopo tag', text: 'Put this line in the description of the entrance marker in CalTopo (z is the entrance height, id the cave’s id in the project; the marker still works with only cave and station):', input: { value: tag } }));
    return tag;
  }

  // ── The panel ────────────────────────────────────────────────────────────
  function sec(root, title, open, build, keyName) {
    const k = keyName || title;
    const s = el('div', 'lp-section');
    const h = el('div', 'lp-section-header');
    const isOpen = F.open[k] != null ? F.open[k] : open;
    h.innerHTML = `<span class="lp-section-arrow">${isOpen ? '▾' : '▸'}</span> ${esc(title)}`;
    const b = el('div', 'lp-section-body' + (isOpen ? ' open' : ''));
    h.addEventListener('click', () => { F.open[k] = !b.classList.contains('open'); b.classList.toggle('open', F.open[k]); h.querySelector('.lp-section-arrow').textContent = F.open[k] ? '▾' : '▸'; });
    s.append(h, b); root.appendChild(s); build(b);
  }
  // The project's features, CalTopo and data-file folders are listed in
  // 📍 Surface's columns (surface-columns.js). Here: cave entrances marked on
  // points, in 🕳 Caves.
  function render() {
    const root = document.getElementById('pjf-tags');
    if (window._surfCols) window._surfCols.render();
    if (!root) return;
    root.textContent = '';
    if (!pj.pid) return;
    const tags = scanTags();
    sec(root, `Cave entrances on the map (${tags.length})`, tags.some(t => !t.placedHere), b => {
      b.appendChild(el('div', 'pj-note', 'A point whose description has a line “flex: cave=<cave name>; station=<entrance station>; z=<metres>; id=<cave id>” (z and id are optional) — in CalTopo or in this project — marks where a cave’s entrance is. FLEX places the cave there when you say so. 🕳 Caves → ⋯ on the cave → “Copy CalTopo tag” gives you the line.'));
      if (!tags.length) b.appendChild(el('div', 'pj-sub', 'None found.'));
      const fitted = new Set();
      tags.forEach(t => {
        const r = el('div', 'pj-item');
        r.appendChild(el('div', 'pj-item-t', `🕳 ${t.cave} · station ${t.station || '?'}${t.entrances > 1 ? ` · entrance ${t.entrance} of ${t.entrances}${t.main ? ' (main)' : ''}` : ''}`));
        r.appendChild(el('div', 'pj-sub', `${t.point || 'point'} (${t.from}) · ${t.at[1].toFixed(5)}, ${t.at[0].toFixed(5)}`));
        const row = el('div', 'pj-row');
        const multi = t.file && (pj.P.cavefiles[t.file] || {}).multi;
        if (!t.cid && !t.file) row.appendChild(el('span', 'pj-sub', 'No cave of that name in this project: until it is surveyed this is a surface point (check the name, or add the cave).'));
        else if (!t.file) row.appendChild(el('span', 'pj-sub', 'The cave’s survey file isn’t stored in the project yet: load it and save.'));
        else if (!t.fileMain && t.cid) {
          if (t.pinned) row.appendChild(el('span', 'pj-sub', '🎯 pinned here'));
          else row.appendChild(btn('Pin the cave here', () => pinAtTag(t), 'small'));
        } else if (t.placedHere) row.appendChild(el('span', 'pj-sub', '✓ placed here'));
        else row.appendChild(btn('Place the cave here', () => placeAtTag(t), 'small primary'));
        const same = tags.filter(x => x.file === t.file && x.cid && x.station);
        if (t.file && !fitted.has(t.file) && new Set(same.map(x => x.station)).size > 1) {
          fitted.add(t.file);
          row.appendChild(btn(multi ? 'Fit the whole file to its entrances' : 'Fit the cave to its entrances', () => fitFileToEntrances(t.file), 'small'));
        }
        r.appendChild(row);
        b.appendChild(r);
      });
    }, 'tags');
    renderHeights(root, tags);
  }
  // ── Entrance heights against the LiDAR (entrance-heights.js) ─────────────
  // Entrances are tied to the LiDAR by hand, so the loaded point clouds are the only judge here, never the terrain.
  // Read only when the button is pressed: every return of every class within a few metres of each entrance (noise
  // classes included, whatever the LiDAR panel's class switches show), at full detail. The result names the clouds it was read from and
  // stays until a placement changes or the check is run again. The check writes nothing and offers no change of height.
  const EH = () => window._entranceHeights;
  const shownClouds = () => { const pv = window.potreeViewer; return ((pv && pv.scene && pv.scene.pointclouds) || []).filter(pc => pc.visible !== false); };
  const cloudName = (pc, i) => pc.name || (pc.pcoGeometry && pc.pcoGeometry.url ? String(pc.pcoGeometry.url).split('/').slice(-2, -1)[0] : '') || 'Point cloud ' + (i + 1);
  async function checkHeights() {
    const E = EH();
    if (!E || (F.heights && F.heights.busy)) return;
    const list = E.rows(pj.P.cavefiles, F.tags);
    const ask = list.filter(r => r.role !== 'utm');
    const T = window.THREE, clouds = shownClouds();
    let got = null;
    F.heights = { busy: true, note: '' };
    render();
    try {
      if (ask.length && clouds.length) got = await E.read(clouds, ask, { proj4: window.proj4, frameDef: window._pcFrame && window._pcFrame.def(), nameOf: cloudName,
        vec: (x, y) => (T && T.Vector3 ? new T.Vector3(x, y, 0) : { x, y, z: 0 }),
        onProgress: (d, n) => { const b = document.getElementById('pjf-heights-check'); if (b) b.textContent = `Reading the LiDAR… ${d} of ${n}`; } });
    } catch (e) { console.warn('[features] entrance heights', e); }
    let k = 0;
    const judged = list.map(r => E.judge(r, r.role === 'utm' || !got ? null : got[k++]));
    F.heights = { pid: pj.pid, judged, sum: E.summary(judged), clouds: got ? clouds.map(cloudName) : [] };
    render();
    return F.heights;
  }
  function renderHeights(root, tags) {
    const E = EH();
    if (!E) return;
    const n = E.rows(pj.P.cavefiles, tags).filter(r => r.role !== 'utm').length;
    if (!n && !tags.length) return;
    const H = F.heights && F.heights.pid === pj.pid ? F.heights : null;
    const busy = F.heights && F.heights.busy;
    const title = 'Entrance heights' + (H ? (H.sum.off ? ` (${H.sum.off} away from the LiDAR)` : H.sum.unknown ? ` (${H.sum.unknown} unknown)` : H.sum.ok ? ' (all on the LiDAR)' : '') : '');
    sec(root, title, !!(H && H.sum.off), b => {
      b.appendChild(el('div', 'pj-note', `Compares the height each cave is placed or pinned at, and any z on its marker, with the loaded point cloud: every return of every class within ${E.RADIUS_M} m of the entrance, noise included. An entrance whose nearest return is more than ${E.TOL_M} m away is flagged. The terrain is not used. Nothing is changed.`));
      const row = el('div', 'pj-row');
      const go = btn(busy ? 'Reading the LiDAR…' : H ? 'Check again' : `Check ${n} entrance height${n === 1 ? '' : 's'} against the LiDAR`, () => checkHeights(), 'small' + (H ? '' : ' primary'));
      go.id = 'pjf-heights-check'; go.disabled = !!busy || !n;
      row.appendChild(go);
      b.appendChild(row);
      if (!n) b.appendChild(el('div', 'pj-sub', 'No cave is placed at an entrance yet.'));
      if (!H) return;
      if (!H.clouds.length) b.appendChild(el('div', 'pj-sub pjf-height-none', 'No point cloud is loaded, so nothing could be checked. Load the LiDAR over the entrances (LiDAR panel), then check again.'));
      else b.appendChild(el('div', 'pj-sub', `Read from ${H.clouds.length === 1 ? 'the cloud ' + H.clouds[0] : H.clouds.length + ' clouds: ' + H.clouds.join(', ')}.`));
      const order = { off: 0, unknown: 1, ok: 2, skipped: 3 };
      H.judged.slice().sort((x, y) => order[x.verdict] - order[y.verdict] || (y.worst || 0) - (x.worst || 0)).forEach(j => {
        const r = el('div', 'pj-item pjf-height pjf-height-' + j.verdict);
        const mark = { off: '⚠', ok: '✓', unknown: '?', skipped: '–' }[j.verdict];
        r.appendChild(el('div', 'pj-item-t', `${mark} ${j.cave}${j.station ? ' · station ' + j.station : ''}${j.role === 'pinned' ? ' · 🎯 pin' : j.role === 'marker' ? ' · marker only' : ''}`));
        r.appendChild(el('div', 'pj-sub', E.line(j)));
        const cl = E.classLine(j);
        if (cl) r.appendChild(el('div', 'pj-sub pjf-height-classes', cl));
        if (j.lon != null) {
          const act = el('div', 'pj-row');
          act.appendChild(btn('Go there', () => highlight({ kind: 'point', coords: [[j.lon, j.lat, 0]], key: 'eh:' + j.file + ':' + j.station }, true), 'small'));
          r.appendChild(act);
        }
        b.appendChild(r);
      });
    }, 'heights');
  }
  F.checkHeights = checkHeights;                       // tests
  // ── Fly to and highlight (double-click a row; a click only highlights) ───
  // Heights: imported / CalTopo points are clamped to the ground and stored at
  // 0, so the ground under them is looked up before flying there.
  async function grounded(coords) {
    const v = V(), out = [], need = [];
    coords.forEach((p, i) => {
      if (p[2]) { out[i] = p[2]; return; }
      const h = v.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(p[0], p[1]));
      if (h != null && isFinite(h)) out[i] = h; else need.push(i);
    });
    if (need.length) {
      try {
        const k = await Cesium.sampleTerrainMostDetailed(v.terrainProvider, need.map(i => Cesium.Cartographic.fromDegrees(coords[i][0], coords[i][1])));
        need.forEach((i, j) => { out[i] = isFinite(k[j].height) ? k[j].height : 0; });
      } catch (_) { need.forEach(i => { out[i] = 0; }); }
    }
    return coords.map((p, i) => [p[0], p[1], out[i] || 0]);
  }
  function entCoords(e) {
    const now = Cesium.JulianDate.now(), val = p => (p && p.getValue ? p.getValue(now) : p);
    if (e.polygon) { const h = val(e.polygon.hierarchy); if (h && h.positions) return { kind: 'area', coords: h.positions.map(lonlat) }; }
    if (e.polyline) { const ps = val(e.polyline.positions); if (ps && ps.length) return { kind: 'line', coords: ps.map(lonlat) }; }
    if (e.position) { const p = val(e.position); if (p) return { kind: 'point', coords: [lonlat(p)] }; }
    return null;
  }
  async function highlight(g, fly) {
    const v = V(); if (!v || !g || !g.coords || !g.coords.length) return;
    if (!F.hl) { F.hl = new Cesium.CustomDataSource('pjf-highlight'); v.dataSources.add(F.hl); }
    F.hl.entities.removeAll();
    F.hlKey = g.key || null; window.dispatchEvent(new Event('flex-highlight'));      // 📍 Surface marks its row
    const coords = await grounded(g.coords);
    const pos = coords.map(p => Cesium.Cartesian3.fromDegrees(p[0], p[1], p[2]));
    const Y = Cesium.Color.fromCssColorString('#ffe600');
    if (g.kind === 'point') {
      F.hl.entities.add({ position: pos[0], point: { pixelSize: 22, color: Y.withAlpha(0.25), outlineColor: Y, outlineWidth: 3, disableDepthTestDistance: Number.POSITIVE_INFINITY } });
    } else {
      F.hl.entities.add({ polyline: { positions: g.kind === 'area' ? pos.concat([pos[0]]) : pos, width: 7, material: new Cesium.PolylineGlowMaterialProperty({ color: Y, glowPower: 0.25 }), clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN } });
    }
    if (fly) {
      const bs = Cesium.BoundingSphere.fromPoints(pos); bs.radius = Math.max(bs.radius * 1.5, 120);
      v.camera.flyToBoundingSphere(bs, { duration: 1.0, offset: new Cesium.HeadingPitchRange(v.camera.heading, Cesium.Math.toRadians(-40), Math.max(bs.radius * 2.5, 250)) });
    }
    v.scene.requestRender && v.scene.requestRender();
  }
  function clearHighlight() { const had = F.hlKey != null; if (F.hl) F.hl.entities.removeAll(); F.hlKey = null; if (had) window.dispatchEvent(new Event('flex-highlight')); if (V() && V().scene.requestRender) V().scene.requestRender(); }
  const flyTo = f => highlight({ kind: f.kind, coords: f.coords, key: 'f:' + f.id }, true);
  // A row: click highlights, double-click flies there too.
  function rowActs(r, get) {
    let t = null;
    r.addEventListener('click', ev => { if (ev.target.closest('button,input')) return; clearTimeout(t); t = setTimeout(() => highlight(get(), false), 220); });
    r.addEventListener('dblclick', ev => { if (ev.target.closest('button,input')) return; clearTimeout(t); highlight(get(), true); });
    r.title = 'Click: highlight · double-click: fly there';
  }

  // ── Labels: Cesium's own look on the globe; with LiDAR loaded, drawn over
  // the point cloud (as the points of interest are) so they show through it.
  window._pjfLabel = text => ({
    text, font: '15px sans-serif', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, pixelOffset: new Cesium.Cartesian2(0, -10),
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, window._labelCull ? window._labelCull.far() : 8000),   // label-cull.js scales it with how many there are
    disableDepthTestDistance: 5000,
  });
  // Point cloud drawn over the map: a visible cloud with at least one class of
  // points shown ("5" hides every class but leaves the cloud "visible").
  const lidarShown = () => {
    if (HL.force != null) return HL.force;
    const pv = window.potreeViewer, pcs = (pv && pv.scene && pv.scene.pointclouds) || [];
    if (!pcs.some(pc => pc.visible !== false)) return false;
    const cls = pv.classifications || (pv.scene && pv.scene.classifications);
    return !cls || !Object.keys(cls).length || Object.values(cls).some(c => !c || c.visible !== false);
  };
  const HL = { divs: new Map(), heights: new Map(), mode: null, box: null };
  window._pjfHtml = HL; HL.lidarShown = () => lidarShown();   // tests
  function labelled() {
    const out = [];
    if (F.src) F.src.entities.values.forEach(e => { if (e.label && e.position) out.push(e); });
    const w = ws();
    if (w) w.vectorSources().forEach(src => src.ds.entities.values.forEach(e => { if (e.label && e.position) out.push(e); }));
    return out;
  }
  function updateHtml() {
    const v = V(); if (!v) return;
    const on = lidarShown();
    const ents = labelled();
    // 📍 Surface → Labels off: no names at all (surface-columns.js).
    if (window._surfLabelsOff) {
      if (HL.divs.size) { HL.divs.forEach(d => d.remove()); HL.divs.clear(); }
      ents.forEach(e => { if (e.label && !e._pjfLab) { e.label.show = false; e._pjfLab = true; } });
      HL.mode = 'off';
      return;
    }
    if (HL.mode === 'off') { ents.forEach(e => { if (e._pjfLab) { e._pjfLab = false; if (!e._pjfHid) e.label.show = !e._fsNoLabel; } }); HL.mode = null; }
    if (!on) {
      if (HL.mode !== false) {
        HL.divs.forEach(d => d.remove()); HL.divs.clear();
        ents.forEach(e => { if (e._pjfHid) { e.label.show = !e._fsNoLabel; if (e.point) e.point.show = !e._fsNoPoint; if (e.billboard) e.billboard.show = true; e._pjfHid = false; } });
        HL.mode = false;
      }
      return;
    }
    HL.mode = true;
    if (!HL.box) HL.box = document.getElementById('html_label_container') || document.body;
    const now = Cesium.JulianDate.now(), live = new Set();
    for (const e of ents) {
      if (!e._pjfHid) { e.label.show = false; if (e.point) e.point.show = false; if (e.billboard) e.billboard.show = false; e._pjfHid = true; }
      if (!e.isShowing) continue;
      if (e._lcHide) { const d0 = HL.divs.get(e.id); if (d0) d0.style.display = 'none'; continue; }       // not among the readable ones (label-cull.js)
      const p = e.position.getValue(now); if (!p) continue;
      let h = HL.heights.get(e.id);
      const k = Cesium.Cartographic.fromCartesian(p);
      if (h == null) { const g = v.scene.globe.getHeight(k); if (g != null && isFinite(g)) { h = g; HL.heights.set(e.id, g); } }
      const world = h == null ? p : Cesium.Cartesian3.fromRadians(k.longitude, k.latitude, Math.max(h, k.height));
      const sp = v.scene.cartesianToCanvasCoordinates(world);
      live.add(e.id);
      let d = HL.divs.get(e.id);
      if (!sp || sp.x < -60 || sp.y < -60 || sp.x > window.innerWidth + 60 || sp.y > window.innerHeight + 60 ||
          Cesium.Cartesian3.distance(v.camera.positionWC, world) > 8000) { if (d) d.style.display = 'none'; continue; }
      if (!d) {
        // The name, and the point's own icon in its colour: the cloud covers
        // Cesium's, and a hidden Cesium point can't be clicked, so the icon
        // here takes the click (selects it, as a map click would).
        d = document.createElement('div'); d.className = 'pjf-html-wrap';
        const lab = document.createElement('div'); lab.className = 'html-label pjf-html';
        lab.textContent = (e.label.text && e.label.text.getValue ? e.label.text.getValue(now) : e.name) || e.name || '';
        const dot = document.createElement('div'); dot.className = 'pjf-dot';
        const col = e.point && e.point.color && e.point.color.getValue ? e.point.color.getValue(now) : null;
        if (col) dot.style.background = col.toCssColorString();
        dot.title = e.name || '';
        dot.addEventListener('click', ev => { ev.stopPropagation(); const vv = V(); if (vv) vv.selectedEntity = e; });
        d.append(lab, dot);
        HL.box.appendChild(d); HL.divs.set(e.id, d);
      }
      d.firstChild.style.display = e._fsNoLabel ? 'none' : '';       // names off for its folder (folder-style.js)
      d.style.display = 'block'; d.style.left = Math.round(sp.x) + 'px'; d.style.top = Math.round(sp.y) + 'px';
    }
    for (const [id, d] of HL.divs) if (!live.has(id)) { d.remove(); HL.divs.delete(id); }
  }

  // ── Wiring ───────────────────────────────────────────────────────────────
  let t = null;
  function changed(e) {
    if (e && !/^(feature\.|group\.|cave|accept|reject)/.test(e.op)) return;
    clearTimeout(t);
    t = setTimeout(() => { draw(); render(); }, 120);
  }
  let tv = null;                                       // its own timer: sharing t cancelled a pending draw()
  window._onVectorSourcesChanged = () => { applyOverlayHidden(); clearTimeout(tv); tv = setTimeout(() => render(), 150); };
  // A click on a project feature shows it in the details panel (info-panel.js);
  // editing is a second step there (✏️ Edit), not the click itself.
  const hook = setInterval(() => {
    const v = V();
    if (!v || !v.selectedEntityChanged) return;
    clearInterval(hook);
    v.scene.postRender.addEventListener(window._perfProbe && window._perfProbe.timed ? window._perfProbe.timed(updateHtml) : updateHtml);    // timed: counts as Labels & points in the Speed panel
    // New terrain under the points: forget the ground heights the labels sat
    // on (again once its tiles have arrived).
    window.addEventListener('flex-terrain-changed', () => {
      HL.heights.clear(); v.scene.requestRender && v.scene.requestRender();
      setTimeout(() => { HL.heights.clear(); v.scene.requestRender && v.scene.requestRender(); }, 3000);
    });
    changed(null);
  }, 300);
  ['#featuresCollapsible', '#caveCollapsible'].forEach(t => document.querySelector(`[data-target="${t}"]`)?.addEventListener('click', () => setTimeout(render, 0)));

  const st = document.createElement('style');
  st.textContent = `
    .pjf-height-off .pj-item-t { color: #ffb020; }
    .pjf-height-unknown .pj-item-t, .pjf-height-skipped .pj-item-t { opacity: .75; }
  .pjf-html-wrap { position: absolute; width: 0; height: 0; pointer-events: none; }
  .pjf-html-wrap .pjf-html { left: 0; top: 0; }
  .pjf-html-wrap .pjf-html::after { display: none; }
  .pjf-dot { position: absolute; left: -6px; top: -6px; width: 12px; height: 12px; border-radius: 50%; background: #ffb020; border: 2px solid #000; box-shadow: 0 0 5px rgba(0,0,0,.6);
    pointer-events: auto; cursor: pointer; box-sizing: border-box; }
  .pjf-dot:hover { transform: scale(1.3); }
  .pjf-banner { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 99999; background: rgba(20,20,30,.92); color: #fff; font: 13px system-ui, sans-serif;
    padding: 8px 14px; border-radius: 6px; border: 1px solid #ffb020; }
  .pjf-banner .pjf-bbtn { margin-left: 8px; pointer-events: auto; background: rgba(255,255,255,.12); color: #fff; border: 1px solid rgba(255,255,255,.35); border-radius: 4px; padding: 1px 8px; font: inherit; font-size: 12px; cursor: pointer; }
  .pjf-folder, .pjf-item { display: flex; align-items: center; gap: 4px; font-size: 12px; padding: 2px 4px; border-radius: 4px; }
  .pjf-item { cursor: pointer; } .pjf-item:hover, .pjf-folder:hover { background: rgba(255,255,255,.07); }
  .pjf-name { flex: 1; cursor: pointer; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pjf-arrow { cursor: pointer; width: 12px; display: inline-block; }
  .pjf-tools { display: flex; gap: 2px; } .pjf-tools .pj-btn { margin: 0; padding: 0 5px; }
  .pjf-row { margin: 2px 0 4px; }
  .pjf-item .pjf-edit { margin: 0 0 0 auto; padding: 0 5px; opacity: .6; } .pjf-item:hover .pjf-edit { opacity: 1; }
  .pjf-item { user-select: none; }`;
  document.head.appendChild(st);

  window._pjf = { entityFor, labelled, hidden, setHidden, groupColor, colorOf, downloadMenu, overlayTree, srcKey, entCoords, adoptPoints, highlight, clearHighlight, updateHtml, changed, render, draw, startDraw, stopDraw, editFeature, editGroup, importFile, download, scanTags, placeAtTag, copyTag, applyOverlayHidden, walk };
})();
