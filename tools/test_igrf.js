// Tests of viewer_build/libs/igrf.js (IGRF-14 declination, 1900-2030) against reference values from the
// independent ppigrf package (Python, MIT) at round places and dates (no survey locations).
//
//   node tools/test_igrf.js
'use strict';
const path = require('path');
const I = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'igrf.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
// [lat, lon, year (1 January), ppigrf's declination, degrees east]
const REF = [[36, -118, 1975, 15.2869], [45, 10, 1950, -3.9065], [-33, 150, 2000, 11.8932], [64, -20, 1900, -33.7575], [40, -105, 2024, 7.7526]];
REF.forEach(([lat, lon, y, d]) => {
  const v = I.declination(lat, lon, 0, y);
  ok(`${lat},${lon} ${y}: ${d}`, v != null && Math.abs(v - d) < 0.005, v);
});
ok('range 1900-2030', I.FIRST === 1900 && I.LAST === 2030, [I.FIRST, I.LAST]);
ok('before 1900: null', I.declination(40, -105, 0, 1899.5) === null);
ok('after 2030: null', I.declination(40, -105, 0, 2030.5) === null);
// Between epochs the coefficients are linear: the value moves smoothly through an epoch.
const a = I.declination(40, -105, 0, 1979.999), b = I.declination(40, -105, 0, 1980.001);
ok('continuous at an epoch', Math.abs(a - b) < 0.001, [a, b]);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
