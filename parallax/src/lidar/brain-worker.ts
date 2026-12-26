import { Brain, NOGROUND, HSCALE } from './brain';
let b = new Brain(); const post = (m: any, t: any[] = []) => (self as any).postMessage(m, t);
const swept = new Set<number>(); let run = 0;
const lastScored = new Map<number, number>();
let timer = false;
const kick = () => { if (!timer) { timer = true; setTimeout(work, 0); } };

function emitKeep(id: number) {
  const o = b.nodes.get(id); if (!o || !o.at) return;
  const k = b.keep(o);
  post({ t: 'keep', run, id, ox: o.ox, oy: o.oy, oz: o.oz, total: o.n, size: o.size, spacing: o.spacing, found: o.found, ...k }, [k.pos.buffer, k.cls.buffer, k.ret.buffer, k.h.buffer, k.s.buffer, k.inten.buffer, k.psid.buffer]);
}
const send = (o: any) => { const h = o.h.slice(), s = o.s.slice(); post({ t: 'scored', run, id: o.id, h, s }, [h.buffer, s.buffer]); };
// Squares whose every point is here. All are measured first and judged after, so each point is judged with its neighbours known.
type Square = { tile: string; ids: number[]; release: number[]; i: number; judging: boolean }; const squares: Square[] = [];
const times = new Map<number, number>(); let order: number[] = [];                   // what is on screen now, most important first
function one(): boolean {
  // 1. what is on screen and has no color yet
  const plain = () => { for (const id of order) { const o = b.nodes.get(id); if (o && o.onGpu && !o.full) return o; } if (!squares.length) for (const o of b.nodes.values()) if (o.onGpu && !o.full) return o; };
  const o = plain(); if (o) { b.measure(o); b.judge(o, true); lastScored.set(o.id, performance.now()); send(o); if (swept.has(o.id)) emitKeep(o.id); return true; }
  // 2. the squares read in full
  const q = squares[0];
  if (q) {
    while (q.i < q.ids.length) { const o = b.nodes.get(q.ids[q.i++]); if (!o) continue;
      if (!q.judging) { if (o.dirty || !o.at) { b.measure(o); o.dirty = false; return true; } }
      else { swept.add(o.id); b.judge(o, o.onGpu); lastScored.set(o.id, performance.now()); emitKeep(o.id); if (o.onGpu) send(o); return true; } }
    if (!q.judging) { if (squares.length === 1 || performance.now() - sheetAt > 12 * sheetMs) { const t = performance.now(); b.sheets(); sheetAt = performance.now(); sheetMs = sheetAt - t; } q.judging = true; q.i = 0; return true; }
    squares.shift(); for (const id of q.release) { const o = b.nodes.get(id); if (o && !o.onGpu) { b.drop(id); lastScored.delete(id); } }
    post({ t: 'sweptDone', run, tile: q.tile }); return true;
  }
  // 3. known already, but neighbours have arrived since: again, less and less often
  let best: any = null, bt = Infinity; const now = performance.now(); wait = Infinity;
  for (const o of b.nodes.values()) if (o.dirty && (o.onGpu || swept.has(o.id)) && o.at) { const due = (lastScored.get(o.id) || 0) + Math.min(9000, 900 * 2 ** (times.get(o.id) || 0)); if (due > now) wait = Math.min(wait, due - now); else if (due < bt) { bt = due; best = o; } }
  if (!best) return false;
  times.set(best.id, (times.get(best.id) || 0) + 1); b.measure(best); b.judge(best, best.onGpu); lastScored.set(best.id, now); if (best.onGpu) send(best); if (swept.has(best.id)) emitKeep(best.id); return true;
}
let wait = Infinity, sheetAt = -1e9, sheetMs = 0;     // the search for unnamed rock faces covers everything loaded, so it may take a twelfth of the time at most
function work() {
  timer = false; const t0 = performance.now(); let more = true;
  while (more && performance.now() - t0 < 30) more = one();
  if (more) kick(); else { post({ t: 'idle', run, ground: b.ground.points, waiting: wait < 1e9 }); if (wait < 1e9) setTimeout(kick, wait + 5); }
}
const copy = (o: any) => ({ n: o.n, pos: o.pos.slice(), cls: o.cls.slice(), ret: o.ret.slice(), inten: o.inten.slice(), psid: o.psid.slice() });
type Filter = { lo: number; hi: number; off: boolean[]; band: null | [number, number] };
const shown = (f: Filter) => (o: any, i: number) => {
  if (f.off[o.cls[i]]) return false;
  const h = o.h[i]; if (h === NOGROUND) return true;
  const m = h * HSCALE; return (m >= f.lo && m <= f.hi) || !!(f.band && m >= f.band[0] && m <= f.band[1]);
};
(self as any).onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.t === 'reset') { b = new Brain(); b.ground.cell = m.cell; swept.clear(); lastScored.clear(); times.clear(); squares.length = 0; run = m.run; return; }
  if (m.run !== run) return;
  if (m.t === 'node') { const o = b.add(m.d, m.size, m.gpu); if (m.gpu && o.full) send(o); kick(); }
  else if (m.t === 'give') {                        // already read for its square: hand it to the picture without a second download
    const o = b.nodes.get(m.id); if (!o) { post({ t: 'gone', run, id: m.id }); return; }
    o.onGpu = true; post({ t: 'data', run, id: o.id, d: copy(o) }); if (o.full) send(o); kick();
  }
  else if (m.t === 'order') { order = m.ids; kick(); }
  // off the screen; a square still waiting to be judged keeps its points until then
  else if (m.t === 'ungpu') { const o = b.nodes.get(m.id); if (o) { o.onGpu = false; if (!m.hold) { const q = squares.find(q => q.ids.includes(m.id)); if (q) q.release.push(m.id); else { b.drop(m.id); lastScored.delete(m.id); } } } }
  else if (m.t === 'swept') { squares.push({ tile: m.tile, ids: m.ids, release: m.release, i: 0, judging: false }); kick(); }
  else if (m.t === 'pick') { const f = shown(m.filter); post({ t: 'picked', q: m.q, hit: b.pick(m.x, m.y, m.z, m.r, f) }); }
  else if (m.t === 'ground') { const s: any = {}; const ok = b.ground.sample(m.x, m.y, s); post({ t: 'groundAt', q: m.q, z: ok ? s.z : null, level: s.level, dense: b.fine.get(b.col(m.x, m.y)) ?? null }); }
  else if (m.t === 'heights') { const n = m.xy.length / 2, z = new Float32Array(n), s: any = {}; for (let i = 0; i < n; i++) z[i] = b.ground.sample(m.xy[2 * i], m.xy[2 * i + 1], s) && s.level <= 2 ? s.z : NaN; post({ t: 'heightsAt', q: m.q, z }, [z.buffer]); }
  else if (m.t === 'grid') {                        // the ground on n x n cells whose corners are given every n/m cells
    const z = new Float32Array(m.n * m.n), s: any = {}, k = m.n / m.m, w = m.m + 1; for (let y = 0; y < m.n; y++) { const j = Math.floor(y / k), v = y / k - j; for (let x = 0; x < m.n; x++) { const i = Math.floor(x / k), u = x / k - i, a = (j * w + i) * 2, c = a + w * 2, f = (q: number) => (m.xy[a + q] * (1 - u) + m.xy[a + 2 + q] * u) * (1 - v) + (m.xy[c + q] * (1 - u) + m.xy[c + 2 + q] * u) * v; z[y * m.n + x] = b.ground.sample(f(0), f(1), s) && s.level <= 1 ? s.z : NaN; } }
    post({ t: 'gridAt', q: m.q, z }, [z.buffer]); }
  else if (m.t === 'slice') {                       // every point read so far within w of the line a-b: along, height, across, class, likeness
    const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, out: number[] = [], pad = m.w; let all = 0;
    for (const o of b.nodes.values()) { if (o.ox > Math.max(m.a[0], m.b[0]) + pad || o.oy > Math.max(m.a[1], m.b[1]) + pad || o.ox + o.size[0] < Math.min(m.a[0], m.b[0]) - pad || o.oy + o.size[1] < Math.min(m.a[1], m.b[1]) - pad) continue;
      for (let i = 0; i < o.n; i++) { const x = o.ox + o.pos[i * 3] - m.a[0], y = o.oy + o.pos[i * 3 + 1] - m.a[1], t = x * ux + y * uy, c = x * uy - y * ux; if (t < 0 || t > L || Math.abs(c) > m.w) continue; all++; out.push(t, o.oz + o.pos[i * 3 + 2], c, o.cls[i], o.s[i * 4], o.s[i * 4 + 1], o.s[i * 4 + 2], o.s[i * 4 + 3]); } }
    const g = new Float32Array(400), s: any = {}; for (let i = 0; i < 400; i++) g[i] = b.ground.sample(m.a[0] + dx * i / 399, m.a[1] + dy * i / 399, s) ? s.z : NaN; const f = new Float32Array(out); post({ t: 'sliced', q: m.q, f, g, L, all }, [f.buffer, g.buffer]);
  }
  else if (m.t === 'count') {
    const f = shown(m.filter), by: number[] = new Array(256).fill(0), like = [0, 0, 0, 0, 0]; let all = 0, hid = 0;
    for (const id of m.ids) { const o = b.nodes.get(id); if (!o || !o.full) continue; for (let i = 0; i < o.n; i++) { all++; by[o.cls[i]]++; if (!f(o, i)) hid++; const k = i * 4, s = o.s; let q = 0; for (let a = 1; a < 4; a++) if (s[k + a] > s[k + q]) q = a; like[s[k + q] < 140 ? 4 : q]++; } }
    post({ t: 'counted', run, all, hid, by, like });
  }
};
