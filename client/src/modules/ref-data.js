// ref-data.js — the reference map layers' data, without Cesium or the page (so node can test it):
// where each layer's features come from, how they are read, how they look, what their info card says,
// and how they become items for FLEX Field (export). The drawing on the map is ref-layers.js.
//
// The layers (Felipe's first batch of new map layers, Dec 2026):
//   mines    Mines (USGS): MRDS sites + the mine symbols of the USGS topo maps (USMIN): adits, shafts, prospects, pits
//   claims   Mining claims (BLM MLRS, active claims)
//   roads    Roads with names (OpenStreetMap vector tiles from OpenFreeMap, drawn in FLEX's own style)
//   mvum     Motor vehicle use (USFS MVUM roads and trails)
//   springs  Hot springs (NOAA NCEI thermal springs list)
//   fossils  Fossil sites (Paleobiology Database collections)
// Every address goes through FLEX's own server (/proxy, settings.js lists the hosts). Only the box of the map tile
// being drawn (or of the export area, when the export asks for it) is sent: nothing typed or stored.
//
// Every value that comes back is someone else's text: the info card escapes it (esc), links are https only.

export const TILE = 256;                 // the tile size Cesium is told (the canvas is drawn at SCALE x for sharp lines)
export const SCALE = 2;

// ── Web Mercator tiles ─────────────────────────────────────────────────────────
export function lonToX(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
export function latToY(lat, z) {
  const r = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
}
export function xToLon(x, z) { return x / Math.pow(2, z) * 360 - 180; }
export function yToLat(y, z) { const n = Math.PI - 2 * Math.PI * y / Math.pow(2, z); return 180 / Math.PI * Math.atan(Math.sinh(n)); }
/** [w, s, e, n] in degrees of tile x, y at z. */
export function tileBox(x, y, z) { return [xToLon(x, z), yToLat(y + 1, z), xToLon(x + 1, z), yToLat(y, z)]; }
/** The tiles at z that cover [w, s, e, n]: [[x, y], ...] (none past `cap`: then null). */
export function tilesFor(box, z, cap = 10000) {
  const n = Math.pow(2, z), cl = v => Math.max(0, Math.min(n - 1, v));
  const x0 = cl(Math.floor(lonToX(box[0], z))), x1 = cl(Math.floor(lonToX(box[2], z) - 1e-9));
  const y0 = cl(Math.floor(latToY(box[3], z))), y1 = cl(Math.floor(latToY(box[1], z) - 1e-9));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > cap) return null;
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
}

// ── Mapbox vector tiles (protobuf), only what FLEX reads ───────────────────────
// decodeMvt(bytes, ['transportation', ...]) → { <layer>: { extent, features: [{ type: 1|2|3, props, rings: [[[x, y], ...]] }] } }
// type 1 point, 2 line, 3 polygon; coordinates in tile units 0..extent. Feature ids are skipped.
export function decodeMvt(buf, want) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const wantSet = want ? new Set(want) : null;
  const out = {};
  let p = 0;
  function varint(end) {
    let v = 0, mul = 1, byte;
    do {
      if (p >= end) throw new Error('mvt: cut short');
      byte = b[p++];
      v += (byte & 0x7f) * mul; mul *= 128;
    } while (byte & 0x80);
    return v;
  }
  const zz = n => (n % 2 === 1 ? -(n + 1) / 2 : n / 2);
  function skip(wire, end) {
    if (wire === 0) varint(end);
    else if (wire === 1) p += 8;
    else if (wire === 2) { const l = varint(end); p += l; }
    else if (wire === 5) p += 4;
    else throw new Error('mvt: unknown wire type ' + wire);
    if (p > end) throw new Error('mvt: cut short');
  }
  const text = (s, e) => { let r = ''; try { r = new TextDecoder('utf-8').decode(b.subarray(s, e)); } catch (_) { for (let i = s; i < e; i++) r += String.fromCharCode(b[i]); } return r; };
  function value(end) {
    let v = null;
    while (p < end) {
      const key = varint(end), f = key >> 3, w = key & 7;
      if (f === 1 && w === 2) { const l = varint(end); v = text(p, p + l); p += l; }
      else if (f === 2 && w === 5) { v = new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true); p += 4; }
      else if (f === 3 && w === 1) { v = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true); p += 8; }
      else if ((f === 4 || f === 5) && w === 0) v = varint(end);
      else if (f === 6 && w === 0) v = zz(varint(end));
      else if (f === 7 && w === 0) v = !!varint(end);
      else skip(w, end);
    }
    return v;
  }
  function packed(end) { const l = varint(end), e = p + l, a = []; while (p < e) a.push(varint(e)); return a; }
  function geometry(cmds, type) {
    const rings = []; let cur = null, x = 0, y = 0, i = 0;
    while (i < cmds.length) {
      const c = cmds[i++], id = c & 7, n = c >> 3;
      if (id === 1 || id === 2) {
        for (let k = 0; k < n && i + 1 < cmds.length; k++) {
          x += zz(cmds[i++]); y += zz(cmds[i++]);
          if (id === 1) { cur = [[x, y]]; rings.push(cur); }
          else if (cur) cur.push([x, y]);
        }
      } else if (id === 7) { if (cur && cur.length && type === 3) cur.push([cur[0][0], cur[0][1]]); }
      else break;
    }
    return rings;
  }
  while (p < b.length) {
    const key = varint(b.length), f = key >> 3, w = key & 7;
    if (f !== 3 || w !== 2) { skip(w, b.length); continue; }
    const l = varint(b.length), end = p + l;
    // a layer: read name, keys, values first (features point into them), then the features
    let name = '', extent = 4096; const keys = [], vals = [], feats = [];
    while (p < end) {
      const k = varint(end), lf = k >> 3, lw = k & 7;
      if (lf === 1 && lw === 2) { const n = varint(end); name = text(p, p + n); p += n; }
      else if (lf === 3 && lw === 2) { const n = varint(end); keys.push(text(p, p + n)); p += n; }
      else if (lf === 4 && lw === 2) { const n = varint(end); const e = p + n; vals.push(value(e)); p = e; }
      else if (lf === 5 && lw === 0) extent = varint(end);
      else if (lf === 2 && lw === 2) { const n = varint(end); feats.push([p, p + n]); p += n; }
      else skip(lw, end);
    }
    p = end;
    if (wantSet && !wantSet.has(name)) continue;
    const layer = { extent, features: [] };
    for (const [fs, fe] of feats) {
      p = fs;
      let type = 0, tags = [], cmds = [];
      while (p < fe) {
        const k = varint(fe), ff = k >> 3, fw = k & 7;
        if (ff === 2 && fw === 2) tags = packed(fe);
        else if (ff === 3 && fw === 0) type = varint(fe);
        else if (ff === 4 && fw === 2) cmds = packed(fe);
        else skip(fw, fe);
      }
      const props = {};
      for (let t = 0; t + 1 < tags.length; t += 2) if (keys[tags[t]] !== undefined) props[keys[tags[t]]] = vals[tags[t + 1]];
      layer.features.push({ type, props, rings: geometry(cmds, type) });
    }
    p = end;
    out[name] = layer;
  }
  return out;
}

// ── Lines: simplify, join ─────────────────────────────────────────────────────
/** Douglas–Peucker on [[x, y], ...] with tolerance tol (same units). Keeps both ends. */
export function simplify(pts, tol) {
  if (pts.length <= 2 || !(tol > 0)) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]], t2 = tol * tol;
  while (stack.length) {
    const [a, c] = stack.pop();
    const [ax, ay] = pts[a], [cx, cy] = pts[c], dx = cx - ax, dy = cy - ay, L = dx * dx + dy * dy;
    let best = -1, bd = t2;
    for (let i = a + 1; i < c; i++) {
      const [px, py] = pts[i];
      let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py, d = ex * ex + ey * ey;
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, c]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Joins lines that share an end (same `key`): pieces of one road cut at tile edges become one. */
export function joinLines(lines, eps = 1e-7) {
  const k = p => Math.round(p[0] / eps) + ',' + Math.round(p[1] / eps);
  const groups = new Map();
  for (const l of lines) { if (!groups.has(l.key)) groups.set(l.key, []); groups.get(l.key).push(l.pts.slice()); }
  const out = [];
  for (const [key, ls] of groups) {
    const used = new Uint8Array(ls.length), ends = new Map();
    const add = (pt, i) => { const s = k(pt); if (!ends.has(s)) ends.set(s, []); ends.get(s).push(i); };
    ls.forEach((l, i) => { add(l[0], i); add(l[l.length - 1], i); });
    const take = pt => { const a = ends.get(k(pt)) || []; for (const i of a) if (!used[i]) { used[i] = 1; return i; } return -1; };
    for (let i = 0; i < ls.length; i++) {
      if (used[i]) continue;
      used[i] = 1; let line = ls[i];
      for (let j; (j = take(line[line.length - 1])) >= 0;) { const o = ls[j]; line = line.concat(k(o[0]) === k(line[line.length - 1]) ? o.slice(1) : o.slice().reverse().slice(1)); }
      for (let j; (j = take(line[0])) >= 0;) { const o = ls[j]; line = (k(o[o.length - 1]) === k(line[0]) ? o.slice(0, -1) : o.slice().reverse().slice(0, -1)).concat(line); }
      out.push({ key, pts: line });
    }
  }
  return out;
}

// ── Text that someone else wrote ───────────────────────────────────────────────
export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const clean = v => String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
/** https links only (http on a known government host is raised to https); anything else: ''. */
export function safeUrl(u) {
  u = clean(u);
  if (/^http:\/\/[a-z0-9.-]+\.(usgs|noaa|fs\.usda|blm)\.gov\//i.test(u)) u = 'https' + u.slice(4);
  return /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s"'<>]*)?$/i.test(u) ? u : '';
}
/** The info card's table: rows [[label, value], ...] (empty values left out), plus an optional link. */
export function infoHtml(rows, link, linkText) {
  const body = rows.filter(r => clean(r[1]) !== '').map(r => `<tr><th>${esc(r[0])}</th><td>${esc(clean(r[1]))}</td></tr>`).join('');
  const href = safeUrl(link);
  return `<table class="cesium-infoBox-defaultTable"><tbody>${body}</tbody></table>` +
    (href ? `<p><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(linkText || 'More')}</a></p>` : '');
}
/** The same rows as plain text, for a FLEX Field note. */
export function infoText(rows, link) {
  const t = rows.filter(r => clean(r[1]) !== '').map(r => `${r[0]}: ${clean(r[1])}`);
  const href = safeUrl(link); if (href) t.push(href);
  return t.join('\n');
}
const dateOf = ms => (typeof ms === 'number' && isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : clean(ms));

// ── ArcGIS feature queries ─────────────────────────────────────────────────────
/** A query on an ArcGIS layer for features in box [w, s, e, n]: GeoJSON in WGS84. */
export function arcgisQueryUrl(layerUrl, box, { fields = '*', where = '1=1', offset = 0, count = 2000, simplifyDeg = 0, extra = '' } = {}) {
  const q = new URLSearchParams({
    where, geometry: box.map(v => (+v).toFixed(7)).join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: Array.isArray(fields) ? fields.join(',') : fields,
    returnGeometry: 'true', outSR: '4326', geometryPrecision: '6', resultRecordCount: String(count), f: 'geojson',
  });
  if (offset) q.set('resultOffset', String(offset));
  if (simplifyDeg > 0) q.set('maxAllowableOffset', simplifyDeg.toPrecision(3));
  return layerUrl.replace(/\/+$/, '') + '/query?' + q.toString() + (extra ? '&' + extra : '');
}
/** GeoJSON features → [{ kind: 'point'|'line'|'area', props, parts: [[[lon, lat], ...], ...] }] (multi geometries split into parts). */
export function fromGeoJson(gj) {
  const out = [];
  for (const f of (gj && Array.isArray(gj.features) ? gj.features : [])) {
    const g = f && f.geometry; if (!g || !g.coordinates) continue;
    const props = f.properties || {};
    const good = c => Array.isArray(c) && c.length >= 2 && isFinite(c[0]) && isFinite(c[1]);
    const ring = r => (Array.isArray(r) ? r.filter(good).map(c => [+c[0], +c[1]]) : []);
    if (g.type === 'Point' && good(g.coordinates)) out.push({ kind: 'point', props, parts: [[[+g.coordinates[0], +g.coordinates[1]]]] });
    else if (g.type === 'MultiPoint') g.coordinates.filter(good).forEach(c => out.push({ kind: 'point', props, parts: [[[+c[0], +c[1]]]] }));
    else if (g.type === 'LineString') out.push({ kind: 'line', props, parts: [ring(g.coordinates)] });
    else if (g.type === 'MultiLineString') out.push({ kind: 'line', props, parts: g.coordinates.map(ring).filter(r => r.length >= 2) });
    else if (g.type === 'Polygon') out.push({ kind: 'area', props, parts: g.coordinates.map(ring).filter(r => r.length >= 3) });
    else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) out.push({ kind: 'area', props, parts: poly.map(ring).filter(r => r.length >= 3) });
  }
  return out.filter(f => f.parts.length && f.parts[0].length);
}

// ── The layers ─────────────────────────────────────────────────────────────────
// Each: key, name (the Map pane's), short (the export's folder), minZoom (nothing drawn below), dataZoom (tiles past
// it reuse this level's data), credit, sources: [{ id, url (an ArcGIS layer) | kind: 'pbdb' | 'mvt', fields, ... }],
// style(f, z) → { ... } how one feature is drawn, info(f) → { title, rows, link, linkText }, field(f) → FLEX Field look.
const C = { accent: '#ff6b3d', amber: '#ffb020', warn: '#ffd166', ok: '#6fcf97', blue: '#4fa3ff', sky: '#4fc3f7', grey: '#969cab', sand: '#c9c3b4' };

// Mines: USGS publishes the same data at more than one address, and one is often down: each is tried in turn,
// and the one that answered is used from then on (ref-layers.js arcgisGet).
const MRDS = ['https://energy.usgs.gov/arcgis/rest/services/MRData/Mineral_Resource_Data_System/FeatureServer/3',
  'https://energy.usgs.gov/arcgis/rest/services/MRData/Mineral_Resource_Data_System/MapServer/3',
  'https://energy.usgs.gov/arcgis/rest/services/Hosted/Mineral_Resource_Data_System/FeatureServer/0'];
const USMIN = ['https://energy.usgs.gov/arcgis/rest/services/Hosted/USMin_Prospect_and_mine_related_map_features/FeatureServer/17',
  'https://energy.usgs.gov/arcgis/rest/services/Hosted/USMin_Symbols/FeatureServer/0'];
const CLAIMS = 'https://nlsdbpubgis.blm.gov/arcgis/rest/services/Mining_Claims/MiningClaims/MapServer/1';
const MVUM_ROADS = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer/1';
const MVUM_TRAILS = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer/2';
const SPRINGS = 'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/hot_springs/FeatureServer/0';
export const PBDB = 'https://paleobiodb.org/data1.2/colls/list.json';
export const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';

/** The USGS topo-map mine symbol group of a USMIN ftr_type. */
export function mineGroup(t) {
  t = clean(t).toLowerCase();
  if (!t) return 'mine';
  if (/adit|tunnel|portal|entry|drift|incline/.test(t)) return 'adit';
  if (/shaft/.test(t)) return 'shaft';
  if (/prospect/.test(t)) return 'prospect';
  if (/tailing|dump|slag|pile|pond|waste|spoil|heap|mill/.test(t)) return 'dump';
  if (/pit|quarry|borrow/.test(t)) return 'pit';
  return 'mine';
}
const MINE_GROUPS = {
  adit:     { label: 'Adit',              colour: C.accent, glyph: 'arch',    field: 'triangle' },
  shaft:    { label: 'Shaft',             colour: C.accent, glyph: 'square',  field: 'square' },
  prospect: { label: 'Prospect pit',      colour: C.warn,   glyph: 'x',       field: 'cross' },
  pit:      { label: 'Pit or quarry',     colour: C.amber,  glyph: 'picks',   field: 'diamond' },
  mine:     { label: 'Mine',              colour: C.amber,  glyph: 'picks',   field: 'diamond' },
  dump:     { label: 'Dump, tailings',    colour: C.grey,   glyph: 'hollow',  field: 'square' },
};
function mrdsColour(s) {
  s = clean(s).toLowerCase();
  return s === 'producer' ? C.accent : /past/.test(s) ? C.amber : /prospect/.test(s) ? C.warn : /occurrence/.test(s) ? C.sand : C.grey;
}

// MVUM symbol codes (the service's own renderer): what each one means, and how FLEX draws it
export const MVUM_SYMBOLS = {
  1: ['Road open to all vehicles', false], 2: ['Road open to all vehicles', true],
  3: ['Road open to highway-legal vehicles only', false], 4: ['Road open to highway-legal vehicles only', true],
  5: ['Trail open to all vehicles', false], 6: ['Trail open to all vehicles', true],
  7: ['Trail open to vehicles 50" or less wide', false], 8: ['Trail open to vehicles 50" or less wide', true],
  9: ['Trail open to motorcycles', false], 10: ['Trail open to motorcycles', true],
  11: ['Special designation', false], 12: ['Special designation', true],
  16: ['Trail open to wheeled vehicles under 50" wide', false], 17: ['Trail open to wheeled vehicles under 50" wide', true],
};
function mvumLook(sym) {
  const s = +sym;
  const colour = s <= 2 ? C.ok : s <= 4 ? C.blue : s <= 6 ? C.ok : s <= 8 || s >= 16 ? '#c58cff' : s <= 10 ? '#ff8ad8' : C.warn;
  const trail = s >= 5 && s !== 11 && s !== 12 ? true : false;
  const seasonal = !!(MVUM_SYMBOLS[s] && MVUM_SYMBOLS[s][1]);
  return { colour, trail, seasonal };
}
const MVUM_VEHICLES = [
  ['passengervehicle', 'Passenger vehicles'], ['highclearancevehicle', 'High-clearance vehicles'], ['truck', 'Trucks'],
  ['fourwd_gt50inches', '4WD over 50"'], ['twowd_gt50inches', '2WD over 50"'], ['other_ohv_gt50inches', 'Other OHV over 50"'],
  ['atv', 'ATVs'], ['other_ohv_lt50inches', 'Other OHV under 50"'], ['motorcycle', 'Motorcycles'], ['otherwheeled_ohv', 'Other wheeled OHV'],
  ['e_bike_class1', 'E-bikes class 1'], ['e_bike_class2', 'E-bikes class 2'], ['e_bike_class3', 'E-bikes class 3'],
];

// OpenMapTiles road classes, lowest first: [fill, width px, dash, from zoom]
export const ROAD_CLASSES = {
  path:      ['#cdbb9f', 1.0, [2, 3], 13],
  track:     ['#d9a066', 1.3, [5, 3], 12],
  service:   ['#bdb9b0', 1.0, null, 14],
  minor:     ['#d6d3cc', 1.5, null, 12],
  tertiary:  ['#e9e6dc', 1.9, null, 11],
  secondary: ['#f1e3b0', 2.3, null, 9],
  primary:   ['#ffd166', 2.7, null, 8],
  trunk:     ['#ffb36b', 3.0, null, 7],
  motorway:  ['#ffb36b', 3.2, null, 6],
};
export const ROAD_ORDER = Object.keys(ROAD_CLASSES);
export const roadClass = c => (ROAD_CLASSES[c] ? c : (c === 'busway' || c === 'raceway' ? 'minor' : null));

export const LAYERS = [
  {
    key: 'mines', name: 'Mines (USGS)', short: 'Mines', minZoom: 10, dataZoom: 12,
    credit: 'Mines: U.S. Geological Survey (MRDS, USMIN)',
    sources: [
      // (no '*' for MRDS: its MRData layer carries each record's whole JSON, up to 60 kB a site)
      { id: 'mrds', urls: MRDS, fields: ['site_name', 'dep_id', 'dev_stat', 'code_list'] },
      { id: 'usmin', urls: USMIN, fields: ['ftr_type', 'ftr_name', 'topo_name', 'topo_date', 'topo_scale', 'remarks'], anyFields: true },
    ],
    style(f) {
      if (f.src === 'usmin') { const g = MINE_GROUPS[mineGroup(f.props.ftr_type)]; return { glyph: g.glyph, colour: g.colour, size: 9 }; }
      return { glyph: 'picks', colour: mrdsColour(f.props.dev_stat), size: 9, ring: true };
    },
    info(f) {
      const p = f.props;
      if (f.src === 'usmin') {
        return { title: clean(p.ftr_name) || clean(p.ftr_type) || 'Mine feature', rows: [
          ['Type', p.ftr_type], ['Name', p.ftr_name], ['Topo map', [clean(p.topo_name), clean(p.topo_date), p.topo_scale ? '1:' + clean(p.topo_scale) : ''].filter(Boolean).join(', ')],
          ['Remarks', p.remarks], ['Source', 'USGS USMIN (mine symbols from the USGS topographic maps)']] };
      }
      return { title: clean(p.site_name) || 'Mine site', rows: [
        ['Name', p.site_name], ['Status', p.dev_stat], ['Commodities', p.code_list], ['MRDS id', p.dep_id], ['Source', 'USGS Mineral Resources Data System']],
        link: p.url || (/^\d+$/.test(clean(p.dep_id)) ? 'https://mrdata.usgs.gov/mrds/show-mrds.php?dep_id=' + clean(p.dep_id) : ''), linkText: 'MRDS record' };
    },
    field(f) {
      if (f.src === 'usmin') { const g = MINE_GROUPS[mineGroup(f.props.ftr_type)]; return { colour: g.colour, symbol: g.field }; }
      return { colour: mrdsColour(f.props.dev_stat), symbol: 'diamond' };
    },
  },
  {
    key: 'claims', name: 'Mining claims (BLM)', short: 'Mining claims', minZoom: 11, dataZoom: 13,
    credit: 'Mining claims: U.S. Bureau of Land Management (MLRS)',
    // all fields: BLM's server times out on a query that names its fields (seen 2026-12-21), and answers '*' at once
    sources: [{ id: 'claims', urls: [CLAIMS], fields: '*', simplify: true }],
    style() { return { stroke: C.warn, width: 1.2, fill: 'rgba(255,209,102,0.10)', label: 14 }; },
    labelOf: f => clean(f.props.CSE_NAME),
    info(f) {
      const p = f.props;
      return { title: clean(p.CSE_NAME) || 'Mining claim', rows: [
        ['Claim', p.CSE_NAME], ['Serial number', p.CSE_NR], ['Status', p.CSE_DISP], ['Type', p.CSE_TYPE_NR],
        ['Located', p.LOC_DT ? dateOf(p.LOC_DT) : ''], ['Acres', p.RCRD_ACRS], ['State', p.ADMIN_STATE], ['Source', 'BLM Mineral & Land Records System (active claims)']] };
    },
    field() { return { colour: C.warn, width: 2, opacity: 0.9 }; },
  },
  {
    key: 'roads', name: 'Roads with names (OSM)', short: 'Roads', minZoom: 6, dataZoom: 14,
    credit: '© OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors (ODbL)',
    sources: [{ id: 'osm', kind: 'mvt' }],
    info(f) {
      const p = f.props;
      return { title: clean(p.name) || clean(p.ref) || 'Road', rows: [['Name', p.name], ['Number', p.ref], ['Kind', [clean(p.class), clean(p.subclass)].filter((v, i, a) => v && a.indexOf(v) === i).join(', ')],
        ['Surface', p.surface], ['Source', 'OpenStreetMap']] };
    },
    field(f) { const c = ROAD_CLASSES[roadClass(f.props.class)] || ROAD_CLASSES.minor; return { colour: c[0], width: Math.max(1, Math.round(c[1])), opacity: 1 }; },
  },
  {
    key: 'mvum', name: 'Motor vehicle use (USFS MVUM)', short: 'Motor vehicle use', minZoom: 9, dataZoom: 12,
    credit: 'Motor vehicle use maps: USDA Forest Service',
    // all fields: roads and trails differ, and the dates fields are not named like the vehicle ones
    sources: ['roads', 'trails'].map(id => ({ id: 'mvum-' + id, urls: [id === 'roads' ? MVUM_ROADS : MVUM_TRAILS], simplify: true, fields: '*' })),
    style(f) { const l = mvumLook(f.props.symbol); return { stroke: l.colour, width: l.trail ? 1.6 : 2.2, dash: l.trail ? [6, 3] : null, seasonal: l.seasonal, casing: true }; },
    labelOf: f => clean(f.props.name) || clean(f.props.id),
    info(f) {
      const p = f.props, sym = MVUM_SYMBOLS[+p.symbol];
      const open = MVUM_VEHICLES.filter(([k]) => clean(p[k]).toLowerCase() === 'open')
        .map(([k, label]) => { const d = mvumDates(p, k); return label + (d ? ' (' + d + ')' : ''); });
      return { title: clean(p.name) || clean(p.id) || 'Forest road or trail', rows: [
        ['Name', p.name], ['Number', p.id], ['Rule', sym ? sym[0] + (sym[1] ? ', seasonal' : ', all year') : ''], ['Season', p.seasonal],
        ['Open to', open.join('; ')], ['Surface', p.surfacetype], ['Maintenance level', p.operationalmaintlevel],
        ['Forest', [clean(p.forestname), clean(p.districtname)].filter(Boolean).join(', ')],
        ['Source', 'USFS Motor Vehicle Use Map: the printed MVUM is the legal record']] };
    },
    field(f) { const l = mvumLook(f.props.symbol); return { colour: l.colour, width: l.trail ? 2 : 3, opacity: l.seasonal ? 0.7 : 1 }; },
  },
  {
    key: 'springs', name: 'Hot springs (NOAA)', short: 'Hot springs', minZoom: 4, dataZoom: 4,
    credit: 'Thermal springs: NOAA National Centers for Environmental Information',
    sources: [{ id: 'springs', urls: [SPRINGS], fields: ['SPRING_NAME', 'TEMP_F', 'TEMP_C', 'TEMP_CAT', 'STATE_CODE', 'QUADRANGLE'], whole: true }],
    style(f) { return { glyph: 'drop', colour: springColour(f.props.TEMP_C), size: 9, label: 11 }; },
    labelOf: f => clean(f.props.SPRING_NAME),
    info(f) {
      const p = f.props, tc = num(p.TEMP_C), tf = num(p.TEMP_F);
      return { title: clean(p.SPRING_NAME) || 'Thermal spring', rows: [
        ['Name', p.SPRING_NAME], ['Temperature', [tc != null ? tc + ' °C' : '', tf != null ? tf + ' °F' : ''].filter(Boolean).join(' / ')],
        ['State', p.STATE_CODE], ['Quadrangle', p.QUADRANGLE], ['Source', 'NOAA NCEI thermal springs list (1980): access may be private']] };
    },
    field(f) { return { colour: springColour(f.props.TEMP_C), symbol: 'dot' }; },
  },
  {
    key: 'fossils', name: 'Fossil sites (PBDB)', short: 'Fossil sites', minZoom: 7, dataZoom: 10,
    credit: 'Fossil sites: The Paleobiology Database (CC BY 4.0)',
    sources: [{ id: 'pbdb', kind: 'pbdb' }],
    style() { return { glyph: 'diamond', colour: '#c9a46b', size: 8 }; },
    info(f) {
      const p = f.props, ages = [clean(p.early_interval), clean(p.late_interval)].filter((v, i, a) => v && a.indexOf(v) === i).join(' to ');
      const ma = num(p.max_ma) != null ? `${num(p.max_ma)}–${num(p.min_ma)} Ma` : '';
      return { title: clean(p.collection_name) || 'Fossil collection', rows: [
        ['Collection', p.collection_name], ['Age', [ages, ma].filter(Boolean).join(', ')], ['Fossils listed', p.n_occs],
        ['Formation', p.formation], ['Source', 'Paleobiology Database']],
        link: /^\d+$/.test(String(p.collection_no)) ? 'https://paleobiodb.org/classic/basicCollectionSearch?collection_no=' + p.collection_no : '', linkText: 'PBDB collection' };
    },
    field() { return { colour: '#c9a46b', symbol: 'star' }; },
  },
];
export const LAYER_BY_KEY = Object.fromEntries(LAYERS.map(l => [l.key, l]));
export const LAYER_BY_NAME = Object.fromEntries(LAYERS.map(l => [l.name, l]));
/** When a vehicle class may use an MVUM road or trail: '<class>_datesopen', or the shorter name the service uses
 *  for some ('fourwd_gt50inches' → 'fourwd_gt50_datesopen'); e-bikes: '<class>_dur'. */
export function mvumDates(p, k) {
  for (const n of [k + '_datesopen', k.replace(/inches$/, '') + '_datesopen', k + '_dur']) if (clean(p[n])) return clean(p[n]);
  return '';
}
function num(v) { const n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? Math.round(n * 10) / 10 : null; }
function springColour(tc) { const t = num(tc); return t == null ? C.sky : t >= 50 ? C.accent : t >= 37 ? C.amber : C.sky; }

/** PBDB collections in box [w, s, e, n]. */
export function pbdbUrl(box, limit = 2000) {
  const q = new URLSearchParams({ lngmin: box[0].toFixed(5), lngmax: box[2].toFixed(5), latmin: box[1].toFixed(5), latmax: box[3].toFixed(5),
    show: 'loc,strat', vocab: 'pbdb', limit: String(limit) });
  return PBDB + '?' + q.toString();
}
/** PBDB's answer → features like fromGeoJson's. */
export function fromPbdb(j) {
  const recs = j && Array.isArray(j.records) ? j.records : [];
  return recs.filter(r => r && isFinite(+r.lng) && isFinite(+r.lat) && r.lng !== '' && r.lat !== '')
    .map(r => ({ kind: 'point', props: r, parts: [[[+r.lng, +r.lat]]] }));
}
/** Road features of one OpenMapTiles vector tile (z/x/y) → lines in lon/lat with their class and name.
 *  `transportation` gives the lines and class; `transportation_name` the named lines (drawn names come from there). */
export function roadsFromMvt(tile, z, x, y) {
  const lines = [], names = [];
  const conv = (lay, rings) => rings.map(r => r.map(([px, py]) => [xToLon(x + px / lay.extent, z), yToLat(y + py / lay.extent, z)]));
  const n = tile.transportation_name;
  // the named lines, and a grid of their segments (tile units) to tell which plain lines they cover
  const G = 64, grid = new Map(), cellOf = (gx, gy) => gx + ',' + gy;
  if (n) for (const f of n.features) {
    if (f.type !== 2) continue;
    const cls = roadClass(f.props.class); if (!cls) continue;
    const name = clean(f.props.name_en || f.props.name || f.props['name:latin'] || f.props.ref);
    if (!name) continue;
    names.push({ kind: 'line', props: Object.assign({}, f.props, { name: clean(f.props.name || name) }), cls, label: name, parts: conv(n, f.rings) });
    const k = n.extent === 4096 ? 1 : 4096 / n.extent;
    for (const r of f.rings) for (let i = 1; i < r.length; i++) {
      const a = [r[i - 1][0] * k, r[i - 1][1] * k], b = [r[i][0] * k, r[i][1] * k];
      const gx0 = Math.floor(Math.min(a[0], b[0]) / G), gx1 = Math.floor(Math.max(a[0], b[0]) / G);
      const gy0 = Math.floor(Math.min(a[1], b[1]) / G), gy1 = Math.floor(Math.max(a[1], b[1]) / G);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) { const c = cellOf(gx, gy); if (!grid.has(c)) grid.set(c, []); grid.get(c).push([a, b]); }
    }
  }
  const near = (p, tol) => {
    const segs = [], cx = Math.floor(p[0] / G), cy = Math.floor(p[1] / G);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) { const c = grid.get(cellOf(gx, gy)); if (c) segs.push(...c); }
    for (const [a, b] of segs) {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1];
      if (ex * ex + ey * ey <= tol * tol) return true;
    }
    return false;
  };
  const t = tile.transportation;
  if (t) for (const f of t.features) {
    if (f.type !== 2) continue;
    const cls = roadClass(f.props.class); if (!cls) continue;
    if (f.props.brunnel === 'tunnel' && cls !== 'motorway') continue;
    const k = t.extent === 4096 ? 1 : 4096 / t.extent;
    // covered by a named line: its middle point (and both ends) lie on one
    const named = grid.size > 0 && f.rings.every(r => {
      if (r.length < 2) return true;
      const m = Math.floor(r.length / 2), mid = r.length % 2 ? r[m] : [(r[m - 1][0] + r[m][0]) / 2, (r[m - 1][1] + r[m][1]) / 2];
      return [r[0], mid, r[r.length - 1]].every(p => near([p[0] * k, p[1] * k], 3));
    });
    lines.push({ kind: 'line', props: f.props, cls, named, parts: conv(t, f.rings) });
  }
  return { lines, names };
}

// ── FLEX Field: features of the reference layers inside an export area ───────
/** Items for features.json (viewer_inline.clean_features): one folder per layer under "Map layers".
 *  feats: { <layerKey>: [feature] }; keep(kind, lonlat) → whether it belongs to the area. → { folders, items, positions } */
export function fieldItems(feats, keep = () => true, { maxItems = 20000, maxPositions = 400000, layers = LAYERS } = {}) {
  const folders = [], items = []; let positions = 0, cut = 0;
  const root = { id: 'ref:', name: 'Map layers', parent: '' };
  for (const L of layers) {
    const list = feats[L.key]; if (!list || !list.length) continue;
    const fid = 'ref:' + L.key.replace(/[^A-Za-z0-9_-]/g, '-'); let n = 0;
    for (const f of list) {
      const look = L.field(f);
      const inf = L.info(f);
      const name = (L.key === 'roads' ? clean(f.props.name) || clean(f.props.ref) : inf.title).slice(0, 120);
      const note = infoText(inf.rows, inf.link).slice(0, 4000);
      const kind = f.kind;
      for (const part of f.parts) {
        const ll = (kind === 'point' ? part.slice(0, 1) : part).map(c => [+(+c[0]).toFixed(6), +(+c[1]).toFixed(6)]);
        if (ll.length < (kind === 'point' ? 1 : kind === 'line' ? 2 : 3) || !keep(kind, ll)) continue;
        if (items.length >= maxItems || positions + ll.length > maxPositions) { cut++; continue; }
        positions += ll.length;
        const it = { id: `${fid}:${items.length}`, kind, name, folder: fid, colour: look.colour || '#ffb020' };
        if (kind === 'point') it.symbol = look.symbol || 'dot'; else { it.width = look.width || 2; it.opacity = look.opacity == null ? 1 : look.opacity; }
        if (L.key === 'roads' && !name) it.label = false;
        if (note) it.note = note;
        it.lonlat = ll;
        items.push(it); n++;
      }
    }
    if (n) folders.push({ id: fid, name: L.short, parent: root.id });
  }
  if (folders.length) folders.unshift(root);
  return { folders, items, positions, cut };
}

// ── Your own ArcGIS feature layer (custom-layers.js, kind 'features') ───────────
/** The name shown for a feature of a layer FLEX knows nothing about: its name-like field, if it has one. */
export function guessName(props) {
  const ks = Object.keys(props || {});
  const k = ks.find(x => /^(name|title|label)$/i.test(x)) || ks.find(x => /(^|_)name$/i.test(x)) || ks.find(x => /name|title/i.test(x) && typeof props[x] === 'string');
  return k ? clean(props[k]).slice(0, 80) : '';
}
/** A layer description like LAYERS' for { id, name, url }: asked straight from its server (direct), all fields. */
export function customLayer(entry) {
  const name = clean(entry.name) || 'Layer', colour = C.amber;
  return {
    key: 'c:' + entry.id, name, short: name.slice(0, 60), minZoom: 8, dataZoom: 12, custom: true,
    credit: (() => { try { return new URL(entry.url).hostname; } catch (_) { return ''; } })(),
    sources: [{ id: 'c:' + entry.id, urls: [entry.url.split('?')[0]], query: entry.url.split('?')[1] || '', fields: '*', simplify: true, direct: true }],
    style(f) { return f.kind === 'point' ? { glyph: 'dot', colour, size: 8, label: 13 } : f.kind === 'line' ? { stroke: colour, width: 2, casing: true } : { stroke: colour, width: 1.4, fill: 'rgba(255,176,32,0.10)', label: 13 }; },
    labelOf: f => guessName(f.props),
    info(f) {
      const rows = Object.keys(f.props || {}).filter(k => !/^(objectid|fid|shape|shape__(area|length)|globalid)$/i.test(k)).slice(0, 30).map(k => [k, f.props[k]]);
      rows.push(['Source', name]);
      return { title: guessName(f.props) || name, rows };
    },
    field() { return { colour, symbol: 'dot', width: 2, opacity: 1 }; },
  };
}
