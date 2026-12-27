// FLEX project (the list of files: the "All files" tab of the project's Overview spreadsheet, one line a file).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// People (or an agent, for a Drive FLEX must not change) say there in plain words what each file is, which caves it is of and
// what it is about. FLEX goes by those words, not by folders: the caves, surveys and stations it knows in them work as tags
// (flexlib placesIn), so the file is on those cards; the rest is shown as it is. Read and written like the Leads spreadsheet
// (project-sheet.js sheetList). A document added to the project since gets a line by itself, and its later tags are added to
// that line (flexlib fileOutbox; doc.sheet in the log says what the line has).
// A click opens the file from this computer when a project or look-only folder has one of that name, else its link.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, dialog, toast, recordMany, partsOf, caveName, targetLabel } = X, { google, caveOf, stationIn, sheetList } = X.gs;

  // ── The names a project has ────────────────────────────────────────────────
  let had = null;
  /** For flexlib placesIn, cavesIn and suggestFile. The same object until the project or its loaded caves change. */
  function names() {
    const from = [pj.P].concat(X.imps().map(i => i.parsed));
    if (had && had.from.length === from.length && had.from.every((x, i) => x === from[i])) return had;
    const memo = new Map(), parts = cid => { if (!memo.has(cid)) memo.set(cid, partsOf(cid)); return memo.get(cid); }, also = {};
    Object.entries(pj.P.aliases).forEach(([a, id]) => (also[id] || (also[id] = [])).push(a.replace(/\.[a-z]{2,4}$/i, '')));
    had = { from, parts, caves: FL.liveCaves(pj.P).map(c => ({ id: c.id, names: [c.name].concat(also[c.id] || []).filter(Boolean) })),
      codes: cid => parts(cid).flatMap(p => [...p.codes]).filter(Boolean), station: (cid, n) => stationIn(parts(cid), n) };
    return had;
  }

  // ── The list ───────────────────────────────────────────────────────────────
  const wholeProject = s => /^(the )?(whole|all of the|entire) (project|area)$/i.test(String(s).trim());
  function view(L) {
    const N = names(), caves = L.fields.caves || [], cids = [...new Set(caves.map(caveOf).filter(Boolean))];
    return { id: 'sheet-' + (L.id || L.row), sheet: L, name: L.station, fields: L.fields, active: true, where: L.station, why: '', cids, whole: caves.some(wholeProject),
      tags: cids.map(FL.T.cave).concat(FL.placesIn(`${L.fields.about || ''} , ${L.station}`, N, cids)), target: cids.length === 1 ? FL.T.cave(cids[0]) : FL.T.project(pj.pid) };
  }
  const docOf = L => { const d = L.id && pj.D.docs[L.id]; return d && !d.deleted ? d : null; };
  /** The cave as the spreadsheet spells it. */
  const spelled = (r, cid) => { for (const l of r.leads) for (const c of l.fields.caves || []) if (caveOf(c) === cid) return c; return caveName(cid); };
  const lineFor = (r, o) => {
    const w = FL.fileWords(o.upto.filter(t => t !== '*'), cid => spelled(r, cid), targetLabel), d = o.d;
    return { lead: o.doc, upto: o.upto, who: o.who, add: { cave: '', station: o.file },
      fields: { type: FL.fileType(d), caves: w.caves.length ? w.caves : ['Whole project'], about: w.about.join(', '), date: d.date || '', notes: o.dir ? 'In ' + o.dir : '' } };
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
    }
    if (hit.length === 1 && window._pjDocs) window._pjDocs.open({ p: hit[0] });
    else if (link(x)) openLink(x);
    else toast(hit.length ? 'There is more than one file of that name. Its line has no link to say which' : 'It has no link, and no file of that name is on this computer');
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
    const S = SH.sheetStore(x), f = x.fields, body = el('div', 'pj-form'), I = {};
    FL.FILE_LIST.fields.forEach(({ k, label }) => {
      if (!S.has(k)) return;
      const r = el('div', 'pj-f'), i = I[k] = el(k === 'about' ? 'textarea' : 'input', 'pj-input'); i.value = [].concat(f[k] == null ? '' : f[k]).join(', '); i.dataset.k = k; i.setAttribute('aria-label', label);
      if (k === 'caves') i.placeholder = 'Lantern Cave, Paper Moon Cave'; if (k === 'about') i.placeholder = 'In plain words: survey OG, stations OG1 to OG12, a lead at OG7'; if (k === 'date') i.placeholder = '2026-08-22';
      r.append(el('div', 'pj-f-l', label), i); body.appendChild(r);
    });
    const r = await dialog({ title: x.name, body, wide: true, text: S.text, buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', primary: true }] });
    if (!r) return;
    const fields = {}, prev = {};
    Object.keys(I).forEach(k => {
      const v = k === 'caves' ? I[k].value.split(/[,;]/).map(s => s.trim()).filter(Boolean) : I[k].value.trim(), was = f[k] == null ? (k === 'caves' ? [] : '') : f[k];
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

  // ── In 📄 Docs ─────────────────────────────────────────────────────────────
  const F = { q: '', cave: '', type: '', n: 30 };
  function paneSection(root, section) {
    if (!pj.pid || pj.at) return;
    section(root, 'List of files', true, b => {
      SH.sheetRow(b);
      const list = all();
      if (!list.length) return;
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
  .pjl-row .pj-item-t { overflow-wrap: anywhere; }
  .pjl-btns { position: absolute; top: 4px; right: 4px; display: flex; gap: 3px; }`;
  document.head.appendChild(st);

  Object.assign(X, { fileNames: names, filesAbout: about, filesCardSection: cardSection, filesPane: paneSection });
  window._pjFileList = { all, about, rowEl, open, edit, names, sheet: SH, read: SH.read, connect: SH.connect, sendOn: SH.sendOn, state: SH.state };
})();
