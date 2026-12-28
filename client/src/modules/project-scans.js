// Colour by → Scans: green where the open project has a survey scan of a shot,
// red where it is missing, over the whole passage (lines, station dots, walls).
//
// A scan is a document in Survey notes or Sketches, tagged to a station, a range
// of stations, a survey or a segment (FlexLib.scanCover / scanShots, the rules
// FLEX Field uses too). Grey: a cave that is not in the project.
//
//   window._caveScans(imp)        → { shot(from, to, survey), station(name, survey) } → [r, g, b],
//                                   or null with no project (survey colours)
//   window._caveScanLegendHtml()  the legend under Colour by
//   window._pjScans.changed()     documents, links or caves changed: redraws the caves whose colours did
(function () {
  'use strict';
  const A = window._pjApi;
  if (!A) return;
  const { pj, FL } = A;
  const HAVE = '#3ccf6e', MISSING = '#ff3b47', OUTSIDE = '#7c8088';
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
  const COL = { have: rgb(HAVE), missing: rgb(MISSING), outside: rgb(OUTSIDE) };
  const key = (a, b, code) => code + '|' + a + '|' + b;
  const imps = () => (window._caveImports || []).filter(i => i && i.parsed);
  const surface = (imp, sg) => { const o = imp.displayOptions; return !!(sg.isSurface || (o && o.surfaceSurveys && o.surfaceSurveys[sg.survey])); };

  let caves = new Map(), parsed = [];               // cave id → its answer, until something changes
  function forCave(cid) {
    const now = imps().map(i => i.parsed);
    if (now.length !== parsed.length || now.some((p, i) => p !== parsed[i])) { caves = new Map(); parsed = now; }
    let c = caves.get(cid);
    if (c) return c;
    const cover = FL.scanCover(pj.D, cid), segs = FL.segmentIndex(pj.P, cid), shots = [];
    A.partsOf(cid).forEach(({ imp, codes }) => (imp.parsed.segments || []).forEach(sg => {
      if (!codes.has(sg.survey || '')) return;
      const pts = sg.points.filter(p => !p.excluded);
      for (let i = 0; i + 1 < pts.length; i++) {
        const p = pts[i], q = pts[i + 1];
        shots.push({ a: p.name || '', b: q.name || '', code: sg.survey || '', len: surface(imp, sg) ? 0 : Math.hypot(q.e - p.e, q.n - p.n, q.v - p.v) });
      }
    }));
    c = { cover, segs, have: new Set(), len: 0, got: 0 };
    FL.scanShots(cover, shots, segs).forEach((yes, i) => {
      const s = shots[i];
      c.len += s.len;
      if (yes) { c.got += s.len; c.have.add(key(s.a, s.b, s.code)); }
    });
    caves.set(cid, c);
    return c;
  }

  // The colours of one loaded file; `sig` changes when any of them does.
  function answer(imp) {
    if (!pj.pid) return null;
    const by = new Map();
    const caveOf = code => { if (!by.has(code)) { const cid = A.caveFor(imp, code); by.set(code, cid ? forCave(cid) : null); } return by.get(code); };
    return {
      shot: (a, b, code) => { const c = caveOf(code); return !c ? COL.outside : c.have.has(key(a || '', b || '', code)) ? COL.have : COL.missing; },
      station: (name, code) => {
        const c = caveOf(code);
        if (!c) return COL.outside;
        return c.cover.has(name) || c.cover.codes.has(code) || (c.segs.station.get(name) || []).some(id => c.cover.segs.has(id)) ? COL.have : COL.missing;
      },
    };
  }
  function signature(imp) {
    const c = answer(imp);
    if (!c) return '';
    let h = 0;
    const mix = x => { h = (Math.imul(h, 31) + (x === COL.have ? 1 : x === COL.missing ? 2 : 3)) | 0; };
    (imp.parsed.segments || []).forEach(sg => {
      const pts = sg.points.filter(p => !p.excluded);
      for (let i = 0; i + 1 < pts.length; i++) mix(c.shot(pts[i].name, pts[i + 1].name, sg.survey || ''));
    });
    (imp.parsed.stations || []).forEach(s => mix(c.station(s.name, s.survey || '')));
    return pj.pid + ':' + h;
  }
  const drawn = new WeakMap();                      // file → the signature it was last drawn with
  window._caveScans = imp => { drawn.set(imp, signature(imp)); return answer(imp); };

  window._caveScanLegendHtml = () => {
    if (!pj.pid) return '';
    const row = (c, t) => `<div style="display:flex;align-items:center;gap:6px;font-size:9px;opacity:0.85;margin-top:2px;"><span style="flex:0 0 34px;height:7px;border-radius:3px;background:${c};"></span><span>${t}</span></div>`;
    const note = t => `<div style="font-size:9px;opacity:0.6;margin-top:2px;">${t}</div>`;
    const ids = new Set();
    let outside = false;
    imps().forEach(imp => (imp.parsed.segments || []).forEach(sg => { const cid = A.caveFor(imp, sg.survey || ''); if (cid) ids.add(cid); else outside = true; }));
    let len = 0, got = 0, loose = 0;
    ids.forEach(id => { const c = forCave(id); len += c.len; got += c.got; loose += c.cover.loose; });
    const pc = !len ? 0 : got >= len ? 100 : got > 0 ? Math.min(99, Math.max(1, Math.round(100 * got / len))) : 0;
    return (ids.size ? row(HAVE, `Have a survey scan (${pc}% of the length)`) + row(MISSING, 'Missing') : '')
      + (outside ? row(OUTSIDE, 'Not in a cave of this project') : '')
      + note('Survey notes and sketches tagged to stations or surveys in this project.')
      + (loose ? note(`${loose} document${loose === 1 ? ' is' : 's are'} tagged to a whole cave, so ${loose === 1 ? 'it does' : 'they do'} not count: tag the stations.`) : '');
  };

  let timer = null;
  function changed() {
    caves = new Map();
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (typeof window._caveColourModeNow !== 'function' || window._caveColourModeNow() !== 'scan') return;
      (window._caveImports || []).forEach((imp, i) => { if (imp && imp.parsed && drawn.get(imp) !== signature(imp)) window._rerenderCave(i); });
      window._caveColourLegend();
    }, 250);
  }
  window._pjScans = { changed };
  changed();
})();
