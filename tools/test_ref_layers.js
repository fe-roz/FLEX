// The reference map layers (client/src/modules/ref-data.js, ref-layers.js): vector tile reading, the service
// addresses, the info cards (someone else's text, escaped), the tiles drawn, a click's card, and the export's
// items for FLEX Field (with a stand-in for the providers: nothing goes online). Made-up places only.
//   node tools/test_ref_layers.js
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

// ── A tiny vector tile writer (only what the test needs) ──
function varint(n) { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return o; }
const zz = n => (n < 0 ? -2 * n - 1 : 2 * n);
const field = (f, w) => varint(f * 8 + w);
const bytes = (f, arr) => [...field(f, 2), ...varint(arr.length), ...arr];
const str = (f, s) => bytes(f, [...Buffer.from(s, 'utf8')]);
function lineCmds(pts) {
  const c = [9]; let x = 0, y = 0;                       // MoveTo 1
  c.push(zz(pts[0][0] - x), zz(pts[0][1] - y)); x = pts[0][0]; y = pts[0][1];
  c.push(((pts.length - 1) << 3) | 2);                    // LineTo n-1
  for (const p of pts.slice(1)) { c.push(zz(p[0] - x), zz(p[1] - y)); x = p[0]; y = p[1]; }
  return c;
}
function layer(name, feats) {
  const keys = [], vals = [], kIdx = k => { let i = keys.indexOf(k); if (i < 0) { keys.push(k); i = keys.length - 1; } return i; };
  const vIdx = v => { let i = vals.indexOf(v); if (i < 0) { vals.push(v); i = vals.length - 1; } return i; };
  const fb = [];
  for (const f of feats) {
    const tags = []; for (const [k, v] of Object.entries(f.props)) tags.push(kIdx(k), vIdx(v));
    const packed = a => a.flatMap(varint);
    fb.push(...bytes(2, [...bytes(2, packed(tags)), ...field(3, 0), ...varint(2), ...bytes(4, packed(lineCmds(f.pts)))]));
  }
  const body = [...field(15, 0), ...varint(2), ...str(1, name), ...fb, ...keys.flatMap(k => str(3, k)),
    ...vals.flatMap(v => bytes(4, typeof v === 'string' ? str(1, v) : [...field(5, 0), ...varint(v)])), ...field(5, 0), ...varint(4096)];
  return bytes(3, body);
}

(async () => {
  const D = await import('../client/src/modules/ref-data.js');

  // tiles
  const tb = D.tileBox(3, 5, 4);
  ok('tile box west/east', Math.abs(tb[0] - D.xToLon(3, 4)) < 1e-12 && tb[2] > tb[0] && tb[3] > tb[1], tb);
  const ts = D.tilesFor([-100.3, 45.45, -100.2, 45.55], 14);
  ok('tiles for a small box at z14: a few', ts && ts.length >= 4 && ts.length < 40, ts && ts.length);
  ok('too many tiles: null', D.tilesFor([-110, 40, -100, 50], 14, 900) === null);

  // vector tiles
  const buf = Uint8Array.from([
    ...layer('water', [{ props: { class: 'lake' }, pts: [[0, 0], [10, 10]] }]),
    ...layer('transportation', [
      { props: { class: 'track' }, pts: [[100, 100], [2000, 100]] },
      { props: { class: 'primary', ref: '12' }, pts: [[0, 3000], [4096, 3000]] },
      { props: { class: 'footway' }, pts: [[0, 0], [5, 5]] },
    ]),
    ...layer('transportation_name', [{ props: { class: 'track', name: 'Sample Ridge Rd' }, pts: [[100, 100], [2000, 100]] }]),
  ]);
  const t = D.decodeMvt(buf, ['transportation', 'transportation_name']);
  ok('mvt: only the layers asked for', Object.keys(t).sort().join() === 'transportation,transportation_name', Object.keys(t));
  ok('mvt: features, props, rings', t.transportation.features.length === 3 && t.transportation.features[1].props.class === 'primary'
     && JSON.stringify(t.transportation.features[0].rings) === '[[[100,100],[2000,100]]]', t.transportation.features[0]);
  ok('mvt: extent', t.transportation.extent === 4096);
  const r = D.roadsFromMvt(t, 14, 3700, 5800);
  ok('roads: known classes only (footway is not one)', r.lines.length === 2, r.lines.map(l => l.cls));
  ok('roads: the track under a named line is "named"; the primary is not', r.lines.find(l => l.cls === 'track').named === true && r.lines.find(l => l.cls === 'primary').named === false);
  ok('roads: one name line, with its label', r.names.length === 1 && r.names[0].label === 'Sample Ridge Rd');
  ok('roads: lon/lat inside the tile', r.lines[0].parts[0].every(c => { const b = D.tileBox(3700, 5800, 14); return c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3]; }));

  // simplify / join
  ok('simplify keeps the ends, drops the straight middle', D.simplify([[0, 0], [1, 0.0001], [2, 0]], 0.01).length === 2);
  const j = D.joinLines([{ key: 'a', pts: [[0, 0], [1, 0]] }, { key: 'a', pts: [[2, 0], [1, 0]] }, { key: 'b', pts: [[1, 0], [1, 1]] }]);
  ok('join: two pieces of the same key become one; another key stays apart', j.length === 2 && j.find(l => l.key === 'a').pts.length === 3, j);

  // service addresses
  const u = new URL(D.arcgisQueryUrl('https://example.org/arcgis/rest/services/X/MapServer/1/', [-100.3, 45.4, -100.2, 45.5], { fields: ['a', 'b'], offset: 2000, simplifyDeg: 0.0001 }));
  ok('arcgis query: path', u.pathname === '/arcgis/rest/services/X/MapServer/1/query');
  ok('arcgis query: params', u.searchParams.get('f') === 'geojson' && u.searchParams.get('outFields') === 'a,b' && u.searchParams.get('resultOffset') === '2000'
     && u.searchParams.get('inSR') === '4326' && u.searchParams.get('geometry') === '-100.3000000,45.4000000,-100.2000000,45.5000000' && u.searchParams.get('maxAllowableOffset') === '0.000100', u.search);
  const pb = new URL(D.pbdbUrl([-100.3, 45.4, -100.2, 45.5]));
  ok('pbdb: box and fields', pb.hostname === 'paleobiodb.org' && pb.searchParams.get('lngmin') === '-100.30000' && pb.searchParams.get('vocab') === 'pbdb');
  ok('every layer source is on the proxy list', (() => {
    const wl = require('../settings.js').proxy.whitelist;
    const hosts = D.LAYERS.flatMap(L => L.sources.flatMap(s => s.urls ? s.urls.map(u => new URL(u).hostname) : [s.kind === 'pbdb' ? 'paleobiodb.org' : 'tiles.openfreemap.org']));
    return hosts.every(h => wl.includes(h));
  })());

  // GeoJSON
  const gj = { features: [
    { geometry: { type: 'Point', coordinates: [-100.25, 45.5] }, properties: { a: 1 } },
    { geometry: { type: 'MultiLineString', coordinates: [[[-100.3, 45.5], [-100.2, 45.5]], [[0, 0]]] }, properties: {} },
    { geometry: { type: 'MultiPolygon', coordinates: [[[[-100.3, 45.5], [-100.2, 45.5], [-100.2, 45.6], [-100.3, 45.5]]], [[[0, 0], [1, 0], [1, 1], [0, 0]]]] }, properties: {} },
    { geometry: null }, { geometry: { type: 'Point', coordinates: ['x', 1] } },
  ] };
  const g = D.fromGeoJson(gj);
  ok('geojson: point, line (bad part dropped), two areas; junk left out', g.map(f => f.kind).join() === 'point,line,area,area' && g[1].parts.length === 1, g.map(f => f.kind));

  // someone else's text
  const h = D.infoHtml([['Name', '<img src=x onerror=alert(1)>'], ['Empty', ''], ['Note', 'a & b']], 'javascript:alert(1)');
  ok('info card: escaped, empty rows left out, no javascript: link', !/<img/.test(h) && /&lt;img/.test(h) && !/Empty/.test(h) && !/href/.test(h) && /a &amp; b/.test(h), h);
  ok('info card: an http USGS link is raised to https', /href="https:\/\/mrdata\.usgs\.gov\/x"/.test(D.infoHtml([], 'http://mrdata.usgs.gov/x')));
  ok('safeUrl: other http links dropped', D.safeUrl('http://example.org/') === '' && D.safeUrl('https://example.org/a?b=1') === 'https://example.org/a?b=1');

  // the layers
  ok('six layers, unique keys and names', D.LAYERS.length === 6 && new Set(D.LAYERS.map(l => l.key)).size === 6 && new Set(D.LAYERS.map(l => l.name)).size === 6);
  ok('mine groups', D.mineGroup('Adit') === 'adit' && D.mineGroup('Mine Shaft') === 'shaft' && D.mineGroup('Prospect Pit') === 'prospect'
     && D.mineGroup('Gravel Pit') === 'pit' && D.mineGroup('Tailings') === 'dump' && D.mineGroup('Coal Mine') === 'mine');
  const mv = D.LAYER_BY_KEY.mvum;
  const mf = { kind: 'line', src: 'mvum-trails', props: { name: 'Test Trail', id: '101', symbol: 8, passengervehicle: null, atv: 'open', atv_datesopen: '06/01-10/31', motorcycle: 'open', motorcycle_datesopen: '06/01-10/31', fourwd_gt50inches: 'open', fourwd_gt50_datesopen: '07/01-09/30' }, parts: [] };
  const mi = mv.info(mf);
  ok('MVUM card: rule, seasonal, who may drive and when', /50" or less/.test(mi.rows.find(r => r[0] === 'Rule')[1]) && /seasonal/.test(mi.rows.find(r => r[0] === 'Rule')[1])
     && mi.rows.find(r => r[0] === 'Open to')[1] === '4WD over 50" (07/01-09/30); ATVs (06/01-10/31); Motorcycles (06/01-10/31)', mi.rows);
  ok('MRDS link from its id when the copy has no url field', /show-mrds\.php\?dep_id=10012345$/.test(D.LAYER_BY_KEY.mines.info({ src: 'mrds', props: { dep_id: '10012345' } }).link));
  ok('claims and MVUM ask for all fields (their servers fail on a field list)', D.LAYER_BY_KEY.claims.sources[0].fields === '*' && D.LAYER_BY_KEY.mvum.sources.every(s => s.fields === '*'));
  ok('MVUM look: trails dashed, seasonal marked', (s => s.dash && s.seasonal)(mv.style(mf)));
  const sp = D.LAYER_BY_KEY.springs.info({ props: { SPRING_NAME: 'Test Warm Spring', TEMP_C: 41, TEMP_F: 106 } });
  ok('spring card: temperature both ways', sp.rows.find(r => r[0] === 'Temperature')[1] === '41 °C / 106 °F');
  const fo = D.LAYER_BY_KEY.fossils.info({ props: { collection_no: 123, collection_name: 'Test beds', early_interval: 'Early Permian', late_interval: 'Early Permian', max_ma: 298.9, min_ma: 273 } });
  ok('fossil card: age once, Ma range, PBDB link', fo.rows.find(r => r[0] === 'Age')[1] === 'Early Permian, 298.9–273 Ma' && /collection_no=123$/.test(fo.link));
  ok('fossil link only for a number', !D.LAYER_BY_KEY.fossils.info({ props: { collection_no: '1&x=2' } }).link);

  // FLEX Field items
  const feats = {
    mines: [{ kind: 'point', src: 'usmin', props: { ftr_type: 'Adit', ftr_name: 'Test adit' }, parts: [[[-100.25, 45.5]]] },
            { kind: 'point', src: 'mrds', props: { site_name: 'Far away', dev_stat: 'Producer' }, parts: [[[-100.25, 47.5]]] }],
    claims: [{ kind: 'area', src: 'claims', props: { CSE_NAME: 'Test #1', CSE_NR: 'XX101' }, parts: [[[-100.3, 45.5], [-100.29, 45.5], [-100.29, 45.51], [-100.3, 45.5]]] }],
    roads: [{ kind: 'line', props: { class: 'track', name: 'Sample Ridge Rd' }, parts: [[[-100.3, 45.5], [-100.2, 45.5]]] },
            { kind: 'line', props: { class: 'minor' }, parts: [[[-100.3, 45.52], [-100.2, 45.52]]] }],
  };
  const keep = (kind, ll) => ll.some(c => c[0] > -101 && c[0] < -100 && c[1] > 45 && c[1] < 46);
  const fi = D.fieldItems(feats, keep);
  ok('field: "Map layers" first, then a folder per layer that has something', fi.folders.map(f => f.name).join() === 'Map layers,Mines,Mining claims,Roads' && fi.folders.slice(1).every(f => f.parent === 'ref:'), fi.folders);
  ok('field: outside the area left out', fi.items.length === 4 && !fi.items.some(i => i.name === 'Far away'), fi.items.map(i => i.name));
  ok('field: unique ids in the layer\'s folder', new Set(fi.items.map(i => i.id)).size === 4 && fi.items.every(i => i.folder.startsWith('ref:')));
  const adit = fi.items.find(i => i.name === 'Test adit');
  ok('field: an adit is a triangle in the accent colour, with its card as a note', adit.symbol === 'triangle' && adit.colour === '#ff6b3d' && /Type: Adit/.test(adit.note), adit);
  ok('field: an unnamed road has no label', fi.items.find(i => i.folder === 'ref:roads' && !i.name).label === false);
  const capped = D.fieldItems(feats, keep, { maxItems: 2 });
  ok('field: the item cap, counted', capped.items.length === 2 && capped.cut === 2);

  // …and the exporter keeps them (viewer_inline.clean_features)
  try {
    const py = 'import json,sys; sys.path.insert(0, sys.argv[1]); from viewer_inline import clean_features as c; r=c(json.loads(sys.stdin.read())); print(json.dumps([len(r["items"]), [f["name"] for f in r["folders"]]]))';
    const outp = JSON.parse(execFileSync('python3', ['-I', '-c', py, path.join(__dirname, '..')], { input: JSON.stringify({ folders: fi.folders, items: fi.items }) }).toString());
    ok('exporter keeps every map-layer item and folder', outp[0] === 4 && outp[1].join() === 'Map layers,Mines,Mining claims,Roads', outp);
  } catch (e) { ok('python3 exporter check ran', false, e.message.slice(0, 200)); }

  // ── ref-layers.js with stand-ins: fetch, a canvas, Cesium ──
  const calls = [];
  const mvt = Buffer.from(buf);
  global.fetch = async u => {
    const target = decodeURIComponent(String(u).replace(/^\/proxy\?url=/, ''));
    calls.push(target);
    const J = o => ({ ok: true, json: async () => o });
    if (target === 'https://tiles.openfreemap.org/planet') return J({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] });
    if (target.startsWith('https://tiles.openfreemap.org/planet/test/')) return { ok: true, arrayBuffer: async () => mvt.buffer.slice(mvt.byteOffset, mvt.byteOffset + mvt.length) };
    if (target.includes('Mineral_Resource_Data_System')) return { ok: false, status: 500 };
    if (target.includes('USMin_Prospect')) return J({ error: { code: 503, message: "User couldn't access this resource" } });
    if (target.includes('USMin_Symbols') && target.includes('outFields=ftr_type')) return J({ error: { code: 400, message: 'Failed to execute query.' } });
    if (target.includes('USMin')) return J({ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [-100.25, 45.5] }, properties: { ftr_type: 'Adit', ftr_name: '<b>Test</b> adit' } }] });
    return J({ type: 'FeatureCollection', features: [] });
  };
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 40 }) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }), querySelector: () => null };
  class Info { }
  global.Cesium = { WebMercatorTilingScheme: class { constructor() { this.rectangle = {}; } }, Event: class {}, Credit: class { constructor(t) { this.t = t; } },
    ImageryLayerFeatureInfo: Info, Cartographic: { fromDegrees: (a, b) => ({ a, b }) } };
  const RL = await import('../client/src/modules/ref-layers.js');
  ok('catalog: six entries in the Reference group', RL.refCatalog().length === 6 && RL.refCatalog().every(e => e.group === 'Reference'));
  const prov = RL.refCatalog().find(e => e.ref === 'mines').createProvider();
  const zx = Math.floor(D.lonToX(-100.25, 14)), zy = Math.floor(D.latToY(45.5, 14));
  const far = await prov.requestImage(0, 0, 3);
  ok('below its zoom: nothing fetched, an empty tile', far.width === 1 && calls.length === 0 && RL.refNote('Mines (USGS)') === 'zoom in');
  const tile = await prov.requestImage(zx, zy, 14);
  ok('a tile drawn even when one of two sources fails', tile.width === 512 && RL.refNote('Mines (USGS)') === 'some left out here', RL.refStatus('Mines (USGS)'));
  ok('…its data asked for at the layer\'s data zoom (z12 box)', calls.some(c => c.includes('USMin') && c.includes('/query?')));
  ok('…USMIN: the first address down, the second retried with all fields, and that kept', calls.some(c => c.includes('USMin_Symbols') && c.includes('outFields=*')), calls.filter(c => /USMin/.test(c)));
  ok('…MRDS: all three addresses tried', ['FeatureServer/3', 'MapServer/3', 'Hosted/Mineral_Resource_Data_System/FeatureServer/0'].every(a => calls.some(c => c.includes(a))));
  const before = calls.length; await prov.requestImage(zx + 4, zy, 14);
  ok('…the next data tile goes straight to the address that answered', calls.slice(before).filter(c => /USMin/.test(c)).length === 1 && calls.slice(before).filter(c => /USMin/.test(c)).every(c => c.includes('USMin_Symbols') && c.includes('outFields=*')), calls.slice(before));
  const picked = await prov.pickFeatures(zx, zy, 14, -100.25 * Math.PI / 180, 45.5 * Math.PI / 180);
  ok('click: the adit\'s card, its name escaped', picked.length === 1 && /^<b>Test<\/b> adit/.test(picked[0].name) && /&lt;b&gt;Test&lt;\/b&gt; adit/.test(picked[0].description), picked[0]);
  const none = await prov.pickFeatures(zx, zy, 14, -100.20 * Math.PI / 180, 45.45 * Math.PI / 180);
  ok('click away from anything: no card', none.length === 0);

  calls.length = 0;
  const col = await RL.collect(['mines', 'roads'], [-100.26, 45.49, -100.24, 45.51], () => true, () => {});
  ok('export: the failing service is named in a note, the other one goes in', col.notes.some(n => /^Mines \(MRDS\): not answering \(HTTP 500\)/.test(n)) && col.items.some(i => i.folder === 'ref:mines'), col.notes);
  ok('export: roads from the vector tiles, a named one and unnamed ones', col.items.some(i => i.folder === 'ref:roads' && i.name === 'Sample Ridge Rd') && col.items.some(i => i.folder === 'ref:roads' && i.label === false), col.items.map(i => i.name));
  ok('export: the named track not drawn twice (no unnamed copy of it)', col.items.filter(i => i.folder === 'ref:roads' && i.colour === D.ROAD_CLASSES.track[0]).every(i => i.name === 'Sample Ridge Rd'));
  global.fetch = async () => ({ ok: false, status: 503 });
  const col2 = await RL.collect(['claims'], [-100.26, 45.49, -100.24, 45.51]);
  ok('export: a layer that fails is left out with a note, nothing thrown', col2.items.length === 0 && /Mining claims: not answering \(HTTP 503\)/.test(col2.notes[0]), col2.notes);

  // ── your own ArcGIS feature layer (custom-layers.js kind 'features') ──
  calls.length = 0;
  global.fetch = async u => { calls.push(String(u)); return { ok: true, json: async () => ({ type: 'FeatureCollection', features: [
    { geometry: { type: 'Point', coordinates: [-100.25, 45.5] }, properties: { OBJECTID: 7, SITE_NAME: 'Test <site>', kind: 'spring' } }] }) }; };
  const cprov = RL.customProvider({ id: 'feat-abc', name: 'My sites', url: 'https://gis.example.com/arcgis/rest/services/Sites/FeatureServer/0?token=T1' });
  const ctile = await cprov.requestImage(zx, zy, 14);
  ok('own feature layer: drawn, asked at its own server (not the proxy), all fields, token kept', ctile.width === 512 && calls.length === 1 && calls[0].startsWith('https://gis.example.com/arcgis/rest/services/Sites/FeatureServer/0/query?')
     && calls[0].includes('outFields=*') && calls[0].endsWith('&token=T1'), calls);
  const cpick = await cprov.pickFeatures(zx, zy, 14, -100.25 * Math.PI / 180, 45.5 * Math.PI / 180);
  ok('own feature layer: the card names it by its name field, escaped, without the object id', cpick.length === 1 && cpick[0].name.startsWith('Test <site>') && /Test &lt;site&gt;/.test(cpick[0].description) && !/OBJECTID/.test(cpick[0].description) && /spring/.test(cpick[0].description), cpick[0]);
  ok('own feature layer: listed for the export while it is on the map', RL.customList(new Set(['My sites'])).length === 1 && RL.customList(new Set(['Other'])).length === 0 && RL.customList(new Set(['My sites']))[0].key === 'c:feat-abc');
  const col3 = await RL.collect(['c:feat-abc', 'nope'], [-100.26, 45.49, -100.24, 45.51]);
  ok('own feature layer: into the export under its own folder', col3.items.length === 1 && col3.folders.map(f => f.name).join() === 'Map layers,My sites' && col3.items[0].folder === 'ref:c-feat-abc' && col3.items[0].name === 'Test <site>', col3);

  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.stack); process.exit(1); });
