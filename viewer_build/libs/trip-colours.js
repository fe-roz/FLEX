/* trip-colours.js -- Colour by → Trips and Last seen in the portable viewer / FLEX Field (🌈 sixth and seventh mode), and the
 * entrances they are counted from.
 *
 * The counting is passage-trips.js. It is done once, in short slices, when one of the two is first shown, and again only when
 * the surveys or the entrances changed while one of them is on screen. The result is kept while the map is open.
 * An entrance is marked on its station's card (entrance.set in the project's log, so it goes along in sync files); a map
 * made by FLEX may bring marks of its own (`entrance` on a station of caves.json).
 *
 * Loaded by viewer.html before its own script; what it uses from the page is looked up when it runs. */
(function () {
  'use strict';
  const TRIPS = 5, SEEN = 6;
  const css = document.createElement('style');
  css.textContent = `
    .sh-seg + .tc-seg { margin-top: 6px; }
    .tc-bar { width: 210px; height: 9px; border-radius: 3px; margin: 5px 0 2px; }
    .tc-ticks { position: relative; width: 210px; height: 13px; opacity: .85; }
    .tc-ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
    .tc-ticks span.first { transform: none; } .tc-ticks span.last { transform: translateX(-100%); }
    .tc-tell { max-width: 210px; line-height: 1.35; margin: 4px 0 2px; color: #ffd180; }
    .tc-line { font-size: 12.5px; margin: 2px 0 6px; } .tc-line small { opacity: .65; }
  `;
  document.head.appendChild(css);

  let got = null;                  // { lines, doors (what it was counted from), r (the counts), shotOf, stations }
  let work = null;                 // the counting under way: { lines, doors, cancel }
  let maybe = null;                // maybe trips counted too
  let timer = 0;
  const showing = () => colourMode >= TRIPS;
  const maybeOn = () => (maybe === null ? (maybe = !!dispGet('tripMaybe', false)) : maybe);
  const grey = () => '#' + RAMP_UNKNOWN.getHexString();
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // ── Entrances ───────────────────────────────────────────────────────────────
  function isEntrance(st) {
    if (!st || !st.name) return false;
    const target = ffStTarget(st), own = target && ffP.entrances ? ffP.entrances[target] : null;
    return own ? own.on : !!st.entrance;
  }
  const entrances = () => { const out = []; stationMap.forEach((st, key) => { if (isEntrance(st)) out.push(key); }); return out.sort(); };
  async function setEntrance(st, on) {
    const key = st._key;
    if (!(await ffEnsureProject())) return;
    const now = stationMap.get(key) || st, target = ffStTarget(now);
    if (!target) { showToast('This cave isn’t linked to the project: ⋯ More → Project & sync'); return; }
    ffRecord('entrance.set', FL.entranceBody(ffP, target, on));
    showToast(on ? `${now.name} is an entrance now` : `${now.name} is no entrance any more`);
  }
  function entranceButton(row, st) {
    if (!st.name) return;
    const on = isEntrance(st), b = el('button', 'fp-btn tc-entrance' + (on ? ' active' : ''), on ? '🚪 Not an entrance' : '🚪 Mark as entrance');
    b.addEventListener('click', () => setEntrance(st, !on));
    row.appendChild(b);
  }

  // ── The counts ──────────────────────────────────────────────────────────────
  function shotsOfMap() {
    const at = key => { const p = stationMap.get(key).pos; return [p.x, p.y, p.z]; };
    return caveEdges.map(([a, b, , seg]) => {
      const sv = _segSurvey[seg], A = stationMap.get(a), B = stationMap.get(b);
      return { a, b, pa: at(a), pb: at(b), whA: stationWH(A), whB: stationWH(B), day: sv.day, survey: sv.first + ' ' + sv.name, cave: sv.cave, skip: PassageTrips.isSurface(sv.name) };
    });
  }
  const current = () => (got && got.lines === caveLines ? got : null);
  /** The counts as they are now, or null while there are none. Starts the counting when something changed. */
  function data() {
    if (!ffReady) return null;                     // the project's marks are still being read
    const doors = JSON.stringify(entrances());
    const fresh = x => x && x.lines === caveLines && x.doors === doors;
    if (fresh(got) || !caveLines) return current();
    if (!fresh(work)) {
      if (work) work.cancel();
      const lines = caveLines, shots = shotsOfMap();
      const mine = work = { lines, doors };
      mine.cancel = PassageTrips.runSoon(shots, JSON.parse(doors), r => {
        if (work !== mine) return;
        work = null;
        const shotOf = new Int32Array(_segSurvey.length).fill(-1), stations = new Map();
        caveEdges.forEach(([, , , seg], i) => { for (let s = seg, end = i + 1 < caveEdges.length ? caveEdges[i + 1][3] : shotOf.length; s < end; s++) shotOf[s] = i; });
        caveEdges.forEach(([a, b], i) => [a, b].forEach(k => {       // a station: the busiest and the latest of its shots
          if (!r.known[i]) return;
          const s = stations.get(k) || { count: 0, maybe: 0, last: null };
          if (r.count[i] > s.count || (r.count[i] === s.count && r.maybe[i] > s.maybe)) { s.count = r.count[i]; s.maybe = r.maybe[i]; }
          if (r.last[i] && (!s.last || r.last[i] > s.last)) s.last = r.last[i];
          stations.set(k, s);
        }));
        got = { lines, doors, r, shotOf, stations, today: today(), any: r.known.some(Boolean), cut: r.known.some((k, i) => !k && !shots[i].skip), undated: r.known.some((k, i) => k && !r.last[i]) };
        if (showing()) { applyColourMode(); if (routes.length) routeApplyAlpha(); }
        const st = _selMesh && _selMesh._station;
        if (st && infoPanel.classList.contains('open')) ffRefreshCard();
      }).cancel;
    }
    return current();       // (a mark changed: the old counts stay up until the new ones are in)
  }
  /** Something in the project changed: count again if that touches the counts and they are on screen. */
  function changed() {
    if (!showing() || timer) return;
    timer = setTimeout(() => { timer = 0; if (!showing()) return; const was = work; data(); if (work !== was) applyColourMode(); }, 0);
  }

  // ── Colours ─────────────────────────────────────────────────────────────────
  /** Where a shot or a station is on the ramp, or null: nothing known. */
  function place(d, mode, count, more, last) {
    if (mode === TRIPS) return count > 0 ? PassageTrips.tripsT(count + (maybeOn() ? more : 0)) : null;
    return last ? PassageTrips.seenT(last, d.r.from, d.today) : null;
  }
  /** Colours per vertex of the lines or the walls. */
  function colours(obj, mode) {
    const d = data(), was = obj.userData.tripsOf;
    if (was && was.d === d && was.mode === mode && was.maybe === maybeOn()) return was.rgb;
    const n = obj.geometry.attributes.position.count, rgb = new Float32Array(3 * n), none = RAMP_UNKNOWN.toArray();
    const ofShot = d ? caveEdges.map((_, i) => { const t = d.r.known[i] ? place(d, mode, d.r.count[i], d.r.maybe[i], d.r.last[i]) : null; return t === null ? none : PassageTrips.colour(t); }) : [];
    const map = obj === caveLines || !d ? null : wallShotMap();
    for (let v = 0; v < n; v++) {
      const seg = obj === caveLines ? v >> 1 : map ? map.segIdx[v] : -1, c = (d && seg >= 0 && ofShot[d.shotOf[seg]]) || none;
      rgb[3 * v] = c[0]; rgb[3 * v + 1] = c[1]; rgb[3 * v + 2] = c[2];
    }
    obj.userData.tripsOf = { d, mode, maybe: maybeOn(), rgb };
    return rgb;
  }
  const ENTRANCE = '#00e5ff';
  function station(st, mode) {
    if (isEntrance(st)) return ENTRANCE;
    const d = current(), s = d && d.stations.get(st._key), t = s ? place(d, mode, s.count, s.maybe, s.last) : null;
    return t === null ? grey() : PassageTrips.hex(t);
  }

  // ── Legend, Display sheet, station card ─────────────────────────────────────
  function legend(title, box, mode) {
    const d = data();
    title.textContent = mode === TRIPS ? (maybeOn() ? 'Known trips, maybes counted' : 'Known trips') : 'Last seen';
    box.textContent = '';
    const row = (colour, text) => { const r = el('div', 'dl-hrow'), c = el('span', 'dl-chip'); c.style.background = colour; r.append(c, el('span', '', text)); box.appendChild(r); };
    const doors = JSON.parse(work ? work.doors : d ? d.doors : '[]').length;
    if (ffReady && !doors && !work) box.appendChild(el('div', 'tc-tell', 'Trips are counted from an entrance. Tap its station and press 🚪 Mark as entrance.'));
    else if (!d) box.appendChild(el('div', 'tc-tell', 'Counting…'));
    else {
      const bar = el('div', 'tc-bar'), ticks = el('div', 'tc-ticks');
      bar.style.background = PassageTrips.css();
      const list = mode === TRIPS ? [1, 2, 3, 5, 10, 20, 40, 80].map(n => [PassageTrips.tripsT(n), n === 80 ? '80+' : String(n)]) : d.r.from ? years(d) : [];
      list.forEach(([t, text], i) => { const s = el('span', i === 0 ? 'first' : i === list.length - 1 ? 'last' : '', text); s.style.left = (i === list.length - 1 ? 100 : 100 * t) + '%'; ticks.appendChild(s); });
      box.append(bar, ticks);
      row(ENTRANCE, doors === 1 ? 'Entrance' : 'Entrances');
      if (d.cut) row(grey(), 'No way from an entrance on this map');
      if (mode === SEEN && d.undated) row(grey(), 'Survey without a date');
    }
  }
  /** Up to five years along the scale, from the oldest survey to now. */
  function years(d) {
    const y0 = +d.r.from.slice(0, 4), y1 = +d.today.slice(0, 4);
    if (y1 - y0 < 5) return [[0, d.r.from.slice(0, 7)], [1, 'now']];
    const step = [1, 2, 5, 10, 20, 25, 50].find(s => (y1 - y0) / s <= 5) || 100, out = [[0, String(y0)]];
    for (let y = Math.ceil((y0 + step * 0.6) / step) * step; y < y1; y += step) { const t = PassageTrips.seenT(y + '-01-01', d.r.from, d.today); if (t < 0.84) out.push([t, String(y)]); }
    return out.concat([[1, 'now']]);
  }
  function sheet(ui) {
    ui.seg(['Trips', 'Last seen'], colourMode - TRIPS, i => { colourMode = TRIPS + i; applyColourMode(); if (routes.length) routeApplyAlpha(); ui.rerender(); }, [!caveLines, !caveLines]).classList.add('tc-seg');
    if (colourMode === TRIPS) ui.chips([['❔', 'Count “maybe” trips', maybeOn(), on => { maybe = on; applyColourMode(); if (routes.length) routeApplyAlpha(); }]]);
  }
  /** On a station's card, once the counts are there. */
  function stationLine(box, st) {
    if (isEntrance(st)) box.appendChild(el('div', 'tc-line', '🚪 Entrance'));
    const s = current() ? current().stations.get(st._key) : null;
    if (!s || !s.count) return;
    const line = el('div', 'tc-line', `👣 ${s.count} known trip${s.count === 1 ? '' : 's'}`);
    line.appendChild(el('small', '', `${s.maybe ? `, maybe ${s.maybe} more` : ''}${s.last ? ` · last seen ${s.last}` : ' · no date'}`));
    box.appendChild(line);
  }

  window.TripColours = { colours, station, legend, sheet, stationLine, entranceButton, isEntrance, changed, maybeOn, data };
})();
