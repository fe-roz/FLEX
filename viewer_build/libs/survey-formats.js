/* Survey files from other cave-survey programs → FLEX field surveys.
 *
 * Reads the shot data that TopoDroid, SexyTopo, Therion, Survex and Compass
 * write, and returns it in the shape of a FLEX Field field survey (strings, as
 * typed shots are), so an import is recorded exactly like a survey typed on the
 * phone: survey.add + shot.add in the project log.
 *
 *   SurveyFormats.parse(fileName, text) → {
 *     format: 'therion' | 'survex' | 'csv' | 'compass' | 'pockettopo',
 *     surveys: [{ name, date: 'YYYY-MM-DD' | '', team, decl: number | null,
 *                 lenUnit: 'ft' | 'm' | null, lrudAt: 'from' | 'to',
 *                 shots:  [{ from, to, len, az, inc, baz, binc, l, r, u, d, note, line, flags }],
 *                 splays: [{ from, len, az, inc, note, line }],
 *                 warnings: [string] }],
 *     warnings: [string] }
 *
 * Lengths stay in the file's unit when it is feet or metres (lenUnit), other
 * units are converted to metres. lenUnit null: the file does not say (a CSV
 * without units), the caller asks. Angles are degrees; decl is degrees east,
 * null when the file has none (the caller uses the magnetic model). Backsights
 * are kept as read, as the field form keeps them. `line`: the shot's line in
 * the file. `flags`: 'dup' (duplicate: not counted in length) or 'surface'.
 *
 * Supported: Therion .th (survey / centreline, data normal and dimensions,
 * units, date, team, declination, flags, splays as "-" or "."), Survex .svx
 * (*begin/*end, *data normal and passage, *units, *date, *team,
 * *declination, *flags, splays as "-", "." or ".."), CSV / TSV of shots
 * (header names, "#" metadata lines), Compass .dat (FORMAT units and orders,
 * backsights, flags, corrections, LRUD at from or to), PocketTopo text export
 * (TRIP / DATE / DECLINATION / DATA; four values on a line = a splay).
 * Not applied: equates between surveys, *calibrate / calibrate, diving and
 * cartesian data. Each is reported in warnings, never guessed.
 *
 * No DOM; works as a classic script (window.SurveyFormats) and under Node.
 */
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.SurveyFormats = lib;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FT = 0.3048;
  const LEN_UNITS = { m: 1, meter: 1, meters: 1, metre: 1, metres: 1, ft: FT, feet: FT, foot: FT, yd: 0.9144, yard: 0.9144, yards: 0.9144,
                      cm: 0.01, centimeter: 0.01, centimeters: 0.01, centimetre: 0.01, centimetres: 0.01, in: 0.0254, inch: 0.0254, inches: 0.0254 };
  const ANG_UNITS = { deg: 1, degree: 1, degrees: 1, grad: 0.9, grads: 0.9, gon: 0.9, gons: 0.9, mil: 0.05625, mils: 0.05625,
                      min: 1 / 60, minute: 1 / 60, minutes: 1 / 60 };

  // A number as the field form keeps it: a string, at most 3 decimals, '' for none.
  const fmt = v => (v == null || !isFinite(v) ? '' : String(Math.round(v * 1000) / 1000));
  const isSplayName = s => s === '-' || s === '.' || s === '..' || s === '...';
  const clean = s => String(s == null ? '' : s).trim();

  function lenUnitOf(word) {
    const w = String(word || '').toLowerCase();
    return LEN_UNITS[w] != null ? w : null;
  }
  // Lengths: kept in feet or metres as the file has them; other units into metres.
  function lengthOut(unitWord) {
    const f = LEN_UNITS[unitWord] || 1;
    if (f === FT) return { unit: 'ft', k: 1 };
    if (f === 1) return { unit: 'm', k: 1 };
    return { unit: 'm', k: f };
  }

  // "a b "c d" e" → ['a', 'b', 'c d', 'e']; "#" / ";" start a comment when `cmt` says so.
  function tokens(line, cmt) {
    const out = [];
    let i = 0, comment = '';
    const s = String(line);
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (cmt && cmt.includes(c)) { comment = s.slice(i + 1).trim(); break; }
      if (c === '"') {
        let j = i + 1, t = '';
        while (j < s.length && s[j] !== '"') { t += s[j]; j++; }
        out.push(t); i = j + 1; continue;
      }
      let j = i;
      while (j < s.length && !/\s/.test(s[j]) && !(cmt && cmt.includes(s[j]))) j++;
      out.push(s.slice(i, j)); i = j;
    }
    return { toks: out, comment };
  }

  // "2023.04.05", "2023.04.05@10:00", "2023-04-05", "2023.04.05 - 2023.04.06" → '2023-04-05'.
  function isoDate(s) {
    const m = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(String(s || ''));
    if (!m) return '';
    const mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // ── Therion and Survex: shared reading of "data" lines ─────────────────────
  const ROLE = {
    from: 'from', to: 'to', station: 'station',
    length: 'len', tape: 'len',
    compass: 'az', bearing: 'az',
    clino: 'inc', gradient: 'inc',
    backcompass: 'baz', backbearing: 'baz',
    backclino: 'binc', backgradient: 'binc',
    left: 'l', right: 'r', up: 'u', down: 'd', ceiling: 'u', floor: 'd',
    ignore: 'skip', ignoreall: 'rest',
  };
  // Quantities a "units" line can set, by the role their values have.
  const UNIT_Q = {
    length: ['len'], tape: ['len'], compass: ['az', 'baz'], bearing: ['az', 'baz'], clino: ['inc', 'binc'], gradient: ['inc', 'binc'],
    backcompass: ['baz'], backbearing: ['baz'], backclino: ['binc'], backgradient: ['binc'],
    left: ['l'], right: ['r'], up: ['u'], down: ['d'], ceiling: ['u'], floor: ['d'], dimensions: ['l', 'r', 'u', 'd'],
  };

  function newSettings() {
    return {
      style: 'normal', order: ['from', 'to', 'len', 'az', 'inc'],
      len: { unit: 'm', k: 1 }, dim: { unit: 'm', k: 1 }, unitSaid: false,
      ang: { az: 1, baz: 1, inc: 1, binc: 1 }, incPercent: { inc: false, binc: false },
      decl: null, date: '', team: [], flags: { dup: false, surface: false, splay: false },
    };
  }
  const copySettings = s => JSON.parse(JSON.stringify(s));

  // A "units" line: quantities, an optional factor, then a unit word.
  function applyUnits(S, toks, warn) {
    let i = 0;
    const qs = [];
    while (i < toks.length && UNIT_Q[toks[i].toLowerCase()]) { qs.push(...UNIT_Q[toks[i].toLowerCase()]); i++; }
    let factor = 1;
    if (i < toks.length && isFinite(parseFloat(toks[i])) && i < toks.length - 1) { factor = parseFloat(toks[i]); i++; }
    const unit = (toks[i] || '').toLowerCase();
    if (!qs.length || !unit) return;
    const lenQ = qs.filter(q => q === 'len'), dimQ = qs.filter(q => 'lrud'.includes(q) && q.length === 1), angQ = qs.filter(q => ['az', 'baz', 'inc', 'binc'].includes(q));
    if (lenQ.length || dimQ.length) {
      const lu = lenUnitOf(unit);
      if (!lu) warn(`units "${unit}" not understood for lengths`);
      else {
        const o = lengthOut(lu);
        if (factor !== 1) { o.unit = 'm'; o.k = LEN_UNITS[lu] * factor; }
        if (lenQ.length) { S.len = o; S.unitSaid = true; }
        if (dimQ.length) S.dim = Object.assign({}, o, { raw: LEN_UNITS[lu] * factor });
      }
    }
    angQ.forEach(q => {
      if (unit === 'percent' || unit === 'percentage') { S.incPercent[q] = true; S.ang[q] = 1; }
      else if (ANG_UNITS[unit] != null) { S.ang[q] = ANG_UNITS[unit] * factor; S.incPercent[q] = false; }
      else warn(`units "${unit}" not understood for angles`);
    });
  }
  // Dimensions (LRUD) into the shot length unit.
  function dimValue(S, tok) {
    const v = parseFloat(tok);
    if (!isFinite(v) || v < 0) return null;
    const metres = v * (S.dim.raw != null ? S.dim.raw : (S.dim.unit === 'ft' ? FT : S.dim.k));
    const lenMetres = S.len.unit === 'ft' ? FT : 1;
    return metres / lenMetres;
  }
  function angleValue(S, q, tok) {
    const t = String(tok).toLowerCase();
    if (q === 'inc' || q === 'binc') {
      if (t === 'up' || t === 'u' || t === '+v') return 90;
      if (t === 'down' || t === 'd' || t === '-v') return -90;
      if (t === '-' || t === 'h' || t === 'level') return 0;
    }
    if (t === '-' || t === '') return null;
    const v = parseFloat(t);
    if (!isFinite(v)) return null;
    if ((q === 'inc' || q === 'binc') && S.incPercent[q]) return Math.atan(v / 100) * 180 / Math.PI;
    return v * S.ang[q];
  }

  // One data line in normal style → { shot } | { splay } | null, by S.order.
  function readNormal(S, toks, comment, line, warn) {
    const v = {};
    let i = 0, short = false;
    for (const role of S.order) {
      if (role === 'rest') break;
      const t = toks[i++];
      if (t == null) { short = true; break; }          // fewer readings than the data line names
      if (role !== 'skip') v[role] = t;
    }
    if (v.from == null || v.to == null || v.len == null) return null;
    if (short && !isSplayName(v.to) && !isSplayName(v.from) && !S.flags.splay)
      warn(`line ${line}: fewer readings than the data line names; the missing ones are left empty`);
    const len = parseFloat(v.len);
    if (!isFinite(len)) { warn(`line ${line}: length "${v.len}" is not a number, shot left out`); return null; }
    const L = len * S.len.k;
    const az = v.az != null ? angleValue(S, 'az', v.az) : null, inc = v.inc != null ? angleValue(S, 'inc', v.inc) : null;
    const baz = v.baz != null ? angleValue(S, 'baz', v.baz) : null, binc = v.binc != null ? angleValue(S, 'binc', v.binc) : null;
    const splayFrom = isSplayName(v.to) ? v.from : isSplayName(v.from) ? v.to : null;
    if (S.flags.splay || splayFrom != null) {
      // A splay from a station; one written "- 3" (towards the station) is turned round.
      const back = splayFrom == null ? false : isSplayName(v.from);
      let A = az != null ? az : (baz != null ? (baz + 180) % 360 : null), I = inc != null ? inc : (binc != null ? -binc : 0);
      if (back) { A = A == null ? null : (A + 180) % 360; I = -I; }
      return { splay: { from: clean(splayFrom != null ? splayFrom : v.from), len: fmt(L), az: fmt(A), inc: fmt(I), note: comment || '', line } };
    }
    const sh = { from: clean(v.from), to: clean(v.to), len: fmt(L), az: fmt(az), inc: fmt(inc), baz: fmt(baz), binc: fmt(binc),
                 l: '', r: '', u: '', d: '', note: comment || '', line };
    ['l', 'r', 'u', 'd'].forEach(k => { if (v[k] != null) sh[k] = fmt(dimValue(S, v[k])); });
    if (S.flags.dup) sh.flags = 'dup';
    else if (S.flags.surface) sh.flags = 'surface';
    return { shot: sh };
  }
  // Dimensions per station (Therion "data dimensions", Survex "*data passage").
  function readDims(S, toks) {
    const v = {};
    let i = 0;
    for (const role of S.order) { const t = toks[i++]; if (t == null) return null; if (role !== 'skip') v[role] = t; }
    if (v.station == null) return null;
    const out = {};
    ['l', 'r', 'u', 'd'].forEach(k => { if (v[k] != null) out[k] = fmt(dimValue(S, v[k])); });
    return { station: clean(v.station), dims: out };
  }
  // Station LRUDs onto the shots from that station (the field form keeps LRUD on the shot, at its From).
  function placeDims(sv, dims, warn) {
    let lost = 0;
    dims.forEach(({ station, dims: d }) => {
      const sh = sv.shots.find(s => s.from === station && !s.l && !s.r && !s.u && !s.d);
      if (sh) Object.assign(sh, d);
      else lost++;
    });
    if (lost) sv.warnings.push(`${lost} passage size${lost > 1 ? 's' : ''} at stations no shot starts from, left out`);
    void warn;
  }

  function newSurvey(name, S) {
    return { name: name || '', date: S.date || '', team: S.team.join(', '), decl: S.decl, lenUnit: S.len.unit,
             lrudAt: 'from', shots: [], splays: [], warnings: [], _dims: [], _unitSaid: S.unitSaid };
  }
  function finish(surveys, fileWarn) {
    const out = surveys.filter(sv => sv.shots.length || sv.splays.length).map(sv => {
      placeDims(sv, sv._dims || [], null);
      delete sv._dims; delete sv._unitSaid;
      return sv;
    });
    return { surveys: out, warnings: fileWarn };
  }
  // A shot read under settings S into survey sv, whose lenUnit was fixed by its first shot: a later change of
  // units in the same survey is converted into that unit.
  function addRead(sv, S, r) {
    const item = r.shot || r.splay;
    if (S.len.unit !== sv.lenUnit) {
      const toSv = (S.len.unit === 'ft' ? FT : 1) / (sv.lenUnit === 'ft' ? FT : 1);   // (read values are in feet or metres already)
      ['len', 'l', 'r', 'u', 'd'].forEach(k => { if (item[k] !== '' && item[k] != null) item[k] = fmt(parseFloat(item[k]) * toSv); });
    }
    if (r.shot) sv.shots.push(item); else sv.splays.push(item);
  }

  // ── Therion .th ─────────────────────────────────────────────────────────────
  function parseTherion(text, base) {
    const fileWarn = [], surveys = [];
    const stack = [];                       // survey names
    let S = null, sv = null, inCl = false, equates = 0, calib = 0;
    const lines = String(text).split(/\r?\n/);
    for (let n = 0; n < lines.length; n++) {
      let raw = lines[n];
      while (/\\\s*$/.test(raw) && n + 1 < lines.length) raw = raw.replace(/\\\s*$/, ' ') + lines[++n];   // continued lines
      const { toks, comment } = tokens(raw, '#');
      if (!toks.length) continue;
      const kw = toks[0].toLowerCase();
      const warn = w => (sv ? sv.warnings : fileWarn).push(w);
      if (!inCl) {
        if (kw === 'survey') { stack.push(toks[1] || ''); continue; }
        if (kw === 'endsurvey') { stack.pop(); continue; }
        if (kw === 'centreline' || kw === 'centerline') {
          inCl = true; S = newSettings();
          sv = newSurvey(stack.filter(Boolean).join('.') || base, S);
          surveys.push(sv);
          continue;
        }
        continue;
      }
      if (kw === 'endcentreline' || kw === 'endcenterline') { inCl = false; sv = null; S = null; continue; }
      if (kw === 'date') { S.date = isoDate(toks.slice(1).join(' ')); if (!sv.date) sv.date = S.date; continue; }
      if (kw === 'team') { if (toks[1]) { S.team.push(toks[1]); sv.team = S.team.join(', '); } continue; }
      if (kw === 'declination') {
        const v = parseFloat(toks[1]), u = (toks[2] || 'degrees').toLowerCase();
        S.decl = isFinite(v) ? v * (ANG_UNITS[u] != null ? ANG_UNITS[u] : 1) : null;
        if (sv.decl == null) sv.decl = S.decl;
        continue;
      }
      if (kw === 'units') {
        applyUnits(S, toks.slice(1), warn);
        if (!sv.shots.length && !sv.splays.length) sv.lenUnit = S.len.unit;
        continue;
      }
      if (kw === 'data') {
        S.style = (toks[1] || '').toLowerCase();
        if (S.style !== 'normal' && S.style !== 'dimensions') warn(`data ${S.style} is not read (line ${n + 1})`);
        S.order = toks.slice(2).map(t => ROLE[t.toLowerCase()] || 'skip');
        continue;
      }
      if (kw === 'flags') {
        const not = (toks[1] || '').toLowerCase() === 'not';
        toks.slice(not ? 2 : 1).forEach(f => { f = f.toLowerCase(); if (f === 'duplicate') S.flags.dup = !not; else if (f === 'surface') S.flags.surface = !not; else if (f === 'splay') S.flags.splay = !not; });
        continue;
      }
      if (kw === 'equate') { equates++; continue; }
      if (kw === 'calibrate') { calib++; continue; }
      if (['extend', 'station', 'fix', 'cs', 'mark', 'sd', 'grade', 'instrument', 'infer', 'group', 'endgroup', 'walls', 'vthreshold', 'break', 'explo-date', 'explo-team', 'station-names'].includes(kw)) continue;
      if (S.style === 'dimensions') { const d = readDims(S, toks); if (d) sv._dims.push(d); continue; }
      if (S.style !== 'normal') continue;
      const r = readNormal(S, toks, comment, n + 1, warn);
      if (r) addRead(sv, S, r);
    }
    if (equates) fileWarn.push(`${equates} equate line${equates > 1 ? 's' : ''} not applied`);
    if (calib) fileWarn.push(`${calib} calibrate line${calib > 1 ? 's' : ''} not applied`);
    return finish(surveys, fileWarn);
  }

  // ── Survex .svx ─────────────────────────────────────────────────────────────
  function parseSurvex(text, base) {
    const fileWarn = [], surveys = [];
    let S = newSettings();
    S.style = 'normal'; S.order = ['from', 'to', 'len', 'az', 'inc'];
    const stack = [];                       // { name, settings, survey }
    let sv = null, equates = 0, calib = 0, includes = 0;
    const current = () => {
      if (!sv) { sv = newSurvey(stack.map(b => b.name).filter(Boolean).join('.') || base, S); surveys.push(sv); }
      return sv;
    };
    const lines = String(text).split(/\r?\n/);
    for (let n = 0; n < lines.length; n++) {
      const { toks, comment } = tokens(lines[n], ';');
      if (!toks.length) continue;
      const warn = w => (sv ? sv.warnings : fileWarn).push(w);
      if (toks[0][0] === '*') {
        const kw = (toks[0].length > 1 ? toks[0].slice(1) : (toks.shift(), toks[0] || '')).toLowerCase();
        const args = toks.slice(1);
        if (kw === 'begin') { stack.push({ name: args[0] || '', settings: copySettings(S), survey: sv }); sv = null; continue; }
        if (kw === 'end') { const b = stack.pop(); if (b) { S = b.settings; sv = b.survey; } continue; }
        if (kw === 'date') { S.date = isoDate(args.join(' ')); if (sv && !sv.date) sv.date = S.date; continue; }
        if (kw === 'team') { if (args[0]) { S.team.push(args[0]); if (sv) sv.team = S.team.join(', '); } continue; }
        if (kw === 'declination') {
          if ((args[0] || '').toLowerCase() === 'auto') S.decl = null;
          else { const v = parseFloat(args[0]), u = (args[1] || 'degrees').toLowerCase(); S.decl = isFinite(v) ? v * (ANG_UNITS[u] != null ? ANG_UNITS[u] : 1) : null; }
          if (sv && sv.decl == null) sv.decl = S.decl;
          continue;
        }
        if (kw === 'units') { applyUnits(S, args, warn); if (sv && !sv.shots.length && !sv.splays.length) sv.lenUnit = S.len.unit; continue; }
        if (kw === 'data') {
          const style = (args[0] || '').toLowerCase();
          S.style = style === 'passage' ? 'dimensions' : style;
          if (S.style !== 'normal' && S.style !== 'dimensions') warn(`*data ${style} is not read (line ${n + 1})`);
          S.order = args.slice(1).map(t => ROLE[t.toLowerCase()] || 'skip');
          if (style === 'normal' && !args.slice(1).length) S.order = ['from', 'to', 'len', 'az', 'inc'];
          continue;
        }
        if (kw === 'flags') {
          let not = false;
          args.forEach(f => { f = f.toLowerCase(); if (f === 'not') { not = true; return; } if (f === 'duplicate') S.flags.dup = !not; else if (f === 'surface') S.flags.surface = !not; else if (f === 'splay') S.flags.splay = !not; not = false; });
          continue;
        }
        if (kw === 'equate') { equates++; continue; }
        if (kw === 'calibrate') { calib++; continue; }
        if (kw === 'include') { includes++; continue; }
        continue;                           // *fix, *export, *title, *require, *case, *infer, *sd, *set, *entrance, *alias, *cs, *ref, *instrument …
      }
      if (S.style === 'dimensions') { const d = readDims(S, toks); if (d) current()._dims.push(d); continue; }
      if (S.style !== 'normal') continue;
      const r = readNormal(S, toks, comment, n + 1, warn);
      if (r) { const s = current(); if (!s.date) s.date = S.date; if (!s.team) s.team = S.team.join(', '); if (s.decl == null) s.decl = S.decl; addRead(s, S, r); }
    }
    if (equates) fileWarn.push(`${equates} *equate line${equates > 1 ? 's' : ''} not applied`);
    if (calib) fileWarn.push(`${calib} *calibrate line${calib > 1 ? 's' : ''} not applied`);
    if (includes) fileWarn.push(`${includes} *include line${includes > 1 ? 's' : ''}: the included files are not read`);
    return finish(surveys, fileWarn);
  }

  // ── CSV / TSV of shots ──────────────────────────────────────────────────────
  const CSV_COLS = {
    from: ['from', 'station', 'from station', 'fromstation', 'stn'], to: ['to', 'to station', 'tostation'],
    len: ['length', 'len', 'tape', 'distance', 'dist'], az: ['azimuth', 'compass', 'bearing', 'az', 'azm', 'azi', 'direction'],
    inc: ['inclination', 'clino', 'inc', 'incl', 'dip', 'gradient', 'slope'],
    baz: ['back_azimuth', 'backazimuth', 'back azimuth', 'backcompass', 'back compass', 'backbearing', 'azm2', 'fsb', 'bs azimuth'],
    binc: ['back_inclination', 'backinclination', 'back inclination', 'backclino', 'back clino', 'inc2', 'bs inclination'],
    l: ['left', 'l'], r: ['right', 'r'], u: ['up', 'u', 'ceiling'], d: ['down', 'd', 'floor'],
    note: ['comment', 'comments', 'note', 'notes', 'remarks'], survey: ['survey', 'trip', 'survey name'], date: ['date'], team: ['team'],
    flags: ['flag', 'flags', 'type'],
  };
  function csvSplit(line, sep) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
      if (c === '"') { q = true; continue; }
      if (c === sep) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function parseCsv(text, base) {
    const fileWarn = [];
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    const meta = { date: '', team: '', decl: null, unit: null, lrudAt: 'from' };
    let header = null, sep = ',', headerLine = -1;
    const pickSep = l => [',', ';', '\t'].map(s => [s, l.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const unitIn = s => { const m = /[([]\s*(m|ft|feet|meters|metres|meter|metre)\s*[)\]]/i.exec(s); return m ? (/^f/i.test(m[1]) ? 'ft' : 'm') : null; };
    const colOf = h => {
      const k = h.toLowerCase().replace(/[([].*?[)\]]/g, '').trim();
      for (const [role, names] of Object.entries(CSV_COLS)) if (names.includes(k)) return role;
      return null;
    };
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n].trim();
      if (!l) continue;
      if (l[0] === '#' || l[0] === ';' && !/[,\t]/.test(l)) {
        const t = l.replace(/^[#;]+/, '').trim(), m = /^(\w+)\s*[:=]?\s*(.*)$/.exec(t);
        if (m) {
          const k = m[1].toLowerCase(), v = m[2].trim();
          if (k === 'date') meta.date = isoDate(v);
          else if (k === 'team') meta.team = v;
          else if (k === 'lrud') meta.lrudAt = /\bto\b/i.test(v) ? 'to' : 'from';
          else if (k === 'declination') { const d = parseFloat(v); meta.decl = isFinite(d) ? d : null; }
          else if (k === 'units' || k === 'unit') { const u = /\b(m|meters?|metres?)\b/i.test(v) ? 'm' : /\b(ft|feet)\b/i.test(v) ? 'ft' : null; if (u) meta.unit = u; }
          else if (k === 'from' && !header) {               // "# from to tape compass clino" as the header
            sep = pickSep(t); const cells = csvSplit(t, sep === ',' && !t.includes(',') ? ' ' : sep).filter(Boolean);
            const roles = cells.map(colOf);
            if (roles.includes('from') && roles.includes('len')) { header = cells; headerLine = n; }
          }
        }
        continue;
      }
      if (!header) {
        sep = pickSep(l);
        const cells = csvSplit(l, sep), roles = cells.map(colOf);
        if (roles.includes('from') && roles.includes('to') && roles.includes('len')) { header = cells; headerLine = n; continue; }
        fileWarn.push('no header row naming from, to and length columns');
        return { surveys: [], warnings: fileWarn };
      }
      break;
    }
    if (!header) { fileWarn.push('no header row naming from, to and length columns'); return { surveys: [], warnings: fileWarn }; }
    const roles = header.map(colOf);
    const hdrUnit = header.map(unitIn).find(Boolean) || null;
    const unit = meta.unit || hdrUnit;
    const bySurvey = new Map();
    const svOf = name => {
      const k = name || base;
      if (!bySurvey.has(k)) bySurvey.set(k, { name: k, date: meta.date, team: meta.team, decl: meta.decl, lenUnit: unit, lrudAt: meta.lrudAt, shots: [], splays: [], warnings: [] });
      return bySurvey.get(k);
    };
    for (let n = headerLine + 1; n < lines.length; n++) {
      const l = lines[n];
      if (!l.trim() || /^\s*#/.test(l)) continue;
      const cells = l.includes(sep) ? csvSplit(l, sep) : l.trim().split(/\s+/);
      const v = {};
      roles.forEach((role, i) => { if (role && cells[i] != null && cells[i] !== '') v[role] = cells[i]; });
      if (v.from == null && v.to == null) continue;
      const sv = svOf(v.survey);
      if (v.date && !sv.date) sv.date = isoDate(v.date);
      if (v.team && !sv.team) sv.team = v.team;
      const num = x => { if (x == null) return null; const t = String(x).trim().toLowerCase(); if (t === 'up') return 90; if (t === 'down') return -90; const f = parseFloat(t.replace(',', '.')); return isFinite(f) ? f : null; };
      const len = num(v.len);
      if (len == null) { sv.warnings.push(`line ${n + 1}: no length, row left out`); continue; }
      const flagTxt = String(v.flags || '').toLowerCase();
      const to = clean(v.to);
      if (!to || isSplayName(to) || /splay/.test(flagTxt)) {
        sv.splays.push({ from: clean(v.from), len: fmt(len), az: fmt(num(v.az)), inc: fmt(num(v.inc) == null ? 0 : num(v.inc)), note: v.note || '', line: n + 1 });
        continue;
      }
      if (isSplayName(clean(v.from))) {
        const a = num(v.az);
        sv.splays.push({ from: to, len: fmt(len), az: fmt(a == null ? null : (a + 180) % 360), inc: fmt(-(num(v.inc) || 0)), note: v.note || '', line: n + 1 });
        continue;
      }
      const sh = { from: clean(v.from), to, len: fmt(len), az: fmt(num(v.az)), inc: fmt(num(v.inc)), baz: fmt(num(v.baz)), binc: fmt(num(v.binc)),
                   l: fmt(num(v.l)), r: fmt(num(v.r)), u: fmt(num(v.u)), d: fmt(num(v.d)), note: v.note || '', line: n + 1 };
      if (/dup/.test(flagTxt)) sh.flags = 'dup'; else if (/surf/.test(flagTxt)) sh.flags = 'surface';
      sv.shots.push(sh);
    }
    return { surveys: [...bySurvey.values()].filter(s => s.shots.length || s.splays.length), warnings: fileWarn };
  }

  // ── Compass .dat ────────────────────────────────────────────────────────────
  // Same reading as desktop FLEX's compass-dat.js (FORMAT units and orders, backsights, flags, corrections).
  const MISSING = v => v == null || v <= -990;          // Compass writes -999 for "no reading"
  function datNum(tok, unit) {
    if (tok == null) return null;
    const s = String(tok).trim();
    if (unit === 'I') {
      const m = s.match(/^(-?\d+)(?:[-'\s]+(\d*\.?\d+)"?)?$/);
      if (m && m[2] != null && !MISSING(+m[1])) { const f = +m[1]; return f + (f < 0 ? -1 : 1) * (+m[2] / 12); }
    }
    const v = parseFloat(s);
    return Number.isFinite(v) && !MISSING(v) ? v : null;
  }
  function datBearing(toks, i, unit) {
    const t = toks[i];
    if (t == null) return { v: null, n: 1 };
    if (unit === 'Q') {
      let s = t, n = 1;
      if (/^[NSns]$/.test(t) && toks[i + 2] != null) { s = t + toks[i + 1] + toks[i + 2]; n = 3; }
      const m = s.match(/^([NSns])\s*(\d+(?:\.\d+)?)(?:[-:](\d+(?:\.\d+)?))?\s*([EWew])$/);
      if (m) {
        const a = +m[2] + (m[3] ? +m[3] / 60 : 0), ns = m[1].toUpperCase(), ew = m[4].toUpperCase();
        return { v: ns === 'N' ? (ew === 'E' ? a : 360 - a) : (ew === 'E' ? 180 - a : 180 + a), n };
      }
      if (/^[NSns]$/.test(t)) return { v: null, n: 1 };
    }
    const v = parseFloat(t);
    if (!Number.isFinite(v) || MISSING(v)) return { v: null, n: 1 };
    return { v: unit === 'R' ? v * 0.9 : v, n: 1 };
  }
  function datIncl(tok, unit) {
    if (tok == null) return null;
    const s = String(tok).trim();
    if (unit === 'M') {
      const m = s.match(/^(-?\d+)[-:](\d+(?:\.\d+)?)$/);
      if (m && !MISSING(+m[1])) { const d = +m[1]; return d + (/^-/.test(s) ? -1 : 1) * (+m[2] / 60); }
    }
    const v = parseFloat(s);
    if (!Number.isFinite(v) || MISSING(v)) return null;
    if (unit === 'G') return Math.atan(v / 100) * 180 / Math.PI;
    if (unit === 'R') return v * 0.9;
    return v;
  }
  function datFormat(f) {
    const s = (f || 'DDDDLUDRLADBF').trim();
    const units = { bearing: s[0] || 'D', length: s[1] || 'D', lrud: s[2] || 'D', inc: s[3] || 'D' };
    let lrudOrder = [...(s.slice(4, 8).toUpperCase())].filter(c => 'LRUD'.includes(c));
    if (lrudOrder.length !== 4) lrudOrder = ['L', 'U', 'D', 'R'];
    const rest = s.slice(8);
    const shotOrder = [...rest].filter(c => 'LAD'.includes(c));
    const backOrder = [...rest].filter(c => c === 'a' || c === 'd');
    const tail = rest.replace(/[LADad]/g, '');
    // LRUD association (the 13th character in the long form): F = at From, T = at To.
    const assoc = (s.length === 13 || s.length === 15) && /[FT]/.test(s[s.length - 1]) ? s[s.length - 1] : 'F';
    return { units, lrudOrder, shotOrder: shotOrder.length === 3 ? shotOrder : ['L', 'A', 'D'], backOrder: backOrder.length === 2 ? backOrder : ['a', 'd'],
             backsights: backOrder.length > 0 || /B/.test(tail), lrudAt: assoc === 'T' ? 'to' : 'from' };
  }
  function datDate(s) {
    const m = String(s || '').match(/(\d{1,2})\s+(\d{1,2})\s+(\d{2,4})/);
    if (!m) return '';
    let y = +m[3];
    if (m[3].length <= 2) y += y < 40 ? 2000 : 1900;
    if (+m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) return '';
    return `${y}-${String(+m[1]).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
  }
  function parseCompass(text) {
    const fileWarn = [], surveys = [];
    const src = String(text).replace(/\x1a/g, '');
    const blocks = src.split('\f');
    let lineNo = 1;
    for (const b of blocks) {
      const lines = b.split(/\r?\n/);
      const startLine = lineNo;
      lineNo += lines.length - 1;
      if (!b.trim()) continue;
      let k = 0;
      while (k < lines.length && !lines[k].trim()) k++;
      k++;                                                  // the cave name line
      const sv = { name: '', date: '', team: '', decl: null, lenUnit: 'ft', lrudAt: 'from', shots: [], splays: [], warnings: [] };
      let fm = datFormat(null), corr = [0, 0, 0], corr2 = [0, 0], headerDone = false, excluded = 0, depthInc = false;
      for (; k < lines.length; k++) {
        const ln = lines[k];
        if (!ln.trim()) continue;
        let m;
        if (!headerDone && (m = ln.match(/^\s*SURVEY NAME\s*:\s*(.*)$/i))) { sv.name = m[1].trim(); continue; }
        if (!headerDone && (m = ln.match(/^\s*SURVEY DATE\s*:\s*(.*?)(?:\s+COMMENT\s*:\s*(.*))?$/i))) { sv.date = datDate(m[1]); continue; }
        if (!headerDone && /^\s*SURVEY TEAM\s*:/i.test(ln)) { sv.team = (lines[++k] || '').trim().replace(/\s*,\s*/g, ', '); continue; }
        if (!headerDone && /^\s*DECLINATION\s*:/i.test(ln)) {
          const dm = ln.match(/DECLINATION\s*:\s*(-?[\d.]+)/i); if (dm) sv.decl = parseFloat(dm[1]) || 0;
          const fmm = ln.match(/FORMAT\s*:\s*(\S+)/i); if (fmm) fm = datFormat(fmm[1]);
          const cm = ln.match(/CORRECTIONS\s*:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/i); if (cm) corr = [+cm[1], +cm[2], +cm[3]];
          const c2 = ln.match(/CORRECTIONS2\s*:\s*(-?[\d.]+)\s+(-?[\d.]+)/i); if (c2) corr2 = [+c2[1], +c2[2]];
          continue;
        }
        if (/^\s*FROM\s+TO\b/i.test(ln)) { headerDone = true; continue; }
        if (!headerDone && /^\s*[A-Z ]+:/.test(ln)) continue;
        headerDone = true;
        const toks = ln.trim().split(/\s+/);
        if (toks.length < 5) continue;
        const sh = { from: toks[0], to: toks[1] };
        let i = 2;
        const it = {};
        for (const c of fm.shotOrder) {
          if (c === 'L') it.len = datNum(toks[i++], fm.units.length);
          else if (c === 'A') { const bb = datBearing(toks, i, fm.units.bearing); it.az = bb.v; i += bb.n; }
          else it.inc = datIncl(toks[i++], fm.units.inc);
        }
        const lr = {};
        for (const c of fm.lrudOrder) lr[c] = datNum(toks[i++], fm.units.lrud);
        if (fm.backsights) for (const c of fm.backOrder) {
          if (c === 'a') { const bb = datBearing(toks, i, fm.units.bearing); it.baz = bb.v; i += bb.n; }
          else it.binc = datIncl(toks[i++], fm.units.inc);
        }
        let rest = toks.slice(i).join(' '), flags = '';
        const fmM = rest.match(/^#\|([A-Za-z]*)#\s*/);
        if (fmM) { flags = fmM[1].toUpperCase(); rest = rest.slice(fmM[0].length); }
        if (flags.includes('X')) { excluded++; continue; }
        if (fm.units.inc === 'W') depthInc = true;
        // Lengths: metres when the FORMAT says M, else decimal feet; the length correction is in feet.
        sv.lenUnit = fm.units.length === 'M' ? 'm' : 'ft';
        const corrLen = sv.lenUnit === 'm' ? corr[2] * FT : corr[2];
        const lrK = (fm.units.lrud === 'M' ? 1 : FT) / (sv.lenUnit === 'm' ? 1 : FT);
        const lrv = c => (lr[c] == null || lr[c] < 0 ? '' : fmt(lr[c] * lrK));
        const out = Object.assign(sh, {
          len: fmt(it.len == null ? null : it.len + corrLen),
          az: fmt(it.az == null ? null : (it.az + corr[0] + 360) % 360),
          inc: fmt(depthInc ? null : (it.inc == null ? null : it.inc + corr[1])),
          baz: fmt(it.baz == null ? null : (it.baz + corr2[0] + 360) % 360),
          binc: fmt(it.binc == null || depthInc ? null : it.binc + corr2[1]),
          l: lrv('L'), r: lrv('R'), u: lrv('U'), d: lrv('D'),
          note: rest.trim(), line: startLine + k,
        });
        if (flags.includes('L')) out.flags = 'dup';
        sv.shots.push(out);
      }
      sv.lrudAt = fm.lrudAt;
      if (excluded) sv.warnings.push(`${excluded} shot${excluded > 1 ? 's' : ''} flagged X (left out of all processing) not imported`);
      if (depthInc) sv.warnings.push('inclinations are depth gauge readings: not read, shots are level');
      if (sv.shots.length) surveys.push(sv);
    }
    return { surveys, warnings: fileWarn };
  }

  // ── PocketTopo text export (.txt) ───────────────────────────────────────────
  // TRIP / DATE / DECLINATION headers, then DATA lines: from to azimuth inclination distance [< or >];
  // a line with no "to" (four values) is a splay. Metres and degrees. PLAN / ELEVATION drawings are skipped.
  function parsePocketTopo(text, base) {
    const fileWarn = [], surveys = [];
    let sv = null, inData = false, trip = 0, pendingDate = '', pendingDecl = null;
    const lines = String(text).split(/\r?\n/);
    const open = () => {
      if (!sv) { trip++; sv = { name: '', date: pendingDate, team: '', decl: pendingDecl, lenUnit: 'm', lrudAt: 'from', shots: [], splays: [], warnings: [] }; surveys.push(sv); }
      return sv;
    };
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n].trim();
      if (!l) continue;
      const up = l.toUpperCase();
      if (up === 'TRIP') { sv = null; inData = false; pendingDate = ''; pendingDecl = null; continue; }
      let m;
      if ((m = /^DATE\s+(.*)$/i.exec(l))) { pendingDate = isoDate(m[1]); if (sv && !sv.date) sv.date = pendingDate; continue; }
      if ((m = /^DECLINATION\s+(-?[\d.]+)/i.exec(l))) { pendingDecl = parseFloat(m[1]); if (sv && sv.decl == null) sv.decl = pendingDecl; continue; }
      if (up === 'DATA') { inData = true; open(); continue; }
      if (/^(PLAN|ELEVATION|FIX|REFERENCE|MAP)\b/i.test(l)) { inData = false; continue; }
      if (!inData) continue;
      const toks = l.split(/\s+/).filter(t => t !== '<' && t !== '>' && t !== '|');
      const num = t => { const v = parseFloat(t); return isFinite(v) ? v : null; };
      const s1 = open();
      if (toks.length >= 5 && num(toks[toks.length - 1]) != null && num(toks[toks.length - 2]) != null && num(toks[toks.length - 3]) != null) {
        const [from, to, az, inc, len] = toks;
        s1.shots.push({ from, to, len: fmt(num(len)), az: fmt(num(az)), inc: fmt(num(inc)), baz: '', binc: '', l: '', r: '', u: '', d: '', note: '', line: n + 1 });
      } else if (toks.length === 4 && num(toks[3]) != null) {
        const [from, az, inc, len] = toks;
        s1.splays.push({ from, len: fmt(num(len)), az: fmt(num(az)), inc: fmt(num(inc)), note: '', line: n + 1 });
      } else s1.warnings.push(`line ${n + 1} not read`);
    }
    surveys.forEach((x, i) => { x.name = surveys.length > 1 ? `${base} trip ${i + 1}` : base; });
    return finish(surveys, fileWarn);
  }

  // ── The format of a file ────────────────────────────────────────────────────
  function detect(fileName, text) {
    const ext = String(fileName || '').toLowerCase().replace(/^.*\./, '');
    const head = String(text || '').slice(0, 6000);
    if (/SURVEY NAME\s*:/i.test(head) && /DECLINATION\s*:/i.test(head)) return 'compass';
    if (/^\s*TRIP\s*$/im.test(head) && /^\s*DATA\s*$/im.test(head)) return 'pockettopo';
    if (ext === 'svx' || /^\s*\*(begin|data|units|date|team|declination|fix|title)\b/im.test(head)) return 'survex';
    if (ext === 'th' || /^\s*(centreline|centerline|survey\s+\S+)/im.test(head) && /^\s*end(centreline|centerline|survey)\b/im.test(String(text || ''))) return 'therion';
    if (ext === 'csv' || ext === 'tsv' || ext === 'txt' || /[,;\t]/.test(head)) return 'csv';
    return null;
  }
  const FORMAT_LABEL = { therion: 'Therion', survex: 'Survex', csv: 'CSV of shots', compass: 'Compass .dat', pockettopo: 'PocketTopo text' };

  function parse(fileName, text) {
    const fmtName = detect(fileName, text);
    const base = String(fileName || 'Imported survey').replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '') || 'Imported survey';
    if (!fmtName) return { format: null, surveys: [], warnings: ['not a survey file FLEX Field can read (Therion .th, Survex .svx, CSV, Compass .dat, PocketTopo .txt)'] };
    const r = fmtName === 'therion' ? parseTherion(text, base) : fmtName === 'survex' ? parseSurvex(text, base) : fmtName === 'csv' ? parseCsv(text, base)
      : fmtName === 'pockettopo' ? parsePocketTopo(text, base) : parseCompass(text);
    r.surveys.forEach((sv, i) => { if (!sv.name) sv.name = r.surveys.length > 1 ? `${base} ${i + 1}` : base; });
    return Object.assign({ format: fmtName }, r);
  }

  // Station names of a survey in the order they first appear (shots, then splay-only stations).
  function stationsOf(sv) {
    const seen = new Set(), out = [];
    const add = n => { n = clean(n); if (n && !seen.has(n)) { seen.add(n); out.push(n); } };
    sv.shots.forEach(s => { add(s.from); add(s.to); });
    sv.splays.forEach(s => add(s.from));
    return out;
  }
  // Rename stations: `map` (old → new) first, else `prefix` + old for names in `prefixed` (a Set). Returns a copy.
  function renameStations(sv, map, prefix, prefixed) {
    const nm = n => { n = clean(n); if (map && map.has(n)) return map.get(n); return prefix && (!prefixed || prefixed.has(n)) ? prefix + n : n; };
    return Object.assign({}, sv, {
      shots: sv.shots.map(s => Object.assign({}, s, { from: nm(s.from), to: nm(s.to) })),
      splays: sv.splays.map(s => Object.assign({}, s, { from: nm(s.from) })),
    });
  }
  // Length of the legs, in the survey's unit (duplicate and surface shots not counted).
  function legLength(sv) {
    return sv.shots.reduce((a, s) => a + (s.flags === 'dup' || s.flags === 'surface' ? 0 : (parseFloat(s.len) || 0)), 0);
  }

  return { parse, detect, stationsOf, renameStations, legLength, isoDate, FORMAT_LABEL,
           _parseTherion: parseTherion, _parsePocketTopo: parsePocketTopo, _parseSurvex: parseSurvex, _parseCsv: parseCsv, _parseCompass: parseCompass };
});
