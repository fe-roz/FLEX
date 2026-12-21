// layer-files.js — reading map files that are not GeoTIFFs, for Map → Layers → ＋ Add layer → Map file…:
//
//   KMZ / KML   the map pictures in it (GroundOverlay: a picture on a lon/lat box, as Google Earth, CalTopo and
//               Garmin "custom maps" write them). Points and lines of a KML are not map layers: Data Files reads those.
//   GeoPDF      a PDF map that says where it is (a USGS US Topo, an Avenza map): either the ISO way (a page
//               viewport with a Measure dictionary: GPTS lat/lon for LPTS points of the viewport's box) or the
//               older TerraGo way (LGIDict: a matrix from page points to UTM metres).
//
// This file only reads what the file says (no page, no network, no picture decoding); custom-layers.js draws the
// picture(s) and keeps the result as one image on a lon/lat box, like a GeoTIFF layer.
// Node: tools/test_layer_files.js.
(function (root) {
  'use strict';
  const LL = () => root._layerLinks;

  // ── KML: the map pictures ──────────────────────────────────────────────────
  /** KML text → [{ name, href, west, south, east, north, rotation, order }] (rotation: degrees counter-clockwise), in drawing order. */
  function kmlOverlays(kmlText, parseXml) {
    parseXml = parseXml || (LL() && LL().parseXml);
    const doc = parseXml(kmlText), out = [];
    const txt = (n, name) => { const k = n && n.kids.find(x => x.name === name); return k ? k.text.trim() : ''; };
    (function walk(n) {
      for (const k of n.kids) {
        if (k.name === 'GroundOverlay') {
          const icon = k.kids.find(x => x.name === 'Icon'), box = k.kids.find(x => x.name === 'LatLonBox'), quad = k.kids.find(x => x.name === 'LatLonQuad');
          let b = null, rot = 0;
          if (box) { b = ['west', 'south', 'east', 'north'].map(s => parseFloat(txt(box, s))); rot = parseFloat(txt(box, 'rotation')) || 0; }
          else if (quad) {                       // four corners: the box around them (a slanted quad is drawn straight)
            const cs = txt(quad, 'coordinates').split(/\s+/).map(c => c.split(',').map(Number)).filter(c => c.length >= 2 && c.every(Number.isFinite));
            if (cs.length === 4) b = [Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1])), Math.max(...cs.map(c => c[0])), Math.max(...cs.map(c => c[1]))];
          }
          const href = icon ? txt(icon, 'href') : '';
          if (b && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1] && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90 && href)
            out.push({ name: txt(k, 'name'), href, west: b[0], south: b[1], east: b[2], north: b[3], rotation: rot, order: parseFloat(txt(k, 'drawOrder')) || 0 });
        } else walk(k);
      }
    })(doc);
    return out.map((o, i) => [o, i]).sort((a, b) => a[0].order - b[0].order || a[1] - b[1]).map(a => a[0]);
  }
  /** Where a KMZ's pictures go on one canvas: its lon/lat box and size (pixels square on the ground at its middle,
   *  as fine as the finest picture, at most maxSide a side). sizes: [{ w, h }] of the pictures, in the overlays' order.
   *  → { bounds: [w, s, e, n], width, height, place: [{ cx, cy, w, h, angle }] } (angle: radians for canvas rotate()). */
  function kmzLayout(overlays, sizes, maxSide) {
    const W = Math.min(...overlays.map(o => o.west)), E = Math.max(...overlays.map(o => o.east));
    const S = Math.min(...overlays.map(o => o.south)), N = Math.max(...overlays.map(o => o.north));
    const cosm = Math.max(0.01, Math.cos((S + N) / 2 * Math.PI / 180));
    // pixels per degree of latitude: the finest picture's
    let k = 0;
    overlays.forEach((o, i) => { const s = sizes[i]; if (s && s.w > 0 && s.h > 0) k = Math.max(k, s.h / (o.north - o.south), s.w / ((o.east - o.west) * cosm)); });
    if (!(k > 0)) throw new Error('its pictures could not be read');
    const cap = Math.min(1, maxSide / Math.max((E - W) * cosm * k, (N - S) * k));
    k *= cap;
    const width = Math.max(1, Math.round((E - W) * cosm * k)), height = Math.max(1, Math.round((N - S) * k));
    const kx = width / (E - W), ky = height / (N - S);
    const place = overlays.map(o => ({ cx: ((o.west + o.east) / 2 - W) * kx, cy: (N - (o.north + o.south) / 2) * ky, w: (o.east - o.west) * kx, h: (o.north - o.south) * ky, angle: -o.rotation * Math.PI / 180 }));
    return { bounds: [W, S, E, N].map(v => +v.toFixed(8)), width, height, place, scale: cap };
  }

  // ── GeoPDF: where the page is ──────────────────────────────────────────────
  const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return s; };
  const nums = s => (String(s || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []).map(Number);
  /** The text between a '[' at or after `from` and its ']' (no nesting expected in the arrays read here). */
  function arrayAfter(text, key, from = 0) {
    const i = text.indexOf(key, from); if (i < 0) return null;
    const a = text.indexOf('[', i + key.length); if (a < 0 || /\S/.test(text.slice(i + key.length, a).replace(/\s/g, ''))) return null;
    const b = text.indexOf(']', a); return b < 0 ? null : text.slice(a + 1, b);
  }
  /** The dictionary text starting at the '<<' at or after `from`, to its matching '>>'. */
  function dictAt(text, from) {
    const a = text.indexOf('<<', from); if (a < 0) return '';
    let depth = 0;
    for (let i = a; i < text.length - 1; i++) {
      if (text[i] === '<' && text[i + 1] === '<') { depth++; i++; }
      else if (text[i] === '>' && text[i + 1] === '>') { depth--; i++; if (!depth) return text.slice(a, i + 1); }
    }
    return text.slice(a);
  }
  /**
   * The PDF's objects as text: { <number>: text }, from the file itself and from its compressed object streams.
   * inflate(bytes) → Promise<Uint8Array> (zlib). Objects with binary streams keep only their dictionary.
   */
  async function pdfObjects(bytes, inflate) {
    const raw = latin1(bytes), objs = {};
    const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
    const streams = [];
    while ((m = re.exec(raw))) {
      const start = m.index + m[0].length;
      const st = raw.indexOf('stream', start), en = raw.indexOf('endobj', start);
      if (en < 0) break;
      if (st >= 0 && st < en) {
        const dict = raw.slice(start, st);
        objs[m[1]] = dict;
        if (/\/Type\s*\/ObjStm/.test(dict)) {
          let ds = st + 6; if (raw[ds] === '\r') ds++; if (raw[ds] === '\n') ds++;
          const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
          const de = len ? ds + +len[1] : raw.indexOf('endstream', ds);
          streams.push({ dict, ds, de });
          re.lastIndex = Math.max(re.lastIndex, de);
        } else { const es = raw.indexOf('endstream', st); if (es > 0) re.lastIndex = Math.max(re.lastIndex, es); }
      } else { objs[m[1]] = raw.slice(start, en); re.lastIndex = en; }
    }
    for (const s of streams) {
      try {
        let data = bytes.subarray(s.ds, s.de);
        if (/\/FlateDecode/.test(s.dict)) data = await inflate(data);
        const text = latin1(data), first = +(/\/First\s+(\d+)/.exec(s.dict) || [])[1], n = +(/\/N\s+(\d+)/.exec(s.dict) || [])[1];
        if (!(first >= 0) || !(n > 0)) continue;
        const head = nums(text.slice(0, first));
        for (let i = 0; i < n && i * 2 + 1 < head.length; i++) {
          const a = first + head[i * 2 + 1], b = i + 1 < n && (i + 1) * 2 + 1 < head.length ? first + head[i * 2 + 3] : text.length;
          objs[head[i * 2]] = text.slice(a, b);
        }
      } catch (_) { /* a stream that does not inflate: its objects are not read */ }
    }
    return objs;
  }
  /**
   * Where a GeoPDF's map is. → one of
   *   { how: 'measure', bbox: [x0, y0, x1, y1] (page points), points: [{ x, y (page points), lon, lat }] (4 or more) }
   *   { how: 'lgi', ctm: [a, b, c, d, e, f] (page points → metres), zone, south, neatline: [[x, y], ...] | null }
   * or throws with the reason. The biggest map of the file is taken (a PDF can hold insets).
   */
  function pdfGeoref(objs) {
    const texts = Object.values(objs), deref = t => { const r = /^\s*(\d+)\s+\d+\s+R/.exec(t); return r ? (objs[r[1]] || '') : t; };
    let best = null;
    for (const t of texts) {
      let at = 0;
      for (;;) {
        const i = t.indexOf('/Measure', at); if (i < 0) break;
        at = i + 8;
        // the viewport this Measure belongs to: the dictionary around it (its /BBox), else the nearest /BBox in the object
        const before = t.lastIndexOf('/BBox', i), after = t.indexOf('/BBox', i);
        const bb = nums(arrayAfter(t, '/BBox', before >= 0 ? before : Math.max(0, after)));
        const mt = deref(t.slice(at));
        const md = /^\s*<</.test(mt) ? dictAt(mt, 0) : mt;
        const g = nums(arrayAfter(md, '/GPTS')), l = nums(arrayAfter(md, '/LPTS'));
        if (bb.length !== 4 || g.length < 8 || g.length !== l.length) continue;
        const x0 = Math.min(bb[0], bb[2]), x1 = Math.max(bb[0], bb[2]), y0 = Math.min(bb[1], bb[3]), y1 = Math.max(bb[1], bb[3]);
        const points = [];
        for (let k = 0; k + 1 < g.length; k += 2) points.push({ x: x0 + l[k] * (x1 - x0), y: y0 + l[k + 1] * (y1 - y0), lat: g[k], lon: g[k + 1] });
        if (points.some(p => Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180)) continue;
        const area = (x1 - x0) * (y1 - y0);
        if (!best || area > best.area) best = { how: 'measure', bbox: [x0, y0, x1, y1], points, area };
      }
    }
    if (best) { delete best.area; return best; }
    // the older TerraGo way
    let why = '';
    for (const t of texts) {
      const i = t.indexOf('/LGIDict'); if (i < 0) continue;
      let d = deref(t.slice(i + 8));
      if (/^\s*\[/.test(d)) { const inner = d.slice(d.indexOf('[') + 1); d = deref(inner); }       // an array of maps: the first
      d = dictAt(d, 0);
      const ctm = nums(arrayAfter(d, '/CTM'));
      const pi = d.indexOf('/Projection');
      const proj = pi >= 0 ? dictAt(deref(d.slice(pi + 11)), 0) : '';
      const type = (/\/ProjectionType\s*[/(]\s*([A-Za-z]+)/.exec(proj) || [])[1] || '';
      if (ctm.length !== 6) { why = 'its position could not be read'; continue; }
      if (type.toUpperCase() !== 'UT') { why = 'its map projection (' + (type || 'unknown') + ') is not one FLEX reads from a PDF yet: save it as a GeoTIFF first (QGIS or gdal_translate)'; continue; }
      const zone = +(/\/Zone\s*[(]?\s*(\d+)/.exec(proj) || [])[1];
      const south = /\/Hemisphere\s*[/(]\s*S/i.test(proj);
      if (!(zone >= 1 && zone <= 60)) { why = 'its UTM zone could not be read'; continue; }
      const nl = nums(arrayAfter(d, '/Neatline')), neatline = [];
      for (let k = 0; k + 1 < nl.length; k += 2) neatline.push([nl[k], nl[k + 1]]);
      return { how: 'lgi', ctm, zone, south, neatline: neatline.length >= 3 ? neatline : null };
    }
    throw new Error(why || 'this PDF does not say where it is (not a GeoPDF)');
  }

  // ── A fit through control points: (u, v) → (x, y) by a projective map (exact for 4 points, least squares for more) ──
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => r.concat(b[i]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  /** pairs: [{ u, v, x, y }] → f(u, v) → [x, y], or null when the points do not span a plane. */
  function projective(pairs) {
    if (pairs.length < 4) return null;
    const mean = k => pairs.reduce((s, p) => s + p[k], 0) / pairs.length;
    const mu = mean('u'), mv = mean('v'), mx = mean('x'), my = mean('y');
    const su = Math.max(...pairs.map(p => Math.abs(p.u - mu))) || 1, sv = Math.max(...pairs.map(p => Math.abs(p.v - mv))) || 1;
    const sx = Math.max(...pairs.map(p => Math.abs(p.x - mx))) || 1, sy = Math.max(...pairs.map(p => Math.abs(p.y - my))) || 1;
    const rows = [], rhs = [];
    for (const p of pairs) {
      const u = (p.u - mu) / su, v = (p.v - mv) / sv, x = (p.x - mx) / sx, y = (p.y - my) / sy;
      rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); rhs.push(x);
      rows.push([0, 0, 0, u, v, 1, -u * y, -v * y]); rhs.push(y);
    }
    const AtA = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)));
    const Atb = Array.from({ length: 8 }, (_, i) => rows.reduce((s, r, k) => s + r[i] * rhs[k], 0));
    const h = solve(AtA, Atb); if (!h) return null;
    return (u, v) => {
      const a = (u - mu) / su, b = (v - mv) / sv, w = h[6] * a + h[7] * b + 1;
      return [(h[0] * a + h[1] * b + h[2]) / w * sx + mx, (h[3] * a + h[4] * b + h[5]) / w * sy + my];
    };
  }
  const pointIn = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (((poly[i][1] > y) !== (poly[j][1] > y)) && x < (poly[j][0] - poly[i][0]) * (y - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c; return c; };

  const api = { kmlOverlays, kmzLayout, pdfObjects, pdfGeoref, projective, pointIn, nums };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root._layerFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
