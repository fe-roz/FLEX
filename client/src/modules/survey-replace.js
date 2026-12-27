// What "Replace survey file…" (cave-import.js) works out before a newer survey file takes a loaded cave's place.
// Pure: no DOM, no Cesium. Tests: tools/test_replace_breakout.js.
//
// A Breakout file has no survey codes: breakout.js numbers its trips by their order (T0001, T0002, …). FLEX hangs
// colours, hidden and surface surveys, which cave of the file a survey belongs to, and tags on those codes, so a trip
// put in before the others would move all of it one trip along. keepSurveyCodes() gives every trip that was in the
// old file the code it had, and new trips codes nobody had.

const FT = 0.3048;
const surveysOf = parsed => {
  const m = new Map();
  const at = c => { if (!m.has(c)) m.set(c, { code: c, desc: '', shots: new Set() }); return m.get(c); };
  (parsed.surveys || []).forEach(s => { const x = at(s.code); x.desc = x.desc || s.desc || ''; });
  (parsed.segments || []).forEach(sg => {
    const x = at(sg.survey || '');
    for (let i = 1; i < sg.points.length; i++) {
      const a = sg.points[i - 1].name, b = sg.points[i].name;
      if (a && b) x.shots.add(a < b ? a + '|' + b : b + '|' + a);
    }
  });
  return [...m.values()];
};
const shared = (a, b) => { let n = 0; a.shots.forEach(s => { if (b.shots.has(s)) n++; }); return n; };

/** newText (Compass PLT text made from a Breakout file) with the old file's survey codes.
 *  → { text, added: [{ code, desc }], gone: [{ code, desc }], kept } */
export function keepSurveyCodes(oldParsed, newParsed, newText) {
  const O = surveysOf(oldParsed).filter(s => s.code), N = surveysOf(newParsed).filter(s => s.code);
  const to = new Map(), used = new Set();
  const take = (n, o) => { to.set(n.code, o.code); used.add(o.code); };
  // Best pairs first. The same name and date is the same trip; else the trips that share most of their shots.
  const pass = (list, score) => {
    const pairs = [];
    N.forEach(n => { if (!to.has(n.code)) O.forEach(o => { if (used.has(o.code)) return; const s = score(n, o); if (s > 0) pairs.push([s, n, o]); }); });
    pairs.sort((a, b) => b[0] - a[0]).forEach(([, n, o]) => { if (!to.has(n.code) && !used.has(o.code)) take(n, o); });
  };
  pass(N, (n, o) => (n.desc && n.desc === o.desc ? 1 + shared(n, o) : 0));
  pass(N, (n, o) => { const k = shared(n, o), least = Math.min(n.shots.size, o.shots.size); return least && k / least >= 0.5 ? k : 0; });
  const all = new Set(O.map(o => o.code));
  let next = O.reduce((m, o) => { const k = /^T(\d+)$/.exec(o.code); return k ? Math.max(m, +k[1]) : m; }, 0) + 1;
  const added = [];
  N.forEach(n => {
    if (to.has(n.code)) return;
    let c; do c = 'T' + String(next++).padStart(4, '0'); while (all.has(c));
    to.set(n.code, c);
    added.push({ code: c, desc: n.desc });
  });
  const text = String(newText).replace(/^N(\S+)/gm, (l, c) => (to.has(c) ? 'N' + to.get(c) : l));
  return { text, added, gone: O.filter(o => !used.has(o.code)).map(o => ({ code: o.code, desc: o.desc })), kept: used.size };
}

const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
export const stationMap = parsed => { const m = new Map(); (parsed.stations || []).forEach(s => { if (s.name && !m.has(s.name)) m.set(s.name, s); }); return m; };

/** How far the whole new file sits from the old one, in the files' own coordinates (metres to add to the new one to
 *  put it back): the middle value over the stations both have. d: its length; n0: how many stations. */
export function fileShift(oldParsed, newParsed) {
  const A = stationMap(oldParsed), B = stationMap(newParsed), n = [], e = [], v = [];
  A.forEach((a, k) => { const b = B.get(k); if (b) { n.push(a.n - b.n); e.push(a.e - b.e); v.push(a.v - b.v); } });
  const s = { n: median(n), e: median(e), v: median(v), n0: n.length };
  s.d = Math.hypot(s.n, s.e, s.v);
  return s;
}

/** PLT text with every point moved by `s` (metres). */
export function shiftText(text, s) {
  const add = (x, m) => (parseFloat(x) + m / FT).toFixed(3);
  return String(text).replace(/^([MDd])(\s*)(-?[\d.]+)(\s+)(-?[\d.]+)(\s+)(-?[\d.]+)/gm,
    (l, c, a, n, b, e, d, v) => c + a + add(n, s.n) + b + add(e, s.e) + d + add(v, s.v));
}

/** The survey file's own leads: which are new, which it now calls done, which are no longer in it. */
export function leadChanges(oldParsed, newParsed) {
  const key = l => l.station + '|' + (l.d == null ? '' : l.d);
  const A = new Map((oldParsed.leads || []).map(l => [key(l), l])), B = new Map((newParsed.leads || []).map(l => [key(l), l]));
  const out = { added: [], done: [], gone: [] };
  B.forEach((l, k) => { const o = A.get(k); if (!l.done && (!o || o.done)) out.added.push(l); if (l.done && o && !o.done) out.done.push(l); });
  A.forEach((l, k) => { if (!l.done && !B.has(k)) out.gone.push(l); });
  return out;
}

/** The largest and the middle of a list of { name, d }. */
export function spread(list) {
  if (!list.length) return { n: 0, mid: 0, max: 0, at: '' };
  const top = list.reduce((m, x) => (x.d > m.d ? x : m));
  return { n: list.length, mid: median(list.map(x => x.d)), max: top.d, at: top.name };
}
