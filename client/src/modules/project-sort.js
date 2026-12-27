// FLEX project (new files in the project's Inbox: what each looks to be, and where it would go).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// Nothing moves until a person presses OK (or Choose…, to say something else). The guess is flexlib suggestFile's, from the name,
// its ending and the caves, surveys and stations the project has. Then the server moves it (library.js fileIn) and it is a document
// of the project, with its pages when they are pictures or a PDF; with a list of files it gets its line there (project-filelist.js).
// What sits in a folder inside the Inbox goes together. A phone's sync file is not for here: it comes in by itself (project-inbox.js).
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, FL, btn, toast, ensureAuthor, targetLabel, filesToPages } = X;
  const PAGES = /\.(jpe?g|png|webp|gif|bmp|tiff?|pdf)$/i, MOST = 100, BIG = 100 << 20;
  const busy = new Set();

  /** The Inbox, one entry a file or a folder in it: { p, name, inside: a folder's files, or null }. files: the project's tree. */
  function units(files) {
    const by = new Map();
    (files || []).forEach(f => {
      const m = /^(Inbox|To sort)\/([^/]+)(\/.+)?$/.exec(f.p);
      if (!m || /^FLEX-sync-[^/]*\.zip$/i.test(m[2])) return;
      const p = m[1] + '/' + m[2], u = by.get(p) || { p, name: m[2], inside: m[3] ? [] : null, sizes: {} };
      if (u.inside) u.inside.push(f.p);
      u.sizes[f.p] = f.s; by.set(p, u);
    });
    return [...by.values()];
  }
  const suggest = (u, dirs) => FL.suggestFile(u.name, { names: X.fileNames(), dirs, inside: u.inside });
  const kindName = s => FL.DOC_KIND_LABELS[s.kind] || s.kind;
  const about = s => s.tags.filter(t => t !== FL.T.project(pj.pid)).map(targetLabel).join(', ');

  async function fileIt(u, s) {
    if (busy.has(u.p) || pj.readonly || !(await ensureAuthor())) return false;
    const pid = pj.pid, q = 'project=' + encodeURIComponent(pid);
    busy.add(u.p); redraw();
    try {
      let pages = [], left = 0;
      const pics = (u.inside || [u.p]).filter(p => PAGES.test(p) && u.sizes[p] < BIG).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (!/^(Survey data|GIS|Working carto)$/.test(s.kind)) for (const [i, p] of pics.entries()) {
        if (pages.length >= MOST && u.inside) { left = pics.length - i; break; }
        toast(pics.length > 1 ? `Reading ${i + 1} of ${pics.length}…` : 'Reading ' + u.name);
        const r = await fetch(`/api/lib/file?${q}&path=${encodeURIComponent(p)}`);
        if (r.ok) pages = pages.concat((await filesToPages([new File([await r.blob()], p.split('/').pop())])).pages);
      }
      const r = await fetch('/api/lib/file-in?' + q, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: u.p, to: s.to, who: X.who(), doc: { title: s.title, kind: s.kind, date: s.date, tags: s.tags, pages } }) });
      const o = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(o.error || 'FLEX’s server did not answer');
      if (pj.pid === pid) await X.reload();
      toast(`Moved to ${s.to}` + (left ? `. FLEX shows its first ${MOST} pages; the other ${left} pictures are in the folder` : ''));
      return true;
    } catch (e) { toast(`“${u.name}” was not filed: ${e.message}`); return false; }
    finally { busy.delete(u.p); fresh(); }
  }
  const redraw = () => { S.n++; X.render(); };
  const S = { n: 0 };
  /** The folder has changed: read it again. */
  function fresh() { S.n++; if (window._pjxState && window._pjxState.tree) window._pjxState.tree.at = 0; if (window._pjDocs) window._pjDocs.load(true); X.render(); }

  /** Say it yourself: the kind, the tags and the folder. */
  async function choose(u, s, dirs) {
    let say = '';
    for (;;) {
      const extra = el('div', 'pj-form'), f = el('input', 'pj-input'), l = el('datalist'); l.id = 'pj-sort-dirs'; f.setAttribute('list', l.id); f.value = s.to; f.placeholder = 'Pick a folder, or type a new one'; f.dataset.f = 'sortto'; f.setAttribute('aria-label', 'Folder');
      dirs.filter(d => !/^(Inbox|To sort|FLEX)(\/|$)/.test(d)).forEach(d => { const o = el('option'); o.value = d; l.appendChild(o); });
      const d = el('input', 'pj-input'); d.value = s.date; d.placeholder = '2026-08-22, 1994, 1970s…'; d.dataset.f = 'sortdate'; d.setAttribute('aria-label', 'Date');
      extra.append(el('div', 'pj-f-l', 'Goes in'), f, l, el('div', 'pj-f-l', 'Date'), d);
      if (say) { const e = el('div', 'pjs-err', say); e.setAttribute('role', 'alert'); extra.appendChild(e); }
      const r = await X.askNewDoc({ names: [u.name], kind: s.kind, tags: s.tags, extra, title: 'File “' + u.name + '”', ok: 'File it' });
      if (!r) return;
      s = Object.assign({}, s, { to: f.value.trim().replace(/^\/+|\/+$/g, ''), date: d.value.trim(), kind: r.kind, tags: r.tags });
      if (s.to) { await fileIt(u, s); return; }
      say = 'Say which folder it goes in.';
    }
  }
  /** One of them in a list. */
  function rowEl(u, dirs) {
    const s = suggest(u, dirs), r = el('div', 'pj-item pjs-in'); r.dataset.inbox = u.p;
    r.appendChild(el('div', 'pj-item-t', [u.inside ? 'folder' : 'doc', u.name + (u.inside ? ` (${u.inside.length} file${u.inside.length === 1 ? '' : 's'})` : '')]));
    r.appendChild(el('div', 'pj-sub', s.to ? `${kindName(s)}${about(s) ? ' of ' + about(s) : ''}${s.date ? ', ' + s.date : ''}. Put it in ${s.to}?` : 'FLEX can’t tell where this goes.'));
    if (pj.readonly) return r;
    const b = el('div', 'pj-row');
    if (busy.has(u.p)) { b.appendChild(el('span', 'pj-sub', 'filing…')); r.appendChild(b); return r; }
    if (s.to) { const ok = btn('OK', () => fileIt(u, s), 'small primary'); ok.setAttribute('aria-label', `OK: put ${u.name} in ${s.to}`); b.appendChild(ok); }
    b.appendChild(btn('Choose…', () => choose(u, s, dirs), 'small'));
    r.appendChild(b);
    return r;
  }
  /** The Inbox as rows with their answers. most: how many to show before "more". */
  function listInto(box, files, dirs, most = 6) {
    const all = units(files);
    all.slice(0, most).forEach(u => box.appendChild(rowEl(u, dirs)));
    if (all.length > most) { const m = btn(`${all.length - most} more…`, () => { all.slice(most).forEach(u => box.insertBefore(rowEl(u, dirs), m)); m.remove(); }, 'link'); box.appendChild(m); }
  }
  /** At the top of 📄 Docs, when there is something in it (docs-panel.js has read the folder). */
  function paneSection(root, section) {
    const D = window._pjDocsState, all = pj.pid && !pj.at && D && D.pid === pj.pid ? units(D.tree) : [];
    if (all.length) section(root, `Inbox: ${all.length} new`, true, b => { const l = el('div', 'pj-list'); listInto(l, D.tree, D.dirs || [], 10); b.appendChild(l); });
  }
  /** What the rows depend on, for a caller that only redraws on a change. */
  let was = null, k = 0;
  const sig = () => { const N = X.fileNames(); if (N !== was) { was = N; k++; } return k + '|' + S.n + '|' + !!pj.readonly; };
  const st = document.createElement('style');
  st.textContent = '.pjs-in { cursor: default; } .pjs-in .pj-item-t { overflow-wrap: anywhere; }';
  document.head.appendChild(st);
  X.inboxPane = paneSection;
  window._pjSort = { units, suggest, listInto, sig, fileIt, choose };
})();
