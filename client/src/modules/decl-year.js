// decl-year.js — which date a cave's magnetic declination belongs to.
//
// A placed survey is turned by one declination. It used to be looked up for
// today's year whatever the survey's age, so an old survey got today's
// declination (several degrees off after a few decades in places). The right
// date is the survey's own: the dated survey (PLT "N" line) that holds the
// anchor station, else the earliest dated survey in the file, else today.
// /api/declination answers for any year 1900-2030 (WMM2025 for 2025-2030,
// IGRF-14 before).
//
// window._declYear = { surveyDateFor, decimalYear, declYearFor }; module.exports the same (tools/test_decl_year.js).
(function () {
  'use strict';
  const isoOk = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

  /** The survey date for the declination: { iso, code, how: 'station' | 'earliest' } or null. */
  function surveyDateFor(parsed, stationName, surveyCode) {
    const surveys = (parsed && parsed.surveys) || [];
    const dated = surveys.filter(s => s && isoOk(s.date));
    if (!dated.length) return null;
    let code = surveyCode || '';
    if (!code && stationName && parsed.stations) {
      const name = String(stationName).trim();
      const st = parsed.stations.find(s => s.name === name) || parsed.stations.find(s => s.name === name.split(/[./]/)[1]);
      if (st) code = st.survey || '';
    }
    const own = code ? dated.find(s => s.code === code) : null;
    if (own) return { iso: own.date, code: own.code, how: 'station' };
    const first = dated.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)[0];
    return { iso: first.date, code: first.code, how: 'earliest' };
  }

  /** '1995-07-02' -> 1995.5 (the year's fraction by day). */
  function decimalYear(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const start = Date.UTC(y, 0, 1), end = Date.UTC(y + 1, 0, 1), at = Date.UTC(y, Math.max(0, m - 1), Math.max(1, d));
    return +(y + (at - start) / (end - start)).toFixed(3);
  }

  /** { year (decimal), label } for the declination of a placed survey; today when the file has no dates. */
  function declYearFor(parsed, stationName, surveyCode, now) {
    const s = surveyDateFor(parsed, stationName, surveyCode);
    if (s) {
      const y = decimalYear(s.iso), c = Math.min(2030.99, Math.max(1900, y));   // the models cover 1900-2030
      return { year: c, label: (s.how === 'station' ? 'survey ' : 'earliest survey, ') + s.code + ', ' + s.iso + (c !== y ? ' (model taken at ' + Math.floor(c) + ')' : ''), iso: s.iso };
    }
    const t = now || new Date();
    return { year: t.getFullYear(), label: 'today (no survey dates in the file)', iso: null };
  }

  const api = { surveyDateFor, decimalYear, declYearFor };
  if (typeof window !== 'undefined') window._declYear = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
