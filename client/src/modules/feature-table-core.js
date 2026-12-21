// feature-table-core.js — the rules of the Surface table (feature-table.js): its rows, filters, sorting, selection
// and the records a bulk change writes. Pure (no DOM, no Cesium): node tests require() it; the page has it as
// window._featTableCore.
//
//   rowsOf(FL, P)                    one row per live surface feature of a replayed project
//   filterRows(rows, f)              f: { q, kinds: Set|null, group: undefined|''|id, sub: bool, under: Set|null, box }
//   sortRows(rows, key, dir)         key: name | kind | folder | desc | lat | lon | n | created | updated
//   rangeIds(rows, a, b)             the ids from row a to row b (shift-click)
//   groupsUnder(P, gid)              a folder's id with every folder inside it
//   moveOps / colourOps / removeOps  the feature.set records of a bulk change (only for features it changes)
//   twins(rows)                      features that look entered twice: same kind, same name, same place to 1e-6 degrees.
//                                    Never by distance alone: separate things can be a metre apart.
(function (root) {
  'use strict';
  const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function rowsOf(FL, P) {
    const paths = new Map();
    const pathOf = g => { if (!g) return ''; let p = paths.get(g); if (p === undefined) { p = FL.groupPath(P, g).map(x => x.name || 'Folder').join(' › '); paths.set(g, p); } return p; };
    return FL.liveFeatures(P).map(f => {
      const c = f.coords, m = c[f.kind === 'point' ? 0 : c.length >> 1];
      return { id: f.id, kind: f.kind, name: f.name || '', desc: f.desc || '', group: f.group || '', folder: pathOf(f.group), lat: m[1], lon: m[0], n: c.length,
        color: (f.style && f.style.color) || '', created: (f.created && f.created.t) || '', updated: (f.updated && f.updated.t) || '', who: (f.updated && f.updated.who) || '',
        _n: null };
    });
  }
  function groupsUnder(P, gid) {
    const kids = new Map();
    Object.values((P && P.groups) || {}).forEach(g => { if (g.removed) return; const p = g.parent || ''; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(g.id); });
    const out = new Set([gid]), walk = id => (kids.get(id) || []).forEach(k => { if (!out.has(k)) { out.add(k); walk(k); } });
    walk(gid);
    return out;
  }
  function filterRows(rows, f) {
    f = f || {};
    const words = norm(f.q).split(/\s+/).filter(Boolean), kinds = f.kinds && f.kinds.size ? f.kinds : null, box = f.box || null;
    return rows.filter(r => {
      if (kinds && !kinds.has(r.kind)) return false;
      if (f.group !== undefined && f.group !== null) { if (f.sub && f.under ? !f.under.has(r.group) : r.group !== f.group) return false; }
      if (box && !(r.lat >= box.s && r.lat <= box.n && (box.w <= box.e ? (r.lon >= box.w && r.lon <= box.e) : (r.lon >= box.w || r.lon <= box.e)))) return false;
      if (words.length) { const t = r._n || (r._n = norm(r.name + ' ' + r.desc + ' ' + r.folder)); for (const w of words) if (!t.includes(w)) return false; }
      return true;
    });
  }
  const _cmp = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare : (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const KIND_ORDER = { point: 0, line: 1, area: 2 };
  function sortRows(rows, key, dir) {
    const d = dir === 'desc' ? -1 : 1, num = key === 'lat' || key === 'lon' || key === 'n';
    const val = key === 'kind' ? r => KIND_ORDER[r.kind] : r => r[key];
    return rows.slice().sort((a, b) => {
      const x = val(a), y = val(b);
      const c = num || key === 'kind' ? (x - y) : _cmp(String(x || ''), String(y || ''));
      return (c || _cmp(a.name, b.name) || (a.id < b.id ? -1 : 1)) * (c ? d : 1);
    });
  }
  function rangeIds(rows, a, b) {
    const i = rows.findIndex(r => r.id === a), j = rows.findIndex(r => r.id === b);
    if (i < 0 || j < 0) return b != null && j >= 0 ? [b] : [];
    return rows.slice(Math.min(i, j), Math.max(i, j) + 1).map(r => r.id);
  }
  const live = (P, id) => { const f = P && P.features && P.features[id]; return f && !f.removed ? f : null; };
  function moveOps(P, ids, group) {
    const g = group || '';
    return ids.filter(id => { const f = live(P, id); return f && (f.group || '') !== g; }).map(id => ({ op: 'feature.set', feature: id, group: g }));
  }
  function colourOps(P, ids, color) {
    return ids.filter(id => { const f = live(P, id); return f && ((f.style && f.style.color) || '') !== (color || ''); })
      .map(id => { const f = live(P, id), style = Object.assign({}, f.style || {}); if (color) style.color = color; else delete style.color; return { op: 'feature.set', feature: id, style }; });
  }
  function removeOps(P, ids) { return ids.filter(id => live(P, id)).map(id => ({ op: 'feature.set', feature: id, removed: true })); }
  function twins(rows) {
    const by = new Map();
    rows.forEach(r => { const k = r.kind + '|' + norm(r.name).trim() + '|' + r.lat.toFixed(6) + '|' + r.lon.toFixed(6) + '|' + r.n; if (!by.has(k)) by.set(k, []); by.get(k).push(r.id); });
    const out = new Set();
    by.forEach(l => { if (l.length > 1) l.forEach(id => out.add(id)); });
    return out;
  }

  const api = { rowsOf, filterRows, sortRows, rangeIds, groupsUnder, moveOps, colourOps, removeOps, twins };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root._featTableCore = api;
})(typeof window !== 'undefined' ? window : null);
