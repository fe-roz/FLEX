// veg_migrate.js — the vegetation sets kept with the old "Vegetation shapes" panel's Keep button become processed areas.
//
// The old panel (🔬 Analyze → Vegetation shapes, veg_api.js) built trees and brush for a drawn area and could keep a
// result in user_files/veg/<id>/ (meta.json, veg.json, shapes.bin, ground.bin, preview.png, params.json). Process makes
// trees and brush for a saved area now, so that panel and its server routes are gone. Nothing that was kept is lost:
// at start the server turns each kept set into a processed area (user_files/areas/<newId>/, areas_api.js's layout) with
// its result under veg/, listed under Process → "Earlier areas (no project)", where "Move into this project" makes it
// a project area. The kept folder itself is never deleted: a `migrated.json` beside its files names the area, so the
// move runs once per set.
//
//   migrate({ savedRoot, areasRoot, log }) → [{ from, area, name }]   (the sets moved this time)
//
// The area's outline is the one the set was built for (params.json `area`); a set without one gets the rectangle of its
// veg.json bbox. A set that cannot be read is left where it is and named in the log.
'use strict';
const fs = require('fs');
const path = require('path');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FILES = ['veg.json', 'shapes.bin', 'shell.bin', 'ground.bin', 'preview.png'];
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const num = v => typeof v === 'number' && Number.isFinite(v);
const lonlat = p => Array.isArray(p) && p.length >= 2 && num(+p[0]) && num(+p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

function ringKm2(ring) {
  const lat0 = ring.reduce((a, p) => a + p[1], 0) / ring.length, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  let s = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; s += p[0] * kx * q[1] * ky - q[0] * kx * p[1] * ky; });
  return Math.abs(s) / 2 / 1e6;
}
/** The outline a set was built for: params.area, else veg.json's bbox (local metres around its origin). Closed, or null. */
function ringOf(params, veg) {
  let r = params && Array.isArray(params.area) ? params.area.filter(lonlat).map(p => [+p[0], +p[1]]) : [];
  if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  if (r.length < 3 && veg && veg.origin && Array.isArray(veg.bbox) && veg.bbox.length === 4) {
    const o = veg.origin, kx = 111320 * Math.cos(o.lat * Math.PI / 180), ky = 110540, [x0, y0, x1, y1] = veg.bbox;
    const ll = (x, y) => [o.lon + x / kx, o.lat + y / ky];
    r = [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1)];
  }
  if (r.length < 3 || !(ringKm2(r) > 0)) return null;
  return r.concat([r[0]]);
}
const urls = src => [src && src.ept].concat(src && Array.isArray(src.ept_also) ? src.ept_also : [])
  .filter(u => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 2000).slice(0, 6);
function dirBytes(d) {
  let n = 0;
  try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); n += e.isDirectory() ? dirBytes(f) : fs.statSync(f).size; } } catch (_) {}
  return n;
}

function migrate({ savedRoot, areasRoot, log }) {
  const say = log || (() => {});
  const moved = [];
  let names = [];
  try { names = fs.readdirSync(savedRoot).filter(n => ID_RE.test(n)); } catch (_) { return moved; }
  for (const id of names) {
    const dir = path.join(savedRoot, id);
    try {
      if (!fs.statSync(dir).isDirectory() || fs.existsSync(path.join(dir, 'migrated.json'))) continue;
      const meta = readJson(path.join(dir, 'meta.json')) || {}, veg = readJson(path.join(dir, 'veg.json'));
      if (!veg) { say(`[veg] ${id}: no veg.json, left where it is`); continue; }
      const params = readJson(path.join(dir, 'params.json')) || (veg.params || {});
      const ring = ringOf(params, veg);
      const ownRing = !!(params && Array.isArray(params.area) && params.area.length >= 3);   // the outline it was built for, not its bbox
      if (!ring) { say(`[veg] ${id}: no outline to make an area from, left where it is`); continue; }
      const areaId = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const adir = path.join(areasRoot, areaId), vdir = path.join(adir, 'veg');
      fs.mkdirSync(vdir, { recursive: true });
      for (const f of FILES) { try { fs.copyFileSync(path.join(dir, f), path.join(vdir, f)); } catch (_) {} }
      const sh = veg.shapes || {}, detail = ['low', 'medium', 'high'].includes(params.detail) ? params.detail : 'medium';
      const date = typeof meta.date === 'string' && meta.date ? meta.date : new Date().toISOString();
      const name = String(meta.name || 'Vegetation shapes').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || 'Vegetation shapes';
      const lidar = urls(params.source);
      const area = {
        id: areaId, name, ring, km2: Math.round(ringKm2(ring.slice(0, -1)) * 1000) / 1000,
        project: '',                                  // an earlier area: "Move into this project" puts it in a project
        created: date, updated: new Date().toISOString(), lidar,
        movedFrom: { kind: 'vegetation set', id, project: meta.project || '' },
        results: { veg: { coarse: detail === 'low', detail, summary: { trees: sh.trees || 0, brush: sh.brush || 0 }, date, lidar, bytes: dirBytes(vdir),
          ...(ownRing ? { ringKey: ring.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(';') } : {}),      // as areas_api.js stamps it (reuse())
          notes: ['Kept with the old Vegetation shapes panel; moved here when that panel went.'] } },
      };
      fs.writeFileSync(path.join(adir, 'area.json'), JSON.stringify(area, null, 1));
      fs.writeFileSync(path.join(dir, 'migrated.json'), JSON.stringify({ area: areaId, date: new Date().toISOString() }));
      moved.push({ from: id, area: areaId, name });
      say(`[veg] kept set "${name}" (${id}) is now the processed area ${areaId}`);
    } catch (e) { say(`[veg] ${id}: ${e.message || e}`); }
  }
  return moved;
}

module.exports = { migrate, ringOf };
