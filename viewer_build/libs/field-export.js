/*
 * field-export.js — writes FLEX Field surveys out as files other programs read,
 * and looks a survey over before it is called done.
 *
 *   FieldExport.toCompass(surveys, opts) → { text, warnings }   Compass .dat
 *   FieldExport.toCsv(surveys, opts)     → { text, warnings }   CSV of shots and splays
 *   FieldExport.check(sv, opts)          → [{ level, kind, shot, text }]
 *   FieldExport.fingerprint(sv)          → short string that changes when the shots change
 *
 * A survey is the field-survey shape of FlexLib: { name, cave, date, team, decl,
 * lenUnit 'ft'|'m', lrudAt 'from'|'to', shots[{ id, from, to, len, az, inc, baz,
 * binc, l, r, u, d, note, flags }], splays[{ from, len, az, inc, note }] }, with the
 * readings as typed (strings). opts.num(raw, kind) reads one (FlexLib's parseNum
 * in the app); without it a plain number parse is used.
 *
 * Both files read back in with SurveyFormats.parse (libs/survey-formats.js).
 * Plain functions, no DOM: the file is built once, when the person taps Export.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FieldExport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FT = 0.3048;
  const plain = raw => {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { v: null };
    const t = s.toLowerCase();
    if (t === 'up') return { v: 90 };
    if (t === 'down') return { v: -90 };
    const v = Number(s.replace(',', '.'));
    return isFinite(v) ? { v } : { v: null, flag: 'not a number' };
  };
  const reader = opts => (raw, kind) => {
    const r = (opts && opts.num ? opts.num(raw, kind) : plain(raw)) || {};
    if (r.v == null && /^(up|down)$/i.test(String(raw || '').trim())) return /^up$/i.test(String(raw).trim()) ? 90 : -90;
    return r.v == null || !isFinite(r.v) ? null : r.v;
  };
  const live = sv => (sv.shots || []).filter(s => s && String(s.from || '').trim() && String(s.to || '').trim());

  // ── Compass .dat ────────────────────────────────────────────────────────────
  // One block per survey, ended by a form feed. Lengths and LRUDs in decimal feet,
  // bearings and inclinations in degrees, FORMAT DDDDLUDRLAD + B/N (backsights) +
  // F/T (where the LRUDs belong). Station names cannot hold spaces, so they become
  // "_". Compass has no splays: they are left out (they are in the CSV).
  const MISSING = '-999.00';
  const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const pad = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
  const stn = s => String(s || '').trim().replace(/\s+/g, '_');
  const oneLine = s => String(s || '').replace(/[\r\n\f]+/g, ' ').trim();

  function toCompass(surveys, opts) {
    opts = opts || {};
    const num = reader(opts), warnings = [], out = [];
    const longNames = new Set();
    let splays = 0;
    (surveys || []).forEach((sv, si) => {
      const shots = live(sv);
      const k = (sv.lenUnit || 'ft') === 'm' ? 1 / FT : 1;           // to feet
      const back = shots.some(s => num(s.baz) != null || num(s.binc) != null);
      const name = stn(sv.name) || `SURVEY${si + 1}`;
      const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(sv.date || '');
      const date = d ? `${+d[2]} ${+d[3]} ${d[1]}` : (() => { const n = new Date(); return `${n.getMonth() + 1} ${n.getDate()} ${n.getFullYear()}`; })();
      const decl = sv.declUsed != null && isFinite(sv.declUsed) ? +sv.declUsed : num(sv.decl) != null ? num(sv.decl) : 0;
      const fmt = 'DDDDLUDRLAD' + (back ? 'B' : 'N') + ((sv.lrudAt || 'from') === 'to' ? 'T' : 'F');
      const lines = [];
      lines.push(oneLine(sv.cave || opts.cave || 'FLEX Field'));
      lines.push(`SURVEY NAME: ${name}`);
      lines.push(`SURVEY DATE: ${date}  COMMENT:${oneLine(sv.comment || (sv.source ? 'Imported from ' + sv.source.file : 'FLEX Field'))}`);
      lines.push('SURVEY TEAM:');
      lines.push(oneLine(sv.team || ''));
      lines.push(`DECLINATION: ${pad(f2(decl), 7)}  FORMAT: ${fmt}  CORRECTIONS:  0.00 0.00 0.00`);
      lines.push('');
      lines.push('        FROM           TO   LENGTH  BEARING      INC     LEFT       UP     DOWN    RIGHT' + (back ? '     AZM2     INC2' : '') + '   FLAGS  COMMENTS');
      lines.push('');
      shots.forEach(s => {
        const from = stn(s.from), to = stn(s.to);
        [from, to].forEach(n => { if (n.length > 12) longNames.add(n); });
        const len = num(s.len), inc = num(s.inc);
        let az = num(s.az);
        if (az == null && inc != null && Math.abs(inc) >= 90) az = 0;  // a plumb shot has no bearing
        const lr = ['l', 'u', 'd', 'r'].map(c => { const v = num(s[c], 'lrud'); return v == null || v < 0 ? '-9.90' : f2(v * k); });
        let row = pad(from, 12) + ' ' + pad(to, 12) + ' ' +
          pad(len == null ? MISSING : f2(len * k), 8) + ' ' + pad(az == null ? MISSING : f2(((az % 360) + 360) % 360), 8) + ' ' +
          pad(inc == null ? (az == null ? MISSING : '0.00') : f2(inc), 8) + ' ' + lr.map(v => pad(v, 8)).join(' ');
        if (back) {
          const baz = num(s.baz), binc = num(s.binc);
          row += ' ' + pad(baz == null ? MISSING : f2(((baz % 360) + 360) % 360), 8) + ' ' + pad(binc == null ? MISSING : f2(binc), 8);
        }
        const flag = s.flags === 'dup' || s.flags === 'surface' ? 'L' : '';
        const note = oneLine(s.note);
        if (flag) row += ' #|' + flag + '#';
        if (note) row += ' ' + note;
        lines.push(row);
      });
      splays += (sv.splays || []).length;
      lines.push('\f');
      out.push(lines.join('\r\n'));
    });
    if (splays) warnings.push(`${splays} splay${splays > 1 ? 's' : ''} left out: Compass has no splays (the CSV keeps them)`);
    if (longNames.size) warnings.push(`${longNames.size} station name${longNames.size > 1 ? 's are' : ' is'} longer than 12 characters, which older Compass versions cut`);
    return { text: out.join('\r\n') + '\r\n', warnings };
  }

  // ── CSV ─────────────────────────────────────────────────────────────────────
  // "#" lines carry what a row cannot (units, where the LRUDs belong, declination),
  // then one row per shot and one per splay (to = "-"), readings as typed.
  const q = v => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function toCsv(surveys, opts) {
    opts = opts || {};
    const num = reader(opts), warnings = [], lines = [];
    const list = surveys || [];
    const units = [...new Set(list.map(sv => sv.lenUnit || 'ft'))];
    const lrudAt = [...new Set(list.map(sv => sv.lrudAt || 'from'))];
    lines.push('# FLEX Field survey export');
    if (units.length === 1) lines.push(`# units: ${units[0] === 'm' ? 'm' : 'ft'}`);
    else warnings.push('surveys use different length units: export them one at a time to keep the units straight');
    if (lrudAt.length === 1) lines.push(`# lrud: ${lrudAt[0]}`);
    if (list.length === 1) {
      const sv = list[0];
      if (sv.date) lines.push(`# date: ${sv.date}`);
      if (sv.team) lines.push(`# team: ${oneLine(sv.team)}`);
      const decl = sv.declUsed != null && isFinite(sv.declUsed) ? +sv.declUsed : num(sv.decl);
      if (decl != null) lines.push(`# declination: ${f2(decl)}`);
    }
    lines.push(['survey', 'date', 'team', 'from', 'to', 'length', 'azimuth', 'inclination', 'back_azimuth', 'back_inclination', 'left', 'right', 'up', 'down', 'flags', 'comment'].join(','));
    list.forEach(sv => {
      const head = [q(sv.name), q(sv.date || ''), q(oneLine(sv.team || ''))];
      live(sv).forEach(s => lines.push(head.concat([q(s.from), q(s.to), q(s.len), q(s.az), q(s.inc), q(s.baz), q(s.binc), q(s.l), q(s.r), q(s.u), q(s.d),
        s.flags === 'dup' ? 'duplicate' : s.flags === 'surface' ? 'surface' : '', q(oneLine(s.note))]).join(',')));
      (sv.splays || []).forEach(s => lines.push(head.concat([q(s.from), '-', q(s.len), q(s.az), q(s.inc), '', '', '', '', '', '', 'splay', q(oneLine(s.note))]).join(',')));
    });
    return { text: lines.join('\r\n') + '\r\n', warnings };
  }

  // ── Check ───────────────────────────────────────────────────────────────────
  // What to look at before a survey is called done. opts: num, flagsOf(shot) (the
  // app's per-shot flags), closures [{ shot, at, err, along }] and loose [index]
  // from the last compute (metres; metres(v) formats them), known(name) → true when the map or another survey has
  // the station. level: 'fix' (wrong or not placed), 'look' (likely fine, worth a
  // glance), 'info' (missing facts the files would carry).
  function check(sv, opts) {
    opts = opts || {};
    const num = reader(opts), out = [], shots = sv.shots || [];
    const add = (level, kind, shot, text) => out.push({ level, kind, shot: shot ? shot.id : null, from: shot ? shot.from : null, to: shot ? shot.to : null, text });
    shots.forEach(s => (opts.flagsOf ? opts.flagsOf(s) : []).forEach(t => add('fix', 'reading', s, t)));
    (opts.loose || []).forEach(i => shots[i] && add('fix', 'loose', shots[i], 'not tied in: neither end is a station of the cave or this survey'));
    (opts.closures || []).forEach(c => {
      const pct = c.along > 0 ? 100 * c.err / c.along : 0;
      const m = opts.metres || (v => v.toFixed(2) + ' m');
      add(pct > 2 ? 'fix' : 'look', 'closure', shots[c.shot], `closes onto ${c.at} off by ${m(c.err)} (${pct.toFixed(1)}% of ${m(c.along)})`);
    });
    // The same pair of stations twice, neither marked duplicate: a re-shot or a typo.
    const pairs = new Map();
    shots.forEach(s => {
      if (s.flags === 'dup') return;
      const a = String(s.from).trim(), b = String(s.to).trim(), key = a < b ? a + '\u0000' + b : b + '\u0000' + a;
      if (pairs.has(key)) add('look', 'repeat', s, `${a} – ${b} was shot before; mark one as duplicate if it is a re-shot`);
      else pairs.set(key, s);
    });
    // A shot from a station to itself.
    shots.forEach(s => { if (String(s.from).trim() && String(s.from).trim() === String(s.to).trim()) add('fix', 'self', s, 'from and to are the same station'); });
    // New stations with no LRUD at all.
    const at = (sv.lrudAt || 'from') === 'to' ? 'to' : 'from';
    const hasDims = new Set();
    shots.forEach(s => { if (['l', 'r', 'u', 'd'].some(c => num(s[c], 'lrud') != null)) hasDims.add(String(s[at]).trim()); });
    const seen = new Set(), noDims = [];
    shots.forEach(s => [s.from, s.to].forEach(n => {
      n = String(n || '').trim();
      if (!n || seen.has(n)) return;
      seen.add(n);
      if (!hasDims.has(n) && !(opts.known && opts.known(n))) noDims.push(n);
    }));
    if (noDims.length && shots.length) add('look', 'lrud', null, `${noDims.length} new station${noDims.length > 1 ? 's have' : ' has'} no LRUD: ${noDims.slice(0, 8).join(', ')}${noDims.length > 8 ? '…' : ''}`);
    // Splays from a station this survey and the cave do not have.
    const st = new Set(); shots.forEach(s => { st.add(String(s.from).trim()); st.add(String(s.to).trim()); });
    const lost = (sv.splays || []).filter(s => !st.has(String(s.from).trim()) && !(opts.known && opts.known(String(s.from).trim())));
    if (lost.length) add('look', 'splay', null, `${lost.length} splay${lost.length > 1 ? 's' : ''} from a station not in this survey`);
    // Station names other programs choke on.
    const bad = [...st].filter(n => /\s/.test(n));
    if (bad.length) add('look', 'name', null, `${bad.length} station name${bad.length > 1 ? 's have' : ' has'} a space (written as "_" in a .dat): ${bad.slice(0, 5).join(', ')}`);
    const long = [...st].filter(n => n.length > 12);
    if (long.length) add('look', 'name', null, `${long.length} station name${long.length > 1 ? 's are' : ' is'} longer than 12 characters (older Compass cuts them)`);
    if (!sv.date) add('info', 'date', null, 'no survey date (declination needs it)');
    if (!String(sv.team || '').trim()) add('info', 'team', null, 'no team');
    if (opts.declSource && /unknown/.test(opts.declSource)) add('fix', 'decl', null, 'declination unknown: enter it, or give the survey a date and a tie-in on the map');
    if (!shots.length) add('info', 'empty', null, 'no shots yet');
    return out;
  }

  // Changes when any shot or splay changes (to tell "checked" from "changed since").
  function fingerprint(sv) {
    const s = JSON.stringify([(sv.shots || []).map(x => [x.from, x.to, x.len, x.az, x.inc, x.baz, x.binc, x.l, x.r, x.u, x.d, x.flags || '']),
      (sv.splays || []).length, sv.lenUnit, sv.lrudAt, sv.decl]);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  return { toCompass, toCsv, check, fingerprint };
});
