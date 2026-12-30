/* passage-trips.js -- how many known trips went through each shot of a cave, and when it was last seen.
 *
 * Only surveys are known, so a "trip" is all surveys of one cave on one day (an undated survey is a trip of its own).
 * To get to its survey a trip came in at an entrance (marked by a person, never guessed) and took the EASIEST way, scored as
 * the routes of the viewer are: length, times more where it is narrow, low or steep. Every shot on that way and in the
 * survey gets one trip, and that day as "last seen" if it is newer.
 *   - A passage surveyed after the trip costs LATE times as much: it is used only where there is no older way.
 *   - Another way round a loop that costs up to LIMIT times the part it replaces is a "maybe": counted apart.
 *   - Surveys of other trips that run inside the same passage (a resurvey under other names) share one count.
 *   - An undated survey counts as a trip, but says nothing about when.
 * No DOM and no three.js in here: the viewer, FLEX Field and FLEX itself can use it. The work is a generator, so a page can do
 * it a slice at a time (runSoon) and keep answering taps. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PassageTrips = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FT = 0.3048, LIMIT = 1.5, LATE = 10;

  // ── What a shot costs (viewer.html routeCost with its default limits: a setting of one phone must not change the counts) ──
  const ramp = (x, pts) => {
    if (x >= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (x >= pts[i][0]) { const [a, s] = pts[i - 1], [b, t] = pts[i]; return s + (t - s) * (a - x) / (a - b); }
    return pts[pts.length - 1][1];
  };
  const NARROW = [[3 * FT, 0], [FT, 1]], LOW = [[6 * FT, 0], [4 * FT, 0.35], [2 * FT, 0.75], [FT, 1]];
  const steep = (deg, dz) => (deg >= 50 && Math.abs(dz) >= 10 * FT ? 0.3 + 0.7 * Math.pow((Math.min(90, deg) - 50) / 40, 0.7) : 0);
  /** Metres of easy walking one shot is worth. W, H: metres or null (not measured counts as easy). */
  function cost(len, W, H, dz) {
    const deg = Math.atan2(Math.abs(dz || 0), Math.sqrt(Math.max(0, len * len - (dz || 0) * (dz || 0)))) * 180 / Math.PI;
    return len * (1 + 4 * (W == null ? 0 : ramp(W, NARROW)) + 4 * (H == null ? 0 : ramp(H, LOW)) + 2.5 * steep(deg, dz || 0));
  }
  const tighter = (x, y) => (x == null ? y : y == null ? x : Math.min(x, y));
  const wider = (x, y) => (x == null ? y : y == null ? x : Math.max(x, y));

  // ── Dates ──
  /** 'YYYY-MM-DD' of a survey, or null. `date` wins; else the day at the end of its name, "… (2019-07-04)". 1900 is how importers say "no date". */
  function dayOf(date, name) {
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(date || '')) || /\((\d{4})-(\d\d)-(\d\d)\)\s*$/.exec(String(name || ''));
    if (!m || +m[1] <= 1900 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const dayNumber = day => Math.round(Date.parse(day + 'T00:00:00Z') / 864e5);
  /** A survey over the ground is not a passage. */
  const isSurface = name => /\bsurface survey\b/i.test(String(name || ''));

  // ── A heap of (node, distance) ──
  class Heap {
    constructor() { this.k = []; this.d = []; }
    push(k, d) {
      const K = this.k, D = this.d; let i = K.length; K.push(k); D.push(d);
      while (i) { const p = (i - 1) >> 1; if (D[p] <= d) break; K[i] = K[p]; D[i] = D[p]; i = p; }
      K[i] = k; D[i] = d;
    }
    pop() {
      const K = this.k, D = this.d, top = K[0], lk = K.pop(), ld = D.pop();
      if (K.length) {
        let i = 0;
        for (;;) { let c = 2 * i + 1; if (c >= K.length) break; if (c + 1 < K.length && D[c + 1] < D[c]) c++; if (D[c] >= ld) break; K[i] = K[c]; D[i] = D[c]; i = c; }
        K[i] = lk; D[i] = ld;
      }
      return top;
    }
  }

  // ── The same passage surveyed again ──
  // Shots of another trip whose line runs inside this shot's passage: the middle within half the wider measured size (2.5 to
  // 8 m) of the other shot, level within that and 6 m, in about the same direction, and for 30 m or more between the two
  // surveys, so that passages which only cross are not taken for one.
  const NEAR = 2.5, FAR = 8, UP = 6, STRETCH = 30, CELL = 12, SAME_WAY = Math.cos(40 * Math.PI / 180);
  function* resurveys(E) {
    const grid = new Map(), cell = v => Math.floor(v / CELL), key = (x, y, z) => x + y * 2e4 + z * 4e8;
    const half = (x, y) => Math.max(NEAR, Math.min(FAR, Math.max(x || 0, y || 0) / 2));
    E.forEach((e, i) => {
      const n = Math.min(200, Math.ceil(e.len / CELL) + 1); let was = null;
      for (let t = 0; t <= n; t++) {
        const k = key(...[0, 1, 2].map(q => cell(e.pa[q] + (e.pb[q] - e.pa[q]) * t / n)));
        if (k === was) continue;
        was = k; const g = grid.get(k); if (!g) grid.set(k, [i]); else if (g[g.length - 1] !== i) g.push(i);
      }
    });
    const near = E.map(() => []), run = new Map(), seen = new Int32Array(E.length).fill(-1);
    for (let i = 0; i < E.length; i++) {
      if (i % 100 === 99) yield;
      const e = E[i], mx = (e.pa[0] + e.pb[0]) / 2, my = (e.pa[1] + e.pb[1]) / 2, mz = (e.pa[2] + e.pb[2]) / 2;
      const dx = e.pb[0] - e.pa[0], dy = e.pb[1] - e.pa[1], dz = e.pb[2] - e.pa[2], L = Math.hypot(dx, dy, dz) || 1;
      for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) {
        for (const j of grid.get(key(cell(mx) + x, cell(my) + y, cell(mz) + z)) || []) {
          if (seen[j] === i || j === i) continue;
          seen[j] = i;
          const f = E[j];
          if (f.trip === e.trip || f.cave !== e.cave) continue;
          const joined = f.a === e.a || f.a === e.b || f.b === e.a || f.b === e.b;
          if (joined && !((f.a === e.a && f.b === e.b) || (f.a === e.b && f.b === e.a))) continue;      // the next shot along, not the same one
          const wx = f.pb[0] - f.pa[0], wy = f.pb[1] - f.pa[1], wz = f.pb[2] - f.pa[2], W = Math.hypot(wx, wy, wz) || 1;
          const t = Math.max(0, Math.min(1, ((mx - f.pa[0]) * wx + (my - f.pa[1]) * wy + (mz - f.pa[2]) * wz) / (W * W)));
          if (Math.hypot(mx - f.pa[0] - t * wx, my - f.pa[1] - t * wy) > half(e.wide, f.wide)) continue;
          if (Math.abs(mz - f.pa[2] - t * wz) > Math.min(half(e.high, f.high), UP)) continue;
          if (Math.min(L, W) > 3 && Math.abs(dx * wx + dy * wy + dz * wz) / (L * W) < SAME_WAY) continue;
          near[i].push(j);
        }
      }
      new Set(near[i].map(j => E[j].survey)).forEach(s => { const k = e.survey + '\n' + s; run.set(k, (run.get(k) || 0) + e.len); });
    }
    const along = (s, t) => Math.max(run.get(s + '\n' + t) || 0, run.get(t + '\n' + s) || 0);
    const same = near.map((r, i) => r.filter(j => along(E[i].survey, E[j].survey) >= STRETCH));
    // A lone shot between two matched shots of its own survey goes with them.
    const at = new Map(), spot = (n, s) => n + '\n' + s, gaps = [];
    E.forEach((e, i) => [e.a, e.b].forEach(n => { const k = spot(n, e.survey), g = at.get(k); if (g) g.push(i); else at.set(k, [i]); }));
    same.forEach((r, i) => {
      if (r.length) return;
      const e = E[i], side = n => at.get(spot(n, e.survey)).filter(j => j !== i && same[j].length), x = side(e.a), y = side(e.b);
      if (x.length && y.length) gaps.push([i, x[0], y[y.length - 1]]);
    });
    return { same, gaps };
  }

  /**
   * shots: [{ a, b (station keys), pa, pb ([x, y, z] metres), whA, whB ({ W, H } metres or null), day ('YYYY-MM-DD' or null),
   *           survey (its name), cave, skip (true: not a passage) }]; entrances: station keys.
   * → per shot: count (trips), maybe (more trips that may have gone this way), last (day or null),
   *   known (1: joined to an entrance; 0: no count can be made); and trips, late (trips that needed a passage surveyed after them),
   *   from (the oldest day of all the surveys, or null).
   */
  function* work(shots, entrances, opts) {
    const limit = (opts && opts.limit) || LIMIT, lateX = (opts && opts.late) || LATE, S = shots.length;
    const out = { count: new Int32Array(S), maybe: new Int32Array(S), last: new Array(S).fill(null), known: new Uint8Array(S), trips: 0, late: 0, from: null };
    // The graph. Node 0 is outside; every entrance is joined to it.
    const ids = new Map(), node = k => { let n = ids.get(k); if (n === undefined) ids.set(k, n = ids.size + 1); return n; };
    const E = [], src = [], trips = new Map();
    shots.forEach((s, i) => {
      if (s.day && !s.skip && (!out.from || s.day < out.from)) out.from = s.day;
      if (s.skip || s.a == null || s.b == null || s.a === s.b) return;
      const len = Math.hypot(s.pb[0] - s.pa[0], s.pb[1] - s.pa[1], s.pb[2] - s.pa[2]), A = s.whA || {}, B = s.whB || {};
      const trip = (s.cave || '') + '\n' + (s.day || 'undated ' + s.survey);
      if (!trips.has(trip)) trips.set(trip, { day: s.day || null, num: s.day ? dayNumber(s.day) : null, own: [] });
      trips.get(trip).own.push(E.length);
      E.push({ a: node(s.a), b: node(s.b), pa: s.pa, pb: s.pb, len, c: Math.max(0.01, cost(len, tighter(A.W, B.W), tighter(A.H, B.H), s.pb[2] - s.pa[2])),
        wide: wider(A.W, B.W), high: wider(A.H, B.H), day: s.day ? dayNumber(s.day) : -Infinity, survey: String(s.survey), cave: s.cave || '', trip });
      src.push(i);
    });
    const M = E.length, doors = [...new Set(entrances)].filter(k => ids.has(k)).map(k => ids.get(k));
    if (!M || !doors.length) return out;
    const N = ids.size + 1, nE = M + doors.length;
    const ea = new Int32Array(nE), eb = new Int32Array(nE), ec = new Float64Array(nE), ed = new Float64Array(nE).fill(-Infinity);
    E.forEach((e, i) => { ea[i] = e.a; eb[i] = e.b; ec[i] = e.c; ed[i] = e.day; });
    doors.forEach((n, i) => { eb[M + i] = n; });
    const first = new Int32Array(N + 1), adj = new Int32Array(2 * nE);
    for (let i = 0; i < nE; i++) { first[ea[i] + 1]++; first[eb[i] + 1]++; }
    for (let n = 0; n < N; n++) first[n + 1] += first[n];
    { const at = first.slice(); for (let i = 0; i < nE; i++) { adj[at[ea[i]]++] = i; adj[at[eb[i]]++] = i; } }
    const inside = new Uint8Array(N);            // joined to an entrance
    for (let st = [0]; st.length;) { const n = st.pop(); for (let x = first[n]; x < first[n + 1]; x++) { const o = ea[adj[x]] === n ? eb[adj[x]] : ea[adj[x]]; if (!inside[o]) { inside[o] = 1; st.push(o); } } }
    yield;
    const { same, gaps } = yield* resurveys(E);
    for (let i = 0; i < M; i++) if (inside[ea[i]] || same[i].some(j => inside[ea[j]])) out.known[src[i]] = 1;

    // Easiest ways from one node: distance and the shot it was reached by, only as far as asked.
    const side = () => ({ d: new Float64Array(N).fill(Infinity), by: new Int32Array(N).fill(-1), seen: [], root: new Int32Array(N).fill(-1), rooted: [] });
    const A = side(), B = side();
    function spread(R, from, day, far) {         // far(node, distance) → how far to go at most, or null: not known yet
      R.seen.forEach(n => { R.d[n] = Infinity; R.by[n] = -1; }); R.seen.length = 0;
      const h = new Heap(); let max = Infinity;
      R.d[from] = 0; R.seen.push(from); h.push(from, 0);
      while (h.k.length) {
        const x = h.d[0], n = h.pop();
        if (x > max) break;
        if (x > R.d[n]) continue;
        const m = far(n, x); if (m != null) max = m;
        for (let q = first[n]; q < first[n + 1]; q++) {
          const i = adj[q], o = ea[i] === n ? eb[i] : ea[i], y = x + (ed[i] <= day ? ec[i] : ec[i] * lateX);
          if (y < R.d[o]) { if (R.d[o] === Infinity) R.seen.push(o); R.d[o] = y; R.by[o] = i; h.push(o, y); }
        }
      }
    }
    const hit = new Int32Array(nE).fill(-1), may = new Int32Array(nE).fill(-1), on = new Int32Array(N).fill(-1);
    let T = -1, piece = -1;
    const joint = (R, n) => {                    // where the way from n back to R's start meets the easiest way
      const st = [];
      while (on[n] !== piece && R.root[n] < 0) { st.push(n); const i = R.by[n]; n = ea[i] === n ? eb[i] : ea[i]; }
      const r = on[n] === piece ? n : R.root[n];
      st.forEach(x => { R.root[x] = r; R.rooted.push(x); });
      return r;
    };
    const walk = (R, n) => { const nodes = [n], edges = []; while (on[n] !== piece) { const i = R.by[n]; edges.push(i); n = ea[i] === n ? eb[i] : ea[i]; nodes.push(n); } return { nodes, edges }; };

    for (const trip of trips.values()) {
      yield;
      T++; out.trips++;
      const day = trip.num == null ? Infinity : trip.num, ok = i => ed[i] <= day, hits = [], maybes = [];
      const add = i => { if (hit[i] !== T) { hit[i] = T; hits.push(i); } }, addMay = i => { if (may[i] !== T) { may[i] = T; maybes.push(i); } };
      // The pieces the trip surveyed; each is entered at its easiest station.
      const up = new Map(), find = n => { while (up.get(n) !== n) { up.set(n, up.get(up.get(n))); n = up.get(n); } return n; };
      trip.own.forEach(i => { add(i); [ea[i], eb[i]].forEach(n => { if (!up.has(n)) up.set(n, n); }); up.set(find(ea[i]), find(eb[i])); });
      const toFind = new Set([...up.keys()].map(find).filter(r => inside[r])), best = [];
      if (toFind.size) spread(A, 0, day, (n, x) => {
        if (!up.has(n)) return null;
        const r = find(n); if (!toFind.delete(r)) return null;
        best.push(n);
        return toFind.size ? null : limit * x;
      });
      let late = false;
      for (const t of best) {
        piece++;
        on[t] = piece;
        for (let n = t; n !== 0;) { const i = A.by[n]; if (!ok(i)) late = true; add(i); n = ea[i] === n ? eb[i] : ea[i]; on[n] = piece; }
        // Other ways: leave the easiest way at P, come back to it at Q, for at most `limit` times what lies between.
        const reach = limit * A.d[t];
        spread(B, t, day, () => reach);
        [A, B].forEach(R => { R.rooted.forEach(n => { R.root[n] = -1; }); R.rooted.length = 0; });
        for (const v of B.seen) for (let q = first[v]; q < first[v + 1]; q++) {
          const i = adj[q], u = ea[i] === v ? eb[i] : ea[i];
          if (hit[i] === T || !ok(i) || A.d[u] + ec[i] + B.d[v] > reach || A.by[u] === i || B.by[v] === i) continue;
          const P = joint(A, u), Q = joint(B, v), part = A.d[Q] - A.d[P];
          if (!(part > 0) || A.d[u] - A.d[P] + ec[i] + B.d[v] - B.d[Q] > limit * part) continue;
          const x = walk(A, u), y = walk(B, v), been = new Set(x.nodes);
          if (y.nodes.some(n => been.has(n))) continue;                      // out and back over the same shots is no way through
          [i].concat(x.edges, y.edges).forEach(j => { if (ok(j)) addMay(j); });
        }
      }
      if (late) out.late++;
      const spreadSame = (list, f) => list.slice().forEach(i => { if (i < M) same[i].forEach(f); });
      spreadSame(hits, add); spreadSame(maybes, j => { if (ok(j)) addMay(j); });
      gaps.forEach(([g, x, y]) => { if (hit[x] === T && hit[y] === T) add(g); });
      hits.forEach(i => { if (i >= M) return; const s = src[i]; out.count[s]++; if (trip.day && (!out.last[s] || trip.day > out.last[s])) out.last[s] = trip.day; });
      maybes.forEach(i => { if (i < M && hit[i] !== T) out.maybe[src[i]]++; });
    }
    return out;
  }
  /** All of it at once. */
  function run(shots, entrances, opts) { const g = work(shots, entrances, opts); for (;;) { const r = g.next(); if (r.done) return r.value; } }
  /** A slice of `ms` at a time, so the page stays awake → { cancel }. done(result) once. */
  function runSoon(shots, entrances, done, ms) {
    const g = work(shots, entrances); let timer = 0;
    const slice = () => {
      const end = Date.now() + (ms || 12);
      for (;;) { const r = g.next(); if (r.done) { done(r.value); return; } if (Date.now() >= end) break; }
      timer = setTimeout(slice, 0);
    };
    timer = setTimeout(slice, 0);
    return { cancel() { clearTimeout(timer); } };
  }

  // ── Colours: flame to dark green ──
  // Bright where few people have been or nobody has for long, dull where many or lately. Mixed in OKLab, so the steps look even.
  const STOPS = [[0, '#ff3d3d'], [0.13, '#ff7f2a'], [0.247, '#ffa033'], [0.335, '#ffc53a'], [0.5, '#a5b34c'], [0.75, '#567f50'], [1, '#2c4d3b']];
  const MANY = 86;                               // trips at the dark end; the same in every cave, so 3 trips always look the same
  const toLin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)), toS = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const lab = hex => {
    const [r, g, b] = [1, 3, 5].map(i => toLin(parseInt(hex.slice(i, i + 2), 16) / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const LABS = STOPS.map(([t, h]) => [t, lab(h)]);
  /** [r, g, b], 0 to 1 (sRGB), at t along the ramp. */
  function colour(t) {
    t = Math.min(1, Math.max(0, t));
    let k = 1; while (k < LABS.length - 1 && t > LABS[k][0]) k++;
    const [t0, p] = LABS[k - 1], [t1, q] = LABS[k], f = (t - t0) / (t1 - t0), [L, a, b] = [0, 1, 2].map(i => p[i] + (q[i] - p[i]) * f);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
      .map(v => Math.min(1, Math.max(0, toS(Math.min(1, Math.max(0, v))))));
  }
  const hex = t => '#' + colour(t).map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  const css = n => `linear-gradient(to right, ${Array.from({ length: (n || 16) + 1 }, (_, i) => hex(i / (n || 16))).join(',')})`;
  /** Where a number of trips is on the ramp: every doubling is the same step. */
  const tripsT = n => Math.min(1, Math.log(Math.max(1, n)) / Math.log(MANY));
  /** Where a day is on the ramp: from the oldest survey there is (0) to today (1), even in time. At least a year long. */
  const seenT = (day, from, today) => { const end = dayNumber(today), start = Math.min(dayNumber(from), end - 365); return Math.min(1, Math.max(0, (dayNumber(day) - start) / (end - start))); };

  return { LIMIT, LATE, MANY, STOPS, cost, dayOf, isSurface, work, run, runSoon, colour, hex, css, tripsT, seenT };
});
