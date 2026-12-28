// FLEX project (setting one up: New project, Open a project folder, Add shared folder, look-only folders, moved files).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// A project is FLEX's own records, plus, if you want them: a shared folder (the folders for survey data, maps, photos),
// look-only folders (a Drive you must not change: the server refuses every write there, project_files.js) and a CalTopo map.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, choose, setProject, ensureAuthor, record, loadAll, post, api, dialog, toast } = X;
  const render = (...a) => X.render(...a);
  const n_ = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const q = () => '?project=' + encodeURIComponent(pj.pid);
  const joinPath = (a, b) => a.replace(/[\\/]+$/, '') + (a.includes('\\') && !a.includes('/') ? '\\' : '/') + b;
  const me = () => (pj.projects || []).find(p => p.id === pj.pid) || {};

  // ── Choosing a folder on this computer ─────────────────────────────────────
  /** The folder list (/api/lib/browse). what(info): the line under it. newName: offers "New folder here…" with that name.
   *  → { path, info } or null. */
  async function pickFolder({ title, text, ok = 'Use this folder', what, newName }) {
    const st = { path: null, info: null };
    try { st.path = localStorage.getItem('flex.openFolder.last') || null; } catch (_) {}
    const body = el('div', 'pjo');
    const bar = el('div', 'pjo-bar'), up = btn('↑', () => go(st.info && st.info.parent), 'small'), field = el('input', 'pj-input pjo-path');
    up.title = 'Up one folder'; field.placeholder = 'Folder path, e.g. G:\\My Drive\\Project or ~/Google Drive/Project';
    field.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(field.value.trim()); } });
    bar.append(up, field, btn('Go', () => go(field.value.trim()), 'small'));
    const roots = el('div', 'pjo-roots'), list = el('div', 'pjo-list'), says = el('div', 'pj-sub pjo-what');
    body.append(bar, roots, list);
    if (newName != null) {
      const nb = btn(['plus', 'New folder here…'], async () => {
        if (!st.path) { toast('Open the folder it goes in first'); return; }
        const r = await dialog({ title: 'New folder', text: 'In ' + st.path, input: { value: newName, placeholder: 'Folder name' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Make it', value: 'ok', primary: true }] });
        if (!r || !r.value.trim()) return;
        try { await go((await post('new-folder', { path: st.path, name: r.value.trim() })).path); } catch (e) { toast('Could not make it: ' + e.message); }
      }, 'small pjo-new');
      body.append(nb);
    }
    body.append(says);
    async function go(p) {
      let r;
      try { r = await api('browse' + (p ? '?path=' + encodeURIComponent(p) : '')); }
      catch (e) { says.textContent = 'Could not open that folder: ' + e.message; if (st.path || !p) return; r = await api('browse').catch(() => null); if (!r) return; }
      st.info = r; st.path = r.path;
      field.value = r.path || '';
      up.disabled = !r.parent;
      roots.textContent = '';
      (r.roots || []).forEach(x => { const c = btn(x.label, () => go(x.path), 'chip'); c.title = x.path; roots.appendChild(c); });
      list.textContent = '';
      if (!r.path) list.appendChild(el('div', 'pj-note', 'Pick a starting place above, or type a folder path.'));
      else if (!r.dirs.length) list.appendChild(el('div', 'pj-note', 'No folders in here.'));
      r.dirs.forEach(d => {
        const row = el('button', 'pjo-dir' + (d.project ? ' pjo-proj' : ''));
        row.type = 'button';
        row.append(el('span', '', ['folder', d.name]), el('span', 'pj-sub', d.project ? 'FLEX project' + (d.project !== d.name ? ': ' + d.project : '') : ''));
        row.addEventListener('click', () => go(joinPath(r.path, d.name)));
        list.appendChild(row);
      });
      says.textContent = r.path && what ? what(r) : '';
    }
    go(st.path);
    const r = await dialog({ title, text, body, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: ok, value: 'ok', primary: true }] });
    if (!r || !st.path) return null;
    try { localStorage.setItem('flex.openFolder.last', st.path); } catch (_) {}
    return { path: st.path, info: st.info };
  }
  const pickShared = name => pickFolder({ title: 'Choose the shared folder', text: 'Open the folder it goes in, such as your Google Drive, and make a new folder there. Or open a folder that is already there.', newName: name || '',
    what: r => (r.project ? `This is already the FLEX project “${r.project.name}”. Open it with Open a project folder….` : 'In an empty folder FLEX makes the folders for survey data, maps, photos and more. In one with files in it FLEX only adds its own .flex folder, and the files stay where they are.') });
  const pickLook = () => pickFolder({ title: 'Choose the folder FLEX may only look at', text: 'FLEX lists and opens its files. It never saves, moves, renames or deletes anything in it.',
    what: () => 'FLEX will change nothing in this folder.' });

  // ── New project ────────────────────────────────────────────────────────────
  const ctUrl = v => { const s = String(v || '').trim(), m = /caltopo\.com\/m\/([A-Za-z0-9]+)/i.exec(s) || /^([A-Za-z0-9]{4,10})$/.exec(s); return m ? 'https://caltopo.com/m/' + m[1] : null; };
  async function newProject() {
    const w = window._ws, loaded = w ? w.caves().length + w.pointClouds().length + (w.caltopo() ? 1 : 0) + w.dataFiles().length : 0;
    const S = { where: 'shared', shared: null, look: null };
    const body = el('div', 'pjs'), lab = (t, x) => { const l = el('label', 'pjs-f'); l.append(el('span', '', t), x); body.appendChild(l); return x; };
    const inp = ph => { const i = el('input', 'pj-input'); i.placeholder = ph; return i; };
    const name = lab('Name', inp('Usually the name of the area')); name.dataset.f = 'name';
    const about = lab('About (optional)', inp('What the project is about, who works on it')); about.dataset.f = 'about';
    body.appendChild(el('div', 'pjs-h', 'Where do its files live?'));
    const cards = el('div', 'pjs-cards'); cards.setAttribute('role', 'radiogroup'); body.appendChild(cards);
    const OPT = [
      { k: 'shared', t: 'In a shared folder', s: 'Such as a folder in Google Drive. FLEX makes the folders for survey data, maps, photos and more, and everyone who has the folder has the project.', pick: () => pickShared(name.value.trim()) },
      { k: 'look', t: 'In a folder I can’t change', s: 'FLEX looks at it and never changes anything there. Your notes and leads stay in FLEX.', pick: pickLook },
      { k: 'none', t: 'Only in FLEX', s: 'No folders to look after. You can add a shared folder later.' }];
    function paint() {
      cards.textContent = '';
      OPT.forEach(o => {
        const on = S.where === o.k, c = el('div', 'pjs-card' + (on ? ' on' : '')), h = el('button', 'pjs-pick');
        h.type = 'button'; h.setAttribute('role', 'radio'); h.setAttribute('aria-checked', String(on)); h.dataset.where = o.k;
        h.append(el('b', '', o.t), el('span', 'pj-sub', o.s));
        h.addEventListener('click', () => { S.where = o.k; paint(); });
        c.appendChild(h);
        if (on && o.pick) {
          const r = el('div', 'pjs-path');
          if (S[o.k]) r.appendChild(el('span', 'pjx-path', S[o.k].path));
          r.appendChild(btn(['folder', S[o.k] ? 'Change…' : 'Choose the folder…'], async () => { const p = await o.pick(); if (p) { S[o.k] = p; paint(); } }, 'small' + (S[o.k] ? '' : ' primary')));
          c.appendChild(r);
        }
        cards.appendChild(c);
      });
    }
    paint();
    const ct = lab('CalTopo map (optional)', inp('Link to the map, e.g. caltopo.com/m/ABC12')); ct.dataset.f = 'caltopo';
    let keepBox = null;
    if (loaded && window._pjWs) {
      const l = el('label', 'pj-row pjs-keep'); keepBox = el('input'); keepBox.type = 'checkbox'; keepBox.checked = true;
      l.append(keepBox, ` Start it with what is loaded now (${n_(loaded, 'thing')}: caves, point clouds, CalTopo, files)`); body.appendChild(l);
    }
    const err = el('div', 'pjs-err'); err.setAttribute('role', 'alert'); body.appendChild(err);
    for (;;) {                                         // the same form again until it is complete
      setTimeout(() => { if (!name.value) name.focus(); }, 30);
      const r = await dialog({ title: 'New project', body, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: 'Create', value: 'ok', primary: true }] });
      if (!r) return;
      const nm = name.value.trim().slice(0, 60), url = ctUrl(ct.value), pick = S[S.where];
      err.textContent = !nm ? 'Give the project a name.' : S.where !== 'none' && !pick ? 'Choose the folder, or pick “Only in FLEX”.'
        : S.where === 'shared' && pick.info.project ? `That folder is already the project “${pick.info.project.name}”. Choose another one, or use Open a project folder….`
        : ct.value.trim() && !url ? 'That doesn’t look like a CalTopo map link.' : '';
      if (err.textContent) continue;
      if (!(await ensureAuthor())) continue;
      let id;
      try {
        if (S.where === 'shared') id = (await post('open-folder', { path: pick.path, create: true, name: nm })).id;
        else { id = FL.uid(10); await post('projects', { id, name: nm }); }
      } catch (e) { err.textContent = 'Could not make it: ' + e.message; continue; }
      pj.projects = await api('projects');
      if ((await setProject(id, { keep: !!(keepBox && keepBox.checked) })) === false) { toast(`“${nm}” is in your project list`); return; }
      const desc = about.value.trim().slice(0, 500);
      await record('project.set', desc ? { name: nm, desc } : { name: nm });
      if (S.where === 'look') await addLook(pick.path);
      if (url) await linkCaltopo(url);
      if (window._pjWs) window._pjWs.label();
      render();
      return;
    }
  }
  async function linkCaltopo(url) {
    const w = window._ws, pw = window._pjWs, mapId = u => (/\/m\/([A-Za-z0-9]+)/.exec(u || '') || [])[1];
    if (FL.liveLayers(pj.P).some(l => l.kind === 'caltopo' && mapId(l.url) === mapId(url))) return;
    await record('layer.set', { layer: pw && pw.layerId ? pw.layerId('caltopo', url) : FL.uid(10), kind: 'caltopo', url, name: 'CalTopo map', interval: 60, order: FL.liveLayers(pj.P).length, removed: false });
    if (w && w.setCaltopo) Promise.resolve(w.setCaltopo(url, 60)).catch(e => console.warn('[project] caltopo', e));       // loads by itself; it can take a while
  }

  // ── Open a project folder… ─────────────────────────────────────────────────
  // A project can live in any folder: a synced Google Drive or Dropbox folder, a USB disk. A FLEX project folder opens
  // as that project (same project for everyone who has the folder), any other folder can become a new project (its files
  // stay where they are).
  async function openFolder() {
    const p = await pickFolder({ title: 'Open a project folder', text: 'A project can live in any folder, a synced Google Drive or Dropbox folder included: everyone who has the folder opens the same project.', ok: 'Open this folder',
      what: r => (r.project ? (r.open ? `This is the project “${r.project.name}”, already in your list.` : `This folder is the FLEX project “${r.project.name}”. Open adds it to your list.`)
        : 'Not a FLEX project yet. Open offers to make it one (its files stay where they are).') });
    if (!p) return;
    let out, created = false;
    try { out = await post('open-folder', { path: p.path }); } catch (e) { toast('Could not open it: ' + e.message); return; }
    if (out.notProject) {
      const lay = await api('layout').then(o => o.layout || []).catch(() => []);
      const n = await dialog({ title: 'Make this folder a project?', text: `“${out.name}” is not a FLEX project yet. FLEX keeps its own things in one folder there, .flex` +
        (out.empty && lay.length ? `, and makes the folders ${lay.join(', ')}` : '. It makes no other folders, as this one has files in it already') + '. The files already in it stay where they are; nothing is moved or deleted. If the folder isn’t yours to change, press Cancel and use New project › In a folder I can’t change.',
        input: { value: out.name, placeholder: 'Project name' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Make it a project', value: 'ok', primary: true }] });
      if (!n) return;
      try { out = await post('open-folder', { path: p.path, create: true, name: String(n.value || '').trim() || out.name }); } catch (e) { toast('Could not make it a project: ' + e.message); return; }
      created = true;
    }
    pj.projects = out.projects || await api('projects');
    if (out.id !== pj.pid) { if ((await setProject(out.id)) === false) return; }
    if (created) await record('project.set', { name: out.name });
    if (window._pjWs) window._pjWs.label();
    render();
    toast(created ? `New project “${out.name}” in that folder` : out.moved ? `“${out.name}” now opens from this folder` : out.already ? `“${out.name}” is open` : `“${out.name}” added to your projects`);
  }

  // ── Add shared folder (a project that hasn't got the new folders) ──────────
  async function addSharedFolder() {
    const p = me(), pid = pj.pid;
    if (pj.readonly) { toast('This project is read-only now'); return; }
    const lay = await api('layout').then(o => o.layout || []).catch(() => []);
    // One that others may have already stays where it is; one in FLEX's own place can go to a folder you share.
    const how = p.inFlex ? await choose('Add shared folder', 'FLEX makes the folders for survey data, maps, photos and more.', [
      { label: 'In a folder I share', sub: 'Such as one in Google Drive. The project is copied there and opens from there. The copy on this computer stays as it is.', value: 'copy', primary: true },
      { label: 'In the folder it has now', sub: p.folder, value: 'here' }])
      : (await dialog({ title: 'Add the shared folders here?', text: `FLEX adds the folders that are missing in ${p.folder}: ${lay.join(', ')}. Nothing in it is moved or deleted.`, buttons: [{ label: 'Cancel', value: null }, { label: 'Add them', value: 'ok', primary: true }] })) && 'here';
    if (!how) return;
    let path;
    if (how === 'copy') { const f = await pickShared(p.name); if (!f) return; path = f.path; toast('Copying the project…'); }
    let out;
    try { out = await post('add-shared-folder?project=' + encodeURIComponent(pid), { path }); }
    catch (e) { await dialog({ title: 'Nothing was changed', text: e.message.replace(/^./, c => c.toUpperCase()) }); return; }
    pj.projects = out.projects;
    if (pj.pid === pid) { await loadAll(); refreshDocs(); render(); }
    if (how === 'copy') await dialog({ title: 'The project now lives in the shared folder', text: `${out.folder}\n\nThe old copy is still at ${out.old}. FLEX no longer uses it.` });
    else toast('The folders are there');
  }
  const refreshDocs = () => { const T = window._pjx && window._pjx.state; if (T) T.tree = null; if (window._pjDocs) window._pjDocs.load(true); };

  // ── Look-only folders ──────────────────────────────────────────────────────
  /** The project's look-only folders: [{ id, name, dir, here }] (dir null: not chosen on this computer). */
  function looks() {
    const mine = new Map((me().sources || []).map(s => [s.id, s]));
    return Object.values(pj.P.sources || {}).filter(s => !s.removed).map(s => { const m = mine.get(s.id); return { id: s.id, name: s.name || (m && m.name) || 'Folder', dir: m ? m.dir : null, here: !!(m && m.here) }; });
  }
  /** Add one, or say where an existing one (id) is on this computer. */
  async function addLook(path, id) {
    const sid = id || FL.uid(10), old = id && (pj.P.sources[id] || {}).name;
    let out;
    try { out = await post('add-source' + q(), { id: sid, path, name: old || '' }); } catch (e) { await dialog({ title: 'That folder can’t be used', text: e.message.replace(/^./, c => c.toUpperCase()) }); return false; }
    pj.projects = out.projects;
    if (!id && !(await record('source.set', { source: sid, name: out.source.name }))) { const r = await post('remove-source' + q(), { id: sid }); pj.projects = r.projects; render(); return false; }
    refreshDocs(); render();
    return true;
  }
  async function askLook(id) {
    if (pj.readonly && !id) { toast('This project is read-only now'); return; }
    const p = await pickLook(); if (p && await addLook(p.path, id)) checkFiles(true);
  }
  async function dropLook(s) {
    const r = await dialog({ title: `Take “${s.name}” away from the project?`, text: 'FLEX stops looking at it. The folder and its files stay as they are.', buttons: [{ label: 'Cancel', value: null }, { label: 'Take it away', value: 'ok', primary: true }] });
    if (!r || !(await record('source.set', { source: s.id, removed: true }))) return;
    pj.projects = (await post('remove-source' + q(), { id: s.id })).projects;
    refreshDocs(); render();
  }

  // ── Files moved outside FLEX ───────────────────────────────────────────────
  // Looked for when a project opens, and with the button. F: the last answer for the open project.
  const F = { pid: null, r: null, busy: false };
  async function checkFiles(byHand) {
    const pid = pj.pid; if (!pid || (F.busy && F.pid === pid)) return;
    if (F.pid !== pid) F.r = null;
    F.pid = pid; F.busy = true; if (byHand) render();
    let r = null;
    try { r = await post('check-files' + q(), {}); } catch (e) { console.warn('[files]', e); if (byHand) toast('Could not look: ' + e.message); }
    if (F.pid !== pid) return;
    F.busy = false;
    if (pj.pid !== pid) return;
    F.r = r || F.r;
    if (r && r.moved.length) { await loadAll(); refreshDocs(); toast(`${n_(r.moved.length, 'file')} had moved. FLEX found ${r.moved.length === 1 ? 'it' : 'them'}.`); }
    if (byHand || (r && (r.moved.length || r.ask.length || r.missing.length || r.mak.length || r.away.length || r.offline))) render();
  }
  const nice = p => { const m = /^@([^/]+)\/(.+)$/.exec(p), s = m && (pj.P.sources || {})[m[1]]; return s ? `${s.name}: ${m[2]}` : p; };
  async function askWhich(a) {
    const to = await choose(`Where is “${a.from.split('/').pop()}” now?`, a.options[0].sure ? 'The same file is in more than one place. Which one should FLEX open?' : 'This looks like it, but the file is too big to compare. Is it the same one?',
      a.options.map(o => ({ label: o.p.split('/').pop(), sub: nice(o.p), value: o.p })), 'Not now');
    if (!to) return;
    try { await post('file-is-at' + q(), { h: a.h, from: a.from, to }); } catch (e) { toast('Could not use it: ' + e.message); return; }
    F.r.ask = F.r.ask.filter(x => x !== a);
    await loadAll(); refreshDocs(); render();
  }
  function showMissing(R) {
    const b = el('div', 'pjs-list'), line = (t, s) => { const d = el('div', 'pj-item'); d.append(el('div', 'pj-item-t', t), el('div', 'pj-sub', s)); b.appendChild(d); };
    R.missing.slice(0, 300).forEach(m => line(m.from.split('/').pop(), 'was in ' + nice(m.from) + (m.near.length ? ` · a file with this name but other contents: ${m.near.map(nice).join(', ')}` : '')));
    R.mak.forEach(m => m.gone.slice(0, 100).forEach(g => line(`${m.file.split('/').pop()} names ${g.name}`, g.now.length ? 'it is now in ' + g.now.join(', ') : 'it is not in the project folder')));
    return dialog({ title: 'Files FLEX can’t find', text: 'They may have been deleted, changed, or not synced to this computer yet. FLEX changes no file and no Compass project.', body: b, wide: true });
  }

  // ── In the project pane, under Files and index (projects-panel.js) ─────────
  function filesRows(box) {
    if (!pj.pid) return;
    if (F.pid !== pj.pid && !pj.at) setTimeout(() => { if (F.pid !== pj.pid) checkFiles(false); }, 0);
    const p = me();
    const row = (icon, title, sub, ...btns) => {
      const r = el('div', 'pjx-row'); r.appendChild(el('span', 'pjx-sw-gap'));
      const t = el('span', 'pjx-rt'); t.appendChild(el('span', 'pjx-rn', [icon, title])); if (sub) t.appendChild(el('small', '', sub)); r.appendChild(t);
      const tl = el('span', 'pjx-tools'); btns.filter(Boolean).forEach(x => tl.appendChild(x)); r.appendChild(tl); box.appendChild(r); return r;
    };
    if (p.folder && p.folders && p.folders !== 'shared' && !pj.readonly)
      row('folder', p.folders === 'none' ? 'Only in FLEX' : 'Older folder list', p.folders === 'none' ? 'Add a shared folder when others should see the files.' : 'Nothing changes until you add the new folders.', btn('Add shared folder…', addSharedFolder, 'small')).dataset.f = 'shared';
    looks().forEach(s => {
      const r = row('folder-open', s.name, s.here ? 'look only: FLEX changes nothing here' : s.dir ? 'look only · not reachable right now' : 'look only · not chosen on this computer',
        !s.here && btn('Where is it…', () => askLook(s.id), 'small'), !pj.readonly && Object.assign(btn('✕', () => dropLook(s), 'small'), { title: 'Take it away from the project' }));
      r.dataset.f = 'look'; r.title = s.dir || '';
    });
    if (!pj.readonly) box.appendChild(Object.assign(btn(['plus', 'Look-only folder…'], () => askLook(), 'small'), { title: 'A folder FLEX may look at and never change, such as someone else’s Drive' }));
    if (!pj.at) box.appendChild(Object.assign(btn(F.busy && F.pid === pj.pid ? 'Looking…' : 'Look for moved files', () => checkFiles(true), 'small'), { title: 'Finds files that were moved or renamed outside FLEX' }));
    const R = F.pid === pj.pid ? F.r : null;
    if (!R) return;
    if (R.offline) { row('folder', 'The project’s folder isn’t reachable', 'Is the drive connected and synced?').dataset.f = 'offline'; return; }
    if (R.moved.length) row('check', `${n_(R.moved.length, 'moved file')} found`, R.moved.slice(0, 3).map(m => nice(m.to)).join(', ') + (R.moved.length > 3 ? ` and ${R.moved.length - 3} more` : '')).dataset.f = 'moved';
    R.ask.slice(0, 5).forEach(a => { row('doc', a.from.split('/').pop(), a.options[0].sure ? `is in ${a.options.length} places now` : 'may have moved', btn('Which one…', () => askWhich(a), 'small')).dataset.f = 'ask'; });
    if (R.ask.length > 5) box.appendChild(el('div', 'pj-sub', `and ${R.ask.length - 5} more like these`));
    const nm = R.missing.length, nk = R.mak.reduce((n, m) => n + m.gone.length, 0);
    if (nm || nk) row('doc', [nm ? n_(nm, 'file') + ' not found' : '', nk ? `${n_(nk, 'survey file')} a Compass project can’t find` : ''].filter(Boolean).join(', '), '', btn('See them…', () => showMissing(R), 'small')).dataset.f = 'missing';
    if (R.more) box.appendChild(el('div', 'pj-sub', 'The folder is very large: not every file was looked at.'));
  }

  const st = document.createElement('style');
  st.textContent = `
  .pjs { display: flex; flex-direction: column; gap: 8px; }
  .pjs-f { display: flex; flex-direction: column; gap: 3px; } .pjs-f > span, .pjs-h { font-size: 11px; color: rgba(255,255,255,.65); }
  .pjs-cards { display: flex; flex-direction: column; gap: 5px; }
  .pjs-card { border: 1px solid rgba(255,255,255,.15); border-radius: 7px; background: rgba(255,255,255,.03); }
  .pjs-card.on { border-color: #6fd39a; background: rgba(111,211,154,.08); }
  .pjs-pick { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; font: inherit; color: #e8ece9; background: none; border: none; padding: 7px 10px; cursor: pointer; }
  .pjs-pick b { font-size: 12.5px; }
  .pjs-path { display: flex; align-items: center; gap: 6px; padding: 0 10px 8px; } .pjs-path .pjx-path { flex: 1; min-width: 0; } .pjs-path .pj-btn { margin: 0; }
  .pjs-keep { cursor: pointer; }
  .pjs-err { color: #ff9a7a; min-height: 1.2em; }
  .pjo-new { align-self: flex-start; }
  .pjs-list { max-height: 50vh; overflow: auto; }`;
  document.head.appendChild(st);

  Object.assign(X, { newProject, openFolder, addSharedFolder, looks, filesRows, checkFiles });
  window._pjFiles = { looks, filesRows, checkFiles, addSharedFolder, state: F };
})();
