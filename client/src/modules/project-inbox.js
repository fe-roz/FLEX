// FLEX project (the project's Inbox: a phone's file dropped there comes in by itself).
// Part of project.js, split into classic scripts that load in order (index.html);
// they share their functions through window._pjParts until project.js has loaded.
//
// On the phone: ⇄ Project & sync → Make sync file, shared to the project's Inbox folder (Google Drive). While the project
// is open FLEX looks there, brings in what is new (the same as importing the file by hand: only ever adds to the log, each
// change once) and puts the file away in .flex/made/Phone files/. New leads then go on to the spreadsheet (project-sheet.js).
// A file of another project, or one that can't be read, stays where it is; 📁 Project › Files and index says so.
(function () {
  'use strict';
  const X = window._pjParts;
  if (!X) return;                          // project-ui-kit.js found no flexlib.js
  const { el, pj, btn, toast } = X;
  const EVERY = +window.FLEX_INBOX_MS || 20000;
  const S = { pid: null, t: 0, busy: false, seen: new Map(), said: new Map() };      // path → how it looked last time · what is wrong with it
  const lib = async (rest, body) => {
    const r = await fetch('/api/lib/' + rest + (rest.includes('?') ? '&' : '?') + 'project=' + encodeURIComponent(S.pid), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || 'FLEX’s server did not answer');
    return r;
  };
  const bytes = async p => new File([await (await lib('file?path=' + encodeURIComponent(p))).blob()], p.split('/').pop());
  const done = p => lib('phone-file-done', { path: p });

  async function look() {
    const pid = pj.pid;
    if (S.pid !== pid) { S.pid = pid; S.seen.clear(); S.said.clear(); }
    S.t = Date.now();
    const { files } = await (await lib('phone-files')).json();
    [...S.said.keys()].forEach(p => { if (!files.some(f => f.p === p)) S.said.delete(p); });
    for (const f of files) {
      const sig = f.s + '|' + f.m, was = S.seen.get(f.p);
      if (was === sig + '|read') continue;                    // looked at already, and still the same file
      S.seen.set(f.p, sig);
      if (was !== sig) continue;                              // new, or still being written (a synced folder): the next time
      const file = await bytes(f.p);
      if (pj.pid !== pid || pj.readonly) return;
      S.seen.set(f.p, sig + '|read');
      try {
        const { man } = await X.openSync(file), to = man.project || {};
        if (to.id !== pid) { S.said.set(f.p, { other: to.name || 'another project' }); continue; }
        const r = await X.importSync(file, true);
        await done(f.p);
        S.said.delete(f.p);
        toast(`From ${(man.from && man.from.who) || 'a phone'}: ` + (r.added || r.pages ? `${r.added} change${r.added === 1 ? '' : 's'}` + (r.pages ? `, ${r.pages} page${r.pages === 1 ? '' : 's'}` : '') : 'nothing new'));
      } catch (e) { S.said.set(f.p, { error: e.message || String(e) }); console.warn('[inbox]', f.p, e); }
      if (pj.pid !== pid) return;
    }
  }
  setInterval(async () => {
    if (S.busy || !pj.ready || !pj.pid || pj.at || pj.readonly || document.hidden || (S.pid === pj.pid && Date.now() - S.t < EVERY)) return;
    S.busy = true;
    try { await look(); } catch (e) { S.t = Date.now(); console.warn('[inbox]', e.message); } finally { S.busy = false; }
  }, Math.min(2000, EVERY));

  /** For the Inbox list (projects-panel.js): what to say under a phone's file, or null. */
  function says(p) {
    if (!/^(Inbox|To sort)\/FLEX-sync-[^/]*\.zip$/i.test(p) || S.pid !== pj.pid) return null;
    const w = S.said.get(p), d = el('div', 'pj-sub');
    if (!w) { d.textContent = pj.readonly ? 'a phone’s file' : 'a phone’s file: FLEX brings it in by itself'; return d; }
    d.append(w.other ? `a phone’s file for “${w.other}”, not this project ` : `couldn’t be read: ${w.error} `);
    if (w.other) d.append(btn('Bring it in there', async () => {
      try { const r = await X.importSync(await bytes(p), true); await done(p); S.said.delete(p); toast(`${r.added} change${r.added === 1 ? '' : 's'} went into “${w.other}”`); } catch (e) { toast(e.message); }
    }, 'small'));
    return d;
  }
  const sig = () => JSON.stringify([...S.said]);
  Object.assign(X, { inboxSays: says });
  window._pjInbox = { says, sig, look, state: S };
})();
