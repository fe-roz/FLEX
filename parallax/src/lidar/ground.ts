// The local ground: class 2 returns gathered into cells at four sizes (1x, 4x, 16x, 64x the cell size).
// A height is read from the finest size that has data there, as a small sloped plane, so a point on a hillside is
// measured against the hillside and not against a flat step. No class is dropped anywhere: class 2 only says where the
// ground is. Where there is no ground at all, height() returns NaN and nothing downstream may filter that point.

const T = 32;                       // cells per tile side
const LEVELS = 4, STEP = 4;
const OFF = 1 << 20;                // keeps keys positive

// One tile of cells. Far from you the cloud is so sparse that a tile holds a point or two, so a tile starts as a short
// list and only becomes a full grid once it fills up. (Full grids everywhere cost over 1 GB per far node.)
const W = 7, FEW = 12;              // per cell: count, sum x, sum y, sum z, slope x, slope y, epoch of the slope
class Tile {
  d: number[] | Float64Array = []; at: number[] | null = [];
  /** Where cell i starts in d, or -1. */
  slot(i: number, make: boolean): number {
    if (!this.at) return i * W;
    const j = this.at.indexOf(i); if (j >= 0) return j * W; if (!make) return -1;
    if (this.at.length < FEW) { this.at.push(i); (this.d as number[]).push(0, 0, 0, 0, 0, 0, -1); return (this.at.length - 1) * W; }
    const full = new Float64Array(T * T * W); for (let k = 6; k < full.length; k += W) full[k] = -1;
    this.at.forEach((c, q) => { for (let k = 0; k < W; k++) full[c * W + k] = this.d[q * W + k]; });
    this.d = full; this.at = null; return i * W;
  }
}

export type Sample = { z: number; gx: number; gy: number; level: number };

export class Ground {
  cell: number;
  private tiles: Map<number, Tile>[] = [];
  private lastK = new Float64Array(LEVELS).fill(-1);
  private lastT: (Tile | undefined)[] = new Array(LEVELS);
  epoch = 0;
  points = 0;

  constructor(cell = 1) { this.cell = cell; for (let i = 0; i < LEVELS; i++) this.tiles.push(new Map()); }

  size(level: number) { return this.cell * STEP ** level; }

  private tile(level: number, tx: number, ty: number, make: boolean) {
    const k = (tx + OFF) * 4194304 + (ty + OFF);
    if (this.lastK[level] === k && (this.lastT[level] || !make)) return this.lastT[level];
    let t = this.tiles[level].get(k);
    if (!t && make) { t = new Tile(); this.tiles[level].set(k, t); }
    this.lastK[level] = k; this.lastT[level] = t;
    return t;
  }

  /** Adds ground returns (local metres). */
  add(x: number, y: number, z: number, sparse = false) {
    for (let l = 0; l < LEVELS; l += sparse ? LEVELS - 1 : 1) {      // sparse points: their own cell and the widest size only
      const s = this.cell * STEP ** l;
      const cx = Math.floor(x / s), cy = Math.floor(y / s);
      const tx = Math.floor(cx / T), ty = Math.floor(cy / T);
      const t = this.tile(l, tx, ty, true)!;
      const i = t.slot((cy - ty * T) * T + (cx - tx * T), true), d = t.d;
      d[i]++; d[i + 1] += x - (cx + 0.5) * s; d[i + 2] += y - (cy + 0.5) * s; d[i + 3] += z;
    }
    this.points++;
  }

  // mean point of one cell -> into this.m, false when empty
  private mx = 0; private my = 0; private mz = 0;
  private mean(l: number, cx: number, cy: number) {
    const tx = Math.floor(cx / T), ty = Math.floor(cy / T);
    const t = this.tile(l, tx, ty, false);
    if (!t) return false;
    const i = t.slot((cy - ty * T) * T + (cx - tx * T), false); if (i < 0) return false;
    const d = t.d, n = d[i];
    if (!n) return false;
    const s = this.cell * STEP ** l;
    this.mx = (cx + 0.5) * s + d[i + 1] / n; this.my = (cy + 0.5) * s + d[i + 2] / n; this.mz = d[i + 3] / n;
    return true;
  }

  // slope of the ground in one cell: least squares over the 3 x 3 cells around it
  private ggx = 0; private ggy = 0;
  private slope(l: number, cx: number, cy: number): boolean {
    const tx = Math.floor(cx / T), ty = Math.floor(cy / T);
    const t = this.tile(l, tx, ty, false);
    const i = t ? t.slot((cy - ty * T) * T + (cx - tx * T), false) : -1;
    if (i >= 0 && t!.d[i + 6] === this.epoch) { this.ggx = t!.d[i + 4]; this.ggy = t!.d[i + 5]; return true; }
    let n = 0, X = 0, Y = 0, Z = 0, XX = 0, YY = 0, XY = 0, XZ = 0, YZ = 0;
    const s = this.cell * STEP ** l, ox = (cx + 0.5) * s, oy = (cy + 0.5) * s;
    let oz = NaN;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (!this.mean(l, cx + a, cy + b)) continue;
      if (oz !== oz) oz = this.mz;
      const x = this.mx - ox, y = this.my - oy, z = this.mz - oz;
      n++; X += x; Y += y; Z += z; XX += x * x; YY += y * y; XY += x * y; XZ += x * z; YZ += y * z;
    }
    let gx = 0, gy = 0, ok = false;
    if (n >= 4) {
      XX -= X * X / n; YY -= Y * Y / n; XY -= X * Y / n; XZ -= X * Z / n; YZ -= Y * Z / n;
      const det = XX * YY - XY * XY;
      if (det > 1e-3 * (XX * XX + YY * YY + 1e-9)) { gx = (XZ * YY - YZ * XY) / det; gy = (YZ * XX - XZ * XY) / det; ok = true; }
    }
    if (!ok && l + 1 < LEVELS) {
      ok = this.slope(l + 1, Math.floor(cx / STEP), Math.floor(cy / STEP)); gx = this.ggx; gy = this.ggy;
      if (!ok) { gx = 0; gy = 0; }
    }
    this.ggx = gx; this.ggy = gy;
    if (i >= 0) { t!.d[i + 4] = gx; t!.d[i + 5] = gy; t!.d[i + 6] = this.epoch; }
    return true;
  }

  /** Call after a batch of add(): cached slopes are worked out again. */
  touch() { this.epoch++; }

  /** Ground plane under (x, y) read at one cell size, blended over the 4 nearest cells. */
  at(level: number, x: number, y: number, out: Sample): boolean {
    const s = this.cell * STEP ** level;
    const fx = x / s - 0.5, fy = y / s - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    let sum = 0, z = 0, gx = 0, gy = 0;
    const gl = level === 0 ? 1 : level;          // the finest cells borrow the steadier slope of the next size
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const w = (a ? ax : 1 - ax) * (b ? ay : 1 - ay) + 1e-4;
      if (!this.mean(level, ix + a, iy + b)) continue;
      const mx = this.mx, my = this.my, mz = this.mz;
      if (gl === level) this.slope(level, ix + a, iy + b);
      else this.slope(gl, Math.floor((ix + a) / STEP), Math.floor((iy + b) / STEP));
      z += w * (mz + this.ggx * (x - mx) + this.ggy * (y - my)); gx += w * this.ggx; gy += w * this.ggy; sum += w;
    }
    if (sum < 0.02) return false;
    out.z = z / sum; out.gx = gx / sum; out.gy = gy / sum; out.level = level;
    return true;
  }

  sample(x: number, y: number, out: Sample): boolean {
    for (let l = 0; l < LEVELS; l++) if (this.at(l, x, y, out)) return true;
    out.z = NaN; out.gx = 0; out.gy = 0; out.level = -1;
    return false;
  }
}
