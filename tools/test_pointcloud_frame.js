// Tests of client/src/modules/pointcloud-frame.js: several point clouds at once, in different
// projections, each with its own height fix and shift. Made-up places and clouds only.
//
//   node tools/test_pointcloud_frame.js
'use strict';
const path = require('path');
const F = require(path.join(__dirname, '..', 'client', 'src', 'modules', 'pointcloud-frame.js'));
const proj4 = (() => {      // the browser build FLEX uses, as the page loads it (no wkt-parser in Node)
  const vm = require('vm'), fs = require('fs'), ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'PotreeCopied', 'libs', 'proj4', 'proj4.js'), 'utf8'), ctx);
  return ctx.proj4;
})();

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 600) : '')); } };
const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;

const UTM14 = '+proj=utm +zone=14 +datum=WGS84 +units=m +no_defs';
const UTM13 = '+proj=utm +zone=13 +datum=WGS84 +units=m +no_defs';
const MERC_WKT = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84"],AUTHORITY["EPSG","3857"]]';
const LON = -99.5, LAT = 40.25;      // a made-up spot

// ── pure parts ───────────────────────────────────────────────────────────────
{
  ok('mercator: null, EPSG:3857, WKT', F.isMercator(null) && F.isMercator('EPSG:3857') && F.isMercator(MERC_WKT));
  ok('not mercator: UTM', !F.isMercator(UTM14));
  ok('sceneDef', F.sceneDef(null) === 'EPSG:3857' && F.sceneDef(MERC_WKT) === 'EPSG:3857' && F.sceneDef(UTM14) === UTM14);
  ok('pick: mercator wins, else first', F.pickSceneDef([UTM14, null]) === 'EPSG:3857' && F.pickSceneDef([UTM14, UTM13]) === UTM14 && F.pickSceneDef([]) === null);
  ok('stretch', near(F.stretchAt(true, 60), 2) && F.stretchAt(false, 60) === 1);
  const fit = F.linearFit(([x, y]) => [2 * x + 3 * y + 5, -x + 4 * y - 7], 100, 200);
  ok('linear fit of a linear map is exact', [2, 3, -1, 4, 5, -7].every((v, i) => near(fit[i], v, 1e-9)), fit);
  ok('matrix identity', F.frameMatrix().join() === '1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1');
  const m = F.frameMatrix({ aff: [1, 0, 0, 1, 10, 20], zs: 2, hs: 3, dz: -32, e: 1, n: 2, u: 4 });
  ok('matrix: fit + shift, z scale + height', m[3] === 13 && m[7] === 26 && m[10] === 2 && m[11] === 2 * (-32 + 4), m);
  ok('clamp', F.clampToBox(-5, 50, { min: { x: 0, y: 0 }, max: { x: 10, y: 10 } }).join() === '0,10');
  ok('projName', F.projName(null) === 'Web Mercator' && F.projName(UTM14) === 'UTM 14' && F.projName('PROJCS["NAD83 / UTM zone 14N",x]') === 'UTM 14N');
}
// ── which height fix ─────────────────────────────────────────────────────────
{
  const vm = { usgsRef: true, usgsRefAuto: true, egm96: false };
  ok('auto: per cloud from its own projection', F.resolveFix('auto', 'on', vm) === 'usgs' && F.resolveFix('auto', 'off', vm) === 'default');
  ok('auto, manual switch: the switch for all', F.resolveFix('auto', 'off', { usgsRef: true, usgsRefAuto: false }) === 'usgs' &&
     F.resolveFix('auto', 'on', { usgsRef: false, usgsRefAuto: false }) === 'default');
  ok('auto, egm96 on', F.resolveFix('auto', 'off', { egm96: true }) === 'egm96');
  ok('chosen by hand wins', F.resolveFix('none', 'on', vm) === 'none' && F.resolveFix('egm96', 'on', vm) === 'egm96');
  ok('dz', F.fixDz('usgs') === -32 && F.fixDz('default') === -32 * 0.766 && F.fixDz('none') === 0 && F.fixDz('egm96', 1, 2, (a, b) => a + b) === 3);
}

// ── the frame, with fake clouds ──────────────────────────────────────────────
function cloud(name, projection, cx, cy, half = 2000) {
  return {
    name, projection, _pcUrl: 'http://example.invalid/' + name + '/ept.json',
    boundingBox: { min: { x: cx - half, y: cy - half, z: 0 }, max: { x: cx + half, y: cy + half, z: 100 } },
    matrix: { el: null, set(...a) { this.el = a; } },
  };
}
const world = (pc, x, y, z = 0) => { const e = pc.matrix.el; return [e[0] * x + e[1] * y + e[3], e[4] * x + e[5] * y + e[7], e[10] * z + e[11]]; };
function memStore() { const d = {}; return { getItem: k => d[k] || null, setItem: (k, v) => { d[k] = v; } }; }

global.window = {};
{
  const [mx, my] = proj4('WGS84', 'EPSG:3857').forward([LON, LAT]);
  const [ux, uy] = proj4('WGS84', UTM14).forward([LON + 0.01, LAT + 0.01]);
  const scene = [];
  let changes = 0;
  const vm = { usgsRef: true, usgsRefAuto: true, egm96: false };
  const fr = F.createPcFrame({ proj4, viewModel: vm, meanSeaLevel: () => -30, getClouds: () => scene, onFrameChange: () => changes++, storage: memStore() });

  // A local copy in UTM first: the scene is in UTM, drawn exactly, no stretch.
  const local = cloud('local-copy', UTM14, ux, uy); local._usgsKind = 'off';
  scene.push(local); fr.added(local);
  ok('first cloud sets the frame', fr.def() === UTM14 && !fr.merc() && local._pcAff === null);
  ok('local: exact, old default height', near(world(local, ux, uy)[0], ux) && near(world(local, ux, uy, 100)[2], 100 - 32 * 0.766, 1e-9), world(local, ux, uy, 100));

  // A USGS cloud in Web Mercator: the frame switches to it, the local copy is fitted to it.
  const usgs = cloud('usgs-tile', null, mx, my, 50000); usgs._usgsKind = 'on';
  scene.push(usgs); fr.added(usgs);
  ok('mercator cloud takes the frame', fr.def() === 'EPSG:3857' && fr.merc() && changes === 1);
  ok('usgs: exact, USGS fix with stretch', usgs._pcAff === null && near(world(usgs, mx, my)[0], mx) &&
     near(world(usgs, mx, my, 100)[2], F.stretchAt(true, usgs._pcLat) * (100 - 32), 1e-6));
  ok('window.toScene is the frame', near(window.toScene.forward([LON, LAT])[0], mx, 1e-6));
  ok('local is fitted', Array.isArray(local._pcAff));
  // A point of the local cloud lands where the true reprojection puts it (near its fit point).
  const truth = proj4(UTM14, 'EPSG:3857').forward([ux + 300, uy - 200]);
  const got = world(local, ux + 300, uy - 200);
  ok('local point within 5 cm near the fit', Math.hypot(got[0] - truth[0], got[1] - truth[1]) < 0.05 * F.stretchAt(true, LAT), { got, truth });
  ok('local keeps its own height fix (old default, stretched)', near(world(local, ux, uy, 100)[2], F.stretchAt(true, local._pcLat) * (100 - 32 * 0.766), 1e-6));

  // Moving the camera to a corner of the local cloud fits it there.
  const cornerLL = proj4(UTM14, 'WGS84').forward([ux + 1900, uy + 1900]);
  fr.tick(cornerLL[0], cornerLL[1]);
  const t2 = proj4(UTM14, 'EPSG:3857').forward([ux + 1900, uy + 1900]), g2 = world(local, ux + 1900, uy + 1900);
  ok('tick fits again where the camera looks', Math.hypot(g2[0] - t2[0], g2[1] - t2[1]) < 0.01, { g2, t2 });
  const far = proj4(UTM14, 'WGS84').forward([ux + 90000, uy]);
  fr.tick(far[0], far[1]);
  ok('tick clamps to the cloud', local._pcFitAt[0] === ux + 2000);

  // Its own fix: a shift and a height choice, remembered by its link.
  fr.setFix(local, { h: 'none', e: 2, u: -1 });
  const st = F.stretchAt(true, local._pcLat);
  const before = proj4(UTM14, 'EPSG:3857').forward([ux + 2000, uy]);
  const sh = world(local, ux + 2000, uy, 100);
  ok('shift east in metres (scene units = m x stretch)', near(sh[0] - before[0], 2 * st, 0.02), [sh[0] - before[0], 2 * st]);
  ok('height none + up shift', near(sh[2], st * (100 - 1), 1e-6), sh[2]);
  ok('describe', fr.describe(local).mode === 'none' && fr.describe(local).fitted && fr.describe(local).proj === 'UTM 14');
  fr.setFix(local, { h: 'auto', e: 0, n: 0, u: 0 });
  ok('reset = auto, no shift', fr.fixOf(local).h === 'auto' && fr.fixOf(local).e === 0);

  // The USGS switch off by hand: no stretch, every cloud the same fix.
  vm.usgsRef = false; vm.usgsRefAuto = false; fr.applyAll();
  ok('both off: scale 1, old default for all', usgs.matrix.el[10] === 1 && near(usgs.matrix.el[11], -32 * 0.766) && local.matrix.el[10] === 1);

  // Everything removed: the next cloud chooses again.
  scene.length = 0; fr.removed();
  const other = cloud('other', UTM13, 500000, 4400000); other._usgsKind = 'off';
  scene.push(other); fr.added(other);
  ok('empty scene: next cloud sets the frame', fr.def() === UTM13 && other._pcAff === null);
}
{ // two clouds in the frame's projection: both exact, no frame change
  const scene = []; let changes = 0;
  const fr = F.createPcFrame({ proj4, viewModel: { usgsRef: true, egm96: false }, meanSeaLevel: () => 0, getClouds: () => scene, onFrameChange: () => changes++, storage: memStore() });
  const a = cloud('a', null, 0, 5e6), b = cloud('b', MERC_WKT, 1000, 5e6);
  scene.push(a); fr.added(a); scene.push(b); fr.added(b);
  ok('same projection: exact, no switch', a._pcAff === null && b._pcAff === null && changes === 0 && fr.def() === 'EPSG:3857');
}
{ // fixes persist in storage
  const s = memStore(), scene = [];
  const mk = () => F.createPcFrame({ proj4, viewModel: { usgsRef: false, egm96: false }, meanSeaLevel: () => 0, getClouds: () => scene, storage: s });
  const a = cloud('a', UTM14, 500000, 4400000);
  scene.push(a); const f1 = mk(); f1.added(a); f1.setFix(a, { u: 3 });
  ok('fix remembered by link', mk().fixOf(a).u === 3);
}

{ // heightShift: where a height of the LiDAR is drawn at a spot, as the cloud there is
  const vm = { usgsRef: true, usgsRefAuto: true, egm96: false }, scene = [];
  const fr = F.createPcFrame({ proj4, viewModel: vm, meanSeaLevel: () => -27, getClouds: () => scene, storage: memStore() });
  ok('no cloud: the shift one would get', fr.heightShift(LON, LAT).dz === -32 && fr.heightShift(LON, LAT).cloud === null);
  const [ux, uy] = proj4('WGS84', UTM14).forward([LON, LAT]), c = cloud('c', UTM14, ux, uy); c._usgsKind = 'off'; c.visible = true;
  const k0 = fr.heightKey(); scene.push(c); fr.added(c);
  const s = fr.heightShift(LON, LAT);
  ok('the cloud there: as it is drawn', s.cloud === c && near(world(c, ux, uy, 100)[2], 100 + s.dz, 1e-9), s);
  ok('away from it: not its shift', fr.heightShift(LON + 1, LAT).cloud === null);
  const k1 = fr.heightKey(); fr.setFix(c, { h: 'egm96', u: 2, e: 3 });
  ok('its own fix and shift by hand', fr.heightShift(LON, LAT).dz === -25 && fr.heightShift(LON, LAT).e === 3 && k0 !== k1 && fr.heightKey() !== k1);
  c.visible = false; ok('hidden: not used', fr.heightShift(LON, LAT).cloud === null);
}

{ // a UTM code proj4 doesn't know: defined from the ept.json WKT
  const WKT = 'COMPD_CS["NAD83(HARN) / UTM zone 14N + NAVD88 height",PROJCS["NAD83(HARN) / UTM zone 14N",GEOGCS["NAD83(HARN)",DATUM["NAD83_High_Accuracy_Reference_Network",SPHEROID["GRS 1980",6378137,298.257222101]],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],UNIT["metre",1],AUTHORITY["EPSG","3744"]],VERT_CS["NAVD88 height",VERT_DATUM["North American Vertical Datum 1988",2005],UNIT["metre",1]]]';
  ok('utm def from WKT', F.utmDefFromWkt(WKT) === '+proj=utm +zone=14 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs', F.utmDefFromWkt(WKT));
  ok('south + feet + WGS84', F.utmDefFromWkt('PROJCS["WGS 84 / UTM zone 33S",GEOGCS["WGS 84"],UNIT["US survey foot",0.3048006096]]') === '+proj=utm +zone=33 +south +datum=WGS84 +units=us-ft +no_defs');
  ok('not UTM: null', F.utmDefFromWkt('PROJCS["NAD83 / Some State Plane",x]') === null && F.utmDefFromWkt('') === null);
  const p = (() => { const vm = require('vm'), fs = require('fs'), ctx = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'PotreeCopied', 'libs', 'proj4', 'proj4.js'), 'utf8'), ctx); return ctx.proj4; })();
  let known = true; try { p('EPSG:3744'); } catch (_) { known = false; }
  const d = F.registerEptSrs(p, { authority: 'EPSG', horizontal: '3744', wkt: WKT });
  let works = false; try { p('EPSG:3744', 'WGS84').forward([500000, 4400000]); works = true; } catch (_) {}
  ok('registered: EPSG:3744 now converts', !known && !!d && works, { known, d });
  const ll = p('EPSG:3744', 'WGS84').forward([500000, 4400000]);
  ok('zone 14 central meridian', Math.abs(ll[0] + 99) < 1e-6, ll);
  ok('known code untouched', F.registerEptSrs(p, { authority: 'EPSG', horizontal: '3857', wkt: WKT }) === null);
}

console.log(`pointcloud-frame: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
