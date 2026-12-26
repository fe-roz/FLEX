// The local face, as in FLEX's area processing: a plane fitted in 3D to the surface returns around a point. On a cliff the
// ground read straight down is wrong by metres, so "under the ground" says little; how far a point lies BEHIND the rock
// face around it is what counts. Surface returns are gathered in 0.7 m boxes; the fit uses the mean point of each box.
import { Tab } from './tab';
const V = 0.7, SHEET = 0.35;
const ball = (r: number) => { const o: number[] = [], k = Math.ceil(r / V); for (let a = -k; a <= k; a++) for (let b = -k; b <= k; b++) for (let c = -k; c <= k; c++) if (Math.hypot(a, b, c) * V <= r + .2) o.push((a * 131072 + b) * 8192 + c); return o; };
const RINGS: [number, number[]][] = [[2.5, ball(2.5)], [1.5, ball(1.5)], [4, ball(4)]];
const key = (x: number, y: number, z: number) => ((Math.floor(x / V) + 65536) * 131072 + (Math.floor(y / V) + 65536)) * 8192 + (Math.floor(z / V) + 2048);

export class Faces {
  private t = new Tab(); private d: number[] = [];                  // per box: returns, sum x, y, z, how many of them were on the surface from the start
  private c = new Tab(); private f: number[] = []; private e: number[] = []; epoch = 0;
  add(x: number, y: number, z: number, first: boolean, w = 1) {
    const s = this.t.add(key(x, y, z)) * 5, d = this.d; if (s === d.length) d.push(0, 0, 0, 0, 0);
    d[s] += w; d[s + 1] += w * x; d[s + 2] += w * y; d[s + 3] += w * z; if (first) d[s + 4] += w;
  }
  private P = new Float64Array(5 * 1024); private pl = new Float64Array(5);
  /** Plane through the surface around a box centre: normal (towards the air), offset, roughness. False when there is too little. */
  private fit(ring: number, cx: number, cy: number, cz: number, ax: number, ay: number, az: number) {
    const [r, off] = RINGS[ring], k0 = key(cx, cy, cz), d = this.d, P = this.P; let m = 0, tot = 0, orig = 0;
    for (let q = 0; q < off.length; q++) { const s = this.t.get(k0 + off[q]) * 5; if (s < 0 || d[s] < .5) continue;
      const n = d[s], x = d[s + 1] / n - cx, y = d[s + 2] / n - cy, z = d[s + 3] / n - cz; if (x * x + y * y + z * z > r * r) continue;
      P[m] = x; P[m + 1] = y; P[m + 2] = z; P[m + 3] = Math.min(n, 4); m += 5; tot += n; orig += d[s + 4]; if (m >= P.length) break; }
    if (tot < 12 || m < 25 || orig < tot * .3) return false;          // mostly joined returns: too far from the real surface to say
    let nx = 0, ny = 0, nz = 0, off0 = 0, rms = 9; for (let i = 0; i < m; i += 5) P[i + 4] = 1;
    for (let it = 0; it < 4; it++) {
      let W = 0, X = 0, Y = 0, Z = 0; for (let i = 0; i < m; i += 5) if (P[i + 4]) { const w = P[i + 3]; W += w; X += w * P[i]; Y += w * P[i + 1]; Z += w * P[i + 2]; }
      if (W < 8) { if (!it) return false; break; } X /= W; Y /= W; Z /= W;
      let a = 0, b = 0, c = 0, e = 0, f = 0, g = 0; for (let i = 0; i < m; i += 5) if (P[i + 4]) { const w = P[i + 3], x = P[i] - X, y = P[i + 1] - Y, z = P[i + 2] - Z; a += w * x * x; b += w * x * y; c += w * x * z; e += w * y * y; f += w * y * z; g += w * z * z; }
      const v = least(a, b, c, e, f, g); let s = v[0] * ax + v[1] * ay + v[2] * az < 0 ? -1 : 1; if (it && (v[0] * nx + v[1] * ny + v[2] * nz) * s < 0) s = -s;
      nx = v[0] * s; ny = v[1] * s; nz = v[2] * s; off0 = X * nx + Y * ny + Z * nz;
      let S = 0, K = 0; for (let i = 0; i < m; i += 5) { const h = P[i] * nx + P[i + 1] * ny + P[i + 2] * nz - off0; if (h > -SHEET) { P[i + 4] = 1; S += P[i + 3] * h * h; K += P[i + 3]; } else P[i + 4] = 0; }   // the outer sheet only
      rms = K ? Math.sqrt(S / K) : 9;
    }
    const p = this.pl; p[0] = nx; p[1] = ny; p[2] = nz; p[3] = off0; p[4] = rms; return true;
  }
  /** Metres behind the local face, NaN when no face can be fitted. (ax, ay, az) points to the air. */
  behind(x: number, y: number, z: number, ax: number, ay: number, az: number, deep: boolean) {
    const s = this.c.add(key(x, y, z)), f = this.f, k = s * 8; if (s === this.e.length) { this.e.push(-1); f.push(0, 0, 0, 0, 0, 0, 0, 0); }
    const cx = (Math.floor(x / V) + .5) * V, cy = (Math.floor(y / V) + .5) * V, cz = (Math.floor(z / V) + .5) * V, p = this.pl;
    if (this.e[s] !== this.epoch) { this.e[s] = this.epoch; let got = 0;
      if (this.fit(0, cx, cy, cz, ax, ay, az)) { got = 1; f[k] = p[0]; f[k + 1] = p[1]; f[k + 2] = p[2]; f[k + 3] = p[3]; }
      const rough = !got || p[4] > .3;
      if ((rough || p[3] > .6) && this.fit(1, cx, cy, cz, ax, ay, az) && p[4] < .3 && (!got || rough || p[3] < SHEET)) { got = 1; f[k] = p[0]; f[k + 1] = p[1]; f[k + 2] = p[2]; f[k + 3] = p[3]; }   // a corner: the nearer sheet speaks
      if (!got && !deep && this.fit(2, cx, cy, cz, ax, ay, az)) { got = 1; f[k] = p[0]; f[k + 1] = p[1]; f[k + 2] = p[2]; f[k + 3] = p[3]; }
      f[k + 4] = got; }
    return f[k + 4] ? f[k + 3] - (f[k] * (x - cx) + f[k + 1] * (y - cy) + f[k + 2] * (z - cz)) : NaN;
  }
}

/** Direction in which a cloud of points is thinnest: the smallest axis of a symmetric 3 x 3 matrix. */
const out = [0, 0, 1];
function least(a: number, b: number, c: number, d: number, e: number, f: number) {
  const q = (a + d + f) / 3, p1 = b * b + c * c + e * e, p2 = (a - q) ** 2 + (d - q) ** 2 + (f - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6) || 1e-12;
  const A = (a - q) / p, D = (d - q) / p, F = (f - q) / p, B = b / p, C = c / p, E = e / p;
  const r = Math.max(-1, Math.min(1, (A * (D * F - E * E) - B * (B * F - E * C) + C * (B * E - D * C)) / 2)), l = q + 2 * p * Math.cos(Math.acos(r) / 3 + 2 * Math.PI / 3);
  const r0 = [a - l, b, c], r1 = [b, d - l, e], r2 = [c, e, f - l]; let best = 0; out[0] = 0; out[1] = 0; out[2] = 1;
  for (const [u, v] of [[r0, r1], [r0, r2], [r1, r2]]) { const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0], n = x * x + y * y + z * z; if (n > best) { best = n; const s = 1 / Math.sqrt(n); out[0] = x * s; out[1] = y * s; out[2] = z * s; } }
  return out;
}
