// The round Earth (WGS84). A Frame is a small flat table touching it at one place: x east, y north, z up, in metres.
// Everything is worked out in full precision here; only distances from a nearby block ever reach the graphics card.
// Heights are above sea level for the LiDAR and for the terrain alike, so the two agree without a correction.
import * as THREE from 'three';
export const A = 6378137, E2 = 0.00669437999014, RAD = Math.PI / 180;
export function ecef(lon: number, lat: number, h: number, o = new THREE.Vector3()) {
  const a = lon * RAD, b = lat * RAD, s = Math.sin(b), c = Math.cos(b), n = A / Math.sqrt(1 - E2 * s * s);
  return o.set((n + h) * c * Math.cos(a), (n + h) * c * Math.sin(a), (n * (1 - E2) + h) * s);
}
export function geodetic(p: THREE.Vector3): [number, number, number] {
  const r = Math.hypot(p.x, p.y), lon = Math.atan2(p.y, p.x); let lat = Math.atan2(p.z, r * (1 - E2)), h = 0;
  for (let i = 0; i < 6; i++) { const s = Math.sin(lat), n = A / Math.sqrt(1 - E2 * s * s); h = Math.abs(lat) < 1.4 ? r / Math.cos(lat) - n : p.z / s - n * (1 - E2); lat = Math.atan2(p.z, r * (1 - E2 * n / (n + h))); }
  return [lon / RAD, lat / RAD, h];
}
export class Frame {
  /** frame -> Earth, and back */ out = new THREE.Matrix4(); in = new THREE.Matrix4();
  constructor(public lon: number, public lat: number) {
    const a = lon * RAD, b = lat * RAD, sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), o = ecef(lon, lat, 0);
    this.out.set(-sa, -sb * ca, cb * ca, o.x, ca, -sb * sa, cb * sa, o.y, 0, cb, sb, o.z, 0, 0, 0, 1);
    const R = this.out.elements, t = (i: number) => -(R[i] * o.x + R[i + 1] * o.y + R[i + 2] * o.z);
    this.in.set(R[0], R[1], R[2], t(0), R[4], R[5], R[6], t(4), R[8], R[9], R[10], t(8), 0, 0, 0, 1);
  }
  at(lon: number, lat: number, h: number, o = new THREE.Vector3()) { return ecef(lon, lat, h, o).applyMatrix4(this.in); }
  geo(p: THREE.Vector3) { return geodetic(p.clone().applyMatrix4(this.out)); }
}
