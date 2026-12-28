// FLEX project (rigging notes: one a drop, from the station it starts at to the one it ends at, or for the cave as a whole until it gets one).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// A project with a Rigging spreadsheet keeps them there (project-sheet.js, X.sheets.rigging); one without keeps them in its
// log (rig.set, flexlib RIG_FIELDS), and then FLEX is the main copy. Shown on station and cave cards, in ❓ Leads, and on the
// map as a rope from station to station. Maps made for phones and sync files take them along.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, when, stationPos, flyTo, caveName, editRecord } = X, SH = X.sheets.rigging;
  const lsGet = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  let onMap = lsGet('flex.rigging') !== '0', src = null;

  /** All of them, in order from the entrance: { id, rec, fields, target } or a line of the spreadsheet. */
  const all = () => (pj.pid ? FL.liveRigs(pj.P).map(R => ({ id: R.id, rec: R, fields: R.fields, target: R.target })).concat(SH.sheetLeads()).sort(FL.byDrop) : []);
  const at = target => all().filter(x => x.target === target);
  const ofCave = cid => all().filter(x => FL.parseTarget(x.target).cave === cid);
  /** The window of one; without a name (or x): a new one for the cave itself. */
  const edit = (cid, name, x) => editRecord('rigging', cid, name, x || null);
  const placeOf = x => { const t = FL.parseTarget(x.target); return x.sheet ? x.where : t.kind === 'station' ? `${t.name} · ${caveName(t.cave)}` : X.targetLabel(x.target); };
  const canAdd = () => !!pj.pid && !pj.at && !pj.readonly;

  /** One in a list. place: say where it is too (a click then flies there). */
  function rowEl(x, place) {
    const f = x.fields, t = FL.parseTarget(x.target), d = el('div', 'pj-item' + (x.rec && x.rec.conflicts ? ' conflict' : ''));
    d.dataset.rig = x.id;
    d.appendChild(el('div', 'pj-item-t', (f.no != null ? f.no + '. ' : '') + [f.where || (place ? '' : 'Drop'), place ? placeOf(x) + (f.end ? ' to ' + (endOf(x) || f.end) : '') : ''].filter(Boolean).join(' · ')));
    const line = FL.ropeLine(f); if (line) d.appendChild(el('div', 'pj-sub', line));
    if (!place && f.end) d.appendChild(el('div', 'pj-sub', `From ${t.name || '?'} to ${endOf(x) || f.end}`));
    if (!place) [['Anchors', f.anchors], ['Rebelays', f.rebelays], ['Last rigged', [f.rigged, f.by].filter(Boolean).join(', ')], ['Notes', f.notes]].forEach(([k, v]) => { if (v) d.appendChild(el('div', 'pj-sub', `${k}: ${v}`)); });
    if (x.sheet && x.why) d.appendChild(el('div', 'pj-sub', 'Not on the map: ' + x.why));
    d.appendChild(el('div', 'pj-sub', x.sheet ? SH.sheetSays(x) : `${x.rec.updated.who} · ${when(x.rec.updated.t)}`));
    d.addEventListener('click', () => { if (place && !x.why && t.kind === 'station' && stationPos(t.cave, t.name)) flyTo(t.cave, t.name); edit(t.cave, t.name || x.where, x); });
    return d;
  }
  /** A station's or a cave's card (project-card.js). */
  function cardSection(box, c) {
    const cave = c.level === 'cave', list = cave ? ofCave(c.cid) : at(FL.T.station(c.cid, c.name));
    if (!list.length) return;
    box.appendChild(el('div', 'pj-h', cave ? `Rigging (${list.length})` : 'Rigging'));
    list.slice(0, 60).forEach(x => box.appendChild(rowEl(x, cave)));
  }
  const cardButton = c => { const cave = c.level === 'cave', b = btn('Rigging', () => edit(c.cid, cave ? null : c.name)); b.dataset.act = 'rig'; b.title = cave ? 'Add a rigging note for the cave. It can get its station later' : 'Add a rigging note: the drop, rope and anchors here'; return b; };

  // ── In ❓ Leads ─────────────────────────────────────────────────────────────
  function csv() {
    const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = all().map(x => { const t = FL.parseTarget(x.target); return (x.sheet ? [x.sheet.cave, x.sheet.station] : [caveName(t.cave), t.name]).concat(FL.RIG_FIELDS.map(f => x.fields[f.k])).map(q).join(','); });
    const a = el('a'); a.href = URL.createObjectURL(new Blob([['Cave', 'Station'].concat(FL.RIG_FIELDS.map(f => f.label)).map(q).join(',') + '\n' + rows.join('\n') + '\n'], { type: 'text/csv' }));
    a.download = `rigging-${(pj.P.name || 'project').replace(/[^A-Za-z0-9]+/g, '-')}.csv`; document.body.appendChild(a); a.click(); a.remove();
  }
  function paneSection(root, section) {
    if (!pj.pid) return;
    section(root, 'Rigging', false, b => {
      SH.sheetRow(b);
      const list = all();
      if (!list.length) b.appendChild(el('div', 'pj-note', 'None yet. Select the station at the top of a drop, or the whole cave, and choose Rigging.'));
      const by = new Map(); list.forEach(x => { const c = x.sheet ? x.sheet.cave || '?' : caveName(FL.parseTarget(x.target).cave); (by.get(c) || by.set(c, []).get(c)).push(x); });
      [...by].sort((p, q) => p[0].localeCompare(q[0])).forEach(([, xs]) => xs.slice(0, 100).forEach(x => b.appendChild(rowEl(x, true))));
      const r = el('div', 'pj-row');
      if (window.uiSwitch) r.appendChild(window.uiSwitch(onMap, on => { onMap = on; try { localStorage.setItem('flex.rigging', on ? '1' : '0'); } catch (_) {} draw(); }, 'On the map', { small: true, title: 'The rope of each drop, from its start to its end station: green when it is rigged, red and dashed when it is not' }));
      if (list.length) r.appendChild(btn(['download', 'CSV'], csv, 'small'));
      b.appendChild(r);
    });
  }

  // ── On the map ─────────────────────────────────────────────────────────────
  // At the start station the note's own mark, a carabiner (flexlib drawRigIcon), with its name and rope when near; from there
  // to the end station a rope along the survey, not straight through the rock. Green and unbroken when it is rigged, red
  // and dashed when it isn't, orange with short gaps for partly, the colour of a plain rope when nobody said.
  // station-marks.js puts the mark beside the leads and inventories of its station. Drawn after a change, never per frame.
  const ROPE_PX = 9, ROPE_FAR_M = 3000, STATION_CLICK_PX = 10;
  const graphs = new Map();                // cave → { from: what it was made from, adj, at: station → { imp, p, survey } }
  /** The shots of a cave as loaded, and of its surveys from phones, for the way along them. */
  function graph(cid) {
    const parts = X.partsOf(cid), legs = (pj.fieldLegs && pj.fieldLegs[cid]) || null, from = parts.map(p => p.imp.parsed).concat(parts.map(p => [...p.codes].join('|')), legs), had = graphs.get(cid);
    if (had && had.from.length === from.length && had.from.every((x, i) => x === from[i])) return had;
    const adj = new Map(), at = new Map(), add = (a, b, d) => { (adj.get(a) || adj.set(a, []).get(a)).push(b, d); };
    parts.forEach(({ imp, codes }, i) => (imp.parsed.segments || []).forEach((g, j) => {
      if (!codes.has(g.survey || '')) return;
      let last = null;
      g.points.forEach((p, n) => {
        const k = p.name || `|${i}.${j}.${n}`;
        if (!at.has(k)) at.set(k, { imp, p, survey: g.survey || '' });
        if (last && last.k !== k) { const d = Math.hypot(p.n - last.p.n, p.e - last.p.e, p.v - last.p.v); add(last.k, k, d); add(k, last.k, d); }
        last = { k, p };
      });
    }));
    (legs || []).forEach(([a, b, d]) => { add(a, b, d); add(b, a, d); });
    const G = { from, adj, at };
    graphs.set(cid, G);
    return G;
  }
  const placeAt = (G, cid, name) => { const o = G.at.get(name); return (o && typeof o.imp._convertFn === 'function' && o.imp._convertFn(o.p.n, o.p.e, o.p.v)) || stationPos(cid, name); };
  /** The end station of a note as the cave spells it ('' when it has none, or it is the start). */
  function endOf(x) {
    const t = FL.parseTarget(x.target), said = String(x.fields.end || '').trim();
    if (!said || t.kind !== 'station') return '';
    const name = X.gs.stationIn(X.partsOf(t.cave), said) || said;
    return name === t.name ? '' : name;
  }
  /** Where the rope of a note runs: { names: the stations it passes, pos: their places, straight: the survey doesn't join them } or null. */
  function wayOf(x) {
    const t = FL.parseTarget(x.target), end = endOf(x);
    if (!end) return null;
    const G = graph(t.cave), way = FL.surveyPath(G.adj, t.name, end), names = way || [t.name, end], pos = names.map(n => placeAt(G, t.cave, n));
    return pos.every(Boolean) ? { names, pos, straight: !way, G } : null;
  }
  /** As Cesium wants it: an evenly spaced line of positions, and its length. */
  function ropeLineOf(way) {
    const C = Cesium, F = C.Transforms.eastNorthUpToFixedFrame(way.pos[0]), I = C.Matrix4.inverseTransformation(F, new C.Matrix4());
    const R = FL.ropeCurve(way.pos.map(p => { const q = C.Matrix4.multiplyByPoint(I, p, new C.Cartesian3()); return [q.x, q.y, q.z]; }));
    return R && { len: R.len, positions: R.pts.map(q => C.Matrix4.multiplyByPoint(F, new C.Cartesian3(q[0], q[1], q[2]), new C.Cartesian3())) };
  }
  let Rope = null;
  /** The rope's own material (its shader: flexlib ROPE_GLSL, the phone's too). */
  function ropeMaterial(o) {
    const C = Cesium;
    if (!Rope) {
      C.Material._materialCache.addMaterial('FlexRope', { fabric: { type: 'FlexRope', uniforms: { color: new C.Color(1, 1, 1, 1), len: 1, gap: 0, alpha: 1 },      // (as Cesium adds its own: Material.fromType knows it from then on)
        source: FL.ROPE_GLSL + `
czm_material czm_getMaterial(czm_materialInput i) {
  czm_material o = czm_getDefaultMaterial(i);
  vec4 c = flexRope(i.st.s * len, i.st.t * 2.0 - 1.0, color.rgb, gap);
  o.diffuse = vec3(0.0); o.emission = czm_gammaCorrect(c.rgb); o.alpha = c.a * alpha;
  return o;
}` }, translucent: true });
      Rope = function (v) { this.v = v; this.definitionChanged = new C.Event(); this.isConstant = true; };
      Rope.prototype.getType = () => 'FlexRope';
      Rope.prototype.getValue = function (t, r) { return Object.assign(r || {}, this.v); };
      Rope.prototype.equals = function (b) { return this === b || (b instanceof Rope && ['len', 'gap', 'alpha'].every(k => b.v[k] === this.v[k]) && C.Color.equals(b.v.color, this.v.color)); };
    }
    return new Rope(o);
  }
  const icons = {};
  const ICON_PX = 24, iconOf = s => icons[s] || (icons[s] = FL.drawRigIcon(ICON_PX, s));
  const nameOf = x => (x.fields.no != null ? x.fields.no + '. ' : '') + (x.fields.where || 'Rigging');
  /** What a mark says when near: the drop, its rope, and whether it is rigged. */
  const labelOf = x => { const f = x.fields, r = f.rope; return [f.where || 'Rigging', r != null && r !== '' ? 'rope ' + (typeof r === 'number' ? r + ' m' : r) : '', FL.rigLook(f).word].filter(Boolean).join(' · '); };
  let ways = new Map();                    // note → its way, as drawn

  /** (Follows the leads: project-field.js drawLeads calls it.) What is unchanged stays, so that a selected rope stays selected. */
  function draw() {
    const V = window.cesiumViewer, C = window.Cesium;
    if (!V || !C) return;
    if (!src) { src = new C.CustomDataSource('pj-rigging'); V.dataSources.add(src); }
    const E = src.entities, want = new Map(); ways = new Map();
    if (pj.pid && onMap) all().forEach(x => {
      const t = FL.parseTarget(x.target);
      if (x.why || t.kind !== 'station') return;
      const state = FL.rigState(x.fields), look = FL.rigLook(x.fields), way = wayOf(x), pos = way ? way.pos[0] : stationPos(t.cave, t.name);
      if (!pos) return;
      const props = { rigId: x.id, cave: t.cave }, at = p => [p.x, p.y, p.z].map(n => n.toFixed(2)).join();
      want.set('rig-' + x.id, { sig: [t.name, labelOf(x), state, at(pos)].join('|'), make: () => ({
        position: pos, name: 'Rigging: ' + nameOf(x), properties: Object.assign({ isRigMark: true, stationName: t.name, rigState: state, rigged: state === 'yes' }, props),
        billboard: { image: iconOf(state), width: ICON_PX, height: ICON_PX, verticalOrigin: C.VerticalOrigin.BOTTOM, disableDepthTestDistance: 5000 },
        label: { text: labelOf(x), font: '12px sans-serif', fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE, verticalOrigin: C.VerticalOrigin.BOTTOM,
          pixelOffset: new C.Cartesian2(0, -28), distanceDisplayCondition: new C.DistanceDisplayCondition(0, 300), disableDepthTestDistance: 5000 },
      }) });
      if (!way) return;
      ways.set(x.id, way);
      const color = C.Color.fromCssColorString(look.color);
      want.set('rope-' + x.id, { sig: [state].concat(way.pos.map(at)).join('|'), make: () => {
        const R = ropeLineOf(way); if (!R) return null;
        const m = alpha => ropeMaterial({ color, len: R.len, gap: look.gap, alpha });
        return { name: 'Rope: ' + nameOf(x), properties: Object.assign({ isRope: true }, props),
          polyline: { positions: R.positions, width: ROPE_PX, arcType: C.ArcType.NONE, material: m(1), depthFailMaterial: m(0.7), distanceDisplayCondition: new C.DistanceDisplayCondition(0, ROPE_FAR_M) } };
      } });
      want.set('rope-end-' + x.id, { sig: [state, at(way.pos[way.pos.length - 1])].join('|'), make: () => ({
        position: way.pos[way.pos.length - 1], name: 'Rope: ' + nameOf(x), properties: Object.assign({ isRope: true }, props),
        point: { pixelSize: 9, color, outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: 5000, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 1500) } }) });
    });
    E.suspendEvents();
    E.values.slice().forEach(e => { if (!want.has(e.id)) E.remove(e); });
    want.forEach((w, id) => {
      const e = E.getById(id);
      if (e && e._rigSig === w.sig) return;
      const o = w.make();
      if (!o) { if (e) E.remove(e); return; }
      const n = e || E.add(Object.assign({ id }, o));
      if (e) { ['name', 'position', 'properties', 'billboard', 'label', 'polyline', 'point'].forEach(k => { if (o[k] !== undefined) e[k] = o[k]; }); delete e._smAt; delete e._smLab; }
      n._rigSig = w.sig;
    });
    E.resumeEvents();
    if (window._stationMarks) window._stationMarks.soon();                 // beside the leads and inventories of its station
    if (V.scene.requestRender) V.scene.requestRender();
  }
  /** The rope that a note would have, while its end is picked on the map (station-pick.js); null: none. */
  let shown = null;
  function preview(x) {
    const V = window.cesiumViewer, C = window.Cesium; if (!V || !C) return;
    if (shown) { V.entities.remove(shown); shown = null; }
    const way = x && wayOf(x), R = way && ropeLineOf(way); if (!R) return;
    const look = FL.rigLook(x.fields), m = alpha => ropeMaterial({ color: C.Color.fromCssColorString(look.color), len: R.len, gap: look.gap, alpha });
    shown = V.entities.add({ polyline: { positions: R.positions, width: ROPE_PX, arcType: C.ArcType.NONE, material: m(1), depthFailMaterial: m(0.8) } });
  }
  /** A left click on the map (cave-layers.js) at a rope: right at a station it passes it is a click on that station. True: done. */
  function click(ent, pos) {
    const get = k => (ent && ent.properties && ent.properties[k] ? ent.properties[k].getValue() : null);
    const way = get('isRope') && ways.get(get('rigId')), V = window.cesiumViewer;
    if (!way || !window._sel) return false;
    let best = null, bd = STATION_CLICK_PX;
    way.pos.forEach((p, i) => { const w = Cesium.SceneTransforms.worldToWindowCoordinates(V.scene, p), d = w ? Math.hypot(w.x - pos.x, w.y - pos.y) : Infinity; if (d <= bd) { bd = d; best = way.names[i]; } });
    const o = best && way.G.at.get(best);
    return !!(o && o.p.name && window._sel.toStation(o.imp, o.survey, best));
  }

  // ── In the details panel ───────────────────────────────────────────────────
  /** A note as the thing selected on the map (info-panel.js). */
  function subject(id) {
    const x = all().find(o => o.id === id);
    if (!x) return null;
    const f = x.fields, t = FL.parseTarget(x.target), way = ways.get(id), end = f.end && (endOf(x) || f.end), facts = [['Start', t.name || 'not known yet'], ['End', end || 'not given'], ['Cave', caveName(t.cave)]];
    FL.RIG_FIELDS.forEach(fd => { if (!['end', 'where', 'notes'].includes(fd.k) && f[fd.k] != null && f[fd.k] !== '') facts.push([fd.label, String(f[fd.k])]); });
    if (FL.rigState(f) === '' && !f.inplace) facts.push(['Rope in place', 'nobody said']);
    if (end && !way && t.kind === 'station') facts.push(['Rope on the map', onMap ? `no station ${end} here` : 'switched off']);
    if (way && way.straight) facts.push(['Rope on the map', 'straight: the survey does not join the two stations']);
    facts.push(['Kept in', x.sheet ? `the spreadsheet${x.sheet.row ? ', line ' + x.sheet.row : ''}` : `project “${pj.P.name || pj.pid}”`]);
    return { key: 'rigging:' + id, kind: 'rigging', icon: '🪢', title: nameOf(x), line: ['Rigging', t.name && end ? `${t.name} to ${end}` : t.name, FL.rigLook(f).word].filter(Boolean).join(' · '), facts, desc: f.notes || '',
      target: null, pos: null, self: { target: x.target }, ref: null, notes: [], leads: [], docs: [], hideInfo: true, canAdd: false,
      edit: () => { const now = all().find(o => o.id === id) || x, n = FL.parseTarget(now.target); edit(n.cave, n.name, now); }, refresh: () => subject(id) };
  }

  // ── For phones ─────────────────────────────────────────────────────────────
  /** For a map: the spreadsheet's, or FLEX's own by their ids. own: without them (a sync file has them in its log). */
  function forPhone(own = true) {
    const s = SH.forPhone();
    return { at: s.at, notes: s.leads.concat(own ? FL.liveRigs(pj.P).filter(R => /^(station|cave)$/.test(FL.parseTarget(R.target).kind)).map(R => ({ id: R.id, target: R.target, fields: FL.clone(R.fields), heads: R.heads })) : []) };
  }
  /** Those at the stations of one loaded cave file: [{ s: the station, data }] (export-ui.js). stnByName: name → station. */
  function exportAt(imp, stnByName) {
    if (!pj.pid) return [];
    return forPhone().notes.map(d => { const t = FL.parseTarget(d.target), s = t.kind === 'station' && stnByName.get(t.name); return s && X.caveFor(imp, s.survey || '') === t.cave ? { s, data: d } : null; }).filter(Boolean);
  }

  /** Those of these caves (project cave ids) as a whole, with no station. */
  const exportCaves = cids => (pj.pid ? forPhone().notes.filter(d => { const t = FL.parseTarget(d.target); return t.kind === 'cave' && cids.includes(t.cave); }) : []);

  Object.assign(X, { rigsAt: at, rigCardSection: cardSection, rigCardButton: cardButton, rigPane: paneSection, drawRigs: draw });
  window._pjRig = { all, at, ofCave, edit, rowEl, forPhone, exportAt, exportCaves, canAdd, draw, preview, click, subject, endOf, sheet: SH };
})();
