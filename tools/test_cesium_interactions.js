// Tests of the pure parts of client/src/modules/cesium-interactions.js:
// key -> flag mapping, which flags key-up leaves alone, fly speed from height,
// wheel multiplier clamp, and the 1.15 wheel step.
//
//   node tools/test_cesium_interactions.js
'use strict';
const path = require('path');
const M = require(path.join(__dirname, '..', 'client', 'src', 'modules', 'cesium-interactions.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 600) : '')); } };
const kc = ch => ch.charCodeAt(0);

// key -> flag
const MAP = { W: 'moveForward', S: 'moveBackward', E: 'moveUp', Q: 'moveDown', D: 'moveRight', A: 'moveLeft',
  F: 'Fly', T: 'TouchFly', H: 'hideCesium', L: 'showlidar', '0': 'removePC', '1': 'toggleOther', '2': 'toggleGround',
  '3': 'toggleVeg', '4': 'toggleLowNoise', '5': 'toggleAll', Z: 'pointS', X: 'pointM', C: 'pointL', V: 'measureDepth',
  R: 'route', B: 'routePoint', I: 'displayCave', O: 'showOpenTopo',
  N: 'cycleCompassStyle', M: 'toggleMiniMap' };
for (const [k, f] of Object.entries(MAP)) ok('key ' + k, M.getFlagForKeyCode(kc(k)) === f, M.getFlagForKeyCode(kc(k)));
ok('unmapped key', M.getFlagForKeyCode(kc('G')) === undefined);
ok('K (TestExport.kmz) and P (a flag nothing read) are gone', M.getFlagForKeyCode(kc('K')) === undefined && M.getFlagForKeyCode(kc('P')) === undefined);
ok('arrow key unmapped', M.getFlagForKeyCode(37) === undefined);

// held vs latched
for (const f of ['moveForward', 'moveBackward', 'moveUp', 'moveDown', 'moveLeft', 'moveRight', 'pointS', 'pointM', 'pointL', 'route', 'routePoint'])
  ok('held ' + f, !M.isLatchedFlag(f));
for (const f of ['Fly', 'TouchFly', 'hideCesium', 'showlidar', 'removePC', 'toggleOther', 'toggleGround', 'toggleVeg', 'toggleLowNoise',
  'toggleAll', 'displayCave', 'showOpenTopo', 'cycleCompassStyle', 'measureDepth', 'toggleMiniMap'])
  ok('latched ' + f, M.isLatchedFlag(f));

// fly speed: ~20 m/s at 20 m height and x1; floor 2; cap 20000
ok('speed at 20 m', M.flySpeedMps(20) === 12.5, M.flySpeedMps(20));
ok('speed at 0 m', M.flySpeedMps(0) === 10);
ok('speed floor', M.flySpeedMps(-100) === 2);
ok('speed cap', M.flySpeedMps(1e9) === 20000);
ok('speed grows with height', M.flySpeedMps(1000) === 135);

// the detailed ground sample for fly speed: kept 200 m near the ground, further when high up
ok('keep 200 m near the ground', M.flyGroundKeepM(20) === 200 && M.flyGroundKeepM(-50) === 200 && M.flyGroundKeepM(NaN) === 200);
ok('keep the height above ground when high', M.flyGroundKeepM(1500) === 1500);
ok('refresh: not before 30 m', !M.flyGroundRefreshDue(5000, 29));
ok('refresh: after 1 s and 30 m', M.flyGroundRefreshDue(1000, 30) && !M.flyGroundRefreshDue(999, 30));
ok('refresh: fast flight at once after 100 m', M.flyGroundRefreshDue(100, 100));
// a fast flight (600 m/s, 300 ms per fetch) never runs past the kept sample
{ let since = 0, dist = 0, stale = 0; for (let t = 0; t < 20000; t += 16) { dist += 600 * 0.016; since += 16; if (dist > M.flyGroundKeepM(1500)) stale++; if (M.flyGroundRefreshDue(since, dist) && since >= 300) { dist = 0; since = 0; } } ok('600 m/s at 1500 m: never stale', stale === 0, stale); }

// eased speed
ok('ease: first frame takes the target', M.smoothFlySpeed(null, 50, 0.016) === 50 && M.smoothFlySpeed(10, 50, 0) === 50);
const e1 = M.smoothFlySpeed(10, 50, 0.016);
ok('ease: one frame moves a little toward the target', e1 > 10 && e1 < 14, e1);
let e = 10; for (let i = 0; i < 60; i++) e = M.smoothFlySpeed(e, 50, 1 / 60);
ok('ease: about there after a second', Math.abs(e - 50) < 1, e);
let a = 10, b = 10; for (let i = 0; i < 30; i++) a = M.smoothFlySpeed(a, 50, 1 / 60); for (let i = 0; i < 15; i++) b = M.smoothFlySpeed(b, 50, 1 / 30);
ok('ease: same over the same time at any frame rate', Math.abs(a - b) < 1e-9, [a, b]);

// multiplier clamp
ok('clamp low', M.clampFlyMult(0.001) === M.FLY_MULT_MIN && M.FLY_MULT_MIN === 0.1);
ok('clamp high', M.clampFlyMult(1e6) === M.FLY_MULT_MAX && M.FLY_MULT_MAX === 64);
ok('clamp inside', M.clampFlyMult(3) === 3);
ok('clamp NaN -> 1', M.clampFlyMult(NaN) === 1 && M.clampFlyMult(undefined) === 1);
let m = 1; for (let i = 0; i < 100; i++) m = M.clampFlyMult(m * 1.15);
ok('wheel up saturates', m === 64);
for (let i = 0; i < 100; i++) m = M.clampFlyMult(m / 1.15);
ok('wheel down saturates', m === 0.1);

// The name box for X, C and R (askPointName): Cancel → null (no point), a name → the name
(async () => {
  const dlg = answer => ({ _pjApi: { dialog: async o => (ok('dialog: title, preview selected, Cancel and Add', o.title === 'Name' && o.input.value === 'P 1' && o.input.select === true && o.buttons.map(b => b.label).join() === 'Cancel,Add'), answer) } });
  ok('FLEX dialog, Add: the name', await M.askPointName('Name', 'P 1', dlg({ button: 'ok', value: 'Owl Hollow Cave pit' })) === 'Owl Hollow Cave pit');
  ok('FLEX dialog, Cancel / Esc: null', await M.askPointName('Name', 'P 1', dlg(null)) === null);
  ok('browser prompt, Cancel: null (not "null")', await M.askPointName('Name', 'P 1', { prompt: () => null }) === null);
  ok('browser prompt, OK: the name', await M.askPointName('Name', 'P 1', { prompt: () => 'A' }) === 'A');
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
