// lidar_local_api.js — Local LiDAR (/api/lidar-local/*): the server half of 📊 LiDAR → "Local LiDAR"
// (client/src/modules/lidar-local.js). For an area it finds the USGS LAZ tiles, downloads them, checks them, builds a
// streamable point cloud (EPT) with Entwine and serves it, all on this computer. Optional: without Entwine everything
// but Build works.
//
//   GET  status                      { dir, used, limit, free, margin, parallel, threads, entwine: { found, path, how, hint } }
//   POST settings                    { limitGb?, parallel?, threads? }  kept in <dir>/settings.json
//   POST find                        { ring: [[lon, lat]…] } → { jobId };  GET find/<jobId> → { status, progress, message, error, result }
//                                    result = lidar_local.py find: { groups: [{ key, project, workunit, name, year, ql, whole, count, bytes, files }], warnings }
//   GET  datasets                    the local copies: { id, name, state, files: { total, done, bad }, bytes: { expected, laz, ept, disk },
//                                    job, can: { download, pause, check, build, load, delete }, eptUrl, … }
//   POST datasets                    { name, ring, find: jobId, groups: [key…], auto, start } → { id }
//   GET  datasets/<id>               one copy with its file list
//   POST datasets/<id>/download | pause | check | build | cancel | delete
//   GET  datasets/<id>/log?which=entwine     the log file of the last build (text)
//   GET  ept/<id>/<path>             the built point cloud, static (Range, HEAD), only from that copy's ept folder
//   workerJob(params, ctx), listFor(project)   the same steps asked by another FLEX of a shared project (worker.js kind "lidar")
//
// Storage: <dir>/<id>/ = dataset.json, laz/, ept/, logs/. dir = FLEX_LIDAR_DIR (default user_files/lidar). Only this file
// writes dataset.json. States (after the old backend's): NotStarted, Queued, Downloading, Paused, Incomplete, Error,
// Downloaded, Building, Ready. One download and one build run at a time, the rest wait in order; a copy has one job at a
// time. After a restart a copy that was busy is marked interrupted (Incomplete / Downloaded) and its files stay.
//
// Jobs: every step (find, download, check, build) is a record in `jobs` for the Jobs panel (jobs_api.js, kind "lidar"):
// { status, progress: [lines], error, name, started, ended, cancelled, proc: { kill } }. find / download / check run
// `python lidar_local.py <step>` (standard library only; "@ {json}" lines are events, "! " lines the reason of a failure).
// Build runs Entwine itself, without a shell: `entwine build -i <laz> -o <ept> -t <threads>`; the program is
// FLEX_ENTWINE (a path), else `entwine` on PATH, else the one beside the Python given (resolveEntwine below).
// Env: FLEX_LIDAR_DIR, FLEX_LIDAR_LIMIT_GB (100), FLEX_LIDAR_MARGIN_GB (2), FLEX_LIDAR_PARALLEL (4), FLEX_ENTWINE,
// FLEX_ENTWINE_THREADS, FLEX_LIDAR_PYTHON, FLEX_LIDAR_LOCAL_SCRIPT, FLEX_USGS_INDEX_URL, FLEX_TNM_URL (read by the script).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MIME = { '.json': 'application/json', '.laz': 'application/octet-stream', '.bin': 'application/octet-stream', '.zst': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };
const MAX_RING = 3000, MAX_FILES = 50000, MAX_LINES = 4000, GB = 1e9;
const NO_ENTWINE = 'Entwine was not found. Set FLEX_ENTWINE to the path of the entwine program (for example the one inside a conda environment that has it) and start FLEX again. Find, Download and Check work without it.';

// ── Pure ───────────────────────────────────────────────────────────────────
/** Where the entwine program is → { path | null, how, looked: [...], hint? }. Nothing is run.
 *  o: { env, platform, python (the interpreter the server uses), exists(file) } */
function resolveEntwine(o) {
  o = o || {};
  const env = o.env || process.env, win = (o.platform || process.platform) === 'win32', P = win ? path.win32 : path.posix;
  const exists = o.exists || (f => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } });
  const looked = [], exe = win ? 'entwine.exe' : 'entwine';
  const tryOne = f => { looked.push(f); return exists(f) ? f : null; };
  if (env.FLEX_ENTWINE) {
    const f = tryOne(env.FLEX_ENTWINE);
    return f ? { path: f, how: 'FLEX_ENTWINE', looked } : { path: null, how: 'FLEX_ENTWINE', looked, hint: 'FLEX_ENTWINE names a file that is not there.' };
  }
  for (const d of String(env.PATH || env.Path || '').split(P.delimiter).filter(Boolean)) { const f = tryOne(P.join(d, exe)); if (f) return { path: f, how: 'PATH', looked }; }
  const py = o.python;
  if (py && P.isAbsolute(py)) {
    const d = P.dirname(py);
    // conda: <env>/bin/python + <env>/bin/entwine; Windows <env>\python.exe + <env>\Library\bin\entwine.exe (or Scripts)
    const dirs = win ? [P.join(d, 'Library', 'bin'), P.join(d, 'Scripts'), d, P.join(P.dirname(d), 'Library', 'bin')] : [d];
    for (const x of dirs) { const f = tryOne(P.join(x, exe)); if (f) return { path: f, how: 'python', looked }; }
  }
  return { path: null, how: null, looked };
}
/** The environment Entwine runs in: a conda program started without "activate" does not find its projection data, so
 *  PROJ_DATA / PROJ_LIB / GDAL_DATA are pointed at the environment's own folders when they exist and are not set. */
function toolEnv(file, o) {
  o = o || {};
  const env = Object.assign({}, o.env || process.env), win = (o.platform || process.platform) === 'win32', P = win ? path.win32 : path.posix;
  const exists = o.exists || (f => { try { fs.accessSync(f, fs.constants.R_OK); return true; } catch (_) { return false; } });
  const bin = P.dirname(file);
  const roots = win ? [P.join(P.dirname(bin), 'share'), P.join(P.dirname(P.dirname(bin)), 'Library', 'share')] : [P.join(P.dirname(bin), 'share')];
  for (const r of roots) {
    if (!env.PROJ_DATA && !env.PROJ_LIB && exists(P.join(r, 'proj', 'proj.db'))) { env.PROJ_DATA = P.join(r, 'proj'); env.PROJ_LIB = P.join(r, 'proj'); }
    if (!env.GDAL_DATA && exists(P.join(r, 'gdal'))) env.GDAL_DATA = P.join(r, 'gdal');
  }
  if (win) { const k = Object.keys(env).find(x => /^path$/i.test(x)) || 'PATH'; env[k] = bin + P.delimiter + (env[k] || ''); }   // its DLLs
  return env;
}
/** A percent from a line of Entwine's output: "… - 42% - …", or files done out of the files it listed. → number | null */
function entwinePct(line, st) {
  let m = /(\d+(?:\.\d+)?)\s*%/.exec(line);
  if (m) return Math.min(94, +m[1]);
  m = /^\s*(\d+)\/(\d+):\s/.exec(line);
  if (m) { st.total = +m[2]; return Math.min(10, Math.round(+m[1] / +m[2] * 10)); }      // the scan of the inputs
  if (/^\s*Done\s+\d+/.test(line) && st.total) { st.done = (st.done || 0) + 1; return Math.min(94, 10 + Math.round(st.done / st.total * 84)); }
  return null;
}
/** bytes=a-b | bytes=a- | bytes=-n → { start, end } (inclusive), 'bad' when it cannot be met, null without a range. */
function parseRange(h, size) {
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h).trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'bad';
  let start, end;
  if (m[1] === '') { const n = +m[2]; if (!n) return 'bad'; start = Math.max(0, size - n); end = size - 1; }
  else { start = +m[1]; end = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1); }
  return start > end || start >= size ? 'bad' : { start, end };
}
const fmtB = n => { n = +n || 0; return n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.round(n / 1e3) + ' KB'; };
const fmtT = s => (s == null ? '' : s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.round(s % 3600 / 60) + ' min' : s >= 90 ? Math.round(s / 60) + ' min' : Math.round(s) + ' s');
/** The line shown while downloading. */
function downloadLine(p) {
  return `[${p.done}/${p.files}] ${fmtB(p.bytes)} of ${fmtB(p.total)}` + (p.speed ? `, ${fmtB(p.speed)}/s` : '') + (p.eta != null ? `, about ${fmtT(p.eta)} left` : '') + (p.failed ? `, ${p.failed} failed` : '');
}

function lidarLocalApi(opts) {
  const root = path.resolve(opts.dir);
  const env = opts.env || process.env;
  const script = opts.script || path.join(__dirname, 'lidar_local.py');
  const pythons = [opts.python, process.platform === 'win32' ? 'python' : 'python3', 'python'].filter((p, i, a) => p && a.indexOf(p) === i);
  const numEnv = (k, d, lo, hi) => { const v = parseFloat(env[k]); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  const DEF = { limitGb: numEnv('FLEX_LIDAR_LIMIT_GB', 100, 0.000001, 100000), parallel: Math.round(numEnv('FLEX_LIDAR_PARALLEL', 4, 1, 16)),
    threads: Math.round(numEnv('FLEX_ENTWINE_THREADS', Math.max(1, Math.min(8, os.cpus().length)), 1, 64)) };
  const marginBytes = numEnv('FLEX_LIDAR_MARGIN_GB', 2, 0, 1000) * GB;
  const pollMs = opts.pollMs || 1000;                 // how often a worker job looks at its copy
  const jobs = {};
  const D = new Map();                               // id → dataset (dataset.json in memory)
  const Q = { net: [], build: [] }, RUN = { net: null, build: null };
  let loaded = false, usedCache = null;

  // ── small things ──
  const headers = extra => Object.assign({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }, extra || {});
  const json = (res, d, status = 200) => { res.writeHead(status, headers({ 'Content-Type': 'application/json' })); res.end(JSON.stringify(d)); };
  const body = req => new Promise((ok, no) => { let b = ''; req.on('data', c => { b += c; if (b.length > 5e6) { no(new Error('too big')); req.destroy(); } }); req.on('end', () => ok(b)); req.on('error', no); });
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
  const writeJson = (f, d) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, f); };
  const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const dsDir = id => path.join(root, id);
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const lonlat = p => Array.isArray(p) && p.length >= 2 && num(p[0]) && num(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
  function treeBytes(dir) {
    let n = 0, list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return 0; }
    for (const e of list) { const f = path.join(dir, e.name); if (e.isDirectory()) n += treeBytes(f); else if (e.isFile()) { try { n += fs.statSync(f).size; } catch (_) {} } }
    return n;
  }
  const settings = () => { const s = readJson(path.join(root, 'settings.json')) || {}; return {
    limitGb: num(s.limitGb) && s.limitGb > 0 ? s.limitGb : DEF.limitGb, parallel: num(s.parallel) ? Math.min(16, Math.max(1, Math.round(s.parallel))) : DEF.parallel,
    threads: num(s.threads) ? Math.min(64, Math.max(1, Math.round(s.threads))) : DEF.threads }; };
  const entwine = () => resolveEntwine({ env, python: opts.python });
  function used(fresh) {
    if (!fresh && usedCache && Date.now() - usedCache.t < 120000) return usedCache.n;
    usedCache = { t: Date.now(), n: treeBytes(root) };
    return usedCache.n;
  }
  function free() { try { const s = fs.statfsSync(fs.existsSync(root) ? root : path.dirname(root)); return s.bavail * s.bsize; } catch (_) { return null; } }

  // ── datasets on disk ──
  const save = ds => { ds.updated = new Date().toISOString(); try { fs.mkdirSync(dsDir(ds.id), { recursive: true }); writeJson(path.join(dsDir(ds.id), 'dataset.json'), ds); } catch (e) { console.warn('[lidar-local] could not save', ds.id, e.message); } };
  let saveTimer = null; const dirty = new Set();
  const saveSoon = ds => { dirty.add(ds); if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; const l = [...dirty]; dirty.clear(); l.forEach(x => { if (D.has(x.id)) save(x); }); }, 1500); };
  /** What is really in laz/: a file under its final name was renamed there when it was whole. */
  function rescan(ds) {
    const laz = path.join(dsDir(ds.id), 'laz');
    for (const f of ds.files) {
      let size = -1; try { size = fs.statSync(path.join(laz, f.name)).size; } catch (_) {}
      const whole = size > 0 && (!f.exact || !f.size || size === f.size);
      if (whole && !(f.check && f.check.ok === false)) { f.state = 'done'; if (!f.exact) { f.size = size; } delete f.error; }
      else if (whole) f.state = 'error';
      else if (f.state !== 'error') f.state = 'pending';
    }
  }
  const counts = ds => { const c = { total: ds.files.length, done: 0, bad: 0 }; for (const f of ds.files) { if (f.state === 'done') c.done++; else if (f.state === 'error') c.bad++; } return c; };
  function load() {
    if (loaded) return; loaded = true;
    let names = []; try { names = fs.readdirSync(root).filter(n => ID_RE.test(n)); } catch (_) {}
    for (const n of names) {
      const ds = readJson(path.join(root, n, 'dataset.json'));
      if (!ds || ds.id !== n || !Array.isArray(ds.files)) continue;
      D.set(n, ds);
      if (typeof ds.error === "string" && ds.error.includes(NO_ENTWINE) && entwine().path) { ds.error = null; save(ds); }   // Entwine was set up since: the old warning is not true any more
      // a restart: whatever was running is not running any more; the files stay
      if (ds.jobId || ['Queued', 'Downloading', 'Building'].includes(ds.state)) {
        const was = ds.state === 'Building' || ds.busy === 'build' ? 'build' : ds.busy === 'check' ? 'check' : 'download';
        ds.jobId = null; ds.busy = null; ds.interrupted = was; rescan(ds);
        const c = counts(ds);
        ds.state = c.done === c.total && c.total ? 'Downloaded' : c.done ? 'Incomplete' : 'NotStarted';
        ds.error = `FLEX was restarted while the ${was} was running. The files are kept: press ${was === 'build' ? 'Build' : was === 'check' ? 'Check' : 'Download'} to go on.`;
        save(ds);
      }
    }
  }
  const get = id => { load(); return ID_RE.test(String(id || '')) && D.has(id) ? D.get(id) : null; };

  // ── jobs ──
  const BUSY = { error: 'This copy is busy: wait for its job or stop it first.', code: 409 };
  const findPct = job => { const m = [...job.progress].reverse().find(l => /^\[\d\/3\]/.test(l)); return m ? +m[1] * 30 : 5; };
  function newJob(kind, name, ds) {
    const id = newId('');
    const job = jobs[id] = { kind, name, label: name, dataset: ds ? ds.id : null, status: 'running', progress: [], error: null, errLines: [], started: Date.now(), ended: null,
      cancelled: false, proc: null, pct: null, waiting: false, live: false, info: null };
    return { id, job };
  }
  /** A log line; `live` lines (the running count of a download) replace each other instead of piling up. */
  function line(job, text, live) {
    if (job.live && job.progress.length) job.progress.pop();
    job.progress.push(text); job.live = !!live;
    if (job.progress.length > MAX_LINES) job.progress.splice(0, job.progress.length - MAX_LINES);
  }
  function end(job, ok, error) {
    job.proc = null; job.ended = Date.now(); job.status = ok ? 'done' : 'error'; job.waiting = false;
    job.error = ok ? null : (job.cancelled ? 'Cancelled' : error || 'It did not work');
    usedCache = null;
  }
  const pctOf = job => (job.status !== 'running' ? 100 : job.kind === 'find' ? findPct(job) : job.pct == null ? 0 : Math.max(0, Math.min(99, Math.round(job.pct))));
  /** Stop a process and everything it started. Windows: taskkill /T /F. Elsewhere: the children are found with ps, all get TERM, then KILL. */
  function killTree(proc) {
    if (!proc || proc.exitCode != null || !proc.pid) return;
    if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { try { proc.kill(); } catch (_) {} }); } catch (_) { try { proc.kill(); } catch (__) {} } return; }
    const sig = (pids, s) => pids.forEach(p => { try { process.kill(p, s); } catch (_) {} });
    execFile('ps', ['-A', '-o', 'pid=,ppid='], { timeout: 5000 }, (err, out) => {
      const kids = {}, all = [];
      if (!err) String(out).split('\n').forEach(l => { const m = /^\s*(\d+)\s+(\d+)/.exec(l); if (m) (kids[m[2]] = kids[m[2]] || []).push(+m[1]); });
      const walk = p => { (kids[p] || []).forEach(walk); all.push(+p); };
      walk(proc.pid);
      sig(all, 'SIGTERM');
      setTimeout(() => { if (proc.exitCode == null && proc.signalCode == null) sig(all, 'SIGKILL'); else sig(all.slice(0, -1), 'SIGKILL'); }, 4000).unref();
    });
  }
  /** Run lidar_local.py <args>; tries the next interpreter when one is not there. onEvent(obj) for "@ " lines. → Promise<exit code> */
  function runPython(job, args, onEvent) {
    return new Promise(resolve => {
      const attempt = i => {
        let proc, buf = '', started = false, gone = false;
        try { proc = spawn(pythons[i], [script].concat(args), { cwd: path.dirname(script), env: Object.assign({}, env, { PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }), windowsHide: true }); }
        catch (e) { job.errLines.push('could not start Python: ' + e.message); return resolve(-1); }
        job.proc = { kill: () => killTree(proc) };
        const take = (d, err) => {
          started = true; buf += d.toString();
          const parts = buf.split('\n'); buf = parts.pop();
          for (let l of parts) {
            l = l.replace(/\r$/, ''); if (!l.trim()) continue;
            if (!err && l.startsWith('@ ')) { let o = null; try { o = JSON.parse(l.slice(2)); } catch (_) {} if (o && onEvent) { try { onEvent(o); } catch (e) { console.warn('[lidar-local] event', e.message); } } continue; }
            if (err || /^!\s/.test(l)) job.errLines.push(l.replace(/^!\s*/, ''));
            line(job, l.trim());
          }
        };
        proc.stdout.on('data', d => take(d, false));
        proc.stderr.on('data', d => take(d, true));
        proc.on('error', e => {
          gone = true;                                   // 'close' follows 'error': this try no longer speaks for the job
          if (e.code === 'ENOENT' && !started && i + 1 < pythons.length && !job.cancelled) return attempt(i + 1);
          job.errLines.push(`could not run Python (${e.code || e.message}): set FLEX_LIDAR_PYTHON to a Python 3.9 or newer`); resolve(-1);
        });
        proc.on('close', code => { if (!gone) resolve(code == null ? -2 : code); });
      };
      attempt(0);
    });
  }
  const why = (job, fallback) => { const l = job.errLines.filter(x => !/^\s*File "|^\s+\S|^Traceback/.test(x)); return (l.length ? l : job.errLines).slice(-2).join(' | ') || fallback; };

  /** Put a step of a copy in a lane (net / build), or run it now (lane null). One job per copy. */
  function enqueue(lane, ds, kind, title, run) {
    if (ds.jobId) return BUSY;
    const { id, job } = newJob(kind, `Local LiDAR: ${title} “${ds.name}”`, ds);
    ds.jobId = id; ds.busy = kind; ds.error = null; ds.interrupted = null;
    const start = async () => {
      job.waiting = false; job.proc = null;
      if (lane) RUN[lane] = id;
      let chain = null;
      try { chain = await run(job, id); } catch (e) { end(job, false, e.message || String(e)); if (D.has(ds.id)) { ds.state = 'Error'; ds.error = job.error; } }
      if (job.status === 'running') end(job, false, 'It stopped without a result');
      ds.jobId = null; ds.busy = null;
      if (D.has(ds.id)) save(ds);
      if (lane) { RUN[lane] = null; pump(lane); }
      if (chain && D.has(ds.id) && !job.cancelled) chain();
    };
    if (!lane) { start(); return { jobId: id }; }
    job.waiting = !!(RUN[lane] || Q[lane].length);
    if (job.waiting) line(job, 'Waiting for the job before it');
    job.proc = { kill: () => {                       // cancelled while waiting
      const i = Q[lane].findIndex(x => x.id === id); if (i < 0) return;
      Q[lane].splice(i, 1); job.cancelled = true; end(job, false);
      ds.jobId = null; ds.busy = null; if (kind === 'download') { rescan(ds); const c = counts(ds); ds.state = c.done === c.total ? 'Downloaded' : c.done ? 'Paused' : 'NotStarted'; } save(ds);
    } };
    if (kind === 'download') ds.state = 'Queued';
    save(ds);
    Q[lane].push({ id, start });
    pump(lane);
    return { jobId: id };
  }
  function pump(lane) { if (RUN[lane] || !Q[lane].length) return; const n = Q[lane].shift(); RUN[lane] = n.id; n.start(); }

  // ── the steps ──
  function startDownload(ds, o) {
    o = o || {};
    if (ds.jobId) return BUSY;
    if (typeof o.auto === 'boolean') ds.auto = o.auto;
    rescan(ds);
    if (counts(ds).done === ds.files.length && ds.files.length) { ds.state = ds.state === 'Ready' ? 'Ready' : 'Downloaded'; save(ds); return { error: 'Every file is already here.', code: 409 }; }
    return enqueue('net', ds, 'download', 'download', async job => {
      const dir = dsDir(ds.id), s = settings();
      fs.mkdirSync(path.join(dir, 'laz'), { recursive: true }); fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
      for (const f of ds.files) {                      // a file a check found bad is fetched again, whatever its size
        if (f.check && f.check.ok === false) { try { fs.rmSync(path.join(dir, 'laz', f.name), { force: true }); } catch (_) {} delete f.check; f.state = 'pending'; }
        else if (f.state === 'error') f.state = 'pending';
      }
      ds.state = 'Downloading'; ds.progress = null; save(ds);
      const jf = path.join(dir, 'logs', 'download-job.json');
      writeJson(jf, { dir, lidar_dir: root, files: ds.files.map(f => ({ name: f.name, url: f.url, size: f.size || 0, exact: !!f.exact })), parallel: s.parallel,
        limit_bytes: Math.round(s.limitGb * GB), margin_bytes: marginBytes });
      const byName = new Map(ds.files.map(f => [f.name, f]));
      line(job, `Downloading ${ds.files.length} file(s), ${s.parallel} at a time`);
      const code = await runPython(job, ['download', '--job', jf], ev => {
        if (ev.size) { const f = byName.get(ev.size[0]); if (f) { f.size = ev.size[1]; f.exact = true; } }
        else if (ev.f) { const f = byName.get(ev.f[0]); if (f) { f.state = ev.f[1]; if (ev.f[1] === 'done' && ev.f[2]) { f.size = ev.f[2]; f.exact = true; delete f.error; } if (ev.f[1] === 'error') f.error = String(ev.f[2] || '').slice(0, 200); } saveSoon(ds); }
        else if (ev.p) { ds.progress = ev.p; job.info = ev.p; job.pct = ev.p.total > 0 ? ev.p.bytes / ev.p.total * 100 : ev.p.files ? ev.p.done / ev.p.files * 100 : null; line(job, downloadLine(ev.p), true); }
      });
      job.live = false;
      try { fs.writeFileSync(path.join(dir, 'logs', 'download.log'), job.progress.join('\n') + '\n'); } catch (_) {}
      rescan(ds);
      const c = counts(ds);
      if (code === 0 && c.done === c.total) {
        ds.state = 'Downloaded'; ds.error = null; end(job, true);
        return ds.auto ? () => { const r = startCheck(ds, { fix: true, thenBuild: true }); if (r.error) { ds.error = r.error; save(ds); } } : null;
      }
      if (job.cancelled || code === 4) { job.cancelled = true; ds.state = 'Paused'; ds.error = null; end(job, false); return null; }
      const reason = why(job, 'The download stopped' + (code > 0 ? ` (exit ${code})` : ''));
      ds.state = code === 3 ? (c.done ? 'Incomplete' : 'NotStarted') : c.done || code === 2 ? 'Incomplete' : 'Error';
      ds.error = reason; end(job, false, reason);
      return null;
    });
  }
  function startCheck(ds, o) {
    o = o || {};
    if (ds.jobId) return BUSY;
    rescan(ds);
    if (!ds.files.some(f => f.state === 'done' || f.state === 'error')) return { error: 'There is nothing to check yet: download the files first.', code: 409 };
    return enqueue(null, ds, 'check', 'check', async job => {
      const dir = dsDir(ds.id);
      fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
      const jf = path.join(dir, 'logs', 'check-job.json');
      writeJson(jf, { dir, lidar_dir: root, files: ds.files.map(f => ({ name: f.name, url: f.url, size: f.size || 0, exact: !!f.exact })), fix: o.fix !== false, parallel: settings().parallel, margin_bytes: marginBytes });
      const byName = new Map(ds.files.map(f => [f.name, f]));
      let n = 0;
      line(job, `Checking ${ds.files.length} file(s)`);
      const code = await runPython(job, ['check', '--job', jf], ev => {
        if (ev.c) { const f = byName.get(ev.c.name); if (f) { f.check = { ok: !!ev.c.ok, reason: String(ev.c.reason || '').slice(0, 200), points: +ev.c.points || 0 }; f.state = ev.c.ok ? 'done' : 'error'; if (ev.c.ok) { delete f.error; if (ev.c.size) { f.size = ev.c.size; f.exact = true; } } else f.error = f.check.reason; } n++; job.pct = Math.min(95, n / ds.files.length * 95); }
        else if (ev.size) { const f = byName.get(ev.size[0]); if (f) { f.size = ev.size[1]; f.exact = true; } }
      });
      try { fs.writeFileSync(path.join(dir, 'logs', 'check.log'), job.progress.join('\n') + '\n'); } catch (_) {}
      if (job.cancelled || code === 4) { job.cancelled = true; end(job, false); return null; }
      const good = ds.files.filter(f => f.check && f.check.ok).length, bad = ds.files.length - good;
      ds.checked = { time: new Date().toISOString(), ok: good, bad, points: ds.files.reduce((a, f) => a + ((f.check && f.check.ok && f.check.points) || 0), 0) };
      if (code === 0 && !bad) {
        if (ds.state !== 'Ready') ds.state = 'Downloaded';
        ds.error = null; end(job, true);
        return o.thenBuild ? () => { const r = startBuild(ds); if (r.error) { ds.error = r.error; save(ds); } } : null;
      }
      const reason = code === 2 || bad ? `${bad} of ${ds.files.length} file(s) are not good. Download fetches them again.` : why(job, `The check stopped (exit ${code})`);
      ds.state = bad ? 'Incomplete' : 'Error'; ds.error = reason; end(job, false, reason);
      return null;
    });
  }
  async function removeTree(dir) {
    for (let k = 0; k < 5; k++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return; } catch (e) { if (k === 4) throw e; }
      await new Promise(r => setTimeout(r, 200 * (k + 1)));
    }
    if (fs.existsSync(dir)) throw new Error('the old ept folder could not be removed');
  }
  function startBuild(ds) {
    if (ds.jobId) return BUSY;
    rescan(ds);
    const c = counts(ds);
    if (!c.total || c.done !== c.total) return { error: 'Download every file first (' + c.done + ' of ' + c.total + ' are here).', code: 409 };
    const tool = entwine();
    if (!tool.path) { ds.error = NO_ENTWINE; save(ds); return { error: (tool.hint ? tool.hint + ' ' : '') + NO_ENTWINE, code: 409 }; }
    return enqueue('build', ds, 'build', 'build', async job => {
      const dir = dsDir(ds.id), laz = path.join(dir, 'laz'), ept = path.join(dir, 'ept'), logFile = path.join(dir, 'logs', 'entwine.log'), s = settings();
      ds.state = 'Building'; ds.ept = null; save(ds);
      line(job, '[1/3] Clearing the old build');
      fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
      await removeTree(ept);                           // a half-built folder is never continued
      for (const n of fs.readdirSync(laz)) if (/\.part$/.test(n)) { try { fs.rmSync(path.join(laz, n), { force: true }); } catch (_) {} }
      if (job.cancelled) { ds.state = 'Downloaded'; end(job, false); return null; }
      fs.mkdirSync(ept, { recursive: true });
      const args = ['build', '-i', laz, '-o', ept, '-t', String(s.threads)];
      line(job, `[2/3] Entwine is building the point cloud (${s.threads} threads)`);
      const log = fs.createWriteStream(logFile);
      log.write(`entwine ${args.join(' ')}\n`);
      const st = {}, tail = [];
      const code = await new Promise(resolve => {
        let proc, buf = '';
        try { proc = spawn(tool.path, args, { cwd: dir, env: toolEnv(tool.path, { env }), shell: false, windowsHide: true }); }
        catch (e) { tail.push('could not start Entwine: ' + e.message); return resolve(-1); }
        job.proc = { kill: () => killTree(proc) };
        const take = d => {
          log.write(d); buf += d.toString();
          const parts = buf.split(/\r?\n|\r/); buf = parts.pop();
          for (const l of parts) {
            if (!l.trim()) continue;
            const p = entwinePct(l, st); if (p != null && p > (job.pct || 0)) job.pct = p;
            if (/proj_create_from_(database|name)|GDAL failure/.test(l)) { st.proj = true; continue; }     // said once below, kept in the log file
            const short = l.trim().split(dir + path.sep).join('').slice(0, 300);          // the copy's own folder is not news
            tail.push(short); if (tail.length > 6) tail.shift();
            line(job, short);
          }
        };
        proc.stdout.on('data', take); proc.stderr.on('data', take);
        proc.on('error', e => { tail.push(`could not run Entwine (${e.code || e.message})`); resolve(-1); });
        proc.on('close', c2 => resolve(c2 == null ? -2 : c2));
      });
      await new Promise(r => log.end(r));
      if (job.cancelled) { ds.state = 'Downloaded'; ds.error = null; end(job, false); return null; }
      const meta = readJson(path.join(ept, 'ept.json'));
      if (code === 0 && meta) {
        line(job, '[3/3] Done');
        const srs = meta.srs || {};
        ds.ept = { points: +meta.points || 0, bounds: Array.isArray(meta.boundsConforming) ? meta.boundsConforming : meta.bounds || null, srs: !!(srs.wkt || srs.horizontal), time: new Date().toISOString() };
        ds.state = 'Ready';
        ds.error = ds.ept.srs ? null : 'Built, but the files name no coordinate system, so the cloud may not sit in its place on the map.';
        if (st.proj) line(job, 'Note: Entwine could not read its projection data (see the log); set PROJ_DATA if the cloud is misplaced.');
        end(job, true);
        return null;
      }
      const reason = (code === 0 ? 'Entwine finished but wrote no ept.json' : tail.slice(-2).join(' | ') || 'Entwine failed') + (code > 0 ? ` (exit ${code})` : '') + '. The log has the rest.';
      ds.state = 'Error'; ds.error = reason; end(job, false, reason);
      return null;
    });
  }
  function cancel(ds) {
    const job = ds.jobId && jobs[ds.jobId];
    if (!job || job.status !== 'running') return { error: 'Nothing is running for this copy.', code: 409 };
    job.cancelled = true;
    try { if (job.proc) job.proc.kill(); } catch (_) {}
    return { ok: true };
  }

  // ── views ──
  function jobView(ds) {
    const job = ds.jobId && jobs[ds.jobId];
    if (!job || job.status !== 'running') return null;
    return { id: 'lidar.' + ds.jobId, kind: job.kind, waiting: !!job.waiting, pct: job.pct == null ? null : pctOf(job), message: job.progress[job.progress.length - 1] || '', info: job.kind === 'download' ? job.info : null };
  }
  const sizeCache = new Map();
  function diskOf(ds, busy) {
    const k = ds.id, c = sizeCache.get(k);
    if (c && c.stamp === ds.updated && !busy) return c.v;
    const dir = dsDir(ds.id);
    const v = { laz: busy && busy.kind === 'download' && busy.info ? busy.info.bytes : treeBytes(path.join(dir, 'laz')), ept: busy && busy.kind === 'build' && c ? c.v.ept : treeBytes(path.join(dir, 'ept')) };
    if (!busy) sizeCache.set(k, { stamp: ds.updated, v });
    return v;
  }
  function view(ds, full) {
    const c = counts(ds), jv = jobView(ds), busy = !!ds.jobId, disk = diskOf(ds, jv);
    const expected = ds.files.reduce((a, f) => a + (f.size || 0), 0);
    const v = { id: ds.id, name: ds.name, state: ds.state, created: ds.created, updated: ds.updated, bbox: ds.bbox, ring: ds.ring, auto: !!ds.auto,
      groups: (ds.groups || []).map(g => ({ key: g.key, name: g.name, project: g.project, workunit: g.workunit, year: g.year, ql: g.ql, whole: !!g.whole, count: g.count })),
      files: c, bytes: { expected, exact: ds.files.every(f => f.exact), laz: disk.laz, ept: disk.ept, disk: disk.laz + disk.ept },
      checked: ds.checked || null, ept: ds.ept || null, points: (ds.ept && ds.ept.points) || (ds.checked && ds.checked.points) || null,
      error: ds.error || null, interrupted: ds.interrupted || null, job: jv,
      eptUrl: ds.state === 'Ready' ? '/api/lidar-local/ept/' + ds.id + '/ept.json' : null,
      can: { download: !busy && c.done < c.total, pause: busy && ds.busy === 'download', cancel: busy, check: !busy && c.done + c.bad > 0, build: !busy && c.total > 0 && c.done === c.total, load: !busy && ds.state === 'Ready', delete: !busy } };
    if (full) v.fileList = ds.files.map(f => ({ name: f.name, size: f.size || 0, exact: !!f.exact, state: f.state, error: f.error || null, group: f.group, check: f.check || null }));
    return v;
  }
  function status() {
    const s = settings(), t = entwine();
    return { ok: true, dir: root, used: used(), limit: Math.round(s.limitGb * GB), limitGb: s.limitGb, free: free(), margin: marginBytes, parallel: s.parallel, threads: s.threads,
      entwine: { found: !!t.path, path: t.path, how: t.how, hint: t.path ? null : (t.hint ? t.hint + ' ' : '') + NO_ENTWINE },
      running: { download: RUN.net ? jobs[RUN.net].dataset : null, build: RUN.build ? jobs[RUN.build].dataset : null, waiting: Q.net.length + Q.build.length } };
  }

  // ── routes ──
  async function find(req, res) {
    let o; try { o = JSON.parse(await body(req)); } catch (_) { return json(res, { ok: false, error: 'Invalid JSON' }, 400); }
    const r = findRing(o.ring);
    if (r.error) return json(res, { ok: false, error: r.error }, 400);
    json(res, { ok: true, jobId: r.id });
    await r.done;
  }
  /** Start a search of the USGS tiles over a ring → { id, job, done: Promise } | { error }. */
  function findRing(ringIn) {
    const o = { ring: ringIn };
    let ring = Array.isArray(o.ring) ? o.ring.filter(lonlat).map(p => [+p[0], +p[1]]) : [];
    if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
    if (ring.length < 3) return { error: 'choose the area first (draw it or pick a saved one)' };
    if (ring.length > MAX_RING) return { error: 'the area has too many corners' };
    const { id, job } = newJob('find', 'Local LiDAR: find the USGS tiles', null);
    const dir = path.join(root, '_find', id);
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'area.json'), { ring });
    try {                                              // the last few searches stay, older ones go
      const all = fs.readdirSync(path.join(root, '_find')).filter(n => ID_RE.test(n) && n !== id).map(n => ({ n, t: fs.statSync(path.join(root, '_find', n)).mtimeMs })).sort((a, b) => b.t - a.t);
      all.slice(8).forEach(x => { if (!jobs[x.n] || jobs[x.n].status !== 'running') fs.rmSync(path.join(root, '_find', x.n), { recursive: true, force: true }); });
    } catch (_) {}
    const done = (async () => {
      const code = await runPython(job, ['find', '--area', path.join(dir, 'area.json'), '--out', path.join(dir, 'found.json')], null);
      const okRes = code === 0 && fs.existsSync(path.join(dir, 'found.json'));
      end(job, okRes && !job.cancelled, why(job, 'The search failed' + (code > 0 ? ` (exit ${code})` : '')));
      return okRes && !job.cancelled;
    })();
    return { id, job, done };
  }
  const foundOf = id => (ID_RE.test(String(id || '')) ? readJson(path.join(root, '_find', id, 'found.json')) : null);
  function findStatus(res, id) {
    const job = ID_RE.test(String(id || '')) && Object.prototype.hasOwnProperty.call(jobs, id) && jobs[id].kind === 'find' ? jobs[id] : null;
    if (!job) return json(res, { ok: false, error: 'Unknown search' }, 404);
    json(res, { ok: true, status: job.status, progress: pctOf(job), message: job.progress[job.progress.length - 1] || '', error: job.error,
      result: job.status === 'done' ? foundOf(id) : null });
  }
  async function create(req, res) {
    let o; try { o = JSON.parse(await body(req)); } catch (_) { return json(res, { ok: false, error: 'Invalid JSON' }, 400); }
    const r = createDataset(o);
    if (r.error) return json(res, { ok: false, error: r.error }, r.code || 400);
    json(res, { ok: true, id: r.ds.id, jobId: r.jobId, dataset: view(r.ds) });
  }
  /** A new copy from a finished search: o = { find, groups: [key…], name, auto, start } (+ extra: fields kept on the copy) → { ds, jobId } | { error }. */
  function createDataset(o, extra) {
    load();
    const found = foundOf(o.find);
    if (!found || !Array.isArray(found.groups)) return { error: 'Find the tiles first' };
    const keys = Array.isArray(o.groups) ? o.groups.map(String) : [];
    const groups = found.groups.filter(g => keys.includes(g.key));
    if (!groups.length) return { error: 'Tick at least one project to take' };
    const area = readJson(path.join(root, '_find', o.find, 'area.json')) || {};
    const files = [], names = new Set();
    groups.forEach((g, gi) => (g.files || []).forEach(f => {
      if (typeof f.url !== 'string' || !/^https?:\/\//i.test(f.url) || f.url.length > 2000) return;
      let name = String(f.name || '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 150);
      if (!/\.(laz|las)$/i.test(name)) return;
      if (names.has(name.toLowerCase())) name = 'g' + (gi + 1) + '_' + name;
      if (names.has(name.toLowerCase())) return;
      names.add(name.toLowerCase());
      files.push({ name, url: f.url, size: num(f.size) && f.size > 0 ? Math.round(f.size) : 0, exact: false, state: 'pending', group: g.key });
    }));
    if (!files.length) return { error: 'Those projects list no files' };
    if (files.length > MAX_FILES) return { error: `That is ${files.length} files, more than one copy can hold (${MAX_FILES}): take a smaller area` };
    const name = String(o.name == null ? '' : o.name).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Local LiDAR';
    const id = newId('l');
    const ds = { id, name, created: new Date().toISOString(), ring: area.ring || null, bbox: found.bbox || null,
      groups: groups.map(g => ({ key: g.key, name: g.name, project: g.project, workunit: g.workunit, year: g.year || null, ql: g.ql || null, crs: g.crs || null, whole: !!g.whole, count: (g.files || []).length })),
      files, state: 'NotStarted', auto: o.auto !== false, error: null, jobId: null, busy: null };
    if (extra) Object.assign(ds, extra);
    fs.mkdirSync(path.join(dsDir(id), 'laz'), { recursive: true }); fs.mkdirSync(path.join(dsDir(id), 'logs'), { recursive: true });
    D.set(id, ds); save(ds);
    let started = null;
    if (o.start) started = startDownload(ds, {});
    return { ds, jobId: started && started.jobId ? started.jobId : null };
  }
  /** Remove ONE copy: its own folder inside the LiDAR folder, with a dataset.json, not a link to somewhere else. */
  function remove(ds) {
    if (ds.jobId) return { error: 'Stop its job first.', code: 409 };
    const dir = path.resolve(root, ds.id);
    let real, realRoot;
    try { real = fs.realpathSync(dir); realRoot = fs.realpathSync(root); } catch (_) { return { error: 'Not found', code: 404 }; }
    if (path.dirname(dir) !== root || path.dirname(real) !== realRoot || path.basename(real) !== ds.id || fs.lstatSync(dir).isSymbolicLink() || !fs.existsSync(path.join(dir, 'dataset.json')))
      return { error: 'That is not a local LiDAR copy.', code: 400 };
    fs.rmSync(dir, { recursive: true, force: true });
    D.delete(ds.id); sizeCache.delete(ds.id); usedCache = null;
    return { ok: true };
  }
  /** GET ept/<id>/<path>: a file of the built cloud. Only inside <dir>/<id>/ept. */
  function serve(req, res, rest) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Range, Content-Type', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges' };
    const no = (code, text) => { res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors)); res.end(text); };
    const i = rest.indexOf('/'), id = i < 0 ? rest : rest.slice(0, i), sub = i < 0 ? '' : rest.slice(i + 1);
    const ds = get(id);
    if (!ds || !sub || /\0|\\/.test(sub) || sub.split('/').some(s => s === '..' || s === '.' || s === '')) return no(404, 'Not found');
    const base = path.resolve(root, id, 'ept'), f = path.resolve(base, sub);
    if (!f.startsWith(base + path.sep)) return no(404, 'Not found');
    fs.realpath(f, (e0, real) => {
      let realBase = base; try { realBase = fs.realpathSync(base); } catch (_) {}
      if (e0 || !real.startsWith(realBase + path.sep)) return no(404, 'Not found');
      fs.stat(real, (err, st) => {
        if (err || !st.isFile()) return no(404, 'Not found');
        const h = Object.assign({ 'Content-Type': MIME[path.extname(real).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Last-Modified': st.mtime.toUTCString(), 'Cache-Control': 'no-cache' }, cors);
        const r = parseRange(req.headers.range, st.size);
        if (r === 'bad') { res.writeHead(416, Object.assign(h, { 'Content-Range': 'bytes */' + st.size })); return res.end(); }
        if (r) { res.writeHead(206, Object.assign(h, { 'Content-Range': `bytes ${r.start}-${r.end}/${st.size}`, 'Content-Length': r.end - r.start + 1 })); }
        else res.writeHead(200, Object.assign(h, { 'Content-Length': st.size }));
        if (req.method === 'HEAD' || st.size === 0) return res.end();
        const s = fs.createReadStream(real, r ? { start: r.start, end: r.end } : {});
        s.on('error', () => res.destroy()); s.pipe(res);
      });
    });
  }
  async function setSettings(req, res) {
    let o; try { o = JSON.parse(await body(req)); } catch (_) { return json(res, { ok: false, error: 'Invalid JSON' }, 400); }
    const cur = readJson(path.join(root, 'settings.json')) || {};
    if (num(o.limitGb) && o.limitGb > 0 && o.limitGb <= 100000) cur.limitGb = o.limitGb;
    if (num(o.parallel)) cur.parallel = Math.min(16, Math.max(1, Math.round(o.parallel)));
    if (num(o.threads)) cur.threads = Math.min(64, Math.max(1, Math.round(o.threads)));
    fs.mkdirSync(root, { recursive: true }); writeJson(path.join(root, 'settings.json'), cur);
    json(res, status());
  }
  async function act(req, res, id, what, query) {
    const ds = get(id);
    if (!ds) return json(res, { ok: false, error: 'Unknown copy' }, 404);
    if (req.method === 'GET' && !what) return json(res, { ok: true, dataset: view(ds, true) });
    if (req.method === 'GET' && what === 'log') {
      const which = { entwine: 'entwine.log', download: 'download.log', check: 'check.log' }[String((query && query.which) || 'entwine')];
      let t = ''; try { t = which ? fs.readFileSync(path.join(dsDir(ds.id), 'logs', which), 'utf8') : ''; } catch (_) {}
      res.writeHead(200, headers({ 'Content-Type': 'text/plain; charset=utf-8' })); return res.end(t || 'Nothing has been written yet.\n');
    }
    if (req.method !== 'POST') return json(res, { ok: false, error: 'not found' }, 404);
    let o = {}; try { const b = await body(req); o = b ? JSON.parse(b) : {}; } catch (_) { return json(res, { ok: false, error: 'Invalid JSON' }, 400); }
    const r = what === 'download' ? startDownload(ds, o) : what === 'check' ? startCheck(ds, { fix: o.fix !== false }) : what === 'build' ? startBuild(ds)
      : what === 'pause' || what === 'cancel' ? cancel(ds) : what === 'delete' ? remove(ds) : { error: 'not found', code: 404 };
    if (r.error) return json(res, { ok: false, error: r.error }, r.code || 400);
    json(res, Object.assign({ ok: true }, r.jobId ? { jobId: r.jobId } : {}, D.has(ds.id) ? { dataset: view(ds) } : {}));
  }

  // ── as a worker job (worker.js kind "lidar"): another FLEX of a shared project asks this computer to make or carry on a copy ──
  // params: { project, action: 'get', name, ring, groups: [key…], auto }  find the tiles over the ring, take the projects with
  //                                                                       those keys, download (then check and build when auto)
  //         { project, action: 'download' | 'check' | 'build', dataset }   a step on a copy made for that project
  // The copy stays on this computer (raw LAZ never goes into the project); it is listed to the project through the worker's
  // heartbeat (listFor). A try after a failure carries on the same copy (ds.workerJob), it does not make a second one.
  const final = msg => Object.assign(new Error(msg), { final: true });
  async function workerJob(params, ctx) {
    load();
    const p = params || {}, project = String(p.project || '');
    if (!ID_RE.test(project)) throw final('The job names no project.');
    let ds = [...D.values()].find(d => d.workerJob && d.workerJob === ctx.jobId) || null, action = String(p.action || '');
    if (ds && action === 'get') action = 'download';
    if (!ds && action === 'get') {
      ctx.progress(1, 'Asking USGS which LiDAR covers the area');
      const f = findRing(p.ring);
      if (f.error) throw final(f.error);
      const onAbort = () => { f.job.cancelled = true; try { if (f.job.proc) f.job.proc.kill(); } catch (_) {} };
      ctx.signal.addEventListener('abort', onAbort);
      const okFind = await f.done;
      ctx.signal.removeEventListener('abort', onAbort);
      if (ctx.signal.aborted) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
      if (!okFind) throw new Error(f.job.error || 'The search failed.');
      const found = foundOf(f.id) || {}, keys = (Array.isArray(p.groups) ? p.groups.map(String) : []).filter(k => (found.groups || []).some(g => g.key === k));
      if (!keys.length) throw final('The LiDAR projects asked for were not found over this area here.');
      const r = createDataset({ find: f.id, groups: keys, name: p.name, auto: p.auto !== false, start: true }, { project, workerJob: ctx.jobId });
      if (r.error) throw final(r.error);
      ds = r.ds;
      ctx.log(`Made the copy “${ds.name}” (${ds.files.length} files)`);
    } else {
      if (!ds) { ds = get(p.dataset); if (!ds || ds.project !== project) throw final('That copy is not on this computer for this project.'); }
      if (!ds.jobId) {
        const r = action === 'download' ? (counts(ds).done === ds.files.length && ds.files.length ? null : startDownload(ds, {}))
          : action === 'check' ? startCheck(ds, { fix: true }) : action === 'build' ? startBuild(ds) : { error: 'Unknown step.', code: 400 };
        if (r && r.error) throw final(r.error);
      }
    }
    const onAbort = () => { cancel(ds); };
    ctx.signal.addEventListener('abort', onAbort);
    const share = { download: [0, 70], check: [70, 80], build: [80, 99] };
    let last = '';
    while (ds.jobId && D.has(ds.id)) {
      const job = jobs[ds.jobId];
      if (job) {
        const [a, b] = p.action === 'get' && ds.auto ? share[job.kind] || [0, 99] : [0, 99], pc = job.pct == null ? 0 : pctOf(job);
        const msg = (job.waiting ? 'Waiting for the job before it' : (job.kind === 'check' ? 'Checking: ' : job.kind === 'build' ? 'Building: ' : '') + (job.progress[job.progress.length - 1] || 'Working'));
        ctx.progress(a + (b - a) * (pc || 0) / 100, msg);
        if (msg !== last && !job.live) { ctx.log(msg); last = msg; }
      }
      await new Promise(r => setTimeout(r, pollMs));
    }
    ctx.signal.removeEventListener('abort', onAbort);
    if (ctx.signal.aborted) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
    const c = counts(ds);
    const what = `“${ds.name}”: ${c.done} of ${c.total} files, ${ds.state === 'Ready' ? 'built' + (ds.ept && ds.ept.points ? ', ' + ds.ept.points + ' points' : '') : ds.state}`;
    const wanted = action === 'build' || (action === 'get' && ds.auto) ? 'Ready' : action === 'check' ? null : 'Downloaded';
    if (ds.error && ds.state !== 'Ready') throw (String(ds.error).includes(NO_ENTWINE) ? final : m => new Error(m))(what + '. ' + ds.error);   // no Entwine: another try would not help
    if (wanted && ds.state !== wanted && !(wanted === 'Downloaded' && ds.state === 'Ready')) throw new Error(what + '.');
    return { summary: what + '. The copy stays on the worker (Local LiDAR).' };
  }
  /** The copies made for a project, as the worker's heartbeat lists them to that project (no folders, no file names). */
  function listFor(project) {
    load();
    return [...D.values()].filter(d => d.project && d.project === project).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 30).map(d => {
      const v = view(d);
      return { id: v.id, name: v.name, state: v.state, files: v.files, disk: v.bytes.disk, expected: v.bytes.expected, points: v.points, error: v.error,
        job: v.job ? { kind: v.job.kind, pct: v.job.pct, waiting: v.job.waiting } : null, can: { download: v.can.download, check: v.can.check, build: v.can.build } };
    });
  }

  /** /api/lidar-local/<rest> */
  function handle(req, res, rest, query) {
    const fail = e => { try { json(res, { ok: false, error: e.message || String(e) }, 500); } catch (_) {} };
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Range' }); return res.end(); }
      if ((req.method === 'GET' || req.method === 'HEAD') && rest.startsWith('ept/')) return serve(req, res, rest.slice(4));
      if (req.method === 'GET' && rest === 'status') return json(res, status());
      if (req.method === 'POST' && rest === 'settings') return void setSettings(req, res).catch(fail);
      if (req.method === 'POST' && rest === 'find') return void find(req, res).catch(fail);
      if (req.method === 'GET' && rest.startsWith('find/')) return findStatus(res, rest.slice(5));
      if (req.method === 'GET' && rest === 'datasets') { load(); return json(res, { ok: true, datasets: [...D.values()].map(d => view(d)).sort((a, b) => String(b.created).localeCompare(String(a.created))) }); }
      if (req.method === 'POST' && rest === 'datasets') return void create(req, res).catch(fail);
      const m = /^datasets\/([^/]+)(?:\/(download|pause|check|build|cancel|delete|log))?$/.exec(rest);
      if (m) return void act(req, res, m[1], m[2] || '', query).catch(fail);
      return json(res, { ok: false, error: 'not found' }, 404);
    } catch (e) { return fail(e); }
  }
  return { jobs, pctOf, handle, status, root, workerJob, listFor, datasets: () => { load(); return [...D.values()]; } };
}

module.exports = lidarLocalApi;
Object.assign(module.exports, { resolveEntwine, toolEnv, entwinePct, parseRange, downloadLine, NO_ENTWINE });
