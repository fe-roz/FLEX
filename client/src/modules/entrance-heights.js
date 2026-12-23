/* entrance-heights.js — the entrance heights check (window._entranceHeights), no DOM.
 *
 * A cave is held on the map by its entrances: the station its file is placed at (place.lat/lon/elev) and every
 * station pinned at another entrance (place.controlPoints). Entrances are tied to the LiDAR, so the check is
 * against the LiDAR and nothing else: for each of those spots it reads the returns of the loaded point clouds
 * within RADIUS_M metres (on the map) and says how far the stored height is from the nearest return, which class
 * that return is and which cloud it came from, with the count of returns of every class around it.
 *
 * EVERY return of EVERY class is read and counted: ground, vegetation, unclassified, and above all the noise
 * classes (7 low noise, 18 high noise), where entrances tend to show. Nothing is filtered, thinned or left out, and
 * the class switches of the LiDAR panel do not change what is read here.
 *
 * The terrain is never the judge: with no point cloud loaded, or no return near the spot, the answer is "unknown".
 * The check reads only. It offers no way to change a height: those are tied by hand.
 *
 *   rows(cavefiles, tags)        -> the spots to check, one per placed station, pinned station and unplaced marker
 *   read(clouds, spots, env)     -> Promise<[sample] | null>, the returns around each spot (Potree profile requests)
 *   newSample(names), addReturns(...)   the sample a spot's returns are gathered in
 *   judge(row, sample, tol)      -> the row with the LiDAR's answer and a verdict
 *   summary(judged)              -> counts by verdict, and the worst
 *   line(j), classLine(j)        -> one row as sentences
 *
 * Heights are as the map draws the cloud (its height correction and per-cloud fix included), the frame the stored
 * heights are in. "Above" = the stored height is higher than the return.
 *
 * Classic script (window._entranceHeights) and CommonJS (tools/test_entrance_heights.js).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root._entranceHeights = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TOL_M = 2;                       // the nearest return further than this (in 3D) from the stored height is flagged
  const RADIUS_M = 3;                    // returns within this distance on the map are read
  const READ_MS = 30000;                 // a reading that takes longer is given up (and says so)
  const SAME_DEG = 1e-5;                 // a marker and a placement closer than this are the same spot (about 1 m)
  // ASPRS class names (as the LiDAR panel's switches name them); any other code is shown by its number.
  const CLASS = { 0: 'never classified', 1: 'unclassified', 2: 'ground', 3: 'low vegetation', 4: 'medium vegetation', 5: 'high vegetation',
    6: 'building', 7: 'low noise', 8: 'key-point', 9: 'water', 12: 'overlap', 17: 'bridge', 18: 'high noise' };
  const className = c => CLASS[c] || 'class ' + c;
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const bare = f => String(f || '').replace(/\.[a-z0-9]{1,5}$/i, '');   // a file's name without its extension, when no marker names the cave
  const same = (a, b) => Math.abs(a.lat - b.lat) < SAME_DEG && Math.abs(a.lon - b.lon) < SAME_DEG;

  /** The spots to check.
   *  cavefiles: { <file>: { removed?, place: { mode, station, lat, lon, elev, controlPoints: [{ station, lat, lon, elev }] } } }
   *  tags: entrance markers as project-features.js scanTags gives them ([{ cave, cid, file, station, point, at: [lon, lat], z? }]).
   *  A row: { file, cave, station, role: 'placed' | 'pinned' | 'marker' | 'utm', lon, lat, stored, zTag, point }.
   *  'marker' = a marker with a z that holds no station yet; 'utm' = a file placed by its own coordinates (not checked). */
  function rows(cavefiles, tags) {
    const out = [], used = new Set();
    const tagFor = (file, station, at) => (tags || []).find(t => t && t.file === file && t.station === station && t.at && same({ lon: t.at[0], lat: t.at[1] }, at));
    Object.keys(cavefiles || {}).sort().forEach(file => {
      const cf = cavefiles[file], pl = cf && !cf.removed && cf.place;
      if (!pl) return;
      if (pl.mode !== 'anchor') { out.push({ file, cave: bare(file), station: '', role: 'utm', lon: null, lat: null, stored: null, zTag: null, point: '' }); return; }
      const add = (role, s) => {
        if (num(s.lat) == null || num(s.lon) == null) return;
        const t = tagFor(file, s.station, s);
        if (t) used.add(t);
        out.push({ file, cave: (t && t.cave) || bare(file), station: s.station || '', role, lon: s.lon, lat: s.lat, stored: num(s.elev), zTag: t ? num(t.z) : null, point: (t && t.point) || '' });
      };
      add('placed', pl);
      (pl.controlPoints || []).forEach(cp => cp && add('pinned', cp));
    });
    (tags || []).forEach(t => {
      if (!t || used.has(t) || !t.at || num(t.z) == null) return;
      out.push({ file: t.file || '', cave: t.cave || bare(t.file) || '', station: t.station || '', role: 'marker', lon: t.at[0], lat: t.at[1], stored: null, zTag: t.z, point: t.point || '' });
    });
    return out;
  }

  // ── The returns around a spot ────────────────────────────────────────────
  /** An empty sample: the clouds asked (by name), and for each return kept its distance on the map from the spot
   *  (dh, metres; dx and dy, its two parts along the cloud's own axes), its height (z), its class and the cloud it came from (src, an index into clouds). */
  function newSample(clouds) { return { clouds: (clouds || []).slice(), dh: [], dx: [], dy: [], z: [], cls: [], src: [], n: 0, partial: false }; }
  /** Returns from one cloud into a sample. xyz: triples in the cloud's frame less `add` (as Potree's profile request
   *  hands them); centre [x, y] of the spot in that frame; k = metres per unit of the frame there; zScale = the
   *  stretch the cloud is drawn with (heights are divided by it); cls = the class of each (none: all counted as 0,
   *  and the sample says the cloud has no classes). Every return within r metres is kept, whatever its class. */
  function addReturns(sample, xyz, count, add, centre, k, zScale, cls, src, r) {
    const ox = add ? add[0] : 0, oy = add ? add[1] : 0, oz = add ? add[2] : 0, zs = zScale || 1;
    r = r || RADIUS_M;
    if (!cls) sample.noClass = true;
    let took = 0;
    for (let i = 0; i < count; i++) {
      const dx = (xyz[i * 3] + ox - centre[0]) * k, dy = (xyz[i * 3 + 1] + oy - centre[1]) * k, d = Math.hypot(dx, dy);
      if (!(d <= r)) continue;
      sample.dh.push(d); sample.dx.push(dx); sample.dy.push(dy); sample.z.push((xyz[i * 3 + 2] + oz) / zs); sample.cls.push(cls ? Math.round(cls[i]) : 0); sample.src.push(src);
      took++;
    }
    sample.n += took;
    return took;
  }

  /** Read the returns around each spot from the given Potree point clouds, at full detail (Potree's own profile
   *  request loads every node at the spot, as 📊 Section does; what is on screen does not limit it).
   *  clouds: PointCloudOctree objects (the visible ones). spots: [{ lon, lat }].
   *  env: { proj4, frameDef (the scene's projection, else each cloud's own), vec(x, y) → a vector for the profile,
   *         r, timeoutMs, onProgress(done, total), nameOf(pc, i), serveOnce (default: section-math.js's) }.
   *  → null when no cloud can be read; else one sample per spot (sample.partial: the reading was cut short). */
  function read(clouds, spots, env) {
    env = env || {};
    const r = env.r || RADIUS_M, proj4 = env.proj4, vec = env.vec || ((x, y) => ({ x, y, z: 0 }));
    // Each node's returns once: Potree's request repeats them (section-math.js serveOnce). Without it nothing is read:
    // a count a thousand times too high is worse than no answer.
    const once = env.serveOnce || (typeof self !== 'undefined' && self._sectionMath && self._sectionMath.serveOnce);
    if (typeof once !== 'function') return Promise.resolve(null);
    const usable = (clouds || []).filter(pc => pc && typeof pc.getPointsInProfile === 'function');
    if (!usable.length || !proj4) return Promise.resolve(null);
    const names = usable.map((pc, i) => String((env.nameOf && env.nameOf(pc, i)) || pc.name || 'Point cloud ' + (i + 1)));
    const samples = spots.map(() => newSample(names));
    const reqs = [];
    let pending = 0, finished = 0, total = 0, stop = null;
    return new Promise(resolve => {
      const end = cut => {
        if (!stop) return;
        clearTimeout(stop.t); clearInterval(stop.p); stop = null;
        if (cut) { samples.forEach(s => { s.partial = true; }); reqs.forEach(q => { try { q.cancel && q.cancel(); } catch (_) {} }); }
        resolve(samples);
      };
      stop = { t: setTimeout(() => end(true), env.timeoutMs || READ_MS), p: null };
      usable.forEach((pc, src) => {
        let conv;
        try { conv = proj4(env.frameDef || pc.projection || 'EPSG:3857', 'WGS84'); } catch (_) { return; }
        const zs = pc.matrixWorld && pc.matrixWorld.elements ? pc.matrixWorld.elements[10] : 1;
        spots.forEach((s, si) => {
          // a short west-east line through the spot, 2r long and 2r wide: the square around it (the circle is cut in addReturns)
          const dLon = r / (111320 * Math.max(0.01, Math.cos(s.lat * Math.PI / 180)));
          let A, B, c;
          try { A = conv.inverse([s.lon - dLon, s.lat]); B = conv.inverse([s.lon + dLon, s.lat]); c = conv.inverse([s.lon, s.lat]); } catch (_) { return; }
          const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
          if (!(len > 0) || !isFinite(len)) return;
          const k = 2 * r / len;                                          // metres per unit of the cloud's frame here
          pending++; total++;
          let over = false;
          const done = () => { if (over) return; over = true; finished++; if (env.onProgress) try { env.onProgress(finished, total); } catch (_) {} if (--pending <= 0) end(false); };
          const cb = {
            onProgress: ev => {
              if (!stop) return;
              for (const seg of ev.points.segments) {
                const P = seg.points, n = P.numPoints, pos = P.data.position;
                if (!n || !pos) continue;
                addReturns(samples[si], pos, n, [pc.position.x, pc.position.y, pc.position.z], c, k, zs, P.data.classification, src, r);
              }
            },
            onFinish: done, onCancel: done,
          };
          try { reqs.push(once(pc.getPointsInProfile({ points: [vec(A[0], A[1]), vec(B[0], B[1])], width: 2 * r / k }, null, cb))); }
          catch (e) { done(); }
        });
      });
      if (!total) { clearTimeout(stop.t); stop = null; resolve(null); return; }
      if (!stop) return;                                                  // every request answered at once
      // Potree moves a request on by one node a drawn frame; while the check reads (and only then) they are moved on here too.
      stop.p = setInterval(() => {
        const t0 = Date.now();
        try { for (let i = 0; i < 40 && Date.now() - t0 < 8 && stop; i++) for (const q of reqs) if (q && q.update && q.pointcloud && q.pointcloud.profileRequests && q.pointcloud.profileRequests.indexOf(q) >= 0) q.update(); } catch (_) {}
      }, 16);
    });
  }

  // ── The verdict ──────────────────────────────────────────────────────────
  /** The return nearest (in 3D) to a height at the spot. → { d (3D, metres), dz (height minus the return's), dh, cls, cloud } */
  function nearest(sample, h) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < sample.n; i++) { const d = Math.hypot(sample.dh[i], h - sample.z[i]); if (d < bd) { bd = d; best = i; } }
    if (best < 0) return null;
    return { d: +bd.toFixed(2), dz: +(h - sample.z[best]).toFixed(2), dh: +sample.dh[best].toFixed(2), z: sample.z[best], cls: sample.cls[best], cloud: sample.clouds[sample.src[best]] || '' };
  }
  /** One row against the LiDAR. sample: what read() gathered at the row's spot; null = no point cloud is loaded.
   *  Verdict: 'ok' | 'off' (the nearest return is further than tol) | 'unknown' (no LiDAR there, or no height stored)
   *  | 'skipped' (utm). j.classes: [[class code, count]…], every class met, most first. */
  function judge(row, sample, tol) {
    tol = num(tol) == null ? TOL_M : tol;
    const j = Object.assign({}, row, { n: 0, zmin: null, zmax: null, classes: [], clouds: sample ? sample.clouds.slice() : [], nearStored: null, nearTag: null, worst: null, partial: !!(sample && sample.partial), noClass: !!(sample && sample.noClass), verdict: 'unknown', why: '' });
    if (row.role === 'utm') { j.verdict = 'skipped'; j.why = 'placed by the file’s own coordinates'; return j; }
    if (!sample) { j.why = 'no point cloud is loaded'; return j; }
    j.n = sample.n;
    if (!sample.n) { j.why = `no return within ${RADIUS_M} m in ${sample.clouds.length === 1 ? 'the loaded cloud' : 'the ' + sample.clouds.length + ' loaded clouds'}` + (sample.partial ? ' (the reading was cut short)' : ''); return j; }
    const count = new Map();
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < sample.n; i++) { const z = sample.z[i]; if (z < lo) lo = z; if (z > hi) hi = z; count.set(sample.cls[i], (count.get(sample.cls[i]) || 0) + 1); }
    j.zmin = lo; j.zmax = hi;
    j.classes = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (row.stored != null) j.nearStored = nearest(sample, row.stored);
    if (row.zTag != null) j.nearTag = nearest(sample, row.zTag);
    const ns = [j.nearStored, j.nearTag].filter(Boolean);
    if (!ns.length) { j.why = 'no height is stored for this entrance'; return j; }
    j.worst = ns.reduce((a, x) => (x.d > a.d ? x : a)).d;
    j.verdict = j.worst > tol ? 'off' : 'ok';
    return j;
  }

  function summary(judged) {
    const s = { n: 0, ok: 0, off: 0, unknown: 0, skipped: 0, worst: null };
    (judged || []).forEach(j => {
      s.n++; s[j.verdict] = (s[j.verdict] || 0) + 1;
      if (j.verdict === 'off' && (s.worst == null || j.worst > s.worst.worst)) s.worst = j;
    });
    return s;
  }

  const m = v => v.toFixed(1) + ' m';
  const updown = dz => (Math.abs(dz) < 0.05 ? 'level with it' : m(Math.abs(dz)) + (dz > 0 ? ' above it' : ' below it'));
  const nearText = (x, many) => `nearest return ${m(x.d)} away (${updown(x.dz)}, ${className(x.cls)}${many && x.cloud ? ', ' + x.cloud : ''})`;
  /** A row as a sentence: what is stored, and the nearest return of the LiDAR to it. */
  function line(j) {
    if (j.verdict === 'skipped') return 'Not checked: ' + j.why + '.';
    const many = j.clouds.length > 1, parts = [];
    if (j.stored != null) parts.push((j.role === 'pinned' ? 'Pinned at ' : 'Placed at ') + m(j.stored) + (j.nearStored ? ' · ' + nearText(j.nearStored, many) : ''));
    if (j.zTag != null) parts.push('marker says ' + m(j.zTag) + (j.nearTag ? ' · ' + nearText(j.nearTag, many) : ''));
    if (!j.n) return (parts.length ? parts.join(' · ') + ' · ' : '') + 'LiDAR unknown: ' + (j.why || 'no answer') + '.';
    if (!parts.length) parts.push(j.why);
    return parts.join(' · ');
  }
  /** What the LiDAR has around the spot: how many returns, between which heights, of which classes, from which clouds. */
  function classLine(j) {
    if (!j.n) return '';
    const cls = j.noClass && j.classes.length === 1 && j.classes[0][0] === 0 ? 'no classes in this cloud' : j.classes.map(c => className(c[0]) + ' ' + c[1].toLocaleString('en-US')).join(', ');
    return `${j.n.toLocaleString('en-US')} return${j.n === 1 ? '' : 's'} within ${RADIUS_M} m, ${m(j.zmin)} to ${m(j.zmax)} · ${cls} · ${j.clouds.length === 1 ? j.clouds[0] : j.clouds.length + ' clouds: ' + j.clouds.join(', ')}` +
      (j.partial ? ' · the reading was cut short, there may be more' : '');
  }

  return { TOL_M, RADIUS_M, CLASS, className, rows, newSample, addReturns, read, nearest, judge, summary, line, classLine };
});
