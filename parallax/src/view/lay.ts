// How far the ground the LiDAR measured lies above or below the map's own terrain, around the camera. One smooth field for all
// squares of the map: every square, coarse or fine, is lifted by the same amount at the same place, so neighbours never part,
// and when more is known the whole surface eases over instead of jumping.
import * as THREE from 'three';
export const N = 512, CELLS = 2 ** 23;              // a cell is one pixel of the finest terrain, about 3.6 m; the field is about 1.8 km wide
const EASE = 700, SAME = .3, EDGE = 48;
type Lay = { ix: number; iy: number; d: Float32Array; known: Uint8Array; tex: THREE.DataTexture };

const texture = () => { const t = new THREE.DataTexture(new Uint16Array(N * N), N, N, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t; };
const blank = (): Lay => ({ ix: 0, iy: 0, d: new Float32Array(N * N), known: new Uint8Array(N * N), tex: texture() });
/** Spreads what is known over the gaps: from ever wider averages, and weaker the farther it has to reach. */
function spread(d: Float32Array, known: Uint8Array) {
  const L: { n: number; v: Float32Array; w: Float32Array }[] = [{ n: N, v: Float32Array.from(d, (x, i) => known[i] ? x : 0), w: Float32Array.from(known) }];
  while (L[L.length - 1].n > 4) { const p = L[L.length - 1], n = p.n / 2, v = new Float32Array(n * n), w = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0, k = 0; for (const o of [0, 1, p.n, p.n + 1]) { const i = y * 2 * p.n + x * 2 + o; s += p.v[i] * p.w[i]; k += p.w[i]; } v[y * n + x] = k ? s / k : 0; w[y * n + x] = Math.min(1, k); } L.push({ n, v, w }); }
  for (let l = L.length - 2; l >= 0; l--) { const p = L[l + 1], q = L[l], m = p.n - 1; for (let y = 0; y < q.n; y++) for (let x = 0; x < q.n; x++) { const i = y * q.n + x; if (q.w[i] >= 1) continue;
    const X = Math.min(m, Math.max(0, x / 2 - .25)), Y = Math.min(m, Math.max(0, y / 2 - .25)), a = Math.min(m - 1, X | 0), b = Math.min(m - 1, Y | 0), u = X - a, v = Y - b, j = b * p.n + a, c = ((p.v[j] * (1 - u) + p.v[j + 1] * u) * (1 - v) + (p.v[j + p.n] * (1 - u) + p.v[j + p.n + 1] * u) * v) * .85; q.v[i] = q.v[i] * q.w[i] + c * (1 - q.w[i]); } }
  return L[0].v;
}
export class Layer {
  private now = blank(); private old = blank(); private t0 = -1e9; private busy = false; private last = -1e9; private age = -1; any = false;
  readonly u = { lay: { value: this.now.tex as THREE.Texture }, layOld: { value: this.old.tex as THREE.Texture }, layMix: { value: 1 } };
  /** 0..1 along the change that is going on. */
  private mix(t = performance.now()) { const k = Math.min(1, Math.max(0, (t - this.t0) / EASE)); return k * k * (3 - 2 * k); }
  /** Call once a frame. True while the surface is still moving. */
  tick() { const m = this.mix(), was = this.u.layMix.value; this.u.layMix.value = m; return m !== was; }
  /** Where a square lies in both fields: offset and scale of its own 0..1 coordinates. */
  at(z: number, x: number, y: number, o: { value: THREE.Vector4 }, s: { value: number }) { const c = 2 ** (23 - z); o.value.set((x * c - this.now.ix + .5) / N, (y * c - this.now.iy + .5) / N, (x * c - this.old.ix + .5) / N, (y * c - this.old.iy + .5) / N); s.value = c / N; }
  private read(f: Lay, X: number, Y: number) { const x = X - f.ix, y = Y - f.iy; if (x < 0 || y < 0 || x >= N - 1 || y >= N - 1) return 0; const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * N + i, d = f.d; return (d[k] * (1 - u) + d[k + 1] * u) * (1 - v) + (d[k + N] * (1 - u) + d[k + N + 1] * u) * v; }
  /** The lift at a place (Web Mercator, 0..1), as drawn right now. */
  lift(mx: number, my: number) { if (!this.any) return 0; const X = mx * CELLS, Y = my * CELLS, m = this.mix(), a = this.read(this.now, X, Y); return m >= 1 ? a : this.read(this.old, X, Y) * (1 - m) + a * m; }
  reset() { this.age = -1; }
  /** Looks again when the LiDAR knows more, or the camera has moved on. dem: the plain terrain of a finest square; ask: the LiDAR's ground at N x N cells. */
  async renew(mx: number, my: number, age: number, dem: (x: number, y: number) => Float32Array | null, ask: (ix: number, iy: number) => Promise<Float32Array | null>) {
    const t = performance.now(), X = mx * CELLS - N / 2, Y = my * CELLS - N / 2, off = Math.max(Math.abs(X - this.now.ix), Math.abs(Y - this.now.iy)); if (this.busy || t - this.t0 < EASE || t - this.last < (off > 100 ? 400 : 3000) || age === this.age && off < 64) return;
    this.busy = true; this.last = t; try {
      const ix = off < 64 ? this.now.ix : Math.round(X / 32) * 32, iy = off < 64 ? this.now.iy : Math.round(Y / 32) * 32, z = await ask(ix, iy); if (!z) return;
      const d = new Float32Array(N * N), known = new Uint8Array(N * N), was = this.now; let fresh = 0, n = 0, late = false;
      for (let ty = Math.floor(iy / 256); ty * 256 < iy + N; ty++) for (let tx = Math.floor(ix / 256); tx * 256 < ix + N; tx++) { const h = dem(tx, ty); late ||= !h; const x0 = Math.max(0, tx * 256 - ix), x1 = Math.min(N, tx * 256 + 256 - ix), y0 = Math.max(0, ty * 256 - iy), y1 = Math.min(N, ty * 256 + 256 - iy);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * N + x, a = x + ix - was.ix, b = y + iy - was.iy, j = b * N + a, had = a >= 0 && b >= 0 && a < N && b < N && was.known[j]; if (had) { d[i] = was.d[j]; known[i] = had; n++; }
          if (!h || z[i] !== z[i]) continue; const px = Math.max(0, x + ix - tx * 256 - 1), py = Math.max(0, y + iy - ty * 256 - 1), qx = x + ix - tx * 256, qy = y + iy - ty * 256, v = z[i] - (h[py * 256 + px] + h[py * 256 + qx] + h[qy * 256 + px] + h[qy * 256 + qx]) / 4; if (Math.abs(v) > 60) continue;
          if (!had || Math.abs(v - d[i]) > SAME) { d[i] = v; fresh++; if (!had) n++; known[i] = 1; } } }      // what is known already stays as it is unless it was clearly wrong
      this.age = late ? -1 : age; if (!n || !fresh && ix === was.ix && iy === was.iy) return;
      // known values near the rim would be weakened again and again: keep them whole, and weaken only what is drawn
      const o = this.old; o.ix = ix; o.iy = iy; o.known = known; const full = spread(d, known), g = o.tex.image.data as unknown as Uint16Array; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const e = Math.min(1, Math.min(x, y, N - 1 - x, N - 1 - y) / EDGE), i = y * N + x; if (e < 1 && known[i]) known[i] = 0; full[i] *= e * e * (3 - 2 * e); g[i] = THREE.DataUtils.toHalfFloat(full[i]); }
      o.d = full; o.tex.needsUpdate = true; this.old = was; this.now = o; this.u.lay.value = o.tex; this.u.layOld.value = was.tex; this.any = true; this.t0 = performance.now(); this.u.layMix.value = 0;
    } finally { this.busy = false; }
  }
}
