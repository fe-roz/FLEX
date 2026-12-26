// Draws every item that is not a map: tracks, areas, polygons, caves and 3D shapes in the 3D view, points and names on a
// sheet above it. Whatever lies behind the LiDAR points or under the map is drawn faint, never hidden.
import * as THREE from 'three';
import { A, ecef, geodetic, RAD } from './earth';
import type { View } from './view';
import type { Item, P3, Store } from '../core/model';

export type Mark = { id: string; p: THREE.Vector3; text: string; color: string; form: 'dot' | 'station' | 'ask' | 'chest' | 'corner' | 'text'; size: number; rank: number; near?: number; sub?: any; s?: [number, number, number] };
export type Look = { caveBy: 'survey' | 'depth' | 'cave'; walls: boolean; stations: boolean; stationNames: boolean; caveLeads: boolean; names: boolean; surface: boolean };
type Built = { item: Item; group: THREE.Group; marks: Mark[]; lines: Float64Array; subs: number[]; at: THREE.Vector3; rough: boolean };
type Heights = (at: Float64Array) => Promise<{ z: Float32Array; rough: boolean }>;

const SEE = /* glsl */`uniform sampler2D pts, land; uniform vec2 size; uniform float behind;
float seen(float d) { vec2 q = gl_FragCoord.xy / size; float a = texture(pts, q).a; if (a > 0.) return d > (exp2(a) - 1.) * 1.01 + .6 ? behind : 1.; a = texture(land, q).a; return a > 0. && d > (exp2(a) - 1.) * 1.015 + 2.5 ? behind : 1.; }`;
const LINE_V = /* glsl */`in vec3 a, b, ca, cb; uniform vec2 size; uniform float wide, near; out vec3 c; out float d;
void main() { vec4 p = modelViewMatrix * vec4(a, 1.), q = modelViewMatrix * vec4(b, 1.); vec3 x = ca, y = cb;
  if (p.z > -near && q.z > -near) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (p.z > -near) { float t = (-near - p.z) / (q.z - p.z); p = mix(p, q, t); x = mix(ca, cb, t); } else if (q.z > -near) { float t = (-near - q.z) / (p.z - q.z); q = mix(q, p, t); y = mix(cb, ca, t); }
  vec4 P = projectionMatrix * p, Q = projectionMatrix * q; vec2 s = (Q.xy / Q.w - P.xy / P.w) * size, n = length(s) > 1e-6 ? normalize(s) : vec2(1., 0.); vec2 off = (vec2(-n.y, n.x) * position.y + n * (position.x * 2. - 1.) * .5) * wide / size * 2.;
  bool e = position.x > .5; gl_Position = e ? Q : P; gl_Position.xy += off * gl_Position.w; c = e ? y : x; d = e ? -q.z : -p.z; }`;
const LINE_F = `precision highp float; in vec3 c; in float d; uniform float opacity; ${SEE} out vec4 o; void main() { o = vec4(c, opacity * seen(d)); }`;
const FILL_V = `in vec3 tint; out vec3 c, v; void main() { c = tint; vec4 p = modelViewMatrix * vec4(position, 1.); v = p.xyz; gl_Position = projectionMatrix * p; }`;
const FILL_F = `precision highp float; in vec3 c, v; uniform float opacity, lit; ${SEE} out vec4 o; void main() { vec3 n = normalize(cross(dFdx(v), dFdy(v))); float l = mix(1., .45 + .6 * abs(dot(n, normalize(vec3(.35, .5, .8)))), lit); o = vec4(c * l, opacity * seen(length(v))); }`;

const SURVEY = ['#ffb454', '#5cc8ff', '#b58cff', '#7ddc7a', '#ff7f8f', '#f2e35c', '#4fd6c0', '#ff9ce0', '#a3b8ff', '#d5a07a'];
export const DEFAULT: Record<string, string> = { point: '#ffd166', track: '#5cc8ff', area: '#7ddc7a', polygon: '#ff8a5c', cave: '#ffb454', shape: '#c9a0ff' };
export const colorOf = (i: Item) => i.style.color || (i.kind === 'point' && i.data?.size ? { S: '#ffd166', M: '#ff9f43', L: '#ff5c5c' }[i.data.size as 'S'] : DEFAULT[i.kind]) || '#ffffff';
const rgb = (h: string) => { const c = new THREE.Color().setStyle(h, THREE.LinearSRGBColorSpace); return [c.r, c.g, c.b]; };
const paled = new Map<string, string>(), pale = (h: string) => { let p = paled.get(h); if (!p) { const c = new THREE.Color(h).lerp(new THREE.Color('#ffffff'), .55); paled.set(h, p = '#' + c.getHexString()); } return p; };
const DEEP: [number, string][] = [[0, '#ffe66d'], [15, '#ff9f43'], [40, '#ff5c5c'], [90, '#b04ae0'], [200, '#4a7dff']];
const deep = (m: number) => { for (let i = 1; i < DEEP.length; i++) if (m < DEEP[i][0]) { const t = Math.max(0, (m - DEEP[i - 1][0]) / (DEEP[i][0] - DEEP[i - 1][0])), a = rgb(DEEP[i - 1][1]), b = rgb(DEEP[i][1]); return a.map((v, k) => v + (b[k] - v) * t); } return rgb(DEEP[DEEP.length - 1][1]); };
export const dist = (a: P3, b: P3) => { const k = 111320; return Math.hypot((a[0] - b[0]) * k * Math.cos((a[1] + b[1]) / 2 * RAD), (a[1] - b[1]) * k); };
/** Square metres inside a ring. */
export const acreage = (r: P3[]) => { const k = 111320, c = Math.cos(r[0][1] * RAD) * k; let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * c * (r[i][1] - r[0][1]) * k - (r[i][0] - r[0][0]) * c * (r[j][1] - r[0][1]) * k; return Math.abs(s) / 2; };

export class Features {
  look: Look = { caveBy: 'survey', walls: true, stations: true, stationNames: false, caveLeads: true, names: true, surface: false }; draft: Item | null = null; editing: string | null = null; extra: Mark[] = [];
  built = new Map<string, Built>(); private g: CanvasRenderingContext2D; private quad = new THREE.InstancedBufferGeometry(); private turn = new Map<string, number>(); private shown: Mark[] = [];
  constructor(private v: View, private store: Store, private sheet: HTMLCanvasElement, private ground: Heights) {
    this.g = sheet.getContext('2d')!; this.quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3)); this.quad.setIndex([0, 1, 2, 2, 1, 3]);
    store.on(ids => { if (!ids) { for (const id of [...this.built.keys()]) if (!store.items.has(id)) this.drop(id); for (const i of store.items.values()) this.make(i); } else for (const id of ids) { const i = store.get(id); if (i) this.make(i); else this.drop(id); } });
    v.onRender = () => this.names();
  }
  again(kind?: string) { for (const b of [...this.built.values()]) if (!kind || b.item.kind === kind) this.make(b.item); }
  /** The ground got better near here: whatever lies on it is laid down again. */
  resettle() { for (const b of [...this.built.values()]) if (b.rough) this.make(b.item); }
  setDraft(i: Item | null) { if (this.draft && this.draft.id !== i?.id) this.drop(this.draft.id); this.draft = i; if (i) this.make(i); else this.v.need = true; }
  private drop(id: string) { this.turn.set(id, (this.turn.get(id) || 0) + 1); const b = this.built.get(id); if (b) { this.clear(b); this.built.delete(id); } this.v.need = true; }
  private clear(b: Built) { this.v.feat.remove(b.group); b.group.traverse((o: any) => { o.geometry?.dispose(); o.material?.dispose(); }); }

  // ── building ──
  private async make(i: Item) {
    if (i.kind === 'map' || i.kind === 'picture' || i.kind === 'doc') return; const turn = (this.turn.get(i.id) || 0) + 1; this.turn.set(i.id, turn); if (!i.on) { const b = this.built.get(i.id); if (b) { this.clear(b); this.built.delete(i.id); } this.v.need = true; return; }
    let b: Built | null; try { b = await this.build(i); } catch (e) { console.error('drawing', i.kind, e); return; } if (this.turn.get(i.id) !== turn || !b) return;
    const old = this.built.get(i.id); if (old) this.clear(old); this.built.set(i.id, b); this.v.feat.add(b.group); this.v.need = true;
  }
  private mat(line: boolean, o: { wide?: number; opacity?: number; lit?: number }) {
    return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: line ? LINE_V : FILL_V, fragmentShader: line ? LINE_F : FILL_F, transparent: true, depthWrite: !line && (o.opacity ?? 1) > .9, depthTest: !line, side: THREE.DoubleSide,
      uniforms: { ...this.v.seen, wide: { value: (o.wide || 2) * Math.min(2, window.devicePixelRatio || 1) }, near: { value: .3 }, opacity: { value: o.opacity ?? 1 }, lit: { value: o.lit || 0 } } });
  }
  private line(at: THREE.Vector3, p: number[], col: number[] | ((k: number) => number[]), wide: number, opacity = 1) {
    const n = p.length / 6, a = new Float32Array(n * 3), b = new Float32Array(n * 3), ca = new Float32Array(n * 3), cb = new Float32Array(n * 3), o = [at.x, at.y, at.z];
    for (let i = 0; i < n; i++) { const x = typeof col === 'function' ? col(i * 2) : col, y = typeof col === 'function' ? col(i * 2 + 1) : col; for (let k = 0; k < 3; k++) { a[i * 3 + k] = p[i * 6 + k] - o[k]; b[i * 3 + k] = p[i * 6 + 3 + k] - o[k]; ca[i * 3 + k] = x[k]; cb[i * 3 + k] = y[k]; } }
    const g = new THREE.InstancedBufferGeometry(); g.index = this.quad.index; g.setAttribute('position', this.quad.getAttribute('position')); g.setAttribute('a', new THREE.InstancedBufferAttribute(a, 3)); g.setAttribute('b', new THREE.InstancedBufferAttribute(b, 3)); g.setAttribute('ca', new THREE.InstancedBufferAttribute(ca, 3)); g.setAttribute('cb', new THREE.InstancedBufferAttribute(cb, 3)); g.instanceCount = n;
    const m = new THREE.Mesh(g, this.mat(true, { wide, opacity })); m.frustumCulled = false; m.renderOrder = 2; return m;
  }
  private fill(at: THREE.Vector3, p: number[], col: number[] | number[][], opacity: number, lit = 0) {
    const n = p.length / 3, q = new Float32Array(p.length), t = new Float32Array(p.length), many = Array.isArray(col[0]); for (let i = 0; i < n; i++) { q[i * 3] = p[i * 3] - at.x; q[i * 3 + 1] = p[i * 3 + 1] - at.y; q[i * 3 + 2] = p[i * 3 + 2] - at.z; const c = many ? (col as number[][])[i] : col as number[]; t[i * 3] = c[0]; t[i * 3 + 1] = c[1]; t[i * 3 + 2] = c[2]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q, 3)); g.setAttribute('tint', new THREE.BufferAttribute(t, 3)); const m = new THREE.Mesh(g, this.mat(false, { opacity, lit })); m.frustumCulled = false; m.renderOrder = 1; return m;
  }
  /** Points with their heights filled in: from the LiDAR ground where it is known, else from the map's terrain. */
  private async onGround(p: P3[], lift = .3): Promise<{ q: THREE.Vector3[]; rough: boolean }> {
    const need = p.some(a => a[2] === null); let z: Float32Array | null = null, rough = false; if (need) { const at = new Float64Array(p.length * 2); p.forEach((a, i) => { at[i * 2] = a[0]; at[i * 2 + 1] = a[1]; }); const h = await this.ground(at); z = h.z; rough = h.rough; }
    return { q: p.map((a, i) => ecef(a[0], a[1], a[2] ?? z![i] + lift)), rough };
  }
  private finer(p: P3[], close: boolean) {
    const r = close ? [...p, p[0]] : p; let L = 0; for (let i = 1; i < r.length; i++) L += dist(r[i - 1], r[i]); const step = Math.max(3, L / 1500), out: P3[] = [r[0]];
    for (let i = 1; i < r.length; i++) { const a = r[i - 1], b = r[i], flat = a[2] !== null && b[2] !== null, n = flat ? 1 : Math.max(1, Math.ceil(dist(a, b) / step)); for (let k = 1; k <= n; k++) { const t = k / n; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, flat ? a[2]! + (b[2]! - a[2]!) * t : null]); } } return out;
  }
  private async build(i: Item): Promise<Built | null> {
    const group = new THREE.Group(), marks: Mark[] = [], col = rgb(colorOf(i)), pick = this.store.picked === i.id, wide = (i.style.width || 2.5) + (pick ? 1.5 : 0), S: number[] = [], subs: number[] = [];
    const out = (at: THREE.Vector3, rough = false): Built => { group.position.copy(at); return { item: i, group, marks, lines: new Float64Array(S), subs, at, rough }; }, seg = (a: THREE.Vector3, b: THREE.Vector3, sub = 0) => { S.push(a.x, a.y, a.z, b.x, b.y, b.z); subs.push(sub); };
    const corners = (q: THREE.Vector3[]) => { if (this.editing === i.id || i === this.draft) q.forEach((p, k) => marks.push({ id: i.id, p, text: '', color: '#ffffff', form: 'corner', size: 4, rank: 0, sub: { corner: k } })); };
    if (i.kind === 'point') {
      if (!i.pts?.length) return null; const { q, rough } = await this.onGround(i.pts); marks.push({ id: i.id, p: q[0], text: i.name, color: colorOf(i), form: 'dot', size: ({ S: 3.5, M: 5, L: 6.5 } as any)[i.data?.size] || 4.5, rank: ({ S: 3, M: 2, L: 1 } as any)[i.data?.size] || 2 });
      if (i.data?.chest) marks.push({ id: i.id, p: q[0], text: '', color: '#ffd166', form: 'chest', size: 6, rank: 1 }); return out(q[0], rough);
    }
    if (i.kind === 'track' || i.kind === 'area') {
      if (!i.pts?.length) return null; const c = await this.onGround(i.pts), at = c.q[0]; if (i.pts.length < 2) { corners(c.q); return out(at, c.rough); }
      const close = i.kind === 'area' && i.pts.length > 2, f = this.finer(i.pts, close), { q, rough } = await this.onGround(f); for (let k = 1; k < q.length; k++) seg(q[k - 1], q[k]);
      group.add(this.line(at, S, col, wide, i.style.opacity ?? 1)); if (close) { const t = this.tile(i.pts, dist), g = await this.onGround(t, .25), P: number[] = []; for (const v of g.q) P.push(v.x, v.y, v.z); group.add(this.fill(at, P, col, pick ? .3 : .2)); }
      const mid = q[close ? 0 : q.length >> 1]; if (i !== this.draft) marks.push({ id: i.id, p: mid, text: i.name, color: colorOf(i), form: 'text', size: 0, rank: 4 }); corners(c.q); return out(at, rough);
    }
    if (i.kind === 'polygon') {
      if (!i.pts?.length) return null; const { q, rough } = await this.onGround(i.pts, 0), at = q[0], tall = +i.data?.tall || 0; const up = at.clone().normalize(); if (q.length > 1) for (let k = 0; k < q.length - (q.length > 2 ? 0 : 1); k++) seg(q[k], q[(k + 1) % q.length]);
      if (q.length > 2) { const u = q[1].clone().sub(q[0]).normalize(), n = new THREE.Vector3(); for (let k = 0; k < q.length; k++) n.add(q[k].clone().sub(at).cross(q[(k + 1) % q.length].clone().sub(at))); n.normalize(); const w = n.clone().cross(u), tri = THREE.ShapeUtils.triangulateShape(q.map(p => { const d = p.clone().sub(at); return new THREE.Vector2(d.dot(u), d.dot(w)); }), []), P: number[] = [], put = (p: THREE.Vector3, h: number) => P.push(p.x + up.x * h, p.y + up.y * h, p.z + up.z * h);
        for (const t of tri) for (const k of t) put(q[k], 0); if (tall) { for (const t of tri) for (const k of t) put(q[k], tall); for (let k = 0; k < q.length; k++) { const a = q[k], b = q[(k + 1) % q.length]; put(a, 0); put(b, 0); put(b, tall); put(a, 0); put(b, tall); put(a, tall); const A1 = a.clone().addScaledVector(up, tall), B1 = b.clone().addScaledVector(up, tall); seg(A1, B1); seg(a, A1); } } group.add(this.fill(at, P, col, i.style.opacity ?? .35, .6)); }
      if (S.length) group.add(this.line(at, S, col, wide)); if (i !== this.draft) marks.push({ id: i.id, p: at, text: i.name, color: colorOf(i), form: 'text', size: 0, rank: 3 }); corners(q); return out(at, rough);
    }
    if (i.kind === 'shape') {
      const { q, rough } = await this.onGround(i.pts!, 0), at = q[0], d = i.data, g = i.pts![0], yaw = (d.turn || 0) * RAD, a = g[0] * RAD, b = g[1] * RAD, E = new THREE.Vector3(-Math.sin(a), Math.cos(a), 0), N = new THREE.Vector3(-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)), U = at.clone().normalize(), X = E.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(N, -Math.sin(yaw)), Y = N.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(E, Math.sin(yaw)), [w, l, h] = d.size || [1, 1, 1];
      let src: ArrayLike<number>, tint: ArrayLike<number> | null = null; if (d.form === 'mesh') { src = d.pos; tint = d.col || null; } else { const G = (d.form === 'ball' ? new THREE.SphereGeometry(.5, 28, 18).translate(0, .5, 0) : d.form === 'tube' ? new THREE.CylinderGeometry(.5, .5, 1, 32).translate(0, .5, 0) : d.form === 'cone' ? new THREE.ConeGeometry(.5, 1, 32).translate(0, .5, 0) : new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0)).rotateX(Math.PI / 2).toNonIndexed(); src = G.getAttribute('position').array; G.dispose(); }
      const P = new Array(src.length), C: number[][] = []; for (let k = 0; k < src.length; k += 3) { const x = src[k] * w, y = src[k + 1] * l, z = src[k + 2] * h; P[k] = at.x + X.x * x + Y.x * y + U.x * z; P[k + 1] = at.y + X.y * x + Y.y * y + U.y * z; P[k + 2] = at.z + X.z * x + Y.z * y + U.z * z; if (tint) C.push([tint[k], tint[k + 1], tint[k + 2]]); }
      group.add(this.fill(at, P, tint ? C : col, i.style.opacity ?? .8, 1)); marks.push({ id: i.id, p: at.clone().addScaledVector(U, d.form === 'mesh' ? 0 : h), text: i.name, color: colorOf(i), form: 'text', size: 0, rank: 3 }); return out(at, rough);
    }
    if (i.kind === 'cave') return this.cave(i, group, marks, S, subs, pick, wide, out);
    return null;
  }
  /** The inside of a ring as triangles small enough to follow the ground. */
  private tile(r: P3[], d: typeof dist) {
    const k = Math.cos(r[0][1] * RAD), tri = THREE.ShapeUtils.triangulateShape(r.map(p => new THREE.Vector2((p[0] - r[0][0]) * k, p[1] - r[0][1])), []); let T: P3[][] = tri.map(t => t.map(q => [r[q][0], r[q][1], null] as P3)); const longest = Math.max(8, Math.sqrt(acreage(r)) / 24);
    for (let n = 0; n < 14 && T.length < 6000; n++) { let more = false; const N: P3[][] = []; for (const t of T) { const e = [d(t[0], t[1]), d(t[1], t[2]), d(t[2], t[0])], m = e.indexOf(Math.max(...e)); if (e[m] < longest) { N.push(t); continue; } more = true; const a = t[m], b = t[(m + 1) % 3], c = t[(m + 2) % 3], h: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, null]; N.push([a, h, c], [h, b, c]); } T = N; if (!more) break; } return T.flat();
  }
  private cave(i: Item, group: THREE.Group, marks: Mark[], S: number[], subs: number[], pick: boolean, wide: number, out: (at: THREE.Vector3) => Built) {
    const d = i.data, L = this.look, st: any[] = d.stations, move = d.move || [0, 0, 0], q = st.map(s => { const k = 111320; return ecef(s.lon + move[0] / (k * Math.cos(s.lat * RAD)), s.lat + move[1] / k, s.h + move[2]); }), at = q[0].clone(); let top = -1e9; for (const s of st) if (!s.surface) top = Math.max(top, s.h);
    const one = rgb(colorOf(i)), by = (sv: number, h: number) => L.caveBy === 'survey' ? rgb(SURVEY[sv % SURVEY.length]) : L.caveBy === 'depth' ? deep(top - h) : one, cols: number[][] = [], P: number[] = [], C: number[][] = [];
    for (let n = 0; n < d.legs.length; n++) { const [a, b, sv, surface] = d.legs[n]; if (surface && !L.surface) continue; S.push(q[a].x, q[a].y, q[a].z, q[b].x, q[b].y, q[b].z); subs.push(n); const c0 = surface ? [.5, .5, .5] : by(sv, st[a].h), c1 = surface ? [.5, .5, .5] : by(sv, st[b].h); cols.push(c0, c1);
      if (L.walls && !surface) { const A1 = this.ring(q[a], q[b], st[a].lrud, at), B1 = this.ring(q[b], q[a], st[b].lrud, at, true); if (A1 && B1) for (let k = 0; k < 4; k++) { const m = (k + 1) % 4; for (const [v, c] of [[A1[k], c0], [A1[m], c0], [B1[m], c1], [A1[k], c0], [B1[m], c1], [B1[k], c1]] as [THREE.Vector3, number[]][]) { P.push(v.x, v.y, v.z); C.push(c); } } } }
    if (P.length) group.add(this.fill(at, P, C, i.style.opacity ?? .3, 1)); if (S.length) group.add(this.line(at, S, k => cols[k], wide));
    if (L.stations) st.forEach((s, k) => { if (s.surface && !L.surface) return; marks.push({ id: i.id, p: q[k], text: L.stationNames ? s.name : '', color: '#ffffff', form: 'station', size: 1.6, rank: 8, near: 400, sub: { station: k } }); });
    if (L.caveLeads) for (const l of d.leads || []) { const k = st.findIndex(s => s.name === l.station); if (k >= 0) marks.push({ id: i.id, p: q[k], text: l.text || '', color: l.done ? '#969cab' : '#ff5c5c', form: 'ask', size: 7, rank: 2, near: 3000, sub: { lead: l } }); }
    let e = 0; st.forEach((s, k) => { if (!s.surface && (st[e].surface || s.h > st[e].h)) e = k; }); marks.push({ id: i.id, p: q[e], text: i.name, color: colorOf(i), form: 'text', size: 0, rank: 1 }); return out(at);
  }
  /** Four wall corners at a station (left-up, right-up, right-down, left-down), looking from a to b. */
  private ring(a: THREE.Vector3, b: THREE.Vector3, w: number[] | null, _at: THREE.Vector3, back = false) {
    if (!w || w.every(v => !(v > 0))) return null; const U = a.clone().normalize(), f = b.clone().sub(a); if (back) f.negate(); let r = f.clone().cross(U); if (r.lengthSq() < 1e-4 * f.lengthSq()) r = new THREE.Vector3(0, 0, 1).cross(U); r.normalize(); const [l, u, d, ri] = w.map(v => Math.max(0, v || 0)); const c = (x: number, z: number) => a.clone().addScaledVector(r, x).addScaledVector(U, z); return [c(-l, u), c(ri, u), c(ri, -d), c(-l, -d)];
  }

  // ── names and points, drawn on the sheet above the 3D view ──
  private names() {
    const el = this.sheet, r = Math.min(2, devicePixelRatio || 1), W = el.clientWidth, H = el.clientHeight, g = this.g; if (el.width !== Math.round(W * r) || el.height !== Math.round(H * r)) { el.width = Math.round(W * r); el.height = Math.round(H * r); } g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); this.shown = [];
    const v = this.v; if (v.flat) return; v.cam.updateMatrixWorld(); const M = new THREE.Matrix4().multiplyMatrices(v.cam.projectionMatrix, v.cam.matrixWorldInverse).multiply(v.frameW.in).elements, eye = v.cam.position.clone().applyMatrix4(v.frameW.out), E = eye.length(), lim = A * A / E - 40000 - Math.max(0, E - A) * .001;
    const put = (m: Mark) => { const { x, y, z } = m.p, w = M[3] * x + M[7] * y + M[11] * z + M[15]; if (w < .3 || E > A + 15000 && (x * eye.x + y * eye.y + z * eye.z) / E < lim || m.near && w > m.near) return; const X = ((M[0] * x + M[4] * y + M[8] * z + M[12]) / w * .5 + .5) * W, Y = (.5 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w * .5) * H; if (X < -40 || Y < -20 || X > W + 40 || Y > H + 20) return; m.s = [X, Y, w]; this.shown.push(m); };
    for (const b of this.built.values()) for (const m of b.marks) put(m); for (const m of this.extra) put(m);
    g.lineWidth = 1.5; const T = Math.PI * 2; for (const m of this.shown) { const [x, y] = m.s!, sel = m.id === this.store.picked; g.fillStyle = m.color; g.strokeStyle = sel ? '#fff' : 'rgba(12,14,18,.85)';
      if (m.form === 'dot' || m.form === 'station') { g.beginPath(); g.arc(x, y, m.size + (sel && m.form === 'dot' ? 1.5 : 0), 0, T); g.fill(); if (m.form === 'dot') g.stroke(); }
      else if (m.form === 'corner') { g.fillStyle = '#ff6b3d'; g.strokeStyle = '#fff'; g.fillRect(x - 4, y - 4, 8, 8); g.strokeRect(x - 4, y - 4, 8, 8); }
      else if (m.form === 'ask') { g.beginPath(); g.arc(x, y - 9, 7, 0, T); g.fill(); g.stroke(); g.fillStyle = '#16100d'; g.font = '600 10px JBM,monospace'; g.textAlign = 'center'; g.fillText('?', x, y - 5.5); }
      else if (m.form === 'chest') { g.fillRect(x + 6, y - 5, 10, 8); g.strokeRect(x + 6, y - 5, 10, 8); } }
    if (!this.look.names) return; g.textAlign = 'left'; g.lineJoin = 'round'; const taken = new Set<number>(), cell = 14; let n = 0;
    for (const m of this.shown.filter(m => m.text).sort((a, b) => (a.id === this.store.picked ? 0 : a.rank) - (b.id === this.store.picked ? 0 : b.rank) || a.s![2] - b.s![2])) {
      if (n > 350) break; const [x, y] = m.s!, big = m.form === 'text' && m.rank === 1; g.font = `${big ? 600 : 400} ${m.form === 'station' ? 10 : 11}px JBM,monospace`; const w = g.measureText(m.text).width, X = x + (m.form === 'text' ? 6 : m.size + 5), keys: number[] = []; let hit = false;
      for (let a = Math.floor(X / cell); a <= Math.floor((X + w) / cell) && !hit; a++) for (let b = Math.floor((y - 7) / cell); b <= Math.floor((y + 5) / cell); b++) { const k = a * 4096 + b; if (taken.has(k)) { hit = true; break; } keys.push(k); } if (hit) continue; for (const k of keys) taken.add(k); n++;
      g.strokeStyle = 'rgba(12,14,18,.8)'; g.lineWidth = 3; g.strokeText(m.text, X, y + 4); g.fillStyle = m.id === this.store.picked ? '#ffffff' : pale(m.color); g.fillText(m.text, X, y + 4); }
  }

  // ── picking ──
  /** What lies under the mouse: a corner being edited, a point or station, a line, then an area. */
  hit(x: number, y: number, only?: 'corner' | 'station'): { id: string; sub?: any; p: THREE.Vector3; d: number } | null {
    let best: any = null, bd = 11; for (const m of this.shown) { if (m.form === 'text' || only && m.form !== only || !only && m.form === 'corner') continue; const d = Math.hypot(m.s![0] - x, m.s![1] - (m.form === 'ask' ? 9 : 0) - y) + (m.form === 'station' ? 3 : 0); if (d < bd) { bd = d; best = { id: m.id, sub: m.sub, p: m.p, d: m.s![2] }; } } if (best || only) return best;
    const v = this.v, M = new THREE.Matrix4().multiplyMatrices(v.cam.projectionMatrix, v.cam.matrixWorldInverse).multiply(v.frameW.in).elements, W = this.sheet.clientWidth, H = this.sheet.clientHeight; bd = 7;
    const pr = (L: Float64Array, k: number) => { const X = L[k], Y = L[k + 1], Z = L[k + 2], w = M[3] * X + M[7] * Y + M[11] * Z + M[15]; return w < .3 ? null : [((M[0] * X + M[4] * Y + M[8] * Z + M[12]) / w * .5 + .5) * W, (.5 - (M[1] * X + M[5] * Y + M[9] * Z + M[13]) / w * .5) * H, w]; };
    for (const b of this.built.values()) { if (b.item === this.draft) continue; const L = b.lines; for (let k = 0; k < L.length; k += 6) { const p = pr(L, k), q = pr(L, k + 3); if (!p || !q) continue; const dx = q[0] - p[0], dy = q[1] - p[1], t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(p[0] + dx * t - x, p[1] + dy * t - y); if (d < bd) { bd = d; best = { id: b.item.id, sub: b.item.kind === 'cave' ? { leg: b.subs[k / 6] } : undefined, p: new THREE.Vector3(L[k] + (L[k + 3] - L[k]) * t, L[k + 1] + (L[k + 4] - L[k + 1]) * t, L[k + 2] + (L[k + 5] - L[k + 2]) * t), d: p[2] }; } } }
    if (best) return best; const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, 1 - y / H * 2), v.cam); v.feat.updateMatrixWorld(true);
    for (const b of this.built.values()) if (b.item !== this.draft && (b.item.kind === 'shape' || b.item.kind === 'polygon')) for (const m of b.group.children) if ((m as THREE.Mesh).geometry.getAttribute('tint')) for (const h of ray.intersectObject(m, false)) if (!best || h.distance < best.d) best = { id: b.item.id, p: h.point.clone().applyMatrix4(v.frameW.out), d: h.distance }; return best;
  }
  /** Where an item is: middle, and how far away to stand. */
  where(i: Item): { at: P3; r: number } | null {
    const p: P3[] = i.kind === 'cave' ? i.data.stations.map((s: any) => [s.lon, s.lat, s.h]) : i.pts || (i.data?.box ? [[i.data.box[0], i.data.box[1], null], [i.data.box[2], i.data.box[3], null]] : []); if (!p.length) return null; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let known = false; for (const q of p) for (let k = 0; k < 3; k++) if (q[k] !== null) { lo[k] = Math.min(lo[k], q[k]!); hi[k] = Math.max(hi[k], q[k]!); if (k === 2) known = true; }
    const at: P3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, known ? (lo[2] + hi[2]) / 2 : null]; let r = Math.max(dist([lo[0], lo[1], 0], [hi[0], hi[1], 0]) / 2, known ? (hi[2] - lo[2]) / 2 : 0, i.kind === 'shape' && i.data.form !== 'mesh' ? Math.max(...i.data.size) / 2 : 0); return { at, r };
  }
  static lonlat(p: THREE.Vector3): P3 { return geodetic(p) as P3; }
}
