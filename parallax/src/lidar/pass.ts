// Patterned noise, as in FLEX's area processing. Sometimes one flight pass scatters returns deep under the ground in big
// blocks and stripes that no other pass sees. Such a pass has a far larger share of deep returns than the others here.
export const CELL = 24;
const cellOf = (x: number, y: number) => (Math.floor(x / CELL) + 8192) * 16384 + Math.floor(y / CELL) + 8192;
type Lines = Map<number, [number, number]>;                       // flight line -> returns, deep returns
export type Tally = Map<number, Lines>;
export class Passes {
  private t: Tally = new Map(); private memo = new Map<number, boolean>(); private flags = new Map<number, boolean>(); epoch = 0; private at = -1;
  static count(t: Tally, x: number, y: number, line: number, deep: boolean) { const c = cellOf(x, y); let l = t.get(c); if (!l) t.set(c, l = new Map()); const e = l.get(line); if (e) { e[0]++; if (deep) e[1]++; } else l.set(line, [1, deep ? 1 : 0]); }
  merge(t: Tally, sign: 1 | -1) { this.epoch++; for (const [c, L] of t) { let l = this.t.get(c); if (!l) this.t.set(c, l = new Map()); for (const [p, [n, d]] of L) { const e = l.get(p); if (e) { e[0] += sign * n; e[1] += sign * d; } else l.set(p, [sign * n, sign * d]); } } }
  private test(c: number, line: number, r: number, need: number, share: number) {
    let n = 0, d = 0, N = 0, D = 0; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const L = this.t.get(c + a * 16384 + b); if (L) for (const [p, e] of L) if (p === line) { n += e[0]; d += e[1]; } else { N += e[0]; D += e[1]; } }
    return N >= 1000 && d >= need && d >= share * n && d / Math.max(n, 1) >= 8 * Math.max(D / N, 1e-5);
  }
  /** Is this flight line scattering noise here? */
  bad(x: number, y: number, line: number) {
    if (this.at !== this.epoch) { this.at = this.epoch; this.memo.clear(); this.flags.clear(); }
    const c = cellOf(x, y), k = c * 65536 + line; let v = this.memo.get(k);
    if (v === undefined) { v = false;
      if (this.test(c, line, 1, 3, .002)) for (let a = -4; a <= 4 && !v; a++) for (let b = -4; b <= 4 && !v; b++) { const q = c + a * 16384 + b, kk = q * 65536 + line; let f = this.flags.get(kk); if (f === undefined) this.flags.set(kk, f = this.test(q, line, 2, 25, .008)); v = f; }
      this.memo.set(k, v); }
    return v;
  }
}
