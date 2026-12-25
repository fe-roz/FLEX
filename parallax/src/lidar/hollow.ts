// Pits and holes in the ground itself. They are the clearest sign of a cave, whatever class the points in them were given.
// USGS often calls the inside of an open pit plain ground, so nothing there is "below the ground". What gives it away is
// the shape: seen against the slope it sits in, the ground is higher in EVERY direction around it, and close by. A gully
// or stream bed fails, because along its own line the ground just carries on. The slope is taken out first, so a hole in
// the side of a hill counts as much as one on a flat.
// Each hole found gets a lid: the sloping plane through the lowest point of its rim. Everything under the lid is in the hole.
import { Ground, Sample } from './ground';
export type Lid = { x: number; y: number; r: number; z: number; gx: number; gy: number; d: number };   // z at the centre, d = depth square to the slope
const RADII = [4, 6, 9, 13, 20], N = 24, TILE = 32, CELL = 2, SHARP = .3, MIN = 1.3, TILT = .8;   // a lid tilts 39 degrees at most: on anything steeper the downhill side is the way out
const DIR = Array.from({ length: N }, (_, i) => [Math.cos(i / N * 2 * Math.PI), Math.sin(i / N * 2 * Math.PI)]);
const ORDER = [0, 6, 12, 18, 3, 9, 15, 21, 1, 7, 13, 19, 4, 10, 16, 22, 2, 8, 14, 20, 5, 11, 17, 23];

export class Hollows {
  private tiles = new Map<number, { at: number; lids: Lid[] }>(); private changed = new Map<number, number>(); private stamp = 0;
  private s: Sample = { z: 0, gx: 0, gy: 0, level: 0 }; private h = new Float64Array(N); private e = new Float64Array(N);
  constructor(private g: Ground) {}
  private k(a: number, b: number) { return (a + 65536) * 131072 + b + 65536; }
  /** New ground returns arrived in this box. */
  touch(x0: number, y0: number, x1: number, y1: number) { this.stamp++; for (let a = Math.floor(x0 / TILE) - 1; a <= Math.floor(x1 / TILE) + 1; a++) for (let b = Math.floor(y0 / TILE) - 1; b <= Math.floor(y1 / TILE) + 1; b++) this.changed.set(this.k(a, b), this.stamp); }
  private z(x: number, y: number) { const s = this.s; return this.g.at(0, x, y, s) || this.g.at(1, x, y, s) ? s.z : NaN; }

  private probe(x: number, y: number): Lid | null {
    const c = this.z(x, y); if (c !== c) return null; let best: Lid | null = null; const h = this.h;
    for (const r of RADII) { let n = 0, sum = 0, gx = 0, gy = 0, bad = false;
      for (let q = 0; q < N; q++) { const i = ORDER[q], o = (i + 12) % 24, z = h[i] = this.z(x + DIR[i][0] * r, y + DIR[i][1] * r); if (z !== z) { bad = true; break; }
        n++; sum += z; gx += z * DIR[i][0]; gy += z * DIR[i][1];
        if (q % 4 >= 2 && (h[i] + h[o]) / 2 - c < SHARP * r * .8) { bad = true; break; } }          // two opposite sides already say: not a hole
      if (bad) continue; const m = sum / n; gx *= 2 / n; gy *= 2 / n; if (Math.hypot(gx, gy) / r > TILT) continue; let low = Infinity; for (let i = 0; i < N; i++) { const e = this.e[i] = h[i] - m - gx * DIR[i][0] - gy * DIR[i][1]; low = Math.min(low, e); }
      gx /= r; gy /= r; const d = (m + low - c) / Math.sqrt(1 + gx * gx + gy * gy); if (d < MIN || d < SHARP * r || best && d <= best.d * 1.15) continue; this.e.sort(); if (this.e[N / 2] - low > .5 * d) continue;       // the rim must be fairly even: between two valley sides it is not
      // farther out the ground must stay near the lid: a pool or a step in a stream bed looks closed close by, but the bed goes on below
      for (let e = 1.35; e < 2.2 && !bad; e += .35) for (let i = 0; i < N; i++) { const X = DIR[i][0] * r * e, Y = DIR[i][1] * r * e, z = this.z(x + X, y + Y); if (z === z && m + low + gx * X + gy * Y - z > .55 * d + .15 * r * (e - 1)) { bad = true; break; } }
      if (!bad) best = { x, y, r, z: m + low, gx, gy, d }; }
    return best;
  }
  private tile(a: number, b: number) {
    const k = this.k(a, b); let t = this.tiles.get(k); const ch = this.changed.get(k) ?? 0; if (t && t.at >= ch) return t.lids; const L: Lid[] = [];
    for (let i = 0; i < TILE / CELL; i++) for (let j = 0; j < TILE / CELL; j++) { const l = this.probe(a * TILE + (i + .5) * CELL, b * TILE + (j + .5) * CELL); if (l) L.push(l); }
    L.sort((p, q) => q.d - p.d); const keep: Lid[] = []; for (const l of L) if (keep.length < 16 && !keep.some(o => Math.hypot(o.x - l.x, o.y - l.y) < Math.min(o.r, l.r) * .5)) keep.push(l);
    this.tiles.set(k, { at: this.stamp, lids: keep }); return keep;
  }
  private near: Lid[] = []; private nk = -1; private ns = -1;
  /** How far a point lies under the lid of a hole, square to the slope; 0 when it is in none. deep: how deep that hole is. */
  deep = 0;
  under(x: number, y: number, z: number) {
    const a = Math.floor(x / TILE), b = Math.floor(y / TILE), k = this.k(a, b);
    if (k !== this.nk || this.ns !== this.stamp) { this.nk = k; this.ns = this.stamp; this.near = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) this.near.push(...this.tile(a + i, b + j)); }
    let best = 0; this.deep = 0; for (const l of this.near) { const dx = x - l.x, dy = y - l.y; if (dx * dx + dy * dy > l.r * l.r) continue; const d = (l.z + l.gx * dx + l.gy * dy - z) / Math.sqrt(1 + l.gx * l.gx + l.gy * l.gy); if (d > best) { best = d; this.deep = l.d; } }
    return best;
  }
}
