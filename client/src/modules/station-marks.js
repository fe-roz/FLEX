// station-marks.js — what stands at a cave station on the map: its leads ("?"), its rigging and its inventories (chests), each at
// a place of its own, so none hides another, none covers the station, and the marks of close stations make room for each other.
//
// The markers are drawn by their own modules (cave-leads-labels.js, project-field.js, flex-leads.js, inventory.js,
// project-rigging.js), each at the station's place. This one gives them their places on the screen:
//   - close by, a station is a small list just above it: a line per thing, its icon and its name. A click on either opens it;
//   - where the lists would cover each other, a list moves a little (a thin line ties it to its station), then goes without
//     names (an icon per thing), then has one icon a kind with its number;
//   - far away, stations that would cover each other share one mark with the numbers of all of them.
// A click on a number selects the station, whose card lists each thing; on a mark of several stations it flies closer.
// All of it is gone beyond FAR metres. The rope of a rigging note stays under the station (project-rigging.js).
// The card of a lead or an inventory at a station has a row "Here:" with the station and the other things at it.
// Right-click on a marker offers what the station does (selection.js).
//
// Runs after a change and when the camera stops (a few times a second while it moves), never per frame.
// Pure (node-testable): arrange(stations). window._stationMarks = { soon, refresh, layout, click(ent), stationEnt(ent), select(ent),
// hereRow(subject), openLead(id), suggestedAt(imp, name), FAR }
(function () {
  'use strict';
  const FAR = 3000, NAMES = 300;                     // metres: nothing beyond FAR (as the survey files' leads: cave-leads-labels.js), names within NAMES
  const UP = 10, ROW = 27, ICON = 36, ICON_H = 32, STEP = 38;     // px: marks above the station, a line of the list, an icon with its number, from one icon to the next
  const MAX_ROWS = 6, DOT = 7;                       // lines of a list (the last one: "+3 more"); half the space kept free round a station
  const PILL = 34, PILL_H = 24;                      // px a kind takes in the mark of several stations, and its height

  /** Rectangles on the screen: which of them one would cover. */
  function grid(G = 64) {
    const cells = new Map();
    const each = (r, f) => { for (let x = Math.floor(r[0] / G); x <= Math.floor(r[2] / G); x++) for (let y = Math.floor(r[1] / G); y <= Math.floor(r[3] / G); y++) if (f(x + ',' + y)) return true; return false; };
    return {
      add(r, of, dot) { const o = { r, of, dot }; each(r, k => { (cells.get(k) || cells.set(k, []).get(k)).push(o); }); },
      /** The first other thing under r, or null. dots: the free space round stations counts too. */
      hit(r, of, dots) { let h = null; each(r, k => (cells.get(k) || []).some(o => { if (o.of === of || (o.dot && !dots) || r[0] >= o.r[2] || r[2] <= o.r[0] || r[1] >= o.r[3] || r[3] <= o.r[1]) return false; h = o; return true; })); return h; },
      drop(of) { cells.forEach((l, k) => { const n = l.filter(o => o.of !== of || o.dot); if (n.length < l.length) cells.set(k, n); }); },
    };
  }
  /** Places for a w x h box near its station, the nearest first: [left, top, side] from the station (side 1: icons on the left, names on the right). far: only the close ones. */
  function places(w, h, far) {
    const i = ICON / 2, out = [[-i, -UP - h, 1], [i - w, -UP - h, -1], [16, -h / 2, 1], [-16 - w, -h / 2, -1], [-i, UP, 1], [i - w, UP, -1]];
    for (let k = 1; k <= (far ? 2 : 4); k++) { const y = 26 * k; out.push([18, -UP - h - y, 1], [-18 - w, -UP - h - y, -1], [18, UP + y, 1], [-18 - w, UP + y, -1], [16 + y, -h / 2, 1], [-16 - y - w, -h / 2, -1]); }
    return out;
  }
  /**
   * Where the marks of the stations on the screen go. stations: [{ x, y, d (metres away), kinds: { lead, rope, chest } (how many of
   * each), rows: [px width of each thing's name], first (the selected one), was (its place last time) }]. For each station:
   *   { mode: 'list' | 'icons' | 'kinds' | 'many' | 'in', box: [l, t, r, b] on the screen, side, line, place, kinds, of: [stations] }
   * 'many': one mark for the stations `of`; 'in': it is in another station's. No two boxes cover each other.
   */
  function arrange(stations) {
    const order = stations.map((s, i) => i).sort((a, b) => (stations[b].first ? 1 : 0) - (stations[a].first ? 1 : 0) || stations[a].d - stations[b].d || a - b);
    const count = k => Object.values(k).filter(Boolean).length, total = s => s.kinds.lead + s.kinds.rope + s.kinds.chest;
    const groups = new Map(order.map(i => [i, [i]]));
    const kindsOf = l => l.reduce((o, i) => { for (const k in o) o[k] += stations[i].kinds[k] || 0; return o; }, { lead: 0, rope: 0, chest: 0 });
    const put = (s, [l, t], w, h) => [s.x + l, s.y + t, s.x + l + w, s.y + t + h];
    let G, at;
    // First an icon a kind for every station: a station finds room, or joins the one in its way. Again until none has to.
    for (let again = true; again;) {
      again = false; G = grid(); at = new Map();
      for (const i of order) {
        const l = groups.get(i); if (!l) continue;
        const s = stations[i], k = kindsOf(l), many = l.length > 1, w = many ? count(k) * PILL + 4 : (count(k) - 1) * STEP + ICON, h = many ? PILL_H : ICON_H;
        const spots = [[-w / 2, -UP - h, 0]].concat(s.d <= NAMES && !many ? places(w, h) : []);
        const n = spots.findIndex(p => !G.hit(put(s, p, w, h), i));
        if (n >= 0) { const box = put(s, spots[n], w, h); G.add(box, i); at.set(i, { mode: many ? 'many' : 'kinds', box, line: n > 2, side: 0, place: -1, kinds: k, of: l }); continue; }
        const into = G.hit(put(s, spots[0], w, h), i).of;
        groups.set(into, groups.get(into).concat(l)); groups.delete(i); again = true;
      }
    }
    // Then, the nearest first, names (or an icon a thing) where there is room for them.
    order.forEach(i => { if (stations[i].d <= NAMES) { const s = stations[i]; G.add([s.x - DOT, s.y - DOT, s.x + DOT, s.y + DOT], i, true); } });
    for (const i of order) {
      const s = stations[i], a = at.get(i); if (!a || a.mode !== 'kinds' || s.d > NAMES) continue;
      const rows = s.rows.length > MAX_ROWS ? s.rows.slice(0, MAX_ROWS - 1).concat(80) : s.rows, w = ICON + 2 + Math.max(...rows), h = rows.length * ROW;
      const tryAt = (mode, spots, w, h) => {
        const o = spots.map((p, n) => n); if (s.was && s.was.mode === mode && spots[s.was.place]) o.unshift(s.was.place);      // where it was, if it can: nothing jumps about
        for (const n of o) { const box = put(s, spots[n], w, h); if (G.hit(box, i, true)) continue; G.drop(i); G.add(box, i); at.set(i, Object.assign(a, { mode, box, side: spots[n][2], place: n, line: n > 1 })); return true; }
        return false;
      };
      if (tryAt('list', places(w, h, s.d > 80), w, h)) continue;
      const n = total(s);
      if (n > count(s.kinds) && n <= MAX_ROWS) { const w2 = (n - 1) * STEP + ICON; tryAt('icons', [[-w2 / 2, -UP - ROW, 1]].concat(places(w2, ROW, s.d > 80)), w2, ROW); }
    }
    return stations.map((s, i) => at.get(i) || { mode: 'in' });
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { arrange, MAX_ROWS }; return; }

  const V = () => window.cesiumViewer, A = window._pjApi;
  const val = p => (p && p.getValue ? p.getValue(Cesium.JulianDate.now()) : p);
  const prop = (e, k) => (e && e.properties && e.properties[k] ? e.properties[k].getValue() : null);
  const imps = () => (window._caveImports || []).filter(i => i && i.parsed);
  const byName = n => { const v = V(); return v && v.dataSources.getByName(n)[0]; };
  let src = null, timer = null, last = [], stations = [];            // last: the markers as of the last refresh; stations: where they stand

  // ── Who stands where ───────────────────────────────────────────────────────
  /** A marker at a station: { ent, kind, name (the station's), id } or null. */
  function member(e) {
    if (prop(e, 'isInventory')) {
      const hit = window._inventory && window._inventory.lookup(prop(e, 'invId')), t = hit && A.FL.parseTarget(hit.inv.target);
      return t && t.kind === 'station' ? { ent: e, kind: 'chest', name: t.name, cid: t.cave, id: prop(e, 'invId') } : null;
    }
    if (prop(e, 'isCaveLead')) {
      const f = window._flexLeads && window._flexLeads.fileLeadOf(e);
      return { ent: e, kind: 'lead', name: prop(e, 'leadStation'), id: f ? f.own : window._flexLeads ? null : e.id, file: true, twice: !!(f && f.pc && A.leadInSheet && A.leadInSheet(f.pc, f.ld)) };
    }
    const name = prop(e, 'stationName');
    if (prop(e, 'isRigMark')) return { ent: e, kind: 'rope', name, cid: prop(e, 'cave'), id: prop(e, 'rigId') || e.id };      // project-rigging.js
    if (name && (prop(e, 'isFeatureLead') || prop(e, 'isProjectLead'))) return { ent: e, kind: 'lead', name, cid: prop(e, 'cave'), id: prop(e, 'leadId') || e.id, suggested: !!prop(e, 'suggested') };
    return null;
  }
  const oops = err => { if (!oops.said) console.warn('[station marks] one could not be placed:', err); oops.said = true; };      // one bad marker must not leave all the others on top of each other
  function members() {
    const v = V(), out = [], take = e => { try { const m = member(e); if (m) out.push(m); } catch (err) { oops(err); } };
    for (const n of ['pj-leads', 'flex-leads', 'flex-inventories', 'pj-rigging']) { const ds = byName(n); if (ds) ds.entities.values.forEach(e => { e._smShown = ds.show && e.show; take(e); }); }
    imps().forEach(imp => (imp.cesiumIds || []).forEach(id => { const e = v.entities.getById(id); if (e && prop(e, 'isCaveLead')) { e._smShown = e.show; take(e); } }));
    return out;
  }
  const at = e => val(e.position), all = s => s.lead.concat(s.chest, s.rope);
  const keyOf = (name, p) => name + '|' + [p.x, p.y, p.z].map(c => Math.round(c * 10)).join(',');

  // ── Drawing ────────────────────────────────────────────────────────────────
  const icons = new Map();
  /** A marker with its number, at the size of the plain one. */
  function numbered(image, w, h, n) {
    const k = [w, h, n].join(), of = icons.get(image) || icons.set(image, new Map()).get(image), had = of.get(k); if (had) return had;
    const S = 2, pad = 8, c = document.createElement('canvas');
    c.width = (w + pad) * S; c.height = (h + pad / 2) * S;
    const g = c.getContext('2d');
    g.drawImage(image, 0, pad / 2 * S, w * S, h * S);
    const r = 8 * S, x = c.width - r - S, y = r + S;
    g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5 * S; g.strokeStyle = 'rgba(0,0,0,.85)'; g.stroke();
    g.fillStyle = '#12161a'; g.font = `700 ${(n > 9 ? 10 : 12) * S}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n > 99 ? '99+' : String(n), x, y + S * 0.5);
    const out = { image: c, width: w + pad, height: h + pad / 2 };
    of.set(k, out);
    return out;
  }
  /** The mark of several stations: each kind's icon with how many there are, on one plate. */
  function pill(parts) {                              // [[image, n]]
    const k = 'pill ' + parts.map(p => p[1]).join(), of = icons.get(parts[0][0]) || icons.set(parts[0][0], new Map()).get(parts[0][0]), id = k + parts.map(p => imgId(p[0])).join(), had = of.get(id); if (had) return had;
    const S = 2, w = parts.length * PILL + 4, h = PILL_H, c = document.createElement('canvas'); c.width = w * S; c.height = h * S;
    const g = c.getContext('2d'); g.scale(S, S);
    g.beginPath(); g.roundRect(1, 1, w - 2, h - 2, 7); g.fillStyle = '#14181c'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#8b949d'; g.stroke();
    g.fillStyle = '#fff'; g.textBaseline = 'middle';
    parts.forEach(([image, n], i) => { const t = n > 999 ? '1k+' : String(n), x = 3 + i * PILL; g.drawImage(image, x, h / 2 - 8, 16, 16); g.font = `700 ${t.length > 2 ? 9 : 12}px system-ui, sans-serif`; g.fillText(t, x + 16, h / 2 + 0.5); });
    const out = { image: c, width: w, height: h };
    of.set(id, out);
    return out;
  }
  const imgIds = new Map(), imgId = i => imgIds.get(i) || (imgIds.set(i, imgIds.size + 1), imgIds.size);
  /** Cesium keeps a picture on the graphics card by its src: without one, each time a mark comes back it would be another copy. */
  const named = i => { if (i && typeof i === 'object' && i.src === undefined) i.src = 'station-mark:' + imgId(i); return i; };
  // Names are drawn as pictures, twice as fine as the screen, on a solid dark plate (Cesium shows a see-through one much lighter): Cesium's own small labels lose parts of their letters.
  const FONT = '600 14px system-ui, -apple-system, "Segoe UI", sans-serif', PLATE_H = 23, MAX_PLATES = 600;
  let ruler = null, dash = null, plates = new Map();
  const widths = new Map();
  const widthOf = t => { let w = widths.get(t); if (w === undefined) { if (!ruler) { ruler = document.createElement('canvas').getContext('2d'); ruler.font = FONT; } if (widths.size > 5000) widths.clear(); widths.set(t, w = Math.ceil(ruler.measureText(t).width) + 18); } return w; };
  /** A name on its plate, with a bar in its icon's colour on the icon's side. */
  function plate(text, color, side) {
    const k = [side, color, text].join('|'), had = plates.get(k); if (had) return had;
    const S = 2, w = widthOf(text), h = PLATE_H, c = document.createElement('canvas'); c.width = w * S; c.height = h * S;
    const g = c.getContext('2d'); g.scale(S, S);
    g.beginPath(); g.roundRect(0.5, 0.5, w - 1, h - 1, 5); g.fillStyle = '#14181c'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#4a525a'; g.stroke();
    g.fillStyle = color; g.fillRect(side > 0 ? 2 : w - 5, 4, 3, h - 8);
    g.font = FONT; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(text, side > 0 ? 10 : 8, h / 2 + 0.5);
    const out = { image: c, width: w, height: h };
    plates.set(k, out);
    return out;
  }
  const colorOf = m => (m.kind === 'lead' ? '#ff9f1c' : m.kind === 'chest' ? '#c4801f' : window.FlexLib.rigLook({ inplace: { yes: 'Yes', no: 'No', part: 'Partly' }[prop(m.ent, 'rigState')] || '' }).color);
  /** A thing's name, as its own module wrote it; a long one is cut on the map, but not the last word on its rigging. */
  const nameOf = e => String((e.label && val(e.label.text)) || '');
  const cut = (t, max = 42) => { if (t.length <= max) return t; const i = t.lastIndexOf(' · '), end = i > 0 && t.length - i < 16 ? t.slice(i) : ''; return t.slice(0, max - 1 - end.length).trim() + '…' + end; };
  const dist = (() => { const m = new Map(); return far => m.get(far) || m.set(far, new Cesium.DistanceDisplayCondition(0, far)).get(far); })();
  /** Put a thing's own marker x, y (the middle of its icon) from its station; at null: hidden. Its name is a plate of this module. */
  function place(e, at) {
    const st = at ? [Math.round(at[0]), Math.round(at[1])].join() : 'hidden', b = e.billboard, l = e.label;
    if (e._smAt === st && e._smB === b && e._smL === l) return;
    e._smAt = st; e._smB = b; e._smL = l;
    if (b) { named(val(b.image)); b.show = !!at; if (at) { b.pixelOffset = new Cesium.Cartesian2(Math.round(at[0]), Math.round(at[1] + val(b.height) / 2)); b.distanceDisplayCondition = dist(FAR); } }
    if (l) l.show = false;
  }
  /** Who stands where; then where on the screen. */
  function refresh() {
    clearTimeout(timer); timer = null;
    const v = V();
    if (!v || !window.Cesium || !A) return;
    if (!src) { src = new Cesium.CustomDataSource('station-marks'); v.dataSources.add(src); }
    const by = new Map(), old = new Map(stations.map(s => [s.key, s]));
    last = members();
    last.forEach(m => {
      const p = at(m.ent); if (!p) return;
      const k = keyOf(m.name, p); let s = by.get(k);
      if (!s) by.set(k, s = { key: k, name: m.name, pos: p, lead: [], chest: [], rope: [], was: (old.get(k) || {}).was });
      s[m.kind].push(m); m.ent._smStation = s;
    });
    stations = [...by.values()];
    stations.forEach(s => {
      // A survey file's lead that the project's spreadsheet has too: the spreadsheet's marker stands for both, when it is there.
      const main = s.lead.some(m => !m.file && !m.suggested && m.ent._smShown), seen = new Set();
      s.items = s.lead.concat(s.rope, s.chest).filter(m => {
        const k = m.kind + m.id, on = m.ent._smShown && !(main && m.twice) && !seen.has(k);
        if (on) seen.add(k); else place(m.ent, null);
        return on;
      });
      s.kinds = { lead: 0, rope: 0, chest: 0 }; s.items.forEach(m => s.kinds[m.kind]++);
    });
    layout(true);
  }
  let mine = new Map(), lineSeen = 0;
  /** This module's own marks: kept as they are when nothing about them changed. */
  function own(want) {
    const E = src.entities; E.suspendEvents();
    mine.forEach((e, k) => { if (!want.has(k)) { E.remove(e); mine.delete(k); } });
    want.forEach((w, k) => {
      let e = mine.get(k);
      if (e && e._smSig === w.sig) { e._smStation = w.s; e._smOf = w.of; e._smItem = w.item; e._smText = w.text; return; }
      const o = w.make();
      if (!e) mine.set(k, e = E.add({ position: w.s.pos, name: 'At ' + w.s.name, properties: { isStationMark: true, stationName: w.s.name } }));
      e.billboard = o.billboard;
      e._smSig = w.sig; e._smStation = w.s; e._smOf = w.of; e._smItem = w.item; e._smText = w.text;
    });
    E.resumeEvents();
  }
  /** The places on the screen, for the camera as it is. all: also what is not on it (a new marker must not wait for the camera). */
  function layout(all) {
    const v = V(); if (!v || !src || !stations.length && !mine.size) return;
    if (plates.size > MAX_PLATES) { v.dataSources.remove(src, true); src = new Cesium.CustomDataSource('station-marks'); v.dataSources.add(src); mine = new Map(); plates = new Map(); }      // many names seen: give their pictures back
    const C = Cesium, cam = v.camera.positionWC, W = v.canvas.clientWidth, H = v.canvas.clientHeight, sel = v.selectedEntity, chosen = window._sel && window._sel.state && window._sel.state(), on = [], M = 200;
    for (const s of stations) {
      if (!s.items.length) { s.now = null; continue; }
      const d = C.Cartesian3.distance(cam, s.pos), p = d <= FAR ? C.SceneTransforms.worldToWindowCoordinates(v.scene, s.pos, s.xy || (s.xy = new C.Cartesian2())) : null;
      if (!p || p.x < -M || p.y < -M || p.x > W + M || p.y > H + M) { if (all || !s.now) s.now = { mode: 'kinds', box: [0, 0, 0, 0], away: true, kinds: s.kinds, of: [s] }; continue; }
      s.on = { x: p.x, y: p.y, d, kinds: s.kinds, rows: s.items.map(m => widthOf(cut(nameOf(m.ent)) || s.name)), first: !!(sel && sel._smStation === s) || !!(chosen && chosen.station === s.name), was: s.was };
      on.push(s);
    }
    const R = arrange(on.map(s => s.on));
    on.forEach((s, i) => { const r = s.now = R[i]; s.was = r.place >= 0 ? { mode: r.mode, place: r.place } : null; if (r.of) r.of = r.of.map(n => on[n]); });
    const want = new Map();
    for (const s of stations) if (s.now) try { draw(s, want); } catch (err) { oops(err); }
    own(want);
    if (v.scene.requestRender) v.scene.requestRender();
  }
  const KINDS = ['lead', 'rope', 'chest'];
  /** The image that stands for a kind at some stations (rigging: what is not rigged goes first). */
  function faceOf(list) { const m = ['no', 'part'].map(r => list.find(x => prop(x.ent, 'rigState') === r)).find(Boolean) || list[0]; return m && m.ent.billboard; }
  function draw(s, want) {
    const C = Cesium, r = s.now, it = s.items;
    if (r.mode === 'in') { it.forEach(m => place(m.ent, null)); return; }
    const x = s.on ? s.on.x : 0, y = s.on ? s.on.y : 0, n = KINDS.filter(k => s.kinds[k]).length, w0 = (n - 1) * STEP + ICON;
    const [L, T, Rt, B] = r.away ? [-w0 / 2, -UP - ICON_H, w0 / 2, -UP] : [r.box[0] - x, r.box[1] - y, r.box[2] - x, r.box[3] - y];
    const mark = (key, sig, make, of, item, text) => want.set(s.key + ' ' + key, { s, sig, of, item, text, make });
    const icon = (key, n, px, py, of, item, far = FAR, text) => mark(key, [imgId(n.image), n.width, Math.round(px), Math.round(py)].join(), () => ({ billboard: { image: named(n.image), width: n.width, height: n.height, pixelOffset: new C.Cartesian2(Math.round(px), Math.round(py)),
      disableDepthTestDistance: 5000, distanceDisplayCondition: dist(far) } }), of, item, text);
    if (r.mode === 'many') {
      it.forEach(m => place(m.ent, null));
      const parts = KINDS.filter(k => r.kinds[k]).map(k => [val(faceOf([].concat(...r.of.map(o => o.items.filter(m => m.kind === k)))).image), r.kinds[k]]);
      icon('many', pill(parts), (L + Rt) / 2, (T + B) / 2, r.of);
      return;
    }
    if (r.mode === 'list') {
      const ix = r.side > 0 ? L + ICON / 2 : Rt - ICON / 2, max = it.length > MAX_ROWS ? MAX_ROWS - 1 : it.length;
      const write = (key, i, text, color, item) => { const n = plate(text, color, r.side); icon(key, n, ix + r.side * (ICON / 2 + 1 + n.width / 2), T + (i + 0.5) * ROW, null, item, NAMES, text); };
      it.forEach((m, i) => {
        place(m.ent, i < max ? [ix, T + (i + 0.5) * ROW] : null);
        if (i < max) write('name ' + m.kind + m.id, i, cut(nameOf(m.ent)) || s.name, colorOf(m), m.ent);
      });
      if (max < it.length) write('more', max, '+' + (it.length - max) + ' more', '#fff');
    } else if (r.mode === 'icons') it.forEach((m, i) => place(m.ent, [L + ICON / 2 + i * STEP, (T + B) / 2]));
    else KINDS.filter(k => s.kinds[k]).forEach((k, i) => {
      const l = it.filter(m => m.kind === k), px = L + ICON / 2 + i * STEP, b = faceOf(l);
      l.forEach(m => place(m.ent, l.length === 1 ? [px, (T + B) / 2] : null));
      if (l.length > 1 && b) icon(k, numbered(val(b.image), val(b.width), val(b.height), l.length), px, (T + B) / 2);
    });
    if (!r.line) return;
    // A thin line from the station to its marks, when they stand away from it.
    const tx = r.mode === 'list' ? (r.side > 0 ? L + 8 : Rt - 8) : Math.max(L + 3, Math.min(Rt - 3, 0)), ty = Math.max(T + 3, Math.min(B - 3, 0)), len = Math.hypot(tx, ty) - 5;
    if (len < 6) return;
    if (!dash) { dash = document.createElement('canvas'); dash.width = 4; dash.height = 6; const g = dash.getContext('2d'); g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(0, 0, 4, 6); g.fillStyle = '#fff'; g.fillRect(0, 2, 4, 2); }
    const f = (5 + len / 2) / (len + 5);
    mark('line', [Math.round(tx), Math.round(ty)].join(), () => ({ billboard: { image: dash, width: len, height: 4, rotation: -Math.atan2(ty, tx), pixelOffset: new C.Cartesian2(tx * f, ty * f), disableDepthTestDistance: 5000, distanceDisplayCondition: dist(NAMES) } }));
  }
  /** After markers were drawn, moved, shown or hidden: once, for all the changes of one go. */
  const soon = () => { if (!timer) timer = setTimeout(refresh, 0); };
  /** The camera moved: new places. A marker that was drawn again without a word to this module (its billboard is another one) is noticed here. */
  function moved() { lineSeen = performance.now(); if (last.some(m => m.ent._smB !== m.ent.billboard || m.ent._smL !== m.ent.label)) refresh(); else layout(); }
  let later = null;
  const hook = setInterval(() => {
    const v = V(); if (!v || !v.camera || !A) return;
    clearInterval(hook);
    v.camera.moveEnd.addEventListener(() => { clearTimeout(later); later = null; moved(); });
    v.camera.changed.addEventListener(() => { if (!later) later = setTimeout(() => { later = null; moved(); }, Math.max(0, 250 - (performance.now() - lineSeen))); });
    v.selectedEntityChanged.addEventListener(e => { if (e && e._smStation) layout(); });
    window.addEventListener('resize', () => layout());
    soon();
  }, 300);

  // ── The station under a marker ─────────────────────────────────────────────
  /** The loaded survey file's station a marker stands at: { imp, code, name } or null. */
  function fileStation(s) {
    for (const imp of imps()) for (const st of imp.parsed.stations || []) {
      if (st.name !== s.name || typeof imp._convertFn !== 'function') continue;
      const p = imp._convertFn(st.n, st.e, st.v);
      if (p && Cesium.Cartesian3.distance(p, s.pos) < 0.5) return { imp, code: st.survey || '', name: st.name };
    }
    return null;
  }
  const stationEnt = e => { const s = e && e._smStation, f = s && fileStation(s); return f && window._caveStation ? window._caveStation(f.imp, f.name, f.code) : null; };
  /** Select the station a marker stands at. */
  function select(e) {
    const s = e && e._smStation; if (!s) return false;
    const f = fileStation(s);
    if (f && window._sel && window._sel.toStation(f.imp, f.code, f.name)) return true;
    const m = all(s).find(x => x.cid);                                  // a station found on a phone: in no file
    if (!m) return false;
    A.openCard({ cid: m.cid, name: s.name, field: true });
    return true;
  }
  /** A left click on the map (cave-layers.js): a number or "+3 more" selects the station, the mark of several stations flies closer to them. */
  function click(e) {
    if (!prop(e, 'isStationMark')) return false;
    const of = e._smOf, v = V(); if (e._smItem) { v.selectedEntity = e._smItem; return true; }          // a name: its thing
    if (!of || of.length < 2) return select(e);
    const C = Cesium, S = C.BoundingSphere.fromPoints(of.map(s => s.pos)), now = C.Cartesian3.distance(v.camera.positionWC, S.center), far = Math.max(S.radius * 3, 15);
    if (S.radius < 0.3 || far > now * 0.8) return select(e);                      // no closer to go: the nearest of them
    v.camera.flyToBoundingSphere(S, { duration: 0.8, offset: new C.HeadingPitchRange(v.camera.heading, Math.min(v.camera.pitch, -0.35), far) });
    return true;
  }
  const entOf = (kind, id) => (id == null ? null : last.find(m => m.kind === kind && m.id === id) || {}).ent || null;
  /** Open a lead's own card (from the station's). False: it has no marker now. */
  function openLead(id) { const m = last.find(x => x.kind === 'lead' && x.id === id && !x.suggested); if (!m) return false; V().selectedEntity = m.ent; return true; }
  /** Leads suggested at a station and not accepted yet: their texts. */
  const suggestedAt = (imp, name) => last.filter(m => m.suggested && m.ent._smShown && m.name === name && (!m.ent._smStation || (fileStation(m.ent._smStation) || {}).imp === imp)).map(m => nameOf(m.ent) || name);

  /** "Here:" in the card of a lead or an inventory at a station: the station, and the other things at it. */
  function hereRow(subj) {
    const kind = subj && { lead: 'lead', inventory: 'chest' }[subj.kind]; if (!kind) return null;
    const id = subj.key.slice(subj.key.indexOf(':') + 1), e = entOf(kind, id);
    if (e && !e._smStation) refresh();
    const s = e && e._smStation; if (!s) return null;
    const row = A.el('div', 'pj-row sm-here'); row.appendChild(A.el('span', 'pj-sub', 'Here:'));
    const b = (label, title, run) => { const x = A.btn(label, run, 'small'); x.title = title; row.appendChild(x); };
    b(['pin', s.name], 'Select the station', () => select(e));
    const seen = new Set([id]);
    s.lead.concat(s.chest).forEach(m => {
      if (seen.has(m.id) || m.suggested || m.twice || !m.ent._smShown) return; seen.add(m.id);
      b([m.kind === 'lead' ? 'help' : 'chest', String(nameOf(m.ent) || s.name).slice(0, 26)], m.ent.name, () => { V().selectedEntity = m.ent; });
    });
    const cid = (all(s).find(m => m.cid) || {}).cid, f = cid ? null : fileStation(s), c = cid || (f && A.caveFor(f.imp, f.code));
    if (c && window._pjRig) window._pjRig.at(A.FL.T.station(c, s.name)).forEach(x => b(String(x.fields.where || A.FL.ropeLine(x.fields) || 'Rigging').slice(0, 26), 'Rigging note', () => window._pjRig.edit(c, s.name, x)));
    return row;
  }
  const css = document.createElement('style');
  css.textContent = '.sm-here { align-items: center; flex-wrap: wrap; gap: 4px; margin: 4px 0; }';
  document.head.appendChild(css);

  window._stationMarks = { soon, refresh, layout, FAR, click, stationEnt, select, hereRow, openLead, suggestedAt };
})();
