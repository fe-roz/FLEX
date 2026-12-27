// FLEX project (the list of files: the "All files" tab of the project's Overview spreadsheet, one line a file).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// People (or an agent, for a Drive FLEX must not change) say there in plain words what each file is, which caves it is of and
// what it is about. FLEX goes by those words, not by folders: the caves, surveys and stations it knows in them work as tags
// (flexlib placesIn), so the file is on those cards; the rest is shown as it is. Read and written like the Leads spreadsheet
// (project-sheet.js sheetList). A document added to the project since gets a line by itself, and its later tags are added to
// that line (flexlib fileOutbox; doc.sheet in the log says what the line has).
// A click opens the file from this computer when a project or look-only folder has one of that name (of several, the one in the
// folder its line names), else its link.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, dialog, toast, recordMany, refresh, partsOf, caveName, targetLabel } = X, { google, caveOf, stationIn, sheetList } = X.gs;

  // ── The names a project has ────────────────────────────────────────────────
  let had = null;
  /** For flexlib placesIn, cavesIn and suggestFile. The same object until the project or its loaded caves change. */
  function names() {
    const from = [pj.P].concat(X.imps().map(i => i.parsed));
    if (had && had.from.length === from.length && had.from.every((x, i) => x === from[i])) return had;
    const memo = new Map(), known = new Map(), parts = cid => { if (!memo.has(cid)) memo.set(cid, partsOf(cid)); return memo.get(cid); }, also = {};
    Object.entries(pj.P.aliases).forEach(([a, id]) => (also[id] || (also[id] = [])).push(a.replace(/\.[a-z]{2,4}$/i, '')));
    had = { from, parts, cave: n => { if (!known.has(n)) known.set(n, caveOf(n)); return known.get(n); }, caves: FL.liveCaves(pj.P).map(c => ({ id: c.id, names: [c.name].concat(also[c.id] || []).filter(Boolean) })),
      codes: cid => parts(cid).flatMap(p => [...p.codes]).filter(Boolean), station: (cid, n) => stationIn(parts(cid), n) };
    return had;
  }

  // ── The list ───────────────────────────────────────────────────────────────
  const wholeProject = s => /^(the )?(whole|all of the|entire) (project|area)$/i.test(String(s).trim());
  function view(L) {
    // (In a list that parts names with ";", a cell typed with commas: its caves, unless it is one cave's name.)
    const N = names(), caves = (L.fields.caves || []).flatMap(c => (!c.includes(',') || N.cave(c) ? [c] : FL.cellList(c))), cids = [...new Set(caves.map(N.cave).filter(Boolean))];
    return { id: 'sheet-' + (L.id || L.row), sheet: L, name: L.station, fields: L.fields, active: true, where: L.station, why: '', cids, whole: caves.some(wholeProject),
      tags: [...new Set(cids.map(FL.T.cave).concat(FL.placesIn(`${L.fields.about || ''} , ${L.station}`, N, cids), FL.placesIn(L.fields.notes, N, cids, { prose: true })))], target: cids.length === 1 ? FL.T.cave(cids[0]) : FL.T.project(pj.pid) };
  }
  const docOf = L => { const d = L.id && pj.D.docs[L.id]; return d && !d.deleted ? d : null; };
  /** The cave as the spreadsheet spells it. */
  const spelled = (r, cid) => { for (const l of r.leads) for (const c of l.fields.caves || []) if (caveOf(c) === cid) return c; return caveName(cid); };
  const lineFor = (r, o) => {
    const w = FL.fileWords(o.upto.filter(t => t !== '*'), cid => spelled(r, cid), targetLabel), d = o.d;
    const has = r.cols && r.cols.dir !== undefined;                      // a Folder column says where it is, else its notes do
    return { lead: o.doc, upto: o.upto, who: o.who, add: { cave: '', station: o.file },
      fields: { type: FL.fileType(d), caves: w.caves.length ? w.caves : ['Whole project'], about: w.about.join(', '), date: d.date || '', [has ? 'dir' : 'notes']: !o.dir ? '' : has ? o.dir : 'In ' + o.dir } };
  };
  const K = Object.assign({}, FL.FILE_LIST, {
    rig: true /* no status */, what: 'Overview', title: 'List of files', one: 'file', many: 'files', At: '', f: 'filesheet', see: 'Docs › List of files', view,
    about: 'Show what the project’s files are about, from a Google Sheet with one line a file. New files get a line there.',
    first: s => `FLEX adds columns after the last one in “${s.name}”: Recently added, and a hidden one that tells it which line is which file. From then on files added to the project get a line there by themselves, and their tags go in it in plain words. It never deletes or moves a line.`,
    toSend: r => FL.fileOutbox(pj.D, pj.P).map(o => {
      if (!o.more) return lineFor(r, o);
      const l = r.leads.find(x => x.id === o.doc);
      if (!l) return null;                                             // deleted there, or renamed: left alone
      const w = FL.fileWords(o.more, cid => spelled(r, cid), targetLabel), f = l.fields, has = (f.caves || []).map(caveOf), fields = {};
      const caves = w.caves.filter(c => !has.includes(caveOf(c))), about = w.about.filter(t => !String(f.about || '').toLowerCase().includes(t.toLowerCase()));
      if (caves.length) fields.caves = (f.caves || []).filter(c => !wholeProject(c)).concat(caves);
      if (about.length) fields.about = [f.about].concat(about).filter(Boolean).join(', ');
      return { lead: o.doc, upto: o.upto, who: o.who, fields, base: { caves: f.caves || [], about: f.about || '' }, was: { id: l.id, row: l.row, cave: '', station: l.station, fields: f } };
    }).filter(Boolean),
    arrived: sent => sent.filter(f => { const d = pj.D.docs[f.lead], s = pj.P.sheets.files; return d && !(d.listed && d.listed.id === s.id && f.upto.every(t => d.listed.upto.includes(t))); }),
    note: (list, sheet) => recordMany(list.map(f => ({ op: 'doc.sheet', doc: f.lead, sheet, upto: f.upto })), 'docs'),
    older: () => { const s = pj.P.sheets.files, r = SH.state.r; if (!s || !r || !r.leads) return []; const ids = new Set(r.leads.map(l => l.id)); return FL.fileOutbox(pj.D, Object.assign({}, pj.P, { sheets: { files: { id: s.id, t: '' } } })).filter(o => !o.more && !ids.has(o.doc) && String(o.d.created.t) < String(s.t)); },
    sendOlder: async list => {
      const s = pj.P.sheets.files, pid = pj.pid, r = SH.state.r;
      if (SH.firstTime() && !(await SH.askFirst())) return;
      try { SH.took(pid, s.id, await google('change', { kind: 'files', sheet: s.id, list: list.map(o => { const x = lineFor(r, o); return { from: { lead: x.lead, upto: x.upto }, who: x.who, fields: x.fields, add: x.add }; }) })); } catch (e) { toast(e.message); }
    },
  });
  const SH = X.sheets.files = sheetList(K);
  const all = () => (pj.pid ? SH.sheetLeads() : []);

  // ── Opening one ────────────────────────────────────────────────────────────
  const POINTER = /\.(gdoc|gsheet|gslides|gdraw|gmap|gform|glink|url|lnk|webloc)$/i;      // Drive's own files are only links on disk
  const near = { pid: null, t: 0, files: null };
  async function filesHere() {
    if (near.pid === pj.pid && near.files && Date.now() - near.t < 60000) return near.files;
    const pid = pj.pid, q = '?project=' + encodeURIComponent(pid), get = async u => { const r = await fetch('/api/lib/' + u); return r.ok ? r.json() : {}; };
    const out = ((await get('tree' + q)).files || []).map(f => f.p);
    for (const s of X.looks ? X.looks() : []) if (s.here) ((await get('source-tree' + q + '&source=' + encodeURIComponent(s.id))).files || []).forEach(f => out.push(`@${s.id}/${f.p}`));
    if (pj.pid === pid) Object.assign(near, { pid, t: Date.now(), files: out });
    return out;
  }
  const link = x => (/^https?:\/\/\S+$/i.test(x.fields.link || '') ? x.fields.link : null);
  const openLink = x => window.open(link(x), '_blank', 'noopener');
  async function open(x) {
    const d = docOf(x.sheet);
    if (d && (d.pages.length || !d.file || !d.file.path)) { X.docOpen(d.id); return; }
    let hit = d ? [d.file.path] : [];
    if (!d) {
      try { hit = (await filesHere()).filter(p => !POINTER.test(p) && FL.sameFile(p, x.name)); } catch (e) { console.warn('[files]', e); }
      const exact = hit.filter(p => p.split('/').pop().toLowerCase() === x.name.toLowerCase()); if (exact.length) hit = exact;
      const there = hit.length > 1 ? hit.filter(p => FL.inFolder(p, x.fields.dir)) : []; if (there.length) hit = there;
    }
    if (hit.length === 1 && window._pjDocs) window._pjDocs.open({ p: hit[0] });
    else if (link(x)) openLink(x);
    else toast(hit.length ? 'There is more than one file of that name. Its line has no folder or link to say which' : 'It has no link, and no file of that name is on this computer');
  }

  // ── In lists ───────────────────────────────────────────────────────────────
  function rowEl(x) {
    const f = x.fields, d = el('div', 'pj-item pjl-row'), t = el('div', 'pj-item-t', x.name);
    d.dataset.file = x.id;
    d.append(t, el('div', 'pj-sub', [f.type, (f.caves || []).join(', '), f.date, f.by].filter(Boolean).join(' · ')));
    if (f.about) d.appendChild(el('div', '', f.about));
    const more = [f.notes, x.sheet.recent ? 'recently added: ' + x.sheet.recent : '', x.sheet.waiting ? SH.sheetSays(x) : ''].filter(Boolean).join(' · ');
    if (more) d.appendChild(el('div', 'pj-sub', more));
    const b = el('span', 'pjl-btns'), one = (label, title, run) => { const e = btn(label, ev => { ev.stopPropagation(); run(); }, 'small'); e.title = title; e.setAttribute('aria-label', title); b.appendChild(e); };
    if (link(x)) one(['link'], 'Open its link in the browser', () => openLink(x));
    if (SH.sheetTakes(x)) one(['pencil'], 'Say what it is about', () => edit(x));
    d.appendChild(b);
    d.addEventListener('click', () => open(x).catch(e => toast(e.message)));
    return d;
  }
  /** Change a file's line. */
  async function edit(x) {
    const S = SH.sheetStore(x), f = x.fields, body = el('div', 'pj-form'), I = {}, sep = ((SH.state.r && SH.state.r.sep) || {}).caves || ', ';
    FL.FILE_LIST.fields.forEach(({ k, label }) => {
      if (!S.has(k) || k === 'dir') return;                            // (the folder is where the file is: moving it is done in Docs)
      const r = el('div', 'pj-f'), i = I[k] = el(k === 'about' ? 'textarea' : 'input', 'pj-input'); i.value = [].concat(f[k] == null ? '' : f[k]).join(sep); i.dataset.k = k; i.setAttribute('aria-label', label);
      if (k === 'caves') i.placeholder = ['Lantern Cave', 'Paper Moon Cave'].join(sep); if (k === 'about') i.placeholder = 'In plain words: survey OG, stations OG1 to OG12, a lead at OG7'; if (k === 'date') i.placeholder = '2026-08-22';
      r.append(el('div', 'pj-f-l', label), i); body.appendChild(r);
    });
    const r = await dialog({ title: x.name, body, wide: true, text: S.text, buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    const fields = {}, prev = {};
    Object.keys(I).forEach(k => {
      const v = k === 'caves' ? FL.cellList(I[k].value, sep) : I[k].value.trim(), was = f[k] == null ? (k === 'caves' ? [] : '') : f[k];
      if (JSON.stringify(v) !== JSON.stringify(was)) { fields[k] = v; prev[k] = was; }
    });
    if (Object.keys(fields).length) await S.record('file.set', { fields, prev });
  }
  /** The files about a cave, a survey or a station (a card), but for those already there as documents. */
  function about(c) {
    const N = names(), t = c.level === 'cave' ? FL.T.cave(c.cid) : c.survey ? FL.T.survey(c.cid, c.code) : FL.T.station(c.cid, c.name);
    const inCode = n => !!stationIn(N.parts(c.cid).map(p => ({ imp: p.imp, codes: new Set([...p.codes].filter(k => k === c.code)) })), n);
    const fits = g => { const q = FL.parseTarget(g); if (q.cave !== c.cid) return false; if (c.level === 'cave' || g === t) return true;
      return c.survey ? (q.kind === 'station' && inCode(q.name)) || (q.kind === 'area' && inCode(q.spec.split('~')[0])) : q.kind === 'area' && FL.areaHas(q.spec, c.name); };
    return all().filter(x => x.cids.includes(c.cid) && x.tags.some(fits) && !(docOf(x.sheet) && FL.docTargets(docOf(x.sheet)).some(fits)));
  }
  function cardSection(box, c) {
    const list = about(c);
    if (!list.length) return;
    box.appendChild(el('div', 'pj-h', `Files in the list (${list.length})`));
    const rest = list.slice(12); list.slice(0, 12).forEach(x => box.appendChild(rowEl(x)));
    if (rest.length) { const m = btn(`${rest.length} more…`, () => { rest.slice(0, 300).forEach(x => box.insertBefore(rowEl(x), m)); m.remove(); }, 'link'); box.appendChild(m); }
  }

  // ── Its caves, in the project ──────────────────────────────────────────────
  /** The names of caves the list uses that the project has no cave for. */
  function newCaves(more) {
    const N = names(), key = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), have = new Set(N.caves.flatMap(c => c.names).map(key)), out = new Map();
    all().flatMap(x => x.sheet.fields.caves || []).flatMap(c => (!c.includes(',') || (more || []).some(m => key(m) === key(c)) ? [c] : ((SH.state.r || {}).sep || {}).caves ? [c] : FL.cellList(c))).concat(more || []).forEach(c => {
      const k = key(c); if (!k || wholeProject(c) || N.cave(c) || have.has(k)) return;
      out.set(k, { name: out.has(k) ? out.get(k).name : c, n: 0 });
    });
    all().forEach(x => (x.sheet.fields.caves || []).forEach(c => { const o = out.get(key(c)); if (o) o.n++; }));
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  /** The caves its "Caves" tab lists (none when it has no such tab, or Google can't be reached). */
  const cavesTab = async () => { const s = SH.sheet(); return s ? google('caves?sheet=' + encodeURIComponent(s.id)).then(r => r.caves || []).catch(() => []) : []; };
  /** Every name of a cave the spreadsheet has (project-caves.js names the caves of a survey file by them). */
  const listCaves = () => [...new Set(all().flatMap(x => x.sheet.fields.caves || []))].filter(c => !wholeProject(c));
  async function sheetCaves() { return [...new Set((await cavesTab()).concat(listCaves()))]; }
  async function addCaves() {
    const pid = pj.pid, list = newCaves(await cavesTab());
    if (pj.pid !== pid || !list.length) return;
    const body = el('div', 'pj-form'), box = el('div', 'pjl-caves'), ticks = list.map(o => {
      const l = el('label', 'pj-row'), i = el('input'); i.type = 'checkbox'; i.checked = true;
      l.append(i, el('span', '', o.name), el('span', 'pj-sub', o.n ? `${o.n} file${o.n === 1 ? '' : 's'}` : 'no files')); box.appendChild(l); return [i, o.name];
    });
    const every = btn('None of them', () => { const on = !ticks.some(([i]) => i.checked); ticks.forEach(([i]) => { i.checked = on; }); every.textContent = on ? 'None of them' : 'All of them'; }, 'small');
    every.style.alignSelf = 'flex-start';
    body.append(every, box);
    const r = await dialog({ title: 'Caves from the spreadsheet', body, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: 'Add them', value: 'ok', primary: true }],
      text: 'FLEX makes a cave in the project for each name, so files, leads and rigging notes of that name go with it. A survey can be added to a cave later. Nothing changes in the spreadsheet.' });
    const names1 = ticks.filter(([i]) => i.checked).map(x => x[1]);
    if (!r || pj.pid !== pid || !names1.length) return;
    const done = await recordMany(names1.map(name => ({ op: 'cave.set', cave: FL.uid(10), name: name.slice(0, 60), created: true })));
    if (!done) return;
    refresh('cave.set');
    toast(`${done.length} cave${done.length === 1 ? '' : 's'} added to the project`);
  }

  // ── In 📄 Docs ─────────────────────────────────────────────────────────────
  const F = { q: '', cave: '', type: '', n: 30 };
  function paneSection(root, section) {
    if (!pj.pid || pj.at) return;
    section(root, 'List of files', true, b => {
      SH.sheetRow(b);
      const list = all();
      if (!list.length) return;
      const nc = pj.readonly ? 0 : newCaves().length;
      if (nc) {
        const w = el('div', 'pj-row'); w.dataset.f = 'newcaves';
        w.append(el('span', 'pj-sub', `${nc} cave${nc === 1 ? '' : 's'} named here ${nc === 1 ? 'is' : 'are'} not in the project`), btn('Add caves…', () => addCaves().catch(e => toast(e.message)), 'small'));
        b.appendChild(w);
      }
      const q = el('input', 'pj-input'); q.placeholder = 'Find by name, or what it is about…'; q.value = F.q; q.dataset.f = 'filefind';
      const pick = (k, first, vals) => { const s = el('select', 'pj-input'); s.setAttribute('aria-label', first); [['', first]].concat(vals.map(v => [v, v])).forEach(([v, l]) => { const o = el('option', '', l); o.value = v; s.appendChild(o); }); s.value = vals.includes(F[k]) ? F[k] : ''; F[k] = s.value; s.addEventListener('change', () => { F[k] = s.value; F.n = 30; paint(); }); return s; };
      const uniq = f => [...new Set(list.flatMap(f))].filter(Boolean).sort((a, c) => a.localeCompare(c, undefined, { numeric: true })), r = el('div', 'pj-row'), box = el('div', 'pj-list');
      r.append(pick('cave', 'Every cave', uniq(x => x.fields.caves || [])), pick('type', 'Every type', uniq(x => [x.fields.type])));
      b.append(q, r, box);
      function paint() {
        box.textContent = '';
        const w = F.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const hit = list.filter(x => (!F.cave || (x.fields.caves || []).includes(F.cave)) && (!F.type || x.fields.type === F.type) && (!w.length || (s => w.every(t => s.includes(t)))([x.name].concat(Object.values(x.fields).flat()).join(' ').toLowerCase())));
        box.appendChild(el('div', 'pj-sub', hit.length === list.length ? `${list.length} file${list.length === 1 ? '' : 's'}` : `${hit.length} of ${list.length} files`));
        hit.slice(0, F.n).forEach(x => box.appendChild(rowEl(x)));
        if (hit.length > F.n) box.appendChild(btn(`${hit.length - F.n} more…`, () => { F.n += 200; paint(); }, 'link'));
      }
      q.addEventListener('input', () => { F.q = q.value; F.n = 30; paint(); });
      paint();
    });
  }
  const st = document.createElement('style');
  st.textContent = `
  .pjl-row { position: relative; padding-right: 62px; }
  .pjl-caves { max-height: 45vh; overflow: auto; }
  .pjl-row .pj-item-t { overflow-wrap: anywhere; }
  .pjl-btns { position: absolute; top: 4px; right: 4px; display: flex; gap: 3px; }`;
  document.head.appendChild(st);

  Object.assign(X, { fileNames: names, filesAbout: about, filesCardSection: cardSection, filesPane: paneSection, sheetCaves, listCaves });
  window._pjFileList = { all, about, rowEl, open, edit, names, sheet: SH, read: SH.read, connect: SH.connect, sendOn: SH.sendOn, state: SH.state };
})();
