// The Python jobs' output and the export's percent (py_jobs.js): node tools/test_py_jobs.js
'use strict';
const fs = require('fs'), path = require('path'), { spawn } = require('child_process'), { PassThrough } = require('stream');
const P = require('../py_jobs');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.log('FAIL ' + n, x === undefined ? '' : JSON.stringify(x)); } };

(async () => {
  // whole lines, however the pipe cuts them
  const s = new PassThrough(), got = []; P.lines(s, l => got.push(l));
  const e = Buffer.from('é');
  for (const b of ['[1/7] one\n[2/', '7] two\n\n', Buffer.concat([Buffer.from('caf'), e.slice(0, 1)]), Buffer.concat([e.slice(1), Buffer.from('\nno end')])]) { s.write(b); await new Promise(r => setImmediate(r)); }
  s.end(); await new Promise(r => s.on('end', r));
  ok('lines: cut lines and letters are put together, the last one needs no line end', got.join('|') === '[1/7] one|[2/7] two||café|no end', got);

  ok('env: Python does not hold its output back; the rest is kept', P.env({ A_B: '1' }).PYTHONUNBUFFERED === '1' && P.env({ A_B: '1' }).A_B === '1' && !!P.env().PATH === !!process.env.PATH && !('A_B' in process.env));
  const py = process.env.FLEX_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const first = await new Promise(r => {
    const t0 = Date.now(), p = spawn(py, ['-c', 'import subprocess,sys,time\nprint("from the job")\nsubprocess.run([sys.executable,"-c","import time;print(\'from its child\');time.sleep(4)"])'], { env: P.env() }), seen = [];
    p.on('error', () => r(null));
    P.lines(p.stdout, l => { seen.push(l.trim()); if (seen.length === 2) { r({ seen, ms: Date.now() - t0 }); p.kill(); } });
    p.on('close', () => r({ seen, ms: Date.now() - t0 }));
  });
  if (!first) console.log('(no Python here: skipped)');
  else ok('a line is here while the job (and its child) still works', first.seen.join() === 'from the job,from its child' && first.ms < 3800, first);
  // every place of the server that starts a Python job gives it this environment
  for (const f of ['server.js', 'terrain_generate.js', 'route_api.js', 'areas_api.js']) {
    const bad = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').filter(l => /\bspawn\((python|PY\(\)|CONDA_PYTHON)/.test(l) && !/env: pyJobs\.env\(/.test(l));
    ok(f + ': its Python jobs write at once', !bad.length, bad);
  }

  // the percent
  const job = { status: 'running', progress: [] }, at = l => { job.progress.push(l); return P.exportPct(job); };
  const run = ['[export] Name: Made-up Hill', '[1/7] Trees 0% starting', '[1/7] Trees 94% tile 19/19: Done in 8.4 s', '[1/7] Trees 100% 5 shapes', '[1/7] Ridgewalking 50% reading', '[1/7] Ridgewalking 100% done',
    '[1/7] Ridge ground: 9 x 9 cells', '[2/7] Terrain', '[2/7] Project terrain used for 90% of the area', '[3/7] mesh', '[4/7] Fetching', '[4/7]   Bing tiles: 50 of 100 (50%)', '[4/7]   Bing tiles: 100 of 100 (100%)',
    '⚠ a warning', '[4/7]   Bing texture', '[4b/7] Hillshade', '[4c/7] Texture tiles: 2 x 1', '[4c/7] Part 2 of 2: Bing tiles: 50 of 100 (75%)', '[5/7] GLB', '[6/7] Writing', '[7/7] Done.', '[done] x.zip (1 MB)'];
  const p = run.map(at);
  ok('percent: never goes back, stays under 100 while running', p.every((v, i) => v >= (p[i - 1] || 0) && v < 100), p);
  ok('percent: each of the seven steps moves it on', [7, 9, 10, 15, 18, 19, 20].every((k, i, a) => p[k] > (i ? p[a[i - 1]] : p[0])), p);
  ok('percent: half the tiles is half the step', p[11] > p[10] && p[12] > p[11] && Math.abs((p[10] + p[12]) / 2 - p[11]) <= 1, p);
  ok('percent: "90% of the area" is not progress', p[8] === p[7], p);
  job.status = 'done'; ok('percent: done is 100', P.exportPct(job) === 100);
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
