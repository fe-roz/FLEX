/* rig-ropes.js -- the rigging notes on the map of the portable viewer / FLEX Field: a carabiner at the station a drop
 * starts from and a rope along the survey to the station it ends at. Exposes window.RigRopes. three.js r128.
 *
 * Green and unbroken: rigged. Red and dashed, the gate of the carabiner open: not rigged. Orange with short gaps: partly.
 * The colour of a plain rope, with a "?": nobody said. (flexlib RIG_LOOK, drawRigIcon, ropeCurve, ROPE_GLSL: the same on
 * the computer, client/src/modules/project-rigging.js.)
 *
 * Battery: every rope of the map is in one mesh, one draw call. It is built when a note changes, never per frame; the
 * shader turns the flat band toward the camera and keeps it wide enough to see, so nothing is worked out while the view
 * moves. The marks are sized on drawn frames only, like the leads. A still map draws nothing.
 *
 * Hooks in viewer.html: refresh (ffDecorateLeads and after a rigging change), size (each drawn frame), pick / open (a tap),
 * refreshCard, setVisible / visible (🎨 Display), preview (while an end station is picked on the map).
 */
(function (root) {
  'use strict';
  const ROPE_M = 0.16, MIN_PX = 5, MAX_PX = 12;      // the rope's width: metres, held between these on the screen (CSS pixels)
  const TAP_PX = 15, STATION_PX = 14;                // a tap this near a rope is the rope's, unless it is this near a station
  const group = new THREE.Group(); group.name = 'rigging';
  const U = { uRopeView: { value: new THREE.Vector4(1, 1, 1, 0) } };        // the view in CSS pixels, pixels per metre at distance 1
  let mesh = null, ropes = [], on = true, sig = '', wanted = null;          // wanted: the rope a note would have (preview)

  // ── Where a rope runs ──────────────────────────────────────────────────────
  const inCave = new Map(); let forMap = null;
  /** The station of that name in the cave (capitals don't matter), or null. */
  function station(cave, name) {
    if (forMap !== stationMap) { inCave.clear(); forMap = stationMap; }
    const said = String(name || '').trim(), hit = stationMap.get((cave ? cave + '|' : '') + said);
    if (hit || !said) return hit || null;
    let m = inCave.get(cave || '');
    if (!m) { inCave.set(cave || '', m = new Map()); stationMap.forEach(s => { if (s.name && (s.cave || '') === (cave || '') && !m.has(s.name.toLowerCase())) m.set(s.name.toLowerCase(), s); }); }
    return m.get(said.toLowerCase()) || null;
  }
  /** { way: the stations from start to end, straight: the survey doesn't join them }, or null. */
  function wayOf(st, x) {
    const end = x.fields.end && station(st.cave, x.fields.end);
    if (!end || end === st) return null;
    const keys = FL.surveyPath(reachAdjacency(), st._key, end._key);
    return { way: keys ? keys.map(k => stationMap.get(k)).filter(Boolean) : [st, end], straight: !keys };
  }

  // ── Drawing ────────────────────────────────────────────────────────────────
  function material() {
    const m = FlexFx.patch(new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide }));
    const base = m.onBeforeCompile;                  // focus mode, and the inside of the ground (wall-fx.js)
    m.onBeforeCompile = function ropeCompile(sh) {
      base.call(this, sh);
      sh.uniforms.uRopeView = U.uRopeView;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uRopeView;\nattribute vec3 aDir;\nattribute vec4 aRope;\nattribute vec3 aCol;\nvarying vec3 vRope;\nvarying vec3 vRopeCol;')
        .replace('#include <project_vertex>', `#include <project_vertex>
{ // aRope: which side, metres along, gap of a dash, how much wider (the knot at the end)
  vec4 q = projectionMatrix * modelViewMatrix * vec4(transformed + aDir * 0.02, 1.0);
  vec2 d = (q.xy / q.w - gl_Position.xy / gl_Position.w) * uRopeView.xy;
  float l = length(d); d = l > 1e-7 ? d / l : vec2(1.0, 0.0);
  float w = clamp(${ROPE_M.toFixed(3)} * uRopeView.z / max(gl_Position.w, 0.01), ${MIN_PX.toFixed(1)}, ${MAX_PX.toFixed(1)}) * aRope.w;
  gl_Position.xy += vec2(-d.y, d.x) * aRope.x * w / uRopeView.xy * gl_Position.w;
  vRope = aRope.xyz; vRopeCol = aCol; }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRope;\nvarying vec3 vRopeCol;\n' + FL.ROPE_GLSL)
        .replace('#include <color_fragment>', '#include <color_fragment>\n{ vec4 rc = flexRope(vRope.y, vRope.x, vRopeCol, vRope.z); diffuseColor = vec4(rc.rgb, rc.a * opacity); }');
    };
    m.extensions = { derivatives: true };
    return m;
  }
  function build() {
    if (mesh) { group.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; }
    const pos = [], dir = [], rope = [], col = [], idx = [], c = new THREE.Color();
    ropes.concat(wanted || []).forEach(r => {
      const R = FL.ropeCurve(r.way.map(s => [s.pos.x, s.pos.y, s.pos.z])), look = FL.rigLook(r.x.fields);
      if (!R) return;
      r.pts = R.pts; c.set(look.color);
      const n = R.pts.length, b = pos.length / 3;
      R.pts.forEach((p, i) => {
        const u = R.pts[Math.max(0, i - 1)], v = R.pts[Math.min(n - 1, i + 1)], l = Math.hypot(v[0] - u[0], v[1] - u[1], v[2] - u[2]) || 1, wide = i >= n - 2 ? 1.7 : 1;
        for (const s of [-1, 1]) { pos.push(p[0], p[1], p[2]); dir.push((v[0] - u[0]) / l, (v[1] - u[1]) / l, (v[2] - u[2]) / l); rope.push(s, R.len * i / (n - 1), look.gap, wide); col.push(c.r, c.g, c.b); }
        if (i) { const k = b + 2 * i; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
      });
    });
    if (!idx.length) return;
    const g = new THREE.BufferGeometry(), put = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
    put('position', pos, 3); put('aDir', dir, 3); put('aRope', rope, 4); put('aCol', col, 3); g.setIndex(idx);
    mesh = new THREE.Mesh(g, material());
    mesh.renderOrder = -0.5;                         // over the survey lines, under the walls, as they are
    mesh.raycast = function () {};
    mesh.onBeforeRender = () => { const e = renderer.domElement, w = e.clientWidth || 1, h = e.clientHeight || 1; U.uRopeView.value.set(w, h, h / (2 * Math.tan(camera.fov * Math.PI / 360)), 0); };
    group.add(mesh);
  }

  const tex = new Map();
  /** The carabiner, with the number of notes when there are several. */
  function markTexture(state, n) {
    const k = state + '|' + n; if (tex.has(k)) return tex.get(k);
    const c = FL.drawRigIcon(LEAD_PX, state);
    if (n > 1) {
      const g = c.getContext('2d'), W = c.width, r = W * 0.2; g.setTransform(1, 0, 0, 1, 0, 0);
      g.beginPath(); g.arc(W - r - 2, r + 2, r, 0, 2 * Math.PI); g.fillStyle = '#fff'; g.fill(); g.lineWidth = W * 0.03; g.strokeStyle = 'rgba(0,0,0,.85)'; g.stroke();
      g.fillStyle = '#12161a'; g.font = `700 ${Math.round(W * (n > 9 ? 0.24 : 0.3))}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n > 99 ? '99+' : String(n), W - r - 2, r + 3);
    }
    const t = new THREE.CanvasTexture(c); tex.set(k, t);
    return t;
  }
  /** Of several notes at a station: one that isn't rigged first, then partly, then not known, then rigged. */
  const worst = xs => { const s = xs.map(x => FL.rigState(x.fields)); return ['no', 'part', '', 'yes'].find(k => s.includes(k)); };
  let marked = [];
  /** After the notes, or the cave, changed. */
  function refresh() {
    if (typeof ffP === 'undefined' || !ffP || !stationMap) return;
    if (!group.parent) scene.add(group);
    const notes = [];
    if (ffRigIndex().size) stationMap.forEach(st => { const xs = ffRigsAt(st); if (xs.length) notes.push([st, xs]); });
    const now = [stationMap.size, caveEdges.length].concat(notes.map(([st, xs]) => [st._key, st.pos.x, st.pos.y, st.pos.z].concat(xs.map(x => [x.id, FL.rigState(x.fields), x.fields.end || '', x.fields.where || ''].join('~'))).join('|'))).join('\n');
    ropes.forEach(r => { r.x = ((notes.find(q => q[0] === r.st) || [0, []])[1].find(x => x.id === r.x.id)) || r.x; });
    if (now === sig && forMap === stationMap) return;
    sig = now; inCave.clear(); forMap = stationMap;
    marked.forEach(st => { group.remove(st._rigSprite); st._rigSprite.material.dispose(); st._rigSprite = null; }); marked = []; ropes = [];
    notes.forEach(([st, xs]) => {
      const sp = new THREE.Sprite(FlexFx.patch(new THREE.SpriteMaterial({ map: markTexture(worst(xs), xs.length), depthTest: false, transparent: true, sizeAttenuation: false })));
      sp.center.set(1.12, 0.5); sp.renderOrder = 3; sp.position.copy(st.pos); sp.raycast = function () {};      // left of the station: leads stand above it, chests to its right
      group.add(sp); st._rigSprite = sp; marked.push(st);
      xs.forEach(x => { const w = wayOf(st, x); if (w) ropes.push({ st, x, way: w.way, straight: w.straight, pts: null }); });
    });
    build(); size();
    group.visible = on;
    requestRender(); wakeRender();
  }
  /** The marks, as big as a lead's. */
  function size() {
    if (!marked.length || !on) return;
    const h = renderer.domElement.clientHeight || window.innerHeight || 1, tanH = 2 * Math.tan(camera.fov * Math.PI / 360);
    marked.forEach(st => { const d = Math.max(0.01, camera.position.distanceTo(st.pos)), px = Math.min(LEAD_MAX_PX, Math.max(LEAD_MIN_PX, LEAD_WORLD_M * h / (tanH * d))), u = tanH * px / h; st._rigSprite.scale.set(u, u, 1); });
  }

  // ── A tap ──────────────────────────────────────────────────────────────────
  /** The rope under a tap (px, py on the map), or null: none, or a station it passes is right there. */
  function pick(px, py, rect) {
    if (!on || !ropes.length) return null;
    const v = new THREE.Vector3(), scr = (x, y, z) => { v.set(x, y, z).project(camera); return v.z > 1 || v.z < -1 ? null : [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height]; };
    let best = null, bd = TAP_PX;
    ropes.forEach(r => {
      let a = null;
      (r.pts || []).forEach(p => {
        const b = scr(p[0], p[1], p[2]);
        if (a && b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L)) : 0, d = Math.hypot(a[0] + dx * t - px, a[1] + dy * t - py); if (d < bd && FlexFx.tapFactor(v.set(p[0], p[1], p[2])) >= 0.2) { bd = d; best = r; } }
        a = b;
      });
    });
    if (best && best.way.some(s => { const q = scr(s.pos.x, s.pos.y, s.pos.z); return q && Math.hypot(q[0] - px, q[1] - py) <= STATION_PX; })) return null;
    return best;
  }
  /** The note of a rope, on the card. Its window (start and end too) is behind Edit, as everywhere. */
  function open(r) {
    clearStationHighlight();
    const x = r.x, st = r.st, a = r.way[0], b = r.way[r.way.length - 1];
    showInfo(ffRigTitle(x.fields), '', []);
    document.getElementById('info-title').style.color = FL.rigLook(x.fields).color;
    const box = el('div', 'ff-card'), row = el('div', 'fp-row'); box.id = 'rig-card'; box.dataset.rig = x.id;
    box.appendChild(ffRigEl(st, x, false));
    if (r.straight) box.appendChild(el('div', 'fp-note', 'Drawn straight: the survey on this map does not join the two stations.'));
    [[a, 'Start: '], [b, 'End: ']].forEach(([s, w]) => { const k = el('button', 'fp-btn', w + s.name); k.addEventListener('click', () => selectStation(s)); row.appendChild(k); });
    const e = el('button', 'fp-btn', '✎ Edit'); e.id = 'rig-edit'; e.addEventListener('click', () => ffEditRig(st, r.x)); row.appendChild(e);
    box.appendChild(row);
    document.getElementById('info-rows').appendChild(box);
    infoPanel.scrollTop = 0;
  }
  /** After a change, with a rope's card open: the card again, or its station's when it has no rope any more. True: it was open. */
  function refreshCard() {
    const c = document.getElementById('rig-card');
    if (!c || !infoPanel.classList.contains('open')) return false;
    refresh();
    const r = ropes.find(q => q.x.id === c.dataset.rig);
    if (r) open(r); else { const m = marked.find(st => ffRigsAt(st).some(x => x.id === c.dataset.rig)); if (m) selectStation(m); else infoPanel.classList.remove('open'); }
    return true;
  }
  /** The rope a note would have, while its end is picked on the map (station-pick.js); without a start or an end: none. */
  function preview(st, x) {
    const w = st && x ? wayOf(st, x) : null;
    if (!w && !wanted) return;
    wanted = w && { st, x, way: w.way, pts: null };
    if (!group.parent) scene.add(group);
    build(); group.visible = on || !!wanted;
    requestRender(); wakeRender();
  }
  function setVisible(v) { on = !!v; group.visible = on; if (on) size(); requestRender(); wakeRender(); }

  root.RigRopes = { refresh, preview, wanted: () => wanted, size, pick, open, refreshCard, setVisible, visible: () => on, any: () => marked.length > 0, ropes: () => ropes, group, station };
})(window);
