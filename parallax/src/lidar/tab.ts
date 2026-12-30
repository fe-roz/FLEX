// A small fast table from a whole-number key to a slot number (JavaScript's own Map is several times slower at this size).
export class Tab {
  private k = new Float64Array(1 << 12).fill(-1); private v = new Int32Array(1 << 12); private m = (1 << 12) - 1; n = 0;
  private at(key: number) { const lo = key % 4294967296 | 0, hi = key / 4294967296 | 0; let h = Math.imul(lo ^ Math.imul(hi, 0x9E3779B1), 0x85EBCA6B); h ^= h >>> 15; h = Math.imul(h, 0xC2B2AE35); return (h ^ h >>> 13) & this.m; }
  /** The slot of a key, or -1. */
  get(key: number) { const k = this.k; let i = this.at(key); for (;;) { const q = k[i]; if (q === key) return this.v[i]; if (q === -1) return -1; i = i + 1 & this.m; } }
  /** The slot of a key; a new key gets the next number (n before the call). */
  add(key: number) {
    let i = this.at(key); const k = this.k; for (;;) { const q = k[i]; if (q === key) return this.v[i]; if (q === -1) break; i = i + 1 & this.m; }
    k[i] = key; const s = this.v[i] = this.n++; if (this.n * 2 > this.m) this.grow(); return s;
  }
  private grow() { const k = this.k, v = this.v, M = (this.m + 1) * 2; this.k = new Float64Array(M).fill(-1); this.v = new Int32Array(M); this.m = M - 1;
    for (let j = 0; j < k.length; j++) if (k[j] !== -1) { let i = this.at(k[j]); while (this.k[i] !== -1) i = i + 1 & this.m; this.k[i] = k[j]; this.v[i] = v[j]; } }
}
