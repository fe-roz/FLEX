// worker.js — any FLEX can be a worker for a shared project: jobs are files in the project folder.
//
// A friend's FLEX asks for a job by writing a request file into the project's .flex folder; a FLEX switched on
// as a worker (for example a GPU machine) sees the request when the synced folder brings it, runs it, and writes
// its progress and the results back into the project. Nothing goes through a server or an online service: the
// shared folder (Google Drive, Dropbox, a USB disk…) carries everything, so a worker that is off simply leaves
// the jobs waiting.
//
// As with .flex/logs, every file has exactly one writer, so two computers never overwrite each other's file
// and a sync service never has a conflict to resolve:
//
//   <project>/.flex/jobs/<job id>/request.json        written once by the FLEX that asked (kind, params, label, who, key)
//   <project>/.flex/jobs/<job id>/cancel.json         written by the FLEX that asked, to stop it
//   <project>/.flex/jobs/<job id>/claim-<dev>.json    a worker's claim; the earliest claim wins, the others step back
//   <project>/.flex/jobs/<job id>/state-<dev>.json    that worker's progress: status, percent, message, attempts, results
//   <project>/.flex/workers/<dev>.json                the worker's heartbeat, about once a minute: when it last checked in,
//                                                     what it can run, the job it is on, percent done, estimated finish
//
// <dev> is FLEX's random id for the computer (library.device()), never its hostname; the worker is shown by the
// FLEX name its owner gives it. Whether this computer is a worker, its name and the projects it serves are kept
// in user_files/worker.json, which stays on this computer.
//
// Retries are capped: a job that fails is tried again after a pause (1 min, then 10 min) and is given up after
// MAX_ATTEMPTS tries, also when the worker was stopped in the middle of it. (The old LAN backend retried without a
// cap and piled up thousands of failed builds.) A request for the same kind and settings as a job that is waiting,
// running or done is answered by that job instead of a second run.
//
// Regular tasks (periodic: { [name]: { label, everyMs, run(pid, projectDir) → { ok?, note? } } }) run by themselves for each
// project served, once switched on in worker.json (tasks: { [name]: true }): the hourly CalTopo backup. When each last ran
// stays in user_files/worker-periodic.json; the heartbeat shows it. A failed run is tried again after 15 minutes.
//
// The job kinds are handlers given by server.js: { [kind]: { label, run(ctx) → { results?: [paths in the project], summary? } } }
// with ctx = { params, projectDir, jobId, progress(pct, message), signal (AbortSignal), log(line) }.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const JOB_RE = /^j[a-z0-9]{6,30}$/;
const DEV_RE = /^[A-Za-z0-9_-]{1,40}$/;
const KIND_RE = /^[a-z][a-z0-9_-]{0,30}$/;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [60e3, 10 * 60e3];
const BEAT_MS = 60e3;
const POLL_MS = 15e3;
const CLAIM_SETTLE_MS = 120e3;         // wait this long after claiming, so a claim from another worker can sync in (Drive: a minute or two)
const ONLINE_MS = 5 * 60e3;            // a heartbeat this recent counts as online (sync services take a minute or two)
const TAKEOVER_MS = 15 * 60e3;         // a job whose worker has been silent this long (or switched off) may be taken over by another worker
const MAX_PARAMS = 64 << 10;
const VERSION = 1;

/** The same settings always give the same key, whatever the order of their fields. */
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
const keyOf = (kind, params) => crypto.createHash('sha256').update(kind + '\n' + stable(params || {})).digest('hex').slice(0, 32);
const newId = now => 'j' + now.toString(36) + crypto.randomBytes(4).toString('hex');

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
function writeJson(f, d) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = path.join(path.dirname(f), '.' + path.basename(f) + '.' + process.pid + '.part');
  fs.writeFileSync(tmp, JSON.stringify(d, null, 1)); fs.renameSync(tmp, f);
}
// Text a job writes into the shared folder (its log, message, error, summary) must not carry this computer's
// details: folder paths name the account and where FLEX is installed. Known folders become short labels, and any
// other home folder loses its user name.
const os = require('os');
function makeScrub(dirs) {
  const pairs = dirs.filter(([d]) => d && d.length > 3).sort((a, b) => b[0].length - a[0].length);
  return text => {
    let t = String(text == null ? '' : text);
    for (const [d, label] of pairs) t = t.split(d).join(label);
    return t.replace(/\/(?:home|Users)\/[^/\s'"]+/g, '~').replace(/[A-Za-z]:\\Users\\[^\\\s'"]+/g, '~');
  };
}
const cleanName = s => String(s == null ? '' : s).replace(/[\x00-\x1f<>]/g, '').trim().slice(0, 60);

/** One job's files → what everyone sees: the request, and the state written by the worker whose claim won. */
function jobView(dir, id, nowMs) {
  const req = readJson(path.join(dir, 'request.json'));
  if (!req || req.id !== id) return null;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) {}
  const claims = [], states = {};
  for (const n of names) {
    let m = /^claim-([A-Za-z0-9_-]{1,40})\.json$/.exec(n);
    if (m) { const c = readJson(path.join(dir, n)); if (c && c.dev === m[1] && Number.isFinite(c.at)) claims.push(c); continue; }
    m = /^state-([A-Za-z0-9_-]{1,40})\.json$/.exec(n);
    if (m) { const s = readJson(path.join(dir, n)); if (s && s.dev === m[1]) states[m[1]] = s; }
  }
  claims.sort((a, b) => a.at - b.at || (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0));
  // A worker that went silent mid-job can be taken over: the later claim names it (takeover), and its claim stops counting.
  const gone = new Set(claims.filter(c => DEV_RE.test(c.takeover || '') && c.takeover !== c.dev).map(c => c.takeover));
  const live = claims.filter(c => !gone.has(c.dev));
  const winner = live.length ? live[0].dev : null;
  const st = winner ? states[winner] || null : null;
  const cancelled = fs.existsSync(path.join(dir, 'cancel.json'));
  let status = st ? st.status : 'waiting';
  if (cancelled && (status === 'waiting' || status === 'claimed')) status = 'cancelled';
  return {
    id, kind: req.kind, label: req.label || req.kind, params: req.params || {}, key: req.key, who: req.who || '', requestedAt: req.at || null, askedBy: req.dev || null,
    worker: winner, status, pct: st && Number.isFinite(st.pct) ? st.pct : status === 'done' ? 100 : 0, message: st ? st.message || '' : '',
    attempts: st ? st.attempts || 0 : 0, nextTry: st ? st.nextTry || null : null, error: st ? st.error || null : null,
    results: st && Array.isArray(st.results) ? st.results : [], summary: st ? st.summary || '' : '',
    started: st ? st.started || null : null, ended: st ? st.ended || null : null, eta: st ? st.eta || null : null,
    cancelRequested: cancelled, claims: live.map(c => c.dev), takenFrom: [...gone], now: nowMs,
  };
}

module.exports = function makeWorker({ library, userFiles, handlers = {}, shares = {}, collectors = {}, periodic = {}, now = () => Date.now(), pollMs = POLL_MS, beatMs = BEAT_MS,
  settleMs = CLAIM_SETTLE_MS, backoffMs = BACKOFF_MS, log = () => {} }) {
  const CONFIG = path.join(userFiles, 'worker.json');
  const COLLECTED = path.join(userFiles, 'worker-collected.json');     // jobs whose results this computer has taken in
  const PERIODIC = path.join(userFiles, 'worker-periodic.json');       // when each regular task last ran, per project
  const RETRY_TASK_MS = 15 * 60e3;
  const me = () => library.device();
  let timer = null, running = false, beatAt = 0, busy = null, ticking = false;     // busy: { pid, id, kind, label, pct, message, started, abort }

  // ── This computer's own settings (never shared) ──────────────────────────────
  function config() {
    const c = readJson(CONFIG) || {};
    const tasks = {}; Object.keys(periodic).forEach(k => { tasks[k] = !!(c.tasks && c.tasks[k]); });          // regular tasks: off until switched on
    return { enabled: !!c.enabled, name: cleanName(c.name), projects: Array.isArray(c.projects) ? c.projects.filter(p => DEV_RE.test(p)) : [], tasks };
  }
  function setConfig(o) {
    const c = config();
    if ('enabled' in o) c.enabled = !!o.enabled;
    if ('name' in o) c.name = cleanName(o.name);
    if ('projects' in o) c.projects = (Array.isArray(o.projects) ? o.projects : []).filter(p => DEV_RE.test(p)).slice(0, 200);
    if (o.tasks && typeof o.tasks === 'object') Object.keys(periodic).forEach(k => { if (k in o.tasks) c.tasks[k] = !!o.tasks[k]; });
    fs.mkdirSync(userFiles, { recursive: true });
    writeJson(CONFIG, c);
    if (c.enabled) start(); else stop();
    return c;
  }

  const jobsDir = d => path.join(d, '.flex', 'jobs');
  const workersDir = d => path.join(d, '.flex', 'workers');
  function projectDir(pid) { const d = DEV_RE.test(pid || '') ? library.projDir(pid) : null; return d && fs.existsSync(path.join(d, '.flex')) ? d : null; }

  function listJobs(d) {
    let ids = [];
    try { ids = fs.readdirSync(jobsDir(d)).filter(n => JOB_RE.test(n)); } catch (_) {}
    const t = now();
    return ids.map(id => jobView(path.join(jobsDir(d), id), id, t)).filter(Boolean).sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));
  }
  function listWorkers(d) {
    let names = [];
    try { names = fs.readdirSync(workersDir(d)); } catch (_) {}
    const t = now(), out = [];
    for (const n of names) {
      const m = /^([A-Za-z0-9_-]{1,40})\.json$/.exec(n); if (!m) continue;
      const b = readJson(path.join(workersDir(d), n)); if (!b || b.dev !== m[1] || !Number.isFinite(b.at)) continue;
      out.push({ tasks: b.tasks && typeof b.tasks === 'object' ? b.tasks : {}, dev: b.dev, name: cleanName(b.name) || 'A FLEX worker', at: b.at, online: b.state !== 'off' && t - b.at < Math.max(ONLINE_MS, 3 * (b.every || 60) * 1000),
        kinds: Array.isArray(b.kinds) ? b.kinds.filter(k => KIND_RE.test(k)) : [], shared: b.shared && typeof b.shared === 'object' ? b.shared : {}, job: b.job || null, queued: b.queued || 0, me: b.dev === me() });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  // ── Asking for a job (any FLEX) ──────────────────────────────────────────────
  function submit(pid, { kind, params, label, who } = {}) {
    const d = projectDir(pid);
    if (!d) throw new Error('This project has no folder on this computer.');
    if (!KIND_RE.test(kind || '')) throw new Error('Unknown kind of job.');
    if (Buffer.byteLength(stable(params || {})) > MAX_PARAMS) throw new Error('The job settings are too large.');
    const key = keyOf(kind, params);
    const same = listJobs(d).find(j => j.key === key && j.kind === kind && ['waiting', 'claimed', 'running', 'retrying', 'done'].includes(j.status) && !j.cancelRequested
      && (j.status !== 'done' || (j.results.length > 0 && j.results.every(r => fs.existsSync(path.join(d, r))))));   // a done job with nothing in the project (a step on the worker) is asked again
    if (same) return { job: same, existing: true };
    const t = now(), id = newId(t);
    writeJson(path.join(jobsDir(d), id, 'request.json'), { v: VERSION, id, kind, params: params || {}, key, label: cleanName(label) || kind, who: cleanName(who), dev: me(), at: t });
    return { job: jobView(path.join(jobsDir(d), id), id, now()), existing: false };
  }
  function cancel(pid, id, who) {
    const d = projectDir(pid);
    if (!d || !JOB_RE.test(id || '')) throw new Error('Unknown job.');
    const dir = path.join(jobsDir(d), id);
    const req = readJson(path.join(dir, 'request.json'));
    if (!req) throw new Error('Unknown job.');
    writeJson(path.join(dir, 'cancel.json'), { id, who: cleanName(who), dev: me(), at: now() });
    if (busy && busy.id === id) busy.abort.abort();
    return jobView(dir, id, now());
  }
  function status(pid) {
    const d = projectDir(pid);
    if (!d) return { workers: [], jobs: [], me: me() };
    const got = readJson(COLLECTED) || {};
    return { workers: listWorkers(d), jobs: listJobs(d).map(j => Object.assign(j, { askedHere: j.askedBy === me(), collected: !!got[j.id], collectable: !!collectors[j.kind] })), me: me() };
  }
  /** Take a finished job's results into this computer (an area package into its areas, …): once per job. */
  async function collect(pid, id) {
    const d = projectDir(pid);
    if (!d || !JOB_RE.test(id || '')) throw new Error('Unknown job.');
    const j = jobView(path.join(jobsDir(d), id), id, now());
    if (!j) throw new Error('Unknown job.');
    if (j.status !== 'done') throw new Error('The job has not finished.');
    const got = readJson(COLLECTED) || {};
    if (got[id]) return { job: j, already: true };
    const c = collectors[j.kind];
    let out = null;
    if (c) {
      const files = j.results.map(r => path.resolve(d, r)).filter(f => f.startsWith(path.resolve(d) + path.sep));
      if (files.some(f => !fs.existsSync(f))) throw new Error('The results have not reached this computer yet (the shared folder is still syncing).');
      out = await c(j, d, files);
    }
    got[id] = now();
    const keys = Object.keys(got); if (keys.length > 2000) keys.sort((a, b) => got[a] - got[b]).slice(0, keys.length - 2000).forEach(k => delete got[k]);
    fs.mkdirSync(userFiles, { recursive: true }); writeJson(COLLECTED, got);
    return { job: j, already: false, out };
  }

  // ── Being a worker ───────────────────────────────────────────────────────────
  const served = () => { const c = config(); return c.enabled ? c.projects.map(pid => ({ pid, dir: projectDir(pid) })).filter(p => p.dir) : []; };
  const statePath = (d, id) => path.join(jobsDir(d), id, 'state-' + me() + '.json');
  const scrub = makeScrub([[path.resolve(__dirname), '<FLEX>'], [path.resolve(userFiles), '<user files>'], [os.tmpdir(), '<tmp>'], [os.homedir(), '~']]);
  const scrubState = (d, s) => {
    const o = Object.assign({}, s);
    for (const k of ['message', 'error', 'summary']) if (typeof o[k] === 'string') o[k] = scrub(o[k].split(d).join('<project>'));
    if (Array.isArray(o.log)) o.log = o.log.map(l => scrub(String(l).split(d).join('<project>')));
    return o;
  };
  const writeState = (d, id, s) => writeJson(statePath(d, id), Object.assign({ v: VERSION, id, dev: me() }, scrubState(d, s)));

  function beat(force) {
    if (!running) return;
    const t = now();
    if (!force && t - beatAt < beatMs) return;
    beatAt = t;
    const c = config();
    for (const { pid, dir } of served()) {
      const queued = listJobs(dir).filter(j => handlers[j.kind] && ['waiting', 'claimed', 'retrying'].includes(j.status)).length;
      const job = busy && busy.pid === pid ? { id: busy.id, kind: busy.kind, label: busy.label, pct: busy.pct, message: scrub(String(busy.message).split(dir).join('<project>')), started: busy.started, eta: etaOf(busy) } : null;
      const ran = readJson(PERIODIC) || {}, tasks = {};
      Object.keys(periodic).filter(k => c.tasks[k]).forEach(k => { const r = ran[k + '|' + pid] || {}; tasks[k] = { label: periodic[k].label || k, every: Math.round(periodic[k].everyMs / 1000), at: r.at || null, ok: r.ok !== false, note: scrub(String(r.note || '').split(dir).join('<project>')) }; });
      writeJson(path.join(workersDir(dir), me() + '.json'), { v: VERSION, dev: me(), name: c.name, at: t, every: Math.round(beatMs / 1000), state: c.enabled ? 'on' : 'off',
        kinds: Object.keys(handlers).filter(k => KIND_RE.test(k)), job, queued, tasks, shared: sharedFor(pid, dir) });
    }
  }
  /** What this worker lists to a project besides its jobs (shares: { name: pid => data }, e.g. the Local LiDAR copies made for it), trimmed of folders. */
  function sharedFor(pid, dir) {
    const out = {};
    for (const k of Object.keys(shares)) {
      try { const v = shares[k](pid); if (v != null) out[k] = JSON.parse(scrub(JSON.stringify(v).split(JSON.stringify(dir).slice(1, -1)).join('<project>'))); } catch (_) {}
    }
    return out;
  }
  function etaOf(b) {
    if (!b || !(b.pct > 2) || b.pct >= 100) return null;
    const spent = now() - b.started;
    return Math.round(b.started + spent * 100 / b.pct);
  }

  /** After a restart: a job this worker was running when it stopped is counted as a failed try. */
  function recover() {
    for (const { dir } of served())
      for (const j of listJobs(dir)) {
        if (j.worker !== me() || j.status !== 'running' || (busy && busy.id === j.id)) continue;                 // a claimed job not yet started just starts later
        const s = readJson(statePath(dir, j.id)) || {};
        failed(dir, j, s, Math.max(1, s.attempts || 0), 'FLEX stopped while the job was running.');
      }
  }
  function failed(dir, j, s, attempts, error, final) {
    const t = now();
    if (final) writeState(dir, j.id, Object.assign({}, s, { status: 'failed', attempts, error, ended: t, nextTry: null, message: 'Stopped: trying again would not help.' }));
    else if (attempts >= MAX_ATTEMPTS) writeState(dir, j.id, Object.assign({}, s, { status: 'failed', attempts, error, ended: t, nextTry: null, message: `Gave up after ${attempts} tries.` }));
    else writeState(dir, j.id, Object.assign({}, s, { status: 'retrying', attempts, error, ended: t, nextTry: t + backoffMs[Math.min(attempts - 1, backoffMs.length - 1)],
      message: `Try ${attempts} of ${MAX_ATTEMPTS} failed; trying again later.` }));
  }

  /** Regular tasks (the hourly CalTopo backup …): each switched-on task, for each project served, when it is due. */
  let tasking = false;
  async function runTasks() {
    if (tasking) return; tasking = true;
    try {
      const c = config();
      for (const k of Object.keys(periodic).filter(x => c.tasks[x]))
        for (const { pid, dir } of served()) {
          const ran = readJson(PERIODIC) || {}, r = ran[k + '|' + pid] || {}, t = now();
          if (r.at && t - r.at < (r.ok === false ? Math.min(RETRY_TASK_MS, periodic[k].everyMs) : periodic[k].everyMs)) continue;
          let res;
          try { const o = (await periodic[k].run(pid, dir)) || {}; res = { at: now(), ok: o.ok !== false, note: String(o.note || '').slice(0, 300) }; }
          catch (e) { res = { at: now(), ok: false, note: String(e && e.message || e).slice(0, 300) }; }
          const all = readJson(PERIODIC) || {}; all[k + '|' + pid] = res;
          fs.mkdirSync(userFiles, { recursive: true }); writeJson(PERIODIC, all);
          log(`[worker] ${periodic[k].label || k}: ${res.ok ? 'ok' : 'failed'}${res.note ? ' (' + res.note + ')' : ''}`);
        }
    } finally { tasking = false; }
  }

  /** Pick the next job this worker can run: claim it, wait for other claims to sync, then run it. */
  async function tick() {
    if (ticking || !running) return; ticking = true;
    try {
      beat(false);
      runTasks().catch(e => log('[worker] ' + (e && e.message || e)));      // beside the jobs, not after them: a long job doesn't hold the backup
      if (busy) {                                                           // asked to stop it?
        const bd = served().find(p => p.pid === busy.pid);
        if (bd && fs.existsSync(path.join(jobsDir(bd.dir), busy.id, 'cancel.json'))) busy.abort.abort();
        else if (bd) {                                                      // an earlier claim synced in late: step back
          const jv = jobView(path.join(jobsDir(bd.dir), busy.id), busy.id, now());
          if (jv && jv.worker && jv.worker !== me()) { busy.yielded = true; busy.abort.abort(); log(`[worker] ${busy.id}: ${jv.worker} claimed it first; stepping back`); }
        }
        return;
      }
      const t = now();
      for (const { pid, dir } of served()) {
        const jobs = listJobs(dir).filter(j => handlers[j.kind]).sort((a, b) => (a.requestedAt || 0) - (b.requestedAt || 0));
        const workersOf = new Map(); try { fs.readdirSync(workersDir(dir)).forEach(n => { const b = readJson(path.join(workersDir(dir), n)); if (b && b.dev && Number.isFinite(b.at)) workersOf.set(b.dev, b); }); } catch (_) {}
        for (const j of jobs) {
          const jd = path.join(jobsDir(dir), j.id);
          const mine = j.claims.includes(me());
          if (j.cancelRequested) {
            if (j.worker === me() && !['done', 'failed', 'cancelled'].includes(j.status)) writeState(dir, j.id, Object.assign(readJson(statePath(dir, j.id)) || {}, { status: 'cancelled', ended: t, message: 'Cancelled.' }));
            continue;
          }
          if (j.worker && j.worker !== me()) {                                  // another worker won the claim…
            if (mine) { const sp = statePath(dir, j.id); try { if ((readJson(sp) || {}).status === 'claimed') fs.unlinkSync(sp); } catch (_) {} continue; }   // lost the claim: tidy up
            if (!['claimed', 'running', 'retrying'].includes(j.status)) continue;
            const w = workersOf.get(j.worker);                                   // …but has it gone silent (or been switched off)?
            if (w && w.state !== 'off' && t - w.at < TAKEOVER_MS) continue;
            if (!w && t - (j.requestedAt || 0) < TAKEOVER_MS) continue;
            const prev = readJson(path.join(jd, 'state-' + j.worker + '.json')) || {};
            const tries = Math.max(prev.attempts || 0, j.status === 'running' ? 1 : 0);            // a run cut off counts as a try
            writeJson(path.join(jd, 'claim-' + me() + '.json'), { id: j.id, dev: me(), at: t, takeover: j.worker });
            if (tries >= MAX_ATTEMPTS) writeState(dir, j.id, { status: 'failed', attempts: tries, ended: t, error: prev.error || 'The worker running it stopped answering.', message: `Gave up after ${tries} tries.` });
            else writeState(dir, j.id, { status: 'claimed', attempts: tries, claimedAt: t, message: `Taken over from a worker that stopped answering${tries ? ` (try ${tries} counted)` : ''}.` });
            log(`[worker] took over ${j.id} from ${j.worker}`);
            continue;
          }
          if (j.status === 'waiting' && !mine) {
            writeJson(path.join(jd, 'claim-' + me() + '.json'), { id: j.id, dev: me(), at: t });
            writeState(dir, j.id, { status: 'claimed', attempts: 0, claimedAt: t, message: 'Claimed; starting shortly.' });
            continue;
          }
          const s = readJson(statePath(dir, j.id)) || {};
          if (j.status === 'claimed' && t - (s.claimedAt || 0) >= settleMs) { run(pid, dir, j, s); return; }
          if (j.status === 'retrying' && s.nextTry && t >= s.nextTry) { run(pid, dir, j, s); return; }
        }
      }
    } catch (e) { log('[worker] ' + (e && e.message || e)); }
    finally { ticking = false; }
  }

  function run(pid, dir, j, s) {
    const h = handlers[j.kind], abort = new AbortController(), t = now();
    const attempts = (s.attempts || 0) + 1, lines = [];
    busy = { pid, id: j.id, kind: j.kind, label: j.label, pct: 0, message: 'Starting', started: t, abort };
    const save = extra => writeState(dir, j.id, Object.assign({ status: 'running', attempts, started: t, claimedAt: s.claimedAt, pct: busy.pct, message: busy.message, eta: etaOf(busy) }, extra));
    save({});
    beat(true);
    let lastSave = 0;
    const ctx = {
      params: j.params, projectDir: dir, jobId: j.id, signal: abort.signal,
      log: line => { lines.push(String(line)); if (lines.length > 500) lines.shift(); },
      progress: (pct, message) => {
        if (Number.isFinite(pct)) busy.pct = Math.max(0, Math.min(99, Math.round(pct)));
        if (message != null) busy.message = String(message).slice(0, 200);
        if (now() - lastSave > 5000) { lastSave = now(); save({}); }
      },
    };
    const done = (async () => {
      try {
        const r = (await h.run(Object.assign(ctx, { from: config().name }))) || {};
        if (abort.signal.aborted) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
        const results = (Array.isArray(r.results) ? r.results : []).map(p => path.relative(dir, path.resolve(dir, p)).split(path.sep).join('/')).filter(p => p && !p.startsWith('..'));
        writeState(dir, j.id, { status: 'done', attempts, started: t, ended: now(), pct: 100, message: 'Done.', results, summary: String(r.summary || '').slice(0, 500), log: lines.slice(-50) });
      } catch (e) {
        if (busy.yielded) {                                                  // another worker's earlier claim won: leave it to that one
          try { fs.unlinkSync(path.join(jobsDir(dir), j.id, 'state-' + me() + '.json')); } catch (_) {}
        } else if (busy.stopping) {
          // Switched off mid-job: not the job's fault. Hand it back (drop this worker's claim and state) so it waits for
          // this or another worker, without counting a try.
          for (const f of ['claim-' + me() + '.json', 'state-' + me() + '.json']) try { fs.unlinkSync(path.join(jobsDir(dir), j.id, f)); } catch (_) {}
        } else if (abort.signal.aborted || (e && e.cancelled)) writeState(dir, j.id, { status: 'cancelled', attempts, started: t, ended: now(), pct: busy.pct, message: 'Cancelled.', log: lines.slice(-50) });
        else failed(dir, j, { started: t, claimedAt: s.claimedAt, log: lines.slice(-50) }, attempts, String(e && e.message || e).slice(0, 500), !!(e && e.final));
      } finally { busy = null; beat(true); }
    })();
    return done;
  }

  function start() {
    if (running || !config().enabled) return;
    running = true;
    recover();
    beat(true);
    timer = setInterval(() => { tick(); }, pollMs);
    if (timer.unref) timer.unref();
  }
  function stop() {
    running = false;
    if (timer) { clearInterval(timer); timer = null; }
    if (busy) { busy.stopping = true; busy.abort.abort(); }
    // Say so in the heartbeat at once, so the others show the worker as off instead of waiting for it to go stale.
    const c = config(), t = now();
    for (const { pid, dir } of (c.projects || []).map(pid => ({ pid, dir: projectDir(pid) })).filter(p => p.dir)) {
      const f = path.join(workersDir(dir), me() + '.json');
      const b = readJson(f);
      if (b && b.dev === me()) writeJson(f, Object.assign(b, { state: 'off', at: t, job: null }));
    }
  }

  const taskLabels = () => { const o = {}; Object.keys(periodic).forEach(k => { o[k] = periodic[k].label || k; }); return o; };
  // ── HTTP: /api/worker/… ──────────────────────────────────────────────────────
  const json = (res, d, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(d)); };
  function body(req) {
    return new Promise((resolve, reject) => {
      let n = 0; const parts = [];
      req.on('data', c => { n += c.length; if (n > MAX_PARAMS * 2) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(new Error('bad JSON')); } });
      req.on('error', reject);
    });
  }
  /**
   *   GET  /api/worker/status?project=<id>   the project's workers (online or not) and jobs
   *   POST /api/worker/submit                { project, kind, params, label, who } → { job, existing }
   *   POST /api/worker/cancel                { project, id, who }
   *   POST /api/worker/collect               { project, id } → a done job's results taken into this computer (once)
   *   GET  /api/worker/config                this computer as a worker: { enabled, name, projects, kinds }
   *   POST /api/worker/config                { enabled?, name?, projects?, tasks?: { [task]: on } }
   */
  async function handle(req, res, rest, query) {
    try {
      if (rest === 'status' && req.method === 'GET') return json(res, Object.assign({ ok: true }, status(String((query || {}).project || ''))));
      if (rest === 'config' && req.method === 'GET') return json(res, Object.assign({ ok: true, kinds: Object.keys(handlers), taskLabels: taskLabels(), running }, config()));
      if (rest === 'config' && req.method === 'POST') return json(res, Object.assign({ ok: true, kinds: Object.keys(handlers), taskLabels: taskLabels() }, setConfig(await body(req)), { running }));
      if (rest === 'submit' && req.method === 'POST') { const b = await body(req); return json(res, Object.assign({ ok: true }, submit(String(b.project || ''), b))); }
      if (rest === 'collect' && req.method === 'POST') { const b = await body(req); return json(res, Object.assign({ ok: true }, await collect(String(b.project || ''), String(b.id || '')))); }
      if (rest === 'cancel' && req.method === 'POST') { const b = await body(req); return json(res, { ok: true, job: cancel(String(b.project || ''), String(b.id || ''), b.who) }); }
      return json(res, { ok: false, error: 'not found' }, 404);
    } catch (e) { return json(res, { ok: false, error: String(e && e.message || e) }, 400); }
  }

  return { handle, config, setConfig, submit, cancel, status, collect, tick, runTasks, start, stop, recover, beat, get busy() { return busy; }, MAX_ATTEMPTS };
};
module.exports.keyOf = keyOf;
module.exports.makeScrub = makeScrub;
module.exports.stable = stable;
module.exports.jobView = jobView;
