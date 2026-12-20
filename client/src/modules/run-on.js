// run-on.js — "Run on: this computer / server" beside a run button, and the worker's jobs in the Jobs panel.
//
// The server is a FLEX switched on as a worker for the open project (worker.js): jobs go to it as files in the
// shared project folder, and it reports through a heartbeat file there. This page reads both through
// GET /api/worker/status?project=<id> (every 30 s; every 5 s while a job asked from here is open).
//
//   - The server choice is greyed out, with the reason on hover, when it can't run there: no project folder, no worker
//     has checked in, the worker is offline, it can't run that kind of job, or the point cloud is only on this computer.
//   - A job asked from here gets a row in the Jobs panel ("Server: Process: Test Area"): waiting, running with its
//     percent, retrying, done or failed; Cancel writes the project's cancel file.
//   - When it is done, its results are taken into this computer once (POST /api/worker/collect: an area package into
//     the processed areas …), then "flex-worker-collected" (detail: { kind, job }) is fired.
//   - The Jobs panel's foot shows the worker ("Server: Test Rig · online · 1 queued"); a click opens the worker settings:
//     use this computer as a worker for the open project, and its FLEX name.
//
// window._runOn = { attach(host, kind, opts?), paint(host, kind, opts?), choice(kind), serverState(kind, opts?),
//   submit(kind, params, label) → { ok, job, existing, worker, error }, refresh(), status(), openSettings(), pure }
//   opts = { lidar: [urls] }.   Node (tools/test_run_on.js): module.exports = pure.
(function (root) {
  'use strict';

  // ── Pure ─────────────────────────────────────────────────────────────────
  const KIND_LABEL = { area: 'Process area', check: 'Worker check', lidar: 'Local LiDAR' };
  const ONLINE_MS = 5 * 60e3;
  function ago(ms) { const m = Math.round(ms / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 48 * 60 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; }
  /** A point cloud this FLEX serves itself (localhost): the worker can't read it. */
  function localOnly(url) {
    try { const h = new URL(String(url), 'http://localhost/').hostname.replace(/^\[|\]$/g, ''); return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost'); }
    catch (_) { return false; }
  }
  /** Can the server run this kind of job now? → { ok, why, worker } (worker: the one that would run it). */
  function serverState(st, kind, opts, now) {
    opts = opts || {}; now = now || Date.now();
    if (!st || !st.project) return { ok: false, why: 'Open a project that has a folder: jobs go to the server through the project folder.' };
    const ws = (st.workers || []).filter(w => !w.me);
    if (!ws.length) return { ok: false, why: 'No worker has checked in to this project. Switch a FLEX on as a worker for it (Jobs ▸ Server).' };
    const can = ws.filter(w => (w.kinds || []).includes(kind));
    const on = can.filter(w => w.online);
    const label = KIND_LABEL[kind] || kind;
    if (!can.length) return { ok: false, why: `${ws[0].name} can't run ${label} yet.` };
    if (!on.length) { const w = can[0]; return { ok: false, why: `${w.name} is offline (last seen ${ago(now - w.at)}).`, worker: w }; }
    const local = (opts.lidar || []).filter(localOnly);
    if (local.length) return { ok: false, why: 'The point cloud is only on this computer (this FLEX serves it), so the server can\u2019t read it.', worker: on[0] };
    return { ok: true, why: `${on[0].name} is online` + (on[0].queued ? `, ${on[0].queued} job${on[0].queued === 1 ? '' : 's'} queued.` : '.'), worker: on[0] };
  }
  /** The Jobs panel's worker line. */
  function workerLine(st, now) {
    const ws = (st && st.workers || []).filter(w => !w.me);
    if (!ws.length) return null;
    const w = ws.find(x => x.online) || ws[0];
    return { text: `Server: ${w.name} · ` + (w.online ? 'online' + (w.job ? ` · ${w.job.label} ${Math.round(w.job.pct || 0)} %` : '') + (w.queued ? ` · ${w.queued} queued` : '') : 'offline, last seen ' + ago((now || Date.now()) - w.at)), online: !!w.online };
  }
  /** A job's state → what its Jobs-panel row shows: { state: running|waiting|done|failed|cancelled, frac, step }. */
  function rowOf(j, now, workers) {
    const t = now || Date.now();
    const w = j.worker && (workers || []).find(x => x.dev === j.worker);
    if (w && !w.online && ['running', 'claimed', 'retrying'].includes(j.status))
      return { state: 'waiting', step: `${w.name} stopped answering (last seen ${ago(t - w.at)}). The job goes on when it is back, or another worker takes it over after 15 minutes.` };
    switch (j.status) {
      case 'running': return { state: 'running', frac: (j.pct || 0) / 100, step: j.message || '' };
      case 'claimed': return { state: 'waiting', step: 'Starting on the server…' };
      case 'retrying': return { state: 'waiting', step: `Try ${j.attempts} failed (${j.error || 'no reason given'}); trying again` + (j.nextTry ? (j.nextTry > t ? ' in ' + Math.max(1, Math.round((j.nextTry - t) / 60000)) + ' min' : ' soon') : '') };
      case 'done': return { state: 'done', frac: 1, step: j.summary || 'Done' };
      case 'failed': return { state: 'failed', step: j.error || j.message || 'It did not work' };
      case 'cancelled': return { state: 'cancelled', step: 'Cancelled' };
      default: return { state: 'waiting', step: 'Waiting for the server to pick it up' };
    }
  }
  const pure = { serverState, workerLine, rowOf, localOnly, ago, ONLINE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── State ────────────────────────────────────────────────────────────────
  const w = root, doc = root.document;
  const pid = () => (w._pj && w._pj.pid) || '';
  const who = () => { try { return localStorage.getItem('flex.author') || ''; } catch (_) { return ''; } };
  const LS = k => 'flex.runon.' + k;
  let ST = null, timer = null, collecting = new Set();
  const rows = new Map();       // job id → Jobs-panel handle
  const picks = new Set();      // attached { host, kind, opts }

  async function getJson(u, body) {
    const r = await fetch(u, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    return r.json();
  }
  async function refresh() {
    clearTimeout(timer);
    const p = pid();
    if (p) { try { const j = await getJson('/api/worker/status?project=' + encodeURIComponent(p)); ST = j && j.ok ? Object.assign(j, { project: p }) : null; } catch (_) { ST = null; } }
    else ST = null;
    follow();
    repaintAll();
    try { w.dispatchEvent(new CustomEvent('flex-worker-status', { detail: ST })); } catch (_) {}   // lidar-local.js lists the worker's copies
    const open = ST && ST.jobs.some(j => j.askedHere && !j.collected && !['failed', 'cancelled'].includes(j.status));
    timer = setTimeout(refresh, open ? 5000 : 30000);
    return ST;
  }

  // ── Jobs panel rows for the jobs asked from here ─────────────────────────
  function follow() {
    const J = w._jobs; if (!J) return;
    const p = pid();
    const line = workerLine(ST);
    if (J.setWorker) J.setWorker(line ? Object.assign(line, { onClick: openSettings }) : (cfgCache && cfgCache.enabled ? { text: 'This computer is a worker', online: true, onClick: openSettings } : null));
    if (!ST) return;
    const recentCut = Date.now() - 24 * 3600e3;
    for (const j of ST.jobs) {
      if (!j.askedHere) continue;
      const id = 'worker.' + j.id;
      let h = rows.get(id);
      const r = rowOf(j, Date.now(), ST.workers);
      const finished = j.status === 'failed' || j.status === 'cancelled' || (j.status === 'done' && (j.collected || !j.collectable));
      if (!h) {
        if (finished || (j.requestedAt || 0) < recentCut) continue;           // only open jobs get a row (after a reload too)
        h = J.add({ id, kind: 'worker', name: 'Server: ' + j.label, state: r.state === 'waiting' ? 'waiting' : 'running',
          cancel: () => getJson('/api/worker/cancel', { project: p, id: j.id, who: who() }).then(refresh),
          log: () => logText(j.id) });
        rows.set(id, h);
      }
      if (r.state === 'running') h.progress(r.frac, r.step);
      else if (r.state === 'waiting') h.waiting(r.step);
      else if (r.state === 'failed') { h.fail(r.step); rows.delete(id); }
      else if (r.state === 'cancelled') { h.cancelled(); rows.delete(id); }
      else if (r.state === 'done') {
        if (j.collected || !j.collectable) { h.done(r.step); rows.delete(id); }
        else { h.progress(0.99, 'Taking the results in from the project folder…'); collect(j); }
      }
    }
  }
  function logText(id) {
    const j = ST && ST.jobs.find(x => x.id === id);
    if (!j) return 'This job is no longer listed.';
    return [`${j.label} · asked ${j.requestedAt ? new Date(j.requestedAt).toLocaleString() : ''}${j.who ? ' by ' + j.who : ''}`,
      `Status: ${j.status}${j.attempts ? ` · try ${j.attempts}` : ''}${j.error ? ' · ' + j.error : ''}`, j.message || '', j.summary || '',
      j.results.length ? 'Results: ' + j.results.join(', ') : ''].filter(Boolean).join('\n');
  }
  async function collect(j) {
    if (collecting.has(j.id)) return;
    collecting.add(j.id);
    try {
      const r = await getJson('/api/worker/collect', { project: pid(), id: j.id });
      if (r && r.ok) {
        const h = rows.get('worker.' + j.id); if (h) { h.done(j.summary || 'Done'); rows.delete('worker.' + j.id); }
        try { w.dispatchEvent(new CustomEvent('flex-worker-collected', { detail: { kind: j.kind, job: r.job || j, out: r.out } })); } catch (_) {}
      }
      // not there yet (still syncing): the next refresh tries again
    } catch (_) {}
    finally { collecting.delete(j.id); }
  }

  // ── Run on: the pick beside a run button ─────────────────────────────────
  function choice(kind) {
    let c = 'here'; try { c = localStorage.getItem(LS(kind)) || 'here'; } catch (_) {}
    if (c === 'server' && !serverState(ST, kind, lastOpts(kind)).ok) return 'here';
    return c;
  }
  const lastOpts = kind => { for (const p of picks) if (p.kind === kind) return p.opts; return {}; };
  function attach(host, kind, opts) {
    if (!host) return;
    let p = [...picks].find(x => x.host === host);
    if (!p) {
      host.textContent = '';
      const lab = doc.createElement('label'); lab.className = 'ro-pick';
      lab.append('Run on ');
      const sel = doc.createElement('select'); sel.className = 'ro-sel';
      const o1 = doc.createElement('option'); o1.value = 'here'; o1.textContent = 'this computer';
      const o2 = doc.createElement('option'); o2.value = 'server'; o2.textContent = 'server';
      sel.append(o1, o2); lab.append(sel); host.append(lab);
      sel.addEventListener('change', () => { try { localStorage.setItem(LS(kind), sel.value); } catch (_) {} });
      p = { host, kind, opts: opts || {}, sel, o2, lab };
      picks.add(p);
    }
    if (opts) p.opts = opts;
    repaint(p);
  }
  function repaint(p) {
    if (!p.host.isConnected) { picks.delete(p); return; }
    const s = serverState(ST, p.kind, p.opts);
    p.o2.disabled = !s.ok;
    p.o2.textContent = s.worker ? 'server (' + s.worker.name + ')' : 'server';
    p.lab.title = s.ok ? s.why : 'Server: ' + s.why;
    p.sel.value = choice(p.kind);
  }
  const repaintAll = () => picks.forEach(repaint);

  async function submit(kind, params, label) {
    const s = serverState(ST, kind, lastOpts(kind));
    if (!s.ok) return { ok: false, error: s.why };
    let r;
    try { r = await getJson('/api/worker/submit', { project: pid(), kind, params, label, who: who() }); } catch (e) { r = { ok: false, error: e.message || String(e) }; }
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'no answer' };
    await refresh();
    return { ok: true, job: r.job, existing: !!r.existing, worker: s.worker && s.worker.name };
  }

  // ── Worker settings: this computer as a worker for the open project ──────
  let cfgCache = null;
  async function loadCfg() { try { cfgCache = await getJson('/api/worker/config'); } catch (_) { cfgCache = null; } return cfgCache; }
  async function openSettings() {
    const c = await loadCfg();
    let box = doc.getElementById('ro-settings');
    if (!box) { box = doc.createElement('div'); box.id = 'ro-settings'; box.className = 'ro-settings'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Server'); doc.body.appendChild(box); }
    const p = pid(), pr = w._pj && (w._pj.projects || []).find(x => x.id === p), name = (pr && pr.name) || 'this project';
    const ws = ST ? ST.workers : [];
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const taskLine = x => Object.values(x.tasks || {}).map(t => `<div class="ro-dim">${esc(t.label)}: ${t.at ? ago(Date.now() - t.at) + (t.ok ? '' : ', failed') + (t.note ? ' · ' + esc(t.note) : '') : 'not run yet'}</div>`).join('');
    const others = ws.map(x => `<li>${esc(x.name)}${x.me ? ' (this computer)' : ''}: ${x.online ? 'online' : 'offline, last seen ' + ago(Date.now() - x.at)}${x.kinds.length ? ' · runs ' + x.kinds.map(k => KIND_LABEL[k] || k).join(', ') : ''}${taskLine(x)}</li>`).join('');
    const serving = !!(c && c.enabled && c.projects.includes(p));
    box.innerHTML = `<div class="ro-h"><b>Server</b><button type="button" class="jp-btn" data-act="close">Close</button></div>
      <div class="ro-b">${p ? `<div>Workers for ${esc(name)}:</div><ul>${others || '<li>None has checked in yet.</li>'}</ul>` : '<div>Open a project that has a folder to see its workers.</div>'}
      ${c ? `<label class="ro-row"><input type="checkbox" id="ro-on" ${serving ? 'checked' : ''} ${p ? '' : 'disabled'}> Use this computer as a worker for ${esc(name)}</label>
      <label class="ro-row">Its name for the others <input type="text" id="ro-name" maxlength="60" value="${esc(c.name || who())}" placeholder="for example Test Rig"></label>
      ${Object.keys(c.taskLabels || {}).map(k => `<label class="ro-row"><input type="checkbox" class="ro-task" data-task="${esc(k)}" ${c.tasks && c.tasks[k] ? 'checked' : ''}> ${k === 'caltopo-backup' ? 'Back up the project\u2019s CalTopo maps every hour into FLEX/CalTopo backup (reads CalTopo with this computer\u2019s key)' : esc(c.taskLabels[k])}</label>`).join('')}
      <div class="ro-dim">A worker runs jobs friends ask for in this project, while FLEX is open here, and writes the results into the project folder. Runs: ${esc((c.kinds || []).map(k => KIND_LABEL[k] || k).join(', ') || 'nothing yet')}. Its name and a random id are shown to everyone with the folder; the computer's own name is not.</div>
      <div class="ro-btns"><button type="button" class="jp-btn" data-act="save">Save</button></div>` : '<div>This FLEX has no worker.</div>'}</div>`;
    box.hidden = false;
    box.onclick = async e => {
      const a = e.target && e.target.dataset && e.target.dataset.act;
      if (a === 'close') box.hidden = true;
      if (a === 'save') {
        const on = doc.getElementById('ro-on').checked, nm = doc.getElementById('ro-name').value;
        const projects = (c.projects || []).filter(x => x !== p).concat(on && p ? [p] : []);
        const tasks = {}; box.querySelectorAll('.ro-task').forEach(t => { tasks[t.dataset.task] = t.checked; });
        await getJson('/api/worker/config', { enabled: projects.length > 0, name: nm, projects, tasks });
        await loadCfg(); box.hidden = true; refresh();
      }
    };
  }

  // ── Start ────────────────────────────────────────────────────────────────
  let seenPid = null;
  setInterval(() => { if (pid() !== seenPid) { seenPid = pid(); refresh(); } }, 2000);      // another project opened
  const start = () => { loadCfg(); setTimeout(refresh, 2500); };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else start();

  w._runOn = { attach, paint: attach, choice, serverState: (kind, opts) => serverState(ST, kind, opts || lastOpts(kind)), submit, refresh, status: () => ST, openSettings, pure };
})(typeof window !== 'undefined' ? window : null);
