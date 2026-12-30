// The brain worker: holds every loaded point, keeps the ground model, works out heights and the four scores, finds what a
// click hit, counts what a filter hides, and collects the points that are always drawn (noise classes and anything
// behind the ground) once every point of a square has been read.
import { Ground, Sample } from './ground';
import { score, goodness, perpendicular, Cues } from './score';
import { Tab } from './tab';
import { Faces } from './face';
import { Passes, Tally } from './pass';
import { Sheets } from './sheet';
import { Hollows } from './hollow';

export type NodeData = {
  id: number; ox: number; oy: number; oz: number; n: number; spacing: number; leaf: boolean;
  pos: Float32Array; cls: Uint8Array; ret: Uint8Array; inten: Uint16Array; psid: Uint16Array; gps: Float64Array; flags: Uint8Array;
};
type Held = NodeData & { h: Int16Array; s: Uint8Array; st: Uint8Array; b: Float32Array | null; at: Int32Array | null; dirty: boolean; onGpu: boolean; full: boolean; size: [number, number, number]; tally: Tally | null; reg: number[]; found: number[] };

const VOX = 1.6, AIR = 4, LINK = 12;      // LINK: longest gap (m) between two returns of one feature
const SURF = 1, CAND = 2, JOIN = 4, PLANT = 16, FLAT = 32;   // PLANT, FLAT: plainly vegetation or ground, no need to weigh every cue; what a point is counted as: ground surface, behind the ground, joined to the face later
export const NOGROUND = -32768, HSCALE = 0.02;

export class Brain {
  ground = new Ground(1); faces = new Faces(); passes = new Passes(); sheet = new Sheets(); hollows = new Hollows(this.ground); private onSheet: Uint8Array = new Uint8Array(0); sheetPoints = 0;
  nodes = new Map<number, Held>();
  seen = new Set<number>();                       // nodes whose ground returns are already in the model
  // what a node that was let go has already told the model, so that reading it again goes on from there and tells nothing twice
  private rest = new Map<number, { st: Uint8Array; tally: Tally | null; reg: number[] }>();
  // candidates: returns behind the ground
  cx: number[] = []; cy: number[] = []; cz: number[] = []; ct: number[] = []; cl: number[] = []; private cn: number[] = []; private ci: number[] = []; private next: number[] = [];
  private cb: number[] = [];                      // metres behind the face, as far as known
  private vox = new Tab(); private head: number[] = [];
  private air = new Tab(); private airN: number[] = [];
  fine = new Map<number, number>();               // 8 m column -> finest spacing loaded there
  private sp: Sample = { z: 0, gx: 0, gy: 0, level: 0 };

  key(x: number, y: number, z: number, s: number) { return ((Math.floor(x / s) + 65536) * 131072 + (Math.floor(y / s) + 65536)) * 8192 + (Math.floor(z / s) + 4096); }
  col(x: number, y: number) { return (Math.floor(x / 8) + 65536) * 131072 + Math.floor(y / 8) + 65536; }

  add(d: NodeData, size: [number, number, number], onGpu: boolean) {
    const old = this.nodes.get(d.id);
    if (old) { old.onGpu ||= onGpu; return old; }
    const first = !this.seen.has(d.id), was = this.rest.get(d.id);
    const node: Held = { ...d, h: new Int16Array(d.n).fill(NOGROUND), s: new Uint8Array(d.n * 4), st: was?.st ?? new Uint8Array(d.n), b: null, at: null, dirty: true, onGpu, full: false, size, tally: was?.tally ?? null, reg: was?.reg ?? [], found: [] };
    this.nodes.set(d.id, node); if (was) { this.rest.delete(d.id); for (const c of was.reg) this.cn[c] = d.id; }
    if (first) {
      this.seen.add(d.id);
      const { pos, cls, flags } = d; let g = 0, last = -1;
      for (let i = 0, j = 0; i < d.n; i++, j += 3) {
        const x = d.ox + pos[j], y = d.oy + pos[j + 1], z = d.oz + pos[j + 2];
        if (cls[i] === 2 && !(flags[i] & 4)) { this.ground.add(x, y, z, d.spacing > 64); g++; if (d.spacing <= 1.2) this.sheet.ground(x, y, z); }
        const k = this.air.add(this.key(x, y, z, AIR)); if (k === this.airN.length) this.airN.push(1); else this.airN[k]++;
        const c = this.col(x, y); if (c !== last) { last = c; const f = this.fine.get(c); if (f === undefined || f > d.spacing) this.fine.set(c, d.spacing); }
      }
      if (g) { this.ground.touch(); if (d.spacing <= 2.4) this.hollows.touch(d.ox, d.oy, d.ox + size[0], d.oy + size[1]); }
      // what this node adds changes the answer for everything it overlaps
      for (const o of this.nodes.values()) if (o !== node && overlaps(o, node)) o.dirty = true;
    }
    return node;
  }

  /** Lets go of a node. What it said about the surface, and its returns behind the ground, go on counting for its neighbours. */
  drop(id: number) { const o = this.nodes.get(id); if (!o) return; for (const c of o.reg) this.cn[c] = o.st[this.ci[c]] & CAND ? -1 : -2; this.rest.set(id, { st: o.st, tally: o.tally, reg: o.reg }); this.nodes.delete(id); }
  private live(c: number) { const id = this.cn[c]; if (id === -1) return true; const o = id < 0 ? undefined : this.nodes.get(id); return !!o && (o.st[this.ci[c]] & CAND) > 0; }

  /** Heights, and what each point counts as. Every point of the node, every class. */
  measure(o: Held) {
    const { pos, cls, h, st, ret, psid } = o, sp = this.sp, G = this.ground, t: Tally = new Map(), own: number[] = [];
    for (let i = 0, j = 0; i < o.n; i++, j += 3) {
      const x = o.ox + pos[j], y = o.oy + pos[j + 1], z = o.oz + pos[j + 2]; let is = 0, p = 0;
      if (G.sample(x, y, sp)) { const hh = z - sp.z; h[i] = Math.max(-32767, Math.min(32767, Math.round(hh / HSCALE))); p = hh / Math.sqrt(1 + sp.gx * sp.gx + sp.gy * sp.gy);
        if (p < -0.35) { is = CAND; own.push(i); } else if (p < 2.5 && cls[i] !== 18 && (ret[i] & 15) === ret[i] >> 4) is = SURF;
        if (cls[i] === 2) { if (p > -.2 && p < .2 && sp.level === 0) is |= FLAT; } else if (p > 2 && (cls[i] === 1 || cls[i] > 2 && cls[i] < 6) && sp.level < 2 && sp.gx * sp.gx + sp.gy * sp.gy < 1 && this.airAt(x, y, z) > 6) is |= PLANT; }
      else h[i] = NOGROUND;
      const was = st[i];
      { if (was & JOIN) this.faces.add(x, y, z, false, -1); if ((was ^ is) & SURF) this.faces.add(x, y, z, true, is & SURF ? 1 : -1); }
      if (is & CAND && !(was & 8)) {                              // registered once; whether it still counts is asked when it is read
        const c = this.cx.length, v = this.vox.add(this.key(x, y, z, VOX)); this.cx.push(x); this.cy.push(y); this.cz.push(z); this.ct.push(o.gps[i]); this.cl.push(psid[i]); this.cn.push(o.id); this.ci.push(i); this.cb.push(-p);
        this.next.push(v === this.head.length ? -1 : this.head[v]); this.head[v] = c; o.reg.push(c); is |= 8; }
      st[i] = is | was & 8;
      if (h[i] !== NOGROUND) Passes.count(t, x, y, psid[i], p < -3);
    }
    if (o.tally) this.passes.merge(o.tally, -1); o.tally = t; this.passes.merge(t, 1);
    o.at = Int32Array.from(own); o.dirty = false;
  }

  /** Looks for rock faces that were not called ground (sheet.ts) and lets them count as surface. Asked once a square is in full. */
  sheets() {
    const n = this.cx.length, sp = this.sp; this.lastC = -1;
    const got = this.sheet.find(n, this.cx, this.cy, this.cz, i => this.near(this.cx[i], this.cy[i]) && this.live(i) && !this.passes.bad(this.cx[i], this.cy[i], this.cl[i]),
      (x, y) => { if (!this.ground.at(1, x, y, sp) && !this.ground.sample(x, y, sp)) return null; const m = Math.hypot(sp.gx, sp.gy); return m < .7 ? null : [-sp.gx / m, -sp.gy / m]; });
    const ids = new Set<number>(); let k = 0;
    for (let i = 0; i < n; i++) { const was = i < this.onSheet.length ? this.onSheet[i] : 0; k += got[i]; if (was === got[i]) continue; this.faces.add(this.cx[i], this.cy[i], this.cz[i], true, got[i] ? 1 : -1); if (this.cn[i] >= 0) ids.add(this.cn[i]); }
    this.onSheet = got; this.sheetPoints = k; if (ids.size) this.faces.epoch++;
    for (const id of ids) { const o = this.nodes.get(id); if (o) o.dirty = true; } return ids.size;
  }

  /** How far each return behind the ground lies behind the rock face around it; those that turn out to lie on the face join it. */
  private face(o: Held) {
    const at = o.at!, b = new Float32Array(at.length), { pos, st, ret } = o, sp = this.sp;
    this.lastC = -1;
    for (let pass = 0; pass < 3; pass++) {
      this.faces.epoch++; let joined = 0; const add: number[] = [];
      for (let q = 0; q < at.length; q++) {
        const i = at[q], j = i * 3; if (st[i] & JOIN) continue; const x = o.ox + pos[j], y = o.oy + pos[j + 1], z = o.oz + pos[j + 2]; this.ground.sample(x, y, sp);
        const m = Math.sqrt(1 + sp.gx * sp.gx + sp.gy * sp.gy), p = (z - sp.z) / m, f = !this.near(x, y) ? NaN : this.faces.behind(x, y, z, -sp.gx / m, -sp.gy / m, 1 / m, p < -5);
        b[q] = f === f ? f : -p; if (f === f && f < .35 && (ret[i] & 15) === ret[i] >> 4) add.push(i);
      }
      for (const i of add) { const j = i * 3; st[i] |= JOIN; this.faces.add(o.ox + pos[j], o.oy + pos[j + 1], o.oz + pos[j + 2], false); joined++; }
      if (!joined) break;
    }
    o.b = b;
    const where = new Map<number, number>(); at.forEach((i, q) => where.set(i, q));
    for (const c of o.reg) { const q = where.get(this.ci[c]); if (q !== undefined) this.cb[c] = b[q]; }
    this.trustAt++;
  }

  /** The four scores. all = false: only what is always drawn (noise classes, and what lies behind the ground). */
  judge(o: Held, all: boolean) {
    this.face(o); const { cls, at, st, pos } = o; let q = 0; this.lastC = -1; const found: number[] = [];
    for (let i = 0; i < o.n; i++) {
      const mine = at![q] === i, x = o.ox + pos[i * 3], y = o.oy + pos[i * 3 + 1], z = o.oz + pos[i * 3 + 2], down = (mine && !(o.b![q] < .35 && o.h[i] * HSCALE < -2) || st[i] & SURF) && this.near(x, y) ? this.hollows.under(x, y, z) : 0;
      if (st[i] & PLANT) { if (all) { const k = i * 4; o.s[k] = 0; o.s[k + 1] = 0; o.s[k + 2] = 255; o.s[k + 3] = 0; } continue; }
      if (st[i] & FLAT && down <= .3) { if (all) { const k = i * 4; o.s[k] = 255; o.s[k + 1] = 0; o.s[k + 2] = 0; o.s[k + 3] = 0; } continue; }
      if (mine || all || cls[i] === 7 || cls[i] === 18 || down > .3) { this.put(o, i, score(this.cues(o, i, mine ? o.b![q] : NaN)));
        if (o.s[i * 4 + 1] > 128) found.push(x, y, z, Math.max(mine ? o.b![q] : 0, down), o.s[i * 4 + 1] / 255); }
      if (mine) q++; }
    o.full = all; o.found = found;
  }
  scoreNode(o: Held) { this.measure(o); this.judge(o, true); }

  private put(o: Held, i: number, [t, l, v]: number[]) {
    const s = o.s, k = i * 4, a = Math.round(t * 255), b = Math.round(l * 255), c = Math.max(0, Math.min(255 - a - b, Math.round(v * 255)));
    s[k] = a; s[k + 1] = b; s[k + 2] = c; s[k + 3] = Math.max(0, 255 - a - b - c);
  }

  /** Is the cloud loaded finely enough here to speak of pits? */
  private lastC = -1; private lastN = false; private near(x: number, y: number) { const c = this.col(x, y); if (c !== this.lastC) { this.lastC = c; this.lastN = (this.fine.get(c) ?? 9) <= 2.4; } return this.lastN; }
  private airAt(x: number, y: number, z: number) { const k = this.air.get(this.key(x, y, z, AIR)); return k < 0 ? 0 : this.airN[k]; }

  private cues(o: Held, i: number, b: number): Cues {
    const j = i * 3, x = o.ox + o.pos[j], y = o.oy + o.pos[j + 1], z = o.oz + o.pos[j + 2], sp = this.sp;
    const c: Cues = { h: NaN, b: NaN, slope: 0, level: 0, cls: o.cls[i], rn: o.ret[i] & 15, nr: o.ret[i] >> 4, dip: 0, hole: 0, pulses: 0, lines: 1, pair: false, pattern: false, chain: 0, lonely: 0, dense: 1 };
    if (!this.ground.sample(x, y, sp)) return c;
    c.h = z - sp.z; c.slope = Math.hypot(sp.gx, sp.gy); c.level = sp.level;
    const f = this.fine.get(this.col(x, y)) ?? 9;
    c.dense = f <= 0.55 ? 1 : f >= 4 ? 0.1 : 1 - 0.9 * Math.log2(f / 0.5) / 3;
    const p = perpendicular(c.h, c.slope);
    if (b === b) { c.b = b; if (b > 0.35) { this.company(o.gps[i], o.psid[i], x, y, z, c); if (b > 0.6 && !c.pattern && (c.pair || goodness(c) < 0.9)) { c.chain = this.above(x, y, z, o.gps[i], sp.gx, sp.gy, 0); if (c.chain < .5) c.chain = Math.max(c.chain, this.between(x, y, z)); } } }
    // on the real face but far under the ground as read: the ground is wrong here, and so is the rim made from it
    if (p < 2.5 && f <= 2.4 && !(b < .35 && c.h < -2)) { c.dip = this.hollows.under(x, y, z); c.hole = this.hollows.deep; }
    if (p > 2) { const n = this.airAt(x, y, z);
      if (n <= 3) { let m = n; for (const [a, b, d] of AROUND) m += this.airAt(x + a * AIR, y + b * AIR, z + d * AIR); c.lonely = m <= 2 ? 1 : m <= 6 ? 0.5 : 0; } }
    return c;
  }

  /** A feature is judged as a whole: how well the returns above this one, in line with it and nearer the surface, speak for
   *  it. Up means straight up or straight out of the slope. The first link must be a real group; each link after it may be a
   *  single return, and the gap allowed grows with depth, because returns get rarer the deeper a hole goes. */
  private trust: number[] = []; private trustOf: number[] = []; private trustAt = 0;
  private above(x: number, y: number, z: number, t: number, gx: number, gy: number, depth: number): number {
    if (depth > 12) return 0;
    const m = Math.sqrt(1 + gx * gx + gy * gy), nx = -gx / m, ny = -gy / m, nz = 1 / m, far = LINK, R = Math.ceil((0.8 + 0.3 * far) / VOX), up = Math.ceil(far / VOX), k0 = this.key(x, y, z, VOX);
    const lean = m > 1.2, side = lean ? up : R, got: [number, number][] = [];
    for (let a = -side; a <= side; a++) for (let b = -side; b <= side; b++) for (let d = 0; d <= up; d++) {
      const X = a * VOX, Y = b * VOX, Z = d * VOX, straight = Math.hypot(X, Y) <= 0.8 + 0.3 * Z + 2 * VOX;
      if (!straight) { if (!lean) continue; const along = X * nx + Y * ny + Z * nz; if (along < -2 * VOX || X * X + Y * Y + Z * Z - along * along > (0.8 + 0.3 * Math.max(0, along) + 2 * VOX) ** 2) continue; }
      const v = this.vox.get(k0 + (a * 131072 + b) * 8192 + d); if (v < 0) continue;
      for (let k = this.head[v]; k >= 0; k = this.next[k]) {
        const dx = this.cx[k] - x, dy = this.cy[k] - y, dz = this.cz[k] - z, dist = Math.hypot(dx, dy, dz), along = dx * nx + dy * ny + dz * nz;
        if (dz < 0.2 || this.cb[k] < 0.6 || dist > Math.min(far, 2.5 + 0.6 * this.cb[k]) || Math.abs(this.ct[k] - t) < 1e-7) continue;   // a return of the same pulse is no witness
        if (Math.hypot(dx, dy) > 0.8 + 0.3 * dz && !(along > 0.2 && dist * dist - along * along < (0.8 + 0.3 * along) ** 2)) continue;
        if (this.live(k)) got.push([dist, k]);
      }
    }
    got.sort((p, q) => p[0] - q[0]); let best = 0;
    for (const [dist, k] of got.slice(0, 12)) { const w = this.trusted(k, gx, gy, depth) * (1 - 0.015 * dist); if (w > best) best = w; if (best > 0.9) break; }
    return best;
  }
  /** A shaft often gives a group at the mouth, a group at the floor, and a stray return or two on the way down. Those in
   *  between belong to it: a real group below, in line, and something of the same shaft (or the surface) not far above. */
  private between(x: number, y: number, z: number): number {
    const down = 16, R = Math.ceil(5 / VOX), k0 = this.key(x, y, z, VOX); let floor = -1, top = false;
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let d = -Math.ceil(down / VOX); d <= Math.ceil(down / VOX); d++) { if (d < 0 ? floor >= 0 : top) continue;
      const v = this.vox.get(k0 + (a * 131072 + b) * 8192 + d); if (v < 0) continue;
      for (let k = this.head[v]; k >= 0; k = this.next[k]) { const dz = this.cz[k] - z, h = Math.hypot(this.cx[k] - x, this.cy[k] - y); if (Math.abs(dz) < .3 || Math.abs(dz) > down || h > .8 + .25 * Math.abs(dz) || !this.live(k)) continue;
        if (dz > 0) { if (this.cb[k] > .6) { top = true; break; } continue; }
        const c = { pulses: 0, lines: 1, pair: false, pattern: false } as Cues; this.company(this.ct[k], this.cl[k], this.cx[k], this.cy[k], this.cz[k], c); if (!c.pattern && !c.pair && c.pulses >= 4) { floor = k; break; } } }
    return floor >= 0 && top ? .9 : 0;
  }
  private trusted(k: number, gx: number, gy: number, depth: number) {
    if (this.trustOf[k] === this.trustAt) return this.trust[k];
    const c = { pulses: 0, lines: 1, pair: false, pattern: false } as Cues; this.company(this.ct[k], this.cl[k], this.cx[k], this.cy[k], this.cz[k], c);
    let v = c.pattern ? 0 : c.pair || c.pulses < 2 ? 0 : goodness(c);
    if (v < 0.9 && !c.pattern) v = Math.max(v, this.above(this.cx[k], this.cy[k], this.cz[k], this.ct[k], gx, gy, depth + 1));
    this.trust[k] = v; this.trustOf[k] = this.trustAt; return v;
  }

  private company(t: number, line: number, x: number, y: number, z: number, c: Cues) {
    const r = VOX * VOX, times: number[] = [], lines = new Set<number>([line]); let near = 0, vouched = false;
    const k0 = this.key(x, y, z, VOX);
    for (let a = -1; a <= 1 && times.length < 24; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
      const v = this.vox.get(k0 + (a * 131072 + b) * 8192 + d); if (v < 0) continue;
      for (let k = this.head[v]; k >= 0; k = this.next[k]) {
        const dx = this.cx[k] - x, dy = this.cy[k] - y, dz = this.cz[k] - z;
        if (dx * dx + dy * dy + dz * dz > r || !this.live(k)) continue;
        const dt = Math.abs(this.ct[k] - t);
        if (dt < 1e-7 && this.cl[k] === line) continue;               // itself, or another return of the same pulse
        if (times.some(q => Math.abs(q - this.ct[k]) < 1e-7)) continue;
        times.push(this.ct[k]); if (!lines.has(this.cl[k])) { lines.add(this.cl[k]); if (!this.passes.bad(x, y, this.cl[k])) vouched = true; }
        if (dt < 1.2e-5 && this.cl[k] === line) near++;
        if (times.length >= 24) break;
      }
    }
    c.pulses = times.length; c.lines = lines.size; c.pair = near > 0 && near === times.length && times.length <= 2;
    c.pattern = !vouched && this.passes.bad(x, y, line);              // another pass that sees the same thing vouches for it
  }

  /** The points of a node that are always drawn: classes 7 and 18, and whatever lies behind the ground. */
  keep(o: Held) {
    const idx: number[] = [], back: number[] = []; let q = 0;
    for (let i = 0; i < o.n; i++) { const mine = o.at![q] === i, b = mine ? o.b![q] : 0; if (mine) q++; if (o.cls[i] === 7 || o.cls[i] === 18 || b > 0.5) { idx.push(i); back.push(b); } }
    const n = idx.length, pos = new Float32Array(n * 3), cls = new Uint8Array(n), ret = new Uint8Array(n), h = new Int16Array(n), s = new Uint8Array(n * 4), inten = new Uint16Array(n), psid = new Uint16Array(n);
    idx.forEach((i, m) => { pos.set(o.pos.subarray(i * 3, i * 3 + 3), m * 3); cls[m] = o.cls[i]; ret[m] = o.ret[i]; h[m] = o.h[i]; s.set(o.s.subarray(i * 4, i * 4 + 4), m * 4); inten[m] = o.inten[i]; psid[m] = o.psid[i]; });
    return { n, pos, cls, ret, h, s, inten, psid, b: Float32Array.from(back) };
  }

  /** Nearest point to a place, among the loaded ones, with its cues in words. */
  pick(x: number, y: number, z: number, r: number, visible: (o: Held, i: number) => boolean) {
    let best = r * r, bo: Held | null = null, bi = -1;
    for (const o of this.nodes.values()) {
      if (x < o.ox - r || y < o.oy - r || z < o.oz - r || x > o.ox + o.size[0] + r || y > o.oy + o.size[1] + r || z > o.oz + o.size[2] + r) continue;
      const X = x - o.ox, Y = y - o.oy, Z = z - o.oz, p = o.pos;
      for (let i = 0, j = 0; i < o.n; i++, j += 3) {
        const a = p[j] - X, b = p[j + 1] - Y, c = p[j + 2] - Z, d = a * a + b * b + c * c;
        if (d < best && visible(o, i)) { best = d; bo = o; bi = i; }
      }
    }
    if (!bo) return null;
    const why: string[] = [], q = bo.at ? bo.at.indexOf(bi) : -1, c = this.cues(bo, bi, q >= 0 && bo.b ? bo.b[q] : NaN), s = score(c, why), j = bi * 3;
    return { x: bo.ox + bo.pos[j], y: bo.oy + bo.pos[j + 1], z: bo.oz + bo.pos[j + 2], cls: bo.cls[bi], rn: c.rn, nr: c.nr, h: c.h, slope: c.slope, s, why,
      inten: bo.inten[bi], line: bo.psid[bi], gps: bo.gps[bi], flags: bo.flags[bi], b: c.b, dip: c.dip };
  }
}

const AROUND: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
function overlaps(a: Held, b: Held) { return a.ox < b.ox + b.size[0] && b.ox < a.ox + a.size[0] && a.oy < b.oy + b.size[1] && b.oy < a.oy + a.size[1]; }
