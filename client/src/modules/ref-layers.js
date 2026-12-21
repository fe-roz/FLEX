// ref-layers.js — the reference map layers on the globe: mines, mining claims, roads with names, motor vehicle use,
// hot springs, fossil sites (what each one is and where it comes from: ref-data.js).
//
// Each is an ordinary imagery layer of the Map pane (layers.js catalog, group 'Reference'): its switch, opacity slider,
// order and the On screen pill work as for any other. Its tiles are drawn here on a canvas, in FLEX's own look, from
// the features the provider sends for the tile's box; a click on the map shows the nearest feature's card (Cesium's
// info box: pickFeatures). Below a layer's minZoom nothing is fetched or drawn; the Map pane row says "zoom in".
//
// window._refLayers = { LAYERS, collect(keys, box, keep, say), status(name) }   collect: the export (export-ui.js)
// Data goes through FLEX's server (/proxy?url=...; settings.js lists the hosts).
import {
  TILE, SCALE, LAYERS, LAYER_BY_KEY, ROAD_CLASSES, ROAD_ORDER, lonToX, latToY, tileBox, tilesFor,
  decodeMvt, arcgisQueryUrl, fromGeoJson, pbdbUrl, fromPbdb, roadsFromMvt, OFM_TILEJSON, infoHtml, simplify, joinLines, fieldItems, customLayer,
} from './ref-data.js';

const W = typeof window !== 'undefined' ? window : globalThis;
const PX = TILE * SCALE;
const proxied = u => '/proxy?url=' + encodeURIComponent(u);

// ── Fetching: a few at a time, each answer kept for a while ───────────────────
const MAX_AT_ONCE = 6, CACHE_MAX = 600;
let running = 0; const waiting = [];
function slot() { return new Promise(r => { if (running < MAX_AT_ONCE) { running++; r(); } else waiting.push(r); }); }
function free() { const n = waiting.shift(); if (n) n(); else running--; }
async function get(url, kind = 'json', direct = false) {
  await slot();
  try {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 30000) : null;
    let r;
    try { r = await fetch(direct ? url : proxied(url) /* direct: your own layer, asked at its own server */, ctl ? { signal: ctl.signal } : {}); } finally { if (t) clearTimeout(t); }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (kind === 'buf') return new Uint8Array(await r.arrayBuffer());
    const j = await r.json();
    if (j && j.error) throw new Error(String((j.error && j.error.message) || j.error).slice(0, 120));
    return j;
  } finally { free(); }
}
const cache = new Map();          // key → Promise<{ feats, names?, partial }>
function remember(key, make) {
  if (cache.has(key)) { const p = cache.get(key); cache.delete(key); cache.set(key, p); return p; }
  const p = make().catch(e => { cache.delete(key); throw e; });
  cache.set(key, p);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return p;
}

let tileTemplate = null;
async function osmTemplate() {
  if (!tileTemplate) tileTemplate = get(OFM_TILEJSON).then(j => {
    const t = j && Array.isArray(j.tiles) && j.tiles[0];
    if (!t || !/^https:\/\/tiles\.openfreemap\.org\//.test(t)) throw new Error('no tile address in the OpenFreeMap answer');
    return t;
  }).catch(e => { tileTemplate = null; throw e; });
  return tileTemplate;
}
const roadTile = (z, x, y) => remember(`osm/${z}/${x}/${y}`, async () => {
  const t = await osmTemplate();
  const buf = await get(t.replace('{z}', z).replace('{x}', x).replace('{y}', y), 'buf');
  return roadsFromMvt(decodeMvt(buf, ['transportation', 'transportation_name']), z, x, y);
});

/** An ArcGIS query on a source: its addresses in turn (from the one that last answered), each with its field list
 *  and, for a source marked anyFields, once more with all fields (a copy of the data can name its fields otherwise).
 *  The address and fields that answered are kept for the next query. Throws the first error when none answers. */
const working = new Map();         // source id → { url, fields }
async function arcgisGet(src, box, opts = {}) {
  const w = working.get(src.id), tries = w ? [w] : [];
  for (const url of src.urls) {
    for (const fields of src.anyFields && src.fields !== '*' ? [src.fields, '*'] : [src.fields]) {
      if (!w || w.url !== url || w.fields !== fields) tries.push({ url, fields });
    }
  }
  let first = null;
  for (const t of tries) {
    try {
      const j = await get(arcgisQueryUrl(t.url, box, Object.assign({}, opts, { fields: t.fields, extra: src.query || '' })), 'json', !!src.direct);
      if (!j || !Array.isArray(j.features)) throw new Error('no features in the answer');
      working.set(src.id, t);
      return j;
    } catch (e) { if (!first) first = e; if (t === w) working.delete(src.id); }
  }
  throw first || new Error('no address');
}

const wholeSets = new Map();       // source id → Promise<features> (a small set fetched once: hot springs)
async function wholeSet(src) {
  if (!wholeSets.has(src.id)) wholeSets.set(src.id, (async () => {
    const all = [];
    for (let page = 0; page < 6; page++) {
      const j = await arcgisGet(src, [-180, -90, 180, 90], { offset: page * 2000 });
      const f = fromGeoJson(j); all.push(...f);
      if (f.length < 2000) break;
    }
    return all;
  })().catch(e => { wholeSets.delete(src.id); throw e; }));
  return wholeSets.get(src.id);
}
const inBox = (b, c) => c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3];

/** One source's features for a box (one page; partial: the service had more). */
async function sourceBox(src, box, z) {
  if (src.whole) return { feats: (await wholeSet(src)).filter(f => inBox(box, f.parts[0][0])), partial: false };
  if (src.kind === 'pbdb') { const j = await get(pbdbUrl(box, 2000)); const f = fromPbdb(j); return { feats: f, partial: f.length >= 2000 }; }
  const degPx = (box[2] - box[0]) / TILE;
  const j = await arcgisGet(src, box, { simplifyDeg: src.simplify ? degPx * 0.5 : 0 });
  const f = fromGeoJson(j);
  return { feats: f, partial: !!(j && (j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit))) };
}

/** The features to draw tile z/x/y of layer L: from the tile at L.dataZoom that holds it (or its own, nearer in). */
function tileData(L, z, x, y) {
  const dz = Math.min(z, L.dataZoom), sh = z - dz, dx = x >> sh, dy = y >> sh;
  if (L.key === 'roads') return roadTile(dz, dx, dy).then(r => ({ feats: r.lines, names: r.names, partial: false }));
  return remember(`${L.key}/${dz}/${dx}/${dy}`, async () => {
    const box = tileBox(dx, dy, dz), out = { feats: [], partial: false };
    const parts = await Promise.allSettled(L.sources.map(src => sourceBox(src, box, dz).then(r => { r.feats.forEach(f => { f.src = src.id; }); return r; })));
    const bad = parts.filter(p => p.status === 'rejected');
    if (bad.length === parts.length) throw bad[0].reason;
    for (const p of parts) if (p.status === 'fulfilled') { out.feats.push(...p.value.feats); out.partial = out.partial || p.value.partial; }
    if (bad.length) out.partial = true;
    return out;
  });
}

// ── Drawing ───────────────────────────────────────────────────────────────────
const DARK = '#111317', FONT = '"JetBrains Mono", ui-monospace, Consolas, monospace';
function newCanvas() {
  const c = document.createElement('canvas'); c.width = c.height = PX; return c;
}
let blank = null;
function blankCanvas() { if (!blank) { blank = document.createElement('canvas'); blank.width = blank.height = 1; } return blank; }

/** lon/lat → this tile's canvas pixels. */
const projector = (z, x, y) => c => [(lonToX(c[0], z) - x) * PX, (latToY(c[1], z) - y) * PX];

function path(ctx, pts, close) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  if (close) ctx.closePath();
}
function glyph(ctx, g, x, y, size, colour, ring) {
  const s = size * SCALE / 2, o = 1.4 * SCALE;
  ctx.save(); ctx.translate(x, y); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const both = (draw, w) => { ctx.strokeStyle = DARK; ctx.lineWidth = w + 2 * o; draw(); ctx.stroke(); ctx.strokeStyle = colour; ctx.lineWidth = w; draw(); ctx.stroke(); };
  const fillShape = draw => { draw(); ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = DARK; ctx.lineWidth = o; ctx.stroke(); };
  if (ring) { ctx.beginPath(); ctx.arc(0, 0, s * 1.35, 0, 2 * Math.PI); ctx.fillStyle = 'rgba(17,19,23,0.55)'; ctx.fill(); }
  if (g === 'picks') {           // crossed picks: the map sign for a mine
    both(() => { ctx.beginPath(); ctx.moveTo(-s, -s); ctx.lineTo(s, s); ctx.moveTo(s, -s); ctx.lineTo(-s, s);
      ctx.moveTo(-s * 1.1, -s * 0.35); ctx.lineTo(-s * 0.35, -s * 1.1); ctx.moveTo(s * 1.1, -s * 0.35); ctx.lineTo(s * 0.35, -s * 1.1); }, 1.6 * SCALE);
  } else if (g === 'arch') {     // an adit: a tunnel mouth
    fillShape(() => { ctx.beginPath(); ctx.moveTo(-s, s * 0.8); ctx.lineTo(-s, 0); ctx.arc(0, 0, s, Math.PI, 0); ctx.lineTo(s, s * 0.8); ctx.closePath(); });
    ctx.beginPath(); ctx.moveTo(-s * 0.45, s * 0.8); ctx.lineTo(-s * 0.45, 0); ctx.arc(0, 0, s * 0.45, Math.PI, 0); ctx.lineTo(s * 0.45, s * 0.8); ctx.closePath(); ctx.fillStyle = DARK; ctx.fill();
  } else if (g === 'square') fillShape(() => { ctx.beginPath(); ctx.rect(-s * 0.8, -s * 0.8, s * 1.6, s * 1.6); });
  else if (g === 'hollow') both(() => { ctx.beginPath(); ctx.rect(-s * 0.6, -s * 0.6, s * 1.2, s * 1.2); }, 1.3 * SCALE);
  else if (g === 'x') both(() => { ctx.beginPath(); ctx.moveTo(-s * 0.8, -s * 0.8); ctx.lineTo(s * 0.8, s * 0.8); ctx.moveTo(s * 0.8, -s * 0.8); ctx.lineTo(-s * 0.8, s * 0.8); }, 1.7 * SCALE);
  else if (g === 'diamond') fillShape(() => { ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.8, 0); ctx.lineTo(0, s); ctx.lineTo(-s * 0.8, 0); ctx.closePath(); });
  else fillShape(() => { ctx.beginPath(); ctx.arc(0, 0, s * 0.8, 0, 2 * Math.PI); });       // 'drop': a dot
  ctx.restore();
}
function text(ctx, t, x, y, px, colour, align = 'left') {
  ctx.font = `600 ${px * SCALE}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(17,19,23,0.9)'; ctx.lineWidth = 3 * SCALE; ctx.strokeText(t, x, y);
  ctx.fillStyle = colour; ctx.fillText(t, x, y);
}
const overlaps = (boxes, b) => boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);

/** A name along a line (canvas px): at the middle of the longest stretch it fits on, kept upright, whole inside the tile. */
function labelAlong(ctx, pts, t, px, colour, boxes) {
  ctx.font = `600 ${px * SCALE}px ${FONT}`;
  const w = ctx.measureText(t).width, h = px * SCALE;
  let total = 0; const acc = [0];
  for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); acc.push(total); }
  if (total < w * 1.15) return false;
  const at = d => { let i = 1; while (i < acc.length - 1 && acc[i] < d) i++; const s = acc[i] - acc[i - 1] || 1, k = (d - acc[i - 1]) / s; return [pts[i - 1][0] + k * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + k * (pts[i][1] - pts[i - 1][1])]; };
  const tries = [0.5, 0.3, 0.7];
  for (const f of tries) {
    const mid = total * f; if (mid - w / 2 < 0 || mid + w / 2 > total) continue;
    const a = at(mid - w / 2), b = at(mid + w / 2), c = at(mid);
    // too bendy: the middle is far off the chord
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    if (Math.hypot(c[0] - cx, c[1] - cy) > h * 0.6) continue;
    let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
    const ex = Math.abs(Math.cos(ang)) * w / 2 + Math.abs(Math.sin(ang)) * h / 2, ey = Math.abs(Math.sin(ang)) * w / 2 + Math.abs(Math.cos(ang)) * h / 2;
    const box = [c[0] - ex, c[1] - ey, c[0] + ex, c[1] + ey], m = 2 * SCALE;
    if (box[0] < m || box[1] < m || box[2] > PX - m || box[3] > PX - m || overlaps(boxes, box)) continue;
    ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(ang); text(ctx, t, 0, 0, px, colour, 'center'); ctx.restore();
    boxes.push(box);
    return true;
  }
  return false;
}

function drawRoads(ctx, data, z, P) {
  const zf = Math.max(0.55, Math.min(1.35, (z - 7) / 6));
  const shown = data.feats.filter(f => ROAD_CLASSES[f.cls][3] <= z);
  shown.sort((a, b) => ROAD_ORDER.indexOf(a.cls) - ROAD_ORDER.indexOf(b.cls));
  const lines = shown.map(f => ({ f, c: ROAD_CLASSES[f.cls], parts: f.parts.map(p => p.map(P)) }));
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const pass of [0, 1]) {
    for (const { c, parts } of lines) {
      const w = c[1] * zf * SCALE;
      ctx.setLineDash(pass && c[2] ? c[2].map(v => v * SCALE * zf * 1.4) : []);
      ctx.strokeStyle = pass ? c[0] : 'rgba(17,19,23,0.8)'; ctx.lineWidth = pass ? w : w + 2.2 * SCALE;
      for (const p of parts) { path(ctx, p); ctx.stroke(); }
    }
  }
  ctx.setLineDash([]);
  if (z < 12 || !data.names) return;
  const boxes = [], done = new Map();
  const named = data.names.filter(f => ROAD_CLASSES[f.cls][3] <= z).sort((a, b) => ROAD_ORDER.indexOf(b.cls) - ROAD_ORDER.indexOf(a.cls));
  for (const f of named) {
    const n = done.get(f.label) || 0; if (n >= 2) continue;
    const px = f.cls === 'path' || f.cls === 'track' || f.cls === 'service' ? 9.5 : 10.5;
    const colour = f.cls === 'track' || f.cls === 'path' ? '#f0d9b5' : '#f4f2ec';
    for (const p of f.parts) if (labelAlong(ctx, p.map(P), f.label, px, colour, boxes)) { done.set(f.label, n + 1); break; }
  }
}

function drawFeatures(ctx, L, data, z, P) {
  const boxes = [];
  const areas = data.feats.filter(f => f.kind === 'area'), lines = data.feats.filter(f => f.kind === 'line'), points = data.feats.filter(f => f.kind === 'point');
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const f of areas) {
    const st = L.style(f, z), rings = f.parts.map(r => r.map(P));
    ctx.beginPath(); rings.forEach(r => r.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))));
    ctx.fillStyle = st.fill; ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(17,19,23,0.7)'; ctx.lineWidth = (st.width + 1.6) * SCALE; rings.forEach(r => { path(ctx, r, true); ctx.stroke(); });
    ctx.strokeStyle = st.stroke; ctx.lineWidth = st.width * SCALE; rings.forEach(r => { path(ctx, r, true); ctx.stroke(); });
  }
  if (lines.length) {
    const drawn = lines.map(f => ({ f, st: L.style(f, z), parts: f.parts.map(p => p.map(P)) }));
    for (const { st, parts } of drawn) if (st.casing) { ctx.setLineDash([]); ctx.strokeStyle = 'rgba(17,19,23,0.8)'; ctx.lineWidth = (st.width + 2) * SCALE; parts.forEach(p => { path(ctx, p); ctx.stroke(); }); }
    for (const { st, parts } of drawn) {
      ctx.setLineDash(st.dash ? st.dash.map(v => v * SCALE) : []); ctx.strokeStyle = st.stroke; ctx.lineWidth = st.width * SCALE;
      parts.forEach(p => { path(ctx, p); ctx.stroke(); });
      if (st.seasonal) {            // seasonal: broken by dark ticks
        ctx.setLineDash([1.5 * SCALE, 4.5 * SCALE]); ctx.strokeStyle = DARK; ctx.lineWidth = st.width * SCALE * 0.7;
        parts.forEach(p => { path(ctx, p); ctx.stroke(); });
      }
    }
    ctx.setLineDash([]);
    if (z >= 13 && L.labelOf) for (const { f, st, parts } of drawn) {
      const t = L.labelOf(f); if (!t) continue;
      for (const p of parts) if (labelAlong(ctx, p, t, 9.5, st.stroke, boxes)) break;
    }
  }
  if (L.labelOf && areas.length) for (const f of areas) {
    const st = L.style(f, z); if (!st.label || z < st.label) continue;
    const t = L.labelOf(f); if (!t) continue;
    const r = f.parts[0].map(P); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    r.forEach(p => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    ctx.font = `600 ${9 * SCALE}px ${FONT}`; const w = ctx.measureText(t).width, h = 9 * SCALE;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    if (x1 - x0 < w * 1.1 || box[0] < 0 || box[1] < 0 || box[2] > PX || box[3] > PX || overlaps(boxes, box)) continue;
    text(ctx, t, cx, cy, 9, st.stroke, 'center'); boxes.push(box);
  }
  for (const f of points) {
    const st = L.style(f, z), [x, y] = P(f.parts[0][0]);
    if (x < -20 || y < -20 || x > PX + 20 || y > PX + 20) continue;
    glyph(ctx, st.glyph, x, y, st.size, st.colour, st.ring);
  }
  if (L.labelOf) for (const f of points) {
    const st = L.style(f, z); if (!st.label || z < st.label) continue;
    const t = L.labelOf(f); if (!t) continue;
    const [x, y] = P(f.parts[0][0]);
    ctx.font = `600 ${9.5 * SCALE}px ${FONT}`;
    const w = ctx.measureText(t).width, h = 9.5 * SCALE, bx = x + st.size * SCALE, box = [bx, y - h / 2, bx + w, y + h / 2];
    if (box[0] < 0 || box[1] < 0 || box[2] > PX || box[3] > PX || overlaps(boxes, box)) continue;
    text(ctx, t, bx, y, 9.5, '#eceef2'); boxes.push(box);
  }
}

// ── Picking ───────────────────────────────────────────────────────────────────
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}
function inRing(p, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (((r[i][1] > p[1]) !== (r[j][1] > p[1])) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
}
/** The feature under p (canvas px of tile z/x/y), nearest first: points within 12 px, lines within 7, else an area holding it. */
export function nearest(list, p, P, z) {
  let best = null, bd = Infinity;
  for (const f of list) {
    if (f.kind === 'point') { const d = Math.hypot(...P(f.parts[0][0]).map((v, i) => v - p[i])); if (d <= 12 * SCALE && d < bd) { bd = d; best = f; } }
  }
  if (best) return best;
  for (const f of list) {
    if (f.kind !== 'line') continue;
    for (const part of f.parts) { const q = part.map(P); for (let i = 1; i < q.length; i++) { const d = segDist(p, q[i - 1], q[i]); if (d <= 7 * SCALE && d < bd) { bd = d; best = f; } } }
  }
  if (best) return best;
  for (const f of list) if (f.kind === 'area' && f.parts.length && inRing(p, f.parts[0].map(P)) && !f.parts.slice(1).some(h => inRing(p, h.map(P)))) return f;
  return null;
}

// ── The imagery provider ──────────────────────────────────────────────────────
const statusOf = new Map();          // layer name → '' | 'zoom' | 'partial' | 'error: ...'
let rerender = null;
function setStatus(name, s) {
  if ((statusOf.get(name) || '') === s) return;
  statusOf.set(name, s);
  clearTimeout(rerender);
  rerender = setTimeout(() => { if (typeof W._renderLayerList === 'function' && !document.querySelector('#lp-layers-body input[type=range]:active')) W._renderLayerList(); }, 700);
}

export class RefTileProvider {
  constructor(Cesium, L) {
    this._C = Cesium; this._L = L;
    this.tilingScheme = new Cesium.WebMercatorTilingScheme();
    this.rectangle = this.tilingScheme.rectangle;
    this.tileWidth = TILE; this.tileHeight = TILE;
    this.minimumLevel = 0; this.maximumLevel = 21;
    this.tileDiscardPolicy = undefined;
    this.errorEvent = new Cesium.Event();
    this.credit = new Cesium.Credit(L.credit);
    this.hasAlphaChannel = true;
    this.proxy = undefined;
    this.ready = true; this.readyPromise = Promise.resolve(true);
    this._recent = [];                // the levels of the last requests (the "zoom in" hint)
  }
  getTileCredits() { return undefined; }
  _hint(level) {
    this._recent.push(level); if (this._recent.length > 40) this._recent.shift();
    if (Math.max(...this._recent) < this._L.minZoom) setStatus(this._L.name, 'zoom');
    else if (statusOf.get(this._L.name) === 'zoom') setStatus(this._L.name, '');
  }
  requestImage(x, y, level) {
    const L = this._L;
    this._hint(level);
    if (level < L.minZoom) return Promise.resolve(blankCanvas());
    return tileData(L, level, x, y).then(data => {
      const c = newCanvas(), ctx = c.getContext('2d'), P = projector(level, x, y);
      if (L.key === 'roads') drawRoads(ctx, data, level, P); else drawFeatures(ctx, L, data, level, P);
      // "some left out": the service had more for a tile than it sends at once; gone once a nearer tile is whole
      const cur = statusOf.get(L.name) || '';
      if (data.partial) { setStatus(L.name, 'partial'); this._partialAt = level; }
      else if ((cur === 'partial' && level > (this._partialAt || 0)) || cur.startsWith('error')) setStatus(L.name, '');
      return c;
    }).catch(e => {
      setStatus(L.name, 'error: ' + String((e && e.message) || e).slice(0, 80));
      return blankCanvas();
    });
  }
  pickFeatures(x, y, level, longitude, latitude) {
    const L = this._L, C = this._C;
    if (level < L.minZoom) return undefined;
    return tileData(L, level, x, y).then(data => {
      const P = projector(level, x, y), lon = longitude * 180 / Math.PI, lat = latitude * 180 / Math.PI, p = P([lon, lat]);
      const f = nearest(L.key === 'roads' ? (data.names || []).concat(data.feats) : data.feats, p, P, level);
      if (!f) return [];
      const inf = L.info(f), fi = new C.ImageryLayerFeatureInfo();
      fi.name = inf.title + ' · ' + L.short;
      fi.description = infoHtml(inf.rows, inf.link, inf.linkText);
      const at = f.kind === 'point' ? f.parts[0][0] : [lon, lat];
      fi.position = C.Cartographic.fromDegrees(at[0], at[1]);
      fi.data = f.props;
      return [fi];
    }).catch(() => []);
  }
}

/** Catalog entries for layers.js. */
export function refCatalog() {
  return LAYERS.map(L => ({
    name: L.name, group: 'Reference', alpha: 1.0, ref: L.key,
    createProvider: () => new RefTileProvider(W.Cesium, L),
  }));
}
/** The Map pane's note for a layer: '' or a few words. */
export function refNote(name) {
  const s = statusOf.get(name) || '';
  return s === 'zoom' ? 'zoom in' : s === 'partial' ? 'some left out here' : s.startsWith('error') ? 'not answering' : '';
}
export function refStatus(name) { return statusOf.get(name) || ''; }

// ── The export: the chosen layers' features inside an area, for FLEX Field ─────
/**
 * collect(keys, box [w, s, e, n], keep(kind, lonlat), say(msg)) → { folders, items, notes: [text] }
 * Fetches each layer for the whole box (ArcGIS services page by page; roads as vector tiles at z14, or z13 for
 * a big area); only what keep() accepts goes in. Never throws: a layer that fails is left out with a note.
 */
export async function collect(keys, box, keep = () => true, say = () => {}, limits = {}) {
  const feats = {}, notes = [], used = [];
  for (const key of keys) {
    const L = LAYER_BY_KEY[key] || customs.get(key); if (!L) continue;
    used.push(L);
    say(`Map layers: ${L.short}…`);
    try {
      if (key === 'roads') {
        let z = 14, tiles = tilesFor(box, 14, 900);
        if (!tiles) { z = 13; tiles = tilesFor(box, 13, 900); }
        if (!tiles) { notes.push(`${L.short}: the area is too big for roads (left out)`); continue; }
        const plain = [], named = [];
        let done = 0;
        await Promise.all(tiles.map(([x, y]) => roadTile(z, x, y).then(r => {
          r.lines.filter(f => !f.named).forEach(f => f.parts.forEach(p => plain.push({ key: f.cls, pts: p, props: f.props })));
          r.names.forEach(f => f.parts.forEach(p => named.push({ key: f.cls + '|' + f.props.name + '|' + (f.props.ref || ''), pts: p, props: f.props })));
          if (++done % 25 === 0) say(`Map layers: ${L.short} ${done}/${tiles.length} tiles`);
        })));
        const join = (arr, nm) => {
          const props = new Map(arr.map(a => [a.key, a.props]));
          return joinLines(arr).map(l => ({ kind: 'line', props: nm ? props.get(l.key) : { class: l.key }, parts: [simplify(l.pts, 0.00002)] }));
        };
        feats.roads = join(named, true).concat(join(plain, false));
      } else {
        const list = []; let failed = 0;
        for (const src of L.sources) {
          let got = [];
          try {
            if (src.whole) got = (await wholeSet(src)).filter(f => inBox(box, f.parts[0][0]));
            else if (src.kind === 'pbdb') got = fromPbdb(await get(pbdbUrl(box, 5000)));
            else {
              for (let page = 0; page < 10; page++) {
                const j = await arcgisGet(src, box, { offset: page * 1000, count: 1000, simplifyDeg: src.simplify ? 0.00001 : 0 });
                const f = fromGeoJson(j); got.push(...f);
                if (f.length < 1000) break;
                if (page === 9) notes.push(`${L.short}: more than 10,000 in the area; the first 10,000 went in`);
              }
            }
          } catch (e) {               // one source of a layer failing (mines: MRDS or USMIN) leaves the other in
            if (L.sources.length === 1) throw e;
            failed++;
            notes.push(`${L.short} (${src.id.toUpperCase()}): not answering (${String((e && e.message) || e).slice(0, 80)}); left out`);
            continue;
          }
          got.forEach(f => { f.src = src.id; }); list.push(...got);
        }
        if (failed === L.sources.length) continue;
        feats[key] = list;
      }
    } catch (e) {
      notes.push(`${L.short}: not answering (${String((e && e.message) || e).slice(0, 80)}); left out`);
    }
  }
  const r = fieldItems(feats, keep, Object.assign({}, limits, { layers: used }));
  if (r.cut) notes.push(`${r.cut} map-layer features over the phone's limit were left out`);
  return { folders: r.folders, items: r.items, notes };
}

// ── Your own ArcGIS feature layers (custom-layers.js, kind 'features') ──────────
const customs = new Map();            // 'c:<id>' → its layer description (ref-data.js customLayer)
/** The imagery provider for { id, name, url } (an ArcGIS FeatureServer layer). */
export function customProvider(entry) {
  const L = customLayer(entry);
  customs.set(L.key, L);
  return new RefTileProvider(W.Cesium, L);
}
/** The ones on the globe now, for the export's tick boxes: [{ key, name }]. */
export function customList(names) { return [...customs.values()].filter(L => !names || names.has(L.name)).map(L => ({ key: L.key, name: L.name })); }

W._refLayers = { LAYERS, collect, status: refStatus, note: refNote, customProvider, customList };
