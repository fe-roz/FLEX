// station-marks.js — what stands at a cave station on the map: its leads ("?"), its inventories (chests) and its rigging, side by side,
// so none hides another and none covers the station.
//
// The markers are drawn by their own modules (cave-leads-labels.js, project-field.js, flex-leads.js, inventory.js,
// project-rigging.js), each // at the station's place. After any of them has drawn, this one goes over the stations that hold something:
//   - every marker stands a little above its station, so the station itself (its dot, the end of a shot) can be clicked;
//   - a station with one thing keeps that thing's own marker: a click opens it, as before;
//   - a station with several: "?", rigging, chest from left to right; several of a kind become one marker with their
//     number, and one label lists what is there. A click on a numbered marker or the label selects the station, whose
//     card lists each of them, one click away. The rope of a rigging note stays under the station (project-rigging.js).
// The card of a lead or an inventory at a station has a row "Here:" with the station and the other things at it.
// Right-click on a marker offers what the station does (selection.js).
//
// Runs after a change, never per frame. Pure (node-testable): stationLayout(counts), labelLines(texts).
// window._stationMarks = { soon, refresh, click(ent), stationEnt(ent), select(ent), hereRow(subject), openLead(id), suggestedAt(imp, name) }
(function () {
  'use strict';
  const UP = 10;                                     // px the markers stand above the station
  const STEP = 35, MAX_LINES = 5;                    // px from one kind's marker to the next
  /** Which markers a station with n leads, m inventories and r rigging notes gets, side by side round the station:
   *  { several, lead: 'own' | 'count' | null, chest, rope, leadX, chestX, ropeX }. */
  function stationLayout(n, m, r = 0) {
    const has = [['lead', n], ['rope', r], ['chest', m]].filter(k => k[1]), out = { several: n + m + r > 1, lead: null, chest: null, rope: null, leadX: 0, chestX: 0, ropeX: 0 };
    has.forEach(([k, c], i) => { out[k] = c > 1 ? 'count' : 'own'; out[k + 'X'] = (i - (has.length - 1) / 2) * STEP; });
    return out;
  }
  /** The label of a station with several things: a line each, the rest as a number. */
  function labelLines(texts, max = MAX_LINES) {
    const t = texts.filter(Boolean);
    return t.length <= max ? t : t.slice(0, max - 1).concat('+' + (t.length - max + 1) + ' more');
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { stationLayout, labelLines }; return; }

  const V = () => window.cesiumViewer, A = window._pjApi;
  const val = p => (p && p.getValue ? p.getValue(Cesium.JulianDate.now()) : p);
  const prop = (e, k) => (e && e.properties && e.properties[k] ? e.properties[k].getValue() : null);
  const imps = () => (window._caveImports || []).filter(i => i && i.parsed);
  const byName = n => { const v = V(); return v && v.dataSources.getByName(n)[0]; };
  let src = null, timer = null, last = [];            // last: the markers as of the last refresh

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
  function members() {
    const v = V(), out = [], take = e => { const m = member(e); if (m) out.push(m); };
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
  /** Put a thing's own marker at x (above its station), or hide it behind a numbered one; text: show its own label. */
  function place(e, x, shown, text) {
    const st = [x, shown, text].join();
    if (e._smAt === st) return;
    e._smAt = st;
    const C2 = Cesium.Cartesian2;
    if (e.billboard) { e.billboard.show = shown; e.billboard.pixelOffset = new C2(x, -UP); }
    if (e.label) {
      if (e._smLab === undefined) { const o = val(e.label.pixelOffset); e._smLab = o ? o.y : -28; }
      e.label.show = text; e.label.pixelOffset = new C2(x, e._smLab - UP);
    }
  }
  function refresh() {
    clearTimeout(timer); timer = null;
    const v = V();
    if (!v || !window.Cesium || !A) return;
    if (!src) { src = new Cesium.CustomDataSource('station-marks'); v.dataSources.add(src); }
    const by = new Map();
    last = members();
    last.forEach(m => {
      const p = at(m.ent); if (!p) return;
      const k = keyOf(m.name, p); let s = by.get(k);
      if (!s) by.set(k, s = { name: m.name, pos: p, lead: [], chest: [], rope: [] });
      s[m.kind].push(m);
    });
    const E = src.entities; E.suspendEvents(); E.removeAll();
    by.forEach(s => {
      const on = l => l.filter(m => m.ent._smShown), uniq = l => [...new Set(l.map(m => m.id))].length;
      // A survey file's lead that the project's spreadsheet has too: the spreadsheet's marker stands for both, when it is there.
      const main = s.lead.some(m => !m.file && !m.suggested && m.ent._smShown), gone = main ? s.lead.filter(m => m.twice) : [];
      const L = on(s.lead).filter(m => !gone.includes(m)), I = on(s.chest), R = on(s.rope), y = stationLayout(uniq(L), uniq(I), uniq(R));
      all(s).forEach(m => { m.ent._smStation = s; });
      gone.forEach(m => place(m.ent, 0, false, false));
      s.lead.filter(m => !gone.includes(m)).forEach(m => place(m.ent, y.leadX, y.lead !== 'count', !y.several));
      s.chest.forEach(m => place(m.ent, y.chestX, y.chest !== 'count', !y.several));
      s.rope.forEach(m => place(m.ent, y.ropeX, y.rope !== 'count', !y.several));
      if (!y.several) return;
      const C = Cesium, add = o => { const e = E.add(Object.assign({ position: s.pos, name: 'At ' + s.name, properties: { isStationMark: true, stationName: s.name } }, o)); e._smStation = s; };
      const many = (list, x) => {
        const b = (['no', 'part'].map(r => list.find(m => prop(m.ent, 'rigState') === r)).find(Boolean) || list[0]).ent.billboard; if (!b) return;       // rigging: a note that is not rigged goes first
        const w = val(b.width), h = val(b.height), n = numbered(val(b.image), w, h, uniq(list));
        add({ billboard: { image: n.image, width: n.width, height: n.height, verticalOrigin: C.VerticalOrigin.BOTTOM, pixelOffset: new C.Cartesian2(x + (n.width - w) / 2, -UP), disableDepthTestDistance: 5000,
          distanceDisplayCondition: list.every(m => prop(m.ent, 'isCaveLead')) ? val(b.distanceDisplayCondition) : undefined } });
      };
      if (y.lead === 'count') many(L, y.leadX);
      if (y.chest === 'count') many(I, y.chestX);
      if (y.rope === 'count') many(R, y.ropeX);
      const seen = new Set(), texts = L.concat(R, I).filter(m => !seen.has(m.id) && seen.add(m.id)).map(m => ({ lead: '? ', rope: 'rope: ', chest: 'gear: ' })[m.kind] + ((m.ent.label && val(m.ent.label.text)) || s.name));
      add({ label: { text: labelLines(texts).join('\n'), font: '12px sans-serif', fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: C.VerticalOrigin.BOTTOM, pixelOffset: new C.Cartesian2(0, -UP - 34), distanceDisplayCondition: new C.DistanceDisplayCondition(0, 300), disableDepthTestDistance: 5000 } });
    });
    E.resumeEvents();
    v.scene.requestRender && v.scene.requestRender();
  }
  /** After markers were drawn, moved, shown or hidden: once, for all the changes of one go. */
  const soon = () => { if (!timer) timer = setTimeout(refresh, 0); };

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
  /** A left click on the map (cave-layers.js): a numbered marker or the label of a station with several things. */
  const click = e => !!prop(e, 'isStationMark') && select(e);
  const entOf = (kind, id) => (id == null ? null : last.find(m => m.kind === kind && m.id === id) || {}).ent || null;
  /** Open a lead's own card (from the station's). False: it has no marker now. */
  function openLead(id) { const m = last.find(x => x.kind === 'lead' && x.id === id && !x.suggested); if (!m) return false; V().selectedEntity = m.ent; return true; }
  /** Leads suggested at a station and not accepted yet: their texts. */
  const suggestedAt = (imp, name) => last.filter(m => m.suggested && m.ent._smShown && m.name === name && (!m.ent._smStation || (fileStation(m.ent._smStation) || {}).imp === imp)).map(m => (m.ent.label && val(m.ent.label.text)) || name);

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
      b([m.kind === 'lead' ? 'help' : 'chest', String((m.ent.label && val(m.ent.label.text)) || s.name).slice(0, 26)], m.ent.name, () => { V().selectedEntity = m.ent; });
    });
    const cid = (all(s).find(m => m.cid) || {}).cid, f = cid ? null : fileStation(s), c = cid || (f && A.caveFor(f.imp, f.code));
    if (c && window._pjRig) window._pjRig.at(A.FL.T.station(c, s.name)).forEach(x => b(String(x.fields.where || A.FL.ropeLine(x.fields) || 'Rigging').slice(0, 26), 'Rigging note', () => window._pjRig.edit(c, s.name, x)));
    return row;
  }
  const css = document.createElement('style');
  css.textContent = '.sm-here { align-items: center; flex-wrap: wrap; gap: 4px; margin: 4px 0; }';
  document.head.appendChild(css);

  window._stationMarks = { soon, refresh, click, stationEnt, select, hereRow, openLead, suggestedAt };
})();
