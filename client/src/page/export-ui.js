// FLEX Export UI (the area via area-picker.js and its editable polygon, export dialog, progress polling).
// Classic script (not an ES module): it ran as an inline script at parse time and
// talks to flex.js through window.* hooks, so it keeps that timing.
// ── FLEX Export UI ──────────────────────────────────────────────────────────
(function() {
  'use strict';
  let _bboxCorner1 = null, _bboxCorner2 = null;
  let _drawEntity = null;
  let _exportJobId = null, _pollTimer = null;

  // ── EPT dataset loader — reads directly from loaded Potree point clouds ───
  window._refreshEptDatasets = function _refreshEptDatasets() {
    const sel  = document.getElementById('export_ept_select');
    const hint = document.getElementById('export_ept_hint');
    if (!sel) return;
    try {
      const pcs = window.potreeViewer && window.potreeViewer.scene && window.potreeViewer.scene.pointclouds;
      if (!pcs || !pcs.length) {
        sel.innerHTML = '<option value="">— no point clouds loaded —</option>';
        hint.textContent = 'Load a point cloud in the LiDAR panel first.';
        return;
      }
      const was = sel.value;
      sel.innerHTML = '';
      pcs.forEach(pc => {
        const name = pc.name || '';
        // Prefer the original URL we captured in the addPC hook (has scheme + ept.json)
        // Fall back to pcoGeometry.url and ensure it ends with ept.json
        let url = _eptOriginalUrls[name] || (pc.pcoGeometry && pc.pcoGeometry.url) || '';
        if (url && !url.endsWith('ept.json')) url = url.replace(/\/$/, '') + '/ept.json';
        const opt = document.createElement('option');
        opt.value       = url;
        opt.textContent = name || url;
        sel.appendChild(opt);
      });
      if (was && [...sel.options].some(o => o.value === was)) sel.value = was;      // the list is read again by others: the choice stays
      hint.textContent = pcs.length === 1 ? 'Auto-selected.' : pcs.length + ' datasets loaded.';
    } catch(e) {
      sel.innerHTML = '<option value="">— error reading viewer —</option>';
      hint.textContent = e.message;
    }
  }

  // Refresh whenever the export panel is opened
  const _exportCollapsible = document.getElementById('exportCollapsible');
  if (_exportCollapsible) {
    new MutationObserver(() => {
      if (_exportCollapsible.classList.contains('show')) _refreshEptDatasets();
    }).observe(_exportCollapsible, { attributes: true, attributeFilter: ['class'] });
  }

  // Track original URLs passed to addPC (pcoGeometry.url strips the scheme)
  const _eptOriginalUrls = {}; // pcName -> original full URL with ept.json

  // Also refresh when a PC is added — wrap window.addPC once it exists
  function _hookAddPC() {
    if (window.addPC && !window.addPC._eptRefreshHooked) {
      const _orig = window.addPC;
      window.addPC = function(url) {
        // Capture original URL, keyed by the same name flex.js derives
        if (url) {
          try {
            const name = url.replace(/\/ept\.json.*$/i, '').split('/').filter(Boolean).pop() || url;
            _eptOriginalUrls[name] = url.endsWith('ept.json') ? url : url.replace(/\/$/, '') + '/ept.json';
          } catch(_) {}
        }
        const result = _orig.apply(this, arguments);
        setTimeout(_refreshEptDatasets, 1500);
        return result;
      };
      window.addPC._eptRefreshHooked = true;
    }
  }
  // Try immediately, then keep trying until addPC exists
  _hookAddPC();
  const _hookInterval = setInterval(() => { _hookAddPC(); if (window.addPC && window.addPC._eptRefreshHooked) clearInterval(_hookInterval); }, 500);

  // ── The area: the shared area picker (area-picker.js) ────────────────────
  // Draw a polygon or a box, a KML / KMZ polygon, the project footprint + margin, any polygon on the map or a
  // processed area. A polygon becomes this panel's own editable polygon (drag corners, add one at a middle handle,
  // right-click removes one); a box is drawn as before.
  let _picker = null, _pickerSetting = false;
  function _usePickedArea(a) {
    if (_pickerSetting) return;
    _pickerSetting = true;
    try {
      _clearArea();
      if (!a) return;
      if (a.polygon && a.polygon.length >= 3) { _exportSetPolygon(a.polygon, a.label === 'drawn' ? 'drawn' : a.label); }
      else if (a.bbox) {
        _bboxCorner1 = [a.bbox[0], a.bbox[1]]; _bboxCorner2 = [a.bbox[2], a.bbox[3]];
        _drawRectEntity(); _updateBboxDisplay();
        document.getElementById('export_run_btn').disabled = false;
      }
    } finally { _pickerSetting = false; }
  }
  function _ensurePicker() {
    const host = document.getElementById('export_area_picker');
    if (_picker || !host || !window._areaPicker) return _picker;
    _picker = window._areaPicker.create({
      host, exportPanel: true,
      hasFootprint: () => !!(window._pj && window._pj.pid),
      footprint: async () => { const pj = window._pj || {}; if (!pj.pid || !window._pjx || !window._pjx.info) return []; let nm = ''; try { nm = window._customLayers.api.projectName(); } catch (_) {} return (await window._pjx.info({ id: pj.pid, name: nm })).footprint || []; },
      onChange: a => _usePickedArea(a),
    });
    return _picker;
  }
  window._exportAreaPicker = () => _ensurePicker();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _ensurePicker); else _ensurePicker();
  window.addEventListener('flex-project-changed', () => { if (_picker) _picker.refresh(); });
  // Opening Process refreshes the polygons on the map (they change while the panel is closed).
  { const pane = document.getElementById('exportCollapsible');
    if (pane) new MutationObserver(() => { if (pane.classList.contains('show') && _picker) _picker.refresh(); }).observe(pane, { attributes: true, attributeFilter: ['class'] }); }

  function _pickPos(windowPos) {
    try {
      const ray = cesiumViewer.camera.getPickRay(windowPos);
      const pos = cesiumViewer.scene.globe.pick(ray, cesiumViewer.scene);
      return pos || null;
    } catch (e) { return null; }
  }


  function _drawRectEntity() {
    if (_drawEntity) { try { cesiumViewer.entities.remove(_drawEntity); } catch(e){} }
    if (!_bboxCorner1 || !_bboxCorner2) return;
    const [w, s] = [Math.min(_bboxCorner1[0], _bboxCorner2[0]), Math.min(_bboxCorner1[1], _bboxCorner2[1])];
    const [e, n] = [Math.max(_bboxCorner1[0], _bboxCorner2[0]), Math.max(_bboxCorner1[1], _bboxCorner2[1])];
    _drawEntity = cesiumViewer.entities.add({
      rectangle: {
        coordinates: Cesium.Rectangle.fromDegrees(w, s, e, n),
        material: Cesium.Color.fromCssColorString('#0099ff').withAlpha(0.18),
        outline: true, outlineColor: Cesium.Color.fromCssColorString('#00aaff'), outlineWidth: 2
      }
    });
  }

  // ✕ beside the area: clears it here and in the picker.
  window._exportClearBbox = function() {
    _clearArea();
    if (_picker && _picker.area() && !_pickerSetting) { _pickerSetting = true; try { _picker.clear(); } finally { _pickerSetting = false; } }
  };
  function _clearArea() {
    _bboxCorner1 = _bboxCorner2 = null;
    _polyClear();
    _polyNote('');
    if (_drawEntity) { try { cesiumViewer.entities.remove(_drawEntity); } catch(e){} _drawEntity = null; }
    document.getElementById('export_bbox_display').style.display = 'none';
    document.getElementById('export_run_btn').disabled = true;
    document.getElementById('export_download_wrap').style.display = 'none';
  }

  function _updateBboxDisplay() {
    if (!_bboxCorner1 || !_bboxCorner2) return;
    const [w, s] = [Math.min(_bboxCorner1[0], _bboxCorner2[0]), Math.min(_bboxCorner1[1], _bboxCorner2[1])];
    const [e, n] = [Math.max(_bboxCorner1[0], _bboxCorner2[0]), Math.max(_bboxCorner1[1], _bboxCorner2[1])];
    const txt = document.getElementById('export_bbox_text');
    txt.style.color = '';
    if (_exportPoly) {
      const crossing = _polySelfCrossing(_exportPoly);
      txt.innerHTML = `${window.icon('polygon', '1.15em', 'ico-l')}Polygon${_exportPolyLabel ? ' ' + _exportPolyLabel.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) : ''}: ` +
        `${_exportPoly.length} points, ${_polyAreaKm2(_exportPoly).toFixed(3)} km²` +
        (_exportPoly.length <= POLY_EDIT_MAX ? '<br><span style="opacity:.75">Drag a dot to move it, a small dot to add one; right-click removes one.</span>'
                                            : '<br><span style="opacity:.75">Too many points to edit here.</span>') +
        (crossing ? '<br><b style="color:#ff7a7a">Its edges cross — fix that before exporting.</b>' : '');
      document.getElementById('export_run_btn').disabled = crossing;
    } else {
      txt.textContent = `${s.toFixed(4)}°N, ${w.toFixed(4)}°W → ${n.toFixed(4)}°N, ${e.toFixed(4)}°W`;
    }
    document.getElementById('export_bbox_display').style.display = 'block';
  }

  // ── Polygon export area ──────────────────────────────────────────────────
  // Drawn here (click points; close on the first point, a double-click or
  // Enter) or loaded from a KML/KMZ. A hard cut: the exporter ends the
  // terrain exactly at the line, blanks the textures outside it and keeps
  // only the caves inside. The export frame is still the box around it, so
  // the bbox corners are set to the polygon's bounds and everything that
  // reads them keeps working.
  let _exportPoly = null, _exportPolyLabel = '';     // [[lon, lat], ...], open ring
  let _polyDraft = null, _polyHover = null;          // while drawing
  let _polyFill = null, _polyLine = null, _polyHandles = [], _polyEditHandler = null, _polyDrag = null;
  const POLY_EDIT_MAX = 400;                         // more points than this: no drag handles

  const _polyRing = () => (_polyDraft || _exportPoly || []);
  const _c3 = p => Cesium.Cartesian3.fromDegrees(p[0], p[1]);
  function _polyMetres(pts) {
    const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 111320;
    return pts.map(p => [p[0] * mx, p[1] * my]);
  }
  function _polyAreaKm2(pts) {
    const m = _polyMetres(pts);
    let a = 0;
    for (let i = 0; i < m.length; i++) { const p = m[i], q = m[(i + 1) % m.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2e6;
  }
  // Two edges that are not neighbours cross (the exporter takes such a
  // shape by the even-odd rule, which is rarely what was meant).
  function _polySelfCrossing(pts) {
    const n = pts.length;
    if (n < 4 || n > 3000) return false;
    const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const c = pts[j], d = pts[(j + 1) % n];
        if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
      }
    }
    return false;
  }
  // Even-odd, in degrees (fine over an export's few kilometres).
  function _pointInPoly(lon, lat, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((xi <= lon) !== (xj <= lon) && lat >= yi + (lon - xi) * (yj - yi) / (xj - xi)) c = !c;
    }
    return c;
  }
  window._exportPointInArea = (lon, lat) => !_exportPoly || _pointInPoly(lon, lat, _exportPoly);

  function _polyEntities() {
    if (!_polyFill) {
      _polyFill = cesiumViewer.entities.add({
        polygon: {
          hierarchy: new Cesium.CallbackProperty(() => {
            const r = _polyRing();
            return r.length >= 3 ? new Cesium.PolygonHierarchy(r.map(_c3)) : new Cesium.PolygonHierarchy([]);
          }, false),
          material: Cesium.Color.fromCssColorString('#0099ff').withAlpha(0.18),
        },
      });
    }
    if (!_polyLine) {
      _polyLine = cesiumViewer.entities.add({
        polyline: {
          positions: new Cesium.CallbackProperty(() => {
            const r = _polyRing().slice();
            if (_polyDraft && _polyHover) r.push(_polyHover);
            if (r.length >= 2 && (!_polyDraft || r.length >= 3)) r.push(r[0]);
            return r.map(_c3);
          }, false),
          clampToGround: true, classificationType: Cesium.ClassificationType.TERRAIN, width: 2,
          material: Cesium.Color.fromCssColorString('#00aaff'),
        },
      });
    }
  }
  function _polyRemoveEntities() {
    for (const e of [_polyFill, _polyLine, ..._polyHandles]) if (e) { try { cesiumViewer.entities.remove(e); } catch (_) {} }
    _polyFill = _polyLine = null; _polyHandles = [];
  }
  // Drag handles: a dot per point, a small dot mid-edge to add one. The
  // entities are kept and moved, not re-created: re-created point
  // entities stopped being pickable after a drag.
  function _polyBuildHandles() {
    const r = _polyRing();
    const want = (!r.length || r.length > POLY_EDIT_MAX) ? [] :
      r.map((p, k) => ({ kind: 'v', k, p })).concat(_polyDraft ? [] :
        r.map((p, k) => { const q = r[(k + 1) % r.length]; return { kind: 'm', k, p: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] }; }));
    while (_polyHandles.length > want.length) { try { cesiumViewer.entities.remove(_polyHandles.pop()); } catch (_) {} }
    while (_polyHandles.length < want.length) {
      const e = cesiumViewer.entities.add({
        position: Cesium.Cartesian3.ZERO,
        point: { pixelSize: 10, color: Cesium.Color.WHITE,
                 outlineColor: Cesium.Color.fromCssColorString('#0077dd'), outlineWidth: 2,
                 heightReference: Cesium.HeightReference.CLAMP_TO_TERRAIN, disableDepthTestDistance: Number.POSITIVE_INFINITY },
      });
      _polyHandles.push(e);
    }
    // Opaque colours: translucent points don't pick reliably.
    const midColor = Cesium.Color.fromCssColorString('#a8d8ff');
    want.forEach((w, i) => {
      const e = _polyHandles[i];
      e._flexPoly = { kind: w.kind, k: w.k };
      e.position = _c3(w.p);
      e.point.pixelSize = w.kind === 'v' ? 10 : 7;
      e.point.color = w.kind === 'v' ? Cesium.Color.WHITE : midColor;
    });
  }
  function _screenOf(p) {
    const st = Cesium.SceneTransforms;
    const f = st.worldToWindowCoordinates || st.wgs84ToWindowCoordinates;
    return f ? f(cesiumViewer.scene, _c3(p)) : null;
  }
  function _lonLatAt(windowPos) {
    const pos = _pickPos(windowPos);
    if (!pos) return null;
    const c = Cesium.Cartographic.fromCartesian(pos);
    return [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude)];
  }

  // Use a polygon: from the area picker, or a test. pts: [[lon, lat], ...].
  window._exportSetPolygon = function _exportSetPolygon(pts, label) {
    pts = (pts || []).map(p => [+p[0], +p[1]]).filter(p => isFinite(p[0]) && isFinite(p[1]));
    pts = pts.filter((p, k) => !k || p[0] !== pts[k - 1][0] || p[1] !== pts[k - 1][1]);
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3) return false;
    _polyClear();
    if (_drawEntity) { try { cesiumViewer.entities.remove(_drawEntity); } catch (_) {} _drawEntity = null; }
    _exportPoly = pts; _exportPolyLabel = label || '';
    _polyEntities();
    _polyBuildHandles();
    _polySyncBox();
    _polyStartEditing();
    return true;
  };
  window._exportGetPolygon = () => (_exportPoly ? _exportPoly.map(p => p.slice()) : null);
  // The area as it is now (box, polygon or nothing), for others that use it (⛰ project terrain, custom-layers.js).
  window._exportArea = () => (!_bboxCorner1 || !_bboxCorner2) ? null : { bbox: [Math.min(_bboxCorner1[0], _bboxCorner2[0]), Math.min(_bboxCorner1[1], _bboxCorner2[1]), Math.max(_bboxCorner1[0], _bboxCorner2[0]), Math.max(_bboxCorner1[1], _bboxCorner2[1])], polygon: window._exportGetPolygon(), crossing: !!(_exportPoly && _polySelfCrossing(_exportPoly)), label: _exportPolyLabel };
  function _polySyncBox() {
    if (!_exportPoly) return;
    const lons = _exportPoly.map(p => p[0]), lats = _exportPoly.map(p => p[1]);
    _bboxCorner1 = [Math.min(...lons), Math.min(...lats)];
    _bboxCorner2 = [Math.max(...lons), Math.max(...lats)];
    _updateBboxDisplay();
  }
  function _polyStartEditing() {
    if (_polyEditHandler) { _polyEditHandler.destroy(); _polyEditHandler = null; }
    if (!_exportPoly || _exportPoly.length > POLY_EDIT_MAX) return;
    const ctl = cesiumViewer.scene.screenSpaceCameraController;
    const handleAt = (pos) => {
      const hits = cesiumViewer.scene.drillPick(pos, 5);
      const h = hits.map(x => x && x.id).find(e => e && e._flexPoly);
      return h ? h._flexPoly : null;
    };
    _polyEditHandler = new Cesium.ScreenSpaceEventHandler(cesiumViewer.canvas);
    _polyEditHandler.setInputAction((ev) => {
      if (window._apDrawing) return;                 // an area picker is drawing
      const h = handleAt(ev.position);
      if (!h) return;
      if (h.kind === 'm') { _exportPoly.splice(h.k + 1, 0, _lonLatAt(ev.position) || _exportPoly[h.k].slice()); _polyDrag = h.k + 1; }
      else _polyDrag = h.k;
      ctl.enableInputs = false;
      _polyBuildHandles();
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);
    _polyEditHandler.setInputAction((mv) => {
      if (_polyDrag == null) return;
      const p = _lonLatAt(mv.endPosition);
      if (!p) return;
      _exportPoly[_polyDrag] = p;
      const e = _polyHandles.find(x => x._flexPoly.kind === 'v' && x._flexPoly.k === _polyDrag);
      if (e) e.position = _c3(p);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    _polyEditHandler.setInputAction(() => {
      if (_polyDrag == null) return;
      _polyDrag = null;
      ctl.enableInputs = true;
      _exportPolyLabel = _exportPolyLabel.replace(/( \(edited\))?$/, ' (edited)');
      _polyBuildHandles();
      _polySyncBox();
    }, Cesium.ScreenSpaceEventType.LEFT_UP);
    _polyEditHandler.setInputAction((ev) => {
      const h = handleAt(ev.position);
      if (!h || h.kind !== 'v' || _exportPoly.length <= 3) return;
      _exportPoly.splice(h.k, 1);
      _polyBuildHandles();
      _polySyncBox();
    }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);
  }
  function _polyClear() {
    _exportPoly = null; _exportPolyLabel = ''; _polyDraft = null; _polyDrag = null;
    if (_polyEditHandler) { _polyEditHandler.destroy(); _polyEditHandler = null; }
    try { cesiumViewer.scene.screenSpaceCameraController.enableInputs = true; } catch (_) {}
    _polyRemoveEntities();
  }

  // ── Polygon from a KML / KMZ ─────────────────────────────────────────────
  // A KML / KMZ polygon: the picker's KML… (area-picker.js reads the file).
  window._exportLoadKml = function() { const p = _ensurePicker(); if (p) p.loadKml(); };
  function _polyNote(msg, bad) {
    const el = document.getElementById('export_poly_note');
    if (!el) return;
    el.textContent = msg; el.style.color = bad ? '#ff7a7a' : 'rgba(255,255,255,0.55)';
    el.style.display = msg ? 'block' : 'none';
    if (bad) document.getElementById('export_bbox_display').style.display = 'block';
  }
  function _polyFlyTo() {
    if (!_exportPoly) return;
    const lons = _exportPoly.map(p => p[0]), lats = _exportPoly.map(p => p[1]);
    const pad = 0.15 * Math.max(Math.max(...lons) - Math.min(...lons), Math.max(...lats) - Math.min(...lats));
    try {
      cesiumViewer.camera.flyTo({ destination: Cesium.Rectangle.fromDegrees(Math.min(...lons) - pad, Math.min(...lats) - pad,
                                                                           Math.max(...lons) + pad, Math.max(...lats) + pad), duration: 1.2 });
    } catch (_) {}
  }
  // ── Collect cave shots within bbox ───────────────────────────────────────
  // walls: false sends the survey lines without the passage walls.
  function _collectCavesInBbox(minLon, minLat, maxLon, maxLat, { walls = true, poly = null } = {}) {
    // Access the global cave import state from flex.js
    let surveys = [];
    // The open project (project.js): surveys named by their project cave, with ids in meta.
    const pjx = window._pjExport ? window._pjExport() : null;
    const pjCaves = new Map();               // export cave name → project cave id
    const surveyMap = {};
    const handledIds = new Set();
    const areaLabels = [];
    const invOut = [];                       // inventories (inventory.js): chests at stations and surface points
    const rigOut = [];                       // rigging notes (project-rigging.js)
    // In the box, and inside the export polygon when there is one.
    const inBox = (lon, lat) => lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat &&
                                (!poly || _pointInPoly(lon, lat, poly));

    // First: caves rendered by _rerenderCave keep their coordinate converter,
    // so shots and stations are rebuilt from the parsed survey itself. Every
    // shot carries its from/to station names and every station its name,
    // LRUD and distance, whether or not station dots are switched on and
    // whatever the cave size (big caves draw one polyline per segment, which
    // carries no station names). Stations are grouped per cave so the viewer
    // never merges two caves' identically named stations.
    try {
      (window._caveImports || []).forEach((imp, ci) => {
        if (!imp || !imp.parsed || typeof imp._convertFn !== 'function') return;
        (imp.cesiumIds || []).forEach(id => handledIds.add(id));
        if (imp.visible === false) return;
        const dopt = imp.displayOptions || {};
        const colors = dopt.surveyColors || {};
        const conv = imp._convertFn;
        const memo = new Map();
        const ll = p => {
          if (memo.has(p)) return memo.get(p);
          let r = null;
          const cart = conv(p.n, p.e, p.v);
          if (cart) {
            const c = Cesium.Cartographic.fromCartesian(cart);
            if (c) r = [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude), c.height];
          }
          memo.set(p, r);
          return r;
        };
        const descOf = {};
        (imp.parsed.surveys || []).forEach(sv => { if (sv.code && !(sv.code in descOf)) descOf[sv.code] = sv.desc || ''; });
        const entryFor = code => {
          const key = `cave${ci}|${code}`;
          if (!surveyMap[key]) {
            const d = descOf[code];
            const pc = pjx ? pjx.caveFor(imp, code) : null;
            let caveName = imp.name || `cave${ci}`;
            if (pc) {                        // two project caves with one name stay two caves
              caveName = pc.name;
              for (let k = 2; pjCaves.has(caveName) && pjCaves.get(caveName) !== pc.id; k++) caveName = `${pc.name} (${k})`;
              pjCaves.set(caveName, pc.id);
            }
            surveyMap[key] = {
              name:  code ? (d ? `${code} — ${d}` : code) : (imp.name || 'Survey'),
              code:  code,
              cave:  caveName,
              color: colors[code] || colors[''] || '#00e5ff',
              shots: [], stations: [],
            };
            const day = window._pjPassTrips && window._pjPassTrips.surveyDate(imp, code);
            if (day) surveyMap[key].date = day;          // Colour by → Trips, Last seen on the phone
            surveys.push(surveyMap[key]);
          }
          return surveyMap[key];
        };
        const hidden  = code => !!(dopt.hiddenSurveys && dopt.hiddenSurveys[code]);
        const surface = code => !!(dopt.surfaceSurveys && dopt.surfaceSurveys[code]);

        for (const seg of imp.parsed.segments || []) {
          const code = seg.survey || '';
          if (hidden(code)) continue;
          if ((seg.isSurface || surface(code)) && !dopt.showSurface) continue;
          const pts = seg.points.filter(p => !p.excluded);
          for (let k = 0; k + 1 < pts.length; k++) {
            const A = pts[k], B = pts[k + 1];
            const a = ll(A), b = ll(B);
            if (!a || !b || !inBox((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue;
            const shot = { from: a, to: b,
              length: +Math.hypot(B.e - A.e, B.n - A.n, B.v - A.v).toFixed(3) };
            if (A.name) shot.from_name = A.name;
            if (B.name) shot.to_name = B.name;
            entryFor(code).shots.push(shot);
          }
        }
        const withShots = new Set((imp.parsed.segments || []).map(sg => sg.survey || ''));
        const doors = new Set(window._pjPassTrips ? window._pjPassTrips.entrancesOf(imp) : []);
        for (const s of imp.parsed.stations || []) {
          const code = s.survey || '';
          if (hidden(code)) continue;
          if ((s.isSurface || surface(code) || !withShots.has(code)) && !dopt.showSurface) continue;
          const p = ll(s);
          if (!p || !inBox(p[0], p[1])) continue;
          const st = { name: s.name || '', lon: p[0], lat: p[1], elev: p[2] };
          // The reading the walls use here (Style → Passage → LRUD at From/To).
          const lr = window._caveStationLrud ? window._caveStationLrud(imp, s) : s.lrud;
          if (lr) st.lrud = [lr.l, lr.r, lr.u, lr.d];
          if (s.dist != null && isFinite(s.dist)) st.dist = s.dist;
          if (s.comment) st.comment = s.comment;
          if (window._pjPassTrips && doors.has(code + '|' + s.name)) st.entrance = true;
          entryFor(code).stations.push(st);
        }
        // Area labels (🏷 Labels): named spots, same conversion as stations
        // (a project cave's from the project, flex.js _caveAreaLabels).
        for (const lb of (window._caveAreaLabels ? window._caveAreaLabels(imp) : dopt.areaLabels) || []) {
          if (!lb || !lb.text) continue;
          const p = ll(lb);
          if (!p || !inBox(p[0], p[1])) continue;
          areaLabels.push({ text: String(lb.text), cave: imp.name || '', lon: p[0], lat: p[1], elev: p[2],
            ...(lb.id ? { id: lb.id, seen: lb.seen || [] } : {}) });      // so a label changed on a phone is known as this one
        }
        // Open leads ride with the survey of the station they hang off: the file's own, and FLEX's
        // (the open project's and My data's, flex-leads.js). A file lead that was adopted into either is
        // exported once, from its record (closed or removed: not at all).
        const stnByName = new Map();
        for (const s of imp.parsed.stations || []) if (!stnByName.has(s.name)) stnByName.set(s.name, s);
        const FX = window._flexLeads ? window._flexLeads.exportFor(imp, stnByName) : null;
        const addLead = (s, station, f) => {
          if (!s || hidden(s.survey || '')) return;
          const p = ll(s);
          if (!p || !inBox(p[0], p[1])) return;
          const lead = { station, lon: p[0], lat: p[1], elev: p[2] };
          if (f.desc) lead.description = String(f.desc);
          if (f.w != null && isFinite(f.w)) lead.width = Number(f.w);
          if (f.h != null && isFinite(f.h)) lead.height = Number(f.h);
          if (f.date) lead.date = String(f.date);
          if (f.status) lead.status = String(f.status);
          if (f.source) lead.source = String(f.source);
          if (f.id) lead.id = String(f.id);
          if (f.priority) lead.priority = String(f.priority);
          if (f.sheet) { lead.sheet = f.sheet; lead.fields = f.fields; }                 // the spreadsheet's: every field, and which line it is
          const sv = entryFor(s.survey || '');
          (sv.leads || (sv.leads = [])).push(lead);
        };
        for (const ld of imp.parsed.leads || []) {
          if (ld.done) continue;
          const s = stnByName.get(ld.station);
          if (FX && FX.adopted(ld, s)) continue;
          if (s && window._pjApi && window._pjApi.pj.pid && window._pjApi.leadInSheet(window._pjApi.caveFor(imp, s.survey || ''), ld)) continue;      // the spreadsheet's line goes along instead
          addLead(s, ld.station, { desc: ld.d, w: ld.w, h: ld.h, date: ld.t, status: 'open', source: 'file' });
        }
        if (FX) for (const fl of FX.leads) addLead(fl.s, fl.station, { desc: fl.fields.desc, w: fl.fields.w, h: fl.fields.h, date: fl.fields.found, status: fl.status, source: 'flex', id: fl.id, priority: fl.fields.priority, sheet: fl.sheet, fields: fl.fields });
        if (window._pjRig) for (const x of window._pjRig.exportAt(imp, stnByName)) {                // rigging notes, the same way
          const p = hidden(x.s.survey || '') ? null : ll(x.s);
          if (p && inBox(p[0], p[1]) && !rigOut.some(r => r.id === x.data.id)) rigOut.push(x.data);
        }
        // Inventories at this file's stations (the project's and My data's, each once): station, the survey's cave name, position, contents and log.
        if (window._inventory) for (const x of window._inventory.exportAt(imp, stnByName)) {
          if (hidden(x.s.survey || '')) continue;
          const p = ll(x.s);
          if (!p || !inBox(p[0], p[1]) || invOut.some(i => i.id === x.data.id)) continue;           // (once, even if two files of a cave both have the station)
          invOut.push(Object.assign(x.data, { station: x.station, cave: entryFor(x.s.survey || '').cave, lon: p[0], lat: p[1], elev: p[2] }));
        }
      });
    } catch(e) { console.warn('Cave export (parsed) error:', e); }

    try {
      // Anything else: read back Cesium entities with the isCaveSurvey property
      cesiumViewer.entities.values.forEach(entity => {
        if (handledIds.has(entity.id)) return;
        if (!entity.properties || !entity.properties.isCaveSurvey || !entity.properties.isCaveSurvey.getValue()) return;
        if (!entity.polyline) return;
        const positions = entity.polyline.positions.getValue(Cesium.JulianDate.now());
        if (!positions || positions.length < 2) return;

        const pts = positions.map(p => {
          const c = Cesium.Cartographic.fromCartesian(p);
          return [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude), c.height];
        });

        // A polyline is one shot (anchored caves) or a whole chain of shots
        // (UTM and large caves): take every consecutive pair, keeping shots
        // whose midpoint falls in the bbox. Taking only the first pair used
        // to drop all but one shot of every chain from the export.
        const shotsIn = [];
        for (let k = 0; k + 1 < pts.length; k++) {
          const midLon = (pts[k][0] + pts[k + 1][0]) / 2;
          const midLat = (pts[k][1] + pts[k + 1][1]) / 2;
          if (!inBox(midLon, midLat)) continue;
          shotsIn.push({ from: pts[k], to: pts[k + 1] });
        }
        if (!shotsIn.length) return;

        const code  = entity.properties.surveyCode ? entity.properties.surveyCode.getValue() : '';
        // Initial name is just the code — 3rd pass enriches it with the real per-survey description
        const name  = code || 'Unknown';
        const color = entity.polyline.material ?
          (entity.polyline.material.color ? entity.polyline.material.color.getValue(Cesium.JulianDate.now()).toCssHexString() : '#00e5ff') : '#00e5ff';
        const key   = code || name;

        if (!surveyMap[key]) {
          surveyMap[key] = { name, color, shots: [] };
          surveys.push(surveyMap[key]);
        }
        surveyMap[key].shots.push(...shotsIn);
      });
    } catch(e) { console.warn('Cave export collection error:', e); }

    // Second pass: collect station point-entities (name + lon/lat/elev)
    try {
      cesiumViewer.entities.values.forEach(entity => {
        if (!entity.properties || !entity.properties.isCaveSurvey || !entity.properties.isCaveSurvey.getValue()) return;
        if (handledIds.has(entity.id)) return;
        if (!entity.point || !entity.position) return;
        const cart = entity.position.getValue(Cesium.JulianDate.now());
        if (!cart) return;
        const c = Cesium.Cartographic.fromCartesian(cart);
        const lon = Cesium.Math.toDegrees(c.longitude);
        const lat = Cesium.Math.toDegrees(c.latitude);
        if (!inBox(lon, lat)) return;
        const code  = entity.properties.surveyCode ? entity.properties.surveyCode.getValue() : '';
        const sname = entity.properties.surveyName ? entity.properties.surveyName.getValue() : '';
        const key   = code || sname;
        if (!surveyMap[key]) return; // only attach to surveys already collected via shots
        if (!surveyMap[key].stations) surveyMap[key].stations = [];
        surveyMap[key].stations.push({ name: entity.name || '', lon, lat, elev: c.height });
      });
    } catch(e) { console.warn('Cave station export error:', e); }

    // Third pass: enrich stations with lrud/dist AND survey names from _caveImports (flex.js global)
    try {
      const imports = window._caveImports || [];
      imports.forEach(imp => {
        if (!imp || !imp.parsed) return;
        // Build surveyCode → description map.
        // Try imp.parsed.surveys[] first (most PLT parsers put descriptions there),
        // then fall back to station-level surveyDesc.
        const descMap = {};
        if (imp.parsed.surveys) {
          imp.parsed.surveys.forEach(sv => {
            const c = sv.code || sv.survey || sv.name;
            const d = sv.description || sv.desc || sv.surveyName || sv.title;
            if (c && d && !descMap[c]) descMap[c] = d;
          });
        }
        if (imp.parsed.stations) {
          imp.parsed.stations.forEach(s => {
            if (s.survey && s.surveyDesc && !descMap[s.survey]) descMap[s.survey] = s.surveyDesc;
          });
        }
        // Apply full survey name (code — description)
        Object.entries(descMap).forEach(([code, desc]) => {
          if (surveyMap[code] && desc) surveyMap[code].name = `${code} — ${desc}`;
        });
        // Enrich station lrud/dist by name match
        (imp.parsed.stations || []).forEach(s => {
          const key = s.survey || '';
          if (!surveyMap[key] || !surveyMap[key].stations) return;
          const match = surveyMap[key].stations.find(st => st.name === s.name);
          if (!match) return;
          const lr = window._caveStationLrud ? window._caveStationLrud(imp, s) : s.lrud;
          if (lr) match.lrud = [lr.l, lr.r, lr.u, lr.d];
          if (s.dist !== undefined) match.dist = s.dist;
        });
      });
    } catch(e) { console.warn('Cave LRUD/dist enrichment error:', e); }

    // Fourth pass: passage walls, exactly as drawn (Style panel → Passage).
    // Each visible cave keeps its wall mesh in world coordinates; send it as
    // lon/lat/height like the shots, keeping triangles whose centre falls in
    // the export box, re-indexed compactly. The exporter converts it to the
    // viewer's frame with the same UTM code as the survey lines.
    const passages = [];
    try {
      const imports = window._caveImports || [];
      imports.forEach(imp => {
        const mesh = walls && imp && imp._passageMesh;
        if (!mesh || imp.visible === false) return;
        mesh.groups.forEach(g => {
          const nv = g.pos.length / 3;
          const lon = new Float64Array(nv), lat = new Float64Array(nv), h = new Float64Array(nv);
          const scratch = new Cesium.Cartesian3();
          for (let i = 0; i < nv; i++) {
            scratch.x = g.pos[3 * i]; scratch.y = g.pos[3 * i + 1]; scratch.z = g.pos[3 * i + 2];
            const c = Cesium.Cartographic.fromCartesian(scratch);
            if (!c) { lon[i] = NaN; continue; }
            lon[i] = Cesium.Math.toDegrees(c.longitude);
            lat[i] = Cesium.Math.toDegrees(c.latitude);
            h[i]   = c.height;
          }
          const remap = new Int32Array(nv).fill(-1);
          const lonlat = [], indices = [];
          for (let t = 0; t + 2 < g.idx.length; t += 3) {
            const a0 = g.idx[t], a1 = g.idx[t + 1], a2 = g.idx[t + 2];
            const cl = (lon[a0] + lon[a1] + lon[a2]) / 3, ca = (lat[a0] + lat[a1] + lat[a2]) / 3;
            if (!inBox(cl, ca)) continue;
            for (const v of [a0, a1, a2]) {
              if (remap[v] < 0) {
                remap[v] = lonlat.length / 3;
                lonlat.push(+lon[v].toFixed(8), +lat[v].toFixed(8), +h[v].toFixed(3));
              }
              indices.push(remap[v]);
            }
          }
          if (indices.length) passages.push({ color: g.hex, opacity: mesh.alpha, lonlat, indices });
        });
      });
    } catch(e) { console.warn('Cave passage export error:', e); }

    surveys = surveys.filter(sv => sv.shots.length || (sv.stations && sv.stations.length) || (sv.leads && sv.leads.length));
    if (window._inventory) for (const x of window._inventory.exportSurface()) if (inBox(x.lon, x.lat)) invOut.push(Object.assign(x.data, { lon: x.lon, lat: x.lat, elev: x.elev }));
    // … and what is kept for a cave as a whole, with no station: it goes with any part of the cave.
    if (pjx) {
      const there = new Set(surveys.map(sv => sv.cave)), cids = [...pjCaves].filter(([name]) => there.has(name)).map(([, id]) => id);
      if (window._pjRig) rigOut.push(...window._pjRig.exportCaves(cids));
      if (window._inventory) invOut.push(...window._inventory.exportCaves(cids));
    }
    const out = { surveys };
    if (invOut.length) out.inventories = invOut;
    if (rigOut.length) out.rigging = rigOut;
    if (passages.length) out.passages = passages;
    if (areaLabels.length) out.labels = areaLabels;
    if (pjx) {                               // FLEX Field links these without asking
      out.project = pjx.project;
      const used = new Set(surveys.map(sv => sv.cave));
      out.cave_ids = [...pjCaves].filter(([name]) => used.has(name)).map(([name, id]) => ({ id, name }));
    }
    return out;
  }

  // ── Surface features: the open project's points, lines and areas inside the area ──
  // Points inside the box / polygon; lines and areas that touch it go whole. Each item with the colour, symbol,
  // width and opacity it is drawn with here (its own colour or its folder's: project-features.js; the rest from the
  // folders' display settings: folder-style.js). View only on the phone. → { version, folders, items, total }
  const _FEAT_SYMBOLS = ['dot', 'square', 'triangle', 'diamond', 'star', 'cross'];
  function _segsCross(a, b, c, d) {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function _collectFeatures(w, s, e, n, poly) {
    const P = (window._pj || {}).P, FL = window.FlexLib;
    if (!P || !FL || !(window._pj || {}).pid || !FL.liveFeatures) return { version: 1, folders: [], items: [], total: 0 };
    const ring = poly && poly.length >= 3 ? poly : [[w, s], [e, s], [e, n], [w, n]];
    const inside = c => c[0] >= w && c[0] <= e && c[1] >= s && c[1] <= n && (!poly || _pointInPoly(c[0], c[1], poly));
    const touches = (cs, closed) => {
      if (cs.some(inside)) return true;
      const m = cs.length - (closed ? 0 : 1);
      for (let i = 0; i < m; i++) {
        const a = cs[i], b = cs[(i + 1) % cs.length];
        for (let j = 0; j < ring.length; j++) if (_segsCross(a, b, ring[j], ring[(j + 1) % ring.length])) return true;
      }
      return closed && cs.length >= 3 && _pointInPoly(ring[0][0], ring[0][1], cs);       // the whole export area inside an area
    };
    const FS = window._folderStyle, pjf = window._pjf;
    const styleOf = f => {
      const st = {};
      const keys = f.group ? FL.groupPath(P, f.group).map(g => 'project:' + g.id) : ['project:'];
      if (FS && FS.get) keys.forEach(k => { const o = FS.get(k) || {}; ['width', 'symbol', 'opacity', 'labels'].forEach(x => { if (o[x] != null) st[x] = o[x]; }); });
      return st;
    };
    const live = FL.liveFeatures(P), items = [], used = new Set();
    for (const f of live) {
      const kind = f.kind === 'area' || f.kind === 'polygon' ? 'area' : f.kind === 'line' ? 'line' : f.kind === 'point' ? 'point' : null;
      if (!kind || !f.coords || !f.coords.length) continue;
      const cs = f.coords.map(c => [+c[0], +c[1]]).filter(c => isFinite(c[0]) && isFinite(c[1]));
      if (!cs.length || (kind === 'point' ? !inside(cs[0]) : !touches(cs, kind === 'area'))) continue;
      const st = styleOf(f), own = f.style || {};
      const colour = String((pjf && pjf.colorOf ? pjf.colorOf(f) : own.color) || '#ffb020').toLowerCase();
      const it = { id: f.id, kind, name: String(f.name || '').slice(0, 120), folder: f.group || '',
        colour: /^#[0-9a-f]{6}$/.test(colour) ? colour : '#ffb020', symbol: _FEAT_SYMBOLS.includes(st.symbol) ? st.symbol : 'dot',
        width: st.width != null ? +st.width : 2, opacity: st.opacity != null ? +st.opacity : 1 };
      if (kind === 'point' && (st.labels === false || (st.labels == null && own.label === false))) it.label = false;
      if (f.desc) it.note = String(f.desc).slice(0, 4000);
      it.lonlat = (kind === 'point' ? cs.slice(0, 1) : cs).map(c => [+c[0].toFixed(7), +c[1].toFixed(7)]);
      items.push(it);
      FL.groupPath(P, f.group).forEach(g => used.add(g.id));
    }
    const folders = FL.liveGroups(P).filter(g => used.has(g.id)).map(g => ({ id: g.id, name: g.name || 'Folder', parent: used.has(g.parent) ? g.parent : '' }));
    return { version: 1, folders, items, total: live.length };
  }
  window._exportFeatures = _collectFeatures;          // tests
  window._exportCaves = _collectCavesInBbox;          // tests

  // ── Reference map layers for the phone (ref-layers.js): one tick box a layer ──
  // Ticked to start: the ones on the map and shown now (looked at again each time the Export panel opens).
  // Points inside the area; lines and areas that touch it go whole (the same test as the surface features).
  function _areaTest(w, s, e, n, poly) {
    const ring = poly && poly.length >= 3 ? poly : [[w, s], [e, s], [e, n], [w, n]];
    const inside = c => c[0] >= w && c[0] <= e && c[1] >= s && c[1] <= n && (!poly || _pointInPoly(c[0], c[1], poly));
    return (kind, cs) => {
      if (kind === 'point') return inside(cs[0]);
      if (cs.some(inside)) return true;
      const closed = kind === 'area', m = cs.length - (closed ? 0 : 1);
      for (let i = 0; i < m; i++) {
        const a = cs[i], b = cs[(i + 1) % cs.length];
        for (let j = 0; j < ring.length; j++) if (_segsCross(a, b, ring[j], ring[(j + 1) % ring.length])) return true;
      }
      return closed && cs.length >= 3 && _pointInPoly(ring[0][0], ring[0][1], cs);
    };
  }
  window._exportAreaTest = _areaTest;                 // tests
  function _refTicks() {
    const box = document.getElementById('export_ref_list'), R = window._refLayers;
    if (!box || !R) return;
    const shown = new Set(((window._layerVm || {}).layers || []).filter(l => l && l.show).map(l => l.name));
    box.innerHTML = '';
    const drawnNames = new Set(((window._layerVm || {}).layers || []).map(l => l && l.name));
    for (const L of R.LAYERS.concat(R.customList ? R.customList(drawnNames) : [])) {      // …and your own ArcGIS feature layers on the map
      const lab = document.createElement('label'); lab.style.cssText = 'display:block; margin:1px 0;';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = 'export_ref_' + L.key.replace(/[^A-Za-z0-9_-]/g, '-'); cb.dataset.ref = L.key; cb.checked = shown.has(L.name);
      lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + L.name));
      box.appendChild(lab);
    }
  }
  window._exportRefTicks = _refTicks;
  const _refChosen = () => Array.from(document.querySelectorAll('#export_ref_list input[data-ref]')).filter(c => c.checked).map(c => c.dataset.ref);
  // The section shows when the open project has surface items; the line under the tick box says how many fall inside.
  let _featKey = '';
  function _refreshFeaturesInfo() {
    const sec = document.getElementById('export_features_section'), lab = document.getElementById('export_features_count');
    if (!sec || !lab) return;
    const P = (window._pj || {}).P, FL = window.FlexLib;
    const total = (window._pj || {}).pid && P && FL && FL.liveFeatures ? FL.liveFeatures(P).length : 0;
    // no project, or one with no surface items: the option stays, greyed, and says why
    const pid = (window._pj || {}).pid, cbF = document.getElementById('export_features_on');
    sec.classList.toggle('exp-off', !total);
    if (cbF) cbF.disabled = !total;
    if (!total) { _featKey = ''; lab.textContent = pid ? 'The open project has no points, lines or areas yet.' : 'Open a project to include its points, lines and areas.'; return; }
    const has = _bboxCorner1 && _bboxCorner2;
    const key = [(window._pj || {}).pid, total, has ? _bboxCorner1.concat(_bboxCorner2).join(',') : '', _exportPoly ? JSON.stringify(_exportPoly) : ''].join('|');
    if (key === _featKey) return;
    _featKey = key;
    if (!has) { lab.textContent = `${total} in the project; draw the area to see how many fall inside.`; return; }
    const w = Math.min(_bboxCorner1[0], _bboxCorner2[0]), s = Math.min(_bboxCorner1[1], _bboxCorner2[1]);
    const e = Math.max(_bboxCorner1[0], _bboxCorner2[0]), n = Math.max(_bboxCorner1[1], _bboxCorner2[1]);
    const c = _collectFeatures(w, s, e, n, _exportPoly || null), k = x => c.items.filter(i => i.kind === x).length;
    lab.textContent = c.items.length
      ? `${c.items.length} of ${total} fall inside the area (${k('point')} point${k('point') === 1 ? '' : 's'}, ${k('line')} line${k('line') === 1 ? '' : 's'}, ${k('area')} area${k('area') === 1 ? '' : 's'}).`
      : `None of the project's ${total} fall inside the area.`;
  }
  window._exportFeaturesInfo = () => { _featKey = ''; _refreshFeaturesInfo(); };
  (function _featuresUi() {
    const cb = document.getElementById('export_features_on');
    if (!cb) return;
    let v = null;
    try { v = localStorage.getItem('flex.export.export_features_on'); } catch (_) {}
    cb.checked = v === '1';                              // off unless it was ticked on this computer
    cb.addEventListener('change', () => { try { localStorage.setItem('flex.export.export_features_on', cb.checked ? '1' : '0'); } catch (_) {} });
    // While the Export panel is open: the project, its items and the drawn area can all change under it.
    let _wasOpen = false;
    setInterval(() => {
      const open = !!(_exportCollapsible && _exportCollapsible.classList.contains('show'));
      if (open && !_wasOpen) _refTicks();                 // each time the panel opens: what is on the map now
      _wasOpen = open;
      if (open) { _refreshFeaturesInfo(); _refreshDocsCount(); _exportEstimate(); }
    }, 1200);
  })();

  // ── Documents: how many the export would carry ───────────────────────────
  // Shown beside "Include documents" while the panel is open: for the caves inside the drawn area (the whole project until one is
  // drawn), with their size on the phone; a line under it when a map has no room for them all, or is near that.
  let _docsKey = '', _docsNext = '', _docsPhone = null;      // _docsPhone: { pages, bytes } of what the map would carry, for the estimate
  const _docsMb = b => b < 950 * 1048576 ? (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0) + ' MB' : +(b / 1073741824).toFixed(1) + ' GB';
  const _docsAsk = async (pid, ids) => (await fetch('/api/export/docs-info?project=' + encodeURIComponent(pid) +
    (ids ? '&caves=' + (ids.map(encodeURIComponent).join(',') || '-') : ''))).json();           // '-': no cave, only what is about the whole project
  const _docsLeft = r => `about ${(r.phone.left > 100 ? Math.round(r.phone.left / 10) * 10 : r.phone.left).toLocaleString()} of ${r.pages.toLocaleString()} scan pages will not fit: they come to about ${_docsMb(r.phone.bytes)} on the phone, and a map holds ${_docsMb(r.phone.cap)}`;
  function _docsWhy(r) {
    const why = document.getElementById('export_docs_why');
    if (!why) return;
    why.textContent = !r ? '' : r.phone.left ? _docsLeft(r).replace(/^a/, 'A') + '. The ones added last stay out. Make one map per area to have them all.'
      : r.phone.bytes > 0.85 * r.phone.cap ? `Close to the ${_docsMb(r.phone.cap)} of scans a map holds: a few pages may stay out. One map per area leaves more room.` : '';
    why.style.display = why.textContent ? 'block' : 'none';
  }
  async function _refreshDocsCount(now) {
    const lab = document.getElementById('export_docs_count'), cb = document.getElementById('export_docs_on');
    if (!lab) return;
    const mode = document.getElementById('export_caves_mode').value, area = window._exportArea();
    const key = JSON.stringify([(window._pj || {}).pid, area, mode, !cb || cb.checked, (window._caveImports || []).map(i => !!i && i.visible !== false)]);
    if (now !== true && (key === _docsKey || key !== _docsNext)) { _docsNext = key; return; }      // (asked once the area has stopped changing)
    _docsKey = _docsNext = key;
    const pjx = window._pjExport ? window._pjExport() : null;
    const pid = pjx && pjx.project && pjx.project.id;
    _docsPhone = null;
    if (!pid) { lab.textContent = '(open a project to include its documents)'; if (cb) cb.disabled = true; _docsWhy(null); return; }
    if (cb) cb.disabled = false;
    try {
      const ids = area ? (_collectCavesInBbox(...area.bbox, { walls: false, poly: area.polygon }).cave_ids || []).map(c => c.id) : null;
      const r = await _docsAsk(pid, ids);
      if (key !== _docsKey) return;                          // the area changed meanwhile
      const goes = r.ok && (!cb || cb.checked) && mode !== 'none';
      lab.textContent = r.ok ? `(${ids ? '' : 'whole project: '}${r.docs} document${r.docs === 1 ? '' : 's'}, ${r.pages} page${r.pages === 1 ? '' : 's'}, about ${_docsMb(r.phone.bytes)} on the phone)` : '';
      if (goes && ids) _docsPhone = { pages: r.pages - r.phone.left, bytes: Math.min(r.phone.bytes, r.phone.cap) };
      _docsWhy(goes ? r : null);
      _exportEstimate();
    } catch (_) { lab.textContent = ''; _docsWhy(null); }
  }
  if (_exportCollapsible) new MutationObserver(() => { if (_exportCollapsible.classList.contains('show')) _refreshDocsCount(true); })
    .observe(_exportCollapsible, { attributes: true, attributeFilter: ['class'] });

  // ── Run export ───────────────────────────────────────────────────────────
  // ── Live HAG filter controls ─────────────────────────────────────────────

  // (The old "LiDAR analysis" of one drawn box lived here: its controls and page code are gone. Analyze by area
  //  (analyze-area.js) and the ridgewalking export cover it; the server routes /api/lidar/* and lidar_derive.py stay,
  //  Analyze by area runs them.)

  // ── Terrain from the map (Cesium) instead of the LiDAR ──────────────────
  // Show the rows for the chosen source. LiDAR hillshade needs the LiDAR, so
  // with map terrain it becomes "From the terrain".
  window._exportSyncTerrainSource = function() {
    const map = document.getElementById('export_terrain_source').value === 'map';
    document.getElementById('export_map_rows').style.display = map ? 'block' : 'none';
    document.getElementById('export_lidar_rows').style.display = map ? 'none' : 'block';
    const hs = document.getElementById('export_hillshade_mode');
    const opt = hs && hs.querySelector('option[value="lidar"]');
    if (opt) opt.disabled = map;
    if (map && hs.value === 'lidar') hs.value = 'dem';
    _exportSyncModes();
  };
  // An option that cannot be had with the current choices stays on the page, greyed, with the reason under its name.
  function _exportOff(rowId, whyId, why, inputs) {
    const row = document.getElementById(rowId), w = document.getElementById(whyId);
    if (!row) return;
    row.classList.toggle('exp-off', !!why);
    if (w) w.textContent = why || '';
    (inputs || []).forEach(id => { const e = document.getElementById(id); if (e) e.disabled = !!why; });
  }
  function _exportSyncModes() {
    const map = document.getElementById('export_terrain_source').value === 'map';
    const ridge = !map && !!(document.getElementById('export_ridgewalk') || {}).checked;
    const needLidar = map ? 'Needs LiDAR terrain: choose "LiDAR point cloud" under Terrain and point cloud.' : '';
    _exportOff('export_ridge_row', 'export_ridge_why', needLidar, ['export_ridgewalk', 'export_ridge_shapes']);
    _exportOff('export_trees_row', 'export_trees_why', needLidar, ['export_trees']);
    _exportOff('export_slope_wrap', 'export_slope_why', map ? 'Needs LiDAR terrain: map terrain is too coarse to say where it is steep.' : '', ['export_slope_map']);
    _exportOff('export_brush_row', 'export_brush_why', map ? 'Needs LiDAR terrain and V2 - Ridgewalking.' : ridge ? '' : 'Made with V2 - Ridgewalking: tick it under What to include.', ['export_brush_strength']);
    _exportOff('export_resolution_row', 'export_resolution_why', map ? 'Map terrain: the cell is set above, under Terrain and point cloud.' : ridge ? 'V2 - Ridgewalking builds the ground on its own 0.3 m cells.' : '', ['export_resolution']);
    const opts = document.getElementById('export_ridge_opts');
    if (opts) opts.style.display = ridge ? 'block' : 'none';
    _exportEstimate();
  }
  window._exportSyncModes = _exportSyncModes;

  // ── A rough estimate of time and file size, under the options ────────────
  // ONE table: correct the numbers here. Measured on the FLEX server (a fast PC), November 2026.
  const EXPORT_COSTS = {
    fixed_s: 15,                 // starting up, packing the zip
    lidar_s_per_km2: 90,         // reading the points, the ground, the mesh, at 0.3 m cells; scaled by (0.3 / cell)^2 for coarser cells
    lidar_ref_cell: 0.3,
    reuse_share: 0.45,           // of that, what is left when the ground comes from the area (no reading: the mesh and the pictures remain); cliff box: 11 s against 27 s
    map_s_per_km2: 3,            // map terrain: the heights are already here
    ridge_s_per_km2: 95,         // V2 - Ridgewalking: most of it is reading the points again
    trees_s_per_km2: 75,         // Trees and brush
    triangles_per_km2: 40e6,     // what the ground would take before the Max triangles cap
    glb_bytes_per_triangle: 12,
    aerial_bytes_per_km2: 6e6, aerial_min_bytes: 2e6, aerial_bytes_per_pixel: 0.25,     // capped by the picture size
    hillshade_bytes_per_pixel: 0.47,   // one pixel per terrain cell
    brush_factor: 1.2,           // "hillshade + brush" against the hillshade
    slope_factor: 1.6,           // the slope map against the hillshade
    shapes_bytes_per_km2: 10e6,  // ridgewalking shapes
    trees_per_km2: 40000, tree_bytes: 24,
    page_s: 0.1,                 // a scan page: its smaller copy
    zip_factor: 1.8,             // the zip holds every part twice (the files, and the single-file viewer.html), a little compressed
  };
  function _exportAreaKm2() {
    if (_exportPoly && _exportPoly.length >= 3) return _polyAreaKm2(_exportPoly);
    if (!_bboxCorner1 || !_bboxCorner2) return 0;
    const w = Math.min(_bboxCorner1[0], _bboxCorner2[0]), e = Math.max(_bboxCorner1[0], _bboxCorner2[0]), s = Math.min(_bboxCorner1[1], _bboxCorner2[1]), n = Math.max(_bboxCorner1[1], _bboxCorner2[1]);
    return _polyAreaKm2([[w, s], [e, s], [e, n], [w, n]]);
  }
  /** → { km2, seconds, bytes } for the current ticks and area (km2 0: no area yet). `o` overrides what the dialog says (tests). */
  function _exportEstimateOf(o) {
    const C = EXPORT_COSTS, v = id => (document.getElementById(id) || {}).value, on = id => !!(document.getElementById(id) || {}).checked;
    const d = Object.assign({ km2: _exportAreaKm2(), map: v('export_terrain_source') === 'map', ridge: on('export_ridgewalk'), shapes: on('export_ridge_shapes'), trees: on('export_trees'),
      slope: on('export_slope_map'), hillshade: v('export_hillshade_mode') !== 'none', cell: parseFloat(v('export_resolution')) || 0.5, mapCell: parseFloat(v('export_map_cell')) || 5,
      maxTri: parseInt(v('export_max_tri')) || 2e6, tex: parseInt(v('export_tex_size')) || 16384, docs: _docsPhone }, o || {});
    const km2 = d.km2;
    if (!(km2 > 0)) return { km2: 0, seconds: 0, bytes: 0 };
    const ridge = d.ridge && !d.map, cell = d.map ? d.mapCell : ridge ? 0.3 : d.cell;
    // what the chosen area already has for this outline and point cloud is not made again (areas_api.js reuse)
    const ru = d.reuse !== undefined ? d.reuse : (window._process && window._process.reuse ? window._process.reuse() : null), reused = [];
    const ruRidge = !!(ridge && ru && ru.ridge && (ru.shapes || !d.shapes)), ruTrees = !!(d.trees && !d.map && ru && ru.trees), ruGround = !!(!ridge && !d.map && ru && ru.ground);
    let s = C.fixed_s + (d.map ? C.map_s_per_km2 * km2 : C.lidar_s_per_km2 * km2 * Math.pow(C.lidar_ref_cell / cell, 2) * (ruGround || ruRidge ? C.reuse_share : 1));
    if (ridge && !ruRidge) s += C.ridge_s_per_km2 * km2;
    if (d.trees && !d.map && !ruTrees) s += C.trees_s_per_km2 * km2;
    if (ruRidge) reused.push('ridgewalking'); if (ruGround) reused.push('ground'); if (ruTrees) reused.push('trees');
    const tris = Math.min(d.maxTri, C.triangles_per_km2 * km2 * Math.pow(C.lidar_ref_cell / cell, 2));
    const hsPx = km2 * 1e6 / (cell * cell), hs = d.hillshade ? Math.min(hsPx, 16384 * 16384) * C.hillshade_bytes_per_pixel : 0;
    let b = tris * C.glb_bytes_per_triangle + Math.min(Math.max(C.aerial_min_bytes, C.aerial_bytes_per_km2 * km2), d.tex * d.tex * C.aerial_bytes_per_pixel) + hs;
    if (ridge) b += hs * C.brush_factor + (d.shapes ? C.shapes_bytes_per_km2 * km2 : 0);
    if (d.slope && !d.map) b += (hs || hsPx * C.hillshade_bytes_per_pixel) * C.slope_factor;
    if (d.trees && !d.map) b += C.trees_per_km2 * km2 * C.tree_bytes;
    const docs = d.docs || { pages: 0, bytes: 0 };           // (scans are in the zip once)
    return { km2, seconds: Math.round(s + docs.pages * C.page_s), bytes: Math.round(b * C.zip_factor + docs.bytes), reused };
  }
  function _exportEstimate() {
    const el = document.getElementById('export_estimate'); if (!el) return;
    const e = _exportEstimateOf();
    if (!e.km2) { el.textContent = 'Draw the area for a rough estimate of the time and the file size.'; return; }
    const t = e.seconds < 90 ? 'about ' + Math.max(10, Math.round(e.seconds / 10) * 10) + ' s' : e.seconds < 5400 ? 'about ' + Math.round(e.seconds / 60) + ' min' : 'about ' + (e.seconds / 3600).toFixed(1) + ' h';
    const mb = e.bytes / 1048576, sz = mb < 950 ? 'about ' + (mb < 10 ? mb.toFixed(1) : Math.round(mb / 5) * 5) + ' MB' : 'about ' + (mb / 1024).toFixed(1) + ' GB';
    el.textContent = `Rough estimate, on a fast PC: ${t} and ${sz} for ${e.km2 < 0.1 ? e.km2.toFixed(3) : e.km2.toFixed(2)} km².` + (e.reused && e.reused.length ? ` Reusing the area's ${e.reused.join(' and ')}.` : '');
    el.title = 'From what was measured on one computer: your PC, the point cloud and the ground can make it several times more or less.';
  }
  window._exportEstimateOf = _exportEstimateOf;      // tests
  window._exportCosts = EXPORT_COSTS;

  // Heights of the map's 3D terrain on a regular lon/lat grid over the box
  // (plus a margin: the export's UTM rectangle reaches past a lat/lon box),
  // read in chunks with progress. Tiles are read at about the level the cell
  // needs, not the finest there is, so a big box stays quick; anything that
  // level lacks is retried at the most detailed. → { lon0, lat0, dlon, dlat,
  // nx, ny, cell, heights: Float32Array (row 0 = lat0, NaN = nothing) }.
  const MAP_DEM_AUTO_SAMPLES = 2.5e6, MAP_DEM_MAX_SAMPLES = 5e6;
  async function _sampleMapTerrain(w, s, e, n, cellPref, onProgress) {
    const tp = cesiumViewer.terrainProvider;
    if (!tp || tp instanceof Cesium.EllipsoidTerrainProvider)
      throw new Error('The map has no 3D terrain to take heights from.');
    const mLat = 111320, mLon = 111320 * Math.cos((s + n) / 2 * Math.PI / 180);
    const W = (e - w) * mLon, H = (n - s) * mLat;
    const span = Math.max(W, H);
    const layout = cell => {
      const pad = 0.06 * span + 3 * cell;
      return { cell, pad, nx: Math.ceil((W + 2 * pad) / cell) + 1, ny: Math.ceil((H + 2 * pad) / cell) + 1 };
    };
    let L = layout(cellPref === 'auto' ? Math.max(5, Math.sqrt(W * H / MAP_DEM_AUTO_SAMPLES)) : +cellPref);
    const cap = cellPref === 'auto' ? MAP_DEM_AUTO_SAMPLES * 1.4 : MAP_DEM_MAX_SAMPLES;
    while (L.nx * L.ny > cap) L = layout(L.cell * Math.sqrt(L.nx * L.ny / cap) * 1.01);
    const cell = Math.ceil(L.cell * 2) / 2;                       // to 0.5 m
    L = layout(cell);
    const { nx, ny, pad } = L;
    const lon0 = w - pad / mLon, lat0 = s - pad / mLat, dlon = cell / mLon, dlat = cell / mLat;
    // Geographic tiles of about 64 posts: the level whose posts are ~ one cell apart.
    const want = Math.max(8, Math.min(20, Math.ceil(Math.log2(20037508 / (64 * cell)))));
    const heights = new Float32Array(nx * ny).fill(NaN);
    const rowsPer = Math.max(1, Math.floor(150000 / nx));
    let missing = 0;
    for (let j0 = 0; j0 < ny; j0 += rowsPer) {
      const j1 = Math.min(ny, j0 + rowsPer), cartos = [];
      for (let j = j0; j < j1; j++) for (let i = 0; i < nx; i++)
        cartos.push(Cesium.Cartographic.fromDegrees(lon0 + i * dlon, lat0 + j * dlat));
      let level = want;
      if (tp.availability) {
        const mid = cartos[cartos.length >> 1];
        level = Math.min(want, tp.availability.computeMaximumLevelAtPosition(mid));
      }
      await Cesium.sampleTerrain(tp, level, cartos);
      const retry = cartos.filter(c => !Number.isFinite(c.height));
      if (retry.length && tp.availability) await Cesium.sampleTerrainMostDetailed(tp, retry);
      for (let k = 0; k < cartos.length; k++) {
        const h = cartos[k].height;
        if (Number.isFinite(h)) heights[j0 * nx + k] = h; else missing++;
      }
      onProgress && onProgress(j1 / ny, cell, nx * ny);
    }
    if (missing > 0.5 * nx * ny) throw new Error('The map terrain could not be read for most of the box.');
    return { lon0, lat0, dlon, dlat, nx, ny, cell, heights };
  }
  function _floatsToBase64(arr) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(',')[1] || '');
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(new Blob([arr.buffer]));
    });
  }

  // Export choices stick between sessions (not the hillshade tile URL).
  (function _rememberExportChoices() {
    const ids = ['export_terrain_source', 'export_map_cell', 'export_resolution', 'export_max_tri',
                 'export_tex_size', 'export_caves_mode', 'export_satellite_source', 'export_hillshade_mode'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      let v = null;
      try { v = localStorage.getItem('flex.export.' + id); } catch (_) {}
      if (v != null && [...el.options].some(o => o.value === v)) {
        el.value = v;
        if (el.onchange) el.onchange();      // the hillshade URL field follows its mode
      }
      el.addEventListener('change', () => { try { localStorage.setItem('flex.export.' + id, el.value); } catch (_) {} });
    }
    window._exportSyncTerrainSource();
    // Advanced: folded unless it was left open
    const advBody = document.getElementById('lp-export-settings-body'), advHead = advBody && advBody.previousElementSibling;
    if (advBody && advHead) {
      let was = null; try { was = localStorage.getItem('flex.export.advanced_open'); } catch (_) {}
      if (was === '1' && !advBody.classList.contains('open') && window._lpToggle) window._lpToggle(advHead);
      advHead.addEventListener('click', () => setTimeout(() => { try { localStorage.setItem('flex.export.advanced_open', advBody.classList.contains('open') ? '1' : '0'); } catch (_) {} }, 0));
    }
    // the estimate follows every choice
    ['export_ridgewalk', 'export_ridge_shapes', 'export_trees', 'export_slope_map', 'export_hillshade_mode', 'export_resolution', 'export_map_cell', 'export_max_tri', 'export_tex_size'].forEach(id => {
      const e = document.getElementById(id); if (e) e.addEventListener('change', () => _exportSyncModes()); });
    // the Jobs strip lies over the bottom of the panels: leave it room under the buttons
    const jp = document.getElementById('jobs-panel');
    if (jp) {
      const fit = () => { document.documentElement.style.setProperty('--flex-jobs-h', (jp.hidden ? 0 : Math.ceil(jp.getBoundingClientRect().height) + 8) + 'px'); };
      try { new ResizeObserver(fit).observe(jp); } catch (_) {}
      new MutationObserver(fit).observe(jp, { attributes: true, attributeFilter: ['hidden'] });
      fit();
    }
    // "Slope map": a tick, remembered (off unless it was switched on)
    const scb = document.getElementById('export_slope_map');
    if (scb) {
      let v = null;
      try { v = localStorage.getItem('flex.export.export_slope_map'); } catch (_) {}
      scb.checked = v === '1';
      scb.addEventListener('change', () => { try { localStorage.setItem('flex.export.export_slope_map', scb.checked ? '1' : '0'); } catch (_) {} });
    }
    // "Include documents": a tick, remembered the same way (on unless it was switched off)
    const dcb = document.getElementById('export_docs_on');
    if (dcb) {
      let v = null;
      try { v = localStorage.getItem('flex.export.export_docs_on'); } catch (_) {}
      if (v === '0') dcb.checked = false;
      dcb.addEventListener('change', () => { try { localStorage.setItem('flex.export.export_docs_on', dcb.checked ? '1' : '0'); } catch (_) {} });
    }
  })();

  // V2 - Ridgewalking's two options: shown while the box is ticked, remembered per computer
  // (the tick box itself is off at every start).
  function _ridgeOptions() {
    const sh = document.getElementById('export_ridge_shapes'), br = document.getElementById('export_brush_strength');
    const pct = br ? Math.max(0, Math.min(100, parseFloat(br.value))) : NaN;
    return { ridge_shapes: sh && !sh.checked ? 'none' : 'all', ...(Number.isFinite(pct) ? { brush_opacity: +(pct / 100).toFixed(2) } : {}) };
  }
  (function _ridgeOptionsUi() {
    const box = document.getElementById('export_ridgewalk'), wrap = document.getElementById('export_ridge_opts');
    const sh = document.getElementById('export_ridge_shapes'), br = document.getElementById('export_brush_strength');
    const val = document.getElementById('export_brush_strength_val');
    if (!box || !wrap || !sh || !br) return;
    const get = k => { try { return localStorage.getItem('flex.export.' + k); } catch (_) { return null; } };
    const set = (k, v) => { try { localStorage.setItem('flex.export.' + k, v); } catch (_) {} };
    if (get('export_ridge_shapes') === '0') sh.checked = false;
    const saved = parseFloat(get('export_brush_strength'));
    if (Number.isFinite(saved) && saved >= 0 && saved <= 100) br.value = String(saved);
    const show = () => { wrap.style.display = box.checked && !box.disabled ? 'block' : 'none'; _exportSyncModes(); };
    const label = () => { if (val) val.textContent = Math.round(parseFloat(br.value)) + ' %'; };
    box.addEventListener('change', show);
    sh.addEventListener('change', () => set('export_ridge_shapes', sh.checked ? '1' : '0'));
    br.addEventListener('input', label);
    br.addEventListener('change', () => { label(); set('export_brush_strength', br.value); });
    show(); label();
  })();

  window._exportRun = function() {
    const nameEl  = document.getElementById('export_map_name');
    const mapName = nameEl.value.trim();
    if (!mapName) {
      nameEl.style.borderColor = '#ff5a5a';
      document.getElementById('export_map_name_hint').style.display = 'block';
      const body = document.getElementById('lp-export-name-body');
      if (body && !body.classList.contains('open') && window._lpToggle)
        window._lpToggle(body.previousElementSibling);
      nameEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      nameEl.focus();
      return;
    }
    if (!_bboxCorner1 || !_bboxCorner2) { alert('Draw a bbox first.'); return; }
    if (_exportPoly && _polySelfCrossing(_exportPoly)) { _polyNote('The polygon\'s edges cross: drag its points so they don\'t, then export.', true); return; }
    const poly = _exportPoly ? _exportPoly.map(p => [+p[0].toFixed(8), +p[1].toFixed(8)]) : null;

    const [w, s] = [Math.min(_bboxCorner1[0], _bboxCorner2[0]), Math.min(_bboxCorner1[1], _bboxCorner2[1])];
    const [e, n] = [Math.max(_bboxCorner1[0], _bboxCorner2[0]), Math.max(_bboxCorner1[1], _bboxCorner2[1])];

    const mapTerrain       = document.getElementById('export_terrain_source').value === 'map';
    const mapCell          = document.getElementById('export_map_cell').value;
    // Process: the area and the point cloud chosen in 1 and 2 (process-panel.js); the Dataset list is the fallback
    const proc             = window._process && window._process.pick ? window._process.pick() : {};
    const eptPath          = mapTerrain ? '' : (proc.lidar || document.getElementById('export_ept_select').value);
    const resolution       = parseFloat(document.getElementById('export_resolution').value);
    const maxTri           = parseInt(document.getElementById('export_max_tri').value);
    const texSize          = parseInt(document.getElementById('export_tex_size').value);
    const cavesMode        = document.getElementById('export_caves_mode').value;   // walls | lines | none
    const satelliteSource  = document.getElementById('export_satellite_source').value;
    let   hillshadeMode    = document.getElementById('export_hillshade_mode').value;
    if (mapTerrain && hillshadeMode === 'lidar') hillshadeMode = 'dem';
    const hillshadeUrl     = document.getElementById('export_hillshade_url').value.trim();
    if (hillshadeMode === 'url' && !hillshadeUrl) {
      document.getElementById('export_hillshade_url').style.borderColor = '#ff5a5a';
      document.getElementById('export_hillshade_url').focus();
      return;
    }
    if (!mapTerrain && !eptPath) { alert('No point cloud selected: load one in the LiDAR panel, or set Terrain to "Map terrain".'); document.getElementById('export_run_btn').disabled = false; return; }

    const caves = cavesMode === 'none' ? { surveys: [] }
                : _collectCavesInBbox(w, s, e, n, { walls: cavesMode === 'walls', poly });

    // The open project's documents for these caves (export_docs.js on the server)
    const docsOn = document.getElementById('export_docs_on');
    const docsBody = {};
    if (caves.project && caves.project.id && (!docsOn || docsOn.checked) && cavesMode !== 'none') {
      docsBody.docs_project = caves.project.id;
      docsBody.docs_caves = (caves.cave_ids || []).map(c => c.id);
    }

    // V2 - Ridgewalking: only with the LiDAR as the terrain (the tick box sits in its rows)
    const ridgeBox = document.getElementById('export_ridgewalk');
    const ridgewalk = !mapTerrain && !!(ridgeBox && ridgeBox.checked);

    // The open project's surface items inside the area ("Include surface features")
    const featOn = document.getElementById('export_features_on');
    const feats = featOn && featOn.checked ? _collectFeatures(w, s, e, n, poly) : null;

    // Trees and brush: needs the LiDAR too (its tick box sits in the same rows)
    const treesBox = document.getElementById('export_trees');
    const trees = !mapTerrain && !!(treesBox && treesBox.checked);

    // The open project's marks on ridgewalking features inside the area travel with a ridgewalking export (ridge-marks.js)
    const rmarks = ridgewalk && window._ridgeMarks ? window._ridgeMarks.exportIn([w, s, e, n], poly) : [];

    // The slope map: from the LiDAR ground only (the tick box sits in the LiDAR rows; remembered below)
    const slopeBox = document.getElementById('export_slope_map');
    const slopeMap = !mapTerrain && !!(slopeBox && slopeBox.checked);

    const body = {
      ...docsBody,
      ...(proc.area && !mapTerrain ? { area: proc.area } : {}),     // the server reuses what was made for this very outline and point cloud
      ...(slopeMap ? { slope_map: true } : {}),
      ...(trees ? { trees: true } : {}),
      ...(feats && feats.items.length ? { features: { version: 1, folders: feats.folders, items: feats.items } } : {}),
      ...(ridgewalk ? { ridgewalk: true, ..._ridgeOptions() } : {}),
      ...(ridgewalk && rmarks.length ? { ridge_marks: rmarks } : {}),
      bbox: [w, s, e, n],
      polygon: poly,                 // null: the whole box
      eptPath,
      resolution,
      max_triangles: maxTri,
      tex_size: texSize,
      satellite_source: satelliteSource,
      hillshade_mode: hillshadeMode,
      hillshade_url: hillshadeMode === 'url' ? hillshadeUrl : '',
      name: mapName,
      caves,
      // The terrain takes the point clouds' vertical shift, as the caves do.
      z_offset: window._pcDatumDz ? window._pcDatumDz((s + n) / 2, (w + e) / 2) : null,
    };

    document.getElementById('export_run_btn').disabled = true;
    document.getElementById('export_progress_wrap').style.display = 'block';
    document.getElementById('export_download_wrap').style.display = 'none';
    _setProgress(0, mapTerrain ? 'Reading the map terrain…' : 'Submitting…');

    // Reference map layers (ref-layers.js): fetched here for the area, added to the surface features under "Map layers"
    const refKeys = _refChosen();
    const withRef = b => {
      if (!refKeys.length || !window._refLayers) return b;
      _setProgress(1, 'Map layers: asking their providers…');
      const room = 20000 - ((b.features && b.features.items.length) || 0);
      return window._refLayers.collect(refKeys, [w, s, e, n], _areaTest(w, s, e, n, poly), m => _setProgress(1, m),
                                       { maxItems: Math.max(0, room), maxPositions: 300000 })
        .then(r => {
          if (r.items.length) {
            const f = b.features || { version: 1, folders: [], items: [] };
            b.features = { version: 1, folders: f.folders.concat(r.folders), items: f.items.concat(r.items) };
          }
          if (r.notes.length) b.map_layer_notes = r.notes;
          return b;
        });
    };

    // Scan pages a map has no room for: say so before anything is made
    const docsFit = !docsBody.docs_project ? Promise.resolve()
      : _docsAsk(docsBody.docs_project, docsBody.docs_caves).catch(() => null).then(r => {
          if (r && r.ok && r.phone.left && !window.confirm(_docsLeft(r).replace(/^a/, 'A') + '.\n\nOK makes the map without the ones added last. Cancel lets you draw a smaller area.')) throw new Error('Not made: draw a smaller area, or untick Include documents.');
        });

    // Map terrain: read the heights here first, then send them with the job.
    const ready0 = docsFit.then(() => !mapTerrain ? withRef(body)
      : _sampleMapTerrain(w, s, e, n, mapCell, (f, cell, count) =>
          _setProgress(Math.round(f * 10), `Reading the map terrain: ${Math.round(f * 100)}% of ${count.toLocaleString()} heights (${cell} m)…`))
        .then(async g => {
          body.dem_grid = { lon0: g.lon0, lat0: g.lat0, dlon: g.dlon, dlat: g.dlat, nx: g.nx, ny: g.ny, cell: g.cell,
                            heights: await _floatsToBase64(g.heights) };
          body.resolution = g.cell;
          _setProgress(10, 'Submitting…');
          return body;
        }).then(withRef));

    // The project's terrain patches over the box, and a map layer chosen as satellite / hillshade (custom-layers.js)
    const ready = ready0.then(b => window._customLayers && window._customLayers.exportExtras
      ? window._customLayers.exportExtras(b, { w, s, e, n, mapTerrain, satelliteSource, hillshadeMode: document.getElementById('export_hillshade_mode').value }) : b);

    const submit = b => fetch('/api/export/terrain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(window._mapUpdate ? window._mapUpdate.stamp(b) : b)       // "Make an update" adds the earlier map to update from (map-update.js)
    })
    .then(r => r.json())
    .then(data => {
      if (data.error) throw new Error(data.error);
      _exportJobId = data.jobId;
      _pollProgress();
      // The Jobs panel (jobs-panel.js): Cancel and Log go to the server; Retry sends the same request again
      if (window._jobs) window._jobs.add({ id: 'export.' + data.jobId, kind: 'export', name: 'Offline map: ' + mapName, server: true,
        retry: () => { document.getElementById('export_run_btn').disabled = true; document.getElementById('export_progress_wrap').style.display = 'block';
                       document.getElementById('export_download_wrap').style.display = 'none'; _setProgress(0, 'Submitting…'); submit(b).catch(failed); } });
    });
    const failed = err => {
      _setProgress(0, '✗ ' + err.message);
      document.getElementById('export_run_btn').disabled = false;
    };
    ready.then(submit).catch(failed);
  };

  function _setProgress(pct, msg) {
    document.getElementById('export_progress_bar').style.width = pct + '%';
    document.getElementById('export_status_text').textContent = msg;
  }

  function _pollProgress() {
    if (!_exportJobId) return;
    clearTimeout(_pollTimer);
    fetch('/api/export/status/' + _exportJobId)
    .then(r => r.json())
    .then(data => {
      _setProgress(data.progress || 0, data.message || data.status || '…');
      if (data.status === 'done') {
        _setProgress(100, '✓ Done!');
        const dl = document.getElementById('export_download_link');
        dl.href = '/api/export/download/' + _exportJobId;
        dl.download = data.filename || 'flex_export.zip';
        document.getElementById('export_download_wrap').style.display = 'block';
        const first = window._mapUpdate ? window._mapUpdate.done(_exportJobId, data) : _exportJobId;      // an update package, when one was made (map-update.js)
        if (window._phone) window._phone.refresh(first);          // Send to phone: this export (or its update) first in its list
        document.getElementById('export_run_btn').disabled = false;
      } else if (data.status === 'error') {
        _setProgress(0, '✗ ' + (data.error || 'Export failed'));
        document.getElementById('export_run_btn').disabled = false;
      } else {
        _pollTimer = setTimeout(_pollProgress, 1500);
      }
    })
    .catch(() => {
      _pollTimer = setTimeout(_pollProgress, 2000);
    });
  }

})(); // end export UI
