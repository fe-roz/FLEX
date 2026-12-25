// Moving around. Same keys as FLEX: F fly, W A S D, E up, Q down, wheel = speed while flying, 10 m/s + 0.125 m/s per metre
// above the ground. Nothing stops the camera from going under the ground.
import * as THREE from 'three';
import type { View } from './view';
import { typing } from '../core/commands';

export class Controls {
  keys = new Set<string>(); fly = false; mult = 1; speed = 0; hag = 100; moved = 0; onClick: (x: number, y: number) => void = () => {}; onChange = () => {};
  yaw = 0; pitch = -0.8; private last = 0; private drag: null | { b: number; x: number; y: number; far: number; at: THREE.Vector3 | null; mode: string } = null; private anim: any = null; private zoomAt: THREE.Vector3 | null = null; private zoomT = 0; private zoomPx = [0, 0]; private zoomLeft = 0; private zoomV = 0; onMenu: (x: number, y: number) => void = () => {}; onDrag: (e: PointerEvent, phase: 0 | 1 | 2) => boolean = () => false; private held = false;
  constructor(private v: View, private el: HTMLElement) {
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); this.zoomLeft = 0; if (e.button === 0 && this.onDrag(e, 0)) { this.held = true; return; } (document.activeElement as HTMLElement)?.blur?.(); this.anim = this.journey = null;
      const at = this.fly ? null : this.v.hit(e.offsetX, e.offsetY, 14) || this.ahead();
      this.drag = { b: e.button, x: e.offsetX, y: e.offsetY, far: 0, at, mode: this.fly ? 'look' : e.button === 0 && !e.ctrlKey && !e.shiftKey ? 'pan' : e.shiftKey ? 'look' : 'orbit' }; });
    el.addEventListener('pointermove', e => { if (this.held) { this.onDrag(e, 1); return; } const d = this.drag; if (!d) return; const dx = e.offsetX - d.x, dy = e.offsetY - d.y; d.far += Math.abs(dx) + Math.abs(dy); if (d.far < 4) return; d.x = e.offsetX; d.y = e.offsetY;
      if (d.mode === 'look') { this.yaw -= dx * 0.0018; this.tilt(-dy * 0.0018); this.apply(); }
      else if (d.mode === 'orbit') this.orbit(d.at!, -dx * 0.005, -dy * 0.005);
      else if (this.high()) this.settle(e.offsetX, e.offsetY, d.at!);
      else this.pan(d.at!, dx, dy); });
    const up = (e: PointerEvent) => { if (this.held) { this.held = false; this.onDrag(e, 2); return; } const d = this.drag; this.drag = null; if (d && d.far < 4 && e.type === 'pointerup') { if (d.b === 0) this.onClick(e.offsetX, e.offsetY); else if (d.b === 2) this.onMenu(e.offsetX, e.offsetY); } };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => { e.preventDefault(); this.anim = this.journey = null; const s = Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100 || 1);
      if (this.fly) { this.mult = Math.min(64, Math.max(0.1, this.mult * 1.25 ** -s)); this.onChange(); return; }
      const now = performance.now(); if (now - this.zoomT > 350 || !this.zoomAt || Math.hypot(e.offsetX - this.zoomPx[0], e.offsetY - this.zoomPx[1]) > 12) { this.zoomAt = this.v.hit(e.offsetX, e.offsetY, 20) || this.ahead(); this.zoomPx = [e.offsetX, e.offsetY]; } this.zoomT = now;
      const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY, far = this.zoomAt.distanceTo(this.v.cam.position) > 3000 ? 1.5 : 1;
      if (this.zoomLeft * px < 0) this.zoomLeft = 0; this.zoomLeft = Math.max(-3, Math.min(3, this.zoomLeft + Math.max(-240, Math.min(240, px)) * .0021 * far)); this.touch(); }, { passive: false });
    window.addEventListener('keydown', e => { if (typing(e)) return; const k = e.key.toLowerCase(); if ('wasdeq'.includes(k) && k.length === 1 && !e.ctrlKey && !e.metaKey) { this.keys.add(k); this.anim = this.journey = null; this.touch(); } });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase())); window.addEventListener('blur', () => this.keys.clear());
  }
  /** The wheel only says how far to go; the camera glides there, the same share of what is left in the same time, however fast the frames come. */
  /** Moves like a soft spring: the speed itself changes gradually, so a wheel click neither starts nor stops with a jerk. */
  private zoom(dt: number) {
    if (!this.zoomLeft || !this.zoomAt) { this.zoomV = 0; return false; } const W = 20, r0 = this.zoomLeft, v0 = this.zoomV * r0 < 0 ? 0 : this.zoomV, q = W * r0 - v0, e = Math.exp(-W * dt); let z = r0 - (r0 + q * dt) * e; this.zoomV = (v0 + W * dt * q) * e; if (Math.abs(r0) < .002 && Math.abs(this.zoomV) < .02) { z = r0; this.zoomV = 0; } this.zoomLeft = r0 - z;
    const c = this.v.cam.position, to = this.zoomAt.clone().sub(c), L = to.length(); if (z > 0 && this.v.frameW.geo(c)[2] > 2.2e7) { this.zoomLeft = 0; return false; }
    const k = 1 - Math.exp(z); c.addScaledVector(to, k > 0 ? Math.min(k, Math.max(0, (L - .6) / L)) : k); this.touch(); this.settle(this.zoomPx[0], this.zoomPx[1], this.zoomAt); return true;
  }
  toggleFly() { this.fly = !this.fly; this.zoomLeft = 0; this.onChange(); this.touch(); }
  stop() { this.anim = this.journey = null; this.zoomLeft = 0; }
  private ahead() { const d = this.v.cam.getWorldDirection(new THREE.Vector3()); return this.v.cam.position.clone().addScaledVector(d, Math.max(8, Math.min(400, Math.abs(this.hag) * 1.2))); }
  /** Far above the ground the Earth is a ball, so dragging and zooming keep the place you took hold of under the mouse. */
  high() { return this.v.frameW.geo(this.v.cam.position)[2] > 20000; }
  private settle(x: number, y: number, at: THREE.Vector3) {
    if (!this.high()) return; const v = this.v;
    for (let i = 0; i < 3; i++) { this.level(); const now = v.terrain(x, y); if (!now) return; const a = v.frameW.geo(at), b = v.frameW.geo(now), c = v.frameW.geo(v.cam.position); let dl = a[0] - b[0]; if (dl > 180) dl -= 360; if (dl < -180) dl += 360; if (Math.abs(dl) + Math.abs(a[1] - b[1]) < 1e-6) break;
      v.cam.position.copy(v.frameW.at(c[0] + dl, Math.max(-84, Math.min(84, c[1] + a[1] - b[1])), c[2])); }
    this.level(); this.touch();
  }
  onLevel: () => void = () => {}; level() { this.onLevel(); this.apply(); }
  /** The camera's table moved: carry over what is being held, and the way the camera looks unless it should stay level with the ground below. */
  carry(M: THREE.Matrix4, turn: boolean) {
    for (const p of [this.drag?.at, this.zoomAt, this.anim?.from, this.anim?.pos]) if (p) p.applyMatrix4(M); if (!turn) { this.apply(); return; }
    const d = new THREE.Vector3(Math.sin(-this.yaw) * Math.cos(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch)).transformDirection(M), r = new THREE.Vector3(Math.cos(this.yaw), Math.sin(this.yaw), 0).transformDirection(M); this.yaw = Math.atan2(r.y, r.x); this.pitch = Math.max(-1.55, Math.min(1.55, Math.asin(d.z))); this.apply();
  }
  tilt(a: number) { this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + a)); }
  apply() { const c = Math.cos(this.pitch), d = new THREE.Vector3(Math.sin(-this.yaw) * c, Math.cos(this.yaw) * c, Math.sin(this.pitch)); this.v.cam.up.set(0, 0, 1); this.v.cam.lookAt(this.v.cam.position.clone().add(d)); this.touch(); }
  touch() { this.v.need = true; this.moved = performance.now(); }
  look(at: THREE.Vector3) { const d = at.clone().sub(this.v.cam.position); this.yaw = Math.atan2(-d.x, d.y); this.pitch = Math.atan2(d.z, Math.hypot(d.x, d.y)); this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch)); this.apply(); }
  orbit(at: THREE.Vector3, a: number, b: number) {
    const p0 = this.pitch; this.tilt(b); const db = this.pitch - p0, c = this.v.cam.position, r = c.clone().sub(at), right = new THREE.Vector3(Math.cos(this.yaw), Math.sin(this.yaw), 0);
    r.applyAxisAngle(right, db); r.applyAxisAngle(new THREE.Vector3(0, 0, 1), a); this.yaw += a; c.copy(at).add(r); this.apply();
  }
  private pan(at: THREE.Vector3, dx: number, dy: number) {
    const cam = this.v.cam, d = Math.max(1, at.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()))), k = 2 * d * Math.tan(cam.fov * Math.PI / 360) / this.el.clientHeight, e = cam.matrixWorld.elements;
    cam.position.addScaledVector(new THREE.Vector3(e[0], e[1], e[2]), -dx * k).addScaledVector(new THREE.Vector3(e[4], e[5], e[6]), dy * k); this.touch();
  }
  goTo(pos: THREE.Vector3, at: THREE.Vector3, ms = 900) {
    const from = this.v.cam.position.clone(), y0 = this.yaw, p0 = this.pitch, d = at.clone().sub(pos); let y1 = Math.atan2(-d.x, d.y); const p1 = Math.max(-1.55, Math.min(1.55, Math.atan2(d.z, Math.hypot(d.x, d.y))));
    while (y1 - y0 > Math.PI) y1 -= 2 * Math.PI; while (y1 - y0 < -Math.PI) y1 += 2 * Math.PI;
    if (ms <= 0) { this.v.cam.position.copy(pos); this.yaw = y1; this.pitch = p1; this.apply(); return; }
    this.journey = null; this.anim = { t: performance.now(), ms, from, pos: pos.clone(), y0, y1, p0, p1 }; this.touch();
  }
  /** One flight from wherever the camera is to a place on the Earth: up if it is far, across, and down. */
  journey: any = null;
  travel(lon: number, lat: number, h: number, yaw: number, pitch: number, lift = 1000) {
    const a = this.v.frameW.geo(this.v.cam.position), far = Math.hypot((lon - a[0]) * Math.cos(lat * Math.PI / 180), lat - a[1]) * 111000, y0 = Math.atan2(Math.sin(this.yaw - yaw), Math.cos(this.yaw - yaw)) + yaw; this.anim = null;
    this.journey = { t: performance.now(), ms: Math.min(6500, 1200 + 700 * Math.log10(1 + (far + Math.abs(a[2] - h)) / 100)), a: [a[0], a[1], Math.max(30, a[2] + lift)], b: [lon, lat, Math.max(30, h + lift)], lift, hop: Math.max(0, far * .35 - Math.max(a[2], h)), y0, y1: yaw, p0: this.pitch, p1: pitch }; this.touch();
  }
  /** Once per frame; true while moving. */
  tick(now: number) {
    const dt = Math.min(0.25, (now - this.last) / 1000 || 0); this.last = now;
    const J = this.journey;
    if (J) { const t = Math.min(1, (now - J.t) / J.ms), s = t * t * t * (t * (t * 6 - 15) + 10), hop = Math.sin(Math.PI * s), h = Math.exp(Math.log(J.a[2]) * (1 - s) + Math.log(J.b[2]) * s) + hop * J.hop, k = J.b[2] < J.a[2] ? 1 - (1 - s) ** 3 : s ** 3; let dl = J.b[0] - J.a[0]; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
      const v = this.v; v.cam.position.copy(v.frameW.at(J.a[0] + dl * k, J.a[1] + (J.b[1] - J.a[1]) * k, h - J.lift)); this.level(); this.yaw = J.y0 * (1 - s) + J.y1 * s; this.pitch = J.p0 * (1 - s) + J.p1 * s; this.apply(); if (t >= 1) this.journey = null; return true; }
    const A = this.anim;
    if (A) { let t = Math.min(1, (now - A.t) / A.ms); t = t * t * (3 - 2 * t); this.v.cam.position.lerpVectors(A.from, A.pos, t); this.yaw = A.y0 + (A.y1 - A.y0) * t; this.pitch = A.p0 + (A.p1 - A.p0) * t; this.apply(); if (now - A.t >= A.ms) this.anim = null; return true; }
    const glide = this.zoom(dt), target = Math.max(2, 10 + 0.125 * this.hag); this.speed = this.speed ? this.speed + (target - this.speed) * (1 - Math.exp(-dt / 0.25)) : target;
    if (!this.keys.size) return !!this.drag || glide;
    const e = this.v.cam.matrixWorld.elements, s = this.speed * this.mult * dt, m = new THREE.Vector3(), k = this.keys;
    const f = (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0), r = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), u = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
    m.addScaledVector(new THREE.Vector3(-e[8], -e[9], -e[10]), f).addScaledVector(new THREE.Vector3(e[0], e[1], e[2]), r * .75).addScaledVector(new THREE.Vector3(e[4], e[5], e[6]), u * .75);
    if (m.lengthSq()) { this.v.cam.position.addScaledVector(m, s); this.touch(); }
    return true;
  }
}
