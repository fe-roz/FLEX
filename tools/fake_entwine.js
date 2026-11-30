#!/usr/bin/env node
// A stand-in for the entwine program, for tools/test_lidar_local_api.js and the kit: `fake_entwine.js build -i <laz dir>
// -o <out dir> -t <n>` prints the kind of lines Entwine prints and writes an ept.json. How it behaves comes from the JSON
// file FAKE_ENTWINE_STATE names (read at every start), or from FAKE_ENTWINE (a mode word):
//   { mode: "ok" | "fail" | "hang" | "nothing", ms: pause per input file, percent: true = also print "… - 40% - …" lines,
//     copy: a folder with a real small EPT to copy instead of the made-up one, srs: false = an ept.json without a coordinate system,
//     pidFile: where "hang" writes its own pid and its child's }
// "fail" writes half a build and exits 1; "hang" starts a child process and waits for ever (to be cancelled); "nothing"
// exits 0 without an ept.json.
'use strict';
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
let st = {};
try { if (process.env.FAKE_ENTWINE_STATE) st = JSON.parse(fs.readFileSync(process.env.FAKE_ENTWINE_STATE, 'utf8')); } catch (_) {}
const mode = st.mode || process.env.FAKE_ENTWINE || 'ok';
if (a[0] !== 'build' || !arg('-i') || !arg('-o')) { console.log('Usage: entwine build (<options>)'); process.exit(a[0] === '--version' ? 0 : 1); }
const inDir = arg('-i'), out = arg('-o');
const files = fs.readdirSync(inDir).filter(n => /\.la[sz]$/i.test(n)).sort();
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  if (st.log) fs.appendFileSync(st.log, JSON.stringify({ args: a, files: files.length }) + '\n');
  files.forEach((f, i) => console.log(`${i + 1}/${files.length}: ${path.join(inDir, f)}`));
  console.log('Dimensions: [\n\tX:int32, Y:int32, Z:int32\n]');
  if (mode === 'hang') {
    const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    if (st.pidFile) fs.writeFileSync(st.pidFile, JSON.stringify({ pid: process.pid, child: kid.pid }));
    console.log('Adding 0 - ' + files[0]);
    setInterval(() => {}, 1000); return;
  }
  fs.mkdirSync(path.join(out, 'ept-data'), { recursive: true });
  for (let i = 0; i < files.length; i++) {
    console.log(`Adding ${i} - ${path.join(inDir, files[i])}`);
    if (st.ms) await sleep(st.ms);
    if (st.percent) console.log(` 0:0${i} - ${Math.round((i + 1) / files.length * 100)}% - ${(i + 1) * 1000} - 100(100)M/h - 1W - 0R - 5A`);
    if (mode === 'fail' && i === 0) { fs.writeFileSync(path.join(out, 'ept-data', '0-0-0-0.laz'), 'half'); console.error('Exception in build: Unable to read ' + files[0]); process.exit(1); }
    console.log('\tDone ' + i);
  }
  if (mode === 'nothing') process.exit(0);
  if (st.copy) fs.cpSync(st.copy, out, { recursive: true });
  else {
    fs.mkdirSync(path.join(out, 'ept-hierarchy'), { recursive: true });
    fs.writeFileSync(path.join(out, 'ept-data', '0-0-0-0.laz'), Buffer.alloc(4096, 7));
    fs.writeFileSync(path.join(out, 'ept-hierarchy', '0-0-0-0.json'), JSON.stringify({ '0-0-0-0': files.length * 1000 }));
    const meta = { bounds: [0, 0, 0, 100, 100, 100], boundsConforming: [1, 1, 1, 99, 99, 99], dataType: 'laszip', hierarchyType: 'json', points: files.length * 1000,
      schema: [{ name: 'X', type: 'signed', size: 4 }], span: 128, version: '1.1.0' };
    if (st.srs !== false) meta.srs = { authority: 'EPSG', horizontal: '26913', wkt: 'PROJCS["NAD83 / UTM zone 13N"]' };
    fs.writeFileSync(path.join(out, 'ept.json'), JSON.stringify(meta));
  }
  console.log('Wrote ' + files.length * 1000 + ' points.');
})();
