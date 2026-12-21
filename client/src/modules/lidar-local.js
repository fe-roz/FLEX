// lidar-local.js — 📊 LiDAR → "Local LiDAR": copies of USGS LiDAR kept on this computer. For an area FLEX finds the USGS
// LAZ tiles, downloads them, checks them and builds a point cloud (EPT) with Entwine; a finished copy loads like any
// other point cloud, without the internet. The work is done by FLEX's own server (lidar_local_api.js, /api/lidar-local/*).
//
//   Local copies   one card a copy: name, state, files, size on disk; Load (window.addPC with the served ept.json),
//                  Download / Pause, Check, Build, Log, Delete (a dialog that names the copy and its size); a bar and the
//                  step while a job runs (asked about once a second, only while something runs; nothing per frame)
//   New copy       the area (window._areaPicker: a saved area of the project, a drawn polygon, the footprint, the Export
//                  box; or the area handed over by Process), a name, Find → the projects found, each with a tick, its
//                  files and size, the total against the limit and the free disk → Download ("then check and build" ticked)
//   Status         the folder in use, used / limit, free disk, whether Entwine was found; Settings (limit, downloads at once)
//   Your own scans point clouds built elsewhere with Entwine: link the folder, serve it (start / stop), load its datasets
//                  (the button #entwine-btn; entwine-local.js does the rest)
//
// Everything is asked of ONE base (BASE, the same origin today) under /api/lidar-local/, so a later round can point the
// section at a FLEX server on another computer by changing that one value.
//
// window._lidarLocal = { open(area?), refresh(), state(), find(), create(), act(id, what), load(id), setArea(area|null), base(), pure }
//   open({ ring, name })   opens the LiDAR pane and this section with that area chosen (Process → "Make a local LiDAR copy")
// Node (tools/test_lidar_local_panel.js): module.exports = pure helpers.
(function (root) {
  'use strict';

  // ── Pure ─────────────────────────────────────────────────────────────────
  const STATE = { NotStarted: 'Not started', Queued: 'Waiting', Downloading: 'Downloading', Paused: 'Paused', Incomplete: 'Incomplete', Error: 'Error',
    Downloaded: 'Downloaded', Building: 'Building', Ready: 'Ready' };
  const TONE = { Ready: 'ok', Error: 'bad', Incomplete: 'warn', Paused: 'warn', Downloading: 'run', Building: 'run', Queued: 'run' };
  /** Bytes → "1.2 GB" / "340 MB" / "12 KB". */
  function fmtBytes(b) {
    b = +b || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e10 ? 0 : 1) + ' GB';
    if (b >= 1e6) return Math.round(b / 1e6) + ' MB';
    if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
    return b + ' B';
  }
  const fmtN = n => String(Math.round(+n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const plural = (n, one, many) => fmtN(n) + ' ' + (Math.round(n) === 1 ? one : many);
  /** What the ticked groups add up to: { groups, files, bytes, unsized (files whose size is not known), whole }. */
  function totals(groups, ticked) {
    const t = { groups: 0, files: 0, bytes: 0, unsized: 0, whole: false };
    (groups || []).forEach(g => {
      if (!ticked || !ticked[g.key]) return;
      t.groups++; t.files += g.count || 0; t.bytes += g.bytes || 0; t.unsized += Math.max(0, (g.count || 0) - (g.sized == null ? g.count || 0 : g.sized)); if (g.whole) t.whole = true;
    });
    return t;
  }
  /** Does a download of `bytes` fit? status = GET status. → { ok, why } (why = the sentence shown before Download is pressed). */
  function fits(bytes, status) {
    if (!status || !bytes) return { ok: true, why: '' };
    const room = status.limit - status.used;
    if (bytes > room) return { ok: false, why: `This is about ${fmtBytes(bytes)}; the LiDAR folder holds ${fmtBytes(status.used)} and its limit is ${fmtBytes(status.limit)}, so ${fmtBytes(Math.max(0, room))} is left. Take fewer tiles, delete a copy or raise the limit in Settings.` };
    if (status.free != null && bytes > status.free - (status.margin || 0)) return { ok: false, why: `This is about ${fmtBytes(bytes)} and the disk has ${fmtBytes(status.free)} free (${fmtBytes(status.margin || 0)} is kept free). Free some space or take fewer tiles.` };
    return { ok: true, why: '' };
  }
  /** The total line under the groups table. */
  function totalLine(t) {
    if (!t.groups) return 'Tick the projects to take.';
    return `Ticked: ${plural(t.files, 'file', 'files')}, ` + (t.bytes ? 'about ' + fmtBytes(t.bytes) : 'size not known yet') + (t.unsized && t.bytes ? ` (${plural(t.unsized, 'file', 'files')} of unknown size not counted)` : '')
      + '. The build needs about as much again.';
  }
  /** The second line of a copy's card. */
  function copyLine(d) {
    const f = d.files || {}, b = d.bytes || {}, p = [];
    p.push(f.done === f.total ? plural(f.total, 'file', 'files') : `${fmtN(f.done)} of ${plural(f.total, 'file', 'files')}`);
    if (f.bad) p.push(f.bad + ' bad');
    p.push(fmtBytes(b.disk) + ' on disk' + (f.done < f.total && b.expected ? ' of about ' + fmtBytes(b.expected) : ''));
    if (d.points) p.push(fmtN(d.points) + ' points');
    return p.join(' · ');
  }
  /** The buttons of a copy's card, in order: [{ act, label, primary?, danger? }], from what the server says can be done. */
  function actions(d) {
    const c = d.can || {}, a = [];
    if (c.load) a.push({ act: 'load', label: 'Load', primary: true });
    if (c.download) a.push({ act: 'download', label: d.state === 'Paused' || d.state === 'Incomplete' ? 'Go on' : 'Download', primary: !c.load });
    if (c.pause) a.push({ act: 'pause', label: 'Pause' });
    else if (c.cancel) a.push({ act: 'cancel', label: d.job && d.job.waiting ? 'Do not start' : 'Stop' });
    if (c.check) a.push({ act: 'check', label: 'Check' });
    if (c.build) a.push({ act: 'build', label: d.state === 'Ready' ? 'Build again' : 'Build', primary: !c.load && !c.download });
    if (d.ept || d.state === 'Error' || d.state === 'Building') a.push({ act: 'log', label: 'Log' });
    if (c.delete) a.push({ act: 'delete', label: 'Delete', danger: true });
    return a;
  }
  /** The rectangle ring of a [w, s, e, n] box. */
  const boxRing = b => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  /** The ring of an area-picker area (or of { ring }) → open ring of [lon, lat], or null. */
  function ringOf(a) {
    if (!a) return null;
    let r = a.ring || (a.polygon && a.polygon.length >= 3 ? a.polygon : a.bbox ? boxRing(a.bbox) : null);
    if (!r) return null;
    r = r.map(p => [+p[0], +p[1]]);
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    return r.length >= 3 ? r : null;
  }
  /** The copies a worker made for the open project (its heartbeat, run-on.js status) → [{ worker, online, copies }]. */
  function serverCopies(st) {
    return ((st && st.workers) || []).filter(x => !x.me && x.shared && Array.isArray(x.shared.lidar) && x.shared.lidar.length)
      .map(x => ({ worker: x.name, online: !!x.online, copies: x.shared.lidar }));
  }
  /** A server copy's second line and buttons (steps asked of the worker; Load is not offered: the cloud is on the worker). */
  function serverLine(c) {
    const f = c.files || {}, p = [];
    p.push(f.done === f.total ? plural(f.total, 'file', 'files') : `${fmtN(f.done)} of ${plural(f.total, 'file', 'files')}`);
    if (f.bad) p.push(f.bad + ' bad');
    p.push(fmtBytes(c.disk) + ' on its disk' + (f.done < f.total && c.expected ? ' of about ' + fmtBytes(c.expected) : ''));
    if (c.points) p.push(fmtN(c.points) + ' points');
    return p.join(' · ');
  }
  function serverActions(c) {
    const k = c.can || {}, a = [];
    if (k.download) a.push({ act: 'download', label: c.state === 'Paused' || c.state === 'Incomplete' ? 'Go on' : 'Download' });
    if (k.check) a.push({ act: 'check', label: 'Check' });
    if (k.build) a.push({ act: 'build', label: c.state === 'Ready' ? 'Build again' : 'Build' });
    return a;
  }
  const pure = { STATE, TONE, fmtBytes, fmtN, totals, fits, totalLine, copyLine, actions, ringOf, boxRing, serverCopies, serverLine, serverActions };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── The section ──────────────────────────────────────────────────────────
  const w = root, doc = root.document;
  const BASE = '';                                   // the FLEX server that keeps the copies: this one
  const API = BASE + '/api/lidar-local/';
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const $ = id => doc.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (n, s) => (w.icon ? w.icon(n, s || 13) : '');
  const S = { status: null, list: [], avail: null, found: null, findId: null, finding: false, findMsg: '', ticked: {}, auto: true, fixed: null, name: '', nameSet: false, msg: '', msgBad: false, settings: false, busy: {} };
  let picker = null, timer = null, seen = new Set();

  const call = async (method, p, body) => {
    const r = await fetch(API + p, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (_) {}
    return j || { ok: false, error: 'The server did not answer (' + r.status + ')' };
  };
  function say(msg, bad) { S.msg = msg || ''; S.msgBad = !!bad; const m = $('ll-msg'); if (m) { m.textContent = S.msg; m.classList.toggle('bad', S.msgBad); } }
  const isOpen = () => { const b = $('ll-body'); return !!b && b.classList.contains('open'); };
  const running = () => S.finding || S.list.some(d => d.job);

  // ── asking the server ──
  async function refresh() {
    clearTimeout(timer); timer = null;
    let st, ls;
    try { [st, ls] = await Promise.all([call('GET', 'status'), call('GET', 'datasets')]); } catch (_) { st = null; }
    S.avail = !!(st && st.ok && ls && ls.ok);
    if (S.avail) {
      S.status = st; S.list = ls.datasets || [];
      S.list.forEach(d => {                          // each running step is a row in the Jobs strip
        if (d.job && !seen.has(d.job.id)) { seen.add(d.job.id); try { if (w._jobs) w._jobs.add({ id: d.job.id, kind: 'lidar', server: true }); } catch (_) {} }
      });
    }
    paintStatus(); paintList(); paintTotal();
    if (running() && (isOpen() || S.list.some(d => d.job))) timer = setTimeout(refresh, 1200);
    return S.list;
  }
  const refreshSoon = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };

  // ── the area ──
  function ensurePicker() {
    if (picker || !w._areaPicker || !$('ll-picker')) return picker;
    picker = w._areaPicker.create({
      host: $('ll-picker'),
      hasFootprint: () => !!(w._pj && w._pj.pid),
      footprint: async () => { const pj = w._pj || {}; if (!pj.pid || !w._pjx || !w._pjx.info) return []; let nm = ''; try { nm = w._customLayers.api.projectName(); } catch (_) {} return (await w._pjx.info({ id: pj.pid, name: nm })).footprint || []; },
      onChange: () => { areaChanged(); },
    });
    return picker;
  }
  /** The area a new copy is for: the one handed over (Process), else the picker's. → { ring, name, km2 } | null */
  function area() {
    if (S.fixed) return S.fixed;
    const a = picker && picker.area(), ring = ringOf(a);
    return ring ? { ring, name: a.label && !/^(drawn|box|polygon$|project area \+)/i.test(a.label) ? a.label : '', km2: a.km2, crossing: a.crossing } : null;
  }
  function areaChanged() {
    S.found = null; S.findId = null; S.ticked = {};
    const a = area(), nm = $('ll-name');
    if (nm && !S.nameSet) nm.value = S.name = a && a.name ? a.name.slice(0, 80) : '';
    paintFixed(); paintFind(); paintGroups();
  }
  function setArea(a) {
    const ring = ringOf(a);
    S.fixed = ring ? { ring, name: String((a && a.name) || 'Area').slice(0, 80), km2: w._areaPicker ? w._areaPicker.ringKm2(ring) : null } : null;
    S.nameSet = false;
    if (picker && S.fixed) picker.outline(false);
    areaChanged();
  }
  function paintFixed() {
    const fx = $('ll-fixed'), pk = $('ll-picker'); if (!fx || !pk) return;
    fx.hidden = !S.fixed; pk.hidden = !!S.fixed;
    if (S.fixed) { fx.textContent = ''; fx.append(el('span', null, 'Area: '), el('b', null, S.fixed.name), el('span', 'll-dim', S.fixed.km2 != null ? ' · ' + (w._areaPicker.fmtArea ? w._areaPicker.fmtArea(S.fixed.km2) : S.fixed.km2.toFixed(2) + ' km²') + ' ' : ' '));
      const b = el('button', 'll-link', 'Choose another'); b.type = 'button'; b.id = 'll-unfix'; b.addEventListener('click', () => { setArea(null); ensurePicker(); if (picker) picker.refresh(); }); fx.appendChild(b); }
  }

  // ── find ──
  function paintFind() {
    const b = $('ll-find'); if (!b) return;
    const a = area();
    b.disabled = S.finding || !a || S.avail === false;
    b.textContent = S.finding ? 'Asking USGS…' : S.found ? 'Find again' : 'Find the USGS LiDAR';
  }
  async function find() {
    const a = area();
    if (!a) { say('Choose or draw the area first.', true); return { ok: false, error: 'no area' }; }
    if (a.crossing) { say('The area’s edges cross: draw it again so they don’t.', true); return { ok: false, error: 'crossing' }; }
    S.finding = true; S.found = null; S.ticked = {}; paintFind(); paintGroups(); say('Asking USGS which LiDAR covers the area…');
    const r = await call('POST', 'find', { ring: a.ring });
    if (!r.ok) { S.finding = false; paintFind(); say(r.error || 'Could not start the search.', true); return r; }
    try { if (w._jobs) w._jobs.add({ id: 'lidar.' + r.jobId, kind: 'lidar', name: 'Local LiDAR: find the USGS tiles', server: true }); } catch (_) {}
    for (;;) {
      await new Promise(ok => setTimeout(ok, 500));
      let st; try { st = await call('GET', 'find/' + r.jobId); } catch (_) { continue; }
      if (st.status === 'running') { say(st.message || 'Asking USGS…'); continue; }
      S.finding = false;
      if (st.status === 'done' && st.result) {
        S.found = st.result; S.findId = r.jobId; S.ticked = {};
        (st.result.groups || []).forEach(g => { S.ticked[g.key] = !g.whole; });      // a whole project is never taken unasked
        say(st.result.groups.length ? '' : 'USGS lists no LiDAR point cloud for this area.', !st.result.groups.length);
      } else say(st.error || 'The search failed.', true);
      paintFind(); paintGroups();
      return st;
    }
  }
  function paintGroups() {
    const box = $('ll-groups'); if (!box) return;
    const F = S.found;
    box.hidden = !F || !F.groups.length;
    $('ll-take').hidden = box.hidden;
    if (box.hidden) { box.textContent = ''; return; }
    let h = '<div class="ll-gh"><span></span><span>Project</span><span>Year</span><span>Quality</span><span>Files</span><span>Size</span></div>';
    F.groups.forEach(g => {
      const size = g.bytes ? (g.sized < g.count ? '≥ ' : '≈ ') + fmtBytes(g.bytes) : 'not known';
      h += `<label class="ll-g" data-key="${esc(g.key)}" title="${esc(g.project + (g.workunit && g.workunit !== g.project ? ' / ' + g.workunit : ''))}"><input type="checkbox" class="keep-box" data-key="${esc(g.key)}"${S.ticked[g.key] ? ' checked' : ''}>
        <span class="ll-gn">${esc(g.name)}${g.whole ? ' <span class="ll-tag warn" title="USGS lists no tile outlines for this project: taking it downloads every file of the project, not only the tiles over the area">whole project</span>' : ''}</span>
        <span>${g.year || '–'}</span><span>${esc(g.ql || '–')}</span><span>${fmtN(g.count)}</span><span>${size}</span></label>`;
    });
    (F.warnings || []).forEach(x => { h += `<div class="ll-warn">${esc(x)}</div>`; });
    box.innerHTML = h;
    paintTotal();
  }
  function paintTotal() {
    const line = $('ll-total'); if (!line || !S.found) return;
    const onServer = !!(w._runOn && w._runOn.choice('lidar') === 'server');   // the worker checks its own disk and limit
    const t = totals(S.found.groups, S.ticked), f = onServer ? { ok: true, why: '' } : fits(t.bytes, S.status);
    line.textContent = totalLine(t);
    const over = $('ll-over'); over.hidden = f.ok; over.textContent = f.why;
    const b = $('ll-download'); b.disabled = !t.groups || !f.ok || !!S.busy.create;
    const nt = $('ll-notool'); if (nt) nt.hidden = onServer || !(S.status && S.status.entwine && !S.status.entwine.found && S.auto);
  }
  async function create() {
    if (!S.found || !S.findId) return { ok: false, error: 'find first' };
    const keys = Object.keys(S.ticked).filter(k => S.ticked[k]), a = area();
    if (!keys.length) return { ok: false, error: 'nothing ticked' };
    S.busy.create = true; paintTotal();
    const name = (($('ll-name') || {}).value || '').trim() || (a && a.name) || 'Local LiDAR';
    if (w._runOn && w._runOn.choice('lidar') === 'server' && a) {      // Run on: server: the worker finds the same tiles and keeps the copy (run-on.js)
      const pid = (w._pj && w._pj.pid) || '';
      const r = await w._runOn.submit('lidar', { project: pid, action: 'get', name, ring: a.ring, groups: keys, auto: S.auto }, 'Local LiDAR: ' + name);
      S.busy.create = false;
      if (!r.ok) { say(r.error || 'Could not ask the server.', true); paintTotal(); return r; }
      S.found = null; S.findId = null; S.ticked = {}; S.nameSet = false;
      say(r.existing ? `${r.worker || 'The server'} is already on “${name}”: see the Jobs strip.` : `Asked ${r.worker || 'the server'} to download “${name}”: it shows in the Jobs strip, and under “On the server” here; the copy stays on that computer.`);
      paintFind(); paintGroups(); paintServer();
      return r;
    }
    const r = await call('POST', 'datasets', { name, find: S.findId, groups: keys, auto: S.auto, start: true });
    S.busy.create = false;
    if (!r.ok) { say(r.error || 'Could not make the copy.', true); paintTotal(); return r; }
    S.found = null; S.findId = null; S.ticked = {}; S.nameSet = false;
    say(`“${r.dataset.name}” is downloading: it is in the list above and in the Jobs strip.`);
    paintFind(); paintGroups(); await refresh();
    const card = doc.querySelector(`#ll-list [data-id="${r.id}"]`); if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
    return r;
  }

  // ── the copies ──
  const byId = id => S.list.find(d => d.id === id) || null;
  const eptUrl = d => (BASE || w.location.origin) + d.eptUrl;
  function loaded(d) {
    if (!d.eptUrl) return false;
    const u = eptUrl(d);
    try { if (w._refreshEptDatasets) w._refreshEptDatasets(); } catch (_) {}
    const sel = $('export_ept_select');          // export-ui.js keeps the urls handed to addPC
    return !!sel && [...sel.options].some(o => o.value === u);
  }
  function load(id) {
    const d = byId(id); if (!d || !d.eptUrl) return false;
    if (loaded(d)) { say(`“${d.name}” is already loaded (see Point Clouds above).`); return false; }
    const st = $('lp-pc-status'); if (st) { st.textContent = 'Loading ' + d.name + '…'; st.style.color = '#aaa'; }
    try { w.addPC(eptUrl(d)); say(`Loading “${d.name}”: it is listed under Point Clouds above.`); setTimeout(paintList, 1500); return true; }
    catch (e) { say('Could not load it: ' + (e.message || e), true); return false; }
  }
  async function showLog(d) {
    let t = ''; try { t = await (await fetch(API + 'datasets/' + d.id + '/log?which=entwine', { cache: 'no-store' })).text(); } catch (e) { t = String(e.message || e); }
    const dlg = w._pjApi && w._pjApi.dialog, pre = el('pre', 'll-log', t.length > 200000 ? t.slice(-200000) : t);
    if (dlg) dlg({ title: 'Build log of “' + d.name + '”', body: pre, wide: true, buttons: [{ label: 'Close', value: null, primary: true }] });
    else w.alert(t.slice(-3000));
  }
  async function confirmDelete(d) {
    const size = fmtBytes((d.bytes || {}).disk), text = `Its files on this computer (${size}) are removed: the downloaded tiles and the built point cloud.` + (loaded(d) ? ' It is loaded now: the cloud stops drawing as its files go.' : '') + ' The tiles can be downloaded from USGS again.';
    const dlg = w._pjApi && w._pjApi.dialog;
    if (!dlg) return w.confirm(`Delete the local copy “${d.name}”?\n${text}`);
    const r = await dlg({ title: `Delete the local copy “${d.name}”?`, text, buttons: [{ label: 'Cancel', value: null }, { label: `Delete (${size})`, value: 'ok', primary: true, danger: true }] });
    return !!(r && (r === 'ok' || r.button === 'ok'));
  }
  /** One of a card's buttons. → the server's answer (or { ok } for Load / Log). */
  async function act(id, what, opt) {
    const d = byId(id); if (!d) return { ok: false, error: 'unknown copy' };
    if (what === 'load') return { ok: load(id) };
    if (what === 'log') { await showLog(d); return { ok: true }; }
    if (what === 'delete' && !(opt && opt.sure) && !(await confirmDelete(d))) return { ok: false, error: 'kept' };
    if (S.busy[id]) return { ok: false, error: 'busy' };
    S.busy[id] = true; paintList();
    let r; try { r = await call('POST', 'datasets/' + id + '/' + what, {}); } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    delete S.busy[id];
    if (!r.ok) say(r.error || 'That did not work.', true);
    else say(what === 'delete' ? `“${d.name}” was deleted.` : '');
    await refresh();
    return r;
  }
  function paintList() {
    const box = $('ll-list'); if (!box) return;
    if (S.avail === false) { box.innerHTML = '<div class="ll-none" id="ll-off">This FLEX server has no Local LiDAR (an older server.js?). Start FLEX again after updating.</div>'; return; }
    if (!S.list.length) { box.innerHTML = '<div class="ll-none" id="ll-empty">No local copies yet. Make one below: choose an area and press Find.</div>'; return; }
    let h = '';
    S.list.forEach(d => {
      const j = d.job, tone = TONE[d.state] || '', isLoaded = d.eptUrl && loaded(d);
      h += `<div class="ll-card" data-id="${esc(d.id)}" data-state="${esc(d.state)}"><div class="ll-c1"><b class="ll-nm" title="${esc((d.groups || []).map(g => g.name).join(', '))}">${esc(d.name)}</b><span class="ll-chip ${tone}">${esc(STATE[d.state] || d.state)}</span>${isLoaded ? '<span class="ll-chip">loaded</span>' : ''}</div>
        <div class="ll-c2">${esc(copyLine(d))}</div>`;
      if (j) h += `<div class="ll-bar${j.pct == null ? ' wait' : ''}"><div style="width:${j.pct == null ? 100 : Math.max(2, j.pct)}%"></div></div><div class="ll-step">${esc(j.waiting ? 'Waiting for the job before it' : (j.kind === 'check' ? 'Checking: ' : j.kind === 'build' ? 'Building: ' : '') + (j.message || 'Working…'))}</div>`;
      if (d.error && !j) h += `<div class="ll-err">${esc(d.error)}</div>`;
      h += '<div class="ll-btns">' + actions(d).map(a => `<button type="button" class="ll-btn${a.primary ? ' pri' : ''}${a.danger ? ' danger' : ''}" data-act="${a.act}"${S.busy[d.id] || (a.act === 'load' && isLoaded) ? ' disabled' : ''}>${esc(a.act === 'load' && isLoaded ? 'Loaded' : a.label)}</button>`).join('') + '</div></div>';
    });
    if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
  }
  /** "On the server": the copies a worker keeps for this project, with the steps that can be asked of it. */
  function paintServer() {
    const box = $('ll-server'), hd = $('ll-server-h'); if (!box) return;
    const groups = serverCopies(w._runOn && w._runOn.status());
    box.hidden = hd.hidden = !groups.length;
    let h = '';
    groups.forEach(g => g.copies.forEach(c => {
      const j = c.job, tone = TONE[c.state] || '';
      h += `<div class="ll-card" data-sid="${esc(c.id)}" data-state="${esc(c.state)}"><div class="ll-c1"><b class="ll-nm">${esc(c.name)}</b><span class="ll-chip ${tone}">${esc(STATE[c.state] || c.state)}</span><span class="ll-chip">${esc(g.worker)}${g.online ? '' : ' · offline'}</span></div>
        <div class="ll-c2">${esc(serverLine(c))}</div>`;
      if (j) h += `<div class="ll-bar${j.pct == null ? ' wait' : ''}"><div style="width:${j.pct == null ? 100 : Math.max(2, j.pct)}%"></div></div><div class="ll-step">${esc(j.waiting ? 'Waiting for the job before it' : j.kind === 'check' ? 'Checking' : j.kind === 'build' ? 'Building' : 'Downloading')}</div>`;
      if (c.error && !j) h += `<div class="ll-err">${esc(c.error)}</div>`;
      h += '<div class="ll-btns">' + serverActions(c).map(a => `<button type="button" class="ll-btn" data-sact="${a.act}"${!g.online || j ? ' disabled' : ''}>${esc(a.label)}</button>`).join('') + '</div></div>';
    }));
    if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
  }
  async function serverAct(id, what) {
    const c = serverCopies(w._runOn && w._runOn.status()).flatMap(g => g.copies).find(x => x.id === id); if (!c || !w._runOn) return null;
    const r = await w._runOn.submit('lidar', { project: (w._pj && w._pj.pid) || '', action: what, dataset: id }, `Local LiDAR: ${what} “${c.name}”`);
    say(r.ok ? `Asked ${r.worker || 'the server'} to ${what} “${c.name}”: see the Jobs strip.` : (r.error || 'Could not ask the server.'), !r.ok);
    return r;
  }
  function paintStatus() {
    const line = $('ll-status'); if (!line) return;
    const s = S.status;
    if (S.avail === false || !s) { line.textContent = S.avail === false ? '' : 'Asking the server…'; return; }
    const h = `<span title="Where the copies are kept on this computer (FLEX_LIDAR_DIR)">${ico('folder')} <span class="ll-dir">${esc(s.dir)}</span></span> · <span id="ll-used">${fmtBytes(s.used)} of ${fmtBytes(s.limit)} used</span>`
      + (s.free != null ? ` · <span id="ll-free">${fmtBytes(s.free)} free on the disk</span>` : '')
      + ` · <span id="ll-tool" class="${s.entwine.found ? 'ok' : 'bad'}" title="${esc(s.entwine.found ? s.entwine.path : s.entwine.hint)}">${s.entwine.found ? ico('check') + ' Entwine found' : ico('warn') + ' Entwine not found'}</span>`;
    if (line.dataset.h !== h) { line.dataset.h = h; line.innerHTML = h; }
    const nt = $('ll-noentwine'); if (nt) { nt.hidden = s.entwine.found; nt.textContent = s.entwine.found ? '' : s.entwine.hint; }
    const lim = $('ll-set-limit'), par = $('ll-set-par');
    if (lim && doc.activeElement !== lim) lim.value = +(+s.limitGb).toFixed(3);
    if (par && doc.activeElement !== par) par.value = s.parallel;
  }
  async function saveSettings() {
    const limitGb = parseFloat($('ll-set-limit').value), parallel = parseInt($('ll-set-par').value, 10);
    if (!(limitGb > 0)) { say('The limit must be more than 0 GB.', true); return null; }
    const r = await call('POST', 'settings', { limitGb, parallel: Number.isFinite(parallel) ? parallel : undefined });
    if (r.ok) { S.status = r; paintStatus(); paintTotal(); say('Saved.'); } else say(r.error || 'Could not save.', true);
    return r;
  }

  // ── building the section ──
  function mk() {
    const host = $('lidarlocal-host'); if (!host) return;
    host.textContent = '';
    const sec = el('div', 'lp-section'), head = el('div', 'lp-section-header'); head.id = 'll-head';
    head.innerHTML = '<span class="lp-section-arrow" style="transform: rotate(-90deg)">▾</span> Local LiDAR';
    const b = el('div', 'lp-section-body'); b.id = 'll-body';
    head.addEventListener('click', () => { if (w._lpToggle) w._lpToggle(head); else b.classList.toggle('open'); opened(); });
    sec.append(head, b); host.appendChild(sec);
    const h = (t, tip) => { const e = el('div', 'll-h', t); if (tip) e.title = tip; return e; };
    b.appendChild(el('div', 'll-note', 'USGS LiDAR kept on this computer: found for an area, downloaded, checked and built into a point cloud that loads without the internet.'));
    const st = el('div', 'll-status'); st.id = 'll-status'; b.appendChild(st);
    const ne = el('div', 'll-warn'); ne.id = 'll-noentwine'; ne.hidden = true; b.appendChild(ne);
    const sb = el('button', 'll-link', 'Settings'); sb.type = 'button'; sb.id = 'll-settings-btn'; sb.setAttribute('aria-expanded', 'false');
    const sr = el('div', 'll-set'); sr.id = 'll-settings'; sr.hidden = true;
    sr.innerHTML = '<label>Limit <input type="number" id="ll-set-limit" min="0.1" step="1" title="The most the LiDAR folder may hold, in GB"> GB</label><label>Downloads at once <input type="number" id="ll-set-par" min="1" max="16" step="1"></label><button type="button" class="ll-btn" id="ll-set-save">Save</button>';
    sb.addEventListener('click', () => { sr.hidden = !sr.hidden; sb.setAttribute('aria-expanded', String(!sr.hidden)); });
    b.append(sb, sr);
    sr.querySelector('#ll-set-save').addEventListener('click', () => { saveSettings(); });

    b.appendChild(h('Local copies'));
    const list = el('div'); list.id = 'll-list'; b.appendChild(list);
    list.addEventListener('click', e => { const x = e.target.closest('[data-act]'), card = x && x.closest('[data-id]'); if (x && card && !x.disabled) act(card.dataset.id, x.dataset.act); });
    const sh = h('On the server', 'Copies a worker keeps for this project (asked with Run on: server); they stay on that computer'); sh.id = 'll-server-h'; sh.hidden = true; b.appendChild(sh);
    const sl = el('div'); sl.id = 'll-server'; sl.hidden = true; b.appendChild(sl);
    sl.addEventListener('click', e => { const x = e.target.closest('[data-sact]'), card = x && x.closest('[data-sid]'); if (x && card && !x.disabled) serverAct(card.dataset.sid, x.dataset.sact); });

    b.appendChild(h('New copy', 'Choose an area, find the USGS LiDAR over it, tick what to take, download'));
    const fx = el('div', 'll-fixed'); fx.id = 'll-fixed'; fx.hidden = true; b.appendChild(fx);
    const pk = el('div'); pk.id = 'll-picker'; b.appendChild(pk);
    const nr = el('div', 'll-row'); const nm = el('input', 'll-in'); nm.id = 'll-name'; nm.type = 'text'; nm.maxLength = 80; nm.placeholder = 'a name, e.g. Cave Ridge'; nm.setAttribute('aria-label', 'Name of the copy');
    nm.addEventListener('input', () => { S.name = nm.value; S.nameSet = !!nm.value.trim(); });
    nr.append(el('span', 'll-l', 'Name'), nm); b.appendChild(nr);
    const fb = el('button', 'll-btn ll-wide', 'Find the USGS LiDAR'); fb.type = 'button'; fb.id = 'll-find'; fb.addEventListener('click', () => { find(); });
    b.appendChild(fb);
    const msg = el('div', 'll-msg'); msg.id = 'll-msg'; b.appendChild(msg);
    const gr = el('div', 'll-groups'); gr.id = 'll-groups'; gr.hidden = true; b.appendChild(gr);
    gr.addEventListener('change', e => { const c = e.target.closest('input[data-key]'); if (c) { S.ticked[c.dataset.key] = c.checked; paintTotal(); } });
    const tk = el('div'); tk.id = 'll-take'; tk.hidden = true;
    const tl = el('div', 'll-total'); tl.id = 'll-total';
    const ov = el('div', 'll-err'); ov.id = 'll-over'; ov.hidden = true;
    const al = el('label', 'll-ck'); const ac = el('input'); ac.type = 'checkbox'; ac.className = 'keep-box'; ac.id = 'll-auto'; ac.checked = true;
    ac.addEventListener('change', () => { S.auto = ac.checked; paintTotal(); });
    al.append(ac, el('span', null, 'then check and build'));
    const nt = el('div', 'll-dim'); nt.id = 'll-notool'; nt.hidden = true; nt.textContent = 'Entwine was not found, so the copy will be downloaded and checked but not built.';
    const db = el('button', 'll-btn pri ll-wide', 'Download'); db.type = 'button'; db.id = 'll-download'; db.addEventListener('click', () => { create(); });
    const ro = el('span'); ro.id = 'll-runon';                          // Run on: this computer / server (run-on.js)
    tk.append(tl, ov, al, nt, ro, db); b.appendChild(tk);
    try { if (w._runOn) w._runOn.attach(ro, 'lidar'); } catch (_) {}
    ro.addEventListener('change', () => paintTotal());
    w.addEventListener('flex-worker-status', paintServer);

    // Your own scans: point clouds you built yourself with Entwine, served from their folder (entwine-local.js; it was
    // "Link Entwine" under Point Clouds).
    // Each of these two blocks is one box (#ll-own, #ll-lan-box): LiDAR › Sources (lidar-sources.js) shows it in its card.
    const own = el('div'); own.id = 'll-own'; b.appendChild(own);
    own.appendChild(h('Your own scans', 'Point clouds you built yourself (an Entwine output folder on this computer)'));
    own.appendChild(el('div', 'll-note', 'Point clouds you built yourself with Entwine: link their folder once, then serve it and load them like any other cloud.'));
    const ob = el('button', 'll-btn ll-wide', 'Add my own scans…'); ob.type = 'button'; ob.id = 'entwine-btn';
    ob.addEventListener('click', () => { if (w._entwineBtn) w._entwineBtn(); });
    own.appendChild(ob);
    try { if (w._entwineRender) w._entwineRender(); } catch (_) {}

    // Point clouds a LiDAR server on the network serves (the old LAN server's catalog): its footprints on the map,
    // "Add Point Cloud" on one loads it (flex.js window._lanPointClouds → cesium-datasources.js). The address is kept
    // on this computer only (localStorage flex.lanServer; Tokens.js FLEX_BACKEND_URL wins).
    const lan = el('div'); lan.id = 'll-lan-box'; b.appendChild(lan);
    lan.appendChild(h('Point clouds on a LAN server', 'A LiDAR server on your network that lists the point clouds it serves'));
    const lr = el('div', 'll-row'); const li = el('input', 'll-in'); li.id = 'll-lan'; li.type = 'text'; li.maxLength = 200; li.placeholder = 'http://<address>:8083'; li.setAttribute('aria-label', 'Address of the LAN server');
    try { li.value = localStorage.getItem('flex.lanServer') || ''; } catch (_) {}
    const lm = el('div', 'll-msg'); lm.id = 'll-lan-msg';
    const lsay = (t, bad) => { lm.textContent = t; lm.classList.toggle('bad', !!bad); };
    const lb = el('button', 'll-btn', 'Show on the map'); lb.type = 'button'; lb.id = 'll-lan-show';
    lb.addEventListener('click', async () => {
      const v = li.value.trim();
      if (v && !/^https?:\/\/[^\s/]+/i.test(v)) { lsay('The address starts with http:// or https://', true); return; }
      try { if (v) localStorage.setItem('flex.lanServer', v); else localStorage.removeItem('flex.lanServer'); } catch (_) {}
      if (!w._lanPointClouds) { lsay('Not ready yet: try again in a moment.', true); return; }
      lb.disabled = true; lsay('Asking ' + w._lanPointClouds.base() + ' for its point clouds…');
      const r = await w._lanPointClouds.load(); lb.disabled = false;
      lsay(r && r.ok ? (r.count ? `${r.count} point cloud${r.count === 1 ? '' : 's'} on the map (cyan): pick one and press Add Point Cloud.` : 'The server lists no point clouds.') : 'No answer from ' + w._lanPointClouds.base() + '. Is it on, and is the address right?', !(r && r.ok));
    });
    lr.append(li, lb); lan.append(lr, lm);
    paintList(); paintFind(); paintServer();
  }
  function opened() {
    if (!isOpen()) { if (picker) picker.outline(false); return; }
    ensurePicker(); paintFixed();
    if (picker && !S.fixed) { picker.refresh(); if (picker.area()) picker.outline(); }
    refresh();
  }
  /** Open the LiDAR pane and this section, optionally with an area chosen ({ ring, name }). */
  function open(a) {
    const pane = $('lidarCollapsible'), btn = doc.querySelector('[data-target="#lidarCollapsible"]');
    if (pane && !pane.classList.contains('show') && btn) btn.click();
    const head = $('ll-head');
    if (head && !isOpen()) head.click(); else opened();
    if (a) setArea(a);
    if (head && head.scrollIntoView) setTimeout(() => head.scrollIntoView({ block: 'start' }), 150);
    return true;
  }

  const css = doc.createElement('style');
  css.textContent = `
  :is(#lidarlocal-host, #lidar-sources) .ll-note, :is(#lidarlocal-host, #lidar-sources) .ll-dim { font-size: 10.5px; color: rgba(255,255,255,.55); margin: 2px 0 4px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-h { font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: rgba(255,255,255,.5); margin: 10px 0 3px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-status { font-size: 10.5px; color: rgba(255,255,255,.7); line-height: 1.5; } :is(#lidarlocal-host, #lidar-sources) .ll-status .ico { vertical-align: -2px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-dir { word-break: break-all; } :is(#lidarlocal-host, #lidar-sources) .ll-status .ok { color: #7bd88f; } :is(#lidarlocal-host, #lidar-sources) .ll-status .bad { color: #ffb86b; }
  :is(#lidarlocal-host, #lidar-sources) .ll-link { background: none; border: 0; padding: 0; color: #8ab4f8; font-size: 10.5px; cursor: pointer; text-decoration: underline; }
  :is(#lidarlocal-host, #lidar-sources) .ll-set { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; font-size: 11px; margin: 4px 0; } :is(#lidarlocal-host, #lidar-sources) .ll-set[hidden] { display: none; }
  :is(#lidarlocal-host, #lidar-sources) .ll-set input { width: 62px; background: #222; color: #eee; border: 1px solid #444; border-radius: 3px; padding: 2px 4px; font-size: 11px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-row { display: flex; gap: 5px; align-items: center; margin: 4px 0; } :is(#lidarlocal-host, #lidar-sources) .ll-l { font-size: 11px; color: rgba(255,255,255,.7); }
  :is(#lidarlocal-host, #lidar-sources) .ll-in { background: #222; color: #eee; border: 1px solid #444; border-radius: 3px; padding: 3px 5px; font-size: 11px; min-width: 0; flex: 1; }
  :is(#lidarlocal-host, #lidar-sources) .ll-btn { background: #222; color: #eee; border: 1px solid #555; border-radius: 3px; padding: 3px 8px; font-size: 11px; cursor: pointer; white-space: nowrap; }
  :is(#lidarlocal-host, #lidar-sources) .ll-btn:hover:not(:disabled) { border-color: #999; } :is(#lidarlocal-host, #lidar-sources) .ll-btn:disabled { opacity: .45; cursor: default; }
  :is(#lidarlocal-host, #lidar-sources) .ll-btn.pri { border-color: #7bd88f; color: #a8e6b4; } :is(#lidarlocal-host, #lidar-sources) .ll-btn.danger { margin-left: auto; color: #ffb0a4; }
  :is(#lidarlocal-host, #lidar-sources) .ll-wide { width: 100%; margin-top: 6px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-none { font-size: 10.5px; color: rgba(255,255,255,.4); }
  :is(#lidarlocal-host, #lidar-sources) .ll-card { border: 1px solid rgba(255,255,255,.15); border-radius: 4px; padding: 5px 7px; margin: 4px 0; font-size: 11px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-c1 { display: flex; gap: 6px; align-items: center; } :is(#lidarlocal-host, #lidar-sources) .ll-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  :is(#lidarlocal-host, #lidar-sources) .ll-c2 { color: rgba(255,255,255,.6); font-size: 10.5px; margin-top: 1px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-chip, :is(#lidarlocal-host, #lidar-sources) .ll-tag { font-size: 9.5px; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; padding: 0 6px; color: rgba(255,255,255,.75); white-space: nowrap; }
  :is(#lidarlocal-host, #lidar-sources) .ll-chip.ok { border-color: #7bd88f; color: #7bd88f; } :is(#lidarlocal-host, #lidar-sources) .ll-chip.bad { border-color: #ff9a8a; color: #ff9a8a; }
  :is(#lidarlocal-host, #lidar-sources) .ll-chip.warn, :is(#lidarlocal-host, #lidar-sources) .ll-tag.warn { border-color: #ffb86b; color: #ffb86b; } :is(#lidarlocal-host, #lidar-sources) .ll-chip.run { border-color: #8ab4f8; color: #8ab4f8; }
  :is(#lidarlocal-host, #lidar-sources) .ll-bar { height: 4px; background: rgba(255,255,255,.12); border-radius: 2px; margin: 5px 0 2px; overflow: hidden; } :is(#lidarlocal-host, #lidar-sources) .ll-bar > div { height: 100%; background: #7bd88f; transition: width .3s; }
  :is(#lidarlocal-host, #lidar-sources) .ll-bar.wait > div { background: repeating-linear-gradient(90deg, rgba(123,216,143,.25) 0 8px, rgba(123,216,143,.6) 8px 16px); }
  :is(#lidarlocal-host, #lidar-sources) .ll-step { font-size: 10.5px; color: rgba(255,255,255,.7); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  :is(#lidarlocal-host, #lidar-sources) .ll-err, :is(#lidarlocal-host, #lidar-sources) .ll-warn { font-size: 10.5px; color: #ff9a8a; margin: 3px 0; } :is(#lidarlocal-host, #lidar-sources) .ll-warn { color: #ffb86b; }
  :is(#lidarlocal-host, #lidar-sources) .ll-btns { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
  :is(#lidarlocal-host, #lidar-sources) .ll-msg { font-size: 11px; color: rgba(255,255,255,.65); margin: 5px 0; min-height: 4px; } :is(#lidarlocal-host, #lidar-sources) .ll-msg.bad { color: #ff9a8a; }
  :is(#lidarlocal-host, #lidar-sources) .ll-fixed { font-size: 11px; margin: 3px 0; }
  :is(#lidarlocal-host, #lidar-sources) .ll-gh, :is(#lidarlocal-host, #lidar-sources) .ll-g { display: grid; grid-template-columns: 16px minmax(0, 1fr) 34px 44px 38px 62px; gap: 5px; align-items: center; font-size: 10.5px; padding: 2px 0; margin: 0; }
  :is(#lidarlocal-host, #lidar-sources) .ll-gh { color: rgba(255,255,255,.45); font-size: 9.5px; text-transform: uppercase; letter-spacing: .04em; } :is(#lidarlocal-host, #lidar-sources) .ll-g { cursor: pointer; border-top: 1px solid rgba(255,255,255,.08); }
  :is(#lidarlocal-host, #lidar-sources) .ll-gn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } :is(#lidarlocal-host, #lidar-sources) .ll-g span:nth-child(n+3), :is(#lidarlocal-host, #lidar-sources) .ll-gh span:nth-child(n+3) { text-align: right; }
  :is(#lidarlocal-host, #lidar-sources) .ll-total { font-size: 11px; margin: 6px 0 2px; } :is(#lidarlocal-host, #lidar-sources) .ll-ck { display: flex; align-items: center; gap: 6px; font-size: 11px; margin: 4px 0 0; }
  .ll-log { max-height: 60vh; overflow: auto; font-size: 10.5px; white-space: pre-wrap; word-break: break-all; margin: 0; }`;
  doc.head.appendChild(css);

  w._lidarLocal = { open, refresh, state: () => S, find, create, act, load, setArea, area, base: () => BASE, saveSettings, pure };
  const start = () => {
    mk();
    const pane = $('lidarCollapsible');
    if (pane) new MutationObserver(() => { if (pane.classList.contains('show') && isOpen()) opened(); else if (picker) picker.outline(false); }).observe(pane, { attributes: true, attributeFilter: ['class'] });
    w.addEventListener('flex-project-changed', () => { if (picker && isOpen()) picker.refresh(); });
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : this);
