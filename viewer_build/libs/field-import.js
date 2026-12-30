/* FLEX Field: import a survey file from another program (TopoDroid, SexyTopo, Therion, Survex, Compass, a
 * CSV of shots) as a field survey, tied to the station you selected.
 *
 * The way in is the same as a typed survey: select a station, ✎ Edit → 📐 Survey from here → ⤓ Import a
 * file. There is no other Import button. A file shared to FLEX Field from another app (TopoDroid's Share)
 * waits in the app until then and is offered first. Steps, one dialog each, all offline:
 *   1. the shared file, or pick one; it is read by libs/survey-formats.js (SurveyFormats);
 *   2. which survey of the file (when it holds several, or all of them);
 *   3. which station of the file is the one you selected (the file's first station is suggested), and the
 *      length unit when the file does not say;
 *   4. stations of the file whose names the cave already has: tick the ones that are the same station (extra
 *      ties); the others, and every other name of the file, get a prefix you choose, so no name is taken
 *      twice. Only asked when names clash;
 *   5. a summary (shots, splays, length, date, team, declination and where it comes from, what was not read),
 *      then Import: one survey.add per survey, shots and splays inside it, so one undo takes it all back.
 * After the import the survey panel opens; a closure (a shot ending on a station the map already has) that
 * is off by more than 1 m is said at once, since it points at a wrong tie or declination.
 *
 * Survey fields this adds (the project log, shared with FLEX; readers that don't know them ignore them):
 *   splays  [{ id, from, len, az, inc, note, srcLine }]   drawn only when "Splays" is on (off by default)
 *   team    'Ana, Bo'
 *   source  { file, format, survey, imported, text? }    the original file (its text, up to 256 KB, on the
 *                                                         first survey of a file), so nothing of it is lost
 *   shots[].flags 'dup' | 'surface'   not counted in the survey's length
 *   shots[].srcLine  the shot's line in the file
 *
 * Battery: the file is read once, when you import (well under a second for a survey); nothing runs in the
 * background, no GPS, no network. The map is redrawn once, after the import.
 *
 * Loaded by viewer.html before its own script. What it calls from the page (ffDialog, ffChoose, ffRecord,
 * ffUid, ffNameWhere, ffNameNear, ffOpenPanel, ffBuiltInfo, ffState, el, showToast, U, FF_FT …) is looked
 * up when it runs.
 */
(function () {
  'use strict';
  const SF = window.SurveyFormats;
  const MAX_BYTES = 5 * 1024 * 1024, KEEP_TEXT = 256 * 1024;

  const css = document.createElement('style');
  css.textContent = `
    .fi-form { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
    .fi-form select, .fi-form input[type=text] { font-size: 15px; padding: 8px; border-radius: 8px; background: #1c1f26; color: #eee; border: 1px solid rgba(255,255,255,.2); }
    .fi-list { display: flex; flex-direction: column; gap: 2px; max-height: 40vh; overflow-y: auto; }
    .fi-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-bottom: 1px solid rgba(255,255,255,.07); min-height: 40px; }
    .fi-row input { width: 22px; height: 22px; }
    .fi-sub { opacity: .65; font-size: 12px; }
    .fi-warn { color: #ffb36b; font-size: 12px; }
  `;
  document.head.appendChild(css);

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function pickFile() {
    return new Promise(resolve => {
      let inp = document.getElementById('ff-survey-file');
      if (!inp) {
        inp = el('input'); inp.type = 'file'; inp.id = 'ff-survey-file'; inp.style.display = 'none';
        // iOS greys out types it doesn't know, .th and .svx among them.
        const onIos = typeof IS_IOS !== 'undefined' && IS_IOS;
        inp.accept = onIos ? '' : '.th,.svx,.csv,.tsv,.txt,.dat,.DAT,text/*';
        document.body.appendChild(inp);
      }
      inp.value = '';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) { resolve(null); return; }
        if (f.size > MAX_BYTES) { showToast('That file is over 5 MB: not a survey file FLEX Field reads'); resolve(null); return; }
        try { resolve({ name: f.name, text: await f.text() }); } catch (_) { showToast('Could not read that file'); resolve(null); }
      };
      inp.click();
    });
  }

  // A survey file shared to FLEX Field from another app (TopoDroid's Share, Files' Open with): the app keeps it
  // in the library's kv as { name, text, t } until a station's Import uses it (MainActivity.takeZipIntent).
  function sharedFile() {
    try {
      if (!(window.AndroidHost && typeof AndroidHost.libKvGet === 'function')) return null;
      const o = JSON.parse(AndroidHost.libKvGet('incoming_survey') || 'null');
      return o && typeof o.text === 'string' && o.text ? o : null;
    } catch (_) { return null; }
  }
  function clearShared() { try { AndroidHost.libKvSet('incoming_survey', ''); } catch (_) {} }

  const lenTxt = (v, unit) => U.len(v * (unit === 'ft' ? FF_FT : 1));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // ── The wizard ────────────────────────────────────────────────────────────
  // st: the selected station (as Survey from here has it). Called after the project, author and cave link are checked.
  async function start(st) {
    if (!SF) { showToast('Survey import is not in this map’s viewer'); return; }
    const tie = String(st.name || '').trim(), cave = st.cave || '';
    const shared = sharedFile();
    let file = null;
    if (shared) {
      const when = shared.t ? new Date(shared.t).toLocaleString() : '';
      const pick = await ffChoose('Import which file?', 'A survey file was shared to FLEX Field.', [
        { label: shared.name, sub: 'shared from another app' + (when ? ', ' + when : ''), value: 'shared', primary: true },
        { label: 'Pick another file…', value: 'pick' },
      ]);
      if (pick == null) return;
      if (pick === 'shared') file = { name: shared.name, text: shared.text, shared: true };
    }
    if (!file) file = await pickFile();
    if (!file) return;
    const parsed = SF.parse(file.name, file.text);
    if (!parsed.surveys.length) {
      await ffDialog({ title: 'Nothing to import', html: `<b>${esc(file.name)}</b>: ${esc(parsed.warnings.join('; ') || 'no shots found')}.` });
      return;
    }

    // 2. Which survey.
    let chosen = parsed.surveys;
    if (parsed.surveys.length > 1) {
      const opts = parsed.surveys.map((sv, i) => ({ label: sv.name, value: String(i),
        sub: `${plural(sv.shots.length, 'shot')}${sv.splays.length ? ', ' + plural(sv.splays.length, 'splay') : ''}${sv.date ? ' · ' + sv.date : ''}` }));
      opts.push({ label: `All ${parsed.surveys.length} surveys`, value: 'all', sub: 'each becomes its own field survey; they join where they share stations', primary: true });
      const pick = await ffChoose('Which survey?', `${file.name} holds ${parsed.surveys.length} surveys.`, opts);
      if (pick == null) return;
      chosen = pick === 'all' ? parsed.surveys : [parsed.surveys[+pick]];
    }

    // 3. Which station of the file is the selected one; the unit when the file does not say.
    const names = [];
    chosen.forEach(sv => SF.stationsOf(sv).forEach(n => { if (!names.includes(n)) names.push(n); }));
    const form = el('div', 'fi-form');
    form.appendChild(el('div', '', `${tie} (the station you selected) is which station of the file?`));
    const sel = el('select');
    names.forEach(n => { const o = el('option', '', n); o.value = n; sel.appendChild(o); });
    sel.value = names.includes(tie) ? tie : names[0];
    form.appendChild(sel);
    let unitSel = null;
    if (chosen.some(sv => !sv.lenUnit)) {
      form.appendChild(el('div', '', 'The file does not say its length unit. Lengths are in:'));
      unitSel = el('select');
      [['m', 'metres'], ['ft', 'feet']].forEach(([v, l]) => { const o = el('option', '', l); o.value = v; unitSel.appendChild(o); });
      form.appendChild(unitSel);
    }
    const r3 = await ffDialog({ title: 'Tie in ' + (chosen.length > 1 ? 'the surveys' : chosen[0].name), body: form, wide: true,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Next', value: 'ok', primary: true }] });
    if (!r3) return;
    const fileTie = sel.value;
    if (unitSel) chosen = chosen.map(sv => (sv.lenUnit ? sv : Object.assign({}, sv, { lenUnit: unitSel.value })));

    // 4. Names the cave already has: same station (a tie), or a clash that needs a prefix.
    const stub = { cave, id: null };
    const others = names.filter(n => n !== fileTie);
    const exact = others.filter(n => ffNameWhere(stub, n));
    const near = others.filter(n => !exact.includes(n) && ffNameNear(stub, n));
    const ties = new Set();
    let prefix = '';
    if (exact.length || near.length) {
      const f4 = el('div', 'fi-form');
      let boxes = [];
      if (exact.length) {
        f4.appendChild(el('div', '', `${plural(exact.length, 'station')} of the file ${exact.length === 1 ? 'has a name' : 'have names'} the cave already has. Tick the ones that are the same station:`));
        const list = el('div', 'fi-list');
        boxes = exact.map(n => {
          const row = el('label', 'fi-row'), cb = el('input');
          cb.type = 'checkbox';
          cb.checked = !/^\d+$/.test(n);            // a bare number ("3") is most likely another survey's "3"
          row.appendChild(cb);
          row.appendChild(el('span', '', n));
          row.appendChild(el('span', 'fi-sub', ffNameWhere(stub, n) === 'map' ? 'on the map' : 'in a field survey'));
          list.appendChild(row);
          return { n, cb };
        });
        f4.appendChild(list);
      }
      if (near.length) f4.appendChild(el('div', 'fi-sub', `Same name in other capitals: ${near.slice(0, 6).join(', ')}${near.length > 6 ? '…' : ''}. These are kept apart.`));
      f4.appendChild(el('div', '', 'The file’s other stations get this in front of their names, so none is taken twice:'));
      const pin = el('input'); pin.type = 'text'; pin.value = 'N'; pin.autocapitalize = 'characters';
      f4.appendChild(pin);
      f4.appendChild(el('div', 'fi-sub', `${fileTie} becomes ${tie}. Example: ${others.find(n => !exact.includes(n)) || others[0] || '1'} becomes N${others.find(n => !exact.includes(n)) || others[0] || '1'}. The file itself is not changed.`));
      for (;;) {
        const r4 = await ffDialog({ title: 'Station names', body: f4, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: 'Next', value: 'ok', primary: true }] });
        if (!r4) return;
        ties.clear();
        boxes.forEach(b => { if (b.cb.checked) ties.add(b.n); });
        prefix = pin.value.trim();
        const renamed = others.filter(n => !ties.has(n)).map(n => prefix + n);
        const taken = renamed.filter(n => ffNameWhere(stub, n) || ffNameNear(stub, n));
        if (!prefix) { showToast('Type something to put in front of the names'); continue; }
        if (taken.length) { showToast(`With “${prefix}”, ${taken[0]} is still taken: try another`); continue; }
        break;
      }
    }
    const map = new Map([[fileTie, tie]]);
    ties.forEach(n => map.set(n, n));
    const prefixed = prefix ? new Set(others.filter(n => !ties.has(n))) : null;
    const ready = chosen.map(sv => SF.renameStations(sv, map, prefix, prefixed));

    // 5. Summary, then import.
    const nShots = ready.reduce((a, sv) => a + sv.shots.length, 0), nSplays = ready.reduce((a, sv) => a + sv.splays.length, 0);
    const lenM = ready.reduce((a, sv) => a + SF.legLength(sv) * (sv.lenUnit === 'ft' ? FF_FT : 1), 0);
    const first = ready[0];
    const declTxt = first.decl != null
      ? `${FL.fmtDecl(first.decl)} (from the file)`
      : `not in the file: the magnetic model for ${first.date ? first.date.slice(0, 4) : 'today'} at ${tie} is used (${/^20(2[5-9]|30)/.test(first.date || '') || !first.date ? 'WMM' : 'IGRF'}); you can type it in the survey`;
    const warns = [].concat(parsed.warnings, ...ready.map(sv => sv.warnings));
    const f5 = el('div', 'fi-form');
    const nm = el('input'); nm.type = 'text'; nm.value = ready.length === 1 ? first.name : first.name.replace(/\s*\d+$/, '') || first.name;
    if (ready.length === 1) { f5.appendChild(el('div', 'fi-sub', 'Survey name')); f5.appendChild(nm); }
    const info = el('div', 'ff-modal-text');
    info.innerHTML = `${ready.length > 1 ? plural(ready.length, 'survey') + ', ' : ''}${plural(nShots, 'shot')}${nSplays ? ', ' + plural(nSplays, 'splay') : ''}, ${U.len(lenM)}<br>` +
      `From ${esc(tie)}${cave ? ' (' + esc(cave) + ')' : ''}${ties.size ? `, also tied at ${esc([...ties].slice(0, 5).join(', '))}${ties.size > 5 ? '…' : ''}` : ''}<br>` +
      `${first.date ? 'Date ' + esc(first.date) + ' · ' : ''}${first.team ? 'Team ' + esc(first.team) + ' · ' : ''}${esc(SF.FORMAT_LABEL[parsed.format] || parsed.format)}, ${first.lenUnit === 'ft' ? 'feet' : 'metres'}<br>` +
      `Declination: ${declTxt}` +
      (warns.length ? `<br><span class="fi-warn">Not read: ${esc(warns.slice(0, 4).join('; '))}${warns.length > 4 ? '…' : ''}</span>` : '');
    f5.appendChild(info);
    const tick = MyThings.box(MyThings.isStation(cave, tie));
    const r5 = await ffDialog({ title: 'Import ' + file.name, body: f5, foot: tick.row, wide: true, buttons: [{ label: 'Cancel', value: null }, { label: '⤓ Import', value: 'ok', primary: true }] });
    if (!r5) return;

    const now = new Date().toISOString(), ll = sceneToLatLon(st.pos.x, st.pos.y);
    const list = ready.map((sv, i) => {
      const hasTie = sv.shots.some(s => s.from === tie || s.to === tie) || sv.splays.some(s => s.from === tie);
      const firstName = (sv.shots[0] && sv.shots[0].from) || (sv.splays[0] && sv.splays[0].from) || tie;
      const survey = {
        id: ffUid(), name: (ready.length === 1 ? nm.value.trim() || sv.name : sv.name).slice(0, 60), cave,
        tie: hasTie ? tie : firstName, lenUnit: sv.lenUnit || 'm', lrudAt: sv.lrudAt || 'from', decl: sv.decl != null ? sv.decl : null,
        date: sv.date || now.slice(0, 10), created: now,
        shots: sv.shots.map(s => {
          const o = { id: ffUid(), from: s.from, to: s.to, len: s.len, az: s.az, inc: s.inc, baz: s.baz || '', binc: s.binc || '',
                      l: s.l || '', r: s.r || '', u: s.u || '', d: s.d || '' };
          if (s.note) o.note = s.note;
          if (s.flags) o.flags = s.flags;
          if (s.line) o.srcLine = s.line;
          return o;
        }),
        splays: sv.splays.map(s => {
          const o = { id: ffUid(), from: s.from, len: s.len, az: s.az, inc: s.inc };
          if (s.note) o.note = s.note;
          if (s.line) o.srcLine = s.line;
          return o;
        }),
        source: { file: file.name, format: parsed.format, survey: chosen[i].name, imported: now },
      };
      if (sv.team) survey.team = sv.team;
      if (i === 0 && file.text.length <= KEEP_TEXT) survey.source.text = file.text;
      if (hasTie && ll && Number.isFinite(ll.lat) && Number.isFinite(ll.lon)) survey.tieAt = [+ll.lat.toFixed(6), +ll.lon.toFixed(6)];
      return ['survey.add', { survey }, { priv: tick.checked }];
    });
    const done = ffRecordMany(list);
    if (!done.length) return;
    if (file.shared) clearShared();                // used: the next Import asks for a file again
    const sid = done[0].survey.id;
    ffOpenPanel(sid);
    // A closure that is far off points at a wrong tie or declination: say it now, while undo is one tap away.
    const bad = [];
    done.forEach(e => ((ffBuiltInfo[e.survey.id] || {}).closures || []).forEach(c => { if (c.err > 1) bad.push(c); }));
    const loose = done.reduce((a, e) => a + (((ffBuiltInfo[e.survey.id] || {}).loose) || []).length, 0);
    if (bad.length) {
      bad.sort((a, b) => b.err - a.err);
      ffDialog({ title: 'Check the tie-in', html: `Imported, but the survey closes onto <b>${esc(bad[0].at)}</b> ${U.dim(bad[0].err)} away from where the map has it` +
        (bad.length > 1 ? ` (and ${plural(bad.length - 1, 'other closure')} over 1 m)` : '') +
        `. That usually means a wrong tie station, a station ticked as “same” that isn’t, or the declination. Undo is in the change log (📝 Change log).` });
    } else showToast(`Imported ${plural(nShots, 'shot')}${nSplays ? ' and ' + plural(nSplays, 'splay') : ''}${loose ? `; ${loose} not tied in` : ''}`);
  }

  window.FieldImport = { start };
})();
