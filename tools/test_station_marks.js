// Pure parts of client/src/modules/station-marks.js: which markers a cave station gets, and its list.
//   node tools/test_station_marks.js
'use strict';
const S = require('./load_classic')(require('path').join(__dirname, '..', 'client', 'src', 'modules', 'station-marks.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
let y = S.stationLayout(1, 0);
ok('one lead: its own marker, in the middle', !y.several && y.lead === 'own' && y.chest === null && y.leadX === 0, y);
y = S.stationLayout(0, 1);
ok('one inventory: its own marker, in the middle', !y.several && y.chest === 'own' && y.chestX === 0, y);
y = S.stationLayout(1, 1);
ok('one of each: both their own, side by side', y.several && y.lead === 'own' && y.chest === 'own' && y.chestX - y.leadX > 28, y);
y = S.stationLayout(3, 0);
ok('several leads: one numbered marker', y.several && y.lead === 'count' && y.leadX === 0, y);
y = S.stationLayout(2, 1, 1);
ok('all three kinds: in a row round the station, none over another', y.lead === 'count' && y.rope === 'own' && y.chest === 'own' && y.ropeX === 0 && y.leadX < -28 && y.chestX > 28, y);
y = S.stationLayout(1, 0, 1);
ok('a lead and rigging: side by side', y.several && y.rope === 'own' && y.ropeX - y.leadX > 28, y);
ok('nothing shown: nothing', !S.stationLayout(0, 0).several);
ok('the list: a line each', S.labelLines(['a', '', 'b']).join() === 'a,b');
ok('… and the rest as a number', S.labelLines(['a', 'b', 'c', 'd', 'e', 'f', 'g']).join() === 'a,b,c,d,+3 more', S.labelLines(['a', 'b', 'c', 'd', 'e', 'f', 'g']));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
