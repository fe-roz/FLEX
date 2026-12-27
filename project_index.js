// project_index.js — "Project index.html", the page FLEX writes at the top of a project folder.
//
// One page anyone with the folder can open in a browser, no FLEX needed: the caves; for each, its leads (open
// first, then closed, with the station and every field) and links to every file tagged to it (the documents'
// originals, by their place in the folder: survey data, sketches, carto, media, library …); documents tagged to
// the project but to no cave; surface leads; and a search box over caves, files and leads. FLEX-made and
// rewritten on every change: change things in FLEX, not in the page.
//
// The page is self-contained (no script, font or picture from anywhere else, nothing sent online) and its
// content depends only on the project's records, so every computer sharing the folder writes the same file.
// Links are relative, so they work from any synced copy of the folder.
'use strict';

const NAME = 'Project index.html';

const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = p => String(p).split('/').map(encodeURIComponent).join('/');
const fieldText = v => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v));

/** What the page shows, from a replayed project P and documents D: plain data (tests read it). */
function model(FL, P, D) {
  const caves = FL.liveCaves(P).filter(c => !c.movedTo);
  const byCave = new Map(caves.map(c => [c.id, { id: c.id, name: c.name || c.id, files: [], noFile: [], leads: [], rigs: [] }]));
  const other = { files: [], noFile: [] };
  const fieldsOf = L => FL.LEAD_FIELDS.filter(f => f.k !== 'status' && fieldText(L.fields[f.k]).trim()).map(f => [f.label, fieldText(L.fields[f.k])]);
  // Documents: each under every cave it (or one of its pages) is tagged to.
  FL.docsOf(D, P).forEach(d => {
    const targets = FL.docTargets(d), cavesOf = new Set();
    const why = new Map();
    targets.forEach(t => {
      const p = FL.parseTarget(t);
      if (!p.cave || !byCave.has(p.cave)) return;
      cavesOf.add(p.cave);
      const w = p.kind === 'station' ? 'station ' + p.name : p.kind === 'survey' ? 'survey ' + p.code : p.kind === 'area' ? 'stations ' + p.spec : '';
      if (w) (why.get(p.cave) || why.set(p.cave, new Set()).get(p.cave)).add(w);
    });
    const item = cid => ({ title: d.title || (d.file && d.file.name) || 'Untitled', kind: (FL.DOC_KIND_LABELS && FL.DOC_KIND_LABELS[d.kind]) || d.kind || '', date: d.date || '',
      path: d.file && d.file.path ? d.file.path : '', about: cid && why.get(cid) ? [...why.get(cid)].sort().join(', ') : '' });
    const put = (box, it) => (it.path ? box.files : box.noFile).push(it);
    if (cavesOf.size) cavesOf.forEach(cid => put(byCave.get(cid), item(cid)));
    else put(other, item(null));
  });
  // Leads: at a cave station → that cave; anything else (a surface point, a dig) → surface leads.
  const surface = [];
  Object.values(P.leads || {}).filter(L => !L.deleted).forEach(L => {
    const p = FL.parseTarget(L.target);
    const it = { where: p.kind === 'station' ? p.name : p.kind === 'feature' ? 'surface point' : '', status: FL.statusLabel ? FL.statusLabel(L.fields.status) : fieldText(L.fields.status),
      open: FL.leadActive(L), fields: fieldsOf(L), updated: (L.updated && L.updated.t) || '' };
    if (p.cave && byCave.has(p.cave)) byCave.get(p.cave).leads.push(it); else surface.push(it);
  });
  FL.liveRigs(P).forEach(R => {
    const p = FL.parseTarget(R.target), c = p.cave && byCave.get(p.cave);
    if (c) c.rigs.push({ where: p.name || '', name: R.fields.where || '', fields: FL.RIG_FIELDS.filter(f => f.k !== 'where' && R.fields[f.k] != null && R.fields[f.k] !== '').map(f => [f.label, String(R.fields[f.k])]) });
  });
  const cmpLead = (a, b) => (b.open - a.open) || String(a.where).localeCompare(String(b.where), undefined, { numeric: true });
  const cmpFile = (a, b) => String(a.path || a.title).localeCompare(String(b.path || b.title), undefined, { numeric: true });
  const list = [...byCave.values()];
  list.forEach(c => { c.leads.sort(cmpLead); c.files.sort(cmpFile); c.noFile.sort(cmpFile); });
  surface.sort(cmpLead); other.files.sort(cmpFile); other.noFile.sort(cmpFile);
  return { name: P.name || '', desc: P.desc || '', caves: list, surface, other };
}

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
/**
 * The page. last: the newest change's time. updated: { at (ISO time), by (the FLEX name of who last changed something on that computer) } — when and for whom it was written,
 * shown at the top (the page is written by the computer that made the change, while FLEX has the project open).
 */
function html(M, last, updated) {
  const fileLi = f => `<li data-s="${escH((f.title + ' ' + f.path + ' ' + f.kind + ' ' + f.about).toLowerCase())}">` +
    (f.path ? `<a href="${escH(href(f.path))}">${escH(f.title)}</a>` : `<span>${escH(f.title)}</span>`) +
    `<small>${escH([f.kind, f.about, f.date].filter(Boolean).join(' · '))}</small>` + (f.path ? `<code>${escH(f.path)}</code>` : '<code>in FLEX only (no file in the folder)</code>') + '</li>';
  const leadLi = L => `<li class="${L.open ? 'open' : 'closed'}" data-s="${escH((L.where + ' ' + L.status + ' ' + L.fields.map(x => x[1]).join(' ')).toLowerCase())}">` +
    `<b>${escH(L.where || 'Lead')}</b> <span class="st">${escH(L.status || '')}</span>` +
    (L.fields.length ? '<dl>' + L.fields.map(([k, v]) => `<dt>${escH(k)}</dt><dd>${escH(v)}</dd>`).join('') + '</dl>' : '') + '</li>';
  const leadsBlock = ls => {
    if (!ls.length) return '<p class="none">No leads.</p>';
    const o = ls.filter(L => L.open), c = ls.filter(L => !L.open);
    return (o.length ? `<h4>Open leads (${o.length})</h4><ul class="leads">${o.map(leadLi).join('')}</ul>` : '<p class="none">No open leads.</p>') +
      (c.length ? `<details><summary>Closed leads (${c.length})</summary><ul class="leads">${c.map(leadLi).join('')}</ul></details>` : '');
  };
  const rigsBlock = rs => (rs.length ? `<h4>Rigging (${rs.length})</h4><ul class="leads">` + rs.map(R => `<li data-s="${escH(('rigging ' + R.name + ' ' + R.where + ' ' + R.fields.map(x => x[1]).join(' ')).toLowerCase())}"><b>${escH(R.name || 'Drop')}</b> ${escH(R.where)}` +
    '<dl>' + R.fields.map(([k, v]) => `<dt>${escH(k)}</dt><dd>${escH(v)}</dd>`).join('') + '</dl></li>').join('') + '</ul>' : '');
  const filesBlock = (fs, nf) => (fs.length ? `<h4>Files (${fs.length})</h4><ul class="files">${fs.map(fileLi).join('')}</ul>` : '<p class="none">No files tagged to it.</p>') +
    (nf.length ? `<details><summary>Kept in FLEX only (${nf.length})</summary><ul class="files">${nf.map(fileLi).join('')}</ul></details>` : '');
  const caveSec = c => {
    const open = c.leads.filter(L => L.open).length;
    return `<section class="cave" data-s="${escH(c.name.toLowerCase())}"><details><summary><span class="cn">${escH(c.name)}</span>` +
      `<span class="cc">${plural(open, 'open lead')} · ${plural(c.files.length, 'file')}</span></summary>` +
      leadsBlock(c.leads) + rigsBlock(c.rigs) + filesBlock(c.files, c.noFile) + '</details></section>';
  };
  const title = M.name ? M.name + ' — project index' : 'Project index';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="FLEX">
<title>${escH(title)}</title>
<style>
:root { color-scheme: light dark; --fg: #1d1f22; --muted: #6b7078; --line: #d9dce1; --bg: #fafafa; --acc: #b5541c; --ok: #2f7d4f; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6e7ea; --muted: #9aa0a8; --line: #33363c; --bg: #16181b; --acc: #ff9a62; --ok: #6fd39a; } }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 900px; padding: 20px 16px 60px; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 15px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 26px 0 8px; } h4 { margin: 12px 0 4px; font-size: 13px; }
.note { color: var(--muted); font-size: 12.5px; margin: 0 0 14px; } .upd { font-size: 12.5px; margin: 0 0 4px; }
#q { width: 100%; padding: 8px 10px; font: inherit; border: 1px solid var(--line); border-radius: 4px; background: transparent; color: inherit; margin: 6px 0 10px; }
section.cave { border-top: 1px solid var(--line); }
section.cave > details > summary { display: flex; justify-content: space-between; gap: 12px; padding: 9px 2px; cursor: pointer; list-style: none; }
section.cave > details > summary::before { content: "▸"; color: var(--muted); margin-right: 6px; }
section.cave > details[open] > summary::before { content: "▾"; }
.cn { font-weight: 600; flex: 1; } .cc { color: var(--muted); font-size: 12.5px; white-space: nowrap; }
section.cave > details > :not(summary) { margin-left: 18px; }
ul { list-style: none; padding: 0; margin: 0; } li { padding: 5px 0; border-bottom: 1px dashed var(--line); }
li small { color: var(--muted); margin-left: 8px; } li code { display: block; color: var(--muted); font-size: 11.5px; word-break: break-all; }
a { color: var(--acc); }
.leads .st { font-size: 11.5px; padding: 0 6px; border: 1px solid currentColor; border-radius: 8px; margin-left: 6px; }
.leads li.open .st { color: var(--ok); } .leads li.closed { color: var(--muted); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 1px 10px; margin: 4px 0 0; font-size: 12.5px; } dt { color: var(--muted); } dd { margin: 0; }
details > summary { cursor: pointer; } .none { color: var(--muted); font-size: 12.5px; margin: 6px 0; }
.hide { display: none !important; }
</style></head><body>
<h1>${escH(M.name || 'Project')}</h1>
${M.desc ? `<p>${escH(M.desc)}</p>` : ''}
${updated ? `<p class="upd">Last updated ${escH(String(updated.at).slice(0, 16).replace('T', ' '))} UTC by FLEX${updated.by ? ' for ' + escH(updated.by) : ''}${last ? ' · last change in the project ' + escH(String(last).slice(0, 10)) : ''}</p>` : ''}
<p class="note">Made by FLEX and rewritten when the project changes on a computer that has it open in FLEX. Change things in FLEX, not here. Links open files in this folder; they work from a synced copy of the folder (Google Drive for desktop, Dropbox …), not on the Drive website.</p>
<input id="q" type="search" placeholder="Search caves, files and leads" autocomplete="off">
<h2>Caves (${M.caves.length})</h2>
${M.caves.length ? M.caves.map(caveSec).join('\n') : '<p class="none">No caves in this project yet.</p>'}
${M.surface.length ? `<h2>Surface leads (${M.surface.length})</h2><section class="cave" data-s="surface leads"><details open><summary><span class="cn">Not at a cave station</span></summary>${leadsBlock(M.surface)}</details></section>` : ''}
${M.other.files.length || M.other.noFile.length ? `<h2>Project files not tagged to a cave</h2><section class="cave" data-s="project files"><details><summary><span class="cn">Project</span><span class="cc">${plural(M.other.files.length, 'file')}</span></summary>${filesBlock(M.other.files, M.other.noFile)}</details></section>` : ''}
<script>
(function () {
  var q = document.getElementById('q');
  q.addEventListener('input', function () {
    var t = q.value.trim().toLowerCase();
    document.querySelectorAll('section.cave').forEach(function (s) {
      var hitName = !t || (s.getAttribute('data-s') || '').indexOf(t) >= 0, any = false;
      s.querySelectorAll('li[data-s]').forEach(function (li) { var on = !t || hitName || li.getAttribute('data-s').indexOf(t) >= 0; li.classList.toggle('hide', !on); if (on && t) any = true; });
      s.classList.toggle('hide', !!t && !hitName && !any);
      var d = s.querySelector('details'); if (t && (any || hitName)) { d.open = true; s.querySelectorAll('details').forEach(function (x) { if (any) x.open = true; }); }
    });
  });
})();
</script>
</body></html>
`;
}

// ── Inventory/<name>.csv: each inventory of the project as a readable list ────────────────────────────────────
// One CSV per inventory (cache): what it is and where, then its contents (item, quantity, when first left, last
// changed, last checked), then its dated log, or its simple list. The first line marks it as FLEX-made, with the
// inventory's id, so FLEX can find its own files again (a renamed or removed inventory's old file is taken away;
// any other file in Inventory/ is never touched).
const INV_MARK = 'Made by FLEX from the project; change it in FLEX';
const csvCell = v => { const t = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v); return /[",\r\n]/.test(t) || /^[=+\-@]/.test(t) ? '"' + (/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""') + '"' : t; };
const csvRow = a => a.map(csvCell).join(',');
function invWhere(FL, P, target) {
  const t = FL.parseTarget(target);
  if (t.kind === 'station') { const c = P.caves && P.caves[t.cave]; return (c && c.name ? c.name : 'a cave') + ', station ' + t.name; }
  if (t.kind === 'cave') { const c = P.caves && P.caves[t.cave]; return c && c.name ? c.name : 'a cave'; }
  if (t.kind === 'feature') { const f = P.features && P.features[t.feature]; return (f && f.name ? f.name : 'a surface point') + ' (surface)'; }
  if (t.kind === 'place') return (t.place || 'somewhere') + ' (off the map)';
  return '';
}
// Photos of a dated log go beside the lists, in Inventory/<list name> photos/, one file per photo named by its entry's
// date and the start of its fingerprint ("2026-02-01 1a2b3c4d5e.jpg"): the name says which entry it is from, and FLEX
// knows its own copies by it (a file is FLEX's only when its content still has that fingerprint).
const PHOTO_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const PHOTO_RE = /^(\d{4}-\d{2}-\d{2}|undated) ([0-9a-f]{10})\.(jpg|jpeg|png|webp)$/;
const photoDirOf = csvName => String(csvName).replace(/\.csv$/i, '') + ' photos';
const photoFile = (p, date) => `${/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : 'undated'} ${p.h.slice(0, 10)}.${p.ext}`;
/** The photos of an inventory's log: [{ h, ext, file }], each photo once (its first entry's date). */
function inventoryPhotos(inv) {
  const seen = new Set(), out = [];
  (inv.mode === 'list' ? [] : inv.log || []).forEach(e => (e.photos || []).forEach(p => {
    if (!p || !/^[0-9a-f]{64}$/.test(String(p.h || '')) || !PHOTO_EXTS.has(String(p.ext || '').toLowerCase()) || seen.has(p.h)) return;
    seen.add(p.h);
    const q = { h: p.h, ext: String(p.ext).toLowerCase() };
    out.push(Object.assign(q, { file: photoFile(q, e.date) }));
  }));
  return out;
}
function inventoryCsv(FL, P, inv, photoDir) {
  const L = [csvRow([INV_MARK, 'inv:' + inv.id]), csvRow(['Inventory', inv.name || 'Inventory']), csvRow(['At', invWhere(FL, P, inv.target)])];
  if (inv.desc) L.push(csvRow(['Description', inv.desc]));
  L.push(csvRow(['Kept as', inv.mode === 'list' ? 'a simple list' : 'a dated log']));
  if (inv.mode === 'list') {
    L.push('', csvRow(['List']));
    String(inv.list || '').split('\n').map(x => x.trim()).filter(Boolean).forEach(x => L.push(csvRow([x])));
  } else {
    if (FL.inGear(P, inv)) L.push('', csvRow(['Contents', 'in the project’s Inventory spreadsheet']));          // its counts are kept there; the log and its photos here
    else {
      L.push(csvRow(['Last checked', inv.checked || 'never']), '', csvRow(['Contents']), csvRow(['Item', 'Quantity', 'First left', 'Last changed', 'Last checked']));
      (inv.contents || []).forEach(c => L.push(csvRow([c.name, c.qty, c.first || '', c.changed || '', c.checked || ''])));
    }
    const ph = new Map(inventoryPhotos(inv).map(p => [p.h, p.file]));
    L.push('', csvRow(['Log']), csvRow(['Date', 'By', 'What', 'Items', 'Note', photoDir ? `Photos (in "${photoDir}")` : 'Photos']));
    (inv.log || []).forEach(e => L.push(csvRow([e.date, e.by || (e.created && e.created.who) || '', e.action + (e.all ? ' (all)' : ''),
      (e.items || []).map(i => (i.qty !== 1 ? i.qty + ' × ' : '') + i.name).join('; '), e.text || '',
      photoDir ? (e.photos || []).map(p => ph.get(p.h)).filter(Boolean).join('; ') : ((e.photos || []).length || '')])));
  }
  return L.join('\r\n') + '\r\n';
}
/** The files FLEX should have in Inventory/: [{ id, name (file name), text, photoDir, photos }], names made unique in id order. */
function inventoryFiles(FL, P, safeName) {
  const invs = FL.liveInventories(P).slice().sort((a, b) => (a.id < b.id ? -1 : 1));
  const used = new Set(), out = [];
  invs.forEach(inv => {
    const base = safeName(inv.name || 'Inventory');
    let n = base + '.csv', k = 2;
    while (used.has(n.toLowerCase())) n = `${base} (${k++}).csv`;
    used.add(n.toLowerCase());
    const photos = inventoryPhotos(inv), photoDir = photos.length ? photoDirOf(n) : null;
    out.push({ id: inv.id, name: n, text: inventoryCsv(FL, P, inv, photoDir), photoDir, photos });
  });
  return out;
}
const invMarkOf = text => { const m = /^Made by FLEX from the project; change it in FLEX,inv:([A-Za-z0-9_-]+)\r?\n/.exec(text || ''); return m ? m[1] : null; };

module.exports = { NAME, model, html, inventoryCsv, inventoryFiles, inventoryPhotos, invMarkOf, INV_MARK, PHOTO_RE, photoDirOf };
