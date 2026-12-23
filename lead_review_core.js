/* lead_review_core.js — the rules of Review leads (lead-review.js, lead_reviews.js), no page, no network.
 *
 * A lead file is a list of places to look at in the LiDAR, made outside FLEX: GeoJSON, KML (or the KML inside a KMZ),
 * or a CSV sheet. A person goes through it and says for each lead what it is, how sure they are and a comment.
 *
 *   lead     { key, id, name, group, lon, lat, ground, feature, depth, datum, elevFrom, rank, score, was, why, detector, guess, guessSure, setting, slope, cliff,
 *              props (every property of the file, untouched), src (its place in the file) }
 *            ground / feature: heights in metres above sea level as the LiDAR delivers them (NAVD88 in the USA), or null
 *            depth: metres the feature is under the ground right there, where that is not ground - feature (a slope), or null
 *   review   { kind, setting, sure, comment, by, at }   kind: a key of KINDS or one the person added; setting: a key of SETTINGS; sure: 1 (a guess) to 5 (certain)
 *            no `at` = NOT LOOKED AT. That is never the same as "nothing there", and never written as if it were.
 *
 *   parse(text, fileName)            -> { format, name, datum, leads, reviews, skipped }
 *   patch(text, format, leads, reviews, kinds) -> the same file with the reviews in it, all else as it was
 *   toGeoJSON(leads, reviews, meta)  -> a GeoJSON text
 *   replay(lines), mergeReview(old, change, by, at)   the server's log of reviews
 *   kindsWith(saved), nextIndex(...), sorted(...), counts(...), heightOf(...), fromReturns(...)
 *
 * In files: GeoJSON properties / KML ExtendedData named review_kind, review_setting, review_sure, review_comment, review_by, review_at.
 * A KML description with a "My notes:" line also gets the review in words there, for programs that show only that.
 *
 * Classic script (window._leadCore) and CommonJS (lead_reviews.js, tools/test_lead_review.js).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root._leadCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The words. Keys are for good (files carry them); labels and meanings can be changed by the person.
  // side: 'real' a real lead · 'worth' interesting, a step below a lead · 'mine' · 'not' not a lead · 'open' cannot be told
  const KINDS = [
    { key: 'sink', label: 'Real sink', means: 'closed hollow, wider than deep', side: 'real' },
    { key: 'pit', label: 'Real pit', means: 'steep drop, deeper than wide', side: 'real' },
    { key: 'horizontal_entrance', label: 'Horizontal entrance', means: 'opening that goes in about level', side: 'real' },
    { key: 'high_angle_entrance', label: 'High angle entrance', means: 'opening that goes in steeply, up or down', side: 'real' },
    { key: 'fissure', label: 'Fissure', means: 'long narrow crack in the rock', side: 'real' },
    { key: 'block_crack', label: 'Block creep', means: 'crack behind or between sliding blocks; worth noting, probably not karst', side: 'worth' },
    { key: 'mine', label: 'Mine', means: 'shaft, adit or tailings', side: 'mine' },
    { key: 'overhang', label: 'Overhang', means: 'sheltered lip that does not seem to go in', side: 'not' },
    { key: 'noise', label: 'Noise', means: 'stray returns, nothing there', side: 'not' },
    { key: 'burnt_tree', label: 'Burnt tree', means: 'hole from a burnt tree or stump', side: 'not' },
    { key: 'fallen_tree', label: 'Fallen tree', means: 'pit left by the roots', side: 'not' },
    { key: 'road_drain', label: 'Road drain', means: 'culvert or ditch by a road', side: 'not' },
    { key: 'stream', label: 'Stream', means: 'natural watercourse', side: 'not' },
    { key: 'unsure', label: 'Can’t tell', means: 'looked at, not clear', side: 'open' },
  ];
  const SIDES = ['real', 'worth', 'mine', 'not', 'open'];
  const SIDE_NAMES = { real: 'Real lead', worth: 'Worth noting', mine: 'Mine', not: 'Not a lead', open: 'Can’t say' };
  // Where it sits, apart from what it is. The slopes are the person's own limits; measured without the lead's returns.
  const SETTINGS = [
    { key: 'walkable', label: 'Walkable', means: '35° or less' },
    { key: 'steep', label: 'Steep', means: 'over 35°' },
    { key: 'cliff_top', label: 'Cliff top', means: 'at the top of a cliff: over 60° and taller than 3 m' },
    { key: 'cliff_middle', label: 'Cliff middle', means: 'part way up a cliff: over 60° and taller than 3 m' },
    { key: 'cliff_bottom', label: 'Cliff bottom', means: 'at the foot of a cliff: over 60° and taller than 3 m' },
  ];
  const str = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').slice(0, n || 4000);
  const num = v => { if (v == null || v === '' || typeof v === 'boolean') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const okLL = (lon, lat) => lon != null && lat != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

  /** A list of kinds made safe: known sides, unique keys, a label each. */
  function cleanKinds(list) {
    const seen = new Set(), out = [];
    (Array.isArray(list) ? list : []).forEach(k => {
      const label = str(k && k.label, 40).trim(); if (!label) return;
      const key = str(k.key, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || newKey(label, seen);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, label, means: str(k.means, 200).trim(), side: SIDES.includes(k.side) ? k.side : 'open', ...(k.hidden ? { hidden: true } : {}) });
    });
    return out;
  }
  function newKey(label, taken) {
    const base = str(label, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'kind';
    let k = base; for (let i = 2; taken.has(k); i++) k = base + '_' + i;
    return k;
  }
  /** The person's saved words, plus any built-in kind they do not have yet. */
  function kindsWith(saved) {
    const mine = cleanKinds(saved), have = new Set(mine.map(k => k.key));
    return mine.concat(KINDS.filter(k => !have.has(k.key)).map(k => Object.assign({}, k)));
  }

  // ── Reviews ──────────────────────────────────────────────────────────────
  const looked = r => !!(r && r.at);
  /** A review from loose fields (file properties, a request), or null when it says nothing. */
  function cleanReview(o) {
    if (!o) return null;
    const kind = str(o.kind, 40).trim(), setting = SETTINGS.some(x => x.key === o.setting) ? o.setting : '', s = Math.round(num(o.sure) || 0), sure = s >= 1 && s <= 5 ? s : null, comment = str(o.comment).trim();
    if (!kind && !setting && sure == null && !comment) return null;
    return { kind, setting, sure, comment, by: str(o.by, 80), at: str(o.at, 40) };
  }
  /** change: any of { kind, setting, sure, comment }; what it does not name stays. Everything emptied = not looked at (null). */
  function mergeReview(old, change, by, at) {
    const r = Object.assign({ kind: '', setting: '', sure: null, comment: '' }, old || {});
    ['kind', 'setting', 'sure', 'comment'].forEach(k => { if (change && Object.prototype.hasOwnProperty.call(change, k)) r[k] = change[k]; });
    r.by = by || ''; r.at = at || '';
    return cleanReview(r);
  }
  /** Log lines ({ lead, review | null }, oldest first) onto a starting set. → { key: review } */
  function replay(start, lines) {
    const out = Object.assign({}, start);
    (lines || []).forEach(l => { if (!l || typeof l.lead !== 'string') return; const r = cleanReview(l.review); if (r) out[l.lead] = r; else delete out[l.lead]; });
    return out;
  }
  const fromProps = p => cleanReview({ kind: p.review_kind, setting: p.review_setting, sure: p.review_sure, comment: p.review_comment, by: p.review_by, at: p.review_at });
  const REVIEW_PROPS = ['review_kind', 'review_setting', 'review_sure', 'review_comment', 'review_by', 'review_at'];
  function toProps(props, r) {
    const p = Object.assign({}, props);
    REVIEW_PROPS.forEach(k => { delete p[k]; });
    if (looked(r)) Object.assign(p, { review_kind: r.kind || null, review_setting: r.setting || null, review_sure: r.sure, review_comment: r.comment || '', review_by: r.by || '', review_at: r.at });
    return p;
  }

  // ── Reading a file ───────────────────────────────────────────────────────
  const SURE = { low: 'low', medium: 'medium', med: 'medium', high: 'high' };
  const guessKey = g => { const k = str(g, 60).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); return k; };
  function lead(p, o) {
    const feature = num(p.feature_elev_m), ground = num(p.ground_elev_m), depth = num(p.below_ground_m);
    return { key: '', id: str(o.id != null && o.id !== '' ? o.id : p.id, 300), name: str(o.name || p.name || p.title, 200), group: str(p.group || o.group, 200),
      lon: o.lon, lat: o.lat, ground, feature, depth, alt: o.alt != null ? o.alt : null,
      rank: num(p.rank), score: num(p.score), was: str(p.was, 80), why: str(p.why || o.why), detector: str(p.detector || p.kind, 80),
      guess: guessKey(p.guess), setting: SETTINGS.some(x => x.key === p.setting_guess) ? p.setting_guess : '', slope: num(p.slope_deg), cliff: num(p.cliff_height_m), guessSure: SURE[str(p.guess_sure, 20).trim().toLowerCase()] || '', props: p, src: o.src };
  }
  /** Every lead a key of its own: its id, else its name, else its place in the list. */
  function giveKeys(leads) {
    const seen = new Set();
    leads.forEach((l, i) => {
      if (!l.name) l.name = l.id || 'Lead ' + (i + 1);
      const base = l.id || l.name; let k = base;
      for (let n = 2; seen.has(k); n++) k = base + '#' + n;
      seen.add(k); l.key = k;
    });
    return leads;
  }
  function done(format, name, datum, leads, revs, skipped) {
    giveKeys(leads);
    const reviews = {};
    leads.forEach((l, i) => { if (revs[i]) reviews[l.key] = revs[i]; });
    return { format, name, datum, leads, reviews, skipped };
  }

  function parseGeoJSON(text, name) {
    let j; try { j = JSON.parse(text); } catch (e) { throw new Error('This is not valid GeoJSON: ' + e.message); }
    const feats = j && j.type === 'FeatureCollection' && Array.isArray(j.features) ? j.features : j && j.type === 'Feature' ? [j] : null;
    if (!feats) throw new Error('This JSON file has no list of map features in it.');
    const M = (j && j.flex_leads) || {}, leads = [], revs = []; let skipped = 0;
    feats.forEach((f, i) => {
      const g = f && f.geometry, c = g && g.type === 'Point' && Array.isArray(g.coordinates) ? g.coordinates : null;
      const lon = c && num(c[0]), lat = c && num(c[1]);
      if (!c || !okLL(lon, lat)) { skipped++; return; }
      const p = f.properties || {}, alt = num(c[2]);
      leads.push(lead(p, { id: f.id, lon, lat, alt: alt || null, src: i }));
      revs.push(fromProps(p));
    });
    return done('geojson', str(M.name, 120) || name, str(M.vertical_datum, 80), leads, revs, skipped);
  }

  const unesc = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
  // (characters XML 1.0 has no place for are dropped: one pasted into a comment would make the whole file unreadable)
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** The text inside an element: CDATA as it is, else unescaped. */
  const inner = raw => { const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw); return m ? m[1] : unesc(raw); };
  const tag = (b, n) => { const m = new RegExp('<' + n + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + n + '>', 'i').exec(b); return m ? inner(m[1]).trim() : ''; };
  // Folders and placemarks in the order they stand. CDATA and comments are stepped over whole, so markup quoted in one is not taken for the file's own.
  const KML_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<Folder\b[^>]*>|<\/Folder>|<Placemark\b(?:[^>]*\/>|[^>]*>(?:<!\[CDATA\[[\s\S]*?\]\]>|[\s\S])*?<\/Placemark>)/gi;
  const DATA_RE = /<Data\s+name\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/Data>/gi;
  const NOTES_RE = /(^|\n)(My notes:)[ \t]*([\s\S]*?)(?=\n[ \t]*\n|$)/;
  const line = (d, re) => { const m = re.exec(d); return m ? m[1].trim() : ''; };

  function parseKml(text, name) {
    const leads = [], revs = [], folders = []; let skipped = 0, i = -1, m;
    KML_RE.lastIndex = 0;
    while ((m = KML_RE.exec(text))) {
      const t = m[0];
      if (t.startsWith('<!')) continue;
      if (/^<\/Folder/i.test(t)) { folders.pop(); continue; }
      if (/^<Folder/i.test(t)) { if (!/\/>$/.test(t)) { const n = /^\s*<name(?:\s[^>]*)?>([\s\S]*?)<\/name>/i.exec(text.slice(KML_RE.lastIndex, KML_RE.lastIndex + 2000)); folders.push(n ? inner(n[1]).trim() : ''); } continue; }
      i++;
      const pt = /<Point\b[^>]*>([\s\S]*?)<\/Point>/i.exec(t);
      const c = pt ? tag(pt[1], 'coordinates').split(/[\s,]+/).map(num) : [];
      if (!pt || !okLL(c[0], c[1])) { skipped++; continue; }
      const p = {}; let d; DATA_RE.lastIndex = 0;
      while ((d = DATA_RE.exec(t))) p[unesc(d[1] != null ? d[1] : d[2])] = tag(d[3], 'value');
      const desc = tag(t, 'description').replace(/\r\n?/g, '\n'), note = NOTES_RE.exec(desc);
      const rest = note ? desc.replace(NOTES_RE, '$1').trim() : desc;
      const q = Object.assign({}, p);
      if (q.score == null) q.score = line(rest, /(?:^|\n)score[ \t]+([-\d.]+)/);
      if (q.was == null) q.was = line(rest, /(?:^|\n)first round:[ \t]*([^\n]+)/);
      const l = lead(q, { id: p.id || line(rest, /(?:^|\n)id[ \t]+(\S[^\n]*)/), name: tag(t.replace(/<ExtendedData[\s\S]*?<\/ExtendedData>/i, ''), 'name'), group: folders[folders.length - 1] || '',
        lon: c[0], lat: c[1], alt: /<altitudeMode>\s*absolute/i.test(pt[1]) && c[2] ? c[2] : null, src: i,
        why: note || /(?:^|\n)id[ \t]/.test(rest) ? rest.replace(/(?:^|\n)(?:score|first round:|id)[ \t][^\n]*/g, '').trim() : rest });
      l.props = p;
      if (l.rank == null) { const r = /^[A-Z]+0*(\d+)$/.exec(l.name); if (r) l.rank = +r[1]; }
      leads.push(l);
      // Notes typed on the "My notes:" line by hand, in a file FLEX has not reviewed, come in as the comment.
      let rev = fromProps(p);
      if (!rev && note && note[3].trim()) rev = { kind: '', setting: '', sure: null, comment: note[3].trim(), by: '', at: 'from the file' };
      revs.push(rev);
    }
    return done('kml', tag(text.replace(/<Folder[\s\S]*$/i, '').replace(/<Placemark[\s\S]*$/i, ''), 'name') || name, '', leads, revs, skipped);
  }

  /** CSV with a header row: quotes, commas and line breaks inside quotes. → array of objects */
  function csvRows(text) {
    const rows = []; let row = [], f = '', q = false;
    text = text.replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    const head = (rows.shift() || []).map(h => h.trim());
    return rows.map(r => { const o = {}; head.forEach((h, i) => { if (h) o[h] = r[i] == null ? '' : r[i]; }); return o; });
  }
  function parseCsv(text, name) {
    const leads = [], revs = []; let skipped = 0;
    csvRows(text).forEach((p, i) => {
      const lon = num(p.lon != null ? p.lon : p.longitude), lat = num(p.lat != null ? p.lat : p.latitude);
      if (!okLL(lon, lat)) { skipped++; return; }
      leads.push(lead(p, { lon, lat, src: i, name: p.name || (num(p.rank) != null ? '#' + num(p.rank) : '') }));
      revs.push(fromProps(p));
    });
    return done('csv', name, '', leads, revs, skipped);
  }
  function sniff(text, fileName) {
    const h = text.slice(0, 5000).replace(/^\ufeff/, '').trimStart();
    if (/^[\[{]/.test(h)) return 'geojson';
    if (/<kml\b|<Placemark\b/i.test(h) || /\.kml$/i.test(fileName || '')) return 'kml';
    return 'csv';
  }
  function parse(text, fileName) {
    text = String(text || '').replace(/^\ufeff/, '');
    const name = str(fileName, 200).replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{1,8}$/i, '') || 'Leads', f = sniff(text, fileName);
    const r = f === 'geojson' ? parseGeoJSON(text, name) : f === 'kml' ? parseKml(text, name) : parseCsv(text, name);
    if (!r.leads.length) throw new Error('No points with a place were found in this file.');
    return r;
  }

  // ── Writing the reviews into the file ────────────────────────────────────
  const inWords = (r, kinds) => {
    const k = r.kind && (kinds || KINDS).find(x => x.key === r.kind);
    const w = r.setting && SETTINGS.find(x => x.key === r.setting);
    return [r.kind ? (k ? k.label : r.kind) : '', w ? w.label.toLowerCase() : '', r.sure ? r.sure + '/5 sure' : ''].filter(Boolean).join(', ') + (r.comment ? (r.kind || r.setting || r.sure ? ': ' : '') + r.comment.replace(/\n\s*\n+/g, '\n') : '');
  };
  function patchPlacemark(t, r, kinds) {
    const had = /<Data\s+name\s*=\s*["']review_/i.test(t);
    if (!looked(r) && !had) return t;
    t = t.replace(DATA_RE, (all, a, b) => (/^review_/.test(a != null ? a : b) ? '' : all));
    if (looked(r) || had) {
      t = t.replace(/(<description(?:\s[^>]*)?>)([\s\S]*?)(<\/description>)/i, (all, a, raw, z) => {
        const text = inner(raw), eol = /\r\n/.test(text) ? '\r\n' : '\n', d = text.replace(/\r\n?/g, '\n');
        if (!NOTES_RE.test(d)) return all;
        const n = d.replace(NOTES_RE, (_, lead0, label) => lead0 + label + ' ' + (looked(r) ? inWords(r, kinds) : '')).replace(/\n/g, eol);
        return a + (/^\s*<!\[CDATA\[/.test(raw) ? '<![CDATA[' + n.replace(/\]\]>/g, ']] >') + ']]>' : esc(n)) + z;
      });
    }
    if (!looked(r)) return t.replace(/<ExtendedData>\s*<\/ExtendedData>/i, '');
    const p = toProps({}, r), data = REVIEW_PROPS.filter(k => p[k] != null && p[k] !== '').map(k => `<Data name="${k}"><value>${esc(p[k])}</value></Data>`).join('');
    if (/<\/ExtendedData>/i.test(t)) return t.replace(/<\/ExtendedData>/i, () => data + '</ExtendedData>');
    if (/<ExtendedData\b[^>]*\/>/i.test(t)) return t.replace(/<ExtendedData\b[^>]*\/>/i, () => '<ExtendedData>' + data + '</ExtendedData>');
    return t.replace(/<Point\b/i, () => '<ExtendedData>' + data + '</ExtendedData><Point');      // before the geometry, as KML orders it
  }
  const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /** The file's own text with the reviews in it; everything else stays. */
  function patch(text, format, leads, reviews, kinds) {
    const bySrc = new Map(leads.map(l => [l.src, l]));
    if (format === 'geojson') {
      const j = JSON.parse(String(text).replace(/^\ufeff/, ''));
      (j.type === 'Feature' ? [j] : j.features).forEach((f, i) => { const l = bySrc.get(i); if (l) f.properties = toProps(f.properties, reviews[l.key]); });
      if (j.type === 'FeatureCollection' && kinds) j.flex_leads = Object.assign({ version: 1 }, j.flex_leads, { kinds });
      return JSON.stringify(j, null, 1) + '\n';
    }
    if (format === 'kml') {
      let i = -1;
      return String(text).replace(KML_RE, t => {
        if (!/^<Placemark/i.test(t)) return t;
        const l = bySrc.get(++i);
        return l ? patchPlacemark(t, reviews[l.key], kinds) : t;
      });
    }
    const rows = csvRows(String(text)), head = [];
    rows.forEach(r => Object.keys(r).forEach(k => { if (!head.includes(k)) head.push(k); }));
    REVIEW_PROPS.forEach(k => { if (!head.includes(k)) head.push(k); });
    return [head.join(',')].concat(rows.map((r, i) => { const l = bySrc.get(i), p = l ? toProps(r, reviews[l.key]) : r; return head.map(k => csvCell(p[k])).join(','); })).join('\r\n') + '\r\n';
  }
  /** The leads and reviews as GeoJSON, whatever they came from (the copy FLEX keeps). */
  function toGeoJSON(leads, reviews, meta) {
    const features = leads.map(l => {
      const p = Object.assign({}, l.props), set = (k, v) => { if (v != null && v !== '' && (p[k] == null || p[k] === '')) p[k] = v; };
      set('id', l.id); set('name', l.name); set('group', l.group); set('rank', l.rank); set('score', l.score); set('was', l.was); set('why', l.why); set('guess', l.guess); set('guess_sure', l.guessSure); set('setting_guess', l.setting);
      set('ground_elev_m', l.ground); set('feature_elev_m', l.feature); set('below_ground_m', l.depth); set('elev_from', l.elevFrom);
      return { type: 'Feature', id: l.key, geometry: { type: 'Point', coordinates: [l.lon, l.lat] }, properties: toProps(p, reviews[l.key]) };
    });
    return JSON.stringify({ type: 'FeatureCollection', flex_leads: Object.assign({ version: 1 }, meta), features }, null, 1) + '\n';
  }

  // ── Going through them ───────────────────────────────────────────────────
  const km = (a, b) => Math.hypot((a.lon - b.lon) * 111.32 * Math.cos((a.lat + b.lat) * Math.PI / 360), (a.lat - b.lat) * 110.57);
  /** The order to go in: 'file' as listed · 'best' rank, then score · (nearest is chosen step by step, nextIndex). */
  function sorted(leads, order) {
    if (order !== 'best') return leads.slice();
    const big = v => (v == null ? Infinity : v);
    return leads.slice().sort((a, b) => (a.score != null || b.score != null ? (b.score == null ? -Infinity : b.score) - (a.score == null ? -Infinity : a.score) : 0) || big(a.rank) - big(b.rank) || a.src - b.src);
  }
  function matches(l, r, show) {
    if (!show || show === 'all') return true;
    if (show === 'todo') return !looked(r);
    if (show === 'done') return looked(r);
    return looked(r) && r.kind === show;
  }
  /** The lead to go to next (key) from `key`, dir 1 or -1, among those `show` lets through; order 'near' = the nearest one. null: none left. */
  function nextKey(list, reviews, key, dir, show, order) {
    const ok = l => l.key !== key && matches(l, reviews[l.key], show), at = list.findIndex(l => l.key === key);
    if (order === 'near' && dir > 0 && at >= 0) {
      let best = null, bd = Infinity;
      list.forEach(l => { if (!ok(l)) return; const d = km(list[at], l); if (d < bd) { bd = d; best = l; } });
      return best && best.key;
    }
    for (let n = 1; n <= list.length; n++) { const l = list[(((at < 0 && dir > 0 ? -1 : at) + dir * n) % list.length + list.length) % list.length]; if (ok(l)) return l.key; }
    return null;
  }
  function counts(leads, reviews) {
    const c = { n: leads.length, looked: 0, kinds: {} };
    leads.forEach(l => { const r = reviews[l.key]; if (!looked(r)) return; c.looked++; const k = r.kind || ''; c.kinds[k] = (c.kinds[k] || 0) + 1; });
    return c;
  }

  // ── Heights ──────────────────────────────────────────────────────────────
  /** The height (LiDAR's own, above sea level) a lead is drawn at, and what it is. null: the file has none. */
  function heightOf(l) {
    if (l.feature != null) return { h: l.feature, what: 'feature' };
    if (l.alt != null) return { h: l.alt, what: 'file' };
    if (l.ground != null) return { h: l.ground, what: 'ground' };
    return null;
  }
  const mid = a => { a = a.slice().sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; };
  const BELOW_M = 1, ROUGH = 0.05;      // rough: more than this share of the ground returns lies over BELOW_M off the slope (a cliff, a ledge)
  /**
   * The heights at a lead with none in its file, from the returns of the loaded cloud around it (entrance-heights.js
   * sample: z, cls, dx, dy), with the slope of the ground there taken out. ground = the middle of the ground returns
   * (class 2), or of all of them when there are none;
   * feature = the middle of what lies more than BELOW_M under that, every class counted, noise first among them.
   * depth = how far they are under the ground right above them: uphill of the lead a return can be under the ground and
   * still higher than the lead's own ground. rough = the ground there is no even slope, or has too few returns to tell: the heights are uncertain.
   */
  function fromReturns(sample) {
    if (!sample || !sample.n) return null;
    const g = []; for (let i = 0; i < sample.n; i++) if (sample.cls[i] === 2) g.push(i);
    const [a, b] = slopeOf(sample, g), up = i => (a || b ? sample.z[i] - a * sample.dx[i] - b * sample.dy[i] : sample.z[i]);   // its height with the slope taken out
    const all = Array.from({ length: sample.n }, (_, i) => i), base = g.length ? g : all, ground = mid(base.map(up)), level = mid(base.map(i => sample.z[i]));
    const rough = g.length < 6 || g.filter(i => Math.abs(up(i) - ground) > BELOW_M).length > g.length * ROUGH;
    // On uneven ground low noise under the level middle counts too: at a cliff one plane can pass under it. On an even
    // slope it does not: the low noise there that lies at the surface, downhill, is not under the ground.
    const under = i => Math.max(ground - up(i), rough && sample.cls[i] === 7 ? level - sample.z[i] : -Infinity), low = all.filter(i => under(i) > BELOW_M);
    return { ground: +ground.toFixed(2), feature: low.length ? +mid(low.map(i => sample.z[i])).toFixed(2) : null, depth: low.length ? +mid(low.map(under)).toFixed(2) : null, below: low.length, n: sample.n, groundReturns: g.length, rough };
  }
  /** The slope of the ground at the spot (metres up per metre along x and y), so that the downhill side does not pass
   *  for something under the ground. A plane through the ground returns; those over BELOW_M off it (a hole, a ledge)
   *  are left out of the next fit, of the fit only. Too few, or all in a line: [0, 0], level. */
  function slopeOf(s, g) {
    let use = g, r = [0, 0];
    if (!s.dx || !s.dy) return r;
    for (let k = 0; k < 4; k++) {
      const n = use.length; if (n < 6) return r;
      let mx = 0, my = 0, mz = 0; use.forEach(i => { mx += s.dx[i] / n; my += s.dy[i] / n; mz += s.z[i] / n; });
      let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
      use.forEach(i => { const x = s.dx[i] - mx, y = s.dy[i] - my, z = s.z[i] - mz; xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z; });
      const det = xx * yy - xy * xy; if (!(det > 0.02 * (xx + yy) * (xx + yy))) return r;
      r = [(xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det];
      const off = i => s.z[i] - r[0] * s.dx[i] - r[1] * s.dy[i], m = mid(g.map(off)), next = g.filter(i => Math.abs(off(i) - m) <= BELOW_M);
      if (next.length === use.length) break;
      use = next;
    }
    return r;
  }

  return { KINDS, SIDES, SIDE_NAMES, SETTINGS, REVIEW_PROPS, cleanKinds, newKey, kindsWith, looked, cleanReview, mergeReview, replay, parse, patch, toGeoJSON, inWords, sorted, matches, nextKey, counts, heightOf, fromReturns, km };
});
