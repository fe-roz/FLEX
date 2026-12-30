// Colour by → Trips and Last seen: how many known trips went through each passage, and when the last one did, over the
// whole passage (lines, station dots, walls); and the entrances they are counted from.
//
// The counting and the colours are viewer_build/libs/passage-trips.js, the same as in FLEX Field. An entrance is a station
// marked on its card (entrance.set, FlexLib "Entrances"), or one that a cave-entrance point of the project names; it is
// never guessed. Counted when one of the two is shown, in slices, and again only when surveys or entrances change.
//
//   window._caveTrips(imp, mode)   → { shot(from, to, survey), station(name, survey) } → [r, g, b]
//   window._caveTripsLegendHtml(mode)
//   window._pjPassTrips = { changed(e), cardRow(subject), isEntrance(cid, name), entrancesOf(imp), surveyDate(imp, code) }
(function () {
  'use strict';
  const A = window._pjApi, PT = window.PassageTrips;
  if (!A || !PT) return;
  const { pj, FL } = A;
  const GREY = [0.54, 0.56, 0.6], ENTRANCE = '#00e5ff', ENTRANCE_RGB = [0, 0.9, 1];
  const showing = () => { const m = window._caveColourModeNow && window._caveColourModeNow(); return m === 'trips' || m === 'seen'; };
  const imps = () => (window._caveImports || []).filter(i => i && i.parsed);
  const surveyOf = (imp, code) => (imp.parsed.surveys || []).find(s => s.code === code) || {};
  const surveyDate = (imp, code) => { const s = surveyOf(imp, code); return PT.dayOf(s.date, s.desc); };
  const surface = (imp, sg) => { const o = imp.displayOptions, s = surveyOf(imp, sg.survey || ''); return !!(sg.isSurface || (o && o.surfaceSurveys && o.surfaceSurveys[sg.survey]) || PT.isSurface(s.desc)); };
  // A cave of the project; a file that is in none counts by itself.
  const caveKey = (imp, code) => (pj.pid && A.caveFor(imp, code)) || 'file ' + imp.name;
  const node = (cave, name) => cave + '|' + name;

  // ── Entrances ──
  const tagged = () => { try { return (window._pjf ? window._pjf.scanTags() : []).filter(t => t.cid && t.station); } catch (_) { return []; } };
  /** node → true, for every entrance. */
  function entrances() {
    if (!pj.pid || !pj.P) return new Set();
    const on = new Set(tagged().map(t => node(t.cid, t.station)));
    Object.values(pj.P.entrances || {}).forEach(e => { if (e.on) on.add(node(e.cave, e.station)); else on.delete(node(e.cave, e.station)); });
    return on;
  }
  const isEntrance = (cid, name) => !!cid && entrances().has(node(cid, name));

  // ── The counts ──
  let got = null, work = null;            // { parsed (the files it is of), doors, r, shots: key → index, stations }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const shotKey = (cave, a, b, code) => cave + '|' + code + '|' + a + '|' + b;
  function shotsNow() {
    const C = window.Cesium, out = [];
    let lon0 = null, mx = 0;
    const my = 111320;
    imps().forEach(imp => {
      // Metres east, north, up from one place for every file, so files of one cave fit together.
      const conv = C && typeof imp._convertFn === 'function' ? imp._convertFn : null, memo = new Map();
      const at = p => {
        if (memo.has(p)) return memo.get(p);
        const x = conv && conv(p.n, p.e, p.v), c = x && C.Cartographic.fromCartesian(x);
        let r = [p.e, p.n, p.v];
        if (c) {
          const lon = C.Math.toDegrees(c.longitude), lat = C.Math.toDegrees(c.latitude);
          if (lon0 === null) { lon0 = [lon, lat]; mx = my * Math.cos(c.latitude); }
          r = [(lon - lon0[0]) * mx, (lat - lon0[1]) * my, c.height];
        }
        memo.set(p, r);
        return r;
      };
      const size = new Map();
      (imp.parsed.stations || []).forEach(s => {
        const l = window._caveStationLrud ? window._caveStationLrud(imp, s) : s.lrud, ok = v => typeof v === 'number' && isFinite(v) && v >= 0 && v < 90;
        if (!l || size.has(s.name) || [l.l, l.r, l.u, l.d].every(v => v === 0)) return;
        size.set(s.name, { W: ok(l.l) && ok(l.r) ? l.l + l.r : null, H: ok(l.u) && ok(l.d) ? l.u + l.d : null });
      });
      (imp.parsed.segments || []).forEach(sg => {
        const code = sg.survey || '', cave = caveKey(imp, code), skip = surface(imp, sg), day = surveyDate(imp, code), pts = sg.points.filter(p => !p.excluded);
        for (let i = 0; i + 1 < pts.length; i++) {
          const p = pts[i], q = pts[i + 1], a = p.name || '', b = q.name || '';
          out.push({ a: a ? node(cave, a) : null, b: b ? node(cave, b) : null, pa: at(p), pb: at(q), whA: size.get(a) || null, whB: size.get(b) || null, day, survey: imp.name + ' ' + code, cave, skip, key: shotKey(cave, a, b, code) });
        }
      });
    });
    return out;
  }
  const sig = () => ({ parsed: imps().map(i => i.parsed), doors: JSON.stringify([...entrances()].sort()) + '\n' + JSON.stringify(imps().map(i => [...new Set((i.parsed.segments || []).map(s => caveKey(i, s.survey || '')))])) });
  const same = (x, s) => !!x && x.doors === s.doors && x.parsed.length === s.parsed.length && x.parsed.every((p, i) => p === s.parsed[i]);
  function ensure() {
    const s = sig();
    if (same(got, s) || same(work, s)) return;
    if (work) work.cancel();
    const mine = work = s, doors = [...entrances()], shots = shotsNow();
    mine.cancel = PT.runSoon(shots, doors, r => {
      if (work !== mine) return;
      work = null;
      const byShot = new Map(), stations = new Map();
      shots.forEach((x, i) => {
        if (!r.known[i]) return;
        byShot.set(x.key, i);
        [x.a, x.b].forEach(k => {
          const t = stations.get(k) || { count: 0, maybe: 0, last: null };
          if (r.count[i] > t.count || (r.count[i] === t.count && r.maybe[i] > t.maybe)) { t.count = r.count[i]; t.maybe = r.maybe[i]; }
          if (r.last[i] && (!t.last || r.last[i] > t.last)) t.last = r.last[i];
          stations.set(k, t);
        });
      });
      got = { ...s, r, byShot, stations, doors: s.doors, door: new Set(doors), today: today(), cut: r.known.some((k, i) => !k && !shots[i].skip), undated: r.known.some((k, i) => k && !r.last[i]) };
      if (showing()) redraw();
    }).cancel;
  }
  function redraw() {
    (window._caveImports || []).forEach((imp, i) => { if (imp && imp.parsed) window._rerenderCave(i); });
    window._caveColourLegend();
  }

  // ── Colours ──
  window._caveTrips = (imp, mode) => {
    ensure();
    const d = got && got.parsed.includes(imp.parsed) ? got : null, caves = new Map();
    const caveOf = code => { if (!caves.has(code)) caves.set(code, caveKey(imp, code)); return caves.get(code); };
    const colour = (count, last) => (mode === 'trips' ? (count > 0 ? PT.colour(PT.tripsT(count)) : GREY) : last ? PT.colour(PT.seenT(last, d.r.from, d.today)) : GREY);
    return {
      shot: (a, b, code) => { const i = d ? d.byShot.get(shotKey(caveOf(code), a || '', b || '', code)) : undefined; return i === undefined ? GREY : colour(d.r.count[i], d.r.last[i]); },
      station: (name, code) => { const k = node(caveOf(code), name); if (d && d.door.has(k)) return ENTRANCE_RGB; const t = d && d.stations.get(k); return t ? colour(t.count, t.last) : GREY; },
    };
  };
  window._caveTripsLegendHtml = mode => {
    const note = t => `<div style="font-size:10px;opacity:0.75;margin-top:3px;">${t}</div>`;
    if (!pj.pid) return note('Open a project to mark the entrances that trips are counted from.');
    const row = (c, t) => `<div style="display:flex;align-items:center;gap:6px;font-size:9px;opacity:0.85;margin-top:2px;"><span style="flex:0 0 34px;height:7px;border-radius:3px;background:${c};"></span><span>${t}</span></div>`;
    if (!entrances().size) return note('Trips are counted from an entrance: click its station and press “Mark as entrance”.');
    if (!got || !got.r) return note('Counting…');
    const y0 = got.r.from ? +got.r.from.slice(0, 4) : null, y1 = +got.today.slice(0, 4);
    const ticks = mode === 'trips' ? [1, 2, 3, 5, 10, 20, 40, 80].map(n => [PT.tripsT(n), n === 80 ? '80+' : String(n)])
      : y0 === null ? [] : [0, 0.25, 0.5, 0.75, 1].map(t => [t, t === 1 ? 'now' : String(Math.round(y0 + t * (y1 - y0)))]).filter((x, i, l) => !i || x[1] !== l[i - 1][1]);
    const last = ticks.length - 1;
    return `<div style="height:8px;border-radius:3px;margin-top:3px;background:${PT.css()};"></div><div style="position:relative;height:12px;font-size:9px;opacity:0.85;">`
      + ticks.map(([t, x], i) => `<span style="position:absolute;left:${i === last ? 100 : 100 * t}%;transform:translateX(${i === 0 ? 0 : i === last ? -100 : -50}%);">${x}</span>`).join('') + '</div>'
      + row(ENTRANCE, 'Entrance') + (got.cut ? row('#8a8f98', 'No way from an entrance') : '') + (mode === 'seen' && got.undated ? row('#8a8f98', 'Survey without a date') : '');
  };

  // ── The station's card ──
  function cardRow(s) {
    if (!s || s.kind !== 'station' || !s.cave || !s.cave.cid || !s.cave.station) return null;
    const { cid, station } = s.cave, on = isEntrance(cid, station), row = A.el('div', 'pj-row');
    const t = got && showing() ? got.stations.get(node(cid, station)) : null;
    row.appendChild(A.el('span', 'pj-sub', [on ? 'Entrance' : '', t ? `${t.count} known trip${t.count === 1 ? '' : 's'}${t.maybe ? `, maybe ${t.maybe} more` : ''}${t.last ? ', last seen ' + t.last : ''}` : ''].filter(Boolean).join(' · ')));
    if (!pj.readonly) {
      const b = A.btn(on ? 'Not an entrance' : 'Mark as entrance', async () => {
        await A.record('entrance.set', FL.entranceBody(pj.P, FL.T.station(cid, station), !on));
        A.refresh('entrance.set');
      }, 'small');
      b.title = 'Known trips and last seen are counted from the entrances';
      row.appendChild(b);
    }
    return row;
  }

  let timer = 0;
  function changed(e) {
    if (e && !/^(entrance\.|cave|feature\.)/.test(e.op || '')) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!showing()) return; const was = work; ensure(); if (work !== was) window._caveColourLegend(); }, 250);
  }
  window._pjPassTrips = { changed, cardRow, isEntrance, surveyDate,
    /** The entrances among a file's stations, as "survey|name", for the phone export. */
    entrancesOf: imp => { const on = entrances(); return on.size ? (imp.parsed.stations || []).filter(s => on.has(node(caveKey(imp, s.survey || ''), s.name))).map(s => (s.survey || '') + '|' + s.name) : []; } };
  changed();
})();
