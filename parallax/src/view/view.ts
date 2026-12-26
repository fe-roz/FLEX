// The 3D view: the globe behind, the points in front, one camera. The points keep their own local metres. Picks octree nodes by size on screen, draws every point of a chosen node, and
// draws only when something changed.
import * as THREE from 'three';
import type { Node, Source } from '../lidar/source';
import { Frame } from './earth';
import { Globe } from './globe';

const VERT = /* glsl */`
precision highp float; precision highp int; precision highp usampler2D;
in float h; in vec4 score; in float cls; in float ret; in float inten; in float line;
uniform vec3 uSize; uniform float uSpacing; uniform int uVN; uniform usampler2D uTree; uniform bool uAdaptive;
uniform float uPx, uScale, uMin, uMax; uniform int uMode; uniform vec3 uCol[4]; uniform float uGain[4]; uniform float uSharp, uShade;
uniform vec2 uInt; uniform vec2 uZ; uniform float uZ0; uniform vec2 uHag; uniform vec3 uBand; uniform vec3 uBandCol; uniform uint uOff[8]; uniform vec3 uCls[32];
uniform bool uPin; uniform float uLeadSize; uniform bool uAuto; uniform bool uGround;
out vec3 vC; out float vD; out float vLead;
int ones(uint v, int upto) { int n = 0; for (int i = 0; i < upto; i++) if ((v & (1u << i)) != 0u) n++; return n; }
float spacingHere() {
  vec3 off = vec3(0.); int at = uVN; float d = uSpacing; vec3 sz = uSize;
  for (int i = 0; i < 20; i++) {
    uvec4 t = texelFetch(uTree, ivec2(at % 2048, at / 2048), 0);
    d = float(t.b) * .001; vec3 half_ = sz * .5; vec3 q = step(half_, position - off); int k = int(q.x * 4. + q.y * 2. + q.z);
    if ((t.r & (1u << k)) == 0u) return d;
    at = int(t.g) + ones(t.r, k); off += q * half_; sz = half_;
  }
  return d;
}
vec3 ramp(float t) { t = clamp(t, 0., 1.); return clamp(vec3(1.6 * t - .2 + .3 * sin(6.28 * (t + .1)) * (1. - t), .15 + 1.1 * t - .35 * t * t, .55 - .5 * t + .9 * t * t * t * t), 0., 1.); }
vec3 hue(float k) { return .55 + .4 * cos(6.2832 * (fract(k * .61803) + vec3(0., .33, .67))); }
void main() {
  vC = vec3(1.); vLead = score.y;
  int c = int(cls + .5); bool noG = h < -32767.5; float m = h * ${0.02};
  bool band = uBand.z > .5 && !noG && m >= uBand.x && m <= uBand.y;
  bool gone = (uOff[c >> 5] & (1u << (c & 31))) != 0u || (!noG && (m < uHag.x || m > uHag.y) && !band);
  if (gone) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; return; }
  vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; vD = -mv.z;
  float light = mix(1., clamp(pow(clamp((inten - uInt.x) / (uInt.y - uInt.x), 0., 1.), .8) * .95 + .22, .2, 1.12), uShade);
  if (uMode == 0) {
    vec4 sc = score; float plain = 0.;                      // no guessing: below ground is one plain color, elsewhere a lead is just terrain
    if (!uAuto) { if (!noG && m < -.35) { plain = sc.y + sc.w; sc.w = 0.; } else sc.x += sc.y; sc.y = 0.; }
    vec4 w = pow(max(sc, vec4(0.)), vec4(uSharp)) * vec4(uGain[0], uGain[1], uGain[2], uGain[3]);
    float s = w.x + w.y + w.z + w.w + 1e-5; w /= s;
    vec3 a = uCol[0] * uCol[0] * w.x + uCol[1] * uCol[1] * w.y + uCol[2] * uCol[2] * w.z + uCol[3] * uCol[3] * w.w;
    vC = sqrt(a) * mix(light, 1.1, max(w.y, w.w * .7));
    vC = mix(vC, vec3(.86, .92, 1.) * mix(light, 1.1, .7), smoothstep(.25, .6, plain));
  } else if (uMode == 1) vC = uCls[min(c, 31)] * light;
  else if (uMode == 2) vC = noG ? vec3(.35) : (m < 0. ? mix(vec3(1., .85, .3), vec3(1., .15, .35), clamp(-m / 12., 0., 1.)) : ramp(m / 30.)) * light;
  else if (uMode == 3) vC = ramp((position.z + uZ0 - uZ.x) / (uZ.y - uZ.x)) * light;
  else if (uMode == 4) vC = vec3(pow(clamp((inten - uInt.x) / (uInt.y - uInt.x), 0., 1.), .7));
  else if (uMode == 5) { float r = mod(ret, 16.), n = floor(ret / 16.); vC = (n <= 1. ? vec3(.75) : r <= 1. ? vec3(.35, .85, .5) : r >= n ? vec3(1., .55, .25) : vec3(.4, .65, 1.)) * light; }
  else vC = hue(line) * light;
  if (band) vC = mix(vC, uBandCol, .65);
  float sp = uAdaptive ? spacingHere() : uSpacing; if (c == 7 || c == 18) sp = min(sp, .45);   // a lone noise point is one small dot, however few points are drawn around it
  float strong = uMode == 0 && uAuto ? score.y : 0.;
  float px = uPx * sp * uScale * (1. + uLeadSize * strong) / vD;
  gl_PointSize = clamp(px, uPin ? uMin * 1.8 : uMin, uMax);
}`;
const FRAG = /* glsl */`
precision highp float; in vec3 vC; in float vD; in float vLead; uniform float uAlpha; uniform float uLeadOnly; out vec4 o;
void main() { vec2 q = gl_PointCoord * 2. - 1.; if (dot(q, q) > 1.) discard; if (uLeadOnly > 0. && vLead < uLeadOnly) discard; o = uAlpha > 0. ? vec4(vC, uAlpha) : vec4(vC, log2(vD + 1.)); }`;
const EDL_V = `out vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;
const EDL_F = /* glsl */`
precision highp float; in vec2 u; uniform sampler2D t; uniform vec2 px; uniform float k, fade; out vec4 o;
void main() {
  vec4 c = texture(t, u);
  float d = c.a, s = 0.;
  float me = d > 0. ? d : 1e3;
  for (int i = 0; i < 8; i++) { float a = float(i) * .785398; float n = texture(t, u + vec2(cos(a), sin(a)) * px).a; if (n > 0.) s += min(1.5, max(0., me - n)); }
  float e = exp(-s * k * 38.);
  o = d > 0. ? vec4(c.rgb * mix(.12, 1., e), fade) : vec4(0., 0., 0., (.7 - .7 * exp(-s * .9)) * fade);
}`;
const MAP_F = `precision highp float; in vec2 u; uniform sampler2D t; uniform float near, low, under, reach; out vec4 o;
void main() { vec4 c = texture(t, u); if (c.a <= 0.) discard; float d = exp2(c.a) - 1.; o = vec4(c.rgb, mix(mix(near, 1., smoothstep(reach * .5, reach * 2.5, d)), low, under)); }`;
const BG_F = `precision highp float; in vec2 u; uniform vec3 bg0, bg1; out vec4 o; void main() { o = vec4(mix(bg0, bg1, u.y), 1.); }`;

export type GNode = Node & { mesh?: THREE.Points; state?: 0 | 1 | 2 | 3; used?: number; gpuPts?: number; vis?: boolean; vn?: number; own?: number; scored?: boolean; sum?: number; fails?: number; wb?: THREE.Box3 };

export const CLASS_COLORS: Record<number, [number, number, number]> = { 0: [.5, .5, .5], 1: [.62, .62, .62], 2: [.68, .42, .26], 3: [.45, .85, .35], 4: [.25, .72, .3], 5: [.12, .55, .25], 6: [1, .66, .1], 7: [1, .2, .85], 8: [1, .3, .3], 9: [.25, .5, 1], 10: [.7, .7, .4], 11: [.5, .5, .6], 12: [1, 1, .3], 17: [.9, .8, .6], 18: [.55, .45, 1], 20: [.4, .8, .9] };

export class View {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); pins = new THREE.Scene(); over = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(60, 1, 0.3, 60000);
  mat: THREE.ShaderMaterial; pinMat: THREE.ShaderMaterial; xray: THREE.ShaderMaterial; rt!: THREE.WebGLRenderTarget; edl: THREE.ShaderMaterial; quad: THREE.Mesh; quadCam = new THREE.Camera();
  tree: THREE.DataTexture; treeData = new Uint32Array(2048 * 4 * 4);
  src: Source | null = null; visible: GNode[] = []; drawn = 0; budget = 6e6; cap = Infinity; minPx = 90; want: GNode[] = []; sharedU: any;
  need = true; treeDirty = true; frame = 0; loaded = 0; loadedPts = 0; onDrop: (n: GNode) => void = () => {}; onExpand: (n: GNode) => void = () => {};
  pinMeshes = new Map<number, THREE.Points>(); xrayOn = false; pinPts = 0; ratio = 1; moving = false; pinsOn = true;
  globe = new Globe(); frameW = new Frame(-98, 39); cloud: Frame | null = null; flat = false; lidar = 0; hag = 1e7;   // frameW: the frame the camera lives in; cloud: the points' own frame; lidar: 0..1, how much of the points shows
  feat = new THREE.Scene(); mapRt!: THREE.WebGLRenderTarget; map!: THREE.ShaderMaterial; seen = { pts: { value: null as any }, land: { value: null as any }, size: { value: new THREE.Vector2(1, 1) }, behind: { value: .3 } }; onRender: () => void = () => {};
  private bg!: THREE.Mesh; private C = new THREE.Matrix4(); private Ci = new THREE.Matrix4();
  private pv = new THREE.Matrix4(); private fr = new THREE.Frustum(); private box = new THREE.Box3(); private ctx: WebGL2RenderingContext;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.ctx = this.renderer.getContext() as WebGL2RenderingContext;
    this.renderer.autoClear = false; this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; this.renderer.sortObjects = false;
    this.cam.up.set(0, 0, 1);
    this.tree = new THREE.DataTexture(this.treeData, 2048, 4, THREE.RGBAIntegerFormat, THREE.UnsignedIntType); this.tree.internalFormat = 'RGBA32UI'; this.tree.minFilter = this.tree.magFilter = THREE.NearestFilter; this.tree.needsUpdate = true;
    const col = (h: string) => new THREE.Color().setStyle(h, THREE.LinearSRGBColorSpace);
    this.sharedU = {
      uTree: { value: this.tree }, uPx: { value: 500 }, uScale: { value: 1.35 }, uMin: { value: 1.5 }, uMax: { value: 40 }, uMode: { value: 0 },
      uCol: { value: ['#b59a78', '#ff7a1a', '#3f7d4c', '#a56bff'].map(col) }, uGain: { value: [1, 1.6, 1, 1] }, uSharp: { value: 1.4 }, uShade: { value: 0.75 },
      uInt: { value: new THREE.Vector2(0, 65535) }, uZ: { value: new THREE.Vector2(0, 1000) }, uHag: { value: new THREE.Vector2(-1e6, 1e6) }, uBand: { value: new THREE.Vector3(0.3, 2.5, 0) }, uBandCol: { value: col('#ffd166') },
      uOff: { value: new Uint32Array(8) }, uCls: { value: Array.from({ length: 32 }, (_, i) => new THREE.Vector3(...(CLASS_COLORS[i] || [.8, .4, .6]))) }, uLeadSize: { value: 0.8 }, uAuto: { value: true }, uGround: { value: true },
    };
    const mk = (extra: any, o: any = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, blending: THREE.NoBlending, ...o,
      uniforms: { ...this.sharedU, uSize: { value: new THREE.Vector3() }, uSpacing: { value: 1 }, uVN: { value: 0 }, uAdaptive: { value: true }, uPin: { value: false }, uAlpha: { value: 0 }, uLeadOnly: { value: 0 }, uZ0: { value: 0 }, ...extra } });
    this.mat = mk({}); this.pinMat = mk({ uAdaptive: { value: false }, uPin: { value: true } });
    this.xray = mk({ uAdaptive: { value: false }, uPin: { value: true }, uAlpha: { value: 0.75 }, uLeadOnly: { value: 0.35 } }, { depthTest: false, depthWrite: false, transparent: true, blending: THREE.NormalBlending });
    this.edl = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: EDL_V, fragmentShader: EDL_F, depthTest: false, depthWrite: false, transparent: true, uniforms: { t: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 0.4 }, fade: { value: 1 } } });
    this.bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: EDL_V, fragmentShader: BG_F, depthTest: false, depthWrite: false, uniforms: { bg0: { value: col('#0c0e12') }, bg1: { value: col('#1b222c') } } })); this.bg.frustumCulled = false;
    this.map = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: EDL_V, fragmentShader: MAP_F, depthTest: false, depthWrite: false, transparent: true, uniforms: { t: { value: null }, near: { value: .8 }, low: { value: .45 }, under: { value: 0 }, reach: { value: 400 } } });
    for (const s of [this.scene, this.pins, this.over, this.feat]) s.matrixAutoUpdate = false; this.join();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.edl); this.quad.frustumCulled = false;
    this.resize();
  }
  resize() {
    const c = this.renderer.domElement, w = c.clientWidth || 1, h = c.clientHeight || 1, dpr = Math.min(window.devicePixelRatio || 1, 2) * this.ratio;
    this.renderer.setPixelRatio(1); this.renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false);
    this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(Math.round(w * dpr), Math.round(h * dpr), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, depthTexture: new THREE.DepthTexture(Math.round(w * dpr), Math.round(h * dpr), THREE.FloatType) });
    this.mapRt?.dispose(); this.mapRt = new THREE.WebGLRenderTarget(Math.round(w * dpr), Math.round(h * dpr), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    this.map.uniforms.t.value = this.mapRt.texture; this.seen.pts.value = this.rt.texture; this.seen.land.value = this.mapRt.texture; this.seen.size.value.set(Math.round(w * dpr), Math.round(h * dpr));
    this.edl.uniforms.t.value = this.rt.texture; this.edl.uniforms.px.value.set(1.4 * dpr / (w * dpr), 1.4 * dpr / (h * dpr));
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.sharedU.uMin.value = 1.5 * dpr; this.sharedU.uMax.value = 20 * dpr; this.need = true;
  }
  setSource(s: Source) { this.clear(); this.src = s; const g = s.localToLonLat(0, 0); this.flat = !(isFinite(g[0]) && isFinite(g[1])); this.cloud = this.flat ? this.frameW : new Frame(g[0], g[1]); this.join(); this.need = true; }
  private join() { if (this.cloud) this.C.copy(this.frameW.in).multiply(this.cloud.out); else this.C.identity(); if (this.cloud === this.frameW) this.C.identity(); this.Ci.copy(this.C).invert(); for (const s of [this.scene, this.pins, this.over]) { s.matrix.copy(this.C); s.matrixWorldNeedsUpdate = true; } this.feat.matrix.copy(this.frameW.in); this.feat.matrixWorldNeedsUpdate = true; this.globe.setFrame(this.frameW); }
  /** Moves the camera's table to another place on the Earth. Returns how to carry positions over. */
  rebase(f: Frame) { const M = new THREE.Matrix4().copy(f.in).multiply(this.frameW.out); this.frameW = f; this.cam.position.applyMatrix4(M); this.join(); this.need = true; return M; }
  /** The points' flat map metres <-> their true place on the round Earth, in the points' frame, and in the camera's. */
  bend(x: number, y: number, z: number, o = new THREE.Vector3()) { if (this.flat || !this.src) return o.set(x, y, z); const g = this.src.localToLonLat(x, y); return this.cloud!.at(g[0], g[1], z, o); }
  toWorld(p: { x: number; y: number; z: number }) { return this.bend(p.x, p.y, p.z).applyMatrix4(this.C); }
  toFlat(p: THREE.Vector3) { const q = p.clone().applyMatrix4(this.Ci); if (this.flat || !this.src) return q; const g = this.cloud!.geo(q), l = this.src.lonLatToLocal([g[0], g[1]]); return q.set(l[0], l[1], g[2]); }
  /** Puts a block of points where it truly is: every point moved, in full precision, then kept as a distance from the block's corner. */
  private seat(pos: Float32Array, n: number, min: number[], size: number[]) {
    const a = this.bend(min[0], min[1], min[2]); if (this.flat) return a;
    if (size[0] > 5000) { const p = new THREE.Vector3(); for (let j = 0; j < n * 3; j += 3) { this.bend(min[0] + pos[j], min[1] + pos[j + 1], min[2] + pos[j + 2], p); pos[j] = p.x - a.x; pos[j + 1] = p.y - a.y; pos[j + 2] = p.z - a.z; } return a; }     // a big block bends too much for the short cut below
    const [hx, hy, hz] = size.map(s => s / 2), c = [min[0] + hx, min[1] + hy, min[2] + hz], at = (x: number, y: number, z: number) => this.bend(c[0] + x * hx, c[1] + y * hy, c[2] + z * hz).sub(a), v = (k: 'x' | 'y' | 'z') => { const f = (x: number, y: number, z: number) => P.get(x + ',' + y + ',' + z)![k], o = f(0, 0, 0), x = f(1, 0, 0), X = f(-1, 0, 0), y = f(0, 1, 0), Y = f(0, -1, 0), z = f(0, 0, 1); return [o, (x - X) / 2, (y - Y) / 2, z - o, (x + X) / 2 - o, (y + Y) / 2 - o, f(1, 1, 0) - x - y + o, f(1, 0, 1) - x - z + o, f(0, 1, 1) - y - z + o]; };
    const P = new Map<string, THREE.Vector3>(); for (const [x, y, z] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]]) P.set(x + ',' + y + ',' + z, at(x, y, z));
    const [A, B, Z] = [v('x'), v('y'), v('z')];
    for (let i = 0, j = 0; i < n; i++, j += 3) { const x = pos[j] / hx - 1, y = pos[j + 1] / hy - 1, z = pos[j + 2] / hz - 1, xx = x * x, yy = y * y, xy = x * y, xz = x * z, yz = y * z, q = (k: number[]) => k[0] + k[1] * x + k[2] * y + k[3] * z + k[4] * xx + k[5] * yy + k[6] * xy + k[7] * xz + k[8] * yz; pos[j] = q(A); pos[j + 1] = q(B); pos[j + 2] = q(Z); }
    return a;
  }
  clear() {
    if (this.src) for (const n of this.src.nodes.values()) this.free(n as GNode);
    for (const m of this.pinMeshes.values()) { m.geometry.dispose(); this.pins.remove(m); } this.pinMeshes.clear(); this.pinPts = 0; this.visible = []; this.loadedPts = 0; this.src = null; this.cloud = null; this.flat = false;
  }
  free(n: GNode) { if (n.mesh) { this.scene.remove(n.mesh); n.mesh.geometry.dispose(); n.mesh = undefined; this.loadedPts -= n.gpuPts || 0; } n.state = 0; }

  private geom(d: any, h: Int16Array, s: Uint8Array) {
    const g = new THREE.BufferGeometry(), free = function (this: any) { this.array = new (this.array.constructor)(0); };
    const at = (name: string, a: any, k: number, norm = false, keep = false) => { const b = new THREE.BufferAttribute(a, k, norm); if (!keep) b.onUpload(free); g.setAttribute(name, b); return b; };
    at('position', d.pos, 3); at('h', h, 1); at('score', s, 4, true); at('cls', d.cls, 1); at('ret', d.ret, 1); at('inten', d.inten, 1); at('line', d.psid, 1);
    g.setDrawRange(0, d.n);
    return g;
  }
  private hook(m: THREE.Points, mat: () => THREE.ShaderMaterial, size: number[], spacing: number, z0: number, vn: () => number) {
    m.frustumCulled = false; m.matrixAutoUpdate = true;
    m.onBeforeRender = () => { const M = mat(), u = M.uniforms; u.uSize.value.set(size[0], size[1], size[2]); u.uSpacing.value = spacing; u.uVN.value = vn(); u.uZ0.value = z0; M.uniformsNeedUpdate = true; };
  }
  addNode(n: GNode, d: any, h: Int16Array, s: Uint8Array) {
    const at = this.seat(d.pos, d.n, n.min, n.size), m = new THREE.Points(this.geom(d, h, s), this.mat); m.position.copy(at); m.visible = false;
    this.hook(m, () => this.mat, n.size, this.src!.rootSpacing / 2 ** n.d, n.min[2], () => n.vn || 0);
    this.scene.add(m); n.mesh = m; n.state = 2; n.gpuPts = d.n; this.loadedPts += d.n; this.need = true;
  }
  /** Fresh heights and scores for a node already on the graphics card. */
  setScores(n: GNode, h: Int16Array, s: Uint8Array) {
    if (!n.mesh) return; const g = n.mesh.geometry;
    for (const [k, a] of [['h', h], ['score', s]] as const) { const b = g.getAttribute(k) as THREE.BufferAttribute; b.array = a; b.needsUpdate = true; }
    this.need = true;
  }
  addPins(id: number, d: any, spacing: number) {
    const old = this.pinMeshes.get(id); if (old) { this.pinPts -= old.userData.n; old.geometry.dispose(); this.pins.remove(old); this.pinMeshes.delete(id); }
    if (!d.n) return;
    const at = this.seat(d.pos, d.n, [d.ox, d.oy, d.oz], d.size), m = new THREE.Points(this.geom(d, d.h, d.s), this.pinMat); m.position.copy(at); m.userData = { n: d.n, box: [d.ox, d.oy, d.ox + d.size[0], d.oy + d.size[1]], far: old?.userData.far || false }; this.pinPts += d.n;
    this.hook(m, () => m.material as THREE.ShaderMaterial, d.size, 0.45, d.oz, () => 0); const set = m.onBeforeRender; m.onBeforeRender = (...a) => { this.pinMat.uniforms.uLeadOnly.value = m.userData.far ? .35 : 0; set.apply(m, a); }; this.pins.add(m); this.pinMeshes.set(id, m); this.need = true;
  }

  /** Noise is drawn in full around here. In places left behind it thins out with distance like every other point, so a view
   *  looks the same however one came to it. Points that look like a lead stay. */
  pinsShown = 0;
  pinsNear(x: number, y: number, r: number) { let n = 0; for (const m of this.pinMeshes.values()) { const [a, b, c, d] = m.userData.box, far = Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - y, 0, y - d)) > r; if (far !== m.userData.far) { m.userData.far = far; this.need = true; } if (!far) n += m.userData.n; } this.pinsShown = n; }
  private wrap(a: number[], s: number[]) { const c = this.bend(a[0] + s[0] / 2, a[1] + s[1] / 2, a[2] + s[2] / 2), far = Math.hypot(c.x, c.y) + s[0], k = this.flat ? 0 : far / 6e6, p = (this.flat ? 0 : s[0] * s[0] / 5e7) + s[0] * k; return new THREE.Box3(new THREE.Vector3(c.x - s[0] / 2 - p, c.y - s[1] / 2 - p, c.z - s[2] / 2 - p - s[0] * k), new THREE.Vector3(c.x + s[0] / 2 + p, c.y + s[1] / 2 + p, c.z + s[2] / 2 + p + s[0] * k)); }
  /** Is there LiDAR at this place, as far as the list of blocks tells? */
  covers(lon: number, lat: number) {
    if (!this.src || this.flat) return false; const [x, y] = this.src.lonLatToLocal([lon, lat]); let L = [this.src.root as GNode];
    for (let d = 0; d < 14; d++) { const N: GNode[] = []; for (const n of L) { if (n.pageState < 2) return true; for (const c of n.children) if (c && x >= c.min[0] && y >= c.min[1] && x < c.min[0] + c.size[0] && y < c.min[1] + c.size[1]) N.push(c as GNode); } if (!N.length) return false; if (N[0].size[0] < 250) return true; L = N; } return true;
  }

  /** Chooses nodes: biggest on screen first, every point of a chosen node is drawn. */
  update() {
    if (!this.src || !this.lidar) { for (const n of this.visible) if (n.mesh) n.mesh.visible = n.vis = false; this.visible = []; this.want = []; this.drawn = 0; return; }
    this.cam.updateMatrixWorld(); this.pv.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse).multiply(this.C); this.fr.setFromProjectionMatrix(this.pv);
    const f = this.renderer.domElement.clientHeight / 2 / Math.tan(this.cam.fov * Math.PI / 360), P = this.cam.position.clone().applyMatrix4(this.Ci); this.frame++;
    for (const n of this.visible) { n.vis = false; if (n.mesh) n.mesh.visible = false; }
    const vis: GNode[] = [], want: [number, GNode][] = []; let pts = 0, shown = 0, open = 0;                    // open: the most important branch whose list of blocks is still on its way
    const heap: [number, GNode, boolean][] = [[1e9, this.src.root as GNode, true]];   // the flag: everything above it is on screen
    const push = (w: number, n: GNode, up: boolean) => { let i = heap.length; heap.push([w, n, up]); while (i) { const p = (i - 1) >> 1; if (heap[p][0] >= w) break; heap[i] = heap[p]; i = p; } heap[i] = [w, n, up]; };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { let i = 0; const L = heap.length; for (;;) { let c = 2 * i + 1; if (c >= L) break; if (c + 1 < L && heap[c + 1][0] > heap[c][0]) c++; if (heap[c][0] <= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
    while (heap.length) {
      const [w, n, up] = pop(); let here = up;
      if (pts + n.count > this.budget && vis.length) break;
      if (n.pageState < 2) open = Math.max(open, w);
      if (n.pageState === 0) { this.onExpand(n); if (!n.count) continue; }
      if (n.state !== 2 && n.count) { if ((n.fails || 0) < 4) want.push([w, n]); here = false; pts += n.count; }      // not here yet: ask for it, and for what lies under it at the same time
      else if (n.count && !up) { pts += n.count; n.used = this.frame; }
      else if (n.count && shown + n.count > this.cap && vis.length) { pts += n.count; n.used = this.frame; here = false; }
      else if (n.count) { pts += n.count; shown += n.count; n.vis = true; n.used = this.frame; n.mesh!.visible = true; vis.push(n); }
      for (const c of n.children as (GNode | null)[]) {
        if (!c) continue;
        const s = c.size, box = c.wb ||= this.wrap(c.min, s);
        if (!this.fr.intersectsBox(box)) continue;
        const d = box.distanceToPoint(P), px = f * c.size[0] / Math.max(d, 0.1);
        if (px < this.minPx) continue;
        push(px / (1 + d / 4000), c, here);
      }
    }
    this.visible = vis; this.drawn = shown; this.want = want.filter(w => w[0] >= open * .5).map(w => w[1]);
    // the tree of drawn nodes, with the measured spacing of everything drawn there, so a dot is as big as the gap it has to fill
    const D = this.treeData, q: GNode[] = []; const root = this.src.root as GNode;
    if (root.vis) { q.push(root); root.vn = 0; root.sum = root.own || 0; for (let i = 0; i < q.length && q.length < 8000; i++) { const n = q[i]; let mask = 0; const first = q.length; for (let k = 0; k < 8; k++) { const c = n.children[k] as GNode | null; if (c?.vis) { mask |= 1 << k; c.vn = q.length; c.sum = n.sum! + (c.own || 0); q.push(c); } } D[i * 4] = mask; D[i * 4 + 1] = first; D[i * 4 + 2] = Math.min(4e9, 1000 / Math.sqrt(Math.max(n.sum!, 1e-12))); } this.tree.needsUpdate = true; }
    // memory: let go of what has not been drawn for longest
    const cap = this.budget * 1.7 + 2e6;
    if (this.loadedPts > cap) { const old = [...this.src.nodes.values()].filter(n => (n as GNode).mesh && !(n as GNode).vis) as GNode[]; old.sort((a, b) => a.used! - b.used!); for (const n of old) { if (this.loadedPts <= cap * 0.85) break; this.free(n); this.onDrop(n); } }
  }

  render() {
    const R = this.renderer; this.sharedU.uPx.value = R.domElement.height / 2 / Math.tan(this.cam.fov * Math.PI / 360);
    const near = this.cam.near, far = this.cam.far, pts = this.src && this.lidar > 0;
    R.setRenderTarget(this.rt); R.setClearColor(0, 0); R.clear(); if (pts) { R.render(this.scene, this.cam); if (this.pinsOn) R.render(this.pins, this.cam); }
    const h = Math.max(1, Math.abs(this.hag)), up = Math.max(h, this.cam.position.z + 500), lens = (a: number, b: number) => { this.cam.near = a; this.cam.far = b; this.cam.updateProjectionMatrix(); }, horizon = Math.sqrt(2 * 6.4e6 * up + up * up) + 4e5, land = this.globe.on && !this.flat;
    R.setRenderTarget(this.mapRt); R.clear(); if (land) { const cut = Math.min(2e5, Math.max(0.5, h * 0.08)); lens(cut, horizon); R.render(this.globe.root, this.cam);      // the globe has its own near and far, from a metre away to the horizon and beyond
      if (Math.abs(this.hag) < 12) { R.clearDepth(); lens(.01, cut * 1.02); R.render(this.globe.root, this.cam); } lens(near, far); }      // close to the ground, what is nearer than that is drawn on its own: one range from a centimetre to the horizon would flicker far away
    R.setRenderTarget(null); R.clear(); R.render(this.bg, this.quadCam);
    if (land) { const u = this.map.uniforms; u.under.value = this.globe.under; this.quad.material = this.map; R.render(this.quad, this.quadCam); this.quad.material = this.edl; }     // always there, a little see-through near you
    if (pts) { this.edl.uniforms.fade.value = this.lidar; R.render(this.quad, this.quadCam); }
    if (pts && this.xrayOn && this.pinsOn) { for (const m of this.pinMeshes.values()) m.material = this.xray; R.render(this.pins, this.cam); for (const m of this.pinMeshes.values()) m.material = this.pinMat; }
    R.clearDepth(); lens(Math.min(1e4, Math.max(.3, h * .01)), horizon); R.render(this.feat, this.cam); lens(near, far);
    R.clearDepth(); R.render(this.over, this.cam); this.onRender();
  }

  /** The place under a pixel, read from the picture itself (nearest drawn point within a few pixels). */
  place(cx: number, cy: number, reach = 7): THREE.Vector3 | null {
    if (!this.src || !this.lidar) return null; const c = this.renderer.domElement, k = this.rt.width / c.clientWidth, X = Math.round(cx * k), Y = Math.round((c.clientHeight - cy) * k), r = Math.round(reach * k), n = 2 * r + 1;
    const buf = new Uint16Array(n * n * 4); this.renderer.readRenderTargetPixels(this.rt, X - r, Y - r, n, n, buf);
    let best = Infinity, px = 0, py = 0, dep = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = THREE.DataUtils.fromHalfFloat(buf[(j * n + i) * 4 + 3]); if (!(a > 0)) continue; const dd = 2 ** a - 1, q = Math.hypot(i - r, j - r) + a * 0.8; if (q < best) { best = q; px = X - r + i; py = Y - r + j; dep = dd; } }
    if (best === Infinity) return null;
    const v = new THREE.Vector3((px + .5) / this.rt.width * 2 - 1, (py + .5) / this.rt.height * 2 - 1, 0.5).unproject(this.cam).sub(this.cam.position), dir = this.cam.getWorldDirection(new THREE.Vector3());
    return v.multiplyScalar(dep / v.dot(dir)).add(this.cam.position);
  }
  /** Like place, but falls back on the terrain where no point is drawn. */
  hit(cx: number, cy: number, reach = 7) { const p = this.lidar > .5 ? this.place(cx, cy, reach) : null; return p || this.terrain(cx, cy); }
  terrain(cx: number, cy: number): THREE.Vector3 | null {
    if (this.flat || !this.globe.on) return null; this.cam.updateMatrixWorld(); const c = this.renderer.domElement, E = this.frameW.out, eye = this.cam.position.clone().applyMatrix4(E), v = new THREE.Vector3(cx / c.clientWidth * 2 - 1, 1 - cy / c.clientHeight * 2, .5).unproject(this.cam).sub(this.cam.position).normalize().transformDirection(E);
    return this.globe.ray(eye, v)?.applyMatrix4(this.frameW.in) || null;
  }
}
