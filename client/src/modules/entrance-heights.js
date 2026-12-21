/* entrance-heights.js — the entrance heights check (window._entranceHeights), no DOM.
 *
 * A cave is held on the map by its entrances: the station its file is placed at (place.lat/lon/elev) and every
 * station pinned at another entrance (place.controlPoints). Those heights were read once, from whatever terrain
 * was loaded that day, or typed into a marker's tag (z=). The check asks the terrain that is loaded NOW at each
 * of those spots and says how far apart the two are, so a cave hanging above the ground or sunk into it after a
 * better DEM came in is seen, with the numbers. It reads only; nothing is changed by the check itself.
 *
 *   rows(cavefiles, tags)      -> the spots to check, one per placed station, pinned station and unplaced marker
 *   judge(row, ground, tol)    -> the row with the ground's answer and a verdict
 *   summary(judged)            -> counts by verdict, and the worst difference
 *   line(j)                    -> one row as a sentence
 *
 * Heights are in the frame the map uses (the terrain's own), as the stored ones are. Positive difference = the
 * stored height is ABOVE the ground now.
 *
 * Classic script (window._entranceHeights) and CommonJS (tools/test_entrance_heights.js).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root._entranceHeights = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TOL_M = 2;                       // a difference up to this is called a match
  const SAME_DEG = 1e-5;                 // a marker and a placement closer than this are the same spot (about 1 m)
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
      out.push({ file: t.file || '', cave: t.cave || t.file || '', station: t.station || '', role: 'marker', lon: t.at[0], lat: t.at[1], stored: null, zTag: t.z, point: t.point || '' });
    });
    return out;
  }

  /** One row against the ground. ground: { h, t, exact } (ground-height.js measure), or null when nothing answered.
   *  Verdict: 'ok' | 'off' (further than tol) | 'unknown' (no terrain there, or only a coarse reading) | 'skipped' (utm). */
  function judge(row, ground, tol) {
    tol = num(tol) == null ? TOL_M : tol;
    const j = Object.assign({}, row, { ground: null, terrain: '', dStored: null, dTag: null, worst: null, verdict: 'unknown', why: '' });
    if (row.role === 'utm') { j.verdict = 'skipped'; j.why = 'placed by the file’s own coordinates'; return j; }
    const t = ground && ground.t != null ? String(ground.t) : '';
    j.terrain = t;
    j.patch = t.indexOf('+') >= 0;                       // a terrain patch (a DEM of the project) answers here
    if (!ground || num(ground.h) == null) { j.why = 'the terrain gave no height here'; return j; }
    if (t === 'flat') { j.why = 'no terrain is loaded'; return j; }
    j.ground = ground.h;
    if (ground.exact === false) { j.why = 'only a coarse reading of the terrain (not its finest level)'; }
    if (row.stored != null) j.dStored = +(row.stored - ground.h).toFixed(2);
    if (row.zTag != null) j.dTag = +(row.zTag - ground.h).toFixed(2);
    const ds = [j.dStored, j.dTag].filter(d => d != null);
    if (!ds.length) { j.why = 'no height is stored for this entrance'; return j; }
    j.worst = ds.reduce((a, d) => (Math.abs(d) > Math.abs(a) ? d : a), 0);
    if (ground.exact === false) return j;                // a coarse reading proves nothing either way
    j.verdict = Math.abs(j.worst) > tol ? 'off' : 'ok';
    return j;
  }

  function summary(judged) {
    const s = { n: 0, ok: 0, off: 0, unknown: 0, skipped: 0, worst: null };
    (judged || []).forEach(j => {
      s.n++; s[j.verdict] = (s[j.verdict] || 0) + 1;
      if (j.verdict === 'off' && (s.worst == null || Math.abs(j.worst) > Math.abs(s.worst.worst))) s.worst = j;
    });
    return s;
  }

  const m = v => v.toFixed(1) + ' m';
  const side = d => (Math.abs(d) < 0.05 ? 'on the ground' : m(Math.abs(d)) + (d > 0 ? ' above the ground' : ' below the ground'));
  /** A row as a sentence: what is stored, what the ground says now, how far apart. */
  function line(j) {
    if (j.verdict === 'skipped') return 'Not checked: ' + j.why + '.';
    const parts = [];
    if (j.stored != null) parts.push((j.role === 'pinned' ? 'Pinned at ' : 'Placed at ') + m(j.stored));
    if (j.zTag != null) parts.push('marker says ' + m(j.zTag));
    if (j.ground == null) return (parts.length ? parts.join(' · ') + ' · ' : '') + 'Ground unknown: ' + (j.why || 'no answer') + '.';
    parts.push('ground now ' + m(j.ground) + (j.patch ? ' (project DEM)' : ' (world terrain)'));
    if (j.dStored != null) parts.push(side(j.dStored));
    if (j.dTag != null && (j.dStored == null || Math.abs(j.dTag - j.dStored) >= 0.05)) parts.push('marker ' + side(j.dTag));
    if (j.verdict === 'unknown' && j.why) parts.push(j.why);
    return parts.join(' · ');
  }

  return { TOL_M, rows, judge, summary, line };
});
