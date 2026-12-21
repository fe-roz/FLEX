// layer-links.js — a map service's link → layers FLEX can draw (Map → Layers → ＋ Add layer → Map service link…).
//
// Reads what the service says about itself and makes layer entries for custom-layers.js:
//   WMS   (GetCapabilities)          → { kind: 'tiles', url: GetMap with {westProjected}… (EPSG:3857) or {west}… (lon/lat) }
//   WMTS  (GetCapabilities)          → { kind: 'tiles', url: …{z}…{y}…{x}… } for a tile set on the web-map grid
//   ArcGIS MapServer / ImageServer   → its tiles (…/tile/{z}/{y}/{x}) when it is cached on the web-map grid,
//                                      else pictures made on request (…/export, …/exportImage)
//   ArcGIS FeatureServer layer       → { kind: 'features', url }: points, lines and areas drawn by FLEX (ref-layers.js)
// A 'tiles' entry is what a tile link already is: Cesium's UrlTemplateImageryProvider draws it, the offline
// export can bake it (export_terrain.py xyz_url reads the same {…} tags).
//
// Pure (no page, no network): the page side (custom-layers.js askService) fetches and asks. Node: tools/test_layer_links.js.
(function (root) {
  'use strict';

  // ── A small XML reader (capabilities documents): { name, attrs, kids, text }, prefixes dropped ──
  function parseXml(text) {
    const s = String(text || '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, '');
    const top = { name: '#doc', attrs: {}, kids: [], text: '' }, stack = [top];
    const ent = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
    const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m, guard = 0;
    while ((m = re.exec(s))) {
      if (++guard > 2e6) break;
      const cur = stack[stack.length - 1];
      if (m[1] != null) cur.text += m[1];
      else if (m[6] != null) cur.text += ent(m[6]);
      else if (m[2]) { if (stack.length > 1) stack.pop(); }
      else {
        const node = { name: m[3].replace(/^.*:/, ''), attrs: {}, kids: [], text: '' };
        const ar = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
        while ((a = ar.exec(m[4] || ''))) node.attrs[a[1].replace(/^.*:/, '')] = ent(a[2] != null ? a[2] : a[3]);
        cur.kids.push(node);
        if (!m[5]) stack.push(node);
      }
    }
    return top;
  }
  const kids = (n, name) => (n ? n.kids.filter(k => k.name === name) : []);
  const kid = (n, name) => kids(n, name)[0] || null;
  const txt = (n, name) => { const k = name ? kid(n, name) : n; return k ? k.text.trim() : ''; };
  function all(n, name, out = []) { if (!n) return out; for (const k of n.kids) { if (k.name === name) out.push(k); all(k, name, out); } return out; }

  // ── Links ──
  /** The link without the parameters a service request adds (kept: keys, tokens, map= and the like). */
  function baseOf(url, drop) {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (drop.test(k)) u.searchParams.delete(k);
    return u;
  }
  const withParams = (u, params) => { const s = u.toString(); return s + (s.includes('?') ? (/[?&]$/.test(s) ? '' : '&') : '?') + params; };
  const enc = encodeURIComponent;
  const WMS_KEYS = /^(service|request|version|layers|styles|format|transparent|bbox|width|height|srs|crs|exceptions|bgcolor)$/i;
  const WMTS_KEYS = /^(service|request|version|layer|style|format|tilematrixset|tilematrix|tilerow|tilecol)$/i;

  /** What a link looks like: 'xyz' | 'arcgis' | 'wmts' | 'wms' | 'unknown' (then both capabilities are tried). */
  function guess(url) {
    const s = String(url || '');
    if (/\{z\}/i.test(s) && /\{x\}/i.test(s) && /\{-?y\}|\{reverseY\}/i.test(s)) return 'xyz';
    if (/\/(MapServer|ImageServer|FeatureServer)(\/\d+)?\/?(\?|$)/i.test(s)) return /\/(MapServer|ImageServer)\/WMTS/i.test(s) ? 'wmts' : 'arcgis';
    if (/service=wmts|wmtscapabilities|\/wmts(\/|\?|$)/i.test(s)) return 'wmts';
    if (/service=wms|\/wms(\/|\?|$)|\/ows(\?|$)|mapserv/i.test(s)) return 'wms';
    return 'unknown';
  }
  function capabilitiesUrl(url, service) {
    if (service === 'wmts' && /\.xml(\?|$)/i.test(url)) return url;                      // …/WMTSCapabilities.xml
    const u = baseOf(url, service === 'wms' ? WMS_KEYS : WMTS_KEYS);
    return withParams(u, 'SERVICE=' + service.toUpperCase() + '&REQUEST=GetCapabilities');
  }

  // ── WMS ──
  const MERC = /^(EPSG:(3857|900913|102100|102113))$/i, GEO = /^(EPSG:4326|CRS:84)$/i;
  /** WMS capabilities → { service: 'wms', title, version, format, layers: [{ name, title, bounds?, crs: 'merc'|'geo' }] } (only named layers FLEX can draw). */
  function wmsLayers(xmlText) {
    const doc = parseXml(xmlText), rootEl = doc.kids.find(k => /WMS_Capabilities|WMT_MS_Capabilities/.test(k.name));
    if (!rootEl) throw new Error('not a WMS answer');
    const version = /^1\.3/.test(rootEl.attrs.version || '') ? '1.3.0' : '1.1.1';
    const cap = kid(rootEl, 'Capability'), getMap = kid(kid(cap, 'Request'), 'GetMap');
    const formats = kids(getMap, 'Format').map(f => f.text.trim());
    const format = formats.find(f => /^image\/png$/i.test(f)) || formats.find(f => /png/i.test(f)) || formats.find(f => /jpe?g/i.test(f)) || 'image/png';
    const out = [];
    (function walk(node, inherited) {
      for (const L of kids(node, 'Layer')) {
        const crs = inherited.concat(kids(L, 'CRS').concat(kids(L, 'SRS')).flatMap(c => c.text.trim().split(/\s+/)));
        let bounds = null;
        const g = kid(L, 'EX_GeographicBoundingBox'), b = kid(L, 'LatLonBoundingBox');
        if (g) bounds = [txt(g, 'westBoundLongitude'), txt(g, 'southBoundLatitude'), txt(g, 'eastBoundLongitude'), txt(g, 'northBoundLatitude')].map(Number);
        else if (b) bounds = [b.attrs.minx, b.attrs.miny, b.attrs.maxx, b.attrs.maxy].map(Number);
        const name = txt(L, 'Name');
        const how = crs.some(c => MERC.test(c)) ? 'merc' : crs.some(c => GEO.test(c)) ? 'geo' : null;
        if (name && how) out.push({ name, title: txt(L, 'Title') || name, crs: how, bounds: okBounds(bounds) });
        walk(L, crs);
      }
    })(cap, []);
    return { service: 'wms', title: txt(kid(rootEl, 'Service'), 'Title'), version, format, layers: out };
  }
  /** The GetMap template of one WMS layer, for Cesium's UrlTemplateImageryProvider. */
  function wmsUrl(link, caps, layer) {
    const v13 = caps.version === '1.3.0', merc = layer.crs === 'merc';
    const box = merc ? '{westProjected},{southProjected},{eastProjected},{northProjected}' : '{west},{south},{east},{north}';
    const ref = merc ? 'EPSG:3857' : v13 ? 'CRS:84' : 'EPSG:4326';                       // CRS:84 is lon/lat order in 1.3.0 too
    return withParams(baseOf(link, WMS_KEYS), 'SERVICE=WMS&VERSION=' + caps.version + '&REQUEST=GetMap&LAYERS=' + enc(layer.name) + '&STYLES=&FORMAT=' + enc(caps.format) +
      '&TRANSPARENT=TRUE&' + (v13 ? 'CRS' : 'SRS') + '=' + ref + '&BBOX=' + box + '&WIDTH=256&HEIGHT=256');
  }

  // ── WMTS ──
  const TOP_SCALE = 559082264.0287178;            // the web-map grid's level 0 (one 256-px tile for the world)
  /** WMTS capabilities → { service: 'wmts', title, layers: [{ name, title, url, maxZoom, bounds? }] }: only layers with a tile set on the web-map grid. */
  function wmtsLayers(xmlText, link) {
    const doc = parseXml(xmlText), rootEl = doc.kids.find(k => k.name === 'Capabilities');
    const contents = kid(rootEl, 'Contents');
    if (!contents) throw new Error('not a WMTS answer');
    // tile sets on the web-map grid: { id → { prefix, max } } (levels named "<prefix><zoom>")
    const sets = {};
    for (const S of kids(contents, 'TileMatrixSet')) {
      const id = txt(S, 'Identifier'), crs = txt(S, 'SupportedCRS');
      if (!/(3857|900913|102100|102113|GoogleMapsCompatible)$/i.test(crs)) continue;
      const ms = kids(S, 'TileMatrix').map(M => ({ id: txt(M, 'Identifier'), scale: +txt(M, 'ScaleDenominator'), w: +txt(M, 'TileWidth') || 256 }));
      if (!ms.length || ms.some(m => m.w !== 256 && m.w !== 512)) continue;
      const k512 = ms[0].w === 512 ? 2 : 1;
      let prefix = null, fits = true, max = -1;
      for (const m of ms) {
        const z = Math.round(Math.log2(TOP_SCALE / (m.scale * k512)));
        if (z < 0 || Math.abs(TOP_SCALE / Math.pow(2, z) / (m.scale * k512) - 1) > 0.01) { fits = false; break; }
        const mm = /^(.*?)(\d+)$/.exec(m.id);
        if (!mm || +mm[2] !== z || (prefix != null && mm[1] !== prefix)) { fits = false; break; }
        prefix = mm[1]; max = Math.max(max, z);
      }
      if (fits) sets[id] = { prefix: prefix || '', max };
    }
    // the GetTile address for key-value requests, when there is no template
    let kvp = null;
    for (const op of all(rootEl, 'Operation')) if (op.attrs.name === 'GetTile') { const g = all(op, 'Get')[0]; if (g && g.attrs.href) kvp = g.attrs.href; }
    const out = [];
    for (const L of kids(contents, 'Layer')) {
      const name = txt(L, 'Identifier'); if (!name) continue;
      const setId = kids(L, 'TileMatrixSetLink').map(l => txt(l, 'TileMatrixSet')).find(id => sets[id]);
      if (!setId) continue;
      const set = sets[setId];
      const styles = kids(L, 'Style'), style = txt(styles.find(s => s.attrs.isDefault === 'true') || styles[0], 'Identifier') || 'default';
      const formats = kids(L, 'Format').map(f => f.text.trim());
      const format = formats.find(f => /png/i.test(f)) || formats.find(f => /jpe?g/i.test(f)) || formats[0] || 'image/png';
      const res = kids(L, 'ResourceURL').filter(r => (r.attrs.resourceType || 'tile') === 'tile');
      const r = res.find(x => x.attrs.format === format) || res[0];
      let url;
      if (r && r.attrs.template) {
        url = r.attrs.template.replace(/\{style\}/gi, style).replace(/\{TileMatrixSet\}/gi, setId)
          .replace(/\{TileMatrix\}/gi, set.prefix + '{z}').replace(/\{TileRow\}/gi, '{y}').replace(/\{TileCol\}/gi, '{x}');
        if (/\{(?!z\}|x\}|y\})[^}]*\}/.test(url)) url = null;                            // a dimension (time…) FLEX cannot fill in
      }
      if (!url && (kvp || link)) {
        url = withParams(baseOf(kvp || link, WMTS_KEYS), 'SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=' + enc(name) + '&STYLE=' + enc(style) + '&FORMAT=' + enc(format) +
          '&TILEMATRIXSET=' + enc(setId) + '&TILEMATRIX=' + enc(set.prefix) + '{z}&TILEROW={y}&TILECOL={x}');
      }
      if (!url) continue;
      const bb = kid(L, 'WGS84BoundingBox');
      const lo = bb ? txt(bb, 'LowerCorner').split(/\s+/).map(Number) : null, hi = bb ? txt(bb, 'UpperCorner').split(/\s+/).map(Number) : null;
      out.push({ name, title: txt(L, 'Title') || name, url, maxZoom: set.max, bounds: okBounds(lo && hi ? [lo[0], lo[1], hi[0], hi[1]] : null) });
    }
    return { service: 'wmts', title: txt(kid(rootEl, 'ServiceIdentification'), 'Title'), layers: out };
  }

  // ── ArcGIS ──
  /** An ArcGIS link → { base (…/MapServer), type, sub (the layer number or null), query ('?token=…' or '') }, or null. */
  function arcgisParts(url) {
    const m = /^(https?:\/\/[^?#]*?\/(MapServer|ImageServer|FeatureServer))(?:\/(\d+))?(?:\/[A-Za-z]*)?\/?(\?[^#]*)?(?:#.*)?$/i.exec(String(url || '').trim());
    if (!m) return null;
    const type = /^map/i.test(m[2]) ? 'MapServer' : /^image/i.test(m[2]) ? 'ImageServer' : 'FeatureServer';
    const q = new URLSearchParams(m[4] || ''); ['f', 'bbox', 'size', 'format', 'where', 'outFields'].forEach(k => q.delete(k));
    return { base: m[1], type, sub: m[3] != null ? +m[3] : null, query: q.toString() };
  }
  const isWebMerc = sr => !!sr && [102100, 102113, 3857, 900913].includes(+(sr.latestWkid || sr.wkid));
  function mercToLonLat(x, y) { return [x / 6378137 * 180 / Math.PI, (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI]; }
  function extentBounds(e) {
    if (!e || ![e.xmin, e.ymin, e.xmax, e.ymax].every(Number.isFinite)) return null;
    const sr = e.spatialReference || {};
    if (isWebMerc(sr)) { const a = mercToLonLat(e.xmin, e.ymin), b = mercToLonLat(e.xmax, e.ymax); return okBounds([a[0], a[1], b[0], b[1]]); }
    if ([4326, 4269, 4283, 4258].includes(+(sr.latestWkid || sr.wkid))) return okBounds([e.xmin, e.ymin, e.xmax, e.ymax]);
    return null;
  }
  function okBounds(b) {
    if (!b || b.length !== 4 || !b.every(Number.isFinite)) return null;
    const o = [Math.max(-180, b[0]), Math.max(-85.0511, b[1]), Math.min(180, b[2]), Math.min(85.0511, b[3])];
    if (!(o[2] > o[0] && o[3] > o[1])) return null;
    if (o[2] - o[0] > 359 && o[3] - o[1] > 169) return null;                             // the whole world: no need to say
    return o.map(v => +v.toFixed(6));
  }
  /**
   * What an ArcGIS service offers. `info`: the service's own description (…/MapServer?f=json), or null when it
   * could not be read (then a MapServer / ImageServer is asked for pictures on request, which needs no description).
   * → { service: 'arcgis', title, layers: [{ name, title, entry }] }: one to add, or several to pick from.
   */
  function arcgisLayers(url, info) {
    const P = arcgisParts(url);
    if (!P) throw new Error('not an ArcGIS MapServer, ImageServer or FeatureServer link');
    const q = P.query ? '&' + P.query : '', q1 = P.query ? '?' + P.query : '';
    const title = (info && (info.mapName && info.mapName !== 'Layers' ? info.mapName : (info.documentInfo && info.documentInfo.Title) || info.name)) || P.base.replace(/\/[A-Za-z]+Server$/, '').split('/').pop().replace(/_/g, ' ');
    const bounds = info ? extentBounds(info.fullExtent || info.extent || info.initialExtent) : null;
    const BOX = 'bbox={westProjected}%2C{southProjected}%2C{eastProjected}%2C{northProjected}&bboxSR=3857&imageSR=3857&size=256%2C256';
    const withB = e => (bounds ? Object.assign(e, { bounds }) : e);
    if (info && info.error) throw new Error(String(info.error.message || 'the service answered with an error').slice(0, 120));
    if (P.type === 'FeatureServer') {
      if (P.sub != null) return { service: 'arcgis', title, layers: [{ name: String(P.sub), title: (info && info.name) || title, entry: withB({ kind: 'features', url: P.base + '/' + P.sub + q1 }) }] };
      const ls = ((info && info.layers) || []).filter(l => l && Number.isFinite(l.id) && !(l.subLayerIds && l.subLayerIds.length) && (!l.type || /feature/i.test(l.type)));
      if (!ls.length) throw new Error(info ? 'this FeatureServer lists no layers' : 'could not read the layer list: add the layer\'s number to the link (…/FeatureServer/0)');
      return { service: 'arcgis', title, layers: ls.map(l => ({ name: String(l.id), title: l.name || 'Layer ' + l.id, entry: withB({ kind: 'features', url: P.base + '/' + l.id + q1 }) })) };
    }
    const ti = info && info.tileInfo;
    const cached = !!ti && info.singleFusedMapCache === true && info.cacheType !== 'Elevation' && isWebMerc(ti.spatialReference) && (ti.rows === 256 || ti.cols === 256) &&
      Array.isArray(ti.lods) && ti.lods.length > 0 && Math.abs(ti.lods[0].resolution / (156543.03392800014 / Math.pow(2, ti.lods[0].level)) - 1) < 0.01;
    if (cached && P.sub == null) {
      const lods = ti.lods.map(l => l.level);
      return { service: 'arcgis', title, layers: [{ name: 'tiles', title, entry: withB({ kind: 'tiles', url: P.base + '/tile/{z}/{y}/{x}' + q1, minZoom: Math.min(...lods), maxZoom: Math.max(...lods) }) }] };
    }
    if (P.type === 'ImageServer')
      return { service: 'arcgis', title, layers: [{ name: 'image', title, entry: withB({ kind: 'tiles', url: P.base + '/exportImage?' + BOX + '&format=jpgpng&f=image' + q, maxZoom: 20 }) }] };
    const show = P.sub != null ? '&layers=show%3A' + P.sub : '';
    const sub = P.sub != null && info && Array.isArray(info.layers) ? info.layers.find(l => l.id === P.sub) : null;
    return { service: 'arcgis', title, layers: [{ name: P.sub != null ? String(P.sub) : 'map', title: sub && sub.name ? sub.name : title,
      entry: withB({ kind: 'tiles', url: P.base + '/export?' + BOX + '&format=png32&transparent=true' + show + '&f=image' + q, maxZoom: 20 }) }] };
  }
  /** Where an ArcGIS link's own description is: …/MapServer?f=json (a FeatureServer layer: its own page). */
  function arcgisInfoUrl(url) {
    const P = arcgisParts(url); if (!P) return null;
    return P.base + (P.type === 'FeatureServer' && P.sub != null ? '/' + P.sub : '') + '?f=json' + (P.query ? '&' + P.query : '');
  }

  /** Does a 'tiles' link ask by box (WMS, ArcGIS export) and not by tile number? */
  const isBoxTemplate = u => /\{(west|south|east|north)(Projected)?\}/.test(String(u || ''));
  /** A tile link FLEX can bake into an offline export: by tile number, or by box. */
  const bakeable = u => { u = String(u || ''); return (/\{z\}/.test(u) && /\{x\}/.test(u) && /\{(y|-y|reverseY)\}/.test(u)) || ['west', 'south', 'east', 'north'].every(k => new RegExp('\\{' + k + '(Projected)?\\}').test(u)); };

  const api = { parseXml, guess, capabilitiesUrl, wmsLayers, wmsUrl, wmtsLayers, arcgisParts, arcgisLayers, arcgisInfoUrl, isBoxTemplate, bakeable, okBounds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root._layerLinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
