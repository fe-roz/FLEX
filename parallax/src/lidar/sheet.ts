// Rock faces the survey company did not call ground. On some cliffs every return of the bare face is class 7, and the few
// class 2 returns there sit on ledges and bushes in front of it. Measured from those, the whole face looks like something
// deep behind the ground. This finds such faces, so depth is measured from the real rock. A face is a broad, dense sheet of
// returns that is open to the sky and to the drop in front of it, joins the ground around it, and runs out onto ordinary ground at its lowest edge.
// The bed of a gully, often
// class 7 under brush, passes too. A pit fails that last test (its floor lies under every edge), a cave fails the first (rock over it), a slot is too narrow.
import { Tab } from './tab';
const V = 0.7, MIN = 3, WIDE = 6;
const key = (a: number, b: number, c: number) => ((a + 65536) * 131072 + (b + 65536)) * 8192 + (c + 2048);
type Dir = (x: number, y: number) => [number, number] | null;       // downhill, as a unit vector; null where the ground is close to flat

export class Sheets {
  private g = new Tab(); private gn: number[] = [];                 // class 2 returns per box
  private gc = new Tab(); private gl: number[][] = [];              // and per upright column: the heights of its boxes
  ground(x: number, y: number, z: number) { const s = this.g.add(key(Math.floor(x / V), Math.floor(y / V), Math.floor(z / V))); if (s === this.gn.length) { this.gn.push(1); const c = this.gc.add(key(Math.floor(x / V), Math.floor(y / V), 0)); (this.gl[c] ||= []).push(Math.floor(z / V)); } else this.gn[s]++; }

  /** Which of these returns (all behind the ground as first read) lie on such a face. */
  find(n: number, X: number[], Y: number[], Z: number[], use: (i: number) => boolean, down: Dir): Uint8Array {
    const t = new Tab(), cnt: number[] = [], A: number[] = [], B: number[] = [], C: number[] = [], of = new Int32Array(n).fill(-1), res = new Uint8Array(n);
    for (let i = 0; i < n; i++) { if (!use(i)) continue; const a = Math.floor(X[i] / V), b = Math.floor(Y[i] / V), c = Math.floor(Z[i] / V), s = t.add(key(a, b, c)); if (s === cnt.length) { cnt.push(0); A.push(a); B.push(b); C.push(c); } cnt[s]++; of[i] = s; }
    const N = cnt.length, rock = (a: number, b: number, c: number) => { const k = key(a, b, c), s = t.get(k), q = this.g.get(k); return (s < 0 ? 0 : cnt[s]) + (q < 0 ? 0 : this.gn[q]) >= MIN; };
    // open to the sky straight up, or up and out over the drop (a face may lean out a little)
    const cc = new Tab(), cl: number[][] = []; for (let s = 0; s < N; s++) { const c = cc.add(key(A[s], B[s], 0)); (cl[c] ||= []).push(s); }
    const heap = (a: number, b: number, c: number) => { const k = key(a, b, c), s = t.get(k), q = this.g.get(k); return (s < 0 ? 0 : cnt[s]) + (q < 0 ? 0 : this.gn[q]); };
    const over = (a0: number, b0: number, c0: number) => { let n = 0;   // rock anywhere above, however far up the hillside
      for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) { const k = key(a, b, 0), g = this.gc.get(k), c = cc.get(k);
        if (g >= 0) for (const z of this.gl[g]) if (z >= c0 + 3) n += this.gn[this.g.get(k + z)]; if (c >= 0) for (const s of cl[c]) if (C[s] >= c0 + 3) n += cnt[s]; if (n >= 10) return true; }
      return false; };
    const wall = (a: number, b: number, c: number) => heap(a, b, c) + heap(a + 1, b, c) + heap(a - 1, b, c) + heap(a, b + 1, c) + heap(a, b - 1, c) + heap(a, b, c + 1) + heap(a, b, c - 1) >= 5;
    const dirs: ([number, number] | null)[] = new Array(N), open = new Uint8Array(N);
    for (let s = 0; s < N; s++) { if (cnt[s] < 2) continue; const d = dirs[s] = down((A[s] + .5) * V, (B[s] + .5) * V); if (!d) continue; const up = !over(A[s], B[s], C[s]); let out = true;
      for (let k = 4; k <= 22 && !up && out; k++) if (wall(A[s] + Math.round(d[0] * k * .7), B[s] + Math.round(d[1] * k * .7), C[s] + Math.round(k * .7))) out = false;
      if (!up && !out) continue; let flat = true, rise = true;        // and it looks out over the drop: in a pocket the ground in front stands higher
      for (let k = 2; k <= 14 && (flat || rise); k++) { const a = A[s] + Math.round(d[0] * k), b = B[s] + Math.round(d[1] * k); if (flat && rock(a, b, C[s] + 1)) flat = false; if (rise && rock(a, b, C[s] + 1 + Math.round(k * .4))) rise = false; }
      open[s] = flat || rise ? 1 : 0; }
    const comp = new Int32Array(N).fill(-1), face = new Uint8Array(N);
    for (let s0 = 0; s0 < N; s0++) { if (!open[s0] || comp[s0] >= 0) continue;
      const L = [s0]; comp[s0] = s0; let edge = Infinity, high = -Infinity, dx = 0, dy = 0; const low: number[] = [];
      for (let h = 0; h < L.length; h++) { const s = L[h]; dx += dirs[s]![0]; dy += dirs[s]![1]; let touch = false;
        for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) { const k = key(A[s] + a, B[s] + b, C[s] + c), o = t.get(k); if (o >= 0 && open[o] && comp[o] < 0) { comp[o] = s0; L.push(o); }
          if (!touch) { const q = this.g.get(k); if (q >= 0 && this.gn[q] >= MIN) touch = true; } }
        if (touch) { edge = Math.min(edge, C[s]); high = Math.max(high, C[s]); } low.push(C[s]); }
      if (L.length < 40 || edge === Infinity) continue;
      const m = Math.hypot(dx, dy) || 1, span = (f: (s: number) => number) => { const w = L.map(f).sort((a, b) => a - b); return (w[Math.floor(w.length * .95)] - w[Math.floor(w.length * .05)]) * V; };
      const wide = span(s => (-dy * A[s] + dx * B[s]) / m), long = span(s => (dx * A[s] + dy * B[s]) / m), bed = long > 12 && long > 1.25 * wide && wide > 2.5;      // a stream bed: runs down the hill, longer than wide
      low.sort((a, b) => a - b); if (edge > low[Math.floor(low.length * .02)] + (bed ? 5 : 2) / V || (high - edge) * V < 3) continue;       // the bottom does not come out onto ground
      if (wide < WIDE && !bed) continue;
      for (const s of L) face[s] = 1; }
    for (let i = 0; i < n; i++) if (of[i] >= 0 && face[of[i]]) res[i] = 1;
    return res;
  }
}
