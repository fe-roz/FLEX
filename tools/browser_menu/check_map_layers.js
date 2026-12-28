// Browser check of map layers from GeoTIFF files (custom-layers.js), in the whole app with a real Cesium globe and pictures
// made here for a made-up place: UTM, lon/lat and packed files stand where they should, a height file becomes a hillshade lit
// from the north-west, a file whose projection FLEX can't read is refused, and a layer comes and goes with its project. Not
// part of tools/test_*.js; what it needs and its options: cave_app.js. KMZ and GeoPDF: check_layer_files.js.
//
//   node tools/browser_menu/check_map_layers.js [--shot folder]
'use strict';
const zlib = require('zlib');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };

/** A GeoTIFF: pixels (w x h x bands bytes, or floats), its north-west corner, size of a pixel, EPSG code. */
function tiff({ w, h, data, floats, corner, px, epsg, geographic, nodata, deflate }) {
  let raw = floats ? Buffer.from(new Float32Array(data).buffer) : Buffer.from(data); const spp = floats ? 1 : 3;
  if (deflate) raw = zlib.deflateSync(raw);
  const S = 3, L = 4, D = 12, A = 2, tags = [[256, L, [w]], [257, L, [h]], [258, S, floats ? [32] : [8, 8, 8]], [259, S, [deflate ? 8 : 1]], [262, S, [floats ? 1 : 2]], [273, L, [0]], [277, S, [spp]], [278, L, [h]], [279, L, [raw.length]],
    [284, S, [1]], [339, S, floats ? [3] : [1, 1, 1]], [33550, D, [px, px, 0]], [33922, D, [0, 0, 0, corner[0], corner[1], 0]], [34735, S, [1, 1, 0, 3, 1024, 0, 1, geographic ? 2 : 1, 1025, 0, 1, 1, geographic ? 2048 : 3072, 0, 1, epsg]]];
  if (nodata != null) tags.push([42113, A, [...Buffer.from(nodata + '\0')]]);
  const size = { [S]: 2, [L]: 4, [D]: 8, [A]: 1 }, head = 8 + 2 + tags.length * 12 + 4, extra = []; let at = head;
  const ifd = Buffer.alloc(head); ifd.write('II'); ifd.writeUInt16LE(42, 2); ifd.writeUInt32LE(8, 4); ifd.writeUInt16LE(tags.length, 8);
  const put = (b, o, t, v) => (t === D ? b.writeDoubleLE(v, o) : t === L ? b.writeUInt32LE(v, o) : t === S ? b.writeUInt16LE(v, o) : b.writeUInt8(v, o));
  tags.forEach(([id, t, v], i) => {
    const o = 10 + i * 12, len = v.length * size[t]; ifd.writeUInt16LE(id, o); ifd.writeUInt16LE(t, o + 2); ifd.writeUInt32LE(v.length, o + 4);
    if (len <= 4) v.forEach((x, k) => put(ifd, o + 8 + k * size[t], t, x));
    else { const b = Buffer.alloc(len + (len % 2)); v.forEach((x, k) => put(b, k * size[t], t, x)); ifd.writeUInt32LE(at, o + 8); extra.push(b); at += b.length; }
  });
  ifd.writeUInt32LE(at, 10 + tags.findIndex(t => t[0] === 273) * 12 + 8);
  return Buffer.concat([ifd, ...extra, raw]).toString('base64');
}
// Four colours: red NW, green NE, blue SW, yellow SE.
const W = 120, H = 100, four = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) four.push(...(y < H / 2 ? (x < W / 2 ? [220, 30, 30] : [30, 200, 30]) : (x < W / 2 ? [30, 30, 220] : [230, 220, 30])));
// The middle is at 45 north, 99 west: the middle meridian of UTM zone 14, so 500000 east and 4982950.40 north (from the
// length of the meridian, 4984944.38 m, times 0.9996: worked out without FLEX's own code).
const LON = -99, LAT = 45, E0 = 500000, N0 = 4982950.40, UTM = { w: W, h: H, px: 10, corner: [E0 - W / 2 * 10, N0 + H / 2 * 10], epsg: 32614 };
const east = m => m / 78847, north = m => m / 111132;      // metres, in degrees at 45 north
// A round hill in the middle, 600 m high at most and as steep on every side; one corner without data.
const hill = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) hill.push(x < 20 && y < 20 ? -9999 : 600 - Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2) * 6);

(async () => {
  const { b, p, shot, PORT } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  /** The file through FLEX's own Add layer → Map file…: { id } or { error }. */
  const add = (t, name) => p.evaluate(async ([t, name]) => { const f = new File([Uint8Array.from(atob(t), c => c.charCodeAt(0))], name); try { return { id: await window._customLayers.addTiff(f) }; } catch (e) { return { error: e.message }; } }, [t, name]);
  /** The stored picture's colours at some places, metres east and north of the middle, by the bounds kept with it. */
  const colours = (id, at) => p.evaluate(async ([id, at]) => {
    const l = window._pj.P.layers[id], img = await createImageBitmap(await (await fetch('/api/lib/blob/' + l.blob)).blob()), c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const [w, s, e, n] = l.bounds; return at.map(([lon, lat]) => { const x = Math.floor((lon - w) / (e - w) * c.width), y = Math.floor((n - lat) / (n - s) * c.height); return x < 0 || y < 0 || x >= c.width || y >= c.height ? null : [...g.getImageData(x, y, 1, 1).data]; });
  }, [id, at.map(([e, n]) => [LON + east(e), LAT + north(n)])]);
  const name = c => (!c || c[3] < 128 ? '-' : c[0] > 150 && c[1] > 150 ? 'yellow' : c[0] > 150 ? 'red' : c[1] > 150 ? 'green' : c[2] > 150 ? 'blue' : '?');
  const shown = () => p.evaluate(() => { const L = window.cesiumViewer.imageryLayers, out = []; for (let i = 0; i < L.length; i++) if (L.get(i)._custom) out.push([L.get(i)._custom.id, L.get(i).show]); return out; });
  const inPj = () => p.evaluate(() => window.FlexLib.liveLayers(window._pj.P).map(l => l.id));
  // 25 m either side of where the colours meet, and 25 m inside the edges (600 m east and west, 500 m north and south)
  const inner = [[-25, 25], [25, 25], [-25, -25], [25, -25]], outer = [[-575, 475], [575, 475], [-575, -475], [575, -475]], four4 = 'red green blue yellow';

  const a = await add(tiff({ ...UTM, data: four }), 'utm.tif');
  let c = a.id ? (await colours(a.id, inner.concat(outer))).map(name) : [];
  ok('a UTM file stands where it should, to the pixel', c.slice(0, 4).join(' ') === four4 && c.slice(4).join(' ') === four4, [a, c]);
  ok('and nowhere else', a.id && (await colours(a.id, [[-640, 0], [640, 0], [0, 540], [0, -540]])).every(x => name(x) === '-'));
  const d = await add(tiff({ w: W, h: H, data: four.map(v => v ^ 1), px: 0.0001, corner: [LON - W / 2 * 0.0001, LAT + H / 2 * 0.0001], epsg: 4326, geographic: true }), 'lonlat.tif');
  c = d.id ? (await colours(d.id, inner)).map(name) : []; ok('a lon/lat file too', c.join(' ') === four4, [d, c]);
  const z = await add(tiff({ ...UTM, data: four.map(v => v ^ 2), deflate: true }), 'packed.tif');
  c = z.id ? (await colours(z.id, inner)).map(name) : []; ok('a packed (deflate) file too', c.join(' ') === four4, [z, c]);

  const r = await add(tiff({ ...UTM, floats: true, data: hill, nodata: -9999 }), 'heights.tif');
  const g = r.id ? await colours(r.id, [[-200, 200], [200, -200], [-280, 0], [0, 280], [-550, 450]]) : [];
  ok('a height file becomes a hillshade lit from the north-west: a hill looks like a hill, not a pit', g.length && g[0][0] > g[1][0] + 100 && Math.abs(g[2][0] - g[3][0]) < 12 && g[2][0] > g[1][0] && Math.abs(g[0][0] - g[0][2]) < 6, [r, g]);
  ok('nothing is drawn where the file has no data', g.length && g[4][3] === 0, g[4]);

  const n = (await inPj()).length, bad = await add(tiff({ ...UTM, data: four, epsg: 2225 }), 'feet.tif');
  ok('a projection FLEX can\'t read is refused, by its number, and nothing is kept', /EPSG:2225/.test(bad.error || '') && (await inPj()).length === n, [bad, n]);
  const none = await add(Buffer.from('not a picture at all, only words').toString('base64'), 'words.tif');
  ok('so is a file that isn\'t a TIFF', !!none.error && (await inPj()).length === n, none);

  // With its project
  const ids = [a.id, d.id, z.id, r.id];
  ok('all four are on the map and in the project', ids.every(Boolean) && (await shown()).filter(x => ids.includes(x[0]) && x[1]).length === 4 && (await inPj()).filter(x => ids.includes(x)).length === 4, [ids, await shown()]); await shot('layers');
  await p.evaluate(async port => { await fetch(`http://localhost:${port}/api/lib/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'other', name: 'Other test' }) }); await window._pj._setProject('other'); await window._customLayers.sync(true); }, PORT);
  ok('another project: none of them on the map', !(await shown()).some(x => ids.includes(x[0])), await shown());
  await p.evaluate(async id => { await window._pj._setProject('big'); window._customLayers.api.setView(id, { show: false }); await window._customLayers.sync(true); }, d.id);
  const s = await shown();
  ok('back again: all there, the one switched off stays off', ids.every(id => id === d.id ? !s.some(x => x[0] === id && x[1]) : s.some(x => x[0] === id && x[1])), s);

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
