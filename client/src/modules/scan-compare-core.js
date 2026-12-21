/* scan-compare-core.js — the rules of the scan compare view (scan-compare.js), no DOM.
 *
 * The compare view puts a survey's shots, as its survey file (Compass .dat) has them, beside the scanned pages
 * tagged to that survey. This file holds what needs no screen:
 *   - which pages belong to a survey (tags on the document or on a page: the survey, its stations, a range)
 *   - which surveys a page is about (to open the view from a page in Documents)
 *   - which .dat file holds a survey (the survey's name, as the PLT the cave was loaded from has it)
 *   - the shot rows: splays, shots left out (Compass flags L and X), the survey's length, corrections on top
 *   - typed corrections checked and cleaned, the declination check
 *   - where a shot is written on a page, from the marks a person made (interpolated between two marks)
 *
 * Classic script (window._scanCore) and CommonJS (tools/test_scan_compare.js loads it with tools/load_classic.js).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root._scanCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FT = 0.3048;
  const PAPER = ['notes', 'sketches'];                 // document groups whose pages are scans (flexlib DOC_GROUPS)
  const STATUS = [
    { v: '', label: 'Not looked at', tip: 'Nobody has read this page into shots yet' },
    { v: 'digitized', label: 'Digitized', tip: 'Its shots are in a survey file (typed by a person, or read by the AI pass)' },
    { v: 'confirmed', label: 'Confirmed', tip: 'You looked at this page and its shots and they agree. Only a person sets this; who checked it and when is kept (“Checked by”).' },
    { v: 'noshots', label: 'No shots', tip: 'A sketch or page with no shots on it: nothing to digitize' },
  ];
  const statusLabel = v => (STATUS.find(s => s.v === (v || '')) || STATUS[0]).label;

  // A survey's name as the PLT has it (Compass writes spaces as "_" there; FLEX's own DAT → PLT does the same).
  const surveyKey = name => String(name == null ? '' : name).trim().replace(/\s+/g, '_');
  const sameSurvey = (a, b) => surveyKey(a).toLowerCase() === surveyKey(b).toLowerCase();

  // ── Pages of a survey ─────────────────────────────────────────────────────
  // docs: the project's documents (flexlib docsOf); cid, code: the survey; stations: its station names (Set or array).
  // A page belongs when its own tags name the survey, one of its stations or a range touching them; a document's
  // tags count for its pages that have no tags of their own. Only Survey notes and Sketches (scans), not photos.
  // → [{ doc, i, h, page, via: 'survey' | 'station' | 'area' }] in document order, then page order.
  function surveyPages(FL, docs, cid, code, stations) {
    const names = stations ? new Set(stations) : new Set(), ix = FL.areaIndex(names);
    const hit = t => {
      const p = FL.parseTarget(t);
      if (p.cave !== cid) return '';
      if (p.kind === 'survey') return sameSurvey(p.code, code) ? 'survey' : '';
      if (p.kind === 'station') return names.has(p.name) ? 'station' : '';
      if (p.kind === 'area') return FL.areaTouches(p.spec, ix) ? 'area' : '';
      return '';
    };
    const best = list => { let v = ''; (list || []).forEach(t => { const h = hit(t); if (h === 'survey' || (h && !v)) v = h; }); return v; };
    const out = [];
    (docs || []).forEach(d => {
      if (!d || d.deleted) return;
      const docVia = best(d.tagList || Object.keys(d.tags || {}));
      (d.pages || []).forEach((pg, i) => {
        if (!pg || pg.ext === 'pdf') return;                       // a PDF page has no image to mark (open it from Documents)
        if (!PAPER.includes(FL.pageGroup(d, pg))) return;
        const own = pg.targets && pg.targets.length;
        const via = own ? best(pg.targets) : docVia;
        if (via) out.push({ doc: d, i, h: pg.h, page: pg, via });
      });
    });
    return out;
  }
  // The surveys a page is about: its own tags, else its document's. surveysOfCave(cid) → [{ code, stations: [names] }].
  // → [{ cid, code }] (a station or range names every survey of the cave that has one of its stations).
  function pageSurveys(FL, d, i, surveysOfCave) {
    const pg = d && d.pages && d.pages[i];
    if (!pg) return [];
    const tags = pg.targets && pg.targets.length ? pg.targets : (d.tagList || Object.keys(d.tags || {}));
    const out = [], seen = new Set();
    const add = (cid, code) => { const k = cid + '|' + code; if (!seen.has(k)) { seen.add(k); out.push({ cid, code }); } };
    tags.forEach(t => {
      const p = FL.parseTarget(t);
      if (p.kind === 'survey' && p.cave) add(p.cave, p.code);
      else if ((p.kind === 'station' || p.kind === 'area') && p.cave) {
        (surveysOfCave(p.cave) || []).forEach(s => {
          const has = p.kind === 'station' ? s.stations.includes(p.name) : FL.areaTouches(p.spec, FL.areaIndex(s.stations));
          if (has) add(p.cave, s.code);
        });
      }
    });
    return out;
  }

  // ── Which survey file ─────────────────────────────────────────────────────
  // dats: [{ path, dat }] (dat: compass-dat.js parseDat). → [{ path, si, survey, score }] best first: the survey's name
  // must match; a file whose cave name or folder names the cave, and files under Survey Data/, come first.
  function findSurvey(dats, code, caveName) {
    const cn = String(caveName || '').trim().toLowerCase();
    const out = [];
    (dats || []).forEach(({ path, dat }) => {
      ((dat && dat.surveys) || []).forEach((sv, si) => {
        if (!sameSurvey(sv.name, code)) return;
        let score = 0;
        if (cn && String(sv.cave || dat.caveName || '').trim().toLowerCase() === cn) score += 4;
        if (cn && String(path).toLowerCase().includes(cn)) score += 2;
        if (/^survey data\//i.test(String(path))) score += 1;
        out.push({ path, si, survey: sv, score });
      });
    });
    return out.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.si - b.si));
  }
  // Is a file one to look in? .dat anywhere in the project folder but FLEX's own outputs, not too big.
  const isDatPath = (p, size) => /\.dat$/i.test(String(p)) && !/^FLEX\//i.test(String(p)) && !(size > 8 << 20);

  // ── Shot rows ─────────────────────────────────────────────────────────────
  // A splay: a shot to no station ("", "-", "*", "."), or to a name ending in "-" (a common splay convention).
  const isSplay = sh => { const t = String((sh && sh.to) || '').trim(); return !t || /^[-*.]+$/.test(t) || /-$/.test(t); };
  const ROW_FIELDS = ['from', 'to', 'len', 'az', 'inc', 'baz', 'binc', 'l', 'r', 'u', 'd'];
  const NUMERIC = { len: 1, az: 1, inc: 1, baz: 1, binc: 1, l: 1, r: 1, u: 1, d: 1 };
  // A survey (parseDat) → rows: { n, from, to, len, az, inc, baz, binc, l, r, u, d, flags, comment, splay, skip, out }.
  // skip: left out of the length (flag L or X, or a splay); out: left out of everything (flag X).
  function rowsOf(sv) {
    return ((sv && sv.shots) || []).map((sh, n) => {
      const lr = sh.lrud || {};
      const flags = String(sh.flags || '');
      const splay = isSplay(sh);
      return { n, from: String(sh.from || ''), to: String(sh.to || ''), len: v(sh.len), az: v(sh.az), inc: v(sh.inc), baz: v(sh.baz), binc: v(sh.binc),
        l: v(lr.L), r: v(lr.R), u: v(lr.U), d: v(lr.D), flags, comment: String(sh.comment || ''), splay,
        out: /X/.test(flags), skip: splay || /[LX]/.test(flags) };
    });
  }
  const v = x => (x == null || !Number.isFinite(+x) ? null : +x);
  // Units the file's values are in (FORMAT): lengths in feet (D, I) or metres (M); azimuth and inclination as read.
  const lenUnit = sv => (sv && sv.format && sv.format.units && sv.format.units.length === 'M' ? 'm' : 'ft');
  const lrudUnit = sv => (sv && sv.format && sv.format.units && sv.format.units.lrud === 'M' ? 'm' : 'ft');
  const hasBacksights = (sv, rows) => !!(sv && sv.format && sv.format.backsights) || (rows || []).some(r => r.baz != null || r.binc != null);

  // A fix's id for one value of one shot: "<file>|<survey>|<n>|<field>" (n = -1: the survey's own value).
  const shotKey = (file, survey, n) => String(file) + '|' + String(survey) + '|' + n;
  const fixId = (file, survey, n, field) => shotKey(file, survey, n) + '|' + field;
  // The fixes found again on the rows: a fix belongs to row n when that row still has the fix's stations; else the
  // first row with them (shots added above it in the file). → { byRow: Map(n → { field → fix }), lost: [fix], survey: { field → fix } }
  function placeFixes(rows, fixes) {
    const byRow = new Map(), lost = [], survey = {};
    (fixes || []).forEach(f => {
      if (f.n < 0) { survey[f.field] = f; return; }
      let r = rows[f.n];
      const same = x => x && (!f.from || x.from === f.from || f.field === 'from') && (!f.to || x.to === f.to || f.field === 'to');
      if (!same(r)) r = rows.find(same);
      if (!r) { lost.push(f); return; }
      const m = byRow.get(r.n) || byRow.set(r.n, {}).get(r.n);
      m[f.field] = f;
    });
    return { byRow, lost, survey };
  }
  // A row with its corrections on top: the value shown, and fixed: { field → was }.
  function fixedRow(r, fx) {
    const out = Object.assign({}, r, { fixed: {} });
    Object.keys(fx || {}).forEach(k => {
      const f = fx[k], now = f.now;
      out.fixed[k] = f.was;
      out[k] = NUMERIC[k] ? (now === '' ? null : +now) : now;
    });
    if (out.fixed.to != null) { out.splay = isSplay(out); out.skip = out.splay || /[LX]/.test(out.flags); }
    return out;
  }
  // The survey's length in metres (and in its own unit), splays and flagged shots left out.
  function surveyLength(rows, unit) {
    let s = 0, splays = 0, left = 0;
    (rows || []).forEach(r => {
      if (r.splay) { splays++; return; }
      if (r.skip) { left++; return; }
      if (r.len != null) s += r.len;
    });
    return { own: s, m: unit === 'm' ? s : s * FT, splays, left };
  }

  // A typed value for a field → { ok, now (text as stored), msg }. Station names: any text without spaces.
  // Numbers: lengths ≥ 0, azimuth 0–360, inclination −90–90, LRUD ≥ 0; "-" or empty = no reading.
  function cleanValue(field, text) {
    const t = String(text == null ? '' : text).trim();
    if (field === 'from' || field === 'to') {
      if (field === 'from' && !t) return { ok: false, msg: 'A shot needs a From station' };
      if (/\s/.test(t)) return { ok: false, msg: 'Station names have no spaces' };
      return { ok: true, now: t };
    }
    if (field === 'declination') {
      const x = parseFloat(t.replace(',', '.'));
      if (!Number.isFinite(x) || Math.abs(x) > 60) return { ok: false, msg: 'Declination in degrees, east positive' };
      return { ok: true, now: String(round(x, 2)) };
    }
    if (!NUMERIC[field]) return { ok: false, msg: 'Not a field of a shot' };
    if (!t || t === '-' || t === '--') return { ok: true, now: '' };
    const x = parseFloat(t.replace(',', '.'));
    if (!Number.isFinite(x) || !/^[-+]?\d*[.,]?\d*$/.test(t)) return { ok: false, msg: 'Not a number' };
    if ((field === 'az' || field === 'baz') && (x < 0 || x > 360)) return { ok: false, msg: 'Azimuth is 0 to 360' };
    if ((field === 'inc' || field === 'binc') && (x < -90 || x > 90)) return { ok: false, msg: 'Inclination is −90 to 90' };
    if (x < 0 && !(field === 'inc' || field === 'binc')) return { ok: false, msg: 'Not below 0' };
    return { ok: true, now: String(x) };
  }
  const round = (x, k) => { const m = Math.pow(10, k); return Math.round(x * m) / m; };
  // How a value is shown: numbers to two decimals (no trailing zeros past one), no reading as "–".
  function fmt(x) {
    if (x == null || x === '') return '–';
    if (typeof x === 'string') return x;
    return x.toFixed(2).replace(/\.?0+$/, '');
  }

  // ── Declination ───────────────────────────────────────────────────────────
  // The file's declination against the model's (WMM) for the survey's date. A difference of half a degree or more is
  // worth a look.
  function declCheck(fileDecl, model) {
    if (model == null || !Number.isFinite(+model)) return { known: false };
    const d = round((+fileDecl || 0) - (+model), 2);
    return { known: true, file: round(+fileDecl || 0, 2), model: round(+model, 2), diff: d, warn: Math.abs(d) >= 0.5 };
  }
  // A survey's date (parseDat: { m, d, y }) as a fractional year for the model, and as text.
  const yearOf = dt => (dt && dt.y ? dt.y + ((dt.m || 1) - 1) / 12 : null);
  const dateText = dt => (dt && dt.y ? dt.y + '-' + String(dt.m || 1).padStart(2, '0') + '-' + String(dt.d || 1).padStart(2, '0') : '');

  // ── Where a shot is written on a page ────────────────────────────────────
  // pins: [{ n, y }] on one page (y 0–1). → { y, h, est } for row n: its own mark, else interpolated (or carried on
  // past the ends, up to 8 rows) between the two nearest marks; null when the page has fewer than two marks.
  // h: the height of one row (from the marks), at least 1.2 % of the page.
  function rowBand(pins, n) {
    const ps = (pins || []).filter(p => Number.isFinite(p.y)).slice().sort((a, b) => a.n - b.n);
    const own = ps.find(p => p.n === n);
    let step = null;
    if (ps.length >= 2) {
      const a = ps[0], b = ps[ps.length - 1];
      if (b.n !== a.n) step = (b.y - a.y) / (b.n - a.n);
    }
    const h = Math.max(0.012, Math.min(0.08, step != null ? Math.abs(step) : 0.03));
    if (own) return { y: own.y, h, est: false };
    if (step == null) return null;
    let lo = null, hi = null;
    ps.forEach(p => { if (p.n < n) lo = p; if (p.n > n && !hi) hi = p; });
    let y;
    if (lo && hi) y = lo.y + (hi.y - lo.y) * (n - lo.n) / (hi.n - lo.n);
    else {
      const ref = lo || hi;
      if (Math.abs(n - ref.n) > 8) return null;
      y = ref.y + step * (n - ref.n);
    }
    if (y < 0 || y > 1) return null;
    return { y, h, est: true };
  }

  return { FT, STATUS, statusLabel, surveyKey, sameSurvey, surveyPages, pageSurveys, findSurvey, isDatPath, isSplay, ROW_FIELDS, NUMERIC,
    rowsOf, lenUnit, lrudUnit, hasBacksights, shotKey, fixId, placeFixes, fixedRow, surveyLength, cleanValue, fmt, declCheck, yearOf, dateText, rowBand };
});
