// on-screen.js (the "On screen: N" pill): the pure part, collect(sources).
//   node tools/test_on_screen.js
'use strict';
// client/ is "type": "module", so the classic script is run in a sandbox that has `module` (as the page has `window`).
const fs = require('fs'), path = require('path'), vm = require('vm');
const sb = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../client/src/modules/on-screen.js'), 'utf8'), sb);
const { collect } = sb.module.exports;
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const off = () => {};
const got = collect([
  () => [{ group: 'Map', name: 'Aerial', off }, { group: 'Base map', name: 'Topo' }],
  () => { throw new Error('broken source'); },
  () => null,
  () => [{ id: 'pc:a', group: 'LiDAR', name: 'Tile A', off }, { group: 'LiDAR' }, null],
]);
ok('items in source order, broken and empty sources skipped', got.map(i => i.name).join() === 'Aerial,Topo,Tile A', got);
ok('ids: given, or group:name', got[0].id === 'Map:Aerial' && got[2].id === 'pc:a', got);
ok('off kept only when it is a function', typeof got[0].off === 'function' && got[1].off === null);
ok('no sources', collect().length === 0 && collect([]).length === 0);
console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
