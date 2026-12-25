// The whole Earth, drawn behind the points: terrain and photos in squares that get finer as you come closer.
// It is drawn first and the points are laid over it, so terrain can never cover a LiDAR point.
import * as THREE from 'three';
import { A, Frame, ecef, geodetic, RAD } from './earth';

const DEM = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, DEMZ = 15;
const ARC = (n: string) => (z: number, x: number, y: number) => `https://services.arcgisonline.com/ArcGIS/rest/services/${n}/MapServer/tile/${z}/${y}/${x}`;
const TNM = (n: string) => (z: number, x: number, y: number) => `https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/${z}/${y}/${x}`;
type Url = null | ((z: number, x: number, y: number) => string);
export const LAYERS: Record<string, { name: string; max: number; by: string; url: Url }> = {
  esri: { name: 'Aerial photos (Esri)', max: 19, by: 'Photos: Esri, Maxar, Earthstar Geographics', url: ARC('World_Imagery') },
  usgs: { name: 'Aerial photos (USGS)', max: 16, by: 'Photos: USGS', url: TNM('USGSImageryOnly') },
  topo: { name: 'Topo map (USGS)', max: 16, by: 'Map: USGS', url: TNM('USGSTopo') },
  etopo: { name: 'Topo map (Esri)', max: 19, by: 'Map: Esri', url: ARC('World_Topo_Map') },
  street: { name: 'Streets (Esri)', max: 19, by: 'Map: Esri', url: ARC('World_Street_Map') },
  relief: { name: 'Shaded ground', max: 15, by: '', url: null },
};
/** Maps that lie over the base map. */
const GIS = (base: string, layers = ''): Url => template(`${base}/export?bbox={bbox}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image${layers && '&layers=show:' + layers}`);
export const OVERLAYS: Record<string, { name: string; max: number; by: string; url: Url }> = {
  hill: { name: 'Hillshade (USGS)', max: 16, by: 'Hillshade: USGS', url: TNM('USGSShadedReliefOnly') },
  water: { name: 'Rivers and lakes (USGS)', max: 16, by: 'Water: USGS', url: TNM('USGSHydroCached') },
  roads: { name: 'Roads (Esri)', max: 19, by: 'Roads: Esri', url: ARC('Reference/World_Transportation') },
  karst: { name: 'Carbonate and karst (USGS)', max: 10, by: 'Karst: USGS', url: (z, x, y) => `https://tiles.arcgis.com/tiles/hoKRg7d6zCP8hwp2/arcgis/rest/services/Carbonate_Karst/MapServer/tile/${z}/${y}/${x}` },
  mines: { name: 'Mineral sites (USGS)', max: 17, by: 'Mineral sites: USGS', url: GIS('https://energy.usgs.gov/arcgis/rest/services/MRData/Mineral_Resource_Data_System/MapServer') },
  claims: { name: 'Mining claims (BLM)', max: 17, by: 'Claims: BLM', url: GIS('https://nlsdbpubgis.blm.gov/arcgis/rest/services/Mining_Claims/MiningClaims/MapServer', '1') },
  mvum: { name: 'Motor vehicle use (Forest Service)', max: 17, by: 'Motor vehicle use: USDA Forest Service', url: GIS('https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer', '1,2') },
  names: { name: 'Places and borders (Esri)', max: 19, by: 'Names: Esri', url: ARC('Reference/World_Boundaries_and_Places') },
};
/** One map in the stack: tiles, or one picture with its corners (west, south, east, north, turn in degrees). */
export type Sheet = { id: string; alpha: number; max: number; url?: Url; img?: ImageBitmap; box?: number[]; turn?: number; draw?: (g: OffscreenCanvasRenderingContext2D, z: number, x: number, y: number, size: number) => void };
/** {z} {x} {y}, or {bbox} for a WMS or ArcGIS link. */
export function template(t: string): Url { return (z, x, y) => { const s = 2 ** z, W = 20037508.342789244, a = 2 * W / s; return t.replace(/\{z\}/g, '' + z).replace(/\{x\}/g, '' + x).replace(/\{-y\}/g, '' + (s - 1 - y)).replace(/\{y\}/g, '' + y).replace(/\{bbox\}/g, [x * a - W, W - (y + 1) * a, (x + 1) * a - W, W - y * a].join(',')); }; }
const G = 48, V = G + 3;                                              // squares per side of a tile; one more ring hangs down to hide seams
type Tile = { k: string; z: number; x: number; y: number; mesh?: THREE.Mesh; state: 0 | 1 | 2 | 3; used: number; c: THREE.Vector3; r: number; size: number; lo: number; hi: number; hs?: Float32Array; fine?: Float32Array; age?: number; tex?: THREE.Texture; layer?: string; cover: number; tries: number; px: number };
const ring = (i: number) => Math.min(1, Math.max(0, (i - 1) / G));
type Dem = { h: Float32Array | null; used: number; p: Promise<Float32Array | null> };

const VS = `in float e; out vec2 u; out vec3 n; out float d, H; out vec3 up; uniform vec3 mid; void main() { u = uv; H = e; up = normalize(position + mid); n = normal; vec4 m = modelViewMatrix * vec4(position, 1.); d = length(m.xyz); gl_Position = projectionMatrix * m; }`;
const FS = `precision highp float; in vec2 u; in vec3 n; in float d, H; in vec3 up; uniform sampler2D t; uniform bool photo; uniform vec3 sun; uniform float steep, slope, lines; out vec4 o;
void main() {
  vec3 N = normalize(n), U = normalize(up), c; float flat_ = dot(N, U);
  if (photo) c = texture(t, u).rgb; else {   // shaded ground: colored by height, slopes drawn stronger from far away so mountains still show
    vec3 M = normalize(N + (N - U * flat_) * steep); float l = max(0., dot(M, sun)) / .75, k = clamp(H / 3500., 0., 1.);
    c = H <= 0. ? vec3(.10, .19, .29) : mix(mix(vec3(.33, .40, .31), vec3(.60, .53, .40), smoothstep(0., .45, k)), vec3(.88, .87, .85), smoothstep(.55, 1., k)) * mix(.35, 1.12, clamp(l, 0., 1.)); }
  if (slope > 0.) { float a = degrees(acos(clamp(flat_, 0., 1.))); vec4 q = a < 27. ? vec4(0.) : a < 30. ? vec4(.97, .93, .2, .8) : a < 35. ? vec4(1., .62, .1, .85) : a < 46. ? vec4(.9, .15, .1, .85) : a < 60. ? vec4(.55, .15, .75, .9) : vec4(.08, .08, .12, .9); c = mix(c, q.rgb, q.a * slope); }
  if (lines > 0.) { float w = fwidth(H) + 1e-4, e = H / lines, g = abs(fract(e - .5) - .5) * lines / w, big = abs(fract(e / 5. - .5) - .5) * lines * 5. / w; float k = max((1. - smoothstep(.4, 1.3, g)) * .55, (1. - smoothstep(.9, 2., big)) * .8) * (1. - smoothstep(.15, .45, w / lines)); c = mix(c, vec3(.16, .09, .04), k); }
  o = vec4(c, log2(d + 1.));
}`;

export class Globe {
  root = new THREE.Scene(); on = true; stack: Sheet[] = []; sig = ''; under = 0; slope = { value: 0 }; lines = { value: 0 }; fine: null | ((at: Float64Array) => Promise<Float32Array | null>) = null; fineAge = 0; onReady = () => {}; error = 0; errors = new Set<string>(); drawn = 0; pending = 0; lost = 0; lastLoss = '';
  private tiles = new Map<string, Tile>(); private dems = new Map<string, Dem>(); private frame = 0; private busy = 0; private queue: Tile[] = []; private list: Tile[] = [];
  private index: number[] = []; private sphere: THREE.Mesh; private cv = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  private sun = new THREE.Vector3(); private steep = { value: 0 };
  constructor() {
    this.root.matrixAutoUpdate = false;
    const row = V, q = (a: number, b: number, c: number, d: number) => this.index.push(a, b, c, b, d, c);
    for (const skirt of [false, true]) for (let j = 0; j < V - 1; j++) for (let i = 0; i < V - 1; i++) if ((i === 0 || j === 0 || i === V - 2 || j === V - 2) === skirt) q(j * row + i, (j + 1) * row + i, j * row + i + 1, (j + 1) * row + i + 1);
    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshBasicMaterial({ color: 0x3a444e })); this.sphere.scale.set(A - 22000, A - 22000, A - 22000); this.sphere.scale.y *= .99665; this.sphere.rotation.x = Math.PI / 2; this.root.add(this.sphere);
  }
  setFrame(f: Frame) { this.root.matrix.copy(f.in); this.root.matrixWorldNeedsUpdate = true; }
  /** Which maps lie on the ground, lowest first. The old picture stays until the new one is here. */
  setStack(L: Sheet[]) { const sig = L.map(l => l.id + ':' + l.alpha).join('|'); if (sig === this.sig) return; this.stack = L; this.sig = sig; this.errors.clear(); this.lost = 0; for (const t of this.tiles.values()) t.tries = 0; }

  // ── heights ──
  private dem(z: number, x: number, y: number): Dem {
    const k = z + '/' + x + '/' + y; let d = this.dems.get(k); if (d) { d.used = this.frame; return d; }
    d = { h: null, used: this.frame, p: null as any }; this.dems.set(k, d);
    d.p = fetch(DEM(z, x, y)).then(async r => {
      if (!r.ok) { if (r.status === 404 || r.status === 403) return new Float32Array(65536); throw new Error('' + r.status); }
      const b = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); this.cv.drawImage(b, 0, 0); b.close(); const p = this.cv.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
      for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = Math.max(p[j] * 256 + p[j + 1] + p[j + 2] / 256 - 32768, -500); return h;
    }).then(h => (d!.h = h)).catch(() => { this.dems.delete(k); return null; }); return d;
  }
  private bil(h: Float32Array, u: number, v: number) { const x = Math.min(254.999, Math.max(0, u * 256 - .5)), y = Math.min(254.999, Math.max(0, v * 256 - .5)), i = x | 0, j = y | 0, a = x - i, b = y - j, k = j * 256 + i; return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + 256] * (1 - a) + h[k + 257] * a) * b; }
  private laid(lon: number, lat: number): number | null {
    const [mx, my] = merc(lon, lat); for (let z = 19; z >= 15; z--) { const s = 2 ** z, x = Math.floor(mx * s), y = Math.floor(my * s), t = this.tiles.get(z + '/' + x + '/' + y); if (t?.fine) { const a = (mx * s - x) * G, b = (my * s - y) * G, i = Math.min(G - 1, a | 0), j = Math.min(G - 1, b | 0), f = t.fine, k = (j + 1) * V + i + 1, u = a - i, v = b - j; return (f[k] * (1 - u) + f[k + 1] * u) * (1 - v) + (f[k + V] * (1 - u) + f[k + V + 1] * u) * v; } } return null;
  }
  /** Terrain height at a place, from the finest square loaded there; null when none is. */
  height(lon: number, lat: number): number | null {   // the LiDAR's own ground first, where a square has it
    const l = this.laid(lon, lat); if (l !== null) return l;
    const [mx, my] = merc(lon, lat); for (let z = DEMZ; z >= 0; z--) { const s = 2 ** z, x = Math.floor(mx * s), y = Math.floor(my * s), d = this.dems.get(z + '/' + x + '/' + y); if (d?.h) return this.bil(d.h, mx * s - x, my * s - y); } return null;
  }
  async fetchHeight(lon: number, lat: number, z = 13) { const [mx, my] = merc(lon, lat), s = 2 ** z, x = Math.floor(mx * s), y = Math.floor(my * s), h = await this.dem(z, x, y).p; return h ? this.bil(h, mx * s - x, my * s - y) : null; }

  // ── tiles ──
  /** A square gets its true height from the start: taken at sea level, the one under your feet in the mountains counts as out of sight. */
  private tile(z: number, x: number, y: number): Tile {
    const k = z + '/' + x + '/' + y; let t = this.tiles.get(k); if (t) return t; const s = 2 ** z;
    const a = lonlat((x + .5) / s, (y + .5) / s), h0 = z > 5 ? this.height(a[0], a[1]) : null, c = ecef(a[0], a[1], h0 ?? 0); let r = 0; for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, 0], [.5, 1]]) { const p = lonlat((x + i) / s, (y + j) / s); r = Math.max(r, ecef(p[0], p[1], h0 ?? 0).distanceTo(c)); }
    t = { k, z, x, y, state: 0, used: 0, c, r: r + (h0 === null ? 9000 : 3000 / (1 + Math.max(0, z - 10))), size: 2 * Math.PI * A / s * Math.cos(a[1] * RAD), lo: 0, hi: 0, cover: 0, tries: 0, px: 0 }; this.tiles.set(k, t); return t;
  }
  private async load(t: Tile) {
    t.state = 1; this.busy++; let lost = false; const sig = this.sig;
    try {
      const dz = Math.max(0, t.z - DEMZ), D = this.dem(t.z - dz, t.x >> dz, t.y >> dz), img = this.stack.length ? this.paint(t, () => lost = true) : null; const h = await D.p; if (!h) throw new Error('terrain'); const tex = img && await img;
      if (!t.mesh) { const s = 2 ** dz, u0 = (t.x & (s - 1)) / s, v0 = (t.y & (s - 1)) / s, hs = new Float32Array(V * V); for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) hs[j * V + i] = this.bil(h, u0 + ring(i) / s, v0 + ring(j) / s); t.hs = hs; let start = hs; if (t.z > 14 && this.fine) { start = hs.slice(); const S = 2 ** t.z; for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) { const p = lonlat((t.x + ring(i)) / S, (t.y + ring(j)) / S), z = this.laid(p[0], p[1]); if (z !== null) start[j * V + i] = z; } } this.build(t, start); }
      if (tex || !lost) { if (t.tex) t.tex.dispose(); t.tex = tex || undefined; } t.layer = sig; t.state = 2;
      if (lost) { this.lost++; if (++t.tries <= 3) setTimeout(() => { t.layer = undefined; this.onReady(); }, 1500 * t.tries); } else { t.tries = 0; if (tex) this.lost = 0; } if (this.lost > 7) this.errors.add('photos'); else this.errors.delete('photos');
    } catch (e: any) { t.state = ++t.tries > 3 ? 3 : 0; this.errors.add(e.message); setTimeout(() => this.onReady(), 1500); } finally { this.busy--; this.pump(); this.onReady(); }
  }
  /** All the maps of the stack for one square, laid over each other into one picture. */
  private async paint(t: Tile, lost: () => void) {
    const S = 256, L = this.stack, got = await Promise.all(L.map(async l => { if (l.img) return l.img; if (l.draw) return null; const dz = Math.max(0, t.z - l.max); try { const r = await fetch(l.url!(t.z - dz, t.x >> dz, t.y >> dz)); if (!r.ok) { if (r.status !== 404) lost(); return null; } return await createImageBitmap(await r.blob()); } catch { lost(); return null; } }));
    if (!got.some(Boolean) && !L.some(l => l.draw)) return null; const only = L.length === 1 && !L[0].img && !L[0].draw && t.z <= L[0].max && L[0].alpha === 1; let src: any = got[0];
    if (!only) { const c = new OffscreenCanvas(S, S), g = c.getContext('2d')!; g.fillStyle = '#8b8b86'; g.fillRect(0, 0, S, S); src = c;
      L.forEach((l, i) => { const b = got[i]; g.globalAlpha = l.alpha; if (l.draw) { g.save(); l.draw(g, t.z, t.x, t.y, S); g.restore(); return; } if (!b) return;
        if (l.img) { const s = 2 ** t.z, [w, so, e, n] = l.box!, a = merc(w, n), z = merc(e, so), X = (a[0] * s - t.x) * S, Y = (a[1] * s - t.y) * S, Wd = (z[0] - a[0]) * s * S, Hd = (z[1] - a[1]) * s * S; if (X > S * 1.5 || Y > S * 1.5 || X + Wd < -S * .5 || Y + Hd < -S * .5) return; g.save(); g.translate(X + Wd / 2, Y + Hd / 2); g.rotate(-(l.turn || 0) * RAD); g.drawImage(b, -Wd / 2, -Hd / 2, Wd, Hd); g.restore(); return; }
        const dz = Math.max(0, t.z - l.max), k = 2 ** dz, w = b.width / k; g.drawImage(b, (t.x & (k - 1)) * w, (t.y & (k - 1)) * w, w, w, 0, 0, S, S); b.close(); }); }
    const x = new THREE.Texture(src); x.flipY = false; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; x.magFilter = THREE.LinearFilter; x.anisotropy = 8; x.colorSpace = THREE.NoColorSpace; x.needsUpdate = true; x.onUpdate = () => { if (only) src.close(); x.onUpdate = null; }; return x;
  }
  private build(t: Tile, hs: Float32Array) {
    const s = 2 ** t.z, pos = new Float32Array(V * V * 3), uv = new Float32Array(V * V * 2), nor = new Float32Array(V * V * 3), p = new THREE.Vector3(), P: THREE.Vector3[] = []; t.lo = 1e9; t.hi = -1e9; const drop = t.size / G * 2 + 5;
    const mid = lonlat((t.x + .5) / s, (t.y + .5) / s), hm = hs[(V >> 1) * V + (V >> 1)]; ecef(mid[0], mid[1], hm, t.c); let r = 0;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const u = ring(i), v = ring(j), edge = i === 0 || j === 0 || i === V - 1 || j === V - 1, [lon, lat] = lonlat((t.x + u) / s, (t.y + v) / s), q = j * V + i, z = hs[q];
      t.lo = Math.min(t.lo, z); t.hi = Math.max(t.hi, z); ecef(lon, lat, edge ? z - drop : z, p).sub(t.c); P.push(p.clone()); pos.set([p.x, p.y, p.z], q * 3); uv.set([u, v], q * 2); r = Math.max(r, p.length());
    }
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cl = (a: number) => Math.min(V - 2, Math.max(1, a));
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) { const a = cl(i), b = cl(j); e1.subVectors(P[b * V + cl(a + 1)], P[b * V + cl(a - 1)]); e2.subVectors(P[cl(b - 1) * V + a], P[cl(b + 1) * V + a]); e1.cross(e2).normalize(); nor.set([e1.x, e1.y, e1.z], (j * V + i) * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('e', new THREE.BufferAttribute(hs, 1)); g.setIndex(this.index);
    if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.geometry = g; } else {
      t.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, blending: THREE.NoBlending, uniforms: { t: { value: null }, photo: { value: false }, sun: { value: this.sun }, mid: { value: t.c }, steep: this.steep, slope: this.slope, lines: this.lines } }));
      t.mesh.frustumCulled = false; t.mesh.visible = false; this.root.add(t.mesh); }
    t.mesh.position.copy(t.c); t.r = r;
  }
  /** Close to the camera the map is laid on the ground the LiDAR measured, so photo and points agree. One square at a time. */
  private fining = false;
  private async settle(t: Tile) {
    this.fining = true; const age = this.fineAge; try { const s = 2 ** t.z, at = new Float64Array(V * V * 2); for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) { const p = lonlat((t.x + ring(i)) / s, (t.y + ring(j)) / s); at[(j * V + i) * 2] = p[0]; at[(j * V + i) * 2 + 1] = p[1]; }
      const z = await this.fine!(at); t.age = age; if (!z || !t.mesh) return; let n = 0, off = 0; for (let i = 0; i < z.length; i++) if (z[i] === z[i] && Math.abs(z[i] - t.hs![i]) < 60) { off += z[i] - t.hs![i]; n++; } else z[i] = NaN; if (n < z.length * .25) return; off /= n;
      for (let i = 0; i < z.length; i++) if (z[i] !== z[i]) z[i] = t.hs![i] + off; this.build(t, z); t.fine = z; this.onReady(); } finally { this.fining = false; }
  }
  private pump() { while (this.busy < 14 && this.queue.length) this.load(this.queue.shift()!); }

  /** Chooses the squares for this camera (position given on the Earth). cover: does LiDAR lie here? */
  update(cam: THREE.PerspectiveCamera, eye: THREE.Vector3, tall: number, cover: (lon: number, lat: number) => boolean, under = false) {
    this.frame++; const f = tall / 2 / Math.tan(cam.fov * RAD / 2), max = Math.max(15, ...this.stack.filter(l => l.url).map(l => l.max), this.stack.some(l => !l.url) ? 19 : 0), want: Tile[] = [], pv = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(this.root.matrix), fr = new THREE.Frustum().setFromProjectionMatrix(pv), sp = new THREE.Sphere(), E = eye.length(), hor = Math.sqrt(Math.max(0, E * E - (A - 22000) ** 2));
    { const n = eye.clone().normalize(), east = new THREE.Vector3(0, 0, 1).cross(n).normalize(), north = n.clone().cross(east); this.sun.copy(n).multiplyScalar(.75).addScaledVector(east, -.47).addScaledVector(north, .47).normalize(); this.steep.value = Math.min(14, Math.max(0, Math.log2(Math.max(1, (E - A + 22000) / 30000)) * 1.8)); }
    for (const t of this.list) t.mesh!.visible = false; this.list = [];
    // only the four side planes: near and far are set after this
    const seen = (t: Tile) => { if (t.z < 3) return true; sp.center.copy(t.c); sp.radius = t.r; for (let i = 0; i < 4; i++) if (fr.planes[i].distanceToPoint(sp.center) < -sp.radius) return false; const d = eye.distanceTo(t.c) - t.r; return d < hor + 700000 && (E < A + 20000 || t.c.dot(eye) / E > A * (A - 22000) / E - t.r - 30000); };
    const ask = (t: Tile) => { t.used = this.frame; if (t.state === 0 || t.state === 2 && t.layer !== this.sig) want.push(t); };
    const walk = (t: Tile): boolean => {
      if (!seen(t)) return true; t.used = this.frame; const d = Math.max(eye.distanceTo(t.c) - t.r * .75, t.size * .02, 1); t.px = f * t.size / d;
      const split = t.z < max && (t.z < 2 || t.px > 420);
      if (split) { const kids: Tile[] = []; for (let i = 0; i < 4; i++) kids.push(this.tile(t.z + 1, t.x * 2 + (i & 1), t.y * 2 + (i >> 1)));
        const vis = kids.filter(seen); if (vis.every(c => !!c.mesh) || !t.mesh) { let ok = true; const mark = this.list.length; for (const c of vis) if (!walk(c)) ok = false; if (!ok && t.mesh) this.list.length = mark; if (ok || !t.mesh) { if (!t.mesh && t.z > 1) ask(t); return ok; } }
        else for (const c of vis) { c.px = t.px / 2; ask(c); } }
      ask(t); if (!t.mesh) return false; this.list.push(t); return true;
    };
    const n0 = this.tile(0, 0, 0); walk(n0);
    this.queue = want.sort((a, b) => (a.mesh ? 1 : 0) - (b.mesh ? 1 : 0) || a.z - b.z || b.px - a.px).slice(0, 200); this.pending = this.queue.length + this.busy; this.pump();
    for (const t of this.list) { const u = (t.mesh!.material as THREE.ShaderMaterial).uniforms; t.mesh!.visible = true; t.mesh!.geometry.setDrawRange(0, under ? G * G * 6 : Infinity); u.t.value = t.tex || null; u.photo.value = !!t.tex;
      if (t.size < 5000 && this.frame % 8 === t.x % 8) { let c = 0; const s = 2 ** t.z; for (const [i, j] of [[.5, .5], [.15, .15], [.85, .15], [.15, .85], [.85, .85]]) { const p = lonlat((t.x + i) / s, (t.y + j) / s); if (cover(p[0], p[1])) c++; } t.cover = c >= 3 ? 1 : 0; } }
    if (this.fine && !this.fining) { let best: Tile | null = null, bd = 2500; for (const t of this.list) if (t.cover && t.size < 1400 && t.age !== this.fineAge) { const d = eye.distanceTo(t.c) - t.r; if (d < bd) { bd = d; best = t; } } if (best) this.settle(best); }
    this.sphere.visible = !under;
    this.drawn = this.list.length;
    if (this.tiles.size > 900) { const old = [...this.tiles.values()].filter(t => t.mesh && t.used < this.frame - 30 && t.z > 3).sort((a, b) => a.used - b.used); for (const t of old.slice(0, Math.max(0, this.tiles.size - 700))) { this.root.remove(t.mesh!); t.mesh!.geometry.dispose(); (t.mesh!.material as THREE.Material).dispose(); t.tex?.dispose(); this.tiles.delete(t.k); } }
    if (this.dems.size > 500) for (const [k, d] of [...this.dems].filter(d => d[1].h && d[1].used < this.frame - 60).sort((a, b) => a[1].used - b[1].used).slice(0, 150)) { this.dems.delete(k); void d; }
  }
  get stale() { return this.busy > 0; }

  /** Where a ray from the camera meets the terrain, on the Earth; null when it goes into the sky. */
  ray(eye: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 | null {
    const p = new THREE.Vector3(), above = (t: number) => { p.copy(eye).addScaledVector(dir, t); const g = geodetic(p); return g[2] - (this.height(g[0], g[1]) ?? 0); };
    let t = 0, a = above(0); if (a < 0) return null;
    if (a > 12000) { const S = A + 9000, b = eye.dot(dir), c = eye.lengthSq() - S * S, q = b * b - c; if (q < 0 || b > 0) return null; t = -b - Math.sqrt(q); a = above(t); }
    for (let i = 0; i < 400; i++) { const s = Math.max(2, a * .6, t * .002); const n = above(t + s); if (n < 0) { let lo = t, hi = t + s; for (let j = 0; j < 24; j++) { const m = (lo + hi) / 2; if (above(m) < 0) hi = m; else lo = m; } return p.copy(eye).addScaledVector(dir, (lo + hi) / 2).clone(); } if (n > a && n > 60000) return null; t += s; a = n; if (t > 3e7) return null; }
    return null;
  }
}
export function merc(lon: number, lat: number): [number, number] { const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * RAD); return [lon / 360 + .5, .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; }
export function lonlat(x: number, y: number): [number, number] { return [(x - .5) * 360, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD]; }
