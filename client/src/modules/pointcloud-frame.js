// Several point clouds at once, each in its own projection, each with its own fix.
//
// Potree draws every cloud with one camera, in one set of scene coordinates. Before this, the
// scene coordinates were the projection of whichever cloud loaded LAST (window.toScene was
// overwritten on every load), so loading a local copy in UTM after a USGS cloud in Web Mercator
// moved the camera into UTM numbers and the USGS cloud fell thousands of kilometres off screen.
//
// Now the scene has one projection, "the scene frame", chosen once:
//   - Web Mercator if any loaded cloud is in it (the USGS EPT clouds: big, best drawn exactly),
//   - else the projection of the first cloud loaded.
// A cloud in the scene frame is drawn exactly as before. A cloud in another projection gets a
// linear fit (its native x/y -> scene x/y) worked out at the point of the cloud nearest the camera
// target, and fitted again as the camera moves (tick), so it is exact where you look.
//
// Each cloud also has its own fix, remembered on this computer by its link:
//   heights: auto (the LiDAR panel's switches, with the USGS fix decided from THIS cloud's
//            projection), usgs (-32 m), egm96 (geoid lookup), default (-32 x 0.766 m, the old
//            "both off"), none (heights as in the file)
//   e, n, u: a shift east / north / up in metres, to line a cloud up by hand.
//
// Z scale and the camera: as before, with the USGS fix or EGM96 switched on the camera height and
// the clouds' heights are scaled by the scene's horizontal stretch (1 / cos latitude in Web
// Mercator, 1 in UTM and other true-scale projections), so heights match the stretched ground.
//
// Pure exports are node-testable; createPcFrame takes proj4 / meanSeaLevel / the cloud list.

const MERC_RE = /\b(3857|900913|102100|102113)\b|pseudo[- ]?mercator|popular visuali[sz]ation|web mercator/i;

/** True for Web Mercator (or no projection, which FLEX has always taken as Web Mercator). */
export function isMercator(proj) {
  if (proj === null || proj === undefined) return true;
  const s = typeof proj === 'string' ? proj : (() => { try { return JSON.stringify(proj); } catch (_) { return ''; } })();
  if (!s.trim()) return true;
  if (MERC_RE.test(s)) return true;
  return /\+proj=merc\b/i.test(s) && /\+a=6378137\b/.test(s) && /\+b=6378137\b/.test(s);
}

/** The proj4 definition the scene uses for a cloud's projection. */
export function sceneDef(proj) {
  return isMercator(proj) ? 'EPSG:3857' : String(proj);
}

/** Same scene frame (both Web Mercator, or the same definition). */
export function sameFrame(proj, def) {
  return sceneDef(proj) === def;
}

/** The frame for a set of cloud projections: Web Mercator if any is, else the first. null if none. */
export function pickSceneDef(projs) {
  if (!projs || !projs.length) return null;
  return projs.some(isMercator) ? 'EPSG:3857' : sceneDef(projs[0]);
}

/** Scene units per metre on the ground: 1 / cos(lat) in Web Mercator, 1 otherwise. */
export function stretchAt(merc, latDeg) {
  return merc ? 1 / Math.cos((latDeg || 0) * Math.PI / 180) : 1;
}

/** Linear fit of f([x, y]) -> [X, Y] at (x0, y0): [a, b, c, d, tx, ty] with X = a x + b y + tx, Y = c x + d y + ty. */
export function linearFit(f, x0, y0, h = 10) {
  const p = f([x0, y0]), px = f([x0 + h, y0]), py = f([x0, y0 + h]);
  const a = (px[0] - p[0]) / h, c = (px[1] - p[1]) / h;
  const b = (py[0] - p[0]) / h, d = (py[1] - p[1]) / h;
  return [a, b, c, d, p[0] - a * x0 - b * y0, p[1] - c * x0 - d * y0];
}

export const FIX_MODES = ['auto', 'usgs', 'egm96', 'default', 'none'];
export const FIX_LABELS = {
  auto: 'Auto', usgs: 'USGS (−32 m)', egm96: 'EGM96 geoid', default: 'Old default (−24.5 m)', none: 'As in the file',
};

/** Which height fix a cloud gets. kind = the cloud's classifyProjection ('on' / 'off'). */
export function resolveFix(h, kind, vm) {
  if (h && h !== 'auto' && FIX_MODES.includes(h)) return h;
  if (vm.egm96) return 'egm96';
  const usgs = vm.usgsRefAuto !== false && kind ? kind === 'on' : !!vm.usgsRef;
  return usgs ? 'usgs' : 'default';
}

/** The height shift of a fix, in metres (before the Z scale). */
export function fixDz(mode, lat, lon, meanSeaLevel) {
  if (mode === 'egm96') return meanSeaLevel ? meanSeaLevel(lat, lon) : 0;
  if (mode === 'usgs') return -32;
  if (mode === 'default') return -32 * 0.766;
  return 0;
}

/** The 4x4 (row-major) matrix: horizontal fit + shift, Z scale + height shift. */
export function frameMatrix({ aff = null, zs = 1, hs = 1, dz = 0, e = 0, n = 0, u = 0 } = {}) {
  const [a, b, c, d, tx, ty] = aff || [1, 0, 0, 1, 0, 0];
  return [a, b, 0, tx + (e || 0) * hs,
          c, d, 0, ty + (n || 0) * hs,
          0, 0, zs, zs * (dz + (u || 0)),
          0, 0, 0, 1];
}

/** Clamp a point into a box {min:{x,y}, max:{x,y}}. */
export function clampToBox(x, y, bb) {
  if (!bb || !bb.min || !bb.max) return [x, y];
  return [Math.min(Math.max(x, bb.min.x), bb.max.x), Math.min(Math.max(y, bb.min.y), bb.max.y)];
}

/** A short name for a projection, for the cloud's fix panel. */
export function projName(proj) {
  if (isMercator(proj)) return 'Web Mercator';
  const s = String(proj);
  let m = s.match(/UTM zone (\d+\s*[NS]?)/i) || s.match(/\+zone=(\d+)/i);
  if (m) return 'UTM ' + m[1].replace(/\s+/g, '');
  m = s.match(/PROJCS\["([^"]+)"/i) || s.match(/PROJCRS\["([^"]+)"/i);
  if (m) return m[1];
  m = s.match(/EPSG:\d+/i);
  return m ? m[0] : 'its own projection';
}

const STORE_KEY = 'flex.pcFix';
const MOVE_REFIT = 100;     // native units the camera target moves before a fitted cloud is fitted again

export function createPcFrame({ proj4, viewModel, meanSeaLevel, getClouds, onFrameChange, storage } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  let def = null, toScene = null;
  let fixes = {};
  try { fixes = JSON.parse((store && store.getItem(STORE_KEY)) || '{}') || {}; } catch (_) { fixes = {}; }

  const clouds = () => (getClouds && getClouds()) || [];
  const keyOf = pc => pc._pcUrl || pc.name || '';
  const merc = () => def === 'EPSG:3857';

  function setFrame(d) {
    def = d;
    toScene = d ? proj4('WGS84', d) : null;
    if (typeof window !== 'undefined' && toScene) {
      window.toScene = toScene;                    // the camera sync (render-loop.js)
      window.toMap = proj4(d, 'WGS84');
    }
  }

  function nativeConv(pc) {
    if (!pc._pcToLL) {
      try { pc._pcToLL = proj4(pc.projection || 'EPSG:3857', 'WGS84'); } catch (_) { pc._pcToLL = null; }
    }
    return pc._pcToLL;
  }

  function fit(pc, x, y) {
    const conv = nativeConv(pc);
    if (!conv || !toScene || sameFrame(pc.projection, def)) { pc._pcAff = null; return; }
    pc._pcFitAt = [x, y];
    pc._pcAff = linearFit(q => toScene.forward(conv.forward(q)), x, y);
  }

  function fixOf(pc) { return Object.assign({ h: 'auto', e: 0, n: 0, u: 0 }, fixes[keyOf(pc)] || {}); }

  function apply(pc) {
    if (!pc || !pc.matrix) return;
    const lat = pc._pcLat || 0, lon = pc._pcLon || 0, m = merc();
    const f = fixOf(pc);
    const mode = resolveFix(f.h, pc._usgsKind, viewModel);
    const st = stretchAt(m, lat);
    pc._pcZscale = st;                                         // cave-depth.js reads it when the fixes scale
    const zs = (viewModel.usgsRef || viewModel.egm96) ? st : 1;
    pc._pcFixMode = mode;
    pc.matrix.set(...frameMatrix({ aff: pc._pcAff, zs, hs: st, dz: fixDz(mode, lat, lon, meanSeaLevel), e: f.e, n: f.n, u: f.u }));
    if (pc.updateMatrixWorld) pc.updateMatrixWorld(true);
  }

  function applyAll() { clouds().forEach(apply); }

  function centre(pc) {
    const bb = pc.boundingBox;
    return bb ? [(bb.max.x + bb.min.x) / 2, (bb.max.y + bb.min.y) / 2] : [0, 0];
  }

  /** A cloud has just been added to the scene (Potree.loadPointCloud's callback). */
  function added(pc) {
    const conv = nativeConv(pc);
    const [cx, cy] = centre(pc);
    if (conv) { const ll = conv.forward([cx, cy]); pc._pcLon = ll[0]; pc._pcLat = ll[1]; }
    const want = pickSceneDef(clouds().map(p => p.projection));
    const others = clouds().filter(p => p !== pc).length;
    if (!def || (want && want !== def && isMercator(pc.projection))) {
      setFrame(want || sceneDef(pc.projection));
      clouds().forEach(p => { const [x, y] = p._pcFitAt || centre(p); fit(p, x, y); });
      applyAll();
      if (others && onFrameChange) onFrameChange();
    } else {
      fit(pc, cx, cy);
      apply(pc);
    }
  }

  /** Every cloud is gone: the next one chooses the frame again. */
  function removed() { if (!clouds().length) def = null; }

  /** The camera target (degrees): fit again the fitted clouds it moved over. */
  function tick(lon, lat) {
    if (!toScene) return;
    for (const pc of clouds()) {
      if (!pc._pcAff) continue;
      const conv = nativeConv(pc); if (!conv) continue;
      let q; try { q = conv.inverse([lon, lat]); } catch (_) { continue; }
      if (!isFinite(q[0]) || !isFinite(q[1])) continue;
      const [x, y] = clampToBox(q[0], q[1], pc.boundingBox);
      const at = pc._pcFitAt || [Infinity, Infinity];
      if (Math.hypot(x - at[0], y - at[1]) < MOVE_REFIT) continue;
      fit(pc, x, y);
      apply(pc);
    }
  }

  function setFix(pc, patch) {
    const k = keyOf(pc); if (!k) return;
    const f = Object.assign(fixOf(pc), patch || {});
    const plain = f.h === 'auto' && !+f.e && !+f.n && !+f.u;
    if (plain) delete fixes[k]; else fixes[k] = { h: f.h, e: +f.e || 0, n: +f.n || 0, u: +f.u || 0 };
    try { store && store.setItem(STORE_KEY, JSON.stringify(fixes)); } catch (_) {}
    apply(pc);
  }

  function describe(pc) {
    const f = fixOf(pc);
    return {
      fix: f, mode: resolveFix(f.h, pc._usgsKind, viewModel), auto: resolveFix('auto', pc._usgsKind, viewModel),
      proj: projName(pc.projection), frame: def ? projName(def) : '', fitted: !!pc._pcAff,
    };
  }

  /** How far the cloud drawn at a spot is shifted from the heights in its file, in metres: { dz, e, n, cloud }. A height
   *  taken from the LiDAR (above sea level) plus dz is where the map draws it. With no cloud there: what one would get. */
  function heightShift(lon, lat) {
    for (const pc of clouds()) {
      if (pc.visible === false || !pc.boundingBox) continue;
      const conv = nativeConv(pc); if (!conv) continue;
      let q; try { q = conv.inverse([lon, lat]); } catch (_) { continue; }
      const b = pc.boundingBox;
      if (!(q[0] >= b.min.x && q[0] <= b.max.x && q[1] >= b.min.y && q[1] <= b.max.y)) continue;
      const f = fixOf(pc);
      return { dz: fixDz(resolveFix(f.h, pc._usgsKind, viewModel), pc._pcLat || lat, pc._pcLon || lon, meanSeaLevel) + (+f.u || 0), e: +f.e || 0, n: +f.n || 0, cloud: pc };
    }
    return { dz: fixDz(resolveFix('auto', null, viewModel), lat, lon, meanSeaLevel), e: 0, n: 0, cloud: null };
  }
  /** Changes whenever heightShift could answer differently: clouds, their fixes, the switches. */
  const heightKey = () => resolveFix('auto', null, viewModel) + '|' + clouds().map(pc => { const f = fixOf(pc); return [keyOf(pc), pc.visible !== false, resolveFix(f.h, pc._usgsKind, viewModel), f.e, f.n, f.u].join(); }).join('|');

  return { def: () => def, merc, added, removed, apply, applyAll, tick, fixOf, setFix, describe, heightShift, heightKey };
}

/** A proj4 definition for a UTM projection proj4 doesn't know by code (e.g. NAD83(HARN) / UTM, EPSG:3744),
 *  worked out from its WKT: zone, hemisphere, datum, units. null when the WKT isn't a UTM one. */
export function utmDefFromWkt(wkt) {
  if (!wkt || typeof wkt !== 'string') return null;
  const head = (wkt.match(/(?:PROJCS|PROJCRS)\["([^"]+)"/i) || [])[1] || '';
  const m = head.match(/UTM zone (\d{1,2})\s*([NS])?/i) || wkt.match(/UTM zone (\d{1,2})\s*([NS])?/i);
  if (!m) return null;
  const zone = +m[1];
  if (!(zone >= 1 && zone <= 60)) return null;
  const south = (m[2] || 'N').toUpperCase() === 'S';
  const nad83 = /NAD\s?83|North American Datum 1983|HARN|NSRS|CSRS/i.test(head || wkt);
  // Units of the projected axes: the last UNIT before the AXIS / AUTHORITY of the PROJCS, else metres.
  const proj = wkt.slice(0, (wkt.search(/VERT_?CS|VERTCRS|VERTICALCRS/i) + 1 || wkt.length + 1) - 1);
  const units = /UNIT\["US survey foot"|UNIT\["foot_survey_us"|US_survey_foot/i.test(proj) ? 'us-ft'
    : /UNIT\["(foot|international foot|ft)"/i.test(proj) ? 'ft' : 'm';
  return `+proj=utm +zone=${zone}${south ? ' +south' : ''} ${nad83 ? '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0' : '+datum=WGS84'} +units=${units} +no_defs`;
}

/** Before Potree reads an ept.json: if its EPSG code is unknown to proj4 but its WKT is a UTM one, define
 *  the code, so the cloud gets its real projection instead of none (none = taken as Web Mercator). */
export function registerEptSrs(proj4, srs) {
  if (!proj4 || !srs || !srs.wkt) return null;
  const code = srs.authority && srs.horizontal ? `${srs.authority}:${srs.horizontal}` : null;
  if (code) { try { if (proj4.defs(code)) return null; } catch (_) {} }
  try { proj4(srs.wkt); return null; } catch (_) {}            // proj4 reads the WKT itself
  const def = utmDefFromWkt(srs.wkt);
  if (!def) return null;
  if (code) proj4.defs(code, def);
  return def;
}
