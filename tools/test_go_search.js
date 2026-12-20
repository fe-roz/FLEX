// Pure parts of client/src/modules/go-search.js (G: one search): matching, ranking, typed coordinates,
// and the menu and key lists it shows.
//
//   node tools/test_go_search.js
'use strict';
const path = require('path');
const G = require(path.join(__dirname, '..', 'client', 'src', 'modules', 'go-search.js'));
const CI = require(path.join(__dirname, '..', 'client', 'src', 'modules', 'cesium-interactions.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 600) : '')); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

{ // normalize, scoreText
  ok('normalize', G.normalize('  Incidence  Ángle! ') === 'incidence angle', G.normalize('  Incidence  Ángle! '));
  ok('empty query matches', G.scoreText('', 'anything') === 1);
  ok('word start', G.scoreText('inc', 'Incidence Angle') > 0);
  ok('every word needed', G.scoreText('inc zebra', 'Incidence Angle') === 0);
  ok('inside a word counts less', G.scoreText('cid', 'Incidence') > 0 && G.scoreText('cid', 'Incidence') < G.scoreText('inc', 'Incidence'));
  ok('exact beats prefix', G.scoreText('caves', 'Caves') > G.scoreText('caves', 'Caves and leads'));
}
{ // searchItems
  const items = [{ label: 'Point cloud look', sub: 'LiDAR' }, { label: 'Point Clouds', sub: 'LiDAR' }, { label: 'Units', sub: 'Settings', words: 'metres feet' }, { label: 'Owl Hollow Cave' }];
  const r = G.searchItems(items, 'point');
  ok('finds both point items', r.length === 2 && r.every(x => /Point/.test(x.label)), r);
  ok('words searched', G.searchItems(items, 'feet')[0].label === 'Units');
  ok('sub searched', G.searchItems(items, 'lidar').length === 2);
  ok('label first', G.searchItems([{ label: 'Other', sub: 'owl' }, { label: 'Owl Hollow Cave' }], 'owl')[0].label === 'Owl Hollow Cave');
  ok('empty query: as given, limited', G.searchItems(items, '', 2).length === 2 && G.searchItems(items, '', 2)[0] === items[0]);
  ok('no match', G.searchItems(items, 'zzz').length === 0);
}
{ // parseCoordinates
  const a = G.parseCoordinates('45.5, -100.25');
  ok('decimal comma', a && a.lat === 45.5 && a.lon === -100.25, a);
  const b = G.parseCoordinates('45.5N 100.25W');
  ok('hemisphere letters', b && b.lat === 45.5 && b.lon === -100.25, b);
  ok('degree signs', !!G.parseCoordinates('45.5° -100.25°'));
  ok('out of range', G.parseCoordinates('95.1, 10.2') === null && G.parseCoordinates('45.1, 190.2') === null);
  ok('two whole numbers are not coordinates', G.parseCoordinates('12 34') === null);
  ok('words are not coordinates', G.parseCoordinates('owl hollow') === null && G.parseCoordinates('') === null);
  // UTM 14T 500000 5000000 is on the zone's central meridian (-99) at about 45.15 N.
  const u = G.parseCoordinates('14T 500000 5000000');
  ok('utm band T is north', u && near(u.lon, -99, 1e-6) && near(u.lat, 45.15, 0.01), u);
  const u2 = G.parseCoordinates('14 500000E 5000000N');
  ok('utm E/N suffixes', u2 && near(u2.lat, u.lat, 1e-9), u2);
  const u3 = G.parseCoordinates('19H 500000 6000000');
  ok('utm band H is south', u3 && u3.lat < 0 && near(u3.lon, -69, 1e-6), u3);
  ok('utm zone range', G.parseCoordinates('61 500000 4000000') === null);
  ok('utm easting range', G.parseCoordinates('11 950000 4000000') === null);
}
{ // the lists
  ok('14 panels incl. dock (Offline maps under Map)', G.PANELS.length === 14 && G.PANELS.filter(p => p.dock).length === 3);
  ok('panels have selectors', G.PANELS.every(p => /^#[\w-]+$/.test(p.sel) && p.name));
  ok('keys listed once', new Set(G.KEYS.map(k => k.key)).size === G.KEYS.length);
  const kz = G.KEYS.find(k => k.key === 'Z');
  ok('Z is at the camera', kz && /at the camera/.test(kz.name), kz);
  ['X', 'C', 'R', 'B'].forEach(k => ok(k + ' is at the camera', /at the camera/.test(G.KEYS.find(x => x.key === k).name)));
  ok('0 asks first', /asks first/.test(G.KEYS.find(k => k.key === '0').name));
  // every single-letter key in the list that the map handles is one cesium-interactions maps, and G is not mapped there
  const single = G.KEYS.filter(k => /^[A-Z0]$/.test(k.key) && k.key !== 'G');
  ok('listed keys are real keys', single.every(k => CI.getFlagForKeyCode(k.key.charCodeAt(0)) !== undefined), single.filter(k => CI.getFlagForKeyCode(k.key.charCodeAt(0)) === undefined));
  ok('G is free in the map keys', CI.getFlagForKeyCode('G'.charCodeAt(0)) === undefined);
  ok('sectionPath', G.sectionPath('LiDAR', 'Scene') === 'LiDAR › Scene' && G.sectionPath('Caves', '') === 'Caves');
}

{ // mapRows: what the Map column shows while typing; nothing there is sent anywhere
  const c = G.mapRows('45.5, -100.25');
  ok('coordinates row', c.length === 1 && c[0].type === 'Coordinates' && c[0].lat === 45.5, c);
  const o = G.mapRows('Lantern Sink');
  ok('words give only the online row', o.length === 1 && o[0].online === true && o[0].type === 'Online' && o[0].query === 'Lantern Sink', o);
  ok('the online row says it goes online', /online/i.test(o[0].label) && /Cesium ion/.test(o[0].sub), o);
  ok('short words: nothing', G.mapRows('ab').length === 0 && G.mapRows('').length === 0);
  ok('never a place result while typing', ['route', 'section', 'terrain', 'mount example'].every(q => G.mapRows(q).every(r => r.type !== 'Place')));
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
