// scan-compare.js — Compare with scan: a survey's shots, as its survey file has them, beside its scanned pages.
//
// Opened from a survey or station card ("Compare with scan", only when the survey has a tagged scan page) or from a
// page in Documents ("Compare with survey"). No menu entry of its own (decided 2026-12-20). Full screen over the map;
// closing with changes not saved asks Save, Discard or Keep editing.
//
//   left    the survey's tagged pages (Survey notes and Sketches), one at a time: pan by dragging, zoom with the wheel.
//           With a shot selected, a click on the page marks where that shot is written; with two marks on a page the
//           other shots light up where they should be (scan-compare-core.js rowBand).
//           Under the page, its status: Not looked at · Digitized · Confirmed · No shots. Only a person sets
//           Confirmed (this button); nothing automatic ever does.
//   right   the shots of the survey from its .dat (found by the survey's name in the project folder's .dat files):
//           splays flagged and left out of the length, Compass flags L / X shown. Double-click a value to correct it.
//   header  the source file, the declination check (the file's against the World Magnetic Model for the survey's date,
//           at the survey's first station), the survey's length.
//
// Corrections are kept in the project's own logs (scanfix.set, flexlib.js), never written into the .dat or the Compass
// project (how FLEX works with Compass is parked, decided 2026-12-20). Page marks: scanpin.set. Page status: the
// document's doc.page { scan } (the Project pane's survey data bar counts them).
//
// While open it takes every key first, so the map's keys (Z / X / C points at the camera, flying, …) do nothing behind it.
//
// window._scanCompare = { open, close, isOpen, pagesFor, forPage, canCompare }
(function () {
  'use strict';
  const A = window._pjApi, C = window._scanCore;
  if (!A || !C) return;
  const { pj, FL, el, btn, esc } = A;
  const LIB = '/api/lib/';
  const FIELDS = [['from', 'From'], ['to', 'To'], ['len', 'Length'], ['az', 'Azimuth'], ['inc', 'Incl.'], ['baz', 'Back az'], ['binc', 'Back incl.'], ['l', 'L'], ['r', 'R'], ['u', 'U'], ['d', 'D']];

  // ── What a cave's loaded survey files say: its surveys and their stations ──
  function surveysOfCave(cid) {
    const by = new Map();
    (A.partsOf ? A.partsOf(cid) : []).forEach(({ imp, codes }) => {
      (imp.parsed.surveys || []).forEach(s => { if (codes.has(s.code) && s.code && !by.has(s.code)) by.set(s.code, new Set()); });
      const put = (code, name) => { if (name && by.has(code || '')) by.get(code).add(name); };
      (imp.parsed.stations || []).forEach(s => put(s.survey, s.name));
      (imp.parsed.segments || []).forEach(sg => sg.points.forEach(q => put(sg.survey, q.name)));
    });
    return [...by].map(([code, st]) => ({ code, stations: [...st] }));
  }
  const stationsOf = (cid, code) => (A.stationsOfSurvey ? [...A.stationsOfSurvey(cid, code)] : []);
  const docsOfProject = () => (pj.pid && pj.D ? FL.docsOf(pj.D, pj.P) : []);
  /** The scan pages of a survey: [{ doc, i, h, page, via }]. */
  const pagesFor = (cid, code) => (cid && code ? C.surveyPages(FL, docsOfProject(), cid, code, stationsOf(cid, code)) : []);
  const canCompare = (cid, code) => !!(pj.pid && pagesFor(cid, code).length);
  /** The surveys a document's page is about (to open from Documents). */
  const forPage = (d, i) => (pj.pid ? C.pageSurveys(FL, d, i, surveysOfCave) : []);

  // ── The project's .dat files, read once (and again when one changes) ─────
  const datCache = new Map();               // path → { s, m, dat }
  let parseDat = null;
  async function loadParser() {
    if (!parseDat) parseDat = (await import('./compass-dat.js')).parseDat;
    return parseDat;
  }
  async function projectDats(onStep) {
    const r = await fetch(LIB + 'tree?project=' + encodeURIComponent(pj.pid));
    const o = r.ok ? await r.json() : { folder: null, files: [] };
    if (!o.folder) return { folder: null, dats: [] };
    const files = (o.files || []).filter(f => C.isDatPath(f.p, f.s));
    const parse = await loadParser();
    const out = [];
    let k = 0;
    const one = async f => {
      const c = datCache.get(f.p);
      if (c && c.s === f.s && c.m === f.m) { out.push({ path: f.p, dat: c.dat }); return; }
      try {
        const rr = await fetch(LIB + 'file?project=' + encodeURIComponent(pj.pid) + '&path=' + encodeURIComponent(f.p));
        if (!rr.ok) return;
        const text = new TextDecoder('windows-1252').decode(await rr.arrayBuffer());     // Compass writes ANSI
        if (!/SURVEY NAME\s*:/i.test(text)) return;
        const dat = parse(text);
        datCache.set(f.p, { s: f.s, m: f.m, dat });
        out.push({ path: f.p, dat });
      } catch (e) { console.warn('[scan compare] could not read', f.p, e); }
      finally { if (onStep) onStep(++k, files.length); }
    };
    for (let i = 0; i < files.length; i += 6) await Promise.all(files.slice(i, i + 6).map(one));
    return { folder: o.folder, dats: out };
  }

  // ── State ─────────────────────────────────────────────────────────────────
  // V: the open view. pend: changes not saved yet — fixes (id → entry, or { removed }), status (page h → { doc, v }),
  // pins (h|key → y or null).
  let V = null, root = null;
  const newPend = () => ({ fixes: new Map(), status: new Map(), pins: new Map(), decl: null });
  const dirty = () => !!V && (V.pend.fixes.size + V.pend.status.size + V.pend.pins.size) > 0;
  const isOpen = () => !!V;

  function css() {
    if (document.getElementById('scx-css')) return;
    const s = document.createElement('style'); s.id = 'scx-css';
    s.textContent = `
#scan-compare { position: fixed; inset: 0; z-index: 100000; display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; box-sizing: border-box;
  background: var(--fx-ground, #111317); color: var(--fx-text, #eceef2); font: 12px/1.4 var(--fx-font, system-ui, sans-serif); }
#scan-compare button { font: inherit; cursor: pointer; }
#scan-compare .scx-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
#scan-compare .scx-path { color: var(--fx-muted, #969cab); font-size: 11px; }
#scan-compare h1 { margin: 0; font-size: 15px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
#scan-compare .scx-chip { background: var(--fx-panel-solid, #1b1e24); border: 1px solid var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); padding: 5px 9px; display: inline-flex; gap: 6px; align-items: center; }
#scan-compare .scx-chip.warn { border-color: var(--fx-warn, #ffd166); }
#scan-compare .scx-chip select { background: transparent; color: inherit; border: 0; font: inherit; max-width: 360px; }
#scan-compare .scx-chip select option { background: #1b1e24; }
#scan-compare .scx-x { margin-left: auto; }
#scan-compare .scx-btn { background: var(--fx-panel-solid, #1b1e24); color: inherit; border: 1px solid var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); padding: 5px 10px; }
#scan-compare .scx-btn:hover { border-color: var(--fx-muted, #969cab); }
#scan-compare .scx-btn.primary { background: var(--fx-accent, #ff6b3d); border-color: var(--fx-accent, #ff6b3d); color: #111317; font-weight: 600; }
#scan-compare .scx-btn:disabled { opacity: .45; cursor: default; }
#scan-compare .scx-btn.small { padding: 1px 6px; font-size: 11px; }
#scan-compare .scx-main { flex: 1; min-height: 0; display: flex; gap: 12px; }
#scan-compare .scx-left { width: 46%; min-width: 320px; display: flex; flex-direction: column; gap: 6px; }
#scan-compare .scx-pages { display: flex; gap: 4px; overflow-x: auto; flex: none; }
#scan-compare .scx-pg { white-space: nowrap; background: var(--fx-panel-solid, #1b1e24); border: 1px solid var(--fx-line, #2d313a); color: var(--fx-muted, #969cab); border-radius: var(--fx-r, 2px); padding: 3px 8px; }
#scan-compare .scx-pg.on { color: var(--fx-text, #eceef2); border-color: var(--fx-accent, #ff6b3d); }
#scan-compare .scx-dot { display: inline-block; width: 7px; height: 7px; margin-right: 5px; background: #555b66; }
#scan-compare .scx-dot.digitized { background: var(--fx-warn, #ffd166); } #scan-compare .scx-dot.confirmed { background: var(--fx-ok, #6fcf97); } #scan-compare .scx-dot.noshots { background: #7d8596; border-radius: 50%; }
#scan-compare .scx-stage { flex: 1; min-height: 0; position: relative; overflow: hidden; background: #0b0c0f; border: 1px solid var(--fx-line, #2d313a); cursor: grab; }
#scan-compare .scx-stage.drag { cursor: grabbing; } #scan-compare .scx-stage.pick { cursor: crosshair; }
#scan-compare .scx-sheet { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
#scan-compare .scx-sheet img { position: absolute; user-select: none; -webkit-user-drag: none; pointer-events: none; }
#scan-compare .scx-band { position: absolute; left: 0; right: 0; background: rgba(255, 196, 80, .32); border-top: 2px solid rgba(255, 196, 80, .9); border-bottom: 2px solid rgba(255, 196, 80, .9); pointer-events: none; }
#scan-compare .scx-band.est { background: rgba(255, 196, 80, .16); border-style: dashed; }
#scan-compare .scx-hint { color: var(--fx-muted, #969cab); font-size: 11px; }
#scan-compare .scx-status { display: flex; gap: 0; align-items: center; flex-wrap: wrap; }
#scan-compare .scx-status > span { margin-right: 8px; color: var(--fx-muted, #969cab); }
#scan-compare .scx-status button { background: var(--fx-panel-solid, #1b1e24); color: var(--fx-muted, #969cab); border: 1px solid var(--fx-line, #2d313a); padding: 4px 10px; margin-left: -1px; }
#scan-compare .scx-status button.on { color: var(--fx-text, #eceef2); background: var(--fx-accent-soft, rgba(255,107,61,.15)); border-color: var(--fx-accent, #ff6b3d); position: relative; }
#scan-compare .scx-right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; background: var(--fx-panel-solid, #1b1e24); border: 1px solid var(--fx-line, #2d313a); padding: 10px; }
#scan-compare .scx-tablebox { flex: 1; min-height: 0; overflow: auto; }
#scan-compare table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
#scan-compare th { position: sticky; top: 0; background: var(--fx-panel-solid, #1b1e24); text-align: right; font-weight: 600; color: var(--fx-muted, #969cab); font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; padding: 5px 6px; border-bottom: 1px solid var(--fx-line, #2d313a); }
#scan-compare td { text-align: right; padding: 4px 6px; border-bottom: 1px solid #24272e; white-space: nowrap; }
#scan-compare td.t, #scan-compare th.t { text-align: left; }
#scan-compare tr.sel td { background: var(--fx-accent-soft, rgba(255,107,61,.15)); }
#scan-compare tr.splay td { color: var(--fx-muted, #969cab); }
#scan-compare tr.out td { text-decoration: line-through; color: var(--fx-muted, #969cab); }
#scan-compare td.fix { background: rgba(111, 207, 151, .16); color: var(--fx-ok, #6fcf97); }
#scan-compare td.fix.pend { background: rgba(255, 209, 102, .16); color: var(--fx-warn, #ffd166); }
#scan-compare td input { width: 64px; background: #0b0c0f; color: inherit; border: 1px solid var(--fx-accent, #ff6b3d); font: inherit; text-align: right; padding: 1px 3px; }
#scan-compare td.t input { text-align: left; }
#scan-compare .scx-note { color: var(--fx-muted, #969cab); font-size: 11px; white-space: normal; text-align: left; min-width: 150px; }
#scan-compare .scx-foot { display: flex; gap: 8px; align-items: center; border-top: 1px solid var(--fx-line, #2d313a); padding-top: 8px; }
#scan-compare .scx-foot .scx-msg { flex: 1; color: var(--fx-muted, #969cab); }
#scan-compare .scx-empty { padding: 24px; color: var(--fx-muted, #969cab); line-height: 1.6; }
`;
    document.head.appendChild(s);
  }

  // ── Open / close ──────────────────────────────────────────────────────────
  /** o: { cid, code, h (a page to start on) }. */
  async function open(o) {
    if (!pj.pid || !o || !o.cid || !o.code) return false;
    if (V && !(await close())) return false;
    const pages = pagesFor(o.cid, o.code);
    if (!pages.length) { A.toast(`Survey ${o.code} has no scanned pages tagged to it (tag a page in Documents first)`); return false; }
    css();
    if (window._info && window._info.stopMedia) window._info.stopMedia();
    V = { cid: o.cid, code: o.code, cave: A.caveName ? A.caveName(o.cid) : '', pages, pi: Math.max(0, pages.findIndex(p => p.h === o.h)),
      cands: [], ci: 0, src: null, rows: [], sel: null, pend: newPend(), loading: 'Looking for the survey in the project’s .dat files…', model: undefined,
      view: { s: 1, x: 0, y: 0 }, edit: null };
    root = el('div'); root.id = 'scan-compare'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Compare with scan');
    document.body.appendChild(root);
    window.addEventListener('keydown', onKey, true);
    render();
    try {
      const r = await projectDats((k, n) => { if (V) { V.loading = `Reading the project’s .dat files… ${k} of ${n}`; paintRight(); } });
      if (!V) return true;
      V.folder = r.folder;
      V.cands = C.findSurvey(r.dats, o.code, V.cave);
      const keep = remembered();
      const at = keep ? V.cands.findIndex(c => c.path === keep.path && c.si === keep.si) : -1;
      V.ci = at >= 0 ? at : 0;
    } catch (e) { console.warn('[scan compare]', e); }
    if (!V) return true;
    V.loading = null;
    useSource(V.ci);
    return true;
  }
  const memKey = () => 'flex.scanCompare.src.' + pj.pid + '.' + V.cid + '.' + V.code;
  function remembered() { try { return JSON.parse(localStorage.getItem(memKey()) || 'null'); } catch (_) { return null; } }
  function useSource(i) {
    V.ci = i;
    const c = V.cands[i] || null;
    V.src = c;
    V.rows = c ? C.rowsOf(c.survey) : [];
    V.unit = c ? C.lenUnit(c.survey) : 'ft';
    V.back = c ? C.hasBacksights(c.survey, V.rows) : false;
    V.sel = V.rows.length ? 0 : null;
    V.model = undefined;
    if (c && V.cands.length > 1) { try { localStorage.setItem(memKey(), JSON.stringify({ path: c.path, si: c.si })); } catch (_) {} }
    render();
    if (c) modelDecl(c);
  }
  // The model's declination for the survey's date, at its first station (or any station of the survey on the map).
  async function modelDecl(c) {
    const yr = C.yearOf(c.survey.date), name = (V.rows.find(r => r.from) || {}).from;
    let pos = null;
    try {
      const sp = name && A.stationPos ? A.stationPos(V.cid, name) : null;
      const st = sp ? null : stationsOf(V.cid, V.code).map(n => A.stationPos(V.cid, n)).find(Boolean);
      const cart = sp || st;
      if (cart && window.Cesium) { const g = Cesium.Cartographic.fromCartesian(cart); pos = { lat: Cesium.Math.toDegrees(g.latitude), lon: Cesium.Math.toDegrees(g.longitude) }; }
    } catch (_) {}
    if (!yr || !pos || !A.declAt) { if (V && V.src === c) { V.model = null; paintHead(); } return; }
    const m = await A.declAt(pos.lat, pos.lon, yr);
    if (V && V.src === c) { V.model = m == null ? null : m; paintHead(); }
  }
  /** Closing with changes not saved asks Save / Discard / Keep editing. → true when closed. */
  async function close() {
    if (!V) return true;
    if (V.edit && !commitEdit()) return false;
    if (dirty()) {
      const r = await A.dialog({ title: 'Save your changes?', text: `${summary()} not saved yet.`,
        buttons: [{ label: 'Keep editing', value: null }, { label: 'Discard', value: 'discard', danger: true }, { label: 'Save', value: 'save', primary: true }] });
      if (!r) return false;
      if (r.button === 'save' && !(await save())) return false;
    }
    window.removeEventListener('keydown', onKey, true);
    if (root) root.remove();
    root = null; V = null;
    return true;
  }
  function summary() {
    const p = V.pend, out = [];
    if (p.fixes.size) out.push(`${p.fixes.size} correction${p.fixes.size === 1 ? '' : 's'}`);
    if (p.status.size) out.push(`${p.status.size} page status${p.status.size === 1 ? '' : 'es'}`);
    if (p.pins.size) out.push(`${p.pins.size} mark${p.pins.size === 1 ? '' : 's'} on pages`);
    return out.join(', ') || 'Nothing';
  }
  async function save() {
    if (!V || !dirty()) return true;
    if (V.edit && !commitEdit()) return false;
    if (pj.readonly) { A.toast('This project is read-only here (a snapshot, or archived)'); return false; }
    if (A.ensureAuthor && !(await A.ensureAuthor())) return false;
    const P = V.pend;
    let n = 0;
    for (const [id, f] of P.fixes) {
      const e = await A.record('scanfix.set', f.removed ? { fix: id, removed: true } : Object.assign({ fix: id }, f), null, { quiet: true });
      if (!e) return false;
      P.fixes.delete(id); n++;
    }
    for (const [k, y] of P.pins) {
      const i = k.indexOf('|');
      const e = await A.record('scanpin.set', { page: k.slice(0, i), key: k.slice(i + 1), y }, null, { quiet: true });
      if (!e) return false;
      P.pins.delete(k); n++;
    }
    for (const [h, s] of P.status) {
      const e = await A.record('doc.page', { doc: s.doc, h, fields: { scan: s.v } }, 'docs', { quiet: true });
      if (!e) return false;
      P.status.delete(h); n++;
    }
    if (A.refresh) A.refresh('scanfix.set');
    A.toast(`Saved ${n} change${n === 1 ? '' : 's'} in the project (the survey file is unchanged)`);
    if (V) render();
    return true;
  }
  function discard() { if (!V) return; V.pend = newPend(); V.edit = null; render(); }

  // ── Corrections and marks: saved, with what is not saved yet on top ───────
  function liveFixes() {
    if (!V || !V.src) return [];
    const file = V.src.path, sv = V.src.survey.name;
    const m = new Map(FL.scanFixesOf(pj.P, file, sv).map(f => [f.id, Object.assign({ saved: true }, f)]));
    V.pend.fixes.forEach((f, id) => {
      if (f.file !== undefined && (f.file !== file || f.survey !== sv)) return;
      if (f.removed) m.delete(id); else m.set(id, Object.assign({ id, pend: true }, f));
    });
    return [...m.values()];
  }
  function setFix(n, field, now) {
    const r = V.rows[n], file = V.src.path, sv = V.src.survey.name, id = C.fixId(file, sv, n, field);
    const was = n < 0 ? String(V.src.survey.declination) : r[field] == null ? '' : String(r[field]);
    const saved = (pj.P.scanfixes || {})[id], savedLive = saved && !saved.removed;
    if (now === was) {                                           // back to the file's value: no correction
      if (savedLive) V.pend.fixes.set(id, { removed: true, file, survey: sv }); else V.pend.fixes.delete(id);
      return;
    }
    if (savedLive && saved.now === now) { V.pend.fixes.delete(id); return; }
    const pg = V.pages[V.pi];
    V.pend.fixes.set(id, { file, survey: sv, n, from: r ? r.from : '', to: r ? r.to : '', field, was, now, page: pg ? pg.h : '', doc: pg ? pg.doc.id : '' });
  }
  function pinsOn(h) {
    if (!V || !V.src) return [];
    const pre = C.shotKey(V.src.path, V.src.survey.name, '');
    const m = new Map();
    Object.values(pj.P.scanpins || {}).forEach(p => { if (p.page === h && p.key.startsWith(pre)) m.set(p.key, p.y); });
    V.pend.pins.forEach((y, k) => { const i = k.indexOf('|'); if (k.slice(0, i) === h && k.slice(i + 1).startsWith(pre)) { if (y == null) m.delete(k.slice(i + 1)); else m.set(k.slice(i + 1), y); } });
    return [...m].map(([k, y]) => ({ n: +k.slice(pre.length), y })).filter(p => Number.isFinite(p.n));
  }
  const statusOf = pg => (V.pend.status.has(pg.h) ? V.pend.status.get(pg.h).v : pg.page.scan || '');
  function setStatus(pg, v) {
    if ((pg.page.scan || '') === v) V.pend.status.delete(pg.h); else V.pend.status.set(pg.h, { doc: pg.doc.id, v });
    render();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  function render() {
    if (!V || !root) return;
    if (!root.firstChild) {
      root.innerHTML = '<div class="scx-head"></div><div class="scx-main"><div class="scx-left"><div class="scx-pages"></div><div class="scx-stage"><div class="scx-sheet"><img alt=""><div class="scx-band" hidden></div></div></div><div class="scx-hint"></div><div class="scx-status"></div></div><div class="scx-right"></div></div>';
      stageEvents(root.querySelector('.scx-stage'));
    }
    paintHead(); paintPages(); paintPage(); paintRight();
  }
  function paintHead() {
    if (!V || !root) return;
    const h = root.querySelector('.scx-head'); h.textContent = '';
    const t = el('div');
    const sv = V.src && V.src.survey;
    t.appendChild(el('div', 'scx-path', `${V.cave || 'Cave'} › Survey ${V.code}${sv && sv.date ? ' · ' + C.dateText(sv.date) : ''}${sv && sv.comment ? ' · ' + sv.comment : ''}`));
    t.appendChild(el('h1', null, 'Compare with scan'));
    h.appendChild(t);
    if (V.cands.length > 1) {
      const c = el('label', 'scx-chip'); c.appendChild(el('span', null, 'Source'));
      const s = el('select');
      V.cands.forEach((x, i) => { const o = el('option', null, `${x.path} · survey ${x.survey.name}`); o.value = i; if (i === V.ci) o.selected = true; s.appendChild(o); });
      s.addEventListener('change', () => { if (V.pend.fixes.size) { A.toast('Save or discard the corrections first: they belong to this file'); s.value = V.ci; return; } useSource(+s.value); });
      c.appendChild(s); h.appendChild(c);
    } else if (V.src) h.appendChild(el('span', 'scx-chip', 'Source: ' + V.src.path));
    if (V.src) {
      const fx = liveFixes().find(f => f.n < 0 && f.field === 'declination');
      const fileD = V.src.survey.declination;
      const dc = C.declCheck(fx ? +fx.now : fileD, V.model);
      const chip = el('span', 'scx-chip' + (dc.known && dc.warn ? ' warn' : ''));
      chip.dataset.k = 'decl';
      const txt = (fx ? `Declination ${C.fmt(+fx.now)}° (corrected; file ${C.fmt(fileD)}°)` : `Declination: file ${C.fmt(fileD)}°`) +
        (V.model === undefined ? ', model…' : dc.known ? `, model ${C.fmt(dc.model)}° for ${C.dateText(V.src.survey.date).slice(0, 7)}${dc.warn ? ` · differs by ${C.fmt(Math.abs(dc.diff))}°` : ''}` : (C.yearOf(V.src.survey.date) ? ', no model (survey not on the map)' : ', no model (no date)'));
      chip.appendChild(el('span', null, txt));
      chip.title = 'The file’s declination against the World Magnetic Model for the survey’s date, at its first station. A correction here stays in FLEX; the file is unchanged.';
      if (dc.known && dc.warn && !fx) chip.appendChild(btn('Use model', () => { setFix(-1, 'declination', String(dc.model)); render(); }, 'scx-btn small'));
      if (fx) chip.appendChild(btn('Undo', () => { setFix(-1, 'declination', String(fileD)); render(); }, 'scx-btn small'));
      h.appendChild(chip);
      const L = C.surveyLength(V.rows.map(r => C.fixedRow(r, placed().byRow.get(r.n))), V.unit);
      const lc = el('span', 'scx-chip', `Length ${V.unit === 'm' ? C.fmt(L.m) + ' m' : C.fmt(L.own) + ' ft (' + C.fmt(L.m) + ' m)'}` +
        (L.splays ? ` · ${L.splays} splay${L.splays === 1 ? '' : 's'} left out` : '') + (L.left ? ` · ${L.left} flagged left out` : ''));
      lc.dataset.k = 'length';
      h.appendChild(lc);
    }
    const x = btn('✕ Close', () => close(), 'scx-btn scx-x'); x.title = 'Close (Esc)'; h.appendChild(x);
  }
  function paintPages() {
    const b = root.querySelector('.scx-pages'); b.textContent = '';
    V.pages.forEach((pg, i) => {
      const it = el('button', 'scx-pg' + (i === V.pi ? ' on' : '')); it.type = 'button';
      const dot = el('span', 'scx-dot ' + statusOf(pg)); it.appendChild(dot);
      it.appendChild(document.createTextNode(`${pg.doc.title || 'Untitled'} · p${pg.i + 1}`));
      it.title = C.statusLabel(statusOf(pg)) + (pg.via === 'survey' ? '' : ' · tagged by its stations');
      it.addEventListener('click', () => { V.pi = i; V.view = null; render(); });
      b.appendChild(it);
    });
  }
  function paintPage() {
    const pg = V.pages[V.pi], stage = root.querySelector('.scx-stage'), sheet = stage.querySelector('.scx-sheet'), im = sheet.querySelector('img');
    const url = A.blobUrl(pg.page);
    if (im.dataset.src !== url) {
      im.dataset.src = url; im.removeAttribute('style'); sheet.style.width = sheet.style.height = '0px';
      im.onload = () => { layoutSheet(); fit(); paintBand(); };
      im.src = url;
    } else { layoutSheet(); if (!V.view) fit(); paintBand(); }
    const hint = root.querySelector('.scx-hint');
    hint.textContent = V.rows.length ? (V.sel != null ? `Click the page where shot ${V.rows[V.sel].from}–${V.rows[V.sel].to || '…'} is written to mark it; with two marks the other shots light up. Drag to pan, wheel to zoom.` : 'Pick a shot on the right, then click where it is written.')
      : 'Drag to pan, wheel to zoom.';
    const st = root.querySelector('.scx-status'); st.textContent = '';
    st.appendChild(el('span', null, `Page ${pg.i + 1} of “${pg.doc.title || 'Untitled'}”`));
    const cur = statusOf(pg);
    C.STATUS.forEach(s => {
      const b = btn(s.label, () => setStatus(pg, s.v), s.v === cur ? 'on' : '');
      b.dataset.status = s.v; b.title = s.tip; st.appendChild(b);
    });
    // Who did each step: "Digitized by …" and "Checked by …" (the person who pressed Confirmed, and when).
    const by = pg.page.scanBy || {}, saved = pg.page.scan || '', parts = [];
    const one = (label, x) => `${label} by ${x.who || 'someone'}${x.t && A.when ? ', ' + A.when(x.t) : ''}`;
    if (cur === saved) {
      if (by.digitized && (cur === 'digitized' || cur === 'confirmed')) parts.push(one('Digitized', by.digitized));
      if (by.confirmed && cur === 'confirmed') parts.push(one('Checked', by.confirmed));
      if (by.noshots && cur === 'noshots') parts.push(one('Marked no shots', by.noshots));
    } else if (cur === 'confirmed') parts.push('Checked by you once saved: your name and the date are kept with the page');
    else if (cur) parts.push('Not saved yet');
    const who = el('div', 'scx-by', parts.join(' · ')); who.style.cssText = 'flex-basis:100%;margin-top:4px;color:var(--fx-muted,#969cab);font-size:11px';
    if (parts.length) st.appendChild(who);
  }
  // The sheet holds the page as shown (turned by its rotation): its size at zoom 1 is the image's, sides swapped at 90°.
  function layoutSheet() {
    const pg = V.pages[V.pi], sheet = root.querySelector('.scx-sheet'), im = sheet.querySelector('img');
    const w = im.naturalWidth, h = im.naturalHeight;
    if (!w || !h) return;
    const rot = ((pg.page.rot || 0) % 360 + 360) % 360, side = rot % 180 !== 0;
    const W = side ? h : w, H = side ? w : h;
    sheet.style.width = W + 'px'; sheet.style.height = H + 'px';
    Object.assign(im.style, { width: w + 'px', height: h + 'px', left: (W - w) / 2 + 'px', top: (H - h) / 2 + 'px', transform: `rotate(${rot}deg)` });
    V.sheet = { W, H };
  }
  function fit() {
    const stage = root.querySelector('.scx-stage');
    if (!V.sheet) return;
    const s = Math.min(stage.clientWidth / V.sheet.W, stage.clientHeight / V.sheet.H) || 1;
    V.view = { s, x: (stage.clientWidth - V.sheet.W * s) / 2, y: 0 };
    applyView();
  }
  function applyView() { const sh = root.querySelector('.scx-sheet'); if (V.view) sh.style.transform = `translate(${V.view.x}px, ${V.view.y}px) scale(${V.view.s})`; }
  function paintBand() {
    const band = root.querySelector('.scx-band');
    const pg = V.pages[V.pi];
    const b = V.sel != null && V.sheet ? C.rowBand(pinsOn(pg.h), V.sel) : null;
    if (!b) { band.hidden = true; return; }
    band.hidden = false; band.classList.toggle('est', b.est);
    band.style.top = (b.y - b.h / 2) * V.sheet.H + 'px'; band.style.height = b.h * V.sheet.H + 'px';
  }
  function stageEvents(stage) {
    let drag = null;
    stage.addEventListener('mousedown', e => {
      if (e.button !== 0 || !V || !V.view) return;
      drag = { x: e.clientX, y: e.clientY, vx: V.view.x, vy: V.view.y, moved: false };
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!drag || !V) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true; stage.classList.add('drag');
      V.view.x = drag.vx + dx; V.view.y = drag.vy + dy; applyView();
    });
    window.addEventListener('mouseup', e => {
      if (!drag || !V) { drag = null; return; }
      const d = drag; drag = null; stage.classList.remove('drag');
      if (d.moved || V.sel == null || !V.sheet) return;
      const r = stage.querySelector('.scx-sheet').getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      if (y < 0 || y > 1) return;
      markShot(V.sel, y);
    });
    stage.addEventListener('wheel', e => {
      if (!V || !V.view) return;
      e.preventDefault();
      const r = stage.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.exp(-e.deltaY * 0.0015), s = Math.max(0.05, Math.min(8, V.view.s * k)), f = s / V.view.s;
      V.view = { s, x: mx - (mx - V.view.x) * f, y: my - (my - V.view.y) * f };
      applyView();
    }, { passive: false });
    stage.addEventListener('dblclick', e => { e.preventDefault(); fit(); });
  }
  /** A mark: shot n is written at y on this page; the next shot is picked, to go down the page. */
  function markShot(n, y) {
    const pg = V.pages[V.pi], key = C.shotKey(V.src.path, V.src.survey.name, n);
    V.pend.pins.set(pg.h + '|' + key, Math.round(y * 10000) / 10000);
    if (n + 1 < V.rows.length) V.sel = n + 1;
    paintRight(); paintPage(); scrollSel();
  }
  let placedMemo = null;
  function placed() {
    const f = liveFixes(), sig = JSON.stringify(f.map(x => [x.id, x.now]));
    if (!placedMemo || placedMemo.sig !== sig || placedMemo.rows !== V.rows) placedMemo = { sig, rows: V.rows, v: C.placeFixes(V.rows, f) };
    return placedMemo.v;
  }
  function paintRight() {
    if (!V || !root) return;
    const R = root.querySelector('.scx-right'); R.textContent = '';
    if (V.loading) { R.appendChild(el('div', 'scx-empty', V.loading)); return; }
    if (!V.src) {
      R.appendChild(el('div', 'scx-empty', V.folder === null
        ? `This project has no folder, so there is no .dat to compare with. The pages are shown, and their status can be set.`
        : `No .dat file in the project folder has a survey named “${V.code}”. The pages are shown, and their status can be set. Put the survey’s .dat in Survey Data/ to see its shots here.`));
      R.appendChild(foot());
      return;
    }
    const head = el('div', 'scx-hint', `Shots of survey ${V.src.survey.name} in ${V.src.path}. Click a shot to find it on the page; double-click a value to correct it.`);
    R.appendChild(head);
    const box = el('div', 'scx-tablebox'), tb = el('table'), P = placed();
    const cols = FIELDS.filter(([k]) => V.back || (k !== 'baz' && k !== 'binc'));
    const lu = V.unit, ru = C.lrudUnit(V.src.survey);
    const thead = el('thead'), hr = el('tr');
    hr.appendChild(el('th', null, '#'));
    cols.forEach(([k, label]) => {
      const th = el('th', k === 'from' || k === 'to' ? 't' : null, label + (k === 'len' ? ' ' + lu : k.length === 1 ? ' ' + ru : ''));
      th.scope = 'col'; hr.appendChild(th);
    });
    hr.appendChild(el('th', 't', 'Flags'));
    hr.appendChild(el('th', 't', 'Check'));
    thead.appendChild(hr); tb.appendChild(thead);
    const body = el('tbody');
    V.rows.forEach(r0 => {
      const fx = P.byRow.get(r0.n) || {}, r = C.fixedRow(r0, fx);
      const tr = el('tr', (r.n === V.sel ? 'sel ' : '') + (r.out ? 'out ' : r.splay ? 'splay' : ''));
      tr.dataset.n = r.n;
      tr.appendChild(el('td', null, String(r.n + 1)));
      cols.forEach(([k]) => {
        const td = el('td', (k === 'from' || k === 'to' ? 't' : '') + (fx[k] ? ' fix' + (fx[k].pend ? ' pend' : '') : ''));
        td.dataset.k = k;
        if (V.edit && V.edit.n === r.n && V.edit.k === k) {
          const inp = el('input'); inp.value = V.edit.text; inp.setAttribute('aria-label', k);
          td.appendChild(inp);
          inp.addEventListener('input', () => { if (V.edit) V.edit.text = inp.value; });
          inp.addEventListener('blur', () => setTimeout(() => { if (V && V.edit && V.edit.n === r.n && V.edit.k === k) commitEdit(); }, 0));
        } else {
          td.textContent = C.fmt(r[k]);
          if (fx[k]) td.title = `Corrected from the scan: the file has ${fx[k].was === '' ? 'no reading' : fx[k].was}${fx[k].pend ? ' (not saved yet)' : ` (${fx[k].who || ''})`}`;
        }
        td.addEventListener('dblclick', e => { e.stopPropagation(); startEdit(r.n, k); });
        tr.appendChild(td);
      });
      tr.appendChild(el('td', 't', r.flags));
      const note = [];
      if (r.out) note.push('Left out of everything (X)');
      else if (r.splay) note.push('Splay, not in length');
      else if (/L/.test(r.flags)) note.push('Not in length (L)');
      const nf = Object.keys(fx).length;
      if (nf) note.push(Object.keys(fx).map(k => `${(FIELDS.find(f => f[0] === k) || [k, k])[1]} ${fx[k].was === '' ? '–' : fx[k].was} → ${fx[k].now === '' ? '–' : fx[k].now}`).join('; '));
      const nt = el('td', 'scx-note', note.join(' · '));
      if (nf) nt.appendChild(btn('Undo', () => { Object.keys(fx).forEach(k => setFix(r.n, k, r0[k] == null ? '' : String(r0[k]))); render(); }, 'scx-btn small'));
      tr.appendChild(nt);
      tr.addEventListener('click', () => { if (V.sel !== r.n) { V.sel = r.n; paintSel(); } });
      body.appendChild(tr);
    });
    tb.appendChild(body); box.appendChild(tb); R.appendChild(box);
    const inp = box.querySelector('td input');
    if (inp) { inp.focus(); inp.select(); }
    if (P.lost.length) R.appendChild(el('div', 'scx-hint', `${P.lost.length} saved correction${P.lost.length === 1 ? '' : 's'} no longer match a shot of this file (the file changed): ` +
      P.lost.map(f => `${f.from}–${f.to} ${f.field} ${f.now}`).slice(0, 4).join(', ')));
    R.appendChild(foot());
  }
  function paintSel() {
    root.querySelectorAll('.scx-right tbody tr').forEach(tr => tr.classList.toggle('sel', +tr.dataset.n === V.sel));
    paintBand();
    const hint = root.querySelector('.scx-hint');
    if (hint && V.sel != null && V.rows[V.sel]) hint.textContent = `Click the page where shot ${V.rows[V.sel].from}–${V.rows[V.sel].to || '…'} is written to mark it; with two marks the other shots light up. Drag to pan, wheel to zoom.`;
  }
  function scrollSel() { const tr = root && root.querySelector(`.scx-right tbody tr[data-n="${V.sel}"]`); if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'nearest' }); }
  function foot() {
    const f = el('div', 'scx-foot');
    const saved = V.src ? liveFixes().filter(x => x.saved).length : 0;
    f.appendChild(el('div', 'scx-msg', (dirty() ? summary() + ' not saved yet. ' : saved ? `${saved} correction${saved === 1 ? '' : 's'} kept for this survey. ` : '') +
      'Corrections are kept in FLEX’s own project store; the .dat and the Compass project are never changed.'));
    const d = btn('Discard', discard, 'scx-btn'); d.disabled = !dirty();
    const s = btn('Save', () => save(), 'scx-btn primary'); s.disabled = !dirty() || pj.readonly;
    f.append(d, s);
    return f;
  }

  // ── Editing a value ───────────────────────────────────────────────────────
  function startEdit(n, k) {
    if (!V || !V.src || (V.edit && !commitEdit())) return;
    const r = C.fixedRow(V.rows[n], placed().byRow.get(n));
    V.sel = n;
    V.edit = { n, k, text: r[k] == null ? '' : String(r[k]) };
    paintRight(); paintBand();
  }
  /** → false when the typed value is refused (the editor stays). */
  function commitEdit() {
    const ed = V && V.edit;
    if (!ed) return true;
    const c = C.cleanValue(ed.k, ed.text);
    if (!c.ok) { A.toast(c.msg); return false; }
    V.edit = null;
    setFix(ed.n, ed.k, c.now);
    render();
    return true;
  }
  const order = () => FIELDS.map(f => f[0]).filter(k => V.back || (k !== 'baz' && k !== 'binc'));

  // ── Keys: every key stops here while the view is open (the map's keys do nothing behind it) ──
  function onKey(e) {
    if (!V) return;
    if (document.querySelector('.pj-modal')) return;          // a question of ours (Save / Discard…) has the keys
    e.stopPropagation();
    if (V.edit) {
      if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
      else if (e.key === 'Escape') { e.preventDefault(); V.edit = null; render(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const ks = order(), i = ks.indexOf(V.edit.k), n = V.edit.n;
        if (commitEdit()) { const j = i + (e.shiftKey ? -1 : 1); if (j >= 0 && j < ks.length) startEdit(n, ks[j]); }
      }
      return;
    }
    const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (typing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && V.rows.length) {
      e.preventDefault();
      V.sel = Math.max(0, Math.min(V.rows.length - 1, (V.sel == null ? -1 : V.sel) + (e.key === 'ArrowDown' ? 1 : -1)));
      paintSel(); scrollSel();
    } else if ((e.key === 'PageDown' || e.key === 'PageUp') && V.pages.length > 1) {
      e.preventDefault(); V.pi = Math.max(0, Math.min(V.pages.length - 1, V.pi + (e.key === 'PageDown' ? 1 : -1))); V.view = null; render();
    } else if (e.key === 'Enter' && V.sel != null && V.src) { e.preventDefault(); startEdit(V.sel, 'len'); }
    else if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  }

  window._scanCompare = { open, close, isOpen, pagesFor, forPage, canCompare, _state: () => V };
})();
