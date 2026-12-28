// py_jobs.js — what every Python job the server starts has in common.
//
//   env(extra?)            the job's environment: Python writes each line at once. Without this Python keeps its
//                          output back in 8 KB lumps when it does not write to a screen, and a job that works
//                          looks stuck (the children a job starts itself get it too: they inherit the environment)
//   lines(stream, take)    take(line) for each whole line of the stream, however the pipe cuts it up
//   exportPct(job)         an offline-map export's percent, from its log
'use strict';
const { StringDecoder } = require('string_decoder');

const env = extra => Object.assign({}, process.env, extra, { PYTHONUNBUFFERED: '1' });

function lines(stream, take) {
  const dec = new StringDecoder('utf8');
  let rest = '';
  stream.on('data', d => {
    const parts = (rest + dec.write(d)).split('\n');
    rest = parts.pop();
    parts.forEach(l => take(l));
  });
  stream.on('end', () => { const l = rest + dec.end(); rest = ''; if (l) take(l); });
}

// Where each step of export_terrain.py starts and ends, in percent of the whole export. A line that ends in "(40%)"
// is 40% through its step (the tile downloads); the ridgewalking and tree steps, inside step 1, have a percent of their own.
const STEPS = { '0': [1, 2], '1': [15, 40], '2': [40, 50], '3': [50, 55], '4': [55, 72], '4b': [72, 78], '4c': [78, 88], '5': [88, 91], '6': [91, 97], '7': [98, 99] };
function linePct(l) {
  let m = /^\[1\/7\] Ridgewalking (\d+)%/.exec(l); if (m) return 5 + Math.round(Math.min(100, +m[1]) * 0.35);       // 5 to 40
  m = /^\[1\/7\] Trees (\d+)%/.exec(l); if (m) return 2 + Math.round(Math.min(100, +m[1]) * 0.03);                    // before it: 2 to 5
  m = /^\[(\d[bc]?)\/7\]/.exec(l);
  const s = m && STEPS[m[1]]; if (!s) return null;
  const share = /\((\d{1,3})%\)$/.exec(l);
  return share ? s[0] + Math.round(Math.min(100, +share[1]) / 100 * (s[1] - s[0])) : s[0];
}
/** Never goes back: a step's later lines without a percent keep what was reached. Reads only the lines that came since it was last asked. */
function exportPct(job) {
  if (job.status === 'done') return 100;
  let p = job.pct || 1;
  for (let k = job.pctRead || 0; k < job.progress.length; k++) p = Math.max(p, linePct(job.progress[k]) || 0);
  job.pct = p; job.pctRead = job.progress.length;
  return p;
}

module.exports = { env, lines, exportPct };
