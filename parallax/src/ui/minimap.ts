// The small overview map, bottom right. Click it to fly there.
import type { Ctx } from '../app';
import { LAYERS, merc, lonlat } from '../view/globe';
export function miniMap(c: Ctx) {
  const cv = c.$('minimap') as unknown as HTMLCanvasElement, g = cv.getContext('2d')!, W = 200, H = 150, got = new Map<string, HTMLImageElement>(); let on = true, now = [0, 0, 0], last = '';
  cv.width = W * 2; cv.height = H * 2; g.scale(2, 2);
  function draw(force = false) {
    if (!on || c.view.flat) return; const p = c.view.frameW.geo(c.view.cam.position), h = Math.max(150, Math.abs(c.agl)), z = Math.max(1, Math.min(16, Math.round(Math.log2(4e7 * Math.cos(p[1] * Math.PI / 180) / (h * 9)) - .2))), k = [p[0].toFixed(5), p[1].toFixed(5), z, c.ctl.yaw.toFixed(2)].join(); if (k === last && !force) return; last = k; const m = merc(p[0], p[1]), s = 2 ** z, T = 256 * .6, x0 = m[0] * s - W / 2 / T, y0 = m[1] * s - H / 2 / T; now = [x0, y0, z]; g.fillStyle = '#111317'; g.fillRect(0, 0, W, H);
    for (let y = Math.floor(y0); y <= y0 + H / T; y++) for (let x = Math.floor(x0); x <= x0 + W / T; x++) { if (y < 0 || y >= s) continue; const X = ((x % s) + s) % s, key = z + '/' + X + '/' + y; let i = got.get(key); if (!i) { i = new Image(); i.onload = () => draw(true); i.src = LAYERS.topo.url!(z, X, y); got.set(key, i); if (got.size > 400) got.delete(got.keys().next().value!); } if (i.complete && i.naturalWidth) g.drawImage(i, (x - x0) * T, (y - y0) * T, T + .5, T + .5); }
    g.save(); g.translate(W / 2, H / 2); g.rotate(-c.ctl.yaw); g.fillStyle = 'rgba(255,107,61,.28)'; g.beginPath(); g.moveTo(0, 0); g.lineTo(-26, -46); g.lineTo(26, -46); g.fill(); g.fillStyle = '#ff6b3d'; g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(-5.5, 6); g.closePath(); g.fill(); g.stroke(); g.restore();
  }
  cv.onclick = e => { const T = 256 * .6, s = 2 ** now[2], [lon, lat] = lonlat((now[0] + e.offsetX / T) / s, (now[1] + e.offsetY / T) / s), p = c.view.frameW.geo(c.view.cam.position); c.ctl.travel(lon, lat, p[2], c.ctl.yaw, c.ctl.pitch); };
  return { draw, show: (v: boolean) => { on = v; c.$('minibox').hidden = !v; last = ''; draw(); } };
}
