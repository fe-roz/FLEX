// FLEX project (rigging notes: one a drop, at the station it starts from, or for the cave as a whole until it gets one).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// A project with a Rigging spreadsheet keeps them there (project-sheet.js, X.sheets.rigging); one without keeps them in its
// log (rig.set, flexlib RIG_FIELDS), and then FLEX is the main copy. Shown on station and cave cards, in ❓ Leads, and on the
// map as the rope needed, near enough to read. Maps made for phones and sync files take them along.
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
    d.appendChild(el('div', 'pj-item-t', (f.no != null ? f.no + '. ' : '') + [f.where || (place ? '' : 'Drop'), place ? placeOf(x) : ''].filter(Boolean).join(' · ')));
    const line = FL.ropeLine(f); if (line) d.appendChild(el('div', 'pj-sub', line));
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
      if (window.uiSwitch) r.appendChild(window.uiSwitch(onMap, on => { onMap = on; try { localStorage.setItem('flex.rigging', on ? '1' : '0'); } catch (_) {} draw(); }, 'On the map', { small: true, title: 'The rope needed, written at each station with a drop' }));
      if (list.length) r.appendChild(btn(['download', 'CSV'], csv, 'small'));
      b.appendChild(r);
    });
  }

  // ── On the map ─────────────────────────────────────────────────────────────
  /** (Follows the leads: project-field.js drawLeads calls it.) */
  function draw() {
    const V = window.cesiumViewer;
    if (!V || !window.Cesium) return;
    if (!src) { src = new Cesium.CustomDataSource('pj-rigging'); V.dataSources.add(src); }
    src.entities.removeAll();
    if (!pj.pid || !onMap) return;
    const by = new Map();
    all().forEach(x => { if (x.why || FL.parseTarget(x.target).kind !== 'station') return; const a = by.get(x.target); if (a) a.push(x); else by.set(x.target, [x]); });
    by.forEach((xs, target) => {
      const t = FL.parseTarget(target), pos = stationPos(t.cave, t.name);
      if (!pos) return;
      const ropes = xs.map(x => x.fields.rope).filter(v => v != null && v !== '');
      src.entities.add({
        position: pos, name: 'Rigging at ' + t.name, properties: { isFieldStation: true, cave: t.cave, stationName: t.name, isRigging: true },
        label: { text: ropes.length ? `rope ${ropes.join(' + ')} m` : 'rigging', font: '12px sans-serif', fillColor: Cesium.Color.fromCssColorString('#ffd180'), showBackground: true, backgroundColor: Cesium.Color.BLACK.withAlpha(0.55),
          pixelOffset: new Cesium.Cartesian2(0, 16), distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 600), disableDepthTestDistance: 5000 },
      });
    });
    if (V.scene.requestRender) V.scene.requestRender();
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
  window._pjRig = { all, at, ofCave, edit, rowEl, forPhone, exportAt, exportCaves, canAdd, draw, sheet: SH };
})();
