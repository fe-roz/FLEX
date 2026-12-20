// docs-panel.js — 📄 Docs: the open project's folder as it is on disk.
//
// Every file under the project folder but .flex (/api/lib/tree), as folders
// with counts. A file FLEX knows as a document (its original, doc.file)
// opens in the document viewer; a photo or video file in FLEX's viewer too
// (closing it stops the video); any other file opens in a new tab
// (/api/lib/file, read only). "Inbox" (an older project's "To sort") is
// flagged when it has files. Every file and folder has Move… (on hover): the
// server moves it and keeps documents and Compass projects pointing at it.
// The documents list (inbox, tags, ＋ Add files) follows below (project.js).
(function () {
  'use strict';
  const A = window._pjApi;
  if (!A) return;
  const { pj, FL, el, btn, esc } = A;
  const S = { pid: null, tree: null, folder: null, open: new Set(['']), loading: false, at: 0, q: '' };
  window._pjDocsState = S;                               // tests

  async function load(force) {
    if (!pj.pid) return;
    if (S.loading || (!force && S.pid === pj.pid && S.tree && Date.now() - S.at < 15000)) return;
    S.loading = true;
    try {
      const r = await fetch('/api/lib/tree?project=' + encodeURIComponent(pj.pid));
      const o = r.ok ? await r.json() : { folder: null, files: [] };
      if (S.pid !== pj.pid) S.open = new Set(['']);
      S.pid = pj.pid; S.folder = o.folder; S.tree = o.files || []; S.dirs = o.dirs || []; S.layout = o.layout || []; S.at = Date.now();
    } catch (e) { console.warn('[docs]', e); }
    finally { S.loading = false; }
    A.render();
  }
  const VIDEO = /^(mp4|m4v|mov|webm|mkv|avi)$/, PHOTO = /^(jpe?g|png|webp|gif|heic)$/;
  const ext = n => (n.split('.').pop() || '').toLowerCase();
  const icon = n => { const x = ext(n);
    return VIDEO.test(x) ? '🎞' : /^(jpe?g|png|webp|gif|tiff?)$/.test(x) ? '🖼' : x === 'pdf' ? '📄' : /^(plt|dat|svx|mak|th|tro)$/.test(x) ? '🕳' : /^(kml|kmz|gpx|geojson|json)$/.test(x) ? '🗺' : /^(txt|md|csv|docx?|odt|rtf)$/.test(x) ? '📝' : '•'; };
  const size = b => (b > 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : b > 1024 ? Math.round(b / 1024) + ' kB' : b + ' B');

  function build(files, dirs) {
    const root = { name: '', path: '', dirs: new Map(), files: [], n: 0 };
    (dirs || []).forEach(p => {                          // empty folders too (the layout's)
      const parts = p.split('/'); let d = root;
      parts.forEach((x, i) => { if (!d.dirs.has(x)) d.dirs.set(x, { name: x, path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [], n: 0 }); d = d.dirs.get(x); });
    });
    files.forEach(f => {
      const parts = f.p.split('/');
      let d = root; d.n++;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts.slice(0, i + 1).join('/');
        if (!d.dirs.has(parts[i])) d.dirs.set(parts[i], { name: parts[i], path: p, dirs: new Map(), files: [], n: 0 });
        d = d.dirs.get(parts[i]); d.n++;
      }
      d.files.push(f);
    });
    return root;
  }
  function docsByPath() {
    const m = new Map();
    if (pj.D && pj.P) FL.docsOf(pj.D, pj.P).forEach(d => { if (d.file && d.file.path) m.set(d.file.path, d); });
    return m;
  }
  function open(f) {
    const d = docsByPath().get(f.p);
    if (d && A.docOpen) { A.docOpen(d.id); return; }
    // Photos and videos open in FLEX's viewer, where closing stops a video (in a tab of its own it plays on).
    const x = ext(f.p);
    if ((VIDEO.test(x) || PHOTO.test(x)) && A.fileOpen) { A.fileOpen(f.p); return; }
    window.open('/api/lib/file?project=' + encodeURIComponent(pj.pid) + '&path=' + encodeURIComponent(f.p), '_blank', 'noopener');
  }

  function tree(root, section) {
    if (!pj.pid) return;
    if (S.pid !== pj.pid || !S.tree) load(true);
    section(root, 'Project folder', true, b => {
      if (S.pid !== pj.pid || !S.tree) { b.appendChild(el('div', 'pj-sub', 'Reading the folder…')); return; }
      if (!S.folder) { b.appendChild(el('div', 'pj-note', 'This project has no folder of its own yet (it is still in the old library).')); return; }
      const top = el('div', 'pj-row');
      const path = el('span', 'pjd-path', S.folder);
      path.title = 'Click to copy the path';
      path.addEventListener('click', () => { try { navigator.clipboard.writeText(S.folder); A.toast('Folder path copied'); } catch (_) {} });
      top.appendChild(path);
      top.appendChild(btn('⟳', () => load(true), 'small'));
      b.appendChild(top);
      const find = el('input', 'pj-input pjd-find'); find.placeholder = 'Find a file…'; find.value = S.q;
      find.addEventListener('input', () => { S.q = find.value; paint(); });
      b.appendChild(find);
      const list = el('div', 'pjd-tree');
      b.appendChild(list);
      const docs = docsByPath();
      const row = (f, depth) => {
        const name = f.p.split('/').pop();
        const r = el('div', 'pjd-file');
        r.style.paddingLeft = (6 + depth * 14) + 'px';
        const d = docs.get(f.p);
        r.innerHTML = `<span>${icon(name)}</span><span class="pjd-n" title="${esc(f.p)}">${esc(name)}${d ? ' <span class="pjd-doc" title="A document in FLEX: opens with its pages and tags">doc</span>' : ''}</span><span class="pj-sub">${size(f.s)}</span>`;
        r.addEventListener('click', () => open(f));
        r.appendChild(moveBtn(f.p, false));
        return r;
      };
      function paint() {
        list.textContent = '';
        const files = S.q ? S.tree.filter(f => f.p.toLowerCase().includes(S.q.toLowerCase())) : S.tree;
        if (S.q) { files.slice(0, 300).forEach(f => list.appendChild(row(f, 0))); if (!files.length) list.appendChild(el('div', 'pj-sub', 'No file matches.')); return; }
        const T = build(files, S.dirs);
        const dir = (d, depth) => {
          const inbox = x => !depth && (x.name === 'Inbox' || x.name === 'To sort');
          const ds = [...d.dirs.values()].sort((a, c) => inbox(a) - inbox(c) || a.name.localeCompare(c.name, undefined, { numeric: true }));
          ds.forEach(x => {
            const isOpen = S.open.has(x.path);
            const r = el('div', 'pjd-dir' + (inbox(x) && x.n ? ' pjd-sort' : ''));
            r.style.paddingLeft = (2 + depth * 14) + 'px';
            r.innerHTML = `<span>${isOpen ? '▾' : '▸'}</span><span>${inbox(x) ? '📥' : '📁'} ${esc(x.name)}</span><span class="pj-sub">${x.n}</span>`;
            r.addEventListener('click', () => { if (isOpen) S.open.delete(x.path); else S.open.add(x.path); paint(); });
            if (!(depth === 0 && (S.layout || []).includes(x.name))) r.appendChild(moveBtn(x.path, true));     // the layout's own folders stay put
            list.appendChild(r);
            if (isOpen) dir(x, depth + 1);
          });
          d.files.sort((a, c) => a.p.localeCompare(c.p, undefined, { numeric: true })).slice(0, 500).forEach(f => list.appendChild(row(f, depth)));
        };
        if (!S.tree.length && !(S.dirs || []).length) { list.appendChild(el('div', 'pj-note', 'The folder is empty.')); return; }
        dir(T, 0);
      }
      paint();
      const nPh = S.tree.filter(f => PHOTO.test(ext(f.p))).length, nVi = S.tree.filter(f => VIDEO.test(ext(f.p))).length;
      b.appendChild(el('div', 'pj-note', `${S.tree.length} file${S.tree.length === 1 ? '' : 's'} (🖼 ${nPh} photo${nPh === 1 ? '' : 's'}, 🎞 ${nVi} video${nVi === 1 ? '' : 's'}). A file lives in one folder; what it is about shows in the documents below (tags). Files open read only.`));
    });
  }

  // ── Move… ──────────────────────────────────────────────────────────────────
  function moveBtn(p, isDir) {
    const b = el('button', 'pjd-mv', 'Move…');
    b.type = 'button'; b.title = 'Move ' + (isDir ? 'this folder' : 'this file') + ' to another folder of the project (documents and Compass projects follow)';
    b.addEventListener('click', e => { e.stopPropagation(); move(p, isDir); });
    return b;
  }
  /** Pick a folder of the project and move the file or folder there. */
  async function move(p, isDir) {
    if (pj.readonly) { A.toast('This project is read-only now'); return; }
    if (!(await A.ensureAuthor())) return;
    const name = p.split('/').pop(), here = p.split('/').slice(0, -1).join('/');
    const all = [...new Set([''].concat(S.layout || [], S.dirs || []))]
      .filter(d => !(isDir && (d === p || d.startsWith(p + '/'))))
      .sort((a, b) => { if (!a || !b) return !a ? -1 : 1; const la = (S.layout || []).indexOf(a.split('/')[0]), lb = (S.layout || []).indexOf(b.split('/')[0]);
        return (la < 0) - (lb < 0) || (la - lb) || a.localeCompare(b, undefined, { numeric: true }); });
    let pick = null;
    const body = el('div', 'pjd-mvbox');
    const find = el('input', 'pj-input'); find.placeholder = 'Find a folder…';
    const list = el('div', 'pjd-mvlist');
    const nf = A.btn('＋ New folder here…', async () => {
      const r = await A.dialog({ title: 'New folder', text: 'Inside ' + (pick == null || pick === '' ? 'the top of the project' : pick), input: { value: '', placeholder: 'Folder name' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Make it', value: 'ok', primary: true }] });
      if (!r || !String(r.value || '').trim()) return;
      try { const o = await A.post('mkdir?project=' + encodeURIComponent(pj.pid), { path: (pick ? pick + '/' : '') + r.value.trim() }); all.push(o.path); pick = o.path; paint(); }
      catch (e) { A.toast('Could not make it: ' + e.message); }
    }, 'small');
    body.append(find, list, nf);
    function paint() {
      list.textContent = '';
      const q = find.value.trim().toLowerCase();
      all.filter(d => !q || d.toLowerCase().includes(q)).slice(0, 400).forEach(d => {
        const r = el('button', 'pjd-mvdir' + (d === pick ? ' on' : '') + (d === here ? ' here' : ''));
        r.type = 'button';
        r.style.paddingLeft = (6 + (d ? d.split('/').length - 1 : 0) * 12) + 'px';
        r.textContent = (d ? '📁 ' + (q ? d : d.split('/').pop()) : '⌂ (top of the project)') + (d === here ? '  · here now' : '');
        r.title = d || 'the top of the project';
        r.addEventListener('click', () => { pick = d; paint(); });
        list.appendChild(r);
      });
    }
    find.addEventListener('input', paint);
    paint();
    const r = await A.dialog({ title: `Move “${name}”`, text: 'Pick its new folder. Documents keep their pages and tags, and Compass projects that name a moved survey file are updated.', body,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Move', value: 'ok', primary: true }] });
    if (!r || pick == null) return;
    let o;
    try { o = await A.post('move?project=' + encodeURIComponent(pj.pid), { from: p, to: pick, who: A.who() }); }
    catch (e) { A.toast('Could not move it: ' + e.message); return; }
    if (o.same) return;
    const bits = [`Moved to ${pick || 'the top'}`];
    if (isDir) bits.push(`${o.moved.length} file${o.moved.length === 1 ? '' : 's'}`);
    if (o.docs) bits.push(`${o.docs} document${o.docs === 1 ? '' : 's'} followed`);
    const nc = (o.compass || []).filter(c => c.names).length;
    if (nc) bits.push(`${nc} Compass project${nc === 1 ? '' : 's'} updated`);
    const bad = (o.compass || []).filter(c => c.error);
    if (bad.length) bits.push(`could not update ${bad.map(c => c.file).join(', ')}`);
    A.toast(bits.join(' · '));
    if (pick) { const ps = pick.split('/'); for (let i = 1; i <= ps.length; i++) S.open.add(ps.slice(0, i).join('/')); }
    await load(true);
    if (o.docs && A.reload) await A.reload();
  }

  const st = document.createElement('style');
  st.textContent = `
  .pj-side { width: 440px; max-width: 100%; }
  .pjd-path { font: 10px ui-monospace, Consolas, monospace; color: rgba(255,255,255,.5); word-break: break-all; cursor: copy; flex: 1; }
  .pjd-find { margin: 4px 0; }
  .pjd-tree { max-height: 46vh; overflow-y: auto; border: 1px solid rgba(255,255,255,.08); border-radius: 6px; padding: 3px 0; }
  .pjd-dir, .pjd-file { display: grid; grid-template-columns: 14px 1fr auto; gap: 6px; align-items: center; padding: 2px 8px 2px 6px; cursor: pointer; font-size: 11.5px; }
  .pjd-dir, .pjd-file { color: #e8ece9; }
  .pjd-dir { font-weight: 600; }
  .pjd-dir:hover, .pjd-file:hover { background: rgba(255,255,255,.07); }
  .pjd-sort { color: #f2c24e; }
  .pjd-n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pjd-dir, .pjd-file { grid-template-columns: 14px 1fr auto auto; }
  .pjd-mv { visibility: hidden; font: inherit; font-size: 10px; padding: 0 6px; border-radius: 4px; cursor: pointer; color: #e8e8ee; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.2); }
  .pjd-dir:hover .pjd-mv, .pjd-file:hover .pjd-mv, .pjd-mv:focus { visibility: visible; }
  .pjd-mvbox { display: flex; flex-direction: column; gap: 6px; }
  .pjd-mvlist { display: flex; flex-direction: column; max-height: 300px; overflow: auto; border: 1px solid rgba(255,255,255,.12); border-radius: 6px; padding: 3px; }
  .pjd-mvdir { text-align: left; font: inherit; font-size: 12px; color: #e8e8ee; background: none; border: none; border-radius: 4px; padding: 4px 8px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pjd-mvdir:hover { background: rgba(255,255,255,.08); }
  .pjd-mvdir.on { background: rgba(33,150,243,.35); }
  .pjd-mvdir.here { color: rgba(255,255,255,.55); }
  .pjd-doc { font-size: 9px; color: #6fd39a; border: 1px solid rgba(111,211,154,.5); border-radius: 6px; padding: 0 4px; margin-left: 3px; }`;
  document.head.appendChild(st);

  window._pjDocs = { tree, load, move };
})();
