import * as THREE from 'three';
import { Source } from './lidar/source';
import { View, GNode, CLASS_COLORS } from './view/view';
import { Controls } from './view/controls';
import { Frame } from './view/earth';
import { lonlat } from './view/globe';
import { N as N_LAY, CELLS } from './view/lay';
import { Features } from './view/features';
import { Store } from './core/model';
import { commands, listen } from './core/commands';
import { startApp, m1 } from './app';
declare const __DECODE__: string, __BRAIN__: string;
const $ = <T extends HTMLElement = any>(id: string) => document.getElementById(id) as T;
const esc = (s: any) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const big = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' billion' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : n.toLocaleString('en-US');
const worker = (src: string) => new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));

const view = new View($('gl')), ctl = new Controls(view, $('gl'));
let src: Source | null = null, run = 0, settled = false; const store = new Store();
// Heavy hand-overs to the graphics card wait in line, a few milliseconds of them per frame, so moving stays smooth while points arrive.
let line: (() => void)[] = []; const unload = (ms: number) => { const t = performance.now(); let n = 0; while (n < line.length && (performance.now() - t < ms || !n)) line[n++](); if (n) line = line.slice(n); };
const U = view.sharedU;

// ── workers ──────────────────────────────────────────────────────────────
type Task = { n: GNode; view: boolean };
const N = Math.max(4, Math.min(16, navigator.hardwareConcurrency || 8));
const pool = Array.from({ length: N }, () => ({ w: worker(__DECODE__), busy: null as null | Task }));
const brain = worker(__BRAIN__); brain.onerror = e => { console.error('brain', e.message, e.lineno, e.colno); toast('Scoring stopped: ' + e.message); };
const inBrain = new Set<number>(), loading = new Set<number>(), byId = new Map<number, GNode>(); let failed = 0, bytes = 0;

function start(t: Task) {
  const slot = pool.find(p => !p.busy); if (!slot || !src) return false;
  slot.busy = t; loading.add(t.n.id); byId.set(t.n.id, t.n); if (t.view) t.n.state = 1;
  slot.w.postMessage({ id: run + ':' + t.n.id, job: src.job(t.n) }); return true;
}
for (const p of pool) p.w.onmessage = e => {
  const t = p.busy!; p.busy = null; if (!e.data.id.startsWith(run + ':')) { pump(); return; }
  loading.delete(t.n.id);
  if (e.data.err) { t.n.fails = (t.n.fails || 0) + 1; t.n.state = 0; if (t.n.fails >= 4) { failed++; for (const s of tiles.values()) s.left?.delete(t.n.id); } toast('Some points did not load: ' + e.data.err); pump(); return; }
  const r = e.data.r, n = t.n; bytes += r.bytes; n.own = r.own;
  if (r.n !== n.count) console.warn('count differs', n.key, r.n, n.count);
  autoRange(r);
  const wantGpu = t.view || n.state === 1;
  const d = { id: n.id, ox: n.min[0], oy: n.min[1], oz: n.min[2], spacing: src!.rootSpacing / 2 ** n.d, leaf: !n.children.some(Boolean), n: r.n, pos: r.pos, cls: r.cls, ret: r.ret, inten: r.inten, psid: r.psid, gps: r.gps, flags: r.flags };
  if (wantGpu) show(n, { n: r.n, pos: r.pos.slice(), cls: r.cls.slice(), ret: r.ret.slice(), inten: r.inten.slice(), psid: r.psid.slice() });
  brain.postMessage({ t: 'node', run, d, size: n.size, gpu: wantGpu }, [r.pos.buffer, r.cls.buffer, r.ret.buffer, r.inten.buffer, r.psid.buffer, r.gps.buffer, r.flags.buffer]);
  inBrain.add(n.id); for (const s of tiles.values()) if (s.left?.delete(n.id) && !s.left.size) finish(s);
  pump();
};
/** Puts a node on screen the moment it is read. Its color is a first guess from the USGS class until it has been scored. */
function show(n: GNode, d: any) {
  const s = new Uint8Array(d.n * 4), h = new Int16Array(d.n).fill(-32768);
  for (let i = 0, k = 0; i < d.n; i++, k += 4) { const c = d.cls[i]; if (c === 2) s[k] = 255; else if (c === 18) s[k + 3] = 255; else if (c === 7) { s[k] = 90; s[k + 3] = 165; } else { s[k] = 105; s[k + 2] = 150; } }
  if (n.mesh) return; n.state = 3; const R = run; line.push(() => { if (n.mesh || R !== run) return; n.scored = false; view.addNode(n, d, h, s); dirty = true; });
}
let ranged = 0; const lows: number[] = [], highs: number[] = [];
function autoRange(r: any) { if (ranged > 12 || r.n < 200) return; ranged++; const a = Array.from(r.inten as Uint16Array).sort((x, y) => x - y); lows.push(a[a.length * 0.02 | 0]); highs.push(a[a.length * 0.96 | 0]); const md = (q: number[]) => [...q].sort((x, y) => x - y)[q.length >> 1]; U.uInt.value.set(md(lows), Math.max(md(highs), md(lows) + 1)); }

view.onExpand = n => { if (src) src.expand(n).then(() => { view.need = true; dirty = true; }).catch(() => { setTimeout(() => dirty = true, 2000); }); };
view.onDrop = n => { const hold = [...tiles.values()].some(s => s.ids?.has(n.id) && !s.done); brain.postMessage({ t: 'ungpu', run, id: n.id, hold }); if (!hold) inBrain.delete(n.id); n.state = 0; };

let dirty = true;
function pump() {
  if (!src) return;
  let free = pool.filter(p => !p.busy).length; const viewJobs = view.want.filter(n => !loading.has(n.id) && n.state !== 3 && n.state !== 2);
  // the view comes first, but the full read of the square around you always keeps a lane or two
  const sweepLane = !settled ? N : viewJobs.length ? 1 : N; let sweeping = pool.filter(p => p.busy && !p.busy.view).length;
  for (let i = 0; i < viewJobs.length; i++) { const n = viewJobs[i]; if (inBrain.has(n.id) && i < 60) { n.state = 3; brain.postMessage({ t: 'give', run, id: n.id }); viewJobs.splice(i--, 1); } }
  for (const n of viewJobs) {
    if (inBrain.has(n.id)) continue;
    if (free <= (sweeping < sweepLane && sweepQueue.length ? sweepLane - sweeping : 0)) break;
    if (start({ n, view: true })) free--;
  }
  while (free > 0 && sweepQueue.length) { const n = sweepQueue.shift()!; if (inBrain.has(n.id) || loading.has(n.id)) continue; if (start({ n, view: false })) { free--; sweeping++; } }
}

// ── full read of the ground around you ───────────────────────────────────
type Tile = { k: string; x: number; y: number; done: boolean; ids?: Set<number>; left?: Set<number>; pts: number };
const TILE = 200, tiles = new Map<string, Tile>(); let sweepQueue: GNode[] = [], active: Tile | null = null, reach = 200, planning = false, sweptPts = 0, keptPts = 0; const keeps = new Map<number, { total: number; n: number; leads: number[] }>();
/** First of all: every point in the few metres around the typed place, so the ground is known and the view can go there. */
async function firstLook() {
  const R = run, list: GNode[] = [], r = 12;
  const walk = async (n: GNode): Promise<void> => {
    if (n.min[0] > r || n.min[1] > r || n.min[0] + n.size[0] < -r || n.min[1] + n.size[1] < -r) return;
    if (n.pageState === 0) await src!.expand(n); if (R !== run) return; if (n.count) { list.push(n); byId.set(n.id, n); sweepQueue.push(n); pump(); }
    await Promise.all((n.children.filter(Boolean) as GNode[]).map(walk));
  };
  await walk(src!.root as GNode);
}
async function sweep() {
  if (!src || planning || !settled || view.lidar < .5) return;
  if (active && !active.done) return;
  let best: Tile | null = null, bd = Infinity; const r = settled ? reach : Math.min(reach, 1), b = src.localBounds();
  const m = Math.ceil(r / TILE), cx = Math.floor(focus.x / TILE), cy = Math.floor(focus.y / TILE);
  for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
    const x = cx + i, y = cy + j, X = (x + .5) * TILE, Y = (y + .5) * TILE, d = Math.hypot(X - focus.x, Y - focus.y); if (reach === 0 || d > Math.max(r, TILE * .75)) continue;
    if (X + TILE / 2 < b[0] || Y + TILE / 2 < b[1] || X - TILE / 2 > b[3] || Y - TILE / 2 > b[4]) continue;
    const k = x + ',' + y, t = tiles.get(k); if (t?.done) continue; if (d < bd) { bd = d; best = t || { k, x, y, done: false, pts: 0 }; }
  }
  if (!best) { showSweep(); return; }
  active = best; tiles.set(best.k, best); planning = true; const R = run;
  try {
    const x0 = best.x * TILE, y0 = best.y * TILE, x1 = x0 + TILE, y1 = y0 + TILE, list: GNode[] = [];
    const walk = async (n: GNode): Promise<void> => {
      if (n.min[0] > x1 || n.min[1] > y1 || n.min[0] + n.size[0] < x0 || n.min[1] + n.size[1] < y0) return;
      while (n.pageState === 1) await new Promise(q => setTimeout(q, 60)); if (n.pageState === 0) await src!.expand(n);
      if (n.count) list.push(n); await Promise.all((n.children.filter(Boolean) as GNode[]).map(walk));
    };
    await walk(src.root as GNode); if (R !== run) return;
    best.ids = new Set(list.map(n => n.id)); best.pts = list.reduce((a, n) => a + n.count, 0); best.left = new Set(list.filter(n => !inBrain.has(n.id)).map(n => n.id));
    for (const n of list) byId.set(n.id, n);
    if (!best.left.size) finish(best); else { sweepQueue = list.filter(n => best!.left!.has(n.id)).sort((a, b) => a.d - b.d); pump(); }
  } catch (e: any) { toast('Reading around you stopped: ' + e.message); tiles.delete(best.k); active = null; } finally { planning = false; }
}
function finish(t: Tile) {
  if (t.done) return; t.done = true; t.left = undefined;
  const release: number[] = [];
  for (const id of t.ids!) { const n = byId.get(id)!; let all = true;
    for (let x = Math.floor(n.min[0] / TILE); x <= Math.floor((n.min[0] + n.size[0]) / TILE) && all; x++) for (let y = Math.floor(n.min[1] / TILE); y <= Math.floor((n.min[1] + n.size[1]) / TILE); y++) if (!tiles.get(x + ',' + y)?.done) { all = false; break; }
    if (all && n.state !== 2 && n.state !== 3) { release.push(id); inBrain.delete(id); } }
  brain.postMessage({ t: 'swept', run, ids: [...t.ids!], release, tile: t.k });
}
let sweptAll = false;
function showSweep() {
  const done = [...tiles.values()].filter(t => t.done).length, a = active && !active.done ? active : null, m = Math.ceil(reach / TILE); let total = 0;
  for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) if (Math.hypot((Math.floor(focus.x / TILE) + i + .5) * TILE - focus.x, (Math.floor(focus.y / TILE) + j + .5) * TILE - focus.y) <= Math.max(reach, TILE * .75)) total++;
  let here = 0; for (const t of tiles.values()) if (t.done && Math.hypot((t.x + .5) * TILE - focus.x, (t.y + .5) * TILE - focus.y) <= Math.max(reach, TILE * .75)) here++;
  const part = a?.ids && a.left ? 1 - a.left.size / Math.max(1, a.ids.size) : 0;
  $('sweepbar').style.width = (reach ? Math.min(100, 100 * (here + part) / Math.max(1, total)) : 0) + '%';
  $('sweeptext').textContent = !src ? '' : !reach ? 'Off. Far away, noise points thin out like any other point.' : `${here} of ${total} squares around you read. ${big(sweptPts)} points read, ${big(keptPts)} noise and deep points kept.`;
  sweptAll = here >= total; void done;
}

// ── messages from the brain ──────────────────────────────────────────────
let groundN = 0, fineT = 0; let keepsNew = false; const asks = new Map<number, (m: any) => void>(); let q = 0;
const ask = (m: any) => new Promise<any>(r => { m.q = ++q; asks.set(m.q, r); brain.postMessage(m); });
brain.onmessage = e => {
  const m = e.data;
  if (m.q) { asks.get(m.q)?.(m); asks.delete(m.q); return; }
  if (m.run !== run) return;
  if (m.t === 'data') { const n = byId.get(m.id); if (n && n.state === 3) show(n, m.d); return; }
  if (m.t === 'gone') { inBrain.delete(m.id); const n = byId.get(m.id); if (n) n.state = 0; dirty = true; return; }
  if (m.t === 'scored') { const n = byId.get(m.id); if (!n) return; const R = run; line.push(() => { if (R !== run) return; n.scored = true; view.setScores(n, m.h, m.s); }); statT = 0; }
  else if (m.t === 'keep') {
    const o = keeps.get(m.id); if (o) { sweptPts -= o.total; keptPts -= o.n; } const leads: number[] = m.found;
    keeps.set(m.id, { total: m.total, n: m.n, leads }); sweptPts += m.total; keptPts += m.n; view.addPins(m.id, m, m.spacing);
    keepsNew = true;
  } else if (m.t === 'idle') { if (m.ground !== groundN && performance.now() - fineT > 3000) { groundN = m.ground; fineT = performance.now(); view.globe.fineAge++; features.resettle(); dirty = true; } if (keepsNew && settled) { keepsNew = false; groupLeads(); } }
  else if (m.t === 'sweptDone') { fineT = 0; groupLeads(); showSweep(); sweep(); }
  else if (m.t === 'counted') { counting = false; showCounts(m); }
};

// ── leads: neighbouring lead points behind the ground, gathered into spots ──
type Lead = { x: number; y: number; z: number; n: number; deep: number; w: number };
let leads: Lead[] = [], cur = -1, auto = true, guess = true;
function groupLeads() {
  const cells = new Map<string, number[][]>(); const S = 4;
  for (const k of keeps.values()) for (let i = 0; i < k.leads.length; i += 5) { const p = k.leads.slice(i, i + 5), key = Math.floor(p[0] / S) + ',' + Math.floor(p[1] / S); (cells.get(key) || cells.set(key, []).get(key)!).push(p); }
  const seen = new Set<string>(), out: Lead[] = [];
  for (const k of cells.keys()) { if (seen.has(k)) continue; const st = [k], pts: number[][] = []; seen.add(k);
    while (st.length) { const c = st.pop()!; pts.push(...cells.get(c)!); const [a, b] = c.split(',').map(Number); if (pts.length < 4000) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const n = (a + i) + ',' + (b + j); if (cells.has(n) && !seen.has(n)) { seen.add(n); st.push(n); } } }
    if (pts.length < 2) continue; const W = pts.reduce((s, p) => s + p[4], 0), av = (i: number) => pts.reduce((s, p) => s + p[i] * p[4], 0) / W, deep = pts.reduce((a, p) => Math.max(a, p[3]), 0);
    out.push({ x: av(0), y: av(1), z: av(2), n: pts.length, deep, w: Math.min(12, Math.sqrt(W)) * Math.sqrt(Math.min(20, deep)) }); }
  const was = leads[cur]; leads = out.sort((a, b) => b.w - a.w); cur = was ? leads.findIndex(l => Math.hypot(l.x - was.x, l.y - was.y) < 3) : -1; showLeads();
}
function showLeads() { $('leadn').textContent = !auto ? 'off' : leads.length ? String(leads.length) : ''; $('leads').innerHTML = leads.length ? leads.slice(0, 200).map((l, i) => `<li data-i="${i}" class="${i === cur ? 'on' : ''}"><span>${i + 1}</span>${l.deep.toFixed(1)} m deep<span>${l.n} pts</span></li>`).join('') : '<p class="note">Groups of lead points behind the ground show up here as the squares around you are read.</p>'; }
function goLead(i: number) { if (!leads.length || !auto) return; cur = (i + leads.length) % leads.length; showLeads(); $('leads').querySelector('.on')?.scrollIntoView({ block: 'nearest' }); const l = leads[cur]; fromBelow(new THREE.Vector3(l.x, l.y, l.z + 0.5), Math.max(9, Math.min(40, l.deep * 2.2))); ring(l); }
const ringM = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos(i / 32 * Math.PI), Math.sin(i / 32 * Math.PI), 0))), new THREE.LineBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true, opacity: .9 })); ringM.visible = false; ringM.frustumCulled = false; view.over.add(ringM);
function ring(l: { x: number; y: number; z: number } | null, r = 3) { ringM.visible = !!l; if (l) { view.bend(l.x, l.y, l.z, ringM.position); ringM.scale.setScalar(r); } view.need = true; }
function fromBelow(at: THREE.Vector3, d: number) { const a = ctl.yaw, p = new THREE.Vector3(Math.sin(a), -Math.cos(a), 0).multiplyScalar(d * .82); ctl.goTo(view.toWorld(at.clone().add(p).add(new THREE.Vector3(0, 0, -d * .57))), view.toWorld(at)); }
async function below() { if (!src) return; const el = $('gl'), at = view.hit(el.clientWidth / 2, el.clientHeight / 2, 60), eye = view.toFlat(view.cam.position), p = at ? view.toFlat(at) : eye.clone(); const g = await ask({ t: 'ground', run, x: p.x, y: p.y }); if (g.z !== null) p.z = g.z; fromBelow(p, Math.max(20, Math.min(90, eye.distanceTo(p) * .6))); }

// ── opening a cloud ──────────────────────────────────────────────────────
const focus = new THREE.Vector3(); let place: [number, number] | null = null;
function parsePlace(s: string): [number, number] | null { const m = s.replace(/[°,;]/g, ' ').match(/(-?\d+(?:\.\d+)?)\s*([NS])?\s+(-?\d+(?:\.\d+)?)\s*([EW])?/i); if (!m) return null; let a = +m[1], b = +m[3]; if (/s/i.test(m[2] || '')) a = -Math.abs(a); if (/w/i.test(m[4] || '')) b = -Math.abs(b); return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [b, a] : null; }
async function openNow(make: () => Promise<Source>, fly = false) {
  run++; line = []; settled = false; src = null; view.clear(); tiles.clear(); keeps.clear(); byId.clear(); inBrain.clear(); loading.clear(); sweepQueue = []; active = null; planning = false; leads = []; cur = -1; sweptPts = keptPts = 0; failed = 0; ranged = 0; lows.length = highs.length = 0; ring(null); showLeads(); $('card').hidden = true; groundN = 0;
  brain.postMessage({ t: 'reset', run, cell: +$('cell').value }); const R = run; opening = true;
  let s: Source; try { s = await make(); } catch (e: any) { if (R === run) { opening = false; toast('Could not open it: ' + e.message, 9000); } return; }
  if (R !== run) return; opening = false; src = s; view.setSource(s); const b = s.localBounds(); U.uZ.value.set(b[2], Math.min(b[5], b[2] + 3000)); focus.set(0, 0, 0);
  if (!view.flat) level(); if (fly && !view.flat) { const g = s.localToLonLat(0, 0); flyTo(g[0], g[1]); }
  if (view.flat) { const z = (b[2] + b[5]) / 2; toast('This file does not say where on the Earth it is, so it is shown without the globe.', 9000); view.cam.position.set(0, -10, z + 4000); ctl.yaw = 0; ctl.pitch = -1.2; ctl.apply(); }
  settled = !view.flat; dirty = true; firstLook().catch(e => toast('Could not read the cloud: ' + e.message)); const t0 = performance.now(); let last = NaN;
  while (R === run) {                                    // the ground gets better as finer points arrive
    const g = await ask({ t: 'ground', run, x: 0, y: 0 }); if (R !== run) return;
    if (g.z !== null && !(Math.abs(g.z - last) < 1.5)) { last = g.z; U.uZ.value.set(g.z - 120, g.z + 160); if (view.flat) { ctl.goTo(new THREE.Vector3(0, -150, g.z + 105), new THREE.Vector3(0, 0, g.z), 0); settled = true; } dirty = true; }
    if (g.z !== null && g.dense !== null && g.dense < 1.5) break; if (performance.now() - t0 > 40000) break;
    await new Promise(r => setTimeout(r, 150));
  }
  settled = true;
}
let opening = false;

// ── one place: the globe, the camera's table, and LiDAR that opens by itself ──
/** Keeps "up" true under the camera. Near an open cloud the camera shares the cloud's own table, so nothing there is ever rounded twice. */
function level() {
  if (view.flat) return; const c = view.cam.position, g = view.frameW.geo(c), off = (f: Frame) => Math.hypot((((g[0] - f.lon + 540) % 360) - 180) * Math.cos(g[1] * Math.PI / 180), g[1] - f.lat) * 111000;
  const home = view.cloud && g[2] < 40000 && off(view.cloud) < 45000 ? view.cloud : null, high = g[2] > 20000;
  if (home) { if (view.frameW !== home) ctl.carry(view.rebase(home), !high); } else if (off(view.frameW) > (high ? 1 : 4000)) ctl.carry(view.rebase(new Frame(g[0], Math.max(-89, Math.min(89, g[1])))), !high);
}
ctl.onLevel = level;
async function flyTo(lon: number, lat: number) { const z = await Promise.race([view.globe.fetchHeight(lon, lat), new Promise<null>(r => setTimeout(() => r(null), 4000))]) ?? 0; ctl.travel(lon, lat - 150 / 111132, z + 105, 0, -Math.atan2(105, 150)); }
function wholeEarth() { const g = view.frameW.geo(view.cam.position); ctl.travel(g[0], g[1], 1.4e7, 0, -1.55); }
const inRing = (x: number, y: number, r: number[][]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const yearOf = (n: string) => { const m = n.match(/(?:19|20)\d\d|_[A-D](\d\d)\b/g); return m ? +m[m.length - 1].replace(/_[A-D]/, '20') : 0; };
/** The USGS clouds that cover a place, newest first. The list is searched here: the place itself is not sent. */
let catalogP: Promise<any> | null = null; async function cloudsAt([x, y]: [number, number]) {
  catalogP ||= fetch(USGS).then(r => r.json()).catch(e => { catalogP = null; throw e; }); const c = await catalogP;
  for (const f of c.features) if (!f.b) { f.p = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; let b = [1e9, 1e9, -1e9, -1e9]; for (const p of f.p) for (const q of p[0]) b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])]; f.b = b; }
  return c.features.filter((f: any) => x >= f.b[0] && x <= f.b[2] && y >= f.b[1] && y <= f.b[3] && f.p.some((p: any) => inRing(x, y, p[0]) && !p.slice(1).some((r: any) => inRing(x, y, r)))).map((f: any) => f.properties).sort((a: any, b: any) => yearOf(b.name) - yearOf(a.name));
}
function listClouds(hit: any[]) { $('clouds').innerHTML = hit.length ? hit.map((p: any) => `<button data-u="${esc(p.url)}">${esc(p.name)}<small>${big(p.count)} points</small></button>`).join('') : '<p class="note">USGS has no streamed cloud here. The terrain still shows.</p>'; }
let looking = false, lookedAt: [number, number] | null = null, openUrl = '', noLidar = false;
/** Low over the ground and holding still: open whatever LiDAR lies under the middle of the screen, unless it is open already. */
async function autoOpen() {
  if (looking || opening || view.flat || !$('autolidar').checked || ctl.journey || performance.now() - ctl.moved < 450 || agl > 3500) return;
  const e = $('gl'), p = view.hit(e.clientWidth / 2, e.clientHeight / 2, 20) || (agl < 0 ? view.cam.position : null); if (!p || p.distanceTo(view.cam.position) > 8000) return; const g = view.frameW.geo(p), at: [number, number] = [g[0], g[1]], km = (a: [number, number]) => Math.hypot((a[0] - at[0]) * Math.cos(at[1] * Math.PI / 180), a[1] - at[1]) * 111;
  if (lookedAt && km(lookedAt) < .4 || src && !openUrl) return; looking = true;
  try { const hit = await cloudsAt(at); lookedAt = at; noLidar = !hit.length; const same = src && hit.some((h: any) => h.url === openUrl); if (same && km(src!.localToLonLat(0, 0)) < 40) return; if (!hit.length) { if (!src) listClouds(hit); return; } listClouds(hit); place = at; openUsgs(same ? openUrl : hit[0].url, false); } catch { /* asked again at the next stop */ } finally { looking = false; }
}
let lidarOn = true, agl = 1e7, eyeGround: number | null = null, eyeAt = [0, 0], keepAll = false;
/** How high the camera is over the ground, from the points where they are, from the terrain elsewhere. */
function altitude() {
  if (view.flat) { agl = ctl.hag; view.lidar = 1; view.hag = agl; return; } const c = view.cam.position, g = view.frameW.geo(c), t = view.globe.height(g[0], g[1]), here = src && view.covers(g[0], g[1]);
  // the LiDAR's own answer comes a moment later, so it counts only while the camera is still where it was asked for
  const f0 = here && lidarOn && view.lidar > 0 && eyeGround !== null ? view.toFlat(c) : null; agl = g[2] - (f0 && Math.hypot(f0.x - eyeAt[0], f0.y - eyeAt[1]) < 2.5 ? eyeGround! : t ?? 0); view.hag = agl; ctl.hag = agl; let out = 0; if (src) { const b = src.localBounds(), f = view.toFlat(c); out = Math.hypot(Math.max(b[0] - f.x, 0, f.x - b[3]), Math.max(b[1] - f.y, 0, f.y - b[4])); }
  const d = Math.max(agl, out), was = view.lidar; view.lidar = src && lidarOn ? Math.max(0, Math.min(1, (7000 - d) / 3000)) : 0; view.globe.under = Math.max(0, Math.min(1, -agl / 2)); if ((was > 0) !== (view.lidar > 0)) dirty = true;
}
let lastOpen: null | (() => Promise<void>) = null;
function open(mk: () => Promise<Source>, fly = true) { lastOpen = () => openNow(mk); return openNow(mk, fly); }
const USGS = 'https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson';
async function find() {
  place = parsePlace($('where').value); if (!place) { toast('Type a latitude and a longitude, like 45.5, -100.25'); return; }
  localStorage.setItem('parallax.where', $('where').value); $('find').disabled = true; $('find').textContent = 'Looking…'; if (view.flat) { run++; src = null; view.clear(); } flyTo(place[0], place[1]);
  try { const at = place, hit = await cloudsAt(at); lookedAt = at; noLidar = !hit.length; listClouds(hit); if (hit.length) openUsgs(hit[0].url, false); }
  catch (e: any) { toast('Could not read the USGS list: ' + e.message); } finally { $('find').disabled = false; $('find').textContent = 'Go there and find LiDAR'; }
}
function openUsgs(u: string, fly = false) { openUrl = u; for (const b of $('clouds').querySelectorAll('button')) b.classList.toggle('on', (b as HTMLElement).dataset.u === u); open(() => Source.ept(u, null, place || undefined), fly); }
$('find').onclick = find; $('where').onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter') find(); };
$('clouds').onclick = (e: any) => { const u = e.target.closest('button')?.dataset.u; if (u) { const g = view.frameW.geo(view.hit(innerWidth / 2, innerHeight / 2, 20) || view.cam.position); if (agl < 7000) place = [g[0], g[1]]; openUsgs(u, agl >= 7000); } };
$('openlink').onclick = () => { const u = $('link').value.trim(); if (!u) return; openUrl = ''; place = parsePlace($('where').value); open(() => /\.laz(\?|$)/i.test(u) ? Source.copcFile(u, place || undefined) : Source.ept(/ept\.json/.test(u) ? u : u.replace(/\/?$/, '/ept.json'), null, place || undefined)); };
$('openfile').onclick = () => $('file').click(); $('opendir').onclick = () => $('dir').click();
$('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) { openUrl = ''; place = parsePlace($('where').value); open(() => Source.copcFile(f, place || undefined)); } };
$('dir').onchange = () => { const m = new Map<string, File>(); let root = ''; for (const f of $('dir').files as FileList) if (f.webkitRelativePath.endsWith('/ept.json')) { const r = f.webkitRelativePath.slice(0, -8); if (!root || r.length < root.length) root = r; }
  for (const f of $('dir').files as FileList) if (f.webkitRelativePath.startsWith(root)) m.set(f.webkitRelativePath.slice(root.length), f); if (!root) return toast('That folder has no ept.json'); openUrl = ''; place = parsePlace($('where').value); open(() => Source.ept(root + 'ept.json', m, place || undefined).then(s => s)); };

// ── panel ────────────────────────────────────────────────────────────────
const LIKE = ['Terrain', 'Lead', 'Vegetation', 'Noise'], saved = JSON.parse(localStorage.getItem('parallax.set') || '{}'); const keep = (k: string, v: any) => { saved[k] = v; localStorage.setItem('parallax.set', JSON.stringify(saved)); };
$('four').innerHTML = LIKE.map((n, i) => `<div class="like"><input type="color" data-i="${i}" value="#${U.uCol.value[i].getHexString(THREE.LinearSRGBColorSpace)}" aria-label="${n} color"><b style="font-weight:400">${n}</b><input type="range" data-i="${i}" min="0" max="4" step="0.05" value="${U.uGain.value[i]}" aria-label="${n} strength"><span data-n="${i}"></span></div>`).join('') + '<div class="mix"></div><p class="note"><span data-n="4"></span> in between: not sure.</p>';
const mix = () => { const c = U.uCol.value.map((x: THREE.Color) => '#' + x.getHexString(THREE.LinearSRGBColorSpace)); ($('four').querySelector('.mix') as HTMLElement).style.background = `linear-gradient(90deg,${c[2]},${c[0]} 33%,${c[1]} 66%,${c[3]})`; };
$('four').oninput = (e: any) => { const t = e.target, i = +t.dataset.i; if (t.type === 'color') { U.uCol.value[i].setStyle(t.value, THREE.LinearSRGBColorSpace); keep('col', U.uCol.value.map((c: THREE.Color) => '#' + c.getHexString(THREE.LinearSRGBColorSpace))); } else { U.uGain.value[i] = +t.value; keep('gain', U.uGain.value); } mix(); view.need = true; };
if (saved.col) saved.col.forEach((c: string, i: number) => { U.uCol.value[i].setStyle(c, THREE.LinearSRGBColorSpace); ($('four').querySelectorAll('input[type=color]')[i] as any).value = c; });
if (saved.gain) saved.gain.forEach((g: number, i: number) => { U.uGain.value[i] = g; ($('four').querySelectorAll('input[type=range]')[i] as any).value = g; }); mix();
const slider = (id: string, f: (v: number) => void) => { const el = $(id); if (saved[id] !== undefined) el.value = saved[id]; f(+el.value); el.addEventListener('input', () => { f(+el.value); keep(id, +el.value); view.need = true; dirty = true; }); };
slider('sharp', v => U.uSharp.value = v); slider('size', v => U.uScale.value = v); slider('edl', v => view.edl.uniforms.k.value = v); slider('shade', v => U.uShade.value = v); slider('leadsize', v => U.uLeadSize.value = v);
slider('detail', v => view.minPx = 250 - v); slider('budget', v => { view.budget = v * 1e6; $('budgetv').textContent = v + ' million'; });
$('mode').onchange = () => { const m = +$('mode').value; guess = m !== 7; U.uAuto.value = guess; U.uMode.value = guess ? m : 0; $('card').hidden = true; view.need = true; };   // 7: whatever lies below the ground is one plain color
$('keepall').checked = keepAll = saved.keepAll !== false; $('keepall').onchange = () => { keepAll = $('keepall').checked; keep('keepAll', keepAll); };
$('reach').onchange = () => { reach = +$('reach').value; showSweep(); sweep(); };
$('cell').onchange = () => { if (src) lastOpen?.(); };


const F = { lo: -Infinity, hi: Infinity, off: new Array(256).fill(false) as boolean[], band: null as null | [number, number] };
const toM = (t: number) => Math.sign(t) * Math.abs(t) ** 2.4 * 150, toT = (m: number) => Math.sign(m) * Math.min(1, (Math.abs(m) / 150) ** (1 / 2.4));
function applyF(from?: string) {
  if (from !== 'text') { $('lo').value = F.lo === -Infinity ? '' : +F.lo.toFixed(1); $('hi').value = F.hi === Infinity ? '' : +F.hi.toFixed(1); }
  if (from !== 'range') { $('lor').value = F.lo === -Infinity ? -1 : toT(F.lo); $('hir').value = F.hi === Infinity ? 1 : toT(F.hi); }
  U.uHag.value.set(F.lo === -Infinity ? -1e6 : F.lo, F.hi === Infinity ? 1e6 : F.hi); U.uBand.value.set(F.band?.[0] ?? 0, F.band?.[1] ?? 0, F.band ? 1 : 0);
  const o = U.uOff.value as Uint32Array; o.fill(0); F.off.forEach((v, i) => { if (v) o[i >> 5] |= 1 << (i & 31); }); statT = 0; view.need = true;
}
$('lor').oninput = () => { const t = +$('lor').value; F.lo = t <= -0.995 ? -Infinity : toM(t); if (F.lo > F.hi) F.lo = F.hi; applyF('range'); }; $('hir').oninput = () => { const t = +$('hir').value; F.hi = t >= 0.995 ? Infinity : toM(t); if (F.hi < F.lo) F.hi = F.lo; applyF('range'); };
const num = (s: string, d: number) => { const v = parseFloat(s.replace(',', '.')); return isFinite(v) ? v : d; };
$('lo').oninput = () => { F.lo = num($('lo').value, -Infinity); applyF('text'); }; $('hi').oninput = () => { F.hi = num($('hi').value, Infinity); applyF('text'); };
const PRE: [string, number, number][] = [['All', -Infinity, Infinity], ['Below ground', -Infinity, -0.3], ['No trees', -Infinity, 0.5], ['Cut crazy low', -30, Infinity]];
$('hagp').innerHTML = PRE.map((p, i) => `<button data-i="${i}">${p[0]}</button>`).join(''); $('hagp').onclick = (e: any) => { const p = PRE[e.target.dataset.i]; if (p) { F.lo = p[1]; F.hi = p[2]; applyF(); } };
const bandF = () => { F.band = $('band').checked ? [num($('blo').value, 0.3), num($('bhi').value, 2.5)] : null; applyF(); }; $('band').onchange = $('blo').oninput = $('bhi').oninput = bandF;
const xrayF = () => { view.xrayOn = auto && $('xray').checked; view.need = true; }; $('xray').onchange = xrayF;
/** The leads list, the marker and the see-through view. Reading, coloring and the points themselves do not depend on it. */
function setAuto(on: boolean) {
  auto = on; $('auto').checked = on; keep('auto', on); $('leadbox').hidden = !on; if (!on) ring(null); xrayF(); showLeads();
  $('autonote').textContent = on ? '' : 'Off. Every point is still read, drawn and colored. Orange belongs to Color (LiDAR), where you can turn the guessing off too.';
}
$('auto').onchange = () => setAuto($('auto').checked);
$('prev').onclick = () => goLead(cur - 1); $('next').onclick = () => goLead(cur + 1); $('below').onclick = below; $('leads').onclick = (e: any) => { const l = e.target.closest('li'); if (l) goLead(+l.dataset.i); };
const NAMES: Record<number, string> = { 0: 'Never classified', 1: 'Unclassified', 2: 'Ground', 3: 'Low vegetation', 4: 'Medium vegetation', 5: 'High vegetation', 6: 'Building', 7: 'Low noise', 8: 'Key point', 9: 'Water', 10: 'Rail', 11: 'Road', 12: 'Overlap', 17: 'Bridge deck', 18: 'High noise', 20: 'Ignored ground', 21: 'Snow', 22: 'Temporal exclusion' };
/** FLEX's keys 1 to 5: other, ground, vegetation, low noise, everything. */
const GROUPS: ((c: number) => boolean)[] = [c => ![2, 3, 4, 5, 6, 7].includes(c), c => c === 2, c => c >= 3 && c <= 6, c => c === 7, () => true];
function classGroup(i: number) { const g = GROUPS[i]; let off = false; for (let c = 0; c < 256; c++) if (g(c) && !F.off[c]) off = true; for (let c = 0; c < 256; c++) if (g(c)) F.off[c] = off; applyF(); }

let counting = false, statT = 0, counts: any = null;
function showCounts(m: any) {
  counts = m; const sum = m.like.reduce((a: number, b: number) => a + b, 0) || 1; for (const el of $('four').querySelectorAll('[data-n]')) { const v = m.like[+(el as HTMLElement).dataset.n!] / sum; el.textContent = v === 0 ? '0%' : v < 0.001 ? '<0.1%' : (v * 100).toFixed(v < .1 ? 1 : 0) + '%'; }
  const rows = m.by.map((n: number, c: number) => [c, n]).filter((r: number[]) => r[1] || F.off[r[0]]); const key = rows.map((r: number[]) => r[0]).join(); const box = $('classes');
  if (box.dataset.k !== key) { box.dataset.k = key; box.innerHTML = rows.map((r: number[]) => `<label><input type="checkbox" data-c="${r[0]}"><u style="background:rgb(${(CLASS_COLORS[r[0]] || [.8, .4, .6]).map(v => v * 255 | 0).join()})"></u>${r[0]} ${NAMES[r[0]] || 'Other'}<span></span></label>`).join(''); }
  for (const l of box.querySelectorAll('label')) { const i = l.querySelector('input')!, c = +i.dataset.c!; i.checked = !F.off[c]; l.querySelector('span')!.textContent = m.by[c].toLocaleString('en-US'); } status();
}
$('classes').onchange = (e: any) => { const c = e.target.dataset.c; if (c !== undefined) { F.off[+c] = !e.target.checked; applyF(); } };
let busyText = ''; const busy = (s: string) => { busyText = s; status(); };
function status() {
  const l = pool.filter(p => p.busy).length, P: string[] = []; const map = view.globe.pending ? ` <span class="m">· loading map</span>` : view.globe.errors.has('photos') ? ' <span class="hid">· photos did not load, showing shaded ground</span>' : '';
  if (!src || !view.lidar && !view.flat) { $('status').innerHTML = (opening ? '<b>Opening the LiDAR…</b>' : agl < 3500 && noLidar ? '<b>No streamed LiDAR here</b>' : '<span class="m">Zoom in or type a place (G). LiDAR opens by itself close to the ground.</span>') + map; return; }
  if (busyText) P.push(`<b>${busyText}</b>`); else { P.push(`<b>${big(Math.max(0, view.drawn - (counts?.hid || 0)))}</b> points drawn`);     const un = view.visible.reduce((a, n) => a + (n.scored ? 0 : n.count), 0); if (un && view.drawn) P.push(`<span class="hid">coloring ${Math.floor(100 * (1 - un / view.drawn))}%</span>`); if (counts?.hid) P.push(`<span class="hid">${big(counts.hid)} hidden by ${[F.lo > -Infinity || F.hi < Infinity ? 'height' : '', F.off.some(Boolean) ? 'class' : ''].filter(Boolean).join(' and ') || 'filters'}</span>`); else P.push(view.lidar < 1 ? '<span class="m">LiDAR fading in, full below 4 km</span>' : '<span class="m">nothing hidden</span>'); if (l) P.push(`<span class="m">loading ${l}</span>`); if (failed) P.push(`<span class="hid">${failed} blocks failed</span>`); }
  $('status').innerHTML = P.join(' · ') + map + (src && view.pinsShown ? `<br><b>${big(view.pinsShown)}</b> noise and deep points, all of them ${keepAll ? 'where you have been' : `within ${reach} m`}${sweptAll ? '' : ' (still reading)'}` : '') + (src ? `<br><span class="m">${esc(src.name)}</span>` : '');
}
let toastT: any; function toast(s: string, ms = 5000) { const t = $('toast'); t.textContent = s; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms); }

async function inspect(x: number, y: number) {
  const w = view.place(x, y), p = w && view.toFlat(w); if (!p || !w) { $('card').hidden = true; ring(null); return; }
  const R = run, d = w.distanceTo(view.cam.position), m = await ask({ t: 'pick', run, x: p.x, y: p.y, z: p.z, r: Math.max(0.6, d * 0.02), filter: F }); if (R !== run) return; const h = m.hit; if (!h) return;
  const top = h.s.indexOf(Math.max(...h.s)), sure = h.s[top], [lon, lat] = src!.localToLonLat(h.x, h.y); ring(h, Math.max(0.35, d * 0.012));
  const c = $('card'), col = U.uCol.value.map((q: THREE.Color) => '#' + q.getHexString(THREE.LinearSRGBColorSpace)); const second = h.s.map((v: number, i: number) => [v, i]).sort((a: number[], b: number[]) => b[0] - a[0])[1];
  c.innerHTML = `<button class="x" aria-label="Close">×</button><h3>${!guess && h.h < -.35 && h.s[1] + h.s[3] > .5 ? 'Below the ground' : sure > .55 ? LIKE[top] : `Not sure: ${LIKE[top].toLowerCase()} or ${LIKE[second[1]].toLowerCase()}`}</h3>${!guess ? '' : LIKE.map((n, i) => `<div class="sb">${n}<i><u style="width:${h.s[i] * 100}%;background:${col[i]}"></u></i>${Math.round(h.s[i] * 100)}%</div>`).join('')}${!guess ? '' : `<ul>${h.why.map((w: string) => `<li>${esc(w)}</li>`).join('')}</ul>`}
  <dl><dt>USGS class</dt><dd>${h.cls} ${NAMES[h.cls] || ''}</dd><dt>Above ground</dt><dd>${h.h === h.h ? h.h.toFixed(2) + ' m' : 'unknown'}</dd><dt>Elevation</dt><dd>${h.z.toFixed(2)} m</dd><dt>Return</dt><dd>${h.rn} of ${h.nr}</dd><dt>Flight line</dt><dd>${h.line}</dd><dt>Intensity</dt><dd>${h.inten}</dd>${h.flags & 4 ? '<dt>Flag</dt><dd>withheld</dd>' : ''}<dt>Place</dt><dd>${lat.toFixed(6)}, ${lon.toFixed(6)}</dd></dl>`;
  c.hidden = false; const W = innerWidth, H = innerHeight; c.style.left = Math.min(W - 302, x + 18) + 'px'; c.style.top = '0px'; c.style.top = Math.max(10, Math.min(H - c.offsetHeight - 60, y - 40)) + 'px'; (c.querySelector('.x') as HTMLElement).onclick = () => { c.hidden = true; ring(null); };
}

// ── frame loop: draws only when something changed ────────────────────────
const cx = ($('compass') as HTMLCanvasElement).getContext('2d')!; $('compass').onclick = () => { const e = $('gl'), at = view.place(e.clientWidth / 2, e.clientHeight / 2, 40); if (at) ctl.orbit(at, -ctl.yaw, 0); else { ctl.yaw = 0; ctl.apply(); } };
function compass() { cx.clearRect(0, 0, 72, 72); cx.save(); cx.translate(36, 36); cx.rotate(ctl.yaw); cx.fillStyle = '#ff6b3d'; cx.beginPath(); cx.moveTo(0, -30); cx.lineTo(9, 0); cx.lineTo(-9, 0); cx.fill(); cx.fillStyle = '#969cab'; cx.beginPath(); cx.moveTo(0, 30); cx.lineTo(9, 0); cx.lineTo(-9, 0); cx.fill(); cx.restore(); }
let below_ = false, tickT = 0, stillT = 0, pace = 16, cap = 4e7, lighter = true; let lastOrder = 0, lastU = 0, lastG = 0, asking = false, frames: number[] = [], lastFrame = 0, drewLast = false; (window as any).px = { store, cmd: (id: string) => commands.get(id)!.run(), get features() { return features; }, get line() { return line.length; }, view, ctl, tiles, keeps, get leads() { return leads; }, get src() { return src; }, frames, F, applyF, goLead, ask, get run() { return run; }, level, flyTo, wholeEarth, Frame, get agl() { return agl; }, get opening() { return opening; }, get idle() { return !line.length && !!src && !opening && !ctl.journey && !view.globe.pending && !pool.some(p => p.busy) && !view.want.length && (!active || active.done) && settled; }, get counts() { return counts; } };
function loop(now: number) {
  requestAnimationFrame(loop); const moving = ctl.tick(now), step = now - tickT; tickT = now; if (line.length) unload(moving ? 3 : 14);
  // A slow computer draws fewer points while the camera moves, as few as it takes to stay smooth, and all of them again when it stops.
  if (moving) { stillT = now; if (lighter && drewLast && step < 400) { pace += (step - pace) * .15; if (pace > 30) cap = Math.max(8e5, Math.min(cap, view.drawn) * .93); else if (pace < 19) cap = Math.min(4e7, cap * 1.04); } view.cap = lighter ? cap : Infinity; } else if (view.cap !== Infinity && now - stillT > 180) { view.cap = Infinity; dirty = true; }
  if (dirty || moving && now - lastU > 40 || view.need && now - lastU > 120) { if (moving) level(); altitude(); if (!view.flat && view.globe.on) { view.cam.updateMatrixWorld(); view.globe.update(view.cam, view.cam.position.clone().applyMatrix4(view.frameW.out), $('gl').clientHeight, below_ = agl < (below_ ? -.2 : -1)); } else view.globe.pending = 0; if (settled || !src) view.update(); if (src && now - lastOrder > 250) { lastOrder = now; brain.postMessage({ t: 'order', run, ids: view.visible.map(n => n.id) }); } lastU = now; dirty = false; pump(); view.need = true; }
  if (view.globe.lay.tick()) { view.need = true; altitude(); }
  if (view.need) { view.need = false; view.render(); if (drewLast) { frames.push(now - lastFrame); if (frames.length > 240) frames.shift(); } drewLast = true; compass(); foot(); app.tick(); } else drewLast = false; lastFrame = now;
  if (!src && now - lastG > 250) { lastG = now; status(); foot(); autoOpen(); }
  if (src && now - lastG > 250) { lastG = now; autoOpen(); const c = view.toFlat(view.cam.position); if (!asking && view.lidar > 0) { asking = true; ask({ t: 'ground', run, x: c.x, y: c.y }).then(g => { asking = false; eyeGround = g.z; eyeAt = [c.x, c.y]; if (view.flat && g.z !== null) ctl.hag = c.z - g.z; altitude(); }); }
    if (settled) { const e = $('gl'), w = view.place(e.clientWidth / 2, e.clientHeight / 2, 30), at = w && view.toFlat(w); if (at && at.distanceTo(c) < 1500) focus.copy(at); else focus.copy(c); view.pinsNear(focus.x, focus.y, keepAll ? Infinity : Math.max(reach, TILE * .75) + TILE / 2); } pump(); sweep(); showSweep(); status(); foot(); }
  if (src && !counting && now - statT > 1500 && statT !== -1 && view.visible.length) { statT = now; counting = true; brain.postMessage({ t: 'count', run, ids: view.visible.map(n => n.id), filter: F }); }
}
const far = (m: number) => saved.units === 'ft' ? m1(m) : Math.abs(m) >= 10000 ? Math.round(m / 1000).toLocaleString('en-US') + ' km' : m.toFixed(0) + ' m';
function foot() { const c = view.cam.position, [lon, lat, z] = view.flat ? [NaN, NaN, c.z] : view.frameW.geo(c), h = agl; $('pos').innerHTML = `Camera <b>${lat.toFixed(5)}, ${lon.toFixed(5)}</b> · <b>${far(z)}</b> high · ${h < 0 ? `<b style="color:#ff7a1a">${(-h).toFixed(0)} m under the ground</b>` : `${far(h)} above ground`}${ctl.fly ? ` · <b>fly</b> ${far(ctl.speed * ctl.mult)}/s` : ''}${app.credit() ? `<small>${esc(app.credit())}</small>` : ''}`; }
addEventListener('resize', () => view.resize()); ctl.onChange = () => { view.need = true; };
view.globe.onReady = () => { dirty = true; }; $('autolidar').onchange = () => { lookedAt = null; };
$('lighter').onchange = () => { lighter = $('lighter').checked; keep('lighter', lighter); }; if (saved.lighter === false) { $('lighter').checked = false; lighter = false; }

// ── the ground, for everything that lies on it ───────────────────────────
/** Heights at many places: from the LiDAR's ground where it is known, else from the map's terrain. rough: worth asking again later. */
async function heights(at: Float64Array): Promise<{ z: Float32Array; rough: boolean }> {
  const n = at.length / 2; let z = new Float32Array(n).fill(NaN), rough = false; const s = src;
  if (s && !view.flat) { const xy = new Float64Array(n * 2); let near = false; const b = s.localBounds(); for (let i = 0; i < n; i++) { const l = s.lonLatToLocal([at[2 * i], at[2 * i + 1]]); xy[2 * i] = l[0]; xy[2 * i + 1] = l[1]; near ||= l[0] > b[0] && l[0] < b[3] && l[1] > b[1] && l[1] < b[4]; } if (near) z = (await ask({ t: 'heights', run, xy })).z || z; }
  for (let i = 0; i < n; i++) if (z[i] !== z[i]) { rough = true; let h = view.globe.height(at[2 * i], at[2 * i + 1]); if (h === null) h = await view.globe.fetchHeight(at[2 * i], at[2 * i + 1], 12); z[i] = h ?? 0; } return { z, rough };
}
view.globe.fine = async (ix, iy) => { const s = src; if (!s || view.flat || !view.lidar) return null; const M = 16, xy = new Float64Array((M + 1) ** 2 * 2); for (let j = 0, k = 0; j <= M; j++) for (let i = 0; i <= M; i++) { const l = s.lonLatToLocal(lonlat((ix + i * N_LAY / M) / CELLS, (iy + j * N_LAY / M) / CELLS)); xy[k++] = l[0]; xy[k++] = l[1]; } return (await ask({ t: 'grid', run, xy, m: M, n: N_LAY })).z || null; };
const features = new Features(view, store, $('names'), heights);
const app = startApp({ $, esc, toast, view, ctl, store, features, heights, keep, saved, ask, slider, flyTo, wholeEarth, inspect, fromBelow, focus, F, classGroup, below, goLead: (d: number) => goLead(cur + d), leadColors: () => U.uCol.value.map((c: THREE.Color) => c.getHexString(THREE.LinearSRGBColorSpace)), usgs: async () => { await cloudsAt([0, 0]).catch(() => []); return (await catalogP)?.features || []; }, openLink: (u: string) => { $('link').value = u; $('openlink').click(); }, closeCloud: () => { run++; line = []; src = null; view.clear(); ring(null); dirty = true; $('autolidar').checked = false; status(); },
  get src() { return src; }, get run() { return run; }, get agl() { return agl; }, get lidarOn() { return lidarOn; }, set lidarOn(v: boolean) { lidarOn = v; altitude(); dirty = true; }, redraw: () => { dirty = true; view.need = true; } });
view.cam.position.copy(view.frameW.at(-98, 39, 9e6)); ctl.pitch = -1.55; ctl.apply();
$('where').value = localStorage.getItem('parallax.where') || ''; setAuto(saved.auto !== false); showSweep(); status(); applyF(); listen(); store.load().then(() => { dirty = true; }); requestAnimationFrame(loop);
