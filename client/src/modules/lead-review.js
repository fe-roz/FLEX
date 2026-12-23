// lead-review.js — Review leads: go through a file of leads (GeoJSON, KML, KMZ or a CSV sheet made outside FLEX) one by one
// in 3D, and say what each one is.
//
// Leads → Review leads → Open a lead file…. A small panel over the map then has, for the lead you are at:
//   what the file says     its name and folder, why it was picked, the guess of whoever made the list
//   its height             the LiDAR's own (above sea level), drawn with the shift the loaded cloud is drawn with
//                          (pointcloud-frame.js heightShift), so the mark sits on the returns and not on the terrain.
//                          A file with no heights: read from the loaded cloud, every class, when you get there.
//   See it from            Side / Below / Above: fly there looking that way; Next uses the same one
//   What is it?            one click (the words can be changed: Edit words…)
//   Where is it?           walkable, steep, or the top, middle or bottom of a cliff; the file's guess has a dashed edge
//                          and is not an answer until it is clicked
//   How sure?              1 (a guess) to 5 (certain)
//   Comment                as long as you like
// Every click is saved at once in FLEX (lead_reviews.js, user_files/lead-reviews/) and, when the browser allows it, into
// the opened file itself; Save a copy… downloads it. A lead with no answer is "not looked at", never a "no".
//
// The marks never lie on what they show: a name beside the place with a thin line that stops short of it (a small dot
// only for leads far from the camera); Marks takes them all away. Nothing here changes the LiDAR's classes or
// filters. There are no keys: everything is a click, and Z / X / C go on placing points at the camera.
//
// window._leadReview = { openFile, openText, resume, close, isOpen, paneSection, state, go, answer, setView }
(function () {
  'use strict';
  const A = window._pjApi, C = window._leadCore;
  if (!A || !C) return;
  const { el, btn, toast, dialog } = A;
  const V = () => window.cesiumViewer;
  const API = '/api/leads/';
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  const VIEWS = { side: { label: 'Side', pitch: -2, tip: 'Level with it, from the side' }, below: { label: 'Below', pitch: 32, tip: 'From underground, looking up at it' }, above: { label: 'Above', pitch: -55, tip: 'From above, looking down' } };
  const ORDERS = { file: 'As listed', best: 'Best first', near: 'Nearest next' };
  const COLOUR = { real: '#6fcf97', worth: '#c7e07a', mine: '#d7a6ff', not: '#9aa3b2', open: '#ffd166', todo: '#4db5ff' };
  const SHOWN = 400, NAME_M = 400, CLEAR_PX = 34, FAR_M = 30000, FILE_MS = 900, TYPE_MS = 700;

  let S = null;                     // the open review
  let kept = null;                  // the list for the Leads panel
  const who = () => lsGet('flex.author', '');
  const isOpen = () => !!S;

  async function call(rest, o) {
    const r = await fetch(API + rest, o === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'FLEX did not answer (' + r.status + ')');
    return j;
  }

  // ── Opening ──────────────────────────────────────────────────────────────
  const extOf = n => (/\.([a-z0-9]+)$/i.exec(n || '') || ['', ''])[1].toLowerCase();
  /** The lead file as text: a KMZ is a zip with a KML in it. */
  async function textOf(bytes, name) {
    if (extOf(name) !== 'kmz' && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) return { text: new TextDecoder().decode(bytes), zip: null, kml: '' };
    const zip = await window.JSZip.loadAsync(bytes);
    const kml = Object.keys(zip.files).filter(n => /\.kml$/i.test(n)).sort((a, b) => (b.toLowerCase() === 'doc.kml') - (a.toLowerCase() === 'doc.kml') || a.split('/').length - b.split('/').length)[0];
    if (!kml) throw new Error('There is no KML inside this KMZ.');
    return { text: await zip.file(kml).async('string'), zip, kml };
  }
  /** Pick a file. Chrome and Edge give a handle that can be written back to; elsewhere it is only read. */
  async function openFile() {
    try {
      if (window.showOpenFilePicker) {
        let hs; try { hs = await window.showOpenFilePicker({ multiple: false, types: [{ description: 'Lead files', accept: { 'application/geo+json': ['.geojson', '.json'], 'application/vnd.google-earth.kml+xml': ['.kml'], 'application/vnd.google-earth.kmz': ['.kmz'], 'text/csv': ['.csv'] } }] }); }
        catch (e) { if (e && e.name === 'AbortError') return false; throw e; }
        const f = await hs[0].getFile();
        let handle = hs[0];
        try { if (handle.requestPermission && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') handle = null; } catch (_) { handle = null; }
        return await openText(new Uint8Array(await f.arrayBuffer()), f.name, handle);
      }
      const f = await new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.geojson,.json,.kml,.kmz,.csv'; i.onchange = () => res(i.files[0]); i.oncancel = () => res(null); i.click(); });
      return f ? await openText(new Uint8Array(await f.arrayBuffer()), f.name, null) : false;
    } catch (e) { toast('Could not open the lead file: ' + (e.message || e)); return false; }
  }
  async function openText(bytes, name, handle) {
    if (typeof bytes === 'string') bytes = new TextEncoder().encode(bytes);
    const src = await textOf(bytes, name), p = C.parse(src.text, name);
    if (!(await close())) return false;
    const R = await call('start', { file: name, format: p.format, name: p.name, datum: p.datum, leads: p.leads, reviews: p.reviews });
    const ext = src.zip ? 'kmz' : p.format;
    const r = await fetch(API + 'source?id=' + R.id + '&ext=' + ext, { method: 'POST', body: bytes });
    if (!r.ok) toast('FLEX could not keep a copy of the file itself; your answers are still saved.');
    begin(R, Object.assign(src, { ext }), handle);
    if (handle) { S.stamp = await handle.getFile().then(f => f.lastModified, () => null); if (JSON.stringify(R.reviews) !== JSON.stringify(p.reviews)) fileSoon(); }     // FLEX knows answers the file does not have yet
    if (p.skipped) toast(`${p.skipped} item${p.skipped === 1 ? '' : 's'} in the file ${p.skipped === 1 ? 'is not a point and was' : 'are not points and were'} left as ${p.skipped === 1 ? 'it is' : 'they are'}.`);
    return true;
  }
  async function resume(id) {
    try {
      if (S && S.id === id) return true;
      if (!(await close())) return false;
      const R = await call('open?id=' + encodeURIComponent(id));
      let src = null;
      try { const r = await fetch(API + 'source?id=' + encodeURIComponent(id)); if (r.ok) { const ext = r.headers.get('X-Lead-Ext') || R.format; src = Object.assign(await textOf(new Uint8Array(await r.arrayBuffer()), 'x.' + ext), { ext }); } } catch (e) { console.warn('[leads review] source', e); }
      begin(R, src, null);
      return true;
    } catch (e) { toast('Could not open the review: ' + e.message); return false; }
  }
  function begin(R, src, handle) {
    S = { id: R.id, name: R.name, file: R.file, format: R.format, datum: R.datum, leads: R.leads, reviews: R.reviews, kinds: R.kinds, src, handle, by: new Map(R.leads.map(l => [l.key, l])),
      order: ORDERS[lsGet('flex.leadrev.order', '')] ? lsGet('flex.leadrev.order', '') : 'file', view: VIEWS[lsGet('flex.leadrev.view', '')] ? lsGet('flex.leadrev.view', '') : 'side', show: 'todo',
      cur: null, trail: [], pend: new Map(), marks: lsGet('flex.leadrev.marks', '1') !== '0', err: '', fileErr: '', fileTimer: null, fileBusy: null, typeTimer: null, dots: new Map(), near: [], posKey: '', listOpen: false };
    S.list = C.sorted(S.leads, S.order);
    build(); hook();
    kept = null;
    const last = lsGet('flex.leadrev.at.' + S.id, '');
    const start = S.by.has(last) && !C.looked(S.reviews[last]) ? last : C.nextKey(S.list, S.reviews, null, 1, 'todo', 'file') || S.list[0].key;
    go(start);
    if (A.render) A.render();
  }
  /** Close the panel. Waits for what is not saved yet; asks when it cannot be. → true when closed */
  async function close() {
    if (!S) return true;
    takeComment();
    await flush(); await writeFile(true);
    if (S && S.pend.size) {
      const r = await dialog({ title: 'Some answers are not saved', text: `FLEX could not save ${S.pend.size} answer${S.pend.size === 1 ? '' : 's'}: ${S.err}. Is the FLEX window (the server) still running?`, buttons: [{ label: 'Keep the review open', value: null, primary: true }, { label: 'Close and lose them', value: 'lose', danger: true }] });
      if (!r) return false;
    }
    if (!S) return true;
    clearTimeout(S.typeTimer); clearTimeout(S.fileTimer);
    S = null; kept = null;
    ['lead-review', 'lead-review-marks'].forEach(id => { const e = document.getElementById(id); if (e) e.remove(); });
    root = marks = null;
    if (A.render) A.render();
    return true;
  }

  // ── Saving ───────────────────────────────────────────────────────────────
  /** Change the review of a lead: shown at once, saved right behind. */
  function answer(key, change) {
    if (!S || !S.by.has(key)) return;
    const r = C.mergeReview(S.reviews[key], change, who(), new Date().toISOString());
    if (r) S.reviews[key] = r; else delete S.reviews[key];
    S.pend.set(key, Object.assign(S.pend.get(key) || {}, change));
    paint();
    flush();
  }
  let flushing = null;
  function flush() { if (!flushing) flushing = doFlush().finally(() => { flushing = null; }); return flushing; }
  async function doFlush() {
    const R = S; let sent = false;
    while (R && R.pend.size) {
      const [key, change] = R.pend.entries().next().value;
      R.pend.delete(key);
      try {
        const o = await call('review?id=' + R.id, { lead: key, change, by: who() });
        if (!R.pend.has(key)) { if (o.review) R.reviews[key] = o.review; else delete R.reviews[key]; }
        R.err = ''; sent = true;
      } catch (e) {
        R.pend.set(key, Object.assign({}, change, R.pend.get(key) || {}));       // what was said meanwhile is newer
        R.err = e.message || String(e);
        setTimeout(() => { if (S === R && R.pend.size) flush(); }, 4000);
        break;
      }
    }
    if (R && S === R) { status(); if (sent) fileSoon(); }
  }
  function fileSoon() { clearTimeout(S.fileTimer); S.fileTimer = setTimeout(() => writeFile(), FILE_MS); }
  /** The opened file with the answers in it. → { data, type } */
  async function fileNow() {
    if (!S.src) return { data: C.toGeoJSON(S.leads, S.reviews, { name: S.name, vertical_datum: S.datum, kinds: S.kinds }), ext: 'geojson' };
    const text = C.patch(S.src.text, S.format, S.leads, S.reviews, S.kinds);
    if (!S.src.zip) return { data: text, ext: S.src.ext };
    S.src.zip.file(S.src.kml, text);
    return { data: await S.src.zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), ext: 'kmz' };
  }
  /** Into the opened file, when there is leave to: one write at a time, the last state always written. */
  async function writeFile(now) {
    const R = S;
    if (!R || !R.handle) return;
    if (now && !R.fileTimer && !R.fileBusy) return;
    clearTimeout(R.fileTimer); R.fileTimer = null;
    if (R.fileBusy) { await R.fileBusy; if (S !== R) return; }
    R.fileBusy = (async () => {
      try {
        const was = (await R.handle.getFile()).lastModified;
        if (R.stamp != null && was !== R.stamp) throw new Error('another program has changed the file since it was opened, so FLEX leaves it alone. Open it again to go on writing into it');
        const f = await fileNow(), w = await R.handle.createWritable();
        await w.write(f.data); await w.close();                                  // the browser swaps the file in only on close
        R.stamp = (await R.handle.getFile()).lastModified;
        R.fileErr = '';
      } catch (e) { R.fileErr = e.message || String(e); console.warn('[leads review] file', e); }
    })();
    await R.fileBusy; R.fileBusy = null;
    if (S === R) status();
  }
  async function saveCopy() {
    takeComment(); await flush();
    const own = await fileNow();
    const opts = [{ label: `Same kind as the opened file (.${own.ext})`, value: 'own', primary: true }];
    if (own.ext !== 'geojson') opts.push({ label: 'GeoJSON', value: 'geojson' });
    const v = opts.length > 1 ? await A.choose('Save a copy of the leads with your answers', 'It holds the places of the leads. Keep it private.', opts) : 'own';
    if (!v || !S) return;
    const f = v === 'own' ? own : { data: C.toGeoJSON(S.leads, S.reviews, { name: S.name, vertical_datum: S.datum, kinds: S.kinds }), ext: 'geojson' };
    const a = document.createElement('a'), url = URL.createObjectURL(f.data instanceof Blob ? f.data : new Blob([f.data]));
    a.href = url; a.download = S.file.replace(/\.[a-z0-9]+$/i, '') + ' reviewed.' + f.ext; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  window.addEventListener('beforeunload', e => { if (!S) return; takeComment(); if (S.pend.size) { e.preventDefault(); e.returnValue = ''; } });

  // ── Heights and places ───────────────────────────────────────────────────
  const shiftAt = l => { const F = window._pcFrame; return F && F.heightShift ? F.heightShift(l.lon, l.lat) : { dz: 0, e: 0, n: 0, cloud: null }; };
  /** Where the map draws a height of the LiDAR at a lead (with the shift its cloud is drawn with). */
  function place(l, h, s) {
    const lat = l.lat + s.n / 110540, lon = l.lon + s.e / (111320 * Math.max(0.01, Math.cos(l.lat * Math.PI / 180)));
    return Cesium.Cartesian3.fromDegrees(lon, lat, h + s.dz);
  }
  /** { pos, top (the ground over it, or null), tied: on a LiDAR height; else on the terrain } */
  function spot(l) {
    const h = C.heightOf(l), s = shiftAt(l);
    if (h) return { pos: place(l, h.h, s), top: h.what === 'feature' && l.ground != null ? place(l, l.ground, s) : null, tied: true };
    const g = window._groundH && window._groundH.pos(l.lon, l.lat);
    return { pos: g ? g.pos : Cesium.Cartesian3.fromDegrees(l.lon, l.lat, 0), top: null, tied: false };
  }
  /** A lead with no height in its file: read the returns of the cloud loaded there (all classes), and keep the answer. */
  let reading = null;
  async function readHeight(l) {
    const E = window._entranceHeights, R = S, T = window.THREE;
    if (!R || C.heightOf(l) || reading || !E) return;
    const s = shiftAt(l), pc = s.cloud;
    if (!pc) return;
    reading = l.key; paint();
    try {
      const got = await E.read([pc], [{ lon: l.lon, lat: l.lat }], { proj4: window.proj4, frameDef: window._pcFrame.def(), nameOf: p => p.name, vec: (x, y) => (T && T.Vector3 ? new T.Vector3(x, y, 0) : { x, y, z: 0 }) });
      const smp = got && got[0], f = smp && !smp.partial && C.fromReturns(smp);      // a reading cut short is no answer: it is tried again
      if (f) {
        l.ground = +(f.ground - s.dz).toFixed(2); l.feature = f.feature == null ? null : +(f.feature - s.dz).toFixed(2); l.depth = f.depth;
        l.elevFrom = `the loaded LiDAR (${f.n} returns within ${E.RADIUS_M} m, ${f.below} of them below the ground)` + (f.rough ? '; cliff, broken ground or few ground returns, so uncertain' : '');
        await call('height?id=' + R.id, { lead: l.key, ground: l.ground, feature: l.feature, depth: l.depth, from: l.elevFrom });
        if (S === R) { R.posKey = ''; if (R.cur === l.key) fly(l); }
      }
    } catch (e) { console.warn('[leads review] height', e); }
    reading = null;
    if (S === R) paint();
  }

  // ── Going there ──────────────────────────────────────────────────────────
  function fly(l) {
    const v = V(); if (!v || !window.Cesium) return;
    const p = spot(l), deep = l.feature != null && l.ground != null ? Math.abs(l.ground - l.feature) : 0;
    v.camera.flyToBoundingSphere(new Cesium.BoundingSphere(p.pos, 1), { duration: 1.2, offset: new Cesium.HeadingPitchRange(v.camera.heading, Cesium.Math.toRadians(VIEWS[S.view].pitch), Math.min(150, Math.max(35, deep * 3))) });
  }
  function go(key, back) {
    if (!S || !S.by.has(key)) return;
    takeComment();
    if (S.cur && S.cur !== key && !back) S.trail.push(S.cur);
    S.cur = key;
    lsSet('flex.leadrev.at.' + S.id, key);
    paint(); fly(S.by.get(key)); refreshNear();
    setTimeout(() => { if (S && S.cur === key) readHeight(S.by.get(key)); }, 1600);              // once there
  }
  function step(dir) {
    if (!S) return;
    takeComment();
    if (dir < 0 && S.trail.length) return go(S.trail.pop(), true);
    const k = C.nextKey(S.list, S.reviews, S.cur, dir, S.show, S.order);
    if (k) return go(k);
    toast(S.show === 'todo' ? 'Every other lead has been looked at.' : 'No other lead of that kind.');
  }
  function setView(v) { if (!S || !VIEWS[v]) return; S.view = v; lsSet('flex.leadrev.view', v); paint(); if (S.cur) fly(S.by.get(S.cur)); }

  // ── The marks: drawn on the page over both the map and the point cloud ───
  let marks = null, hooked = false, lastNear = 0;
  function hook() {
    if (!marks) { marks = document.createElement('div'); marks.id = 'lead-review-marks'; marks.innerHTML = '<svg><line/></svg>'; (document.getElementById('html_label_container') || document.body).appendChild(marks); }
    if (hooked) return;
    const v = V(); if (!v || !v.scene || !v.scene.postRender) { setTimeout(() => { if (S) hook(); }, 500); return; }
    hooked = true;
    const f = () => { if (S) drawMarks(); };
    v.scene.postRender.addEventListener(window._perfProbe && window._perfProbe.timed ? window._perfProbe.timed(f) : f);
  }
  const colourOf = l => { const r = S.reviews[l.key]; if (!C.looked(r)) return COLOUR.todo; const k = S.kinds.find(x => x.key === r.kind); return COLOUR[k ? k.side : 'open']; };
  /** The leads near the camera (the nearest few hundred), a few times a second; and every place again when the cloud's heights changed. */
  function refreshNear() {
    const v = V(); if (!S || !v || !window.Cesium) return;
    lastNear = performance.now();
    const F = window._pcFrame, k = F && F.heightKey ? F.heightKey() : '';
    if (k !== S.posKey) { S.leads.forEach(l => { l._p = null; }); S.posKey = k; const c = S.by.get(S.cur); if (c && !C.heightOf(c)) setTimeout(() => readHeight(c), 1500); }
    const cam = v.camera.positionWC, all = [];
    S.leads.forEach(l => { if (!l._p || !l._p.tied) l._p = spot(l); const d = Cesium.Cartesian3.distance(cam, l._p.pos); if (d < FAR_M || l.key === S.cur) { l._d = d; all.push([l.key === S.cur ? -1 : d, l]); } });
    S.near = all.sort((a, b) => a[0] - b[0]).slice(0, SHOWN).map(x => x[1]);
  }
  function drawMarks() {
    const v = V(); if (!marks || !v || !S.marks) { if (performance.now() - lastNear > 400) refreshNear(); return; }
    if (performance.now() - lastNear > 400) refreshNear();
    const W = window.innerWidth, H = window.innerHeight, live = new Set(), at = p => { const q = p && v.scene.cartesianToCanvasCoordinates(p); return q && q.x > -40 && q.y > -40 && q.x < W + 40 && q.y < H + 40 ? q : null; };
    for (const l of S.near) {
      const q = at(l._p && l._p.pos); if (!q) continue;
      live.add(l.key);
      let d = S.dots.get(l.key);
      if (!d) { d = el('div', 'lr-dot'); d.append(el('i'), el('span', null, l.name)); d.title = l.name; d.addEventListener('click', e => { e.stopPropagation(); if (l.key !== S.cur) go(l.key); }); marks.appendChild(d); S.dots.set(l.key, d); }
      const cls = 'lr-dot' + (l.key === S.cur ? ' cur' : '') + (l._p.tied ? '' : ' loose') + (l.key !== S.cur && l._d > NAME_M ? ' far' : ''), col = colourOf(l);
      if (d.className !== cls) d.className = cls;
      if (d._c !== col) { d._c = col; d.style.setProperty('--c', col); }
      d.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`;
    }
    for (const [k, d] of S.dots) if (!live.has(k)) { d.remove(); S.dots.delete(k); }
    // the line from the current lead up to the ground over it
    const c = S.by.get(S.cur), ln = marks.querySelector('line'), a = c && c._p && at(c._p.pos), b = c && c._p && c._p.top && v.scene.cartesianToCanvasCoordinates(c._p.top);
    const len = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0, f = CLEAR_PX / (len || 1);              // it starts clear of the feature
    ln.style.display = len > CLEAR_PX * 1.5 ? '' : 'none';
    if (len > CLEAR_PX * 1.5) { ln.setAttribute('x1', a.x + (b.x - a.x) * f); ln.setAttribute('y1', a.y + (b.y - a.y) * f); ln.setAttribute('x2', b.x); ln.setAttribute('y2', b.y); }
  }

  // ── The panel ────────────────────────────────────────────────────────────
  let root = null;
  const $ = s => root.querySelector(s);
  const mk = (tag, cls, text, fn, tip) => { const e = el(tag, cls, text); if (fn) { e.type = 'button'; e.addEventListener('click', () => { e.blur(); fn(); }); } if (tip) e.title = tip; return e; };     // blur: Space and Enter then go to the map, not to the button again
  function build() {
    css();
    if (root) root.remove();
    root = el('div'); root.id = 'lead-review'; root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Review leads');
    root.innerHTML = `<div class="lr-head"><b></b><span class="lr-n"></span></div><div class="lr-bar"><i></i></div><div class="lr-body">
      <div class="lr-nav"></div><div class="lr-list" hidden></div><div class="lr-sub"></div><div class="lr-guess"></div><div class="lr-why"></div><div class="lr-h"></div><div class="lr-views"></div>
      <div class="lr-q">What is it?</div><div class="lr-kinds"></div><div class="lr-q">Where is it? <span class="lr-slope"></span></div><div class="lr-set"></div><div class="lr-q">How sure are you?</div><div class="lr-sure"></div>
      <textarea class="lr-c" rows="3" placeholder="Comment" aria-label="Comment"></textarea></div><div class="lr-foot"></div>`;
    document.body.appendChild(root);
    $('.lr-head').appendChild(mk('button', 'lr-x', '✕', () => close(), 'Close (everything is saved)'));
    const n = $('.lr-nav');
    n.append(mk('button', 'lr-prev', '◂ Back', () => step(-1), 'The lead you were at before'), mk('button', 'lr-name', '', () => { S.listOpen = !S.listOpen; paint(); }, 'Show the list'), mk('button', 'lr-next', 'Next ▸', () => step(1), 'Fly to the next lead'));
    const vs = $('.lr-views'); vs.appendChild(el('span', null, 'See it from'));
    Object.keys(VIEWS).forEach(k => { const b = mk('button', '', VIEWS[k].label, () => setView(k), VIEWS[k].tip); b.dataset.view = k; vs.appendChild(b); });
    vs.appendChild(mk('button', 'lr-marks', 'Marks', () => { S.marks = !S.marks; lsSet('flex.leadrev.marks', S.marks ? '1' : '0'); paint(); }, 'Show or hide the names of the leads on the map'));
    const c = $('.lr-c');
    c.addEventListener('input', () => { clearTimeout(S.typeTimer); S.typeTimer = setTimeout(takeComment, TYPE_MS); });
    c.addEventListener('blur', takeComment);
    c.addEventListener('keydown', e => { if (e.key === 'Escape') c.blur(); e.stopPropagation(); });
    const f = $('.lr-foot');
    f.append(el('span', 'lr-status'), mk('button', '', 'Edit words…', editWords, 'Change, add or explain the answers'), mk('button', '', 'Save a copy…', saveCopy, 'The leads with your answers, as a file'));
    drag();
  }
  function takeComment() {
    if (!S || !root) return;
    clearTimeout(S.typeTimer); S.typeTimer = null;
    const c = $('.lr-c'), key = c.dataset.key; if (!key) return;
    const was = (S.reviews[key] || {}).comment || '';
    if (c.value.trim() !== was) answer(key, { comment: c.value.trim() });
  }
  const m1 = v => v.toFixed(1) + ' m';
  function heightText(l) {
    const h = C.heightOf(l), d = l.datum || S.datum;
    if (reading === l.key) return 'Reading its height from the LiDAR…';
    if (!h) return 'No height in the file, so it sits on the terrain. Load the LiDAR here and it moves to the returns.';
    const from = l.elevFrom ? ' · from ' + l.elevFrom : h.what === 'file' ? ' · the point’s own altitude in the file' : '';
    if (h.what === 'feature' && l.ground != null) { const x = l.depth != null ? l.depth : l.ground - l.feature; return `${m1(l.feature)}, ${m1(Math.abs(x))} ${x >= 0 ? 'below' : 'above'} the ground${d ? ' · ' + d : ''}${from}`; }
    return `${m1(h.h)}${h.what === 'ground' ? ', at the ground' : ''}${d && h.what !== 'file' ? ' · ' + d : ''}${from}`;
  }
  const kindOf = k => S.kinds.find(x => x.key === k);
  function status() {
    if (!S || !root) return;
    const s = $('.lr-status');
    s.className = 'lr-status' + (S.err || S.fileErr ? ' bad' : '');
    s.textContent = S.err ? `Not saved (${S.err}). Trying again…` : S.pend.size ? 'Saving…' : S.fileErr ? 'Saved in FLEX, but not in the file' : S.handle ? 'Saved, also in the file' : 'Saved in FLEX';
    s.title = S.fileErr || S.err || '';
  }
  function paint() {
    if (!S || !root) return;
    const l = S.by.get(S.cur), r = (l && S.reviews[l.key]) || null, n = C.counts(S.leads, S.reviews);
    $('.lr-head b').textContent = S.name; $('.lr-head b').title = S.file;
    $('.lr-n').textContent = `${n.looked} of ${n.n} looked at`;
    $('.lr-bar i').style.width = (100 * n.looked / n.n) + '%';
    if (!l) return;
    $('.lr-name').textContent = l.name + (S.listOpen ? ' ▴' : ' ▾');
    $('.lr-prev').disabled = !S.trail.length;
    paintList(n);
    $('.lr-sub').textContent = [l.group, l.rank != null ? 'rank ' + l.rank : '', l.score != null ? 'score ' + +l.score.toFixed(3) : '', l.was ? 'was ' + l.was : ''].filter(Boolean).join(' · ');
    const g = $('.lr-guess'); g.textContent = '';
    if (l.guess) {
      const k = kindOf(l.guess);
      g.append('Guess in the file: ', el('b', null, k ? k.label : l.guess), l.guessSure ? ` (${l.guessSure} confidence) ` : ' ');
      if (k && !(r && r.kind === k.key)) g.appendChild(mk('button', 'lr-agree', 'Agree', () => answer(l.key, { kind: k.key }), 'Say the same'));
    } else g.textContent = 'No guess in the file for this one.';
    $('.lr-why').textContent = l.why || ''; $('.lr-why').hidden = !l.why;
    $('.lr-h').textContent = heightText(l);
    $('.lr-marks').classList.toggle('on', S.marks); marks && (marks.hidden = !S.marks);
    root.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === S.view));
    const ks = $('.lr-kinds'); ks.textContent = '';
    C.SIDES.forEach(side => {
      const row = el('div', 'lr-row ' + side);
      S.kinds.filter(k => k.side === side && (!k.hidden || (r && r.kind === k.key))).forEach(k => {
        const b = mk('button', r && r.kind === k.key ? 'on' : '', k.label, () => answer(l.key, { kind: r && r.kind === k.key ? '' : k.key }), k.means + (r && r.kind === k.key ? ' (click again to take it back)' : ''));
        b.dataset.kind = k.key; b.setAttribute('aria-pressed', String(!!(r && r.kind === k.key))); row.appendChild(b);
      });
      if (row.firstChild) { const w = el('div', 'lr-side'); w.append(el('span', null, C.SIDE_NAMES[side]), row); ks.appendChild(w); }
    });
    if (r && r.kind && !kindOf(r.kind)) ks.appendChild(el('div', 'lr-sub', 'Answer in the file: ' + r.kind));
    const st = $('.lr-set'); st.textContent = '';
    C.SETTINGS.forEach(k => {
      const on = !!(r && r.setting === k.key), gs = !(r && r.setting) && l.setting === k.key;
      const b = mk('button', on ? 'on' : gs ? 'guess' : '', k.label, () => answer(l.key, { setting: on ? '' : k.key }), k.means + (gs ? ' (the guess in the file; click to say so)' : ''));
      b.dataset.setting = k.key; b.setAttribute('aria-pressed', String(on)); st.appendChild(b);
    });
    $('.lr-slope').textContent = [l.slope != null ? `slope ${Math.round(l.slope)}°` : '', l.cliff ? `cliff ${l.cliff.toFixed(1)} m tall` : ''].filter(Boolean).join(', ');
    const su = $('.lr-sure'); su.textContent = ''; su.appendChild(el('span', null, 'a guess'));
    for (let i = 1; i <= 5; i++) { const b = mk('button', r && r.sure === i ? 'on' : '', String(i), () => answer(l.key, { sure: r && r.sure === i ? null : i })); b.dataset.sure = i; b.setAttribute('aria-pressed', String(!!(r && r.sure === i))); su.appendChild(b); }
    su.appendChild(el('span', null, 'certain'));
    const c = $('.lr-c');
    if (c.dataset.key !== l.key) { c.dataset.key = l.key; c.value = (r && r.comment) || ''; }
    else if (document.activeElement !== c && !S.typeTimer) c.value = (r && r.comment) || '';
    status();
  }
  function paintList(n) {
    const box = $('.lr-list'); box.hidden = !S.listOpen;
    if (!S.listOpen) return;
    const top = box.querySelector('.lr-rows') ? box.querySelector('.lr-rows').scrollTop : 0;
    box.textContent = '';
    const pick = (label, opts, v, fn) => { const w = el('label', null, label + ' '), s = el('select'); opts.forEach(([k, t]) => s.appendChild(new Option(t, k, false, k === v))); s.addEventListener('change', () => { fn(s.value); s.blur(); paint(); }); w.appendChild(s); return w; };
    const bar = el('div', 'lr-picks');
    bar.append(pick('Go through', [['todo', `Not looked at (${n.n - n.looked})`], ['all', `All (${n.n})`], ['done', `Looked at (${n.looked})`]].concat(S.kinds.filter(k => n.kinds[k.key]).map(k => [k.key, `${k.label} (${n.kinds[k.key]})`])), S.show, v => { S.show = v; }),
      pick('Order', Object.entries(ORDERS), S.order, v => { S.order = v; lsSet('flex.leadrev.order', v); S.list = C.sorted(S.leads, v); }));
    box.appendChild(bar);
    const rows = el('div', 'lr-rows'), list = S.list.filter(l => C.matches(l, S.reviews[l.key], S.show)); let g = null;
    list.slice(0, 1000).forEach(l => {
      if (S.order === 'file' && l.group && l.group !== g) { g = l.group; rows.appendChild(el('div', 'lr-g', g)); }
      const r = S.reviews[l.key], k = r && kindOf(r.kind), b = mk('button', 'lr-item' + (l.key === S.cur ? ' on' : ''), '', () => go(l.key));
      const dot = el('i'); dot.style.background = colourOf(l);
      b.append(dot, l.name, el('span', null, C.looked(r) ? (k ? k.label : r.kind || 'comment only') + (r.sure ? ' ' + r.sure + '/5' : '') : '')); rows.appendChild(b);
    });
    if (list.length > 1000) rows.appendChild(el('div', 'lr-g', `… and ${list.length - 1000} more (not listed; Next goes to them all)`));
    if (!list.length) rows.appendChild(el('div', 'lr-g', 'None.'));
    box.appendChild(rows); rows.scrollTop = top;
  }
  /** Change the words: label, meaning, where it belongs; add one. The key in the files stays, so old answers keep their meaning. */
  async function editWords() {
    const body = el('div', 'lr-words'), rows = [];
    const add = k => {
      const r = el('div', 'lr-w'), i = el('input', 'pj-input'), t = el('input', 'pj-input'), s = el('select', 'pj-input');
      i.value = k.label || ''; i.placeholder = 'Word on the button'; i.maxLength = 40; t.value = k.means || ''; t.placeholder = 'What it means'; t.maxLength = 200;
      C.SIDES.map(x => [x, C.SIDE_NAMES[x]]).forEach(([v, x]) => s.appendChild(new Option(x, v, false, v === (k.side || 'real'))));
      const u = el('label'), h = el('input'); h.type = 'checkbox'; h.checked = !k.hidden; u.append(h, ' show');
      r.append(i, t, s, u); body.insertBefore(r, more); rows.push({ k, i, t, s, h });
      return i;
    };
    const more = btn(['plus', 'Add one'], () => add({}).focus(), 'small');
    body.appendChild(more); S.kinds.forEach(add);
    const d = await dialog({ title: 'The words for what a lead is', text: 'Reword them as you like: answers already given follow the new word. An answer you untick leaves the panel, not the leads.', body, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (!d || !S) return;
    const taken = new Set(S.kinds.map(k => k.key)), out = [];
    rows.forEach(({ k, i, t, s, h }) => { const label = i.value.trim() || k.label; if (!label) return; const key = k.key || C.newKey(label, taken); taken.add(key); out.push({ key, label, means: t.value.trim(), side: s.value, hidden: !h.checked }); });
    try { const o = await call('kinds', { kinds: out }); if (S) { S.kinds = o.kinds; paint(); fileSoon(); } } catch (e) { toast('Could not save the words: ' + e.message); }
  }
  /** By its header anywhere in the window; where it was is remembered. */
  function drag() {
    const h = $('.lr-head'), keep = (x, y) => { const b = root.getBoundingClientRect(); root.style.left = Math.max(0, Math.min(window.innerWidth - b.width, x)) + 'px'; root.style.top = Math.max(0, Math.min(window.innerHeight - 60, y)) + 'px'; root.style.right = 'auto'; };
    try { const p = JSON.parse(lsGet('flex.leadrev.place', 'null')); if (p) keep(p[0], p[1]); } catch (_) {}
    h.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const b = root.getBoundingClientRect(), dx = e.clientX - b.left, dy = e.clientY - b.top; h.setPointerCapture(e.pointerId);
      const mv = ev => keep(ev.clientX - dx, ev.clientY - dy);
      const up = () => { h.removeEventListener('pointermove', mv); const q = root.getBoundingClientRect(); lsSet('flex.leadrev.place', JSON.stringify([Math.round(q.left), Math.round(q.top)])); };
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up, { once: true }); h.addEventListener('pointercancel', up, { once: true });
    });
  }

  // ── In the Leads panel ───────────────────────────────────────────────────
  function paneSection(rootEl, section) {
    section(rootEl, 'Review leads', true, b => {
      b.appendChild(el('div', 'pj-sub', 'Go through a list of leads in the LiDAR, one by one, and say what each one is.'));
      const row = el('div', 'pj-row'), o = btn(['folder-open', 'Open a lead file…'], openFile, 'small primary'); o.title = 'GeoJSON, KML, KMZ or a CSV sheet'; row.appendChild(o); b.appendChild(row);
      const box = el('div'); b.appendChild(box);
      const fill = () => { box.textContent = ''; (kept || []).slice(0, 12).forEach(x => { const r = el('div', 'pj-item lr-kept'); r.appendChild(el('div', 'pj-item-t', x.name + (S && S.id === x.id ? ' (open)' : ''))); r.appendChild(el('div', 'pj-sub', (S && S.id === x.id ? `${x.n} leads` : `${x.looked} of ${x.n} looked at`) + ` · ${x.file}`)); r.addEventListener('click', () => resume(x.id)); box.appendChild(r); }); };
      if (kept) fill(); else call('list').then(j => { kept = j.reviews; fill(); }).catch(() => {});
    });
  }

  function css() {
    if (document.getElementById('lr-css')) return;
    const s = document.createElement('style'); s.id = 'lr-css';
    s.textContent = `
#lead-review { position: fixed; top: 56px; right: 10px; width: 360px; max-height: calc(100vh - 70px); z-index: 9600; display: flex; flex-direction: column; box-sizing: border-box; background: var(--fx-panel, rgba(27,30,36,.97)); color: var(--fx-text, #eceef2);
  border: 1px solid var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); font: 12px/1.45 var(--fx-font, system-ui, sans-serif); box-shadow: 0 4px 18px rgba(0,0,0,.45); }
#lead-review button, #lead-review select, #lead-review textarea { font: inherit; color: inherit; background: var(--fx-ground, #111317); border: 1px solid var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); }
#lead-review button { cursor: pointer; padding: 4px 8px; } #lead-review button:hover { border-color: var(--fx-muted, #969cab); } #lead-review button:disabled { opacity: .4; cursor: default; }
#lead-review button:focus-visible, #lead-review select:focus-visible, #lead-review textarea:focus-visible { outline: 2px solid var(--fx-accent, #ff6b3d); outline-offset: 1px; }
#lead-review .lr-head { display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 10px; cursor: move; touch-action: none; user-select: none; }
#lead-review .lr-head b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lead-review .lr-n, #lead-review .lr-sub, #lead-review .lr-h, #lead-review .lr-views span, #lead-review .lr-sure span { color: var(--fx-muted, #969cab); font-size: 11px; }
#lead-review .lr-x { padding: 1px 7px; } #lead-review .lr-bar { height: 3px; background: var(--fx-line, #2d313a); flex: none; } #lead-review .lr-bar i { display: block; height: 100%; background: var(--fx-ok, #6fcf97); }
#lead-review .lr-body { overflow: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 7px; }
#lead-review [hidden] { display: none !important; }
#lead-review .lr-nav { display: flex; gap: 6px; } #lead-review .lr-name { flex: 1; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lead-review .lr-next { background: var(--fx-accent, #ff6b3d); border-color: var(--fx-accent, #ff6b3d); color: #111317; font-weight: 600; }
#lead-review .lr-why { white-space: pre-line; max-height: 88px; overflow: auto; flex: none; }
#lead-review .lr-agree { padding: 0 7px; margin-left: 4px; }
#lead-review .lr-side { display: flex; gap: 7px; align-items: baseline; } #lead-review .lr-side > span { width: 62px; flex: none; color: var(--fx-muted, #969cab); font-size: 11px; } #lead-review .lr-side .lr-row { flex: 1; }
#lead-review .lr-set { display: flex; flex-wrap: wrap; gap: 5px; } #lead-review .lr-set .guess { border: 1px dashed var(--fx-text, #eceef2); } #lead-review .lr-slope { font-weight: 400; color: var(--fx-muted, #969cab); font-size: 11px; } #lead-review-marks[hidden] { display: none; }
#lead-review .lr-views, #lead-review .lr-sure { display: flex; gap: 5px; align-items: center; } #lead-review .lr-sure button { flex: 1; }
#lead-review .lr-q { font-weight: 600; margin-top: 3px; }
#lead-review .lr-kinds { display: flex; flex-direction: column; gap: 5px; } #lead-review .lr-row { display: flex; flex-wrap: wrap; gap: 5px; border-left: 3px solid; padding-left: 7px; }
#lead-review .lr-row:empty { display: none; } #lead-review .lr-row.real { border-color: ${COLOUR.real}; } #lead-review .lr-row.worth { border-color: ${COLOUR.worth}; } #lead-review .lr-row.mine { border-color: ${COLOUR.mine}; } #lead-review .lr-row.not { border-color: ${COLOUR.not}; } #lead-review .lr-row.open { border-color: ${COLOUR.open}; }
#lead-review button.on { background: var(--fx-text, #eceef2); color: #111317; border-color: var(--fx-text, #eceef2); font-weight: 600; }
#lead-review textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 54px; padding: 5px 7px; flex: none; }
#lead-review .lr-foot { display: flex; gap: 6px; align-items: center; padding: 7px 10px; border-top: 1px solid var(--fx-line, #2d313a); } #lead-review .lr-foot button { font-size: 11px; padding: 3px 6px; white-space: nowrap; }
#lead-review .lr-status { flex: 1; font-size: 11px; color: var(--fx-muted, #969cab); } #lead-review .lr-status.bad { color: var(--fx-warn, #ffd166); }
#lead-review .lr-picks { display: flex; flex-direction: column; gap: 4px; margin-bottom: 5px; } #lead-review .lr-picks label { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin: 0; } #lead-review .lr-picks select { max-width: 210px; padding: 2px 4px; }
#lead-review .lr-rows { max-height: 220px; overflow: auto; border: 1px solid var(--fx-line, #2d313a); } #lead-review .lr-g { padding: 3px 7px; color: var(--fx-muted, #969cab); font-size: 11px; }
#lead-review .lr-item { display: flex; width: 100%; gap: 7px; align-items: center; border: 0; text-align: left; padding: 3px 7px; } #lead-review .lr-item i { width: 8px; height: 8px; border-radius: 50%; flex: none; } #lead-review .lr-item span { margin-left: auto; opacity: .75; font-size: 11px; }
.lr-words { display: flex; flex-direction: column; gap: 5px; max-height: 55vh; overflow: auto; } .lr-w { display: grid; grid-template-columns: 150px 1fr 150px 60px; gap: 6px; align-items: center; } .lr-w label { margin: 0; white-space: nowrap; }
#lead-review-marks { position: absolute; inset: 0; pointer-events: none; } #lead-review-marks svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; } #lead-review-marks line { stroke: #fff; stroke-width: 1.5; stroke-dasharray: 4 3; opacity: .85; }
.lr-dot { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: none; }
.lr-dot i { position: absolute; left: 24px; top: -25px; width: 24px; height: 1.5px; background: var(--c); transform-origin: 0 50%; transform: rotate(-45deg); box-shadow: 0 0 2px #000; }
.lr-dot span { position: absolute; left: 44px; top: -53px; white-space: nowrap; font: 600 11px system-ui, sans-serif; color: var(--c); text-shadow: 0 0 3px #000, 0 0 3px #000, 0 0 3px #000; pointer-events: auto; cursor: pointer; }
.lr-dot.cur { z-index: 2; } .lr-dot.cur span { font-size: 14px; top: -57px; color: #fff; cursor: default; } .lr-dot.loose span { font-style: italic; }
.lr-dot.far span { display: none; } .lr-dot.far i { left: -4px; top: -4px; width: 8px; height: 8px; box-sizing: border-box; border-radius: 50%; border: 1px solid #111; transform: none; pointer-events: auto; cursor: pointer; }`;
    document.head.appendChild(s);
  }

  window._leadReview = { openFile, openText, resume, close, isOpen, paneSection, state: () => S, go, step, answer, setView, spot, writeFile, flush };
})();
