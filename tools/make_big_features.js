// A made-up, large set of surface features (points, tracks, areas, folders) to see how FLEX copes with a
// whole GPS-app account's worth of data. Everything is invented: a fixed seed, generic names, and the example
// centre the other tools use (45.1234, -100.5678). No real data is read.
//
//   node tools/make_big_features.js --out /tmp/big [options]
//   --points 40000    points; most in clusters, some loose, some pairs only 1 to 2 m apart (separate things, not duplicates)
//   --tracks 6000     lines, with GPS-track lengths (median ~700 vertices, a few over 10 000)
//   --areas 300       polygons
//   --folders 400     folders, two levels deep, sizes very uneven (one holds ~15 % of everything); ~12 % of items in no folder
//   --span 250        side of the square everything lies in, km
//   --seed 1
//   --formats log,geojson,kml   what to write:
//       log      project.jsonl  the project's own records (group.set / feature.set), for POST /api/lib/merge?scope=p-<id>
//       geojson  features.geojson   (folder path in properties.folder)
//       kml      features.kml       (nested <Folder>s, what 📍 Surface › Import reads with folders kept)
// Prints one JSON line with the counts and file sizes. Also usable as a module: require(...).generate(opts).
'use strict';
const fs = require('fs'), path = require('path');

function rng(seed) { let a = seed >>> 0 || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const LAT0 = 45.1234, LON0 = -100.5678, M_LAT = 110540, M_LON = 111320 * Math.cos(LAT0 * Math.PI / 180);
const WORDS = ['Pit', 'Sink', 'Spring', 'Hole', 'Shelter', 'Crack', 'Blowhole', 'Arch', 'Dig', 'Lead', 'Cairn', 'Camp', 'Gate', 'Parking', 'Outcrop', 'Seep', 'Shaft', 'Alcove', 'Depression', 'Swallet'];
const NOTES = ['check again in spring', 'small, did not enter', 'air movement', 'seen on the hillshade, not visited', 'needs a rope', 'filled with leaves', 'taken from an old list', 'two openings', 'water flowing in', 'too tight'];
const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#30b0c7', '#007aff', '#5856d6', '#af52de', '#a2845e'];

function generate(opts = {}) {
  const N_P = opts.points ?? 40000, N_T = opts.tracks ?? 6000, N_A = opts.areas ?? 300, N_F = opts.folders ?? 400, SPAN = (opts.span ?? 250) * 1000;
  const R = rng(opts.seed ?? 1);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
  const pick = a => a[Math.floor(R() * a.length)];
  const ll = (x, y) => [+(LON0 + x / M_LON).toFixed(7), +(LAT0 + y / M_LAT).toFixed(7)];
  const ground = (x, y) => +(600 + 250 * Math.sin(x / 9000) * Math.cos(y / 7000) + 40 * Math.sin(x / 800 + y / 1100)).toFixed(1);
  let nid = 0;
  const id = p => p + (nid++).toString(36).padStart(6, '0');

  // Folders: ~10 % top-level, the rest inside one of them. Weights follow a power law, so sizes are very uneven.
  const groups = [];
  const nTop = Math.max(1, Math.round(N_F * 0.1));
  for (let i = 0; i < N_F; i++) {
    const top = i < nTop;
    groups.push({ id: id('g'), name: (top ? 'Area ' : 'Trip ') + (i + 1), parent: top ? '' : groups[Math.floor(R() * nTop)].id, color: R() < 0.4 ? pick(COLORS) : '', w: 1 / Math.pow(i + 1, 0.9) });
  }
  const wsum = groups.reduce((s, g) => s + g.w, 0);
  // Each folder has a home spot, so a folder's things are near each other (as trips are).
  groups.forEach(g => { g.x = (R() - 0.5) * SPAN * 0.9; g.y = (R() - 0.5) * SPAN * 0.9; g.r = 300 + R() * R() * 6000; });
  const folder = () => { if (R() < 0.12) return null; let t = R() * wsum; for (const g of groups) { t -= g.w; if (t <= 0) return g; } return groups[0]; };
  const pathOf = g => { if (!g) return []; const p = g.parent && groups.find(x => x.id === g.parent); return (p ? [p.name] : []).concat([g.name]); };

  const features = [];
  // Points
  for (let i = 0; i < N_P; i++) {
    const g = folder();
    let x, y;
    if (i > 10 && R() < 0.03) { const o = features[Math.floor(R() * features.length)]; const a = R() * 6.283, d = 1 + R(); x = o._x + d * Math.cos(a); y = o._y + d * Math.sin(a); }      // 1 to 2 m from another: a separate thing
    else if (g && R() < 0.85) { x = g.x + gauss() * g.r; y = g.y + gauss() * g.r; }
    else { x = (R() - 0.5) * SPAN; y = (R() - 0.5) * SPAN; }
    const f = { id: id('p'), kind: 'point', name: R() < 0.06 ? '' : pick(WORDS) + ' ' + (1 + Math.floor(R() * 900)), desc: R() < 0.4 ? pick(NOTES) : '', group: g ? g.id : '', coords: [ll(x, y).concat([ground(x, y)])], _x: x, _y: y, _g: g };
    if (R() < 0.25) f.style = { color: pick(COLORS) };
    features.push(f);
  }
  // Tracks: a walk with a heading that drifts, a vertex every 4 to 14 m.
  let verts = 0;
  for (let i = 0; i < N_T; i++) {
    const g = folder();
    const n = Math.max(20, Math.min(25000, Math.round(Math.exp(Math.log(700) + 1.0 * gauss()))));
    let x = g ? g.x + gauss() * g.r : (R() - 0.5) * SPAN, y = g ? g.y + gauss() * g.r : (R() - 0.5) * SPAN, h = R() * 6.283;
    const coords = new Array(n);
    for (let k = 0; k < n; k++) { coords[k] = ll(x, y).concat([ground(x, y)]); h += gauss() * 0.25; const s = 4 + R() * 10; x += s * Math.cos(h); y += s * Math.sin(h); }
    verts += n;
    const f = { id: id('t'), kind: 'line', name: 'Track ' + (i + 1), desc: R() < 0.15 ? pick(NOTES) : '', group: g ? g.id : '', coords, _g: g };
    if (R() < 0.25) f.style = { color: pick(COLORS) };
    features.push(f);
  }
  // Areas
  for (let i = 0; i < N_A; i++) {
    const g = folder(), cx = g ? g.x + gauss() * g.r : (R() - 0.5) * SPAN, cy = g ? g.y + gauss() * g.r : (R() - 0.5) * SPAN;
    const n = 5 + Math.floor(R() * 55), rad = 50 + R() * 1500, coords = [];
    for (let k = 0; k < n; k++) { const a = k / n * 6.283, r = rad * (0.7 + 0.6 * R()); coords.push(ll(cx + r * Math.cos(a), cy + r * Math.sin(a)).concat([0])); }
    verts += n;
    features.push({ id: id('a'), kind: 'area', name: 'Area ' + (i + 1), desc: '', group: g ? g.id : '', coords, _g: g });
  }
  return { groups, features, verts, pathOf };
}

// The project's own records, as a device's log (for POST /api/lib/merge).
function toLog(data, { dev = 'bigtest', who = 'T', t = '2000-01-01T00:00:00.000Z' } = {}) {
  let seq = 0; const out = [];
  const add = (op, d) => { seq++; out.push(JSON.stringify(Object.assign({ t, who, op }, d, { id: dev + '.' + seq, dev, seq }))); };
  data.groups.forEach(g => add('group.set', Object.assign({ group: g.id, name: g.name, parent: g.parent }, g.color ? { color: g.color } : {})));
  data.features.forEach(f => add('feature.set', Object.assign({ feature: f.id, kind: f.kind, name: f.name, desc: f.desc, group: f.group, coords: f.coords }, f.style ? { style: f.style } : {}, f.kind === 'point' ? { hsrc: { k: 'file', fileH: f.coords[0][2] } } : {})));
  return out;
}
function toGeoJSON(data) {
  return { type: 'FeatureCollection', features: data.features.map(f => ({ type: 'Feature', properties: Object.assign({ name: f.name, description: f.desc, folder: data.pathOf(f._g).join('/') }, f.style ? { 'marker-color': f.style.color, stroke: f.style.color } : {}),
    geometry: f.kind === 'point' ? { type: 'Point', coordinates: f.coords[0] } : f.kind === 'line' ? { type: 'LineString', coordinates: f.coords } : { type: 'Polygon', coordinates: [f.coords.concat([f.coords[0]])] } })) };
}
function toKML(data) {
  const x = s => String(s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const cs = c => c.map(p => p[0] + ',' + p[1] + ',' + (p[2] || 0)).join(' ');
  const pm = f => `<Placemark><name>${x(f.name)}</name>${f.desc ? `<description>${x(f.desc)}</description>` : ''}` + (f.kind === 'point' ? `<Point><coordinates>${cs(f.coords)}</coordinates></Point>`
    : f.kind === 'line' ? `<LineString><tessellate>1</tessellate><coordinates>${cs(f.coords)}</coordinates></LineString>` : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${cs(f.coords.concat([f.coords[0]]))}</coordinates></LinearRing></outerBoundaryIs></Polygon>`) + '</Placemark>\n';
  const by = new Map(); data.features.forEach(f => { const k = f.group || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(f); });
  const fold = g => `<Folder><name>${x(g.name)}</name>\n${(by.get(g.id) || []).map(pm).join('')}${data.groups.filter(c => c.parent === g.id).map(fold).join('')}</Folder>\n`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Made-up features</name>\n${(by.get('') || []).map(pm).join('')}${data.groups.filter(g => !g.parent).map(fold).join('')}</Document></kml>\n`;
}

module.exports = { generate, toLog, toGeoJSON, toKML, LAT0, LON0 };

if (require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
  const num = k => (arg(k) == null ? undefined : +arg(k));
  const out = arg('out');
  if (!out) { console.error('usage: node tools/make_big_features.js --out <folder> [--points N --tracks N --areas N --folders N --span KM --seed N --formats log,geojson,kml]'); process.exit(2); }
  const formats = String(arg('formats', 'log,geojson,kml')).split(',');
  const data = generate({ points: num('points'), tracks: num('tracks'), areas: num('areas'), folders: num('folders'), span: num('span'), seed: num('seed') });
  fs.mkdirSync(out, { recursive: true });
  const sizes = {};
  const put = (name, text) => { fs.writeFileSync(path.join(out, name), text); sizes[name] = fs.statSync(path.join(out, name)).size; };
  if (formats.includes('log')) put('project.jsonl', toLog(data).join('\n') + '\n');
  if (formats.includes('geojson')) put('features.geojson', JSON.stringify(toGeoJSON(data)));
  if (formats.includes('kml')) put('features.kml', toKML(data));
  console.log(JSON.stringify({ folders: data.groups.length, points: data.features.filter(f => f.kind === 'point').length, tracks: data.features.filter(f => f.kind === 'line').length,
    areas: data.features.filter(f => f.kind === 'area').length, vertices: data.verts, largestFolder: Math.max(...data.groups.map(g => data.features.filter(f => f.group === g.id).length).slice(0, 5)), sizes }));
}
