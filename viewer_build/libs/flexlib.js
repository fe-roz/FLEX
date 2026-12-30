/* FLEX project library: what people add to a project (caves, documents,
 * notes, leads, field survey) as append-only logs, one per device, and the
 * state those logs replay to. Shared by the portable viewer / FLEX Field and
 * desktop FLEX. No DOM, no storage: the hosts (Android, the FLEX server,
 * IndexedDB in a plain browser) keep the files.
 *
 * Storage (same on every host):
 *   library/device.json             this device's id
 *   library/blobs/<sha256>.<ext>    document pages, stored once by content
 *   library/<scope>/log-<dev>.jsonl one append-only log per device and scope
 * Scopes: "p-<project id>" for a project, "docs" for documents (a document
 * can be listed in several projects, so its entries are not in one project).
 *
 * Entry: { id: "<dev>.<seq>", dev, seq, t (ISO), who, op, ... }. A device
 * only ever writes its own log; merging another device's entries is a union
 * by id. Records people edit (notes, leads, documents) carry `base`: the
 * entries of that record the device had seen. Two entries that both build on
 * the same state, neither seeing the other, are a conflict: both are kept and
 * shown until someone saves the record again (which builds on both).
 *
 * MIT-style use within FLEX; no dependencies. Works as a classic script
 * (window.FlexLib) and under Node (module.exports).
 */
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.FlexLib = lib;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 1;
  const FT = 0.3048;
  const DOCS = 'docs';
  const projScope = pid => 'p-' + pid;
  const scopeProject = scope => (String(scope).startsWith('p-') ? String(scope).slice(2) : null);

  // ── SHA-256 (pages are stored by content hash; crypto.subtle is missing on
  // file:// pages, so this is the fallback) ─────────────────────────────────
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const n = b.length, padLen = ((n + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(padLen);
    m.set(b); m[n] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(padLen - 8, Math.floor(n / 0x20000000)); dv.setUint32(padLen - 4, (n << 3) >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const r = (x, k) => (x >>> k) | (x << (32 - k));
    for (let o = 0; o < padLen; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + 4 * i);
      for (let i = 16; i < 64; i++) {
        const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, bb, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) >>> 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
  }

  // ── Small helpers ──────────────────────────────────────────────────────────
  function uid(n = 12) {
    const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    const c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(n)) : null;
    for (let i = 0; i < n; i++) s += a[(c ? c[i] : Math.floor(Math.random() * 256)) % 36];
    return s;
  }
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const nowIso = () => new Date().toISOString();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Replay order: time, then device, then sequence — the same on every device.
  function cmp(a, b) {
    if (a.t !== b.t) return a.t < b.t ? -1 : 1;
    if (a.dev !== b.dev) return String(a.dev) < String(b.dev) ? -1 : 1;
    return (a.seq || 0) - (b.seq || 0);
  }
  function sortEntries(list) { return list.slice().sort(cmp); }
  // The entries an entry builds on (`base`) as a list of ids. A damaged or foreign entry may carry something else (one
  // id as a string, null, an object): read as well as it can be, never an error that stops a replay.
  const baseOf = e => { const b = e && e.base; return Array.isArray(b) ? b : (typeof b === 'string' && b ? [b] : []); };
  // Replay order that respects cause and effect even when device clocks
  // disagree: an entry comes after the earlier entries of its own device and
  // after every entry it builds on (`base`); otherwise by time.
  function causalOrder(list) {
    const sorted = sortEntries(list);
    const byId = new Map(sorted.map(e => [e.id, e]));
    const lastOfDev = new Map();
    const deps = new Map();
    sorted.slice().sort((a, b) => (a.dev === b.dev ? (a.seq || 0) - (b.seq || 0) : (a.dev < b.dev ? -1 : 1))).forEach(e => {
      const d = [];
      const prev = lastOfDev.get(e.dev);
      if (prev) d.push(prev.id);
      lastOfDev.set(e.dev, e);
      baseOf(e).forEach(b => { if (byId.has(b) && b !== e.id) d.push(b); });
      deps.set(e.id, d);
    });
    const done = new Set(), out = [], waiting = new Map();
    const release = e => {
      const stack = [e];
      while (stack.length) {
        const x = stack.pop();
        if (done.has(x.id)) continue;
        const miss = deps.get(x.id).find(d => !done.has(d));
        if (miss) { (waiting.get(miss) || waiting.set(miss, []).get(miss)).push(x); continue; }
        done.add(x.id); out.push(x);
        const w = waiting.get(x.id);
        if (w) { waiting.delete(x.id); for (let i = w.length - 1; i >= 0; i--) stack.push(w[i]); }
      }
    };
    sorted.forEach(release);
    if (out.length < sorted.length) sorted.forEach(e => { if (!done.has(e.id)) { done.add(e.id); out.push(e); } });  // cycles: by time
    return out;
  }
  function dedupe(list) { const m = new Map(); list.forEach(e => { if (e && e.id && !m.has(e.id)) m.set(e.id, e); }); return [...m.values()]; }
  // A survey's code from an export's survey name ("A — Main line" → "A").
  const surveyCode = name => String(name || '').split(' — ')[0].trim();

  // ── Targets: what a note, a tag or a lead is attached to ──────────────────
  //   project:<pid>   cave:<cid>   survey:<cid>:<code>   station:<cid>:<name>
  //   area:<cid>:<spec>   lead:<lid>   doc:<did>   segment:<cid>:<sid>   feature:<fid>
  // An area is a set of stations for pages that cover more than one station
  // but no whole survey: names and ranges, comma separated ("A10~A22,B3").
  const T = {
    project: pid => 'project:' + pid,
    cave: cid => 'cave:' + cid,
    survey: (cid, code) => 'survey:' + cid + ':' + code,
    station: (cid, name) => 'station:' + cid + ':' + name,
    area: (cid, spec) => 'area:' + cid + ':' + spec,
    lead: lid => 'lead:' + lid,
    doc: did => 'doc:' + did,
    segment: (cid, sid) => 'segment:' + cid + ':' + sid,
    feature: fid => 'feature:' + fid,          // a surface point (a lead at a dig, a spring…)
    place: name => 'place:' + String(name || '').trim().slice(0, 80),   // somewhere with no map position (a storage unit, a truck): inventories
  };
  function parseTarget(t) {
    const s = String(t || ''), i = s.indexOf(':');
    if (i < 0) return { kind: '' };
    const kind = s.slice(0, i), rest = s.slice(i + 1);
    if (kind === 'project') return { kind, pid: rest };
    if (kind === 'cave') return { kind, cave: rest };
    if (kind === 'lead') return { kind, lead: rest };
    if (kind === 'doc') return { kind, doc: rest };
    if (kind === 'feature') return { kind, feature: rest };
    if (kind === 'place') return { kind, place: rest };
    if (kind === 'survey' || kind === 'station' || kind === 'area' || kind === 'segment') {
      const j = rest.indexOf(':');
      const cave = j < 0 ? rest : rest.slice(0, j), v = j < 0 ? '' : rest.slice(j + 1);
      return kind === 'survey' ? { kind, cave, code: v } : kind === 'station' ? { kind, cave, name: v }
        : kind === 'segment' ? { kind, cave, seg: v } : { kind, cave, spec: v };
    }
    return { kind };
  }
  // Does an area spec cover a station? "A10~A22" = same prefix, number between
  // (A10, A10a, A11 … A22); otherwise names must match exactly.
  function areaHas(spec, name) {
    const n = String(name || '').trim();
    if (!n) return false;
    const split = x => { const m = /^(.*?)(\d+)([^\d]*)$/.exec(String(x).trim()); return m ? { pre: m[1], num: +m[2], suf: m[3] } : null; };
    return String(spec || '').split(',').some(item => {
      item = item.trim();
      if (!item) return false;
      const k = item.indexOf('~');
      if (k < 0) return item === n;
      const a = split(item.slice(0, k)), b = split(item.slice(k + 1)), x = split(n);
      if (!a || !b || !x || a.pre !== b.pre || x.pre !== a.pre) return false;
      const lo = Math.min(a.num, b.num), hi = Math.max(a.num, b.num);
      return x.num >= lo && x.num <= hi;
    });
  }

  // ── Documents: kinds (per document, or per page when a file mixes them) ──
  // Dates may be approximate: "1994-07-16", "1994-07", "1994", "1970s", "c. 1975".
  const DOC_KINDS = ['sketch-plan', 'sketch-profile', 'cross-sections', 'shot-table', 'trip-report', 'map', 'photo', 'video',
                     'letter', 'notes', 'topodroid', 'other'];
  const DOC_KIND_LABELS = { 'sketch-plan': 'Sketch (plan)', 'sketch-profile': 'Sketch (profile)', 'cross-sections': 'Cross-sections',
    'shot-table': 'Shot table', 'trip-report': 'Trip report', map: 'Map', photo: 'Photo', video: 'Video', letter: 'Letter', notes: 'Field notes',
    topodroid: 'TopoDroid export', other: 'Other' };
  // Media, shown apart from the papers: 'video' (its kind, or the original is a
  // video file), 'photo' (its kind, or no kind and only photo images), else ''.
  const VIDEO_EXT = /^(mp4|m4v|mov|webm|mkv|avi)$/i, PHOTO_EXT = /^(jpe?g|png|webp|heic|heif|gif)$/i;
  function docMedia(d) {
    if (!d) return '';
    if (d.kind === 'video' || (d.file && VIDEO_EXT.test(d.file.ext || ''))) return 'video';
    if (d.kind === 'photo') return 'photo';
    if (d.kind) return '';
    if (d.file) return PHOTO_EXT.test(d.file.ext || '') ? 'photo' : '';
    const ps = d.pages || [];
    return ps.length && ps.every(p => PHOTO_EXT.test(String(p.name || '').split('.').pop()) && !/\.(tiff?|pdf)\b/i.test(p.name || '')) ? 'photo' : '';
  }
  // A date to sort by (approximate dates sort at their start): "1970s" → "1970".
  function dateKey(d) {
    const s = String(d || '');
    const m = /(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(s);
    return m ? m[1] + (m[2] ? '-' + m[2] : '') + (m[3] ? '-' + m[3] : '') : '';
  }

  // ── Document groups: the four lists documents are shown in (decided 2026-11-08) ─
  //   Survey notes  shot tables, field-note scans, TopoDroid exports
  //   Sketches      plan, profile, cross-sections
  //   Media         photos, videos
  //   Other         trip reports, maps, letters, anything else (and any kind this list does not know)
  // A document's kind says its group (a page's own kind says the page's). No kind: only photo images, or a video
  // file, is Media; anything else is Other. The order here is the order the lists are shown in.
  const DOC_GROUPS = [
    { id: 'notes', label: 'Survey notes', kinds: ['shot-table', 'notes', 'topodroid'] },
    { id: 'sketches', label: 'Sketches', kinds: ['sketch-plan', 'sketch-profile', 'cross-sections'] },
    { id: 'media', label: 'Media', kinds: ['photo', 'video'] },
    { id: 'other', label: 'Other', kinds: ['trip-report', 'map', 'letter', 'other'] },
  ];
  // Older or free-typed spellings of a kind (the details box lets a person type any text).
  const KIND_ALIAS = { 'survey-notes': 'notes', 'field-notes': 'notes', 'survey-note': 'notes', 'shot-tables': 'notes', 'topodroid-export': 'notes', dwg: 'notes', dxf: 'notes',
    sketch: 'sketch-plan', sketches: 'sketch-plan', 'cross-section': 'cross-sections', section: 'cross-sections', sections: 'cross-sections',
    photos: 'photo', photograph: 'photo', image: 'photo', videos: 'video', media: 'photo', 'trip-reports': 'trip-report', report: 'trip-report', maps: 'map', letters: 'letter' };
  const KIND_GROUP = {};
  DOC_GROUPS.forEach(g => g.kinds.forEach(k => { KIND_GROUP[k] = g.id; }));
  const groupLabel = id => (DOC_GROUPS.find(g => g.id === id) || DOC_GROUPS[DOC_GROUPS.length - 1]).label;
  function docGroup(kind) {
    const k = String(kind == null ? '' : kind).trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (KIND_GROUP[k]) return KIND_GROUP[k];
    if (KIND_ALIAS[k]) return KIND_GROUP[KIND_ALIAS[k]];
    return 'other';
  }
  // The group of a document (see above), and of one of its pages (the page's own kind wins, else the document's).
  function docGroupOf(d) {
    if (!d) return 'other';
    if (d.kind === 'video' || (d.file && VIDEO_EXT.test(d.file.ext || ''))) return 'media';
    if (d.kind) return docGroup(d.kind);
    const pk = (d.pages || []).find(p => p && p.kind);
    if (pk) return docGroup(pk.kind);
    return docMedia(d) ? 'media' : 'other';
  }
  const pageGroup = (d, p) => (p && p.kind ? docGroup(p.kind) : docGroupOf(d));
  // Documents split by group, in the groups' order: [{ id, label, docs }]; empty groups left out unless opts.all.
  function groupDocs(docs, opts = {}) {
    const by = {};
    (docs || []).forEach(d => { const g = (opts.of || docGroupOf)(d); (by[g] || (by[g] = [])).push(d); });
    return DOC_GROUPS.map(g => ({ id: g.id, label: g.label, docs: by[g.id] || [] })).filter(g => opts.all || g.docs.length);
  }
  // Scans and how far they are turned into survey data (the Project pane's bar). A scan is a page of a document in
  // Survey notes or Sketches (a TopoDroid export is counted apart: it was digital from the start). A page carries
  // scan: 'digitized' once it has been read into shots (by a person, or an AI pass, which never sets more), and
  // 'confirmed' once a person has checked it against the shots. Removed documents do not count. A page marked
  // scan: 'noshots' (a sketch with no shots on it, set by a person in the compare view) has nothing to digitize: it is
  // counted apart and not among the scans.
  // → { scans, digitized, confirmed, topodroid, noshots } (digitized counts the confirmed ones too).
  const SCAN_STATES = ['', 'digitized', 'confirmed', 'noshots'];
  // Every scan page: [{ doc, i, status }] with status '' (not looked at), 'digitized', 'confirmed' or 'noshots'.
  // TopoDroid exports, media and other documents, and removed documents have none.
  function scanPagesOf(docs) {
    const out = [];
    (docs || []).forEach(d => {
      if (!d || d.deleted || /^topodroid/.test(String(d.kind || '').toLowerCase())) return;
      (d.pages || []).forEach((pg, i) => {
        const g = pageGroup(d, pg);
        if (g !== 'notes' && g !== 'sketches') return;
        if (pg && /^topodroid/.test(String(pg.kind || '').toLowerCase())) return;
        const st = pg && pg.scan;
        out.push({ doc: d, i, status: SCAN_STATES.includes(st) ? st : '' });
      });
    });
    return out;
  }
  function scanStatus(docs) {
    const out = { scans: 0, digitized: 0, confirmed: 0, topodroid: 0, noshots: 0 };
    (docs || []).forEach(d => { if (d && !d.deleted && /^topodroid/.test(String(d.kind || '').toLowerCase())) out.topodroid++; });
    scanPagesOf(docs).forEach(p => {
      if (p.status === 'noshots') { out.noshots++; return; }
      out.scans++;
      if (p.status === 'digitized' || p.status === 'confirmed') out.digitized++;
      if (p.status === 'confirmed') out.confirmed++;
    });
    return out;
  }
  // A sensible kind for a file being added (the person can change it): { name, type, camera } → kind.
  // `camera`: the picture carries camera data (exifCamera). A photo from a camera is Media; a scan (TIFF, a scanner
  // app's file name, a PDF) is Survey notes or Other; a TopoDroid export is Survey notes.
  function suggestKind(f) {
    const name = String((f && f.name) || ''), type = String((f && f.type) || ''), ext = (name.split('.').pop() || '').toLowerCase();
    if (VIDEO_EXT.test(ext) || /^video\//.test(type)) return 'video';
    if (/^(dxf|dwg|th|th2)$/.test(ext)) return 'topodroid';
    if (f && f.camera) return 'photo';
    if (/^(IMG|DSC|PXL|MVIMG|DJI|GOPR|P\d{6})[-_ ]?\d+/i.test(name)) return 'photo';
    if (/sketch/i.test(name)) return 'sketch-plan';
    if (/\b(shot|table)/i.test(name)) return 'shot-table';
    if (/scan|notes?\b|sheet|survey|book|page/i.test(name) || ext === 'tif' || ext === 'tiff' || type === 'image/tiff') return 'notes';
    if (ext === 'pdf' || type === 'application/pdf') return 'other';
    if (PHOTO_EXT.test(ext) || /^image\//.test(type)) return 'photo';
    return 'other';
  }
  // Does a JPEG carry camera data (an Exif block with a Make or Model)? bytes: Uint8Array (the first 64 KB is enough).
  function exifCamera(bytes) {
    const b = bytes;
    if (!b || b.length < 12 || b[0] !== 0xff || b[1] !== 0xd8) return false;
    let o = 2;
    while (o + 4 < b.length && b[o] === 0xff) {
      const m = b[o + 1], len = (b[o + 2] << 8) | b[o + 3];
      if (m === 0xe1 && b[o + 4] === 0x45 && b[o + 5] === 0x78 && b[o + 6] === 0x69 && b[o + 7] === 0x66) {      // "Exif"
        const t = o + 10, le = b[t] === 0x49, u16 = i => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
        const u32 = i => (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);
        if (t + 8 > b.length) return false;
        const ifd = t + u32(t + 4);
        if (ifd + 2 > b.length) return false;
        const n = u16(ifd);
        for (let i = 0; i < n && ifd + 2 + i * 12 + 12 <= b.length; i++) { const tag = u16(ifd + 2 + i * 12); if (tag === 0x010f || tag === 0x0110) return true; }
        return false;
      }
      if (m === 0xda || len < 2) break;
      o += 2 + len;
    }
    return false;
  }

  // ── Proposals (the archive processor, or any helper that only suggests) ──
  // An entry with `proposed: { by, confidence, evidence }` changes nothing
  // until an `accept` names it (`ref` or `refs`); `reject` turns it down. On
  // accept the proposal applies at the accept's place in the history, with
  // the reviewer's corrections (`fields`) and the accept's `base`, so it
  // builds on what the reviewer saw.
  function resolveProposals(ordered) {
    const out = [], props = {}, stash = new Map();
    ordered.forEach(e => {
      if (e.proposed) {
        stash.set(e.id, e);
        props[e.id] = { id: e.id, op: e.op, entry: e, by: e.proposed.by || e.who, confidence: e.proposed.confidence,
                        evidence: e.proposed.evidence || [], state: 'open' };
        return;
      }
      if (e.op === 'accept' || e.op === 'reject') {
        const refs = [].concat(e.ref != null ? [e.ref] : [], e.refs || []);
        refs.forEach(ref => {
          const p = stash.get(ref), rec = props[ref];
          if (!p || !rec) return;
          if (e.op === 'reject') { if (rec.state === 'open') { rec.state = 'rejected'; rec.decided = { who: e.who, t: e.t, why: e.why }; } return; }
          if (rec.state === 'accepted') return;
          rec.state = 'accepted'; rec.decided = { who: e.who, t: e.t };
          const x = clone(p);
          delete x.proposed;
          if (e.fields) { if (x.fields) Object.assign(x.fields, clone(e.fields)); else Object.assign(x, clone(e.fields)); }
          x.base = [...new Set(baseOf(p).concat(baseOf(e).filter(b => b !== p.id)))];
          x.t = e.t;
          x.accepted = { id: e.id, who: e.who, t: e.t, by: rec.by };
          out.push(x);
        });
        return;
      }
      out.push(e);
    });
    return { effective: out, proposals: props };
  }
  // Open proposals of a project and its documents, most confident first.
  function reviewQueue(S, D) {
    const all = Object.values((S && S.proposals) || {}).concat(Object.values((D && D.proposals) || {}));
    return all.filter(p => p.state === 'open').sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
  }

  // ── Leads: the fields and their choices ───────────────────────────────────
  // Lists are per project and can be extended (project.lists); these are the
  // defaults every project starts with.
  const LEAD = {
    // [value, label, active]. Active leads are the list to plan from; closed
    // ones leave it but keep their history and can be reopened.
    status: [
      ['open', 'Open', true], ['confirmed', 'Confirmed', true], ['unknown', 'Unknown', true],
      ['surveyed', 'Surveyed into', false], ['deadend', 'Dead end', false], ['mopped', 'Mop-up done', false],
      ['notalead', 'Not a lead', false],
    ],
    types: [
      'Open survey', 'Mop-up', 'Bedrock dig', 'Sediment dig', 'Boulder choke', 'Free climb', 'Aid climb',
      'Aid traverse', 'Rope drop / pit', 'Dive', 'Unknown',
    ],
    air: ['None', 'Blowing in', 'Blowing out', 'Strong in', 'Strong out', 'Unknown'],
    water: ['Dry', 'Drips', 'Flowing', 'Pool / sump', 'Unknown'],
    hazards: ['Loose rock', 'Bad air', 'Flooding', 'Fragile formations', 'Exposure / fall', 'Cold / wet'],
  };
  // The form, in order. kind: one (single choice) · many (multi) · text · num · area (long text)
  const LEAD_FIELDS = [
    { k: 'status', label: 'Status', kind: 'one', list: 'status' },
    { k: 'types', label: 'What it needs', kind: 'many', list: 'types' },
    { k: 'priority', label: 'Priority (1 = highest)', kind: 'one', choices: ['1', '2', '3', '4', '5'] },
    { k: 'potential', label: 'Potential', kind: 'one', choices: ['Low', 'Medium', 'High', 'Unknown'] },
    { k: 'desc', label: 'Description', kind: 'area' },
    { k: 'air', label: 'Air', kind: 'one', list: 'air' },
    { k: 'water', label: 'Water', kind: 'one', list: 'water' },
    { k: 'w', label: 'Width of what continues (m)', kind: 'num' },
    { k: 'h', label: 'Height (m)', kind: 'num' },
    { k: 'seen', label: 'Length / depth seen (m)', kind: 'num' },
    { k: 'ground', label: 'Sediment / rock', kind: 'text' },
    { k: 'hazards', label: 'Hazards', kind: 'many', list: 'hazards' },
    { k: 'temp', label: 'Temperature', kind: 'text' },
    { k: 'sound', label: 'Sounds / echo', kind: 'text' },
    { k: 'gear', label: 'Gear needed', kind: 'text' },
    { k: 'effort', label: 'People / time estimate', kind: 'text' },
    { k: 'into', label: 'Surveyed into (survey)', kind: 'text' },
    { k: 'found', label: 'Found by / when', kind: 'text' },
    { k: 'tie', label: 'Station tie (when it isn’t certain)', kind: 'text' },
  ];
  // ── Rigging notes: one a drop ─────────────────────────────────────────────
  // At its station (target station:…), or for the cave as a whole while nobody knows the station (cave:…). Given a station
  // later, or another one, the entry says where the note was: rig.set { target, prevTarget }. That is the start of the rope;
  // `end` is the name of the station it goes to, in the same cave (with it the map shows a rope along the survey).
  // rig.set / rig.del / rig.restore { rig, target, fields, prev, base } work as lead.set and the rest do, and so does the
  // project's Rigging spreadsheet (sheet.set kind 'rigging', rig.sheet). A project without one keeps them here.
  const RIG_FIELDS = [
    { k: 'end', label: 'End station', kind: 'station' },
    { k: 'where', label: 'Name of the drop', kind: 'text' },
    { k: 'no', label: 'Number, from the entrance', kind: 'num' },
    { k: 'type', label: 'Type', kind: 'one', choices: ['Pit', 'Handline', 'Free climb', 'Aid climb', 'Traverse', 'Other'] },
    { k: 'drop', label: 'Drop (m)', kind: 'num' },
    { k: 'rope', label: 'Rope (m)', kind: 'num' },
    { k: 'anchors', label: 'Anchors', kind: 'area' },
    { k: 'rebelays', label: 'Rebelays', kind: 'text' },
    { k: 'inplace', label: 'Rope in place', kind: 'one', choices: ['Yes', 'Partly', 'No'] },
    { k: 'rigged', label: 'Last rigged', kind: 'day' },
    { k: 'by', label: 'By', kind: 'text' },
    { k: 'notes', label: 'Notes', kind: 'area' },
  ];
  /** The two lists a project keeps one record a line of, in FLEX or in a spreadsheet: how each is written in the log and where its records are. */
  const LISTS = {
    leads: { kind: 'leads', op: 'lead', own: 'leads', theirs: 'sheetLeads', fields: LEAD_FIELDS },
    rigging: { kind: 'rigging', op: 'rig', own: 'rigs', theirs: 'sheetRigs', fields: RIG_FIELDS },
  };
  // The list of a project's files, one line a file (the "All files" tab of its Overview spreadsheet). Only in a spreadsheet;
  // what is about a file in FLEX is the tags of its document. (Its `station` is the file's name, and it has no cave of its own.)
  const FILE_LIST = { kind: 'files', op: 'file', fields: [
    { k: 'type', label: 'Type', kind: 'text' }, { k: 'caves', label: 'Caves', kind: 'many' }, { k: 'about', label: 'About', kind: 'text' },
    { k: 'date', label: 'Date', kind: 'day' }, { k: 'by', label: 'By', kind: 'text' }, { k: 'notes', label: 'Notes', kind: 'text' }, { k: 'link', label: 'Link', kind: 'text' }, { k: 'dir', label: 'Folder', kind: 'text' }] };
  const ropeLine = (f, len = v => v + ' m') => [f.type, f.drop != null ? (typeof f.drop === 'number' ? len(f.drop) : f.drop) : '', f.rope != null ? 'rope ' + (typeof f.rope === 'number' ? len(f.rope) : f.rope) : '', f.inplace ? (f.inplace === 'Yes' ? 'rope in place' : f.inplace === 'No' ? 'no rope in place' : 'rope partly in place') : ''].filter(Boolean).join(' · ');
  // (len: a length in metres in the units shown.) A project's rigging notes go in order from the entrance.
  const byDrop = (a, b) => (Number(a.fields.no) || 1e9) - (Number(b.fields.no) || 1e9) || String(a.fields.where || '').localeCompare(String(b.fields.where || ''), undefined, { numeric: true });
  const liveRigs = S => Object.values((S && S.rigs) || {}).filter(R => !R.deleted).sort(byDrop);
  /** Is it rigged? 'yes', 'part', 'no', or '' when nobody said (or in words FLEX doesn't know): never guessed. */
  function rigState(f) {
    const v = String((f && f.inplace) || '').trim().toLowerCase();
    return /^(yes|y|true|rigged|in place)$/.test(v) ? 'yes' : /^(no|n|false|none|not rigged|derigged|de-rigged)$/.test(v) ? 'no' : /^part(ly|ially|ial)?( rigged)?$/.test(v) ? 'part' : '';
  }
  // How each is shown, on the computer and the phone. gap: the part of a dash that is empty (0: an unbroken rope), so
  // that nobody has to tell green from red.
  const RIG_LOOK = {
    yes: { color: '#3ddc6e', gap: 0, word: 'rigged' }, part: { color: '#ffb02e', gap: 0.22, word: 'partly rigged' },
    no: { color: '#ff5050', gap: 0.45, word: 'not rigged' }, '': { color: '#d8c7a0', gap: 0, word: '' },
  };
  const rigLook = f => RIG_LOOK[rigState(f)];

  // ── The rope of a rigging note ────────────────────────────────────────────
  /** The shortest way along the survey from one station to another: [a, …, b], or null. adj: station → [neighbour, metres, neighbour, metres, …]. */
  function surveyPath(adj, a, b) {
    if (a === b || !adj.has(a) || !adj.has(b)) return null;
    const dist = new Map([[a, 0]]), prev = new Map(), done = new Set(), heap = [[0, a]];
    const push = x => { let i = heap.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= x[0]) break; heap[i] = heap[p]; i = p; } heap[i] = x; };
    const pop = () => { const top = heap[0], x = heap.pop(), n = heap.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= x[0]) break; heap[i] = heap[c]; i = c; } heap[i] = x; } return top; };
    while (heap.length) {
      const [d, k] = pop();
      if (done.has(k)) continue;
      if (k === b) { const out = [b]; while (out[0] !== a) out.unshift(prev.get(out[0])); return out; }
      done.add(k);
      const nb = adj.get(k);
      for (let j = 0; j < nb.length; j += 2) { const nd = d + nb[j + 1]; if (nd < (dist.has(nb[j]) ? dist.get(nb[j]) : Infinity)) { dist.set(nb[j], nd); prev.set(nb[j], k); push([nd, nb[j]]); } }
    }
    return null;
  }
  /**
   * The rope itself, from the stations it passes ([x, y, z] in metres, z up): tied at both ends, a little beside the survey
   * line between them so that both can be seen, and hanging slightly where it goes across. → { pts: evenly spaced, len }
   */
  function ropeCurve(sts) {
    const p = sts.filter((q, i) => !i || Math.hypot(q[0] - sts[i - 1][0], q[1] - sts[i - 1][1], q[2] - sts[i - 1][2]) > 1e-3);
    if (p.length < 2) return null;
    const a = p[0], b = p[p.length - 1], hx = b[0] - a[0], hy = b[1] - a[1], h = Math.hypot(hx, hy), seg = [];
    let total = 0;
    for (let i = 0; i + 1 < p.length; i++) { const d = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1], p[i + 1][2] - p[i][2]); seg.push(d); total += d; }
    const side = h > 0.05 * total ? [-hy / h, hx / h] : [1, 0], off = Math.min(0.3, total * 0.05), ease = Math.min(1.5, total * 0.25), raw = [], N = 10;
    let at = 0;
    seg.forEach((d, i) => {
      const u = p[i], v = p[i + 1], sag = Math.min(0.4, 0.05 * Math.hypot(v[0] - u[0], v[1] - u[1]));
      for (let k = i ? 1 : 0; k <= N; k++) {
        const t = k / N, s = at + d * t, e = Math.min(1, Math.min(s, total - s) / ease), w = off * e * e * (3 - 2 * e);
        raw.push([u[0] + (v[0] - u[0]) * t + side[0] * w, u[1] + (v[1] - u[1]) * t + side[1] * w, u[2] + (v[2] - u[2]) * t - sag * 4 * t * (1 - t)]);
      }
      at += d;
    });
    const cum = [0]; for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1], raw[i][2] - raw[i - 1][2]));
    const len = cum[cum.length - 1], n = Math.max(12, Math.min(400, Math.ceil(len / 0.4))), pts = [];
    for (let i = 0, j = 0; i <= n; i++) {
      const s = len * i / n; while (j + 2 < cum.length && cum[j + 1] < s) j++;
      const t = Math.max(0, Math.min(1, (s - cum[j]) / ((cum[j + 1] - cum[j]) || 1))), u = raw[j], v = raw[j + 1];
      pts.push([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]);
    }
    return { pts, len };
  }
  // The rope's look, for both shaders. m: metres along it, t: -1…1 across, gap: RIG_LOOK. The strands are as wide as real ones
  // up close and grow in steps from farther away, so that it always looks like a rope and never shimmers.
  const ROPE_GLSL = `
vec4 flexRope(float m, float t, vec3 col, float gap) {
  float px = max(fwidth(m), 0.00001), lay = max(0.12, exp2(ceil(log2(px * 7.0)))), r = abs(t);
  float s = fract(m / lay + t * 0.4), strand = smoothstep(0.0, 0.22, s) * (1.0 - smoothstep(0.78, 1.0, s));
  vec3 c = col * mix(0.42, 1.0, strand) * mix(0.62, 1.12, sqrt(max(0.0, 1.0 - t * t)));
  c = mix(c, vec3(0.04, 0.05, 0.05), smoothstep(0.62, 0.8, r));
  float a = 1.0 - smoothstep(0.88, 1.0, r);
  if (gap > 0.0) { float w = lay * 3.5, d = fract(m / w), f = min(px / w, 0.1); a *= smoothstep(0.0, f, d) * (1.0 - smoothstep(1.0 - gap - f, 1.0 - gap, d)); }
  return vec4(min(c, vec3(1.0)), a);
}`;
  /** The mark of a rigging note: a carabiner. Its gate is shut when the drop is rigged and open when it isn't; "?" when nobody said. px: its height on the screen; g.: a canvas at twice that. */
  function drawRigIcon(px, state, canvas) {
    const c = canvas || document.createElement('canvas'), W = Math.max(8, Math.round(px * 2)); c.width = c.height = W;
    const g = c.getContext('2d'), k = W / 52, col = RIG_LOOK[state || ''].color;
    g.scale(k, k); g.lineCap = 'round'; g.lineJoin = 'round';
    const body = () => { g.beginPath(); g.moveTo(37, 19); g.bezierCurveTo(37, 9, 31, 5, 24, 5); g.bezierCurveTo(15, 5, 12, 10, 12, 17); g.lineTo(14, 37); g.bezierCurveTo(15, 44, 19, 47, 25, 47); g.bezierCurveTo(32, 47, 36, 43, 36, 37); g.stroke(); };
    const gate = () => { g.beginPath(); g.moveTo(36, 37); if (state === 'no') g.lineTo(24, 24); else if (state === 'part') g.lineTo(30, 21); else g.lineTo(37, 19); g.stroke(); };
    [['rgba(0,0,0,.85)', 11, 9.5], [col, 6, 4.5]].forEach(([s, w, w2]) => { g.strokeStyle = s; g.lineWidth = w; body(); g.lineWidth = w2; gate(); });
    if (!state) { g.font = '900 24px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText('?', 25, 27); g.fillStyle = col; g.fillText('?', 25, 27); }
    return c;
  }
  function leadLists(S) {
    const out = {};
    Object.keys(LEAD).forEach(k => {
      const base = LEAD[k].map(x => (Array.isArray(x) ? x.slice(0, 2) : [x, x]));
      const extra = ((S && S.lists && S.lists[k]) || []).filter(v => !base.some(b => b[0] === v)).map(v => [v, v]);
      out[k] = base.concat(extra);
    });
    return out;
  }
  const statusLabel = v => (LEAD.status.find(s => s[0] === v) || [v, v || 'Open'])[1];
  // Active unless its status is one of the closed ones (no status = open).
  const leadActive = l => !l.deleted && (LEAD.status.find(s => s[0] === (l.fields && l.fields.status)) || [0, 0, true])[2];

  /**
   * A survey file's leads that the project's spreadsheet has too, so that each is listed once: the ids in `file`.
   * Only a sure match counts: the same station, the same words (spaces and capitals aside), and no date or size that says otherwise.
   * One line stands for one lead. Nothing is changed in either. file, sheet: [{ id, target, fields }].
   */
  function sameLeads(file, sheet) {
    const words = f => String((f && f.desc) || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const day = f => (/\d{4}-\d\d-\d\d/.exec(String((f && f.found) || '')) || [''])[0];
    const len = v => (v == null || v === '' || !isFinite(v) ? null : +v), near = (a, b) => len(a) == null || len(b) == null || Math.abs(a - b) < 0.05;
    const at = new Map(), out = new Set();
    (sheet || []).forEach(x => { const w = words(x.fields); if (!w || parseTarget(x.target).kind !== 'station') return; const k = x.target + '|' + w; if (!at.has(k)) at.set(k, []); at.get(k).push(x); });
    if (at.size) (file || []).forEach(x => {
      const w = words(x.fields), l = w && at.get(x.target + '|' + w), a = x.fields;
      const i = l ? l.findIndex(({ fields: b }) => (!day(a) || !day(b) || day(a) === day(b)) && near(a.w, b.w) && near(a.h, b.h)) : -1;
      if (i >= 0) { l.splice(i, 1); out.add(x.id); }
    });
    return out;
  }

  // ── The Leads spreadsheet ─────────────────────────────────────────────────
  // A project's leads kept by people in a shared spreadsheet: one line a lead, a line of headings near the top. Columns
  // are found by their heading, in any order; a heading FLEX does not know is left alone. rows: the cells as shown.
  // → null when there is no such list, else { head, leads: [{ row, cave, area, station, scan, checked, fields, open }], no }
  //   row: the line's number in the spreadsheet (from 1) · open: from its status, or its "Open?" cell for a status of the
  //   group's own · no: headings not found that FLEX would show · cols: which column (from 0) each key is in ·
  //   feet: number columns in feet.
  // Three columns are FLEX's (sheet_files.js adds them with the first change it saves, where they are missing): Recently added (who, and the day;
  // left out here after 30 days), Notes, and FLEX ID (hidden): "<id>.<mark of its cave and station>". A mark that no longer
  // fits its line (a sort of only some columns, a line copied or used again) makes the id void: id is then undefined.
  const SHEET_COLS = {
    open: ['open', 'open or closed'], cave: ['cave', 'cave name'], area: ['area', 'part of the cave'], station: ['station', 'survey station'], scan: ['scan', 'survey scan'], checked: ['checked', 'last checked'],
    status: ['status'], types: ['needs', 'what it needs', 'type'], priority: ['priority'], desc: ['description', 'lead'], notes: ['notes', 'note', 'comments'], recent: ['recently added'], id: ['flex id'], potential: ['potential'], air: ['air'], water: ['water'],
    w: ['width'], h: ['height'], seen: ['seen', 'length seen', 'length / depth seen'], ground: ['sediment / rock', 'sediment', 'rock'], hazards: ['hazards', 'hazard'], temp: ['temperature'], sound: ['sounds / echo', 'sounds', 'echo'],
    gear: ['gear needed', 'gear'], effort: ['people / time', 'people / time estimate'], into: ['surveyed into'], found: ['found by', 'found by / when'], foundOn: ['found on', 'date found'],
  };
  // The Rigging spreadsheet: the same, with a line a drop (Cave, Where, Station, Drop, Rope, …). It has no status: every line counts.
  const RIG_COLS = {
    cave: ['cave', 'cave name'], no: ['#', 'no', 'no.', 'number'], where: ['where', 'name', 'pitch', 'drop name', 'name of the drop'], station: ['station', 'survey station', 'start station', 'from station'], end: ['end station', 'to station'], area: ['area', 'part of the cave'], type: ['type', 'kind'],
    drop: ['drop', 'depth'], rope: ['rope', 'rope length'], anchors: ['anchors', 'anchor'], rebelays: ['rebelays', 'rebelay'], inplace: ['in place', 'rope in place'], rigged: ['last rigged', 'rigged', 'rigged on'],
    by: ['by', 'rigged by', 'who'], notes: ['notes', 'note', 'comments'], recent: ['recently added'], id: ['flex id'],
  };
  const FILE_COLS = {
    station: ['file', 'file name'], type: ['type', 'kind'], caves: ['caves', 'cave'], about: ['about', 'what it is about'], date: ['date'], by: ['by', 'made by', 'author', 'authors', 'author / team'], dir: ['folder', 'in folder'],
    notes: ['notes', 'note', 'comments'], link: ['link', 'url'], recent: ['recently added'], id: ['flex id'],
  };
  const RECENT_DAYS = 30;
  function sheetIdMark(cave, station) {
    let h = 0x811c9dc5;
    for (const c of `${cave}|${station}`.toLowerCase().replace(/\s+/g, ' ')) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
    return h.toString(36);
  }
  const sheetIdCell = (id, cave, station) => id + '.' + sheetIdMark(cave, station);
  /** "Ana, 2026-01-31" older than 30 days? (Anything else a person wrote there is theirs: never old.) */
  const recentIsOld = (v, now = Date.now()) => { const m = /, (\d{4}-\d\d-\d\d)$/.exec(String(v || '')); return !!m && now - Date.parse(m[1]) > RECENT_DAYS * 864e5; };
  /** A field as its cell: what a person would have typed. L: readLeadSheet's answer. */
  function leadSheetCell(L, k, v) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
    if (k === 'status') return statusLabel(v);
    if (Array.isArray(v)) return v.join((L.sep && L.sep[k]) || ', ');
    if (typeof v === 'number') return L.feet.includes(k) ? +(v / FT).toFixed(1) : v;
    return k === 'priority' && /^\d+$/.test(v) ? Number(v) : String(v);
  }
  // Several names in one cell: "Lantern Cave, Paper Moon Cave", or with ";" (then a comma is part of a name). A comma in brackets
  // is part of what is said there: "rope (30, 15), dig".
  const cellList = (v, sep) => String(v == null ? '' : v).split(/;/.test(sep || '') ? /;/ : /[,;](?![^(]*\))/).map(x => x.trim()).filter(Boolean);
  const readLeadSheet = rows => readSheet(rows, LISTS.leads), readRigSheet = rows => readSheet(rows, LISTS.rigging), readFileSheet = rows => readSheet(rows, FILE_LIST);
  /** (`leads` in the answer: the lines, whichever list it is.) */
  function readSheet(rows, K) {
    const rig = K.kind === 'rigging', files = K.kind === 'files', COLS = rig ? RIG_COLS : files ? FILE_COLS : SHEET_COLS;
    const cell = v => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
    const title = v => cell(v).toLowerCase().replace(/\([^)]*\)/g, '').replace(/[?:*]/g, '').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim();
    let head = -1, col = null;
    for (let i = 0; i < Math.min(rows.length, 15) && head < 0; i++) {
      const c = {};
      (rows[i] || []).forEach((v, k) => { const t = title(v), key = t && Object.keys(COLS).find(x => COLS[x].includes(t)); if (key && c[key] === undefined) c[key] = k; });
      if (files ? c.station !== undefined && (c.caves !== undefined || c.about !== undefined) : c.cave !== undefined && (rig ? (c.station !== undefined || c.where !== undefined) && (c.rope !== undefined || c.drop !== undefined || c.anchors !== undefined)
        : (c.station !== undefined || c.desc !== undefined) && (c.status !== undefined || c.open !== undefined))) { head = i; col = c; }
    }
    if (head < 0) return null;
    const feet = k => /\((ft|feet|foot|')\)/i.test(cell(rows[head][col[k]]));
    const pickOf = (list, v) => { const l = v.toLowerCase(); const hit = list.find(x => (Array.isArray(x) ? x[1] : x).toLowerCase() === l || (Array.isArray(x) && x[0] === l)); return hit ? (Array.isArray(hit) ? hit[0] : hit) : v; };
    // How people part names in each of those columns: FLEX reads and writes them the same way.
    const sep = {};
    K.fields.filter(fd => fd.kind === 'many' && COLS[fd.k] && col[fd.k] !== undefined).forEach(fd => {
      let semi = 0, comma = 0;
      for (let i = head + 1; i < rows.length; i++) { const v = cell((rows[i] || [])[col[fd.k]]).replace(/\([^)]*\)/g, ''); if (v.includes(';')) semi++; else if (v.includes(',')) comma++; }
      if (semi > comma) sep[fd.k] = '; ';
    });
    const leads = [], ids = new Set();
    rows.slice(head + 1).forEach((r, i) => {
      const at = k => (col[k] === undefined ? '' : cell((r || [])[col[k]])), f = {};
      const o = { row: head + 2 + i, cave: at('cave'), area: at('area'), station: at('station'), scan: at('scan'), checked: at('checked'), fields: f };
      K.fields.forEach(fd => {
        const v = at(fd.k);
        if (!v || !COLS[fd.k]) return;
        const list = fd.list ? LEAD[fd.list] : fd.choices || [];
        if (fd.kind === 'many') f[fd.k] = cellList(v, sep[fd.k]).map(x => pickOf(list, x));
        else if (fd.kind === 'one') f[fd.k] = pickOf(list, v);
        else if (fd.kind === 'num') {
          const m = /^(-?\d+(?:[.,]\d+)?)\s*(m|ft|feet|')?$/i.exec(v);
          f[fd.k] = m ? +(Number(m[1].replace(',', '.')) * ((m[2] ? !/^m$/i.test(m[2]) : feet(fd.k)) ? FT : 1)).toFixed(2) : v;
        } else f[fd.k] = v;
      });
      if (at('foundOn')) f.found = [f.found, at('foundOn')].filter(Boolean).join(', ');
      // A line only prepared (a status, the Open? formula, a cave picked, a number) says nothing yet.
      if (files ? !o.station : !o.station && !o.area && !o.scan && !Object.keys(f).some(k => k !== 'status' && k !== 'no')) return;
      const known = LEAD.status.find(s => s[0] === (f.status || 'open'));
      o.open = known && (f.status || !at('open')) ? known[2] : !/^(closed|no|false)$/i.test(at('open'));
      if (rig || files) o.open = true; else if (!f.status) f.status = 'open';
      const m = /^([A-Za-z0-9_-]+)\.([a-z0-9]+)$/.exec(at('id'));
      if (m && m[2] === sheetIdMark(o.cave, o.station) && !ids.has(m[1])) { o.id = m[1]; ids.add(m[1]); }
      if (at('notes')) o.notes = at('notes');
      if (at('recent') && !recentIsOld(at('recent'))) o.recent = at('recent');
      if (at('foundOn')) o.foundOn = at('foundOn');
      leads.push(o);
    });
    return { head: head + 1, leads, cols: col, sep, feet: (rig ? ['drop', 'rope'] : files ? [] : ['w', 'h', 'seen']).filter(k => col[k] !== undefined && feet(k)), no: (rig ? ['station', 'where', 'drop', 'rope'] : files ? ['type', 'caves', 'about', 'link'] : ['station', 'status', 'desc']).filter(k => col[k] === undefined) };
  }

  // ── What a file is about, in words and in tags ───────────────────────────
  // The list of files says it in plain words (Caves: "Lantern Cave, Paper Moon Cave", About: "Old Gallery, OG1 to OG12"). The
  // names FLEX knows in them are read as tags; the rest is only shown. names: what a project has:
  //   { caves: [{ id, names: [] }], codes: cave → its survey codes, station: (cave, name) → the station's own spelling, or null }
  const plainWords = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const caveScan = (text, names) => {
    let left = ' ' + plainWords(text) + ' ';
    const out = [], all = [], short = new Map();
    names.caves.forEach(c => c.names.forEach(n => {
      const w = plainWords(n), s = w.replace(/ (cave|caves|pit)$/, '');
      if (w) all.push([w, c.id]);
      if (s !== w && s.length > 3) (short.get(s) || short.set(s, new Set()).get(s)).add(c.id);
    }));
    short.forEach((ids, s) => { if (ids.size === 1) all.push([s, [...ids][0]]); });            // "Lantern" for Lantern Cave, if only one cave can be meant
    all.sort((a, b) => b[0].length - a[0].length).forEach(([w, id]) => {                        // the longest first: a cave's name inside another's is not that cave
      if (!left.includes(' ' + w + ' ')) return;
      left = left.split(' ' + w + ' ').join(' | ');
      if (!out.includes(id)) out.push(id);
    });
    return { ids: out, left: left.trim() };                                                     // left: the words that are no cave's name
  };
  const cavesIn = (text, names) => caveScan(text, names).ids;
  /** The surveys, stations and ranges of stations a text names, in these caves, as tags. prose: longer notes, where a survey's
   *  code counts only beside the word survey ("US" is mostly not survey US). */
  function placesIn(text, names, cids, { prose = false } = {}) {
    const out = [], put = t => { if (!out.includes(t)) out.push(t); }, s = String(text || '').replace(/_/g, ' ');
    cids.forEach(cid => {
      const st = n => names.station(cid, n), codes = names.codes(cid) || [];
      const rest = s.replace(/([\p{L}][\p{L}-]*\d+[a-z]?)\s*(?:\bto\b|-|–|~|\bthrough\b)\s*(\p{L}[\p{L}-]*)?(\d+[a-z]?)(?![\p{L}\d])/giu, (m, a, pre, b) => {
        const A = st(a), B = st((pre || a.replace(/\d+[a-z]?$/i, '')) + b);
        if (!A || !B) return m;
        put(T.area(cid, A + '~' + B)); return ' ';
      });
      const words = rest.split(/[^\p{L}\p{N}.'-]+/u).map(w => w.replace(/^[.'-]+|[.'-]+$/g, '')).filter(Boolean);
      words.forEach((w, i) => {
        if (/\d/.test(w) && /\p{L}/u.test(w)) { const n = st(w); if (n) { put(T.station(cid, n)); return; } }
        if (codes.includes(w) && ((w.length > 1 && !prose) || /^surveys?$/i.test(words[i - 1] || '') || (w.length > 1 && /^surveys?$/i.test(words[i + 1] || '')))) put(T.survey(cid, w));
      });
    });
    return out;
  }
  /** Tags as the two cells of the list: { caves: [names], about: [words] }. cave: id → how it is spelled there; label: any other tag. */
  function fileWords(tags, cave, label) {
    const P = tags.map(parseTarget), caves = [], about = [], put = (l, v) => { if (v && !l.includes(v)) l.push(v); };
    P.forEach(t => { if (t.cave) put(caves, cave(t.cave)); });
    const many = new Set(P.filter(t => t.cave).map(t => t.cave)).size > 1;
    P.forEach((t, i) => {
      if (/^(project|cave|)$/.test(t.kind)) return;
      const what = t.kind === 'survey' ? 'Survey ' + t.code : t.kind === 'station' ? t.name : t.kind === 'area' ? t.spec.replace(/\s*~\s*/g, ' to ').replace(/\s*,\s*/g, ', ') : label(tags[i]);
      put(about, what && many && /^(survey|station|area)$/.test(t.kind) ? `${what} in ${cave(t.cave)}` : what);
    });
    return { caves, about };
  }
  const baseName = n => String(n || '').split('/').pop(), noExt = n => baseName(n).replace(/\.[a-z][a-z0-9]{0,9}$/i, '');
  /** Is it the same file by name? (People leave the ending out.) */
  const sameFile = (a, b) => { const x = plainWords(baseName(a)), y = plainWords(baseName(b)); return !!x && (x === y || x === plainWords(noExt(b)) || plainWords(noExt(a)) === y); };
  /** Is the file (its path) in the folder a line names? The line may leave out the folders above it. */
  function inFolder(p, dir) {
    const f = String(p || '').replace(/^@[^/]+\//, '').split('/').slice(0, -1).map(plainWords), d = String(dir || '').replace(/\\/g, '/').split('/').filter(x => x.trim() && x !== '.').map(plainWords);
    return d.length > 0 && d.length <= f.length && d.every((x, i) => x === f[f.length - d.length + i]);
  }
  const KIND_TYPE = { 'sketch-plan': 'Survey scan', 'sketch-profile': 'Survey scan', 'cross-sections': 'Survey scan', 'shot-table': 'Survey scan', notes: 'Survey scan', topodroid: 'Survey data', 'trip-report': 'Trip report',
    map: 'Finished map', photo: 'Photo', video: 'Video', letter: 'Article', other: 'Other' };
  const fileType = d => (d.folder && docMedia(d) ? 'Photo album' : KIND_TYPE[d.kind] || d.kind || 'Other');
  /**
   * The project's documents that the list of files has nothing about yet, or that have tags since: { doc, upto, who, file, d } (a
   * new line) or with { more: the new tags }. Those whose file is in the project's folder, added since the project has the list;
   * photos and videos only as an album. A line somebody deleted there is not made again.
   */
  function fileOutbox(D, P) {
    const sh = P.sheets.files;
    if (!sh) return [];
    return docsOf(D, P).map(d => {
      const p = (d.file && d.file.path) || '', tags = docTargets(d);
      if (!p || p[0] === '@' || !d.created) return null;
      const o = { doc: d.id, upto: ['*'].concat(tags), who: d.created.who, d, file: baseName(d.folder ? p.split('/').slice(0, -1).join('/') : p), dir: p.split('/').slice(0, d.folder ? -2 : -1).join('/') };
      if (d.listed && d.listed.id === sh.id) { const more = tags.filter(t => !d.listed.upto.includes(t)); return more.length ? Object.assign(o, { more, upto: more }) : null; }
      return String(d.created.t) >= String(sh.t) && (d.folder || !docMedia(d)) ? o : null;
    }).filter(Boolean);
  }
  // ── Where a new file goes ─────────────────────────────────────────────────
  const HOMES = [                                                     // by the file's ending: kind, folder
    [/^(dat|plt|mak|clp|cwp|svx|3d|srv|wpj|wrl|th|th2|thconfig|top|tdr|tro|trox)$/, 'Survey data', 'Survey Data'], [/^(kml|kmz|gpx|geojson|shp|shx|dbf|prj|gpkg|qgz|qgs|las|laz)$/, 'GIS', 'GIS'],
    [/^(ai|psd|svg|dwg|dxf|cdr|afdesign|xvi|xtherion|indd|eps)$/, 'Working carto', 'Carto/Working Carto']];
  /**
   * What an Inbox file looks to be, and where it would go: { kind, date, tags, to }. to '': FLEX can't tell. By its name and ending
   * only (camera: the picture carries camera data; inside: a folder's file names), so a person says yes first. dirs: the project's folders.
   */
  function suggestFile(name, { names, dirs = [], camera = false, inside = null } = {}) {
    const title = inside ? baseName(name) : noExt(name), text = title.replace(/_/g, ' '), extOf = n => (/\.([a-z0-9]+)$/i.exec(n) || [0, ''])[1].toLowerCase();
    const { ids: cids, left } = caveScan(text, names), places = placesIn(text, names, cids), tags = cids.filter(c => !places.some(t => parseTarget(t).cave === c)).map(T.cave).concat(places);
    const day = /(?:^|[^\d])((?:19|20)\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?!\d)/.exec(title), date = day ? day.slice(1, 4).join('-') : '';
    const has = re => re.test(left), files = inside || [name], home = files.map(extOf).map(x => HOMES.find(h => h[0].test(x))), papers = files.every(n => /^(pdf|tiff?|jpe?g|png|webp|heic)$/i.test(extOf(n)));
    let kind = '', top = '';
    const set = (k, t) => { kind = k; top = t; };
    if (home[0] && (!inside || home.filter(Boolean).length > files.length / 2)) set(home[0][1], home[0][2]);
    else if (inside && home.some(h => h && h[2] === 'Survey Data')) set('Survey data', 'Survey Data');
    else if (has(/topodroid|\btdr\b/i)) set('Survey data', 'Survey Data');
    else if (has(/\btrip ?packets?\b/i)) set('other', dirs.includes('Trip Packets') ? 'Trip Packets' : 'Trips/Trip Packets');
    else if (has(/\b(trip|field) ?(report|notes)\b|\breport\b/i) && !has(/\b(geolog|science|study)/i)) set('trip-report', dirs.includes('Trips') ? 'Trips/Trip Reports' : 'Trip Reports');
    else if (has(/\b(leads?|gear|inventory|rigging)\b/i) && !papers) set('other', 'Leads, Inventory and Rigging');                 // (an older project's folder: now they are in the workbook)
    else if (has(/\b(topo|geolog\w*|surface|contours?|aerial|hillshade|lidar)\b/i) && has(/\bmap\b/i)) set('GIS', 'GIS');
    else if (papers && has(/\bmap\b/i)) set('map', 'Carto/Finished Maps');
    else if (has(/\b(article|newsletter|journal|bulletin|paper|thesis|geology|hydrology|biology|dye trace|history)\b/i)) set('letter', 'Library');
    else if (has(/\b(permit|waiver|budget|packing|agenda|minutes)\b/i)) set('other', 'Misc');
    else {
      const k = inside ? (files.every(n => PHOTO_EXT.test(extOf(n)) || VIDEO_EXT.test(extOf(n))) ? (has(/scan|sketch|notes?\b/i) || (places.length && !has(/photo|pic|album/i)) ? 'notes' : 'photo') : '') : suggestKind({ name: (/^(IMG|DSC|PXL|MVIMG|DJI|GOPR|P\d{6})/i.test(title) ? title : left) + '.' + extOf(name), camera });
      if (/^(photo|video)$/.test(k) && !(places.length && !camera && k === 'photo' && !inside && !has(/photo|pic/i))) set(k, 'Media');
      else if (/^(sketch-plan|shot-table|notes)$/.test(k) || (papers && places.length)) set(/^(sketch-plan|shot-table)$/.test(k) ? k : 'notes', 'Sketches');
    }
    const tops = new Set(dirs.map(d => d.split('/')[0]));
    let to = top && tops.has(top.split('/')[0]) ? top : '';
    if (to && /^(Survey Data|Sketches|Carto\/Working Carto)$/.test(to) && cids.length === 1) {       // in the cave's own folder: the one there is, else one of its name
      const c = names.caves.find(x => x.id === cids[0]), have = dirs.find(d => d.startsWith(to + '/') && !d.slice(to.length + 1).includes('/') && c.names.some(n => plainWords(n) === plainWords(d.slice(to.length + 1))));
      to = have || to + '/' + c.names[0].replace(/[<>:"/\\|?*]/g, '-').trim();
    }
    return { kind: kind || 'other', date, tags, to, title: title.slice(0, 80) };
  }

  // ── Leads on their way between FLEX and the spreadsheet ───────────────────
  // A phone has no way to the spreadsheet: what it adds or changes comes home in the project's log (a sync file), and a FLEX
  // that is signed in sends it on (project-sheet.js). A lead of the spreadsheet changed on a phone is lead.set with `sheet`:
  // which line it was ({ id, row, cave, station, fields }); its `prev` is what the phone saw. lead.sheet says what is in the
  // spreadsheet by now: `upto`, the entries that went, and which spreadsheet (`send`: a person chose to put it there; `keep`: it stays in FLEX).
  // Leads that live in the spreadsheet are S.sheetLeads, not S.leads: the spreadsheet is their main copy. A lead first kept
  // here has its own id as the line's FLEX ID, so two computers sending the same lead make one line.
  const sameValue = (a, b) => { const n = v => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : Array.isArray(v) ? v.map(String).sort() : String(v)); return JSON.stringify(n(a)) === JSON.stringify(n(b)); };
  /** The spreadsheet's fields with a record's changes on top, where the spreadsheet still says what the change was made from. */
  function sheetFields(S, now, ...recs) {
    const out = Object.assign({}, now);
    recs.filter(Boolean).forEach(L => L.history.map(id => S.byId.get(id)).forEach(e => {
      if (e && /^(lead|rig)\.set$/.test(e.op) && e.prev) Object.keys(e.fields || {}).forEach(k => { if (sameValue(out[k], e.prev[k])) { if (e.fields[k] == null) delete out[k]; else out[k] = clone(e.fields[k]); } });
    }));
    return out;
  }
  /** Where a note is now, for one that says `target`: moved since by this record (rig.set prevTarget), or still there. */
  const movedTo = (S, target, L) => ((L && L.history) || []).map(id => S.byId.get(id)).reduce((t, e) => (e && e.prevTarget === t && e.target ? e.target : t), target);
  /** Leads kept in FLEX that could go in the spreadsheet: at a station or a cave, not a survey file's own. */
  const couldGo = L => !L.deleted && L.source !== 'export' && /^(station|cave)$/.test(parseTarget(L.target || '').kind);
  /** What is not in the spreadsheet yet: { lead, upto, who, target, fields } (a new line), or with { base, was } a change to one. K: which list (`lead`: the record's id, of either). */
  function sheetOutbox(S, K = LISTS.leads) {
    const sh = S.sheets[K.kind], out = [];
    if (!sh) return out;
    const late = L => String(L.created.t) >= String(sh.t);                    // found since the project has its spreadsheet; older ones wait for a person
    Object.values(S[K.own]).forEach(L => {
      if (couldGo(L) && !L.keep && (L.send || (late(L) && !L.source))) out.push({ lead: L.id, upto: L.history.slice(), who: L.created.who, target: L.target, fields: Object.fromEntries(Object.entries(L.fields).filter(([, v]) => v != null)) });
    });
    Object.values(S[K.theirs]).forEach(L => {
      const left = L.history.map(id => S.byId.get(id)).filter(e => !(L.sent || []).includes(e.id)), fields = {}, base = {};
      const moved = left.filter(e => e.prevTarget && parseTarget(e.target).kind === 'station').pop(), station = moved ? parseTarget(moved.target).name : '';      // it has a station now
      left.forEach(e => {
        if (e.op !== K.op + '.set') return;
        Object.keys(e.fields || {}).forEach(k => {
          const prev = e.prev ? e.prev[k] : null;
          if (!(k in fields) || !sameValue(prev, fields[k])) base[k] = prev == null ? null : clone(prev);       // made from something newer: that counts
          fields[k] = clone(e.fields[k]);
        });
      });
      Object.keys(fields).forEach(k => { if (sameValue(fields[k], base[k])) { delete fields[k]; delete base[k]; } });
      if (Object.keys(fields).length || station) out.push(Object.assign({ lead: L.id, upto: left.map(e => e.id), who: L.updated.who, target: L.target, fields, base, was: L.sheet ? clone(L.sheet) : { id: L.id } }, station ? { station } : {}));
    });
    return out;
  }

  // ── Record history and conflicts ─────────────────────────────────────────
  // A record (note, lead, document) is a list of entries. Heads: entries no
  // other entry of the record builds on. More than one head = edits that
  // never saw each other.
  function heads(rec) {
    const sup = new Set();
    rec.entries.forEach(e => baseOf(e).forEach(b => sup.add(b)));
    return rec.entries.filter(e => !sup.has(e.id));
  }

  // ── Project replay ────────────────────────────────────────────────────────
  const TRIP_LISTS = ['people', 'caves', 'links'];
  function emptyProject(pid) {
    return { id: pid, name: '', desc: '', lists: {}, caves: {}, aliases: {}, notes: {}, leads: {},
             surveys: {}, order: [], caveUpdates: {}, surveyVersions: {}, segments: {}, cavefiles: {}, systems: {}, layers: {}, sources: {}, sheets: {}, sheetLeads: {}, rigs: {}, sheetRigs: {}, features: {}, groups: {}, presets: {}, arealabels: {}, rmarks: {}, entrances: {}, trips: {}, scanfixes: {}, scanpins: {}, proposals: {}, archived: null, footprint: null, moves: {}, log: [], byId: new Map() };
  }
  // Field-survey entries name their survey in `sid`. survey.set and survey.delete once wrote it in `id`, over
  // the entry's own id ("<dev>.<seq>"), so every later change to a survey looked like a copy of its first and was
  // dropped as one (a declination typed after anything else was lost), and a sync file's check of the id refused
  // them. fixLegacy reads such an entry as if it had been written properly.
  function fixLegacy(e) {
    if (e && (e.op === 'survey.set' || e.op === 'survey.delete') && e.sid == null && e.dev && e.seq > 0 && e.id !== e.dev + '.' + e.seq)
      return Object.assign({}, e, { sid: e.id, id: e.dev + '.' + e.seq });
    return e;
  }
  function applyFieldSurvey(e, S) {
    const sv = e.sid != null ? S.surveys[e.sid] : null;
    switch (e.op) {
      case 'survey.add': case 'survey.restore': {
        const s = clone(e.survey);
        if (!s.shots) s.shots = [];
        S.surveys[s.id] = s;
        if (!S.order.includes(s.id)) S.order.push(s.id);
        return true;
      }
      case 'survey.set': { const id = e.sid != null ? e.sid : e.id; if (S.surveys[id]) Object.assign(S.surveys[id], clone(e.patch)); return true; }
      case 'survey.delete': { const id = e.sid != null ? e.sid : e.id; delete S.surveys[id]; S.order = S.order.filter(x => x !== id); return true; }
      case 'shot.add':
        if (sv) {
          const i = e.index != null && e.index >= 0 && e.index <= sv.shots.length ? e.index : sv.shots.length;
          sv.shots.splice(i, 0, clone(e.shot));
        }
        return true;
      case 'shot.set':
        if (sv) { const i = sv.shots.findIndex(s => s.id === e.shot.id); if (i >= 0) sv.shots[i] = clone(e.shot); }
        return true;
      case 'shot.delete': if (sv) sv.shots = sv.shots.filter(s => s.id !== e.shotId); return true;
      case 'cave.update': S.caveUpdates[e.cave] = { id: e.id, file: e.file, plt: e.plt, fit: e.fit, t: e.t, who: e.who }; return true;
      case 'cave.revert': delete S.caveUpdates[e.cave]; return true;
      default: return false;
    }
  }
  // ── Scan compare: corrections and page marks ─────────────────────────────
  // scanfix.set { fix, file, survey, n, from, to, field, was, now, page, doc } — one value of one shot of a survey file
  // as the scanned page has it. `file`: the survey file's path in the project folder; `survey`: its survey name; `n`:
  // the shot's place in that survey (0 = first; -1 for the survey's own values, field 'declination'); `from` / `to`:
  // the shot's stations as the file has them (to find it again if shots are added above it); `was`: the file's value;
  // `now`: the correction. removed: true takes it back. The last entry for a fix wins (replay order).
  const SCANFIX_FIELDS = ['from', 'to', 'len', 'az', 'inc', 'baz', 'binc', 'l', 'r', 'u', 'd', 'declination'];
  function applyScanFix(S, e) {
    if (e.fix == null || e.fix === '') return;
    const id = String(e.fix);
    const cur = S.scanfixes[id];
    if (e.removed) { if (cur) { cur.removed = true; cur.updated = { t: e.t, who: e.who }; cur.history.push(e.id); } return; }
    if (!SCANFIX_FIELDS.includes(String(e.field || '')) || e.file == null || e.survey == null) return;
    const f = cur || (S.scanfixes[id] = { id, created: { t: e.t, who: e.who }, history: [] });
    f.file = String(e.file); f.survey = String(e.survey); f.n = Number.isFinite(+e.n) ? +e.n : -1;
    f.from = e.from == null ? '' : String(e.from); f.to = e.to == null ? '' : String(e.to);
    f.field = String(e.field); f.was = e.was == null ? '' : String(e.was); f.now = e.now == null ? '' : String(e.now);
    f.page = e.page ? String(e.page) : ''; f.doc = e.doc ? String(e.doc) : '';
    f.removed = false; f.updated = { t: e.t, who: e.who }; f.history.push(e.id);
  }
  // scanpin.set { page, key, y } — where on a page (its sha256) a shot (key "<survey file>|<survey>|<n>") is written:
  // y from 0 (top) to 1 (bottom) of the page as shown. y: null removes the mark.
  function applyScanPin(S, e) {
    if (!e.page || e.key == null) return;
    const k = String(e.page) + '|' + String(e.key);
    if (e.y == null || !Number.isFinite(+e.y)) { delete S.scanpins[k]; return; }
    S.scanpins[k] = { page: String(e.page), key: String(e.key), y: Math.max(0, Math.min(1, +e.y)), t: e.t, who: e.who };
  }
  // The live corrections of one survey of a file: [fix…] by shot order.
  function scanFixesOf(S, file, survey) {
    return Object.values((S && S.scanfixes) || {}).filter(f => !f.removed && f.file === String(file) && f.survey === String(survey))
      .sort((a, b) => a.n - b.n || (a.field < b.field ? -1 : 1));
  }

  // A feature's coordinates as [[lon, lat(, h)]…] of numbers. Already so (every entry FLEX writes): the entry's own
  // array is used, not a copy. Copying millions of track points at every replay cost seconds and doubled the memory;
  // nothing changes a feature's coords in place (a move is a new entry).
  function cleanCoords(cs) {
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (!Array.isArray(c) || c.length < 2 || c.length > 3 || typeof c[0] !== 'number' || typeof c[1] !== 'number' || (c.length === 3 && typeof c[2] !== 'number'))
        return cs.filter(c => Array.isArray(c) && c.length >= 2).map(c => c.slice(0, 3).map(Number));
    }
    return cs;
  }
  function replayProject(entries, pid) {
    const S = emptyProject(pid);
    const recs = { note: {}, lead: {}, rig: {}, sent: { lead: {}, rig: {} } };
    const ordered = causalOrder(dedupe((entries || []).map(fixLegacy)));   // the same entry merged twice counts once
    ordered.forEach(e => { S.byId.set(e.id, e); S.log.push(e); });
    const R = resolveProposals(ordered);
    S.proposals = R.proposals;
    const invEntries = [];                        // inventories (inv.* records): replayed by replayInventories, see the section at the end
    R.effective.forEach(e => {
      if (applyFieldSurvey(e, S)) return;
      switch (e.op) {
        case 'project.set':
          if (e.name != null) S.name = String(e.name);
          if (e.desc != null) S.desc = String(e.desc);
          break;
        case 'project.lists':
          Object.keys(e.add || {}).forEach(k => {
            const cur = S.lists[k] || (S.lists[k] = []);
            (e.add[k] || []).forEach(v => { v = String(v).trim(); if (v && !cur.includes(v)) cur.push(v); });
          });
          break;
        case 'cave.set': {
          const c = S.caves[e.cave] || (S.caves[e.cave] = { id: e.cave, name: '', sources: [], desc: '', t: e.t, who: e.who });
          if (e.name != null) c.name = String(e.name);
          if (e.sources != null) c.sources = clone(e.sources);
          if (e.desc != null) c.desc = String(e.desc);
          if (e.removed != null) c.removed = !!e.removed;
          c.updated = { t: e.t, who: e.who };
          break;
        }
        // Lifecycle (doc 14, rule 9). Older readers fall through to `default` and ignore all three.
        //   project.archive    { archived: true|false, note? }   archived = hidden from the list, read-only; last writer wins
        //   project.footprint  { ring: [[lon, lat], …] | null }  a hand-drawn outline replacing the computed one; null clears it
        //   cave.moved         { move, dir: 'out'|'in', cave, name, files, peer: { id, name } }   a cave moved to / from another
        //                      project: the record both projects keep (`move` is one id per move, so a repeat is one record)
        case 'project.archive': S.archived = e.archived === false ? null : { t: e.t, who: e.who, note: e.note ? String(e.note) : '' }; break;
        case 'project.footprint': {
          const ring = Array.isArray(e.ring) ? e.ring.filter(c => Array.isArray(c) && Number.isFinite(+c[0]) && Number.isFinite(+c[1])).map(c => [+c[0], +c[1]]) : [];
          S.footprint = ring.length >= 3 ? { ring, t: e.t, who: e.who } : null;
          break;
        }
        case 'cave.moved': {
          if (e.move == null || e.move === '') break;
          const peer = { id: String((e.peer && e.peer.id) || ''), name: String((e.peer && e.peer.name) || '') };
          const dir = e.dir === 'in' ? 'in' : 'out';
          S.moves[e.move] = { id: String(e.move), dir, cave: e.cave, name: String(e.name || ''), files: clone(e.files || []), peer, t: e.t, who: e.who };
          if (S.caves[e.cave]) { if (dir === 'out') S.caves[e.cave].movedTo = peer; else { S.caves[e.cave].movedTo = null; S.caves[e.cave].movedFrom = peer; } }
          break;
        }
        case 'cave.alias': if (e.alias != null) S.aliases[String(e.alias)] = e.cave; break;
        case 'cave.unalias': if (S.aliases[String(e.alias)] === e.cave) delete S.aliases[String(e.alias)]; break;
        case 'survey.version': {
          // A corrected / rebuilt survey (transcribed notes): kept beside the
          // original, never replacing it.
          const k = e.cave + '|' + e.code;
          (S.surveyVersions[k] || (S.surveyVersions[k] = [])).push({ id: e.id, version: e.version || e.id, of: e.of || null,
            raw: clone(e.raw), provenance: clone(e.provenance || []), note: e.note || '', who: e.who, t: e.t });
          break;
        }
        case 'segment.set': {
          // A segment: shots of a cave surveyed together (one trip, one book).
          // Optional — a project without segments never sees them.
          const g = S.segments[e.seg] || (S.segments[e.seg] = { id: e.seg, cave: e.cave, name: '', shots: [], t: e.t, who: e.who });
          ['cave', 'name', 'date', 'team', 'desc', 'source'].forEach(k => { if (e[k] != null) g[k] = String(e[k]); });
          if (Array.isArray(e.shots)) g.shots = e.shots.filter(x => Array.isArray(x) && x.length === 2).map(x => [String(x[0]), String(x[1])]);
          if (e.check != null) g.check = clone(e.check);
          g.removed = false;
          g.updated = { t: e.t, who: e.who };
          break;
        }
        case 'segment.del': [].concat(e.seg != null ? [e.seg] : [], e.segs || []).forEach(id => { if (S.segments[id]) S.segments[id].removed = true; }); break;
        // The project as a workspace: its survey files (the file itself, stored
        // by hash, so a sync file carries it) with where they are placed, and
        // what else it loads (point clouds, CalTopo maps, data files).
        case 'cavefile.set': {
          const f = S.cavefiles[e.file] || (S.cavefiles[e.file] = { file: e.file, t: e.t, who: e.who });
          ['h', 'ext'].forEach(k => { if (e[k] != null) f[k] = String(e[k]); });
          if (e.place !== undefined) { f.place = clone(e.place); f.placed = { t: e.t, who: e.who }; }
          if (e.removed != null) f.removed = !!e.removed; else if (e.h) f.removed = false;
          if (e.display !== undefined) f.display = clone(e.display);           // My data: the cave's style
          if (e.lastUsed != null) f.lastUsed = String(e.lastUsed);
          if (e.group != null) f.group = String(e.group);
          // Multi-cave survey file (doc 14, rule 3): `multi` marks a file that holds several caves (they are project caves
          // with sources [{ file, surveys }]); `surfaceAdd` / `surfaceDel` mark surveys of the file as surface traverses
          // (not part of any cave). Older readers ignore all three.
          if (e.multi != null) f.multi = !!e.multi;
          if (Array.isArray(e.surfaceAdd) || Array.isArray(e.surfaceDel)) {
            const cur = f.surface || (f.surface = []);
            (e.surfaceAdd || []).forEach(v => { v = String(v); if (!cur.includes(v)) cur.push(v); });
            if (e.surfaceDel) f.surface = cur.filter(v => !e.surfaceDel.map(String).includes(v));
          }
          f.updated = { t: e.t, who: e.who };
          break;
        }
        // A system groups caves (doc 14, rule 3); their files stay separate. `add` / `remove`: cave ids (the last writer in
        // replay order wins per cave, so two devices adding different caves both count); `removed` deletes it.
        case 'system.set': {
          if (e.system == null || e.system === '') break;
          const g = S.systems[e.system] || (S.systems[e.system] = { id: String(e.system), name: '', desc: '', caves: [], created: { t: e.t, who: e.who } });
          if (e.name != null) g.name = String(e.name);
          if (e.desc != null) g.desc = String(e.desc);
          (e.add || []).forEach(c => { c = String(c); if (!g.caves.includes(c)) g.caves.push(c); });
          if (e.remove) g.caves = g.caves.filter(c => !e.remove.map(String).includes(c));
          if (e.removed != null) g.removed = !!e.removed;
          g.updated = { t: e.t, who: e.who };
          break;
        }
        // Surface features the project keeps itself (FLEX only — CalTopo keeps
        // its own): points, lines, areas in groups that can nest.
        case 'feature.set': {
          const f = S.features[e.feature] || (S.features[e.feature] = { id: e.feature, created: { t: e.t, who: e.who } });
          ['kind', 'name', 'desc', 'group'].forEach(k => { if (e[k] != null) f[k] = String(e[k]); });
          if (Array.isArray(e.coords)) { f.coords = cleanCoords(e.coords); if (e.hsrc == null) delete f.hsrc; }   // new place, height source unknown
          if (e.style != null) f.style = clone(e.style);
          // Where the stored height (coords z) of a point came from: { k: 'ground', t: <terrain key> } | { k: 'survey'|'gps'|'file' },
          // with fileH = the height the imported file had. A record without it leaves the old value; none ever = "ground, terrain unknown".
          if (e.hsrc != null && typeof e.hsrc === 'object') f.hsrc = clone(e.hsrc);
          if (e.removed != null) f.removed = !!e.removed;
          f.updated = { t: e.t, who: e.who };
          break;
        }
        case 'group.set': {
          const g = S.groups[e.group] || (S.groups[e.group] = { id: e.group, name: '', parent: '' });
          ['name', 'parent', 'color', 'kind', 'savedAt'].forEach(k => { if (e[k] != null) g[k] = String(e[k]); });
          if (e.caves !== undefined) g.caves = clone(e.caves);                 // My data: a saved cave set
          if (e.removed != null) g.removed = !!e.removed;
          g.updated = { t: e.t, who: e.who };
          break;
        }
        case 'preset.set': {                                  // a Process preset (desktop): a named set of ticks and settings
          if (!e.preset) break;
          const q = S.presets[e.preset] || (S.presets[e.preset] = { id: String(e.preset), name: '', values: {} });
          if (e.name != null) q.name = String(e.name).slice(0, 60);
          if (e.values !== undefined) q.values = presetClean(e.values);
          if (e.removed != null) q.removed = !!e.removed;
          q.updated = { t: e.t, who: e.who };
          break;
        }
        case 'layer.set': {
          const l = S.layers[e.layer] || (S.layers[e.layer] = { id: e.layer, t: e.t, who: e.who });
          ['kind', 'url', 'name', 'group'].forEach(k => { if (e[k] != null) l[k] = String(e[k]); });
          if (e.interval != null) l.interval = Number(e.interval);
          if (e.lastUsed != null) l.lastUsed = String(e.lastUsed);
          if (e.blob != null) l.blob = String(e.blob);                         // a data file stored by fingerprint ("<sha>.<ext>")
          if (Array.isArray(e.bounds) && e.bounds.length === 4 && e.bounds.every(Number.isFinite)) l.bounds = e.bounds.map(Number);   // a map image: [west, south, east, north]
          ['minZoom', 'maxZoom'].forEach(k => { if (Number.isInteger(e[k]) && e[k] >= 0 && e[k] <= 24) l[k] = e[k]; });          // tiles: the levels there are (none asked for outside them)
          if (e.order != null) l.order = Number(e.order);
          if (e.removed != null) l.removed = !!e.removed;
          l.updated = { t: e.t, who: e.who };
          break;
        }
        // A look-only folder of the project (a Drive FLEX never writes in): its id and name. Where the copy is on a
        // computer is kept on that computer (library.js projects.json); files in it are "@<id>/<path>".
        case 'source.set': {
          if (!e.source) break;
          const s = S.sources[e.source] || (S.sources[e.source] = { id: String(e.source), name: '', t: e.t, who: e.who });
          if (e.name != null) s.name = String(e.name);
          if (e.removed != null) s.removed = !!e.removed;
          break;
        }
        // The project's spreadsheets (kind 'leads', 'gear': the inventories): which Excel file of the project's folder (`file`; `sheet`: its id, which
        // stays when the file is renamed and picked again) and its name. What is in it is read on each computer (sheet_files.js), never copied into the log.
        case 'sheet.set': {
          if (!/^(leads|gear|rigging|files)$/.test(e.kind)) break;
          if (e.removed) delete S.sheets[e.kind];
          else if (e.sheet) S.sheets[e.kind] = { id: String(e.sheet), file: String(e.file || ''), name: String(e.name || ''), t: (S.sheets[e.kind] || {}).id === String(e.sheet) ? S.sheets[e.kind].t : e.t, who: e.who };
          break;
        }
        // Area labels: names for parts of a cave ("Big Room"), on a survey
        // file of the project (`file`, as in cavefile.set), placed in that
        // file's own survey coordinates (n, e, v metres, like its stations), so
        // they follow the cave wherever it is placed. Each field: the last
        // writer in replay order (two devices editing different fields both
        // count); `removed` deletes, removed: false brings it back.
        // A phone knows no survey coordinates: it writes `cave` (the project
        // cave) and `at` { lat, lon, h } instead, and FLEX works out n, e, v
        // when that cave is loaded (project-workspace.js settle). `placed`:
        // n, e, v are where the label is. `of`: the label of an older map
        // (one without ids) that this one stands for: { text, lat, lon, h }.
        case 'arealabel.set': {
          if (e.label == null || e.label === '') break;
          const a = S.arealabels[e.label] || (S.arealabels[e.label] = { id: String(e.label), file: '', text: '', n: 0, e: 0, v: 0, created: { t: e.t, who: e.who }, history: [] });
          if (e.file != null) a.file = String(e.file);
          if (e.text != null) a.text = String(e.text);
          if (e.cave != null) a.cave = String(e.cave);
          if (areaAt(e.of)) a.of = Object.assign({ text: String(e.of.text || '') }, areaAt(e.of));
          const own = ['n', 'e', 'v'].filter(k => e[k] != null && Number.isFinite(Number(e[k])));
          own.forEach(k => { a[k] = Number(e[k]); });
          if (own.length || areaAt(e.at)) { a.placed = own.length > 0; a.at = areaAt(e.at); }
          if (e.removed != null) a.removed = !!e.removed;
          a.history.push(e.id);
          a.updated = { t: e.t, who: e.who };
          break;
        }
        // Trips: a day or a run of days underground or in the field, with who
        // went, the caves visited and links to that trip's segments, notes and
        // documents (photos). Scalars (name, start, end, desc, removed): the
        // last writer in replay order. Lists (people, caves, links): `add` /
        // `drop` deltas, so two devices adding different people both count.
        // Older readers fall through to `default` and ignore the op.
        case 'trip.set': {
          if (e.trip == null || e.trip === '') break;
          const t = S.trips[e.trip] || (S.trips[e.trip] = { id: String(e.trip), name: '', start: '', end: '', desc: '', people: [], caves: [], links: [], created: { t: e.t, who: e.who }, history: [] });
          ['name', 'start', 'end', 'desc'].forEach(k => { if (e[k] != null) t[k] = String(e[k]); });
          if (e.removed != null) t.removed = !!e.removed;
          // Old records may carry `planned`, `obj` and the `leads` list (planned trips,
          // since removed): read and ignored.
          TRIP_LISTS.forEach(k => {
            ((e.drop && e.drop[k]) || []).forEach(v => { t[k] = t[k].filter(x => x !== String(v)); });
            ((e.add && e.add[k]) || []).forEach(v => { v = String(v).trim(); if (v && !t[k].includes(v)) t[k].push(v); });
          });
          t.history.push(e.id);
          t.updated = { t: e.t, who: e.who };
          break;
        }
        // Marks on ridgewalking features (the section "Ridgewalking marks" at the end). Older readers fall
        // through to `default` and ignore the op.
        case 'rmark.set': applyRmark(S, e); break;
        // A station marked as an entrance of its cave (the section "Entrances" at the end). Older readers ignore the op.
        case 'entrance.set': applyEntrance(S, e); break;
        // The scan compare view (desktop): corrections to a survey file's shots, read off a scanned page, and where a
        // shot is written on a page. Kept in the project, never written into the survey file or the Compass project.
        // Older readers fall through to `default` and ignore both ops.
        case 'scanfix.set': applyScanFix(S, e); break;
        case 'scanpin.set': applyScanPin(S, e); break;
        case 'note.set': (recs.note[e.note] || (recs.note[e.note] = { id: e.note, entries: [] })).entries.push(e); break;
        case 'lead.sheet': case 'rig.sheet': {
          const op = e.op.split('.')[0], m = recs.sent[op][e[op]] || (recs.sent[op][e[op]] = { upto: [] });
          if (e.send) { m.send = true; m.keep = false; } else if (e.keep) { m.keep = true; m.send = false; } else (m.there || (m.there = [])).push(e.sheet || '');
          m.upto.push(...(e.upto || [])); break;
        }
        case 'lead.set': case 'lead.del': case 'lead.restore':
          (recs.lead[e.lead] || (recs.lead[e.lead] = { id: e.lead, entries: [] })).entries.push(e); break;
        case 'rig.set': case 'rig.del': case 'rig.restore':
          (recs.rig[e.rig] || (recs.rig[e.rig] = { id: e.rig, entries: [] })).entries.push(e); break;
        case 'inv.set': case 'inv.log': case 'inv.del': case 'inv.restore': case 'inv.sheet': invEntries.push(e); break;
        default: break;                       // map.* and anything newer: history only
      }
    });
    // Notes: the latest head's text; two heads with different text: conflict.
    Object.values(recs.note).forEach(r => {
      const first = r.entries[0];
      const hs = heads(r);
      const cur = hs.reduce((a, b) => (cmp(a, b) < 0 ? b : a));
      const n = { id: r.id, target: r.entries.reduce((a, e) => e.target || a, first.target), text: cur.text || '', who: cur.who, t: cur.t,
                  kind: r.entries.reduce((a, e) => (e.kind != null ? String(e.kind) : a), ''),
                  page: r.entries.reduce((a, e) => (e.page != null ? clone(e.page) : a), null),
                  created: { who: first.who, t: first.t }, history: r.entries.map(e => e.id), heads: hs.map(e => e.id) };
      const texts = new Set(hs.map(e => e.text || ''));
      if (hs.length > 1 && texts.size > 1) n.conflict = hs.map(e => ({ id: e.id, text: e.text || '', who: e.who, t: e.t }));
      if (!n.text && !n.conflict) n.deleted = true;
      S.notes[r.id] = n;
    });
    // Leads and rigging notes: fields applied in order (last writer per field); conflicts per field.
    Object.values(LISTS).forEach(K => Object.values(recs[K.op]).forEach(r => {
      const first = r.entries[0];
      const L = { id: r.id, target: first.target, fields: {}, fieldBy: {}, created: { who: first.who, t: first.t },
                  history: r.entries.map(e => e.id), deleted: false }, left = new Set();
      r.entries.forEach(e => {
        // (a phone names the place it knew with every change: one it was moved from since does not move it back)
        if (e.target && (e.prevTarget || !left.has(e.target))) { if (e.prevTarget) { left.add(e.prevTarget); left.delete(e.target); } L.target = e.target; }
        if (e.op === K.op + '.del') { L.deleted = true; return; }
        if (e.op === K.op + '.restore') { L.deleted = false; return; }
        Object.keys(e.fields || {}).forEach(k => { L.fields[k] = clone(e.fields[k]); L.fieldBy[k] = { who: e.who, t: e.t }; });
        if (e.source) L.source = e.source;
        if (e.sheet) L.sheet = clone(e.sheet);
        if (e.sighting) (L.sightings || (L.sightings = [])).push(Object.assign({ who: e.who, t: e.t, entry: e.id }, clone(e.sighting)));
      });
      const hs = heads(r);
      L.heads = hs.map(e => e.id);
      if (hs.length > 1) {
        const by = {};
        hs.forEach(e => Object.keys(e.fields || {}).forEach(k => (by[k] || (by[k] = [])).push({ id: e.id, v: e.fields[k], who: e.who, t: e.t })));
        Object.keys(by).forEach(k => {
          const vals = by[k];
          if (vals.length > 1 && new Set(vals.map(x => JSON.stringify(x.v))).size > 1) (L.conflicts || (L.conflicts = {}))[k] = vals;
        });
      }
      L.updated = { who: r.entries[r.entries.length - 1].who, t: r.entries[r.entries.length - 1].t };
      const m = recs.sent[K.op][r.id], sh = S.sheets[K.kind];
      // In the project's spreadsheet, not one it had before: with that one taken away, a lead first kept here is FLEX's again.
      const there = !!(m && m.there && sh && m.there.includes(sh.id));
      if (m) { L.sent = L.sheet || there ? m.upto : []; if (m.send) L.send = true; if (m.keep) L.keep = true; }
      S[L.sheet || there ? K.theirs : K.own][r.id] = L;
    }));
    S.inventories = replayInventories(invEntries);
    // In the project's spreadsheet, not one it had before: with that one taken away, an inventory first made here is FLEX's again.
    Object.values(S.inventories).forEach(I => {
      if (I.send && !(S.sheets.gear && String(I.sendT) >= String(S.sheets.gear.t))) I.send = false;
      if (!inGear(S, I)) { delete I.gear; I.sent = []; }
    });
    return S;
  }
  // The cave an export's cave name stands for (an alias, else a cave of that name).
  function caveForName(S, name) {
    if (!S) return null;
    const n = String(name || '');
    if (S.aliases[n] && S.caves[S.aliases[n]] && !S.caves[S.aliases[n]].removed) return S.aliases[n];
    const low = n.trim().toLowerCase();
    const c = Object.values(S.caves).find(c => !c.removed && c.name.trim().toLowerCase() === low);
    return c ? c.id : null;
  }
  const liveCaves = S => Object.values((S && S.caves) || {}).filter(c => !c.removed).sort((a, b) => a.name.localeCompare(b.name));
  // Systems (system.set): live ones by name, each with its live caves' ids (a removed or moved-away cave drops out).
  const liveSystems = S => Object.values((S && S.systems) || {}).filter(g => !g.removed)
    .map(g => Object.assign({}, g, { caves: g.caves.filter(c => S.caves[c] && !S.caves[c].removed) }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || '') || (a.id < b.id ? -1 : 1));
  const systemsOf = (S, cid) => liveSystems(S).filter(g => g.caves.includes(cid));
  // Notes / leads on a target, newest first.
  const notesOn = (S, target) => Object.values(S.notes).filter(n => n.target === target && !n.deleted).sort((a, b) => (a.t < b.t ? 1 : -1));
  const leadsOn = (S, target) => Object.values(S.leads).filter(l => l.target === target && !l.deleted);

  // ── Documents replay (scope "docs") ──────────────────────────────────────
  function replayDocs(entries) {
    const D = { docs: {}, byId: new Map(), log: [], proposals: {} };
    const recs = {};
    const ordered = causalOrder(dedupe(entries));
    ordered.forEach(e => { D.byId.set(e.id, e); D.log.push(e); });
    const R = resolveProposals(ordered);
    D.proposals = R.proposals;
    R.effective.forEach(e => {
      if (!/^doc\./.test(e.op) || !e.doc) return;
      (recs[e.doc] || (recs[e.doc] = { id: e.doc, entries: [] })).entries.push(e);
    });
    Object.values(recs).forEach(r => {
      // A document starts with its doc.add, wherever the clocks put it.
      r.entries = r.entries.filter(e => e.op === 'doc.add').concat(r.entries.filter(e => e.op !== 'doc.add'));
      const d = { id: r.id, title: '', kind: '', date: '', desc: '', pages: [], tags: {}, deleted: false, file: null,
                  history: r.entries.map(e => e.id) };
      // Page tags (doc.pagetag / doc.pageuntag, a page named by its sha256 `h`) land in the page's `targets`; one that
      // arrives before its page (another device's clock) waits here and is applied when the page is added.
      const pend = {};
      const setPT = (pg, t, on) => { const cur = pg.targets || (pg.targets = []), i = cur.indexOf(t); if (on && i < 0) cur.push(t); else if (!on && i >= 0) cur.splice(i, 1); };
      const putPage = p => {
        const q = Object.assign({ rot: 0 }, clone(p));
        if (pend[q.h]) { pend[q.h].forEach(([t, on]) => setPT(q, t, on)); delete pend[q.h]; }
        return q;
      };
      r.entries.forEach(e => {
        switch (e.op) {
          case 'doc.add':
            if (!d.created) d.created = { who: e.who, t: e.t };
            ['title', 'kind', 'date', 'desc'].forEach(k => { if (e[k] != null) d[k] = String(e[k]); });
            if (e.has_coordinates != null) d.has_coordinates = !!e.has_coordinates;
            if (e.folder) d.folder = true;                             // the document is the whole folder its original is in (an album)
            (e.pages || []).forEach(p => { if (!d.pages.some(q => q.h === p.h)) d.pages.push(putPage(p)); });
            (e.tags || []).forEach(t => { d.tags[t] = true; });
            break;
          case 'doc.set':
            ['title', 'kind', 'date', 'desc'].forEach(k => { if (e.fields && e.fields[k] != null) d[k] = String(e.fields[k]); });
            if (e.fields && e.fields.has_coordinates != null) d.has_coordinates = !!e.fields.has_coordinates;
            break;
          case 'doc.page': d.pages.forEach(p => {
            if (p.h !== e.h || !e.fields) return;
            ['kind', 'date'].forEach(k => { if (e.fields[k] != null) p[k] = String(e.fields[k]); });
            // A scanned page's progress: '' (not looked at), 'digitized' (read into shots, by a person or the AI
            // pass), 'confirmed' (a person checked it) or 'noshots' (a sketch with no shots, set by a person). Any
            // other value is ignored.
            if (e.fields.scan != null && SCAN_STATES.includes(String(e.fields.scan))) {
              const st = String(e.fields.scan);
              if (st) p.scan = st; else delete p.scan;
              // Who set each step and when (scanBy.digitized: who read it into shots; scanBy.confirmed: who checked
              // it, "checked by"; scanBy.noshots). Back to not looked at clears them; back to digitized clears the check.
              if (!st || st === 'noshots') delete p.scanBy;
              if (st) {
                const by = p.scanBy || (p.scanBy = {});
                if (st === 'digitized') delete by.confirmed;
                by[st] = { who: e.who == null ? '' : String(e.who), t: e.t || '' };
              }
            }
          }); break;
          case 'doc.pages': {
            const at = e.at != null && e.at >= 0 ? Math.min(e.at, d.pages.length) : d.pages.length;
            const add = (e.add || []).filter(p => !d.pages.some(q => q.h === p.h)).map(putPage);
            d.pages.splice(at, 0, ...add);
            break;
          }
          // A tag on one page of the document ("the sketchbook's page 5 is stations T6~T8"). The page is named by its
          // content hash, so the tag stays with the page when pages are reordered, inserted or removed and put back.
          case 'doc.pagetag': case 'doc.pageuntag': {
            const t = e.target == null ? '' : String(e.target), on = e.op === 'doc.pagetag', pg = d.pages.find(q => q.h === e.h);
            if (!t || !e.h) break;
            if (pg) setPT(pg, t, on); else (pend[e.h] || (pend[e.h] = [])).push([t, on]);
            break;
          }
          case 'doc.droppage': d.pages = d.pages.filter(p => p.h !== e.h); break;
          case 'doc.order': if (Array.isArray(e.order)) d.pages.sort((a, b) => e.order.indexOf(a.h) - e.order.indexOf(b.h)); break;
          case 'doc.rotate': d.pages.forEach(p => { if (p.h === e.h) p.rot = ((Number(e.rot) || 0) % 360 + 360) % 360; }); break;
          case 'doc.tag': d.tags[e.target] = true; break;
          case 'doc.untag': delete d.tags[e.target]; break;
          case 'doc.del': d.deleted = true; break;
          case 'doc.restore': d.deleted = false; break;
          // The original file the page images were made from (they are renderings for viewing).
          case 'doc.file': if (e.file && /^[0-9a-f]{64}$/.test(e.file.h || '')) d.file = { h: e.file.h, ext: String(e.file.ext || ''), name: String(e.file.name || ''), path: String(e.file.path || ''), size: Number(e.file.size) || 0 }; break;
          // Its line in the project's list of files (FILE_LIST): in which spreadsheet, and the tags that line has words for.
          case 'doc.sheet': if (e.sheet) { if (!d.listed || d.listed.id !== e.sheet) d.listed = { id: String(e.sheet), upto: [] }; (e.upto || []).forEach(t => { if (!d.listed.upto.includes(t)) d.listed.upto.push(t); }); } return;
          default: break;
        }
        d.updated = { who: e.who, t: e.t };
      });
      const hs = heads({ entries: r.entries.filter(e => e.op === 'doc.set') });
      if (hs.length > 1) {
        const by = {};
        hs.forEach(e => Object.keys(e.fields || {}).forEach(k => (by[k] || (by[k] = [])).push({ id: e.id, v: e.fields[k], who: e.who, t: e.t })));
        Object.keys(by).forEach(k => { if (by[k].length > 1 && new Set(by[k].map(x => JSON.stringify(x.v))).size > 1) (d.conflicts || (d.conflicts = {}))[k] = by[k]; });
      }
      d.tagList = Object.keys(d.tags);
      D.docs[r.id] = d;
    });
    return D;
  }
  // Every target a document is tagged to: its own tags (`tagList`) and its pages' tags (`pages[].targets`, from
  // doc.pagetag, or from a doc.add that listed them). A page tag is a tag of the document too: a document with a
  // page tagged to a station of the project is in the project.
  function docTargets(d) {
    const out = ((d && d.tagList) || Object.keys((d && d.tags) || {})).slice();
    ((d && d.pages) || []).forEach(p => ((p && p.targets) || []).forEach(t => { if (!out.includes(t)) out.push(t); }));
    return out;
  }
  // Zooming a page picture that sits centred in its frame. v: { z, x, y } (times the fitted size, and how far its middle is
  // from the frame's middle, in pixels). at: the point that stays put, from the frame's middle. An edge of the page goes to the middle of the frame, no farther.
  const PAGE_ZOOM = 10;
  function pageZoom(v, at, z) {
    const n = Math.max(1, Math.min(PAGE_ZOOM, z)), k = n / v.z;
    return n === 1 ? { z: 1, x: 0, y: 0 } : { z: n, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k };
  }
  // page: its fitted size { w, h } as seen (turned pages: already swapped).
  function pageKeepIn(v, page) {
    const f = (o, p) => { const m = v.z > 1 ? p * v.z / 2 : 0; return Math.max(-m, Math.min(m, o)); };
    return { z: v.z, x: f(v.x, page.w), y: f(v.y, page.h) };
  }
  const hasPageTags = d => ((d && d.pages) || []).some(p => p && p.targets && p.targets.length);
  // Is a document in project S (tagged to it, or to anything of it)?
  function docInProject(d, S) {
    return docTargets(d).some(t => {
      const p = parseTarget(t);
      if (p.kind === 'project') return p.pid === S.id;
      if (p.cave) return !!S.caves[p.cave] && !S.caves[p.cave].movedTo;      // a cave moved to another project takes its documents along
      if (p.kind === 'lead') return !!(S.leads[p.lead] || S.sheetLeads[p.lead]);
      if (p.kind === 'feature') return !!(S.features && S.features[p.feature]);
      return false;
    });
  }
  // Inbox: in the project but tagged to nothing more specific than it (no page tagged either).
  const docInbox = (d, S) => d.tagList.every(t => t === T.project(S.id)) && d.tagList.length > 0 && !hasPageTags(d);
  function docsOf(D, S, opts = {}) {
    return Object.values(D.docs).filter(d => (opts.deleted ? d.deleted : !d.deleted) && docInProject(d, S))
      .sort((a, b) => String(b.created && b.created.t).localeCompare(String(a.created && a.created.t)));
  }

  // ── Documents for a selection: the most specific tags first ────────────────
  // A station's documents, most specific first (decided 2026-11-08):
  //   station — tagged to the station, or a page of it tagged to the station or to a range that covers it (T6~T8)
  //   segment — then the segments the station is in (if the project uses segments)
  //   survey  — then the survey it belongs to
  //   cave    — then the cave
  //   project — then the project's untagged documents (the inbox)
  // docsFor stops at the first of these that has any (the others are not looked at), so a station never shows the
  // documents of other surveys, other stations or other caves. A survey: its documents, else (its stations'), else
  // the cave's, else the project's; a cave: its own, else its surveys' and stations', else the project's.
  // One exception, for a station only: Survey notes and Sketches it has none of at its own level are taken from its
  // segment or survey (a photo of the station does not hide the survey's sketches). opts.topUp = false turns that off;
  // opts.within = false leaves out "what is tagged inside it" for a survey, segment or cave.
  const LEVEL_RANK = { own: 0, station: 0, area: 1, segment: 2, survey: 3, within: 4, cave: 5, project: 6 };
  // How many stations an area spec names (a range counts its numbers): narrower = more specific.
  function areaSpan(spec) {
    const split = x => { const m = /^(.*?)(\d+)([^\d]*)$/.exec(String(x).trim()); return m ? { pre: m[1], num: +m[2] } : null; };
    let n = 0;
    String(spec || '').split(',').forEach(item => {
      item = item.trim();
      if (!item) return;
      const k = item.indexOf('~');
      if (k < 0) { n++; return; }
      const a = split(item.slice(0, k)), b = split(item.slice(k + 1));
      n += a && b && a.pre === b.pre ? Math.abs(a.num - b.num) + 1 : 2;
    });
    return n || 1;
  }
  // What a person types for "these stations" as an area spec: "T6 to T8", "T6–T8", "T6 - T8", "T6~8" → "T6~T8"
  // (a bare number after the dash takes the first station's prefix); several items by comma. `known`: station names
  // (array or Set) that stay as typed ("A1-2" is a station when there is one). "T6-8" is read as a range only when
  // it is not a known station.
  function normalizeSpec(text, known) {
    const kn = known ? (known instanceof Set ? known : new Set(known)) : null;
    return String(text == null ? '' : text).split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).map(it => {
      if (kn && kn.has(it)) return it;
      let m = /^(.+?)\s*(?:~|–|—|\s-\s|\s+to\s+)\s*(.+)$/i.exec(it);
      if (!m) { const m2 = /^([A-Za-z_.]*\d+[A-Za-z]*)-(\d+[A-Za-z]*)$/.exec(it); if (m2) m = [it, m2[1], m2[2]]; }
      if (!m) return it;
      const a = m[1].trim();
      let b = m[2].trim();
      const pa = /^(.*?)\d+[^\d]*$/.exec(a), pb = /^(.*?)\d+[^\d]*$/.exec(b);
      if (pa && pb && pb[1] === '' && pa[1] !== '') b = pa[1] + b;
      return a + '~' + b;
    }).join(',');
  }
  // A station or range typed by a person → the tag target: one plain name is a station, anything with a range or
  // a list is an area of the cave. null for nothing typed.
  function specTarget(cid, text, known) {
    const spec = normalizeSpec(text, known);
    if (!spec) return null;
    return /[~,]/.test(spec) ? T.area(cid, spec) : T.station(cid, spec);
  }
  // The names of `names` that an area spec covers (to show "= T6, T7, T8" while it is being typed).
  const areaStations = (spec, names) => (names || []).filter(n => areaHas(spec, n));
  // Does an area spec cover any of a set of stations? areaIndex(names) prepares the set once (names split into prefix and
  // number), so asking about many specs (every document of a cave) stays cheap. The same answer as areaHas for each name.
  function areaIndex(names) {
    const set = new Set(), parts = [];
    (names ? [...names] : []).forEach(n => { n = String(n).trim(); if (!n || set.has(n)) return; set.add(n); const m = /^(.*?)(\d+)([^\d]*)$/.exec(n); if (m) parts.push({ pre: m[1], num: +m[2] }); });
    return { set, parts };
  }
  function areaTouches(spec, ix) {
    const split = x => { const m = /^(.*?)(\d+)([^\d]*)$/.exec(String(x).trim()); return m ? { pre: m[1], num: +m[2] } : null; };
    return String(spec || '').split(',').some(item => {
      item = item.trim();
      if (!item) return false;
      const k = item.indexOf('~');
      if (k < 0) return ix.set.has(item);
      const a = split(item.slice(0, k)), b = split(item.slice(k + 1));
      if (!a || !b || a.pre !== b.pre) return false;
      const lo = Math.min(a.num, b.num), hi = Math.max(a.num, b.num);
      return ix.parts.some(x => x.pre === a.pre && x.num >= lo && x.num <= hi);
    });
  }
  // Which level of a selection a tag stands for: { kind, tiers: [[levels]…] (most specific first), levelOf(tag) → level | null }.
  function docsCtx(S, target, opts) {
    const t = parseTarget(target), kind = t.kind;
    const pid = (S && S.id) || (kind === 'project' ? t.pid : '');
    const names = opts.stations ? new Set(opts.stations) : null, ix = names ? areaIndex(names) : null;
    const covers = spec => !!ix && areaTouches(spec, ix);
    const ctx = { kind, pid, tiers: null, levelOf: () => null, target };
    if (kind === 'station') {
      const codes = [].concat(opts.codes || []);
      const segs = new Set(opts.segments ? opts.segments : (S && S.segments ? segmentsAt(S, t.cave, t.name).map(g => g.id) : []));
      ctx.tiers = [['station', 'area'], ['segment'], ['survey'], ['cave'], ['project']];
      ctx.levelOf = tag => {
        const p = parseTarget(tag);
        if (p.kind === 'station') return p.cave === t.cave && p.name === t.name ? 'station' : null;
        if (p.kind === 'area') return p.cave === t.cave && areaHas(p.spec, t.name) ? 'area' : null;
        if (p.kind === 'segment') return p.cave === t.cave && segs.has(p.seg) ? 'segment' : null;
        if (p.kind === 'survey') return p.cave === t.cave && codes.includes(p.code) ? 'survey' : null;
        if (p.kind === 'cave') return p.cave === t.cave ? 'cave' : null;
        return p.kind === 'project' && p.pid === pid ? 'project' : null;
      };
    } else if (kind === 'survey' || kind === 'segment') {
      ctx.tiers = opts.within === false ? [[kind], ['cave'], ['project']] : [[kind], ['within'], ['cave'], ['project']];
      ctx.levelOf = tag => {
        const p = parseTarget(tag);
        if (p.kind === kind) return p.cave === t.cave && (kind === 'survey' ? p.code === t.code : p.seg === t.seg) ? kind : null;
        if (p.kind === 'station') return p.cave === t.cave && !!names && names.has(p.name) ? 'within' : null;
        if (p.kind === 'area') return p.cave === t.cave && covers(p.spec) ? 'within' : null;
        if (p.kind === 'cave') return p.cave === t.cave ? 'cave' : null;
        return p.kind === 'project' && p.pid === pid ? 'project' : null;
      };
    } else if (kind === 'cave') {
      ctx.tiers = opts.within === false ? [['cave'], ['project']] : [['cave'], ['within'], ['project']];
      ctx.levelOf = tag => {
        const p = parseTarget(tag);
        if (p.kind === 'cave') return p.cave === t.cave ? 'cave' : null;
        if (p.kind === 'survey' || p.kind === 'station' || p.kind === 'area' || p.kind === 'segment') return opts.within === false ? null : p.cave === t.cave ? 'within' : null;
        return p.kind === 'project' && p.pid === pid ? 'project' : null;
      };
    } else if (kind === 'project') {
      ctx.tiers = [['project']];
      ctx.levelOf = tag => { const p = parseTarget(tag); return p.kind === 'project' && p.pid === t.pid ? 'project' : null; };
    } else if (kind === 'lead' || kind === 'feature' || kind === 'doc') {
      ctx.tiers = [['own']];
      ctx.levelOf = tag => (tag === target ? 'own' : null);
    }
    return ctx;
  }
  // The ways a document meets a selection: [{ level, via: 'doc' | 'page', tag, page }] (page = index, -1 for a document tag).
  // A document tagged only to the project is "general" (the inbox) and meets the project level; one that is tagged to
  // anything else, or has a tagged page, does not — it is about something specific, and that is not this.
  function docHits(d, ctx) {
    const hits = [], tl = d.tagList || Object.keys(d.tags || {});
    const general = tl.length > 0 && tl.every(t => t === T.project(ctx.pid)) && !hasPageTags(d);
    tl.forEach(t => { const lv = ctx.levelOf(t); if (lv && (lv !== 'project' || general)) hits.push({ level: lv, via: 'doc', tag: t, page: -1 }); });
    (d.pages || []).forEach((p, i) => ((p && p.targets) || []).forEach(t => { const lv = ctx.levelOf(t); if (lv && lv !== 'project') hits.push({ level: lv, via: 'page', tag: t, page: i }); }));
    return hits;
  }
  // Where a document came from, in words: "this station", "stations T6–T8", "survey T", "the cave Cave Ridge"…
  function levelFrom(level, tag, ctx, S) {
    const p = parseTarget(tag || ''), cave = cid => { const c = S && S.caves && S.caves[cid]; return c && c.name ? ' ' + c.name : ''; };
    switch (level) {
      case 'station': return ctx.kind === 'station' ? 'this station' : 'station ' + (p.name || '');
      case 'area': return 'stations ' + String(p.spec || '').replace(/~/g, '–').replace(/,/g, ', ');
      case 'segment': { const g = S && S.segments && S.segments[p.seg]; return 'segment ' + ((g && (g.name || g.id)) || p.seg || ''); }
      case 'survey': return 'survey ' + (p.code || '');
      case 'within': return ctx.kind === 'cave' ? 'its surveys and stations' : 'its stations';
      case 'cave': return 'the cave' + cave(p.cave);
      case 'project': return 'the project';
      default: return '';
    }
  }
  function docsFor(D, S, target, opts = {}) {
    const ctx = docsCtx(S, target, opts), paper = ['notes', 'sketches'];
    const out = { target, kind: ctx.kind || '', level: '', own: true, empty: true, items: [], docs: [], groups: [], by: {} };
    if (!ctx.tiers || !D) return out;
    const tierItems = ctx.tiers.map(() => []);
    Object.values(D.docs).forEach(d => {
      if (d.deleted) return;
      const hits = docHits(d, ctx);
      if (!hits.length) return;
      ctx.tiers.forEach((levels, ti) => {
        const h = hits.filter(x => levels.includes(x.level));
        if (!h.length) return;
        const best = h.reduce((a, b) => (LEVEL_RANK[b.level] < LEVEL_RANK[a.level] ? b : a));
        const ph = h.filter(x => x.via === 'page').sort((a, b) => a.page - b.page || LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);
        const page = ph.length ? ph[0].page : 0, lead = ph.length ? ph[0] : best;
        tierItems[ti].push({ doc: d, id: d.id, level: best.level, via: ph.length ? 'page' : 'doc', tag: lead.tag, page, pages: [...new Set(ph.map(x => x.page))].sort((a, b) => a - b),
          group: pageGroup(d, ph.length ? d.pages[page] : null), from: levelFrom(best.level, lead.tag, ctx, S), fallback: ti > 0, tier: ti,
          span: parseTarget(lead.tag).kind === 'area' ? areaSpan(parseTarget(lead.tag).spec) : 0 });
      });
    });
    const recent = x => String((x.doc.created && x.doc.created.t) || '');
    const cmpItem = (a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || (a.via === 'page' ? 0 : 1) - (b.via === 'page' ? 0 : 1) || a.span - b.span
      || recent(b).localeCompare(recent(a)) || String(a.doc.title || '').localeCompare(String(b.doc.title || '')) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    tierItems.forEach(l => l.sort(cmpItem));
    const first = tierItems.findIndex(l => l.length);
    if (first < 0) return out;
    let items = tierItems[first].slice();
    if (ctx.kind === 'station' && opts.topUp !== false && first < ctx.tiers.findIndex(l => l.includes('survey'))) {
      // Survey notes and sketches the station has none of at its own level: from its segment, else its survey.
      const have = new Set(items.map(x => x.group)), seen = new Set(items.map(x => x.id));
      paper.filter(g => !have.has(g)).forEach(g => {
        for (let ti = first + 1; ti < ctx.tiers.length && !ctx.tiers[ti].includes('cave'); ti++) {
          const more = tierItems[ti].filter(x => x.group === g && !seen.has(x.id));
          if (more.length) { more.forEach(x => { items.push(x); seen.add(x.id); }); break; }
        }
      });
    }
    out.items = items;
    out.level = items[0].level;
    out.own = first === 0;
    out.empty = false;
    out.docs = items.map(x => x.doc).filter((d, i, a) => a.indexOf(d) === i);
    out.groups = DOC_GROUPS.map(g => {
      const its = items.filter(x => x.group === g.id), fb = its.length > 0 && its.every(x => x.fallback);
      return { id: g.id, label: g.label, items: its, docs: its.map(x => x.doc), level: its[0] ? its[0].level : '', fallback: fb, from: fb ? its[0].from : '' };
    }).filter(g => g.items.length);
    out.groups.forEach(g => { out.by[g.id] = g.items; });
    return out;
  }
  // Documents for a station, each by the most specific way it is tagged to it: { station, area, segment, survey, cave }
  // (lists of documents, none in two). Page tags count (a page tagged to the station, or to a range covering it).
  // docsFor is the same lookup with the strict order; this keeps the older callers (FLEX Field) working.
  function docsForStation(D, S, cave, name, codes) {
    const ctx = docsCtx(S, T.station(cave, name), { codes });
    const out = { station: [], area: [], segment: [], survey: [], cave: [] };
    Object.values(D.docs).forEach(d => {
      if (d.deleted) return;
      const hits = docHits(d, ctx).filter(h => h.level !== 'project');
      if (hits.length) out[hits.reduce((a, b) => (LEVEL_RANK[b.level] < LEVEL_RANK[a.level] ? b : a)).level].push(d);
    });
    return out;
  }
  // The pages of a document that cover a target: tagged to exactly it, or (for a station) to a range that has it.
  function pagesCovering(d, target) {
    const t = parseTarget(target), out = [];
    ((d && d.pages) || []).forEach((p, i) => {
      const ts = (p && p.targets) || [];
      if (ts.includes(target) || (t.kind === 'station' && ts.some(x => { const q = parseTarget(x); return q.kind === 'area' && q.cave === t.cave && areaHas(q.spec, t.name); }))) out.push(i);
    });
    return out;
  }
  // The page of a document that covers a target (pages may list `targets`), else the first.
  function pageFor(d, target) {
    const c = pagesCovering(d, target);
    return c.length ? c[0] : 0;
  }


  // ── Lifecycle: snapshots, moving a cave between projects ──────────────────
  // A snapshot is the log as it was: the entries up to a moment, replayed. `at`
  // is an ISO time, or a day ("2026-03-12" = the end of that day, local time).
  function snapshotTime(at) {
    const s = String(at || '');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999).toISOString();
    const d = new Date(s);
    return isNaN(d) ? null : d.toISOString();
  }
  const entriesAt = (entries, at) => { const t = snapshotTime(at); return t ? (entries || []).filter(e => e && (!e.t || e.t <= t)) : (entries || []).slice(); };
  const replayProjectAt = (entries, pid, at) => replayProject(entriesAt(entries, at), pid);
  const replayDocsAt = (entries, at) => replayDocs(entriesAt(entries, at));
  // The days (local) something was recorded on, newest first, for choosing a snapshot.
  function changeDays(entries) {
    const days = new Set();
    (entries || []).forEach(e => { const d = new Date(e.t); if (!isNaN(d)) days.add(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')); });
    return [...days].sort().reverse();
  }
  const targetCave = t => { const p = parseTarget(t); return p.cave || null; };
  // Everything that goes with a project cave when it moves: its survey files (stored by fingerprint), aliases,
  // segments, area labels, notes and leads on it, the inventories at its stations (with their photos), and the
  // documents tagged to it (sketches included — they follow by the cave's id, so they need no copy of their entries;
  // their files are copied by the host).
  // `shared`: survey files other live caves also use — the host refuses to move those.
  function caveBundle(S, D, cid) {
    const c = S && S.caves[cid];
    if (!c || c.removed) return null;
    const aliases = Object.keys(S.aliases).filter(a => S.aliases[a] === cid);
    const names = [];
    (c.sources || []).map(s => s.file).concat(aliases).forEach(n => { if (n && !names.includes(n) && S.cavefiles[n] && !S.cavefiles[n].removed && S.cavefiles[n].h) names.push(n); });
    const others = liveCaves(S).filter(x => x.id !== cid);
    const shared = names.filter(n => others.some(x => (x.sources || []).some(s => s.file === n) || S.aliases[n] === x.id));
    const segments = Object.values(S.segments).filter(g => g.cave === cid && !g.removed);
    const leads = Object.values(S.leads).filter(L => !L.deleted && targetCave(L.target) === cid);
    const rigs = liveRigs(S).filter(L => targetCave(L.target) === cid), leadIds = new Set(leads.map(L => L.id));
    const notes = Object.values(S.notes).filter(n => !n.deleted && !n.conflict && (targetCave(n.target) === cid || (parseTarget(n.target).kind === 'lead' && leadIds.has(parseTarget(n.target).lead))));
    const labels = Object.values(S.arealabels).filter(a => !a.removed && a.text && names.includes(a.file));
    const docs = D ? Object.values(D.docs).filter(d => !d.deleted && docTargets(d).some(t => targetCave(t) === cid)) : [];
    const inventories = Object.values(S.inventories || {}).filter(i => !i.deleted && i.target && !i.fromSheet && targetCave(i.target) === cid);       // chests at its stations
    const entrances = Object.values(S.entrances || {}).filter(x => x.cave === cid);
    const blobs = new Map();
    names.forEach(n => { const f = S.cavefiles[n]; blobs.set(f.h + '.' + (f.ext || 'plt'), { h: f.h, ext: f.ext || 'plt' }); });
    const readable = [];
    docs.forEach(d => {
      d.pages.forEach(p => { if (p.h) blobs.set(p.h + '.' + (p.ext || 'jpg'), { h: p.h, ext: p.ext || 'jpg' }); });
      if (d.file && d.file.h) { blobs.set(d.file.h + '.' + d.file.ext, { h: d.file.h, ext: d.file.ext }); if (d.file.path) readable.push({ h: d.file.h, ext: d.file.ext, path: d.file.path }); }
    });
    invPhotoBlobs(inventories).forEach(b => blobs.set(b.h + '.' + b.ext, b));                  // the photos of the chests' entries
    names.forEach(n => { if (S.cavefiles[n].multi && !shared.includes(n)) shared.push(n); });   // a multi-cave file never goes with one cave
    return { cave: clone(c), id: cid, aliases, files: names.map(n => clone(S.cavefiles[n])), shared, segments: clone(segments), leads: clone(leads), rigs: clone(rigs), notes: clone(notes),
             labels: clone(labels), docs: docs.map(d => d.id), inventories: clone(inventories), entrances: clone(entrances), blobs: [...blobs.values()], readable,
             counts: { files: names.length, segments: segments.length, leads: leads.length, rigs: rigs.length, notes: notes.length, labels: labels.length, docs: docs.length, inventories: inventories.length } };
  }
  // A survey file name free in the destination (a different file already uses it): "name (2).plt".
  function moveRenames(B, destS) {
    const rename = {};
    B.files.forEach(f => {
      const cur = destS && destS.cavefiles[f.file];
      if (!cur || cur.removed || cur.h === f.h) return;
      const m = /^(.*?)(\.[A-Za-z0-9]+)?$/.exec(f.file);
      for (let k = 2; k < 100; k++) { const n = `${m[1]} (${k})${m[2] || ''}`; if (!destS.cavefiles[n] || destS.cavefiles[n].removed) { rename[f.file] = n; break; } }
    });
    return rename;
  }
  // The entries the destination needs (without id / dev / seq / t / who, which the host adds). What the destination
  // already has the same is left out, so moving again — or finishing a move that stopped halfway — adds nothing twice.
  function caveMoveEntries(B, destS, rename) {
    const out = [], rn = n => (rename && rename[n]) || n, live = (o, k) => o && !o[k || 'removed'];
    const c = B.cave, sources = (c.sources || []).map(s => Object.assign({}, clone(s), { file: rn(s.file) }));
    const dc = destS && destS.caves[B.id];
    if (!dc || dc.removed || dc.name !== c.name || (dc.desc || '') !== (c.desc || '') || !same(dc.sources, sources)) out.push({ op: 'cave.set', cave: B.id, name: c.name, sources, desc: c.desc || '', removed: false });
    B.aliases.forEach(a => { if (!destS || destS.aliases[rn(a)] !== B.id) out.push({ op: 'cave.alias', cave: B.id, alias: rn(a) }); });
    B.files.forEach(f => {
      const d = destS && destS.cavefiles[rn(f.file)];
      if (!(live(d) && d.h === f.h && same(d.place || null, f.place || null))) out.push({ op: 'cavefile.set', file: rn(f.file), h: f.h, ext: f.ext || 'plt', place: f.place || null, removed: false });
    });
    B.segments.forEach(g => {
      const d = destS && destS.segments[g.id];
      const mine = { name: g.name, date: g.date || '', team: g.team || '', desc: g.desc || '', source: g.source || '', shots: g.shots || [] };
      if (!(live(d) && same({ name: d.name, date: d.date || '', team: d.team || '', desc: d.desc || '', source: d.source || '', shots: d.shots || [] }, mine)))
        out.push(Object.assign({ op: 'segment.set', seg: g.id, cave: B.id }, mine, g.check != null ? { check: g.check } : {}));
    });
    B.labels.forEach(a => {
      const d = destS && destS.arealabels[a.id];
      if (!(live(d) && d.text === a.text && d.file === rn(a.file) && d.n === a.n && d.e === a.e && d.v === a.v)) out.push({ op: 'arealabel.set', label: a.id, file: rn(a.file), text: a.text, n: a.n, e: a.e, v: a.v, removed: false });
    });
    B.leads.forEach(L => {
      const d = destS && destS.leads[L.id];
      if (d && !d.deleted && same(d.fields, L.fields) && d.target === L.target) return;
      if (d && d.deleted) out.push({ op: 'lead.restore', lead: L.id });
      out.push(Object.assign({ op: 'lead.set', lead: L.id, target: L.target, fields: clone(L.fields) }, d ? { base: d.heads } : {}, L.source ? { source: L.source } : {}));
      if (!d || d.deleted) (L.sightings || []).forEach(s => { const x = clone(s); delete x.who; delete x.t; delete x.entry; out.push({ op: 'lead.set', lead: L.id, target: L.target, sighting: x }); });
    });
    (B.rigs || []).forEach(L => {
      const d = destS && destS.rigs[L.id];
      if (d && !d.deleted && same(d.fields, L.fields) && d.target === L.target) return;
      if (d && d.deleted) out.push({ op: 'rig.restore', rig: L.id });
      out.push(Object.assign({ op: 'rig.set', rig: L.id, target: L.target, fields: clone(L.fields) }, d ? { base: d.heads } : {}));
    });
    B.notes.forEach(n => {
      const d = destS && destS.notes[n.id];
      if (d && !d.deleted && !d.conflict && d.text === n.text && d.target === n.target) return;
      out.push(Object.assign({ op: 'note.set', note: n.id, target: n.target, text: n.text }, d ? { base: d.heads } : {}, n.kind ? { kind: n.kind } : {}, n.page ? { page: n.page } : {}));
    });
    (B.entrances || []).forEach(x => {
      const d = destS && destS.entrances && destS.entrances[x.id];
      if (!d || d.on !== x.on) out.push({ op: 'entrance.set', entrance: x.id, on: x.on });
    });
    invMoveEntries(B.inventories, destS, null).forEach(e => out.push(e));
    return out;
  }
  // What the source records to let the cave go: it is removed (its history stays; History can undo each step).
  function caveMoveClear(B, S) {
    const out = [];
    B.leads.forEach(L => { if (S.leads[L.id] && !S.leads[L.id].deleted) out.push({ op: 'lead.del', lead: L.id }); });
    (B.rigs || []).forEach(L => { if (S.rigs[L.id] && !S.rigs[L.id].deleted) out.push({ op: 'rig.del', rig: L.id }); });
    B.notes.forEach(n => { if (S.notes[n.id] && !S.notes[n.id].deleted) out.push({ op: 'note.set', note: n.id, target: n.target, text: '', prev: n.text, base: S.notes[n.id].heads }); });
    invMoveClear(B.inventories, S).forEach(e => out.push(e));
    if (B.segments.length) out.push({ op: 'segment.del', segs: B.segments.map(g => g.id) });
    B.labels.forEach(a => out.push({ op: 'arealabel.set', label: a.id, file: a.file, removed: true }));
    B.files.forEach(f => out.push({ op: 'cavefile.set', file: f.file, removed: true }));
    liveSystems(S).filter(g => g.caves.includes(B.id)).forEach(g => out.push({ op: 'system.set', system: g.id, remove: [B.id] }));
    out.push({ op: 'cave.set', cave: B.id, removed: true });
    return out;
  }
  const moveRecord = (move, dir, B, peer) => ({ op: 'cave.moved', move, dir, cave: B.id, name: B.cave.name, files: B.files.map(f => f.file), peer: { id: peer.id, name: peer.name || '' } });
  // A project's moves, newest first (both directions), for History and the record on a project card.
  const movesOf = S => Object.values((S && S.moves) || {}).sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));

  // ── Workspace: what a project loads ───────────────────────────────────────
  const liveCavefiles = S => Object.values((S && S.cavefiles) || {}).filter(f => !f.removed && f.h).sort((a, b) => a.file.localeCompare(b.file));
  const liveLayers = S => Object.values((S && S.layers) || {}).filter(l => !l.removed).sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(String(b.name)));

  // ── Area labels of a survey file (arealabel.set) ─────────────────────────
  // { id, file, text, n, e, v } in the order they were made.
  const areaLabelsOf = (S, file) => Object.values((S && S.arealabels) || {})
    .filter(a => !a.removed && a.text && (file == null || a.file === file))
    .sort((a, b) => (a.created.t < b.created.t ? -1 : a.created.t > b.created.t ? 1 : a.id < b.id ? -1 : 1));
  // The id of a label that had none (kept in a cave's look before projects
  // kept them): made from the file and the label, so two devices moving the
  // same label into the project make one record, not two.
  const areaLabelId = (file, lb) => 'al' + sha256(new TextEncoder().encode([file, lb.text, (+lb.n).toFixed(2), (+lb.e).toFixed(2), (+lb.v).toFixed(2)].join('|'))).slice(0, 16);

  // What a label is now, kept in an edit as `prev` so History can undo it.
  const areaLabelState = a => (a ? Object.assign({ text: a.text }, a.at && !a.placed ? {} : { n: a.n, e: a.e, v: a.v }, a.at ? { at: a.at } : {}, { removed: !!a.removed }) : null);
  // The entry that undoes an arealabel.set: back to `prev`, or gone again
  // when it made the label (prev: null). Old entries without prev: none.
  function areaLabelUndo(e) {
    if (!e || e.op !== 'arealabel.set' || e.prev === undefined) return null;
    const out = { op: 'arealabel.set', label: e.label, file: e.file, base: [e.id] };
    if (e.prev === null) return Object.assign(out, { removed: true, prev: { text: e.text, n: e.n, e: e.e, v: e.v, at: e.at, removed: !!e.removed } });
    return Object.assign(out, clone(e.prev), { prev: { text: e.text, n: e.n, e: e.e, v: e.v, at: e.at, removed: !!e.removed } });
  }
  // A place on the globe, or null.
  function areaAt(p) {
    const ok = v => v != null && v !== '' && Number.isFinite(Number(v));
    return p && ok(p.lat) && ok(p.lon) && ok(p.h) ? { lat: Number(p.lat), lon: Number(p.lon), h: Number(p.h) } : null;
  }
  /**
   * The area labels a phone map shows: those the map came with (`exported`: [{ text, xyz, id?, seen? }], `seen` = the
   * entries behind it when the map was made) and the project's log together. toXyz: a place → the map's own [x, y, z].
   * The log wins, unless the map was made with the log's latest change in it. → [{ id, text, xyz, rec, own }]
   * (rec: its record; own: the map's label it is or stands for, both or either).
   */
  function areaLabelsOnMap(S, exported, toXyz) {
    const recs = (S && S.arealabels) || {}, done = new Set(), out = [];
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.5;
    const older = Object.values(recs).filter(a => a.of).map(a => ({ a, xyz: toXyz(a.of) }));
    (exported || []).forEach(lb => {
      if (!lb || !lb.text || !lb.xyz) return;
      const id = lb.id != null && lb.id !== '' ? String(lb.id) : null, a = id && recs[id];
      if (a) {
        done.add(id);
        if ((lb.seen || []).includes(a.history[a.history.length - 1])) out.push({ id, text: String(lb.text), xyz: lb.xyz, rec: a, own: lb });
        else if (!a.removed) out.push({ id, text: a.text || String(lb.text), xyz: a.at ? toXyz(a.at) : lb.xyz, rec: a, own: lb });
        return;
      }
      if (older.some(o => o.a.of.text === String(lb.text) && near(o.xyz, lb.xyz))) return;       // its record is shown instead, or it was removed
      out.push({ id, text: String(lb.text), xyz: lb.xyz, rec: null, own: lb });
    });
    Object.values(recs).forEach(a => { if (!done.has(a.id) && !a.removed && a.text && a.at) out.push({ id: a.id, text: a.text, xyz: toXyz(a.at), rec: a, own: null }); });
    return out;
  }
  // The change log's wording.
  function areaLabelDescribe(e, S) {
    const nm = e.text || ((S && S.arealabels[e.label]) || {}).text || '', was = e.prev && e.prev.text;
    return e.removed ? `Removed area label “${nm}”` : e.prev === null ? `Area label “${nm}”` : e.prev && e.prev.removed ? `Area label “${nm}” back`
      : e.text != null && was && was !== e.text ? `Renamed area label “${was}” to “${nm}”` : `Moved area label “${nm}”`;
  }


  // ── Trips (trip.set) ─────────────────────────────────────────────────────
  // { id, name, start, end ('' = a one-day trip), desc, people: [names as
  // entered], caves: [project cave ids], links: ['segment:<id>' | 'note:<id>'
  // | 'doc:<id>'] }. Links are kept on the trip; tripSuggest only proposes.
  const tripState = t => (t ? { name: t.name, start: t.start, end: t.end, desc: t.desc, removed: !!t.removed } : null);
  // The body of the entry that turns trip `cur` (null: a new one) into `next`
  // ({ name, start, end, desc, people, caves, links }, any subset); null when
  // nothing changes. Carries `prev` so History can undo it (tripUndo).
  function tripEdit(cur, next) {
    const body = {}, prev = {};
    ['name', 'start', 'end', 'desc'].forEach(k => {
      if (next[k] == null) return;
      const v = String(next[k]);
      if (!cur || cur[k] !== v) { body[k] = v; prev[k] = cur ? cur[k] : ''; }
    });
    if (cur && cur.removed && next.removed !== true) { body.removed = false; prev.removed = true; }
    if (next.removed === true && (!cur || !cur.removed)) { body.removed = true; prev.removed = false; }
    TRIP_LISTS.forEach(k => {
      if (!Array.isArray(next[k])) return;
      const want = [...new Set(next[k].map(x => String(x).trim()).filter(Boolean))], have = cur ? cur[k] : [];
      const add = want.filter(x => !have.includes(x)), drop = have.filter(x => !want.includes(x));
      if (add.length) (body.add || (body.add = {}))[k] = add;
      if (drop.length) (body.drop || (body.drop = {}))[k] = drop;
    });
    if (!cur) return Object.assign({ op: 'trip.set', prev: null }, body);
    if (!Object.keys(body).length) return null;
    return Object.assign({ op: 'trip.set', prev }, body);
  }
  // The entry that undoes a trip.set: a new trip is removed, an edit goes back
  // (fields restored, added things dropped and dropped ones added). Entries
  // without `prev` have no undo.
  function tripUndo(e) {
    if (!e || e.op !== 'trip.set' || e.prev === undefined) return null;
    const out = { op: 'trip.set', trip: e.trip, base: [e.id] };
    if (e.prev === null) return Object.assign(out, { removed: true, prev: { removed: false } });
    const back = {};
    Object.keys(e.prev).forEach(k => { back[k] = e.prev[k]; });
    const now = {};
    ['name', 'start', 'end', 'desc', 'removed'].forEach(k => { if (e[k] != null) now[k] = e[k]; });
    Object.assign(out, back, { prev: now });
    if (e.add) out.drop = e.add;
    if (e.drop) out.add = e.drop;
    return out;
  }
  // Live trips, newest first (by start, then end, then name).
  const TRIP_NONE = '_none';           // the reserved record that keeps items marked "not part of a trip"
  const tripsOf = (S, opts) => Object.values((S && S.trips) || {}).filter(t => t.id !== TRIP_NONE && (opts && opts.removed ? t.removed : !t.removed))
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : (a.end || a.start) < (b.end || b.start) ? 1 : (a.end || a.start) > (b.end || b.start) ? -1 : a.name.localeCompare(b.name)));
  // Trips that visited a cave, or hold a link ('segment:<id>' …).
  const tripsFor = (S, o) => tripsOf(S).filter(t => (o.cave && t.caves.includes(o.cave)) || (o.link && t.links.includes(o.link)));
  // A day "YYYY-MM-DD" from a date text (approximate dates have none), and from an ISO time (this device's day).
  const fullDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '').trim()); return m ? m[0] : ''; };
  const tripDays = t => { const a = fullDay(t.start), b = fullDay(t.end) || a; return a ? [a, b < a ? a : b] : null; };
  const dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
  // The trips of a project as the person sees them: its trip records (they win),
  // and trips suggested from survey dates. A suggested trip is surveys of the
  // project on the same day or on consecutive days that no trip record holds
  // (and none marked "not part of a trip"), plus the documents dated inside
  // those days. Returns { groups: [{ id, suggested, name, start, end ('' = one
  // day), people, segments: [seg], docs: [doc] }], by: Map('segment:<id>' |
  // 'doc:<id>' -> group) }. A suggested group's id is 'sug:<first day>'.
  function tripGroups(S, D) {
    const groups = [], by = new Map();
    const segs = segmentsOf(S), docs = D ? docsOf(D, S) : [];
    const segBy = new Map(segs.map(g => ['segment:' + g.id, g])), docBy = new Map(docs.map(d => ['doc:' + d.id, d]));
    const none = new Set(S && S.trips && S.trips[TRIP_NONE] && !S.trips[TRIP_NONE].removed ? S.trips[TRIP_NONE].links : []);
    tripsOf(S).forEach(t => {
      const G = { id: t.id, suggested: false, name: t.name, start: t.start, end: t.end, people: t.people.slice(), segments: [], docs: [] };
      t.links.forEach(k => {
        if (by.has(k)) return;
        if (segBy.has(k)) { G.segments.push(segBy.get(k)); by.set(k, G); }
        else if (docBy.has(k)) { G.docs.push(docBy.get(k)); by.set(k, G); }
      });
      groups.push(G);
    });
    const free = segs.filter(g => !by.has('segment:' + g.id) && !none.has('segment:' + g.id) && fullDay(g.date))
      .sort((a, b) => fullDay(a.date).localeCompare(fullDay(b.date)) || String(a.name).localeCompare(String(b.name)));
    const sug = [];
    free.forEach(g => {
      const d = fullDay(g.date), last = sug[sug.length - 1];
      if (last && dayNum(d) - dayNum(last.last) <= 1) { last.segments.push(g); if (d > last.last) last.last = d; }
      else sug.push({ first: d, last: d, segments: [g] });
    });
    sug.forEach(c => {
      const G = { id: 'sug:' + c.first, suggested: true, name: '', start: c.first, end: c.last > c.first ? c.last : '', people: [], segments: c.segments, docs: [] };
      c.segments.forEach(g => by.set('segment:' + g.id, G));
      docs.forEach(d => { const k = 'doc:' + d.id, x = fullDay(d.date); if (x && x >= c.first && x <= c.last && !by.has(k) && !none.has(k)) { G.docs.push(d); by.set(k, G); } });
      groups.push(G);
    });
    return { groups, by };
  }
  // The trip.set entries that move an item ('segment:<id>' | 'doc:<id>') to
  // another trip: to = { trip: <id> } (a suggested id makes that trip real, with
  // everything in it), { none: true } or { create: { name, start, end, people } }.
  // [{ trip, body }] for the host to record (each body from tripEdit).
  function tripMoves(S, D, key, to) {
    const out = [], G = tripGroups(S, D), trips = (S && S.trips) || {};
    const edit = (id, f) => { const cur = trips[id] || null, body = tripEdit(cur, f(cur ? cur.links.slice() : [])); if (body) out.push({ trip: id, body }); };
    Object.values(trips).forEach(t => { if (!t.removed && t.links.includes(key) && !(to.trip === t.id) && !(to.none && t.id === TRIP_NONE)) edit(t.id, l => ({ links: l.filter(k => k !== key) })); });
    if (to.none) edit(TRIP_NONE, l => ({ links: l.concat(key) }));
    else if (to.create) { const c = to.create; out.push({ trip: uid(10), body: tripEdit(null, { name: c.name || '', start: c.start || '', end: c.end && c.end !== c.start ? c.end : '', people: c.people || [], links: [key] }) }); }
    else if (to.trip && String(to.trip).startsWith('sug:')) {
      const g = G.groups.find(x => x.id === to.trip);
      if (g) out.push({ trip: uid(10), body: tripEdit(null, { name: '', start: g.start, end: g.end, links: [key].concat(g.segments.map(x => 'segment:' + x.id), g.docs.map(x => 'doc:' + x.id)).filter((k, i, a) => a.indexOf(k) === i) }) });
    } else if (to.trip) edit(to.trip, l => ({ links: l.includes(key) ? l : l.concat(key) }));
    return out;
  }

  // ── Surface features (the project's own; FLEX only — not in CalTopo) ──────
  // { id, kind: point | line | area, coords: [[lon, lat, h?]…], name, desc, group, style: { color } }
  // Groups nest by parent; a feature in a removed group goes to the top.
  // A replayed state is never changed afterwards (a change is a new entry and a new replay), so what is worked out from
  // one is kept with it: a project of tens of thousands of features asked for these lists many times a second. Every
  // caller gets its own array (some sort or reverse what they get); the items in it are shared, as before.
  const _kept = new WeakMap();
  const kept = (S, key, make) => {
    if (!S || typeof S !== 'object') return make();
    let m = _kept.get(S); if (!m) _kept.set(S, m = new Map());
    if (!m.has(key)) m.set(key, make());
    return m.get(key);
  };
  const _byName = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator().compare : (a, b) => a.localeCompare(b);   // the order localeCompare gives, much faster
  function liveGroups(S) {
    return kept(S, 'liveGroups', () => {
      const all = (S && S.groups) || {};
      const alive = id => { const seen = new Set(); while (id && all[id] && !seen.has(id)) { if (all[id].removed) return false; seen.add(id); id = all[id].parent; } return true; };
      return Object.values(all).filter(g => alive(g.id)).sort((a, b) => _byName(a.name, b.name));
    }).slice();
  }
  function liveFeatures(S, group) {
    const L = kept(S, 'liveFeatures', () => {
      const groups = new Set(liveGroups(S).map(g => g.id));
      const all = Object.values((S && S.features) || {}).filter(f => !f.removed && f.coords && f.coords.length)
        .map(f => (f.group && !groups.has(f.group) ? Object.assign({}, f, { group: '' }) : f))
        .sort((a, b) => _byName(String(a.name || ''), String(b.name || '')));
      const by = new Map();
      all.forEach(f => { const k = f.group || ''; let l = by.get(k); if (!l) by.set(k, l = []); l.push(f); });
      return { all, by };
    });
    return (group === undefined ? L.all : (L.by.get(group) || [])).slice();
  }
  // ── Process areas: the project's saved areas for processing (desktop Process panel) ──
  // An ordinary area feature kept in the project's folder of kind "process" ("Process areas", made when first needed),
  // so it travels in sync files, shows on the map and in Surface, and goes to CalTopo like any other area. The results
  // of processing stay on the computer that made them (user_files/areas/<id>/), linked by the feature's id.
  const PROCESS_GROUP_KIND = 'process', PROCESS_GROUP_NAME = 'Process areas';
  function processGroup(S) { return liveGroups(S).find(g => g.kind === PROCESS_GROUP_KIND) || null; }
  function processAreas(S) {
    const g = processGroup(S); if (!g) return [];
    return liveFeatures(S).filter(f => f.kind === 'area' && f.coords.length >= 3 && groupPath(S, f.group).some(x => x.id === g.id));
  }
  /** A feature's outline as a closed ring of [lon, lat] (six decimals: what the processing keeps). */
  function areaRing(f) {
    const r = ((f && f.coords) || []).map(c => [+(+c[0]).toFixed(6), +(+c[1]).toFixed(6)]).filter(c => isFinite(c[0]) && isFinite(c[1]));
    if (r.length >= 2 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    return r.length >= 3 ? r.concat([r[0].slice()]) : [];
  }
  /** One text for an outline: the same for the same corners in the same order. */
  function areaRingKey(ring) { return (ring || []).map(p => (+p[0]).toFixed(6) + ',' + (+p[1]).toFixed(6)).join(';'); }
  /** How a project area stands against what this computer made for it (area.json of areas_api.js, or null):
   *  'new' nothing made; 'made' results for this outline; 'outofdate' the outline was changed since (results are for the old one). */
  function processAreaState(f, area) {
    const res = area && area.results ? Object.keys(area.results).filter(k => area.results[k]) : [];
    if (!res.length) return 'new';
    const k = areaRingKey(areaRing(f));
    if (areaRingKey(area.ring) !== k) return 'outofdate';
    return res.some(r => area.results[r].ringKey && area.results[r].ringKey !== k) ? 'outofdate' : 'made';
  }

  // ── Process presets: named sets of what to make and how to pack it for the phone ──
  // values = { v: 1, make: { bush, veg, ridge, prospect, terrain: bool }, mapsCell: '' | metres, set: { <control id>: bool | string } }.
  // `set` holds the Process pane's own controls by id (export_*, lidar_*): never the map's name, the chosen cloud or a
  // link typed in (a private tile link must not travel in a preset).
  const PRESET_MAKE = ['bush', 'veg', 'ridge', 'prospect', 'terrain'];
  const PRESET_NEVER = ['export_map_name', 'export_ept_select', 'export_hillshade_url', 'export_bbox_text'];
  function presetClean(v) {
    const out = { v: 1, make: {}, mapsCell: '', set: {} };
    if (!v || typeof v !== 'object') return out;
    PRESET_MAKE.forEach(k => { if (v.make && v.make[k] != null) out.make[k] = !!v.make[k]; });
    if (v.mapsCell != null && /^[0-9.]{0,6}$/.test(String(v.mapsCell))) out.mapsCell = String(v.mapsCell);
    Object.keys(v.set || {}).slice(0, 60).forEach(k => {
      if (!/^(export|lidar)_[a-z_]{1,40}$/.test(k) || PRESET_NEVER.includes(k)) return;
      const x = v.set[k];
      if (typeof x === 'boolean') out.set[k] = x;
      else if ((typeof x === 'string' || typeof x === 'number') && String(x).length <= 80 && !/^https?:/i.test(String(x))) out.set[k] = String(x);
    });
    return out;
  }
  /** The presets FLEX comes with (they cannot be renamed or deleted; "Save current as" makes your own from one). */
  const PROCESS_PRESETS = [
    { id: 'ship-ridgewalk', name: 'Ridgewalk trip', shipped: true, values: presetClean({ make: { bush: true, veg: true, ridge: true, prospect: false, terrain: false },
      set: { export_terrain_source: 'lidar', export_caves_mode: 'lines', export_features_on: true, export_ridgewalk: true, export_ridge_shapes: true, export_trees: true, export_slope_map: true, export_hillshade_mode: 'lidar' } }) },
    { id: 'ship-survey', name: 'Cave survey', shipped: true, values: presetClean({ make: { bush: false, veg: false, ridge: false, prospect: false, terrain: true },
      set: { export_terrain_source: 'lidar', export_caves_mode: 'walls', export_docs_on: true, export_features_on: true, export_ridgewalk: false, export_trees: false, export_slope_map: false, export_hillshade_mode: 'lidar' } }) },
  ];
  /** The project's own presets, by name. */
  function livePresets(S) { return Object.values((S && S.presets) || {}).filter(q => !q.removed && q.name).sort((a, b) => a.name.localeCompare(b.name)); }

  // A group and everything under it.
  function groupPath(S, id) {
    if (!id) return [];
    return kept(S, 'groupPath:' + id, () => { const out = [], seen = new Set(); let g = id; while (g && S.groups[g] && !seen.has(g)) { seen.add(g); out.unshift(S.groups[g]); g = S.groups[g].parent; } return out; }).slice();
  }
  function underGroup(S, gid) {
    if (!gid) return liveFeatures(S);
    const kids = new Set([gid]);
    let grew = true;
    while (grew) { grew = false; liveGroups(S).forEach(g => { if (kids.has(g.parent) && !kids.has(g.id)) { kids.add(g.id); grew = true; } }); }
    return liveFeatures(S).filter(f => kids.has(f.group));
  }
  // Downloads, for CalTopo's import (GeoJSON / KML / GPX). The group path goes
  // in a "folder" property / KML folders so the grouping survives.
  function featuresGeoJSON(S, gid) {
    const folder = f => groupPath(S, f.group).map(g => g.name).join('/');
    return { type: 'FeatureCollection', features: underGroup(S, gid).map(f => ({
      type: 'Feature', id: f.id,
      properties: { title: f.name || '', description: f.desc || '', folder: folder(f), 'marker-color': (f.style && f.style.color) || undefined, stroke: f.kind !== 'point' ? (f.style && f.style.color) || undefined : undefined },
      geometry: f.kind === 'point' ? { type: 'Point', coordinates: f.coords[0] }
        : f.kind === 'area' ? { type: 'Polygon', coordinates: [f.coords.concat([f.coords[0]])] } : { type: 'LineString', coordinates: f.coords },
    })) };
  }
  const xml = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function featuresKML(S, gid, title) {
    const kml = c => c.map(p => `${p[0]},${p[1]},${p[2] || 0}`).join(' ');
    const abgr = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); return m ? 'ff' + m[1].slice(4, 6) + m[1].slice(2, 4) + m[1].slice(0, 2) : 'ff00a5ff'; };
    const pm = f => `<Placemark><name>${xml(f.name)}</name><description>${xml(f.desc)}</description>` +
      `<Style><IconStyle><color>${abgr(f.style && f.style.color)}</color></IconStyle><LineStyle><color>${abgr(f.style && f.style.color)}</color><width>3</width></LineStyle><PolyStyle><color>40${abgr(f.style && f.style.color).slice(2)}</color></PolyStyle></Style>` +
      (f.kind === 'point' ? `<Point><coordinates>${kml(f.coords)}</coordinates></Point>`
        : f.kind === 'area' ? `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kml(f.coords.concat([f.coords[0]]))}</coordinates></LinearRing></outerBoundaryIs></Polygon>`
        : `<LineString><coordinates>${kml(f.coords)}</coordinates></LineString>`) + '</Placemark>';
    const feats = underGroup(S, gid), groups = liveGroups(S);
    const top = gid ? (S.groups[gid] || {}).parent || '' : '';
    const folder = (pid) => groups.filter(g => (g.parent || '') === pid && (!gid || pid !== top || g.id === gid))
      .map(g => `<Folder><name>${xml(g.name)}</name>${folder(g.id)}${feats.filter(f => f.group === g.id).map(pm).join('')}</Folder>`).join('');
    const body = (gid ? '' : feats.filter(f => !f.group).map(pm).join('')) + folder(gid ? top : '');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(title || 'FLEX features')}</name>${body}</Document></kml>\n`;
  }
  function featuresGPX(S, gid) {
    const pt = (p, tag) => `<${tag} lat="${p[1]}" lon="${p[0]}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}</${tag}>`;
    const feats = underGroup(S, gid);
    const wpts = feats.filter(f => f.kind === 'point').map(f => `<wpt lat="${f.coords[0][1]}" lon="${f.coords[0][0]}"><name>${xml(f.name)}</name><desc>${xml(f.desc)}</desc></wpt>`).join('');
    const trks = feats.filter(f => f.kind !== 'point').map(f => `<trk><name>${xml(f.name)}</name><desc>${xml(f.desc)}</desc><trkseg>${(f.kind === 'area' ? f.coords.concat([f.coords[0]]) : f.coords).map(p => pt(p, 'trkpt')).join('')}</trkseg></trk>`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="FLEX" xmlns="http://www.topografix.com/GPX/1/1">${wpts}${trks}</gpx>\n`;
  }
  // A cave tag in a point's description (CalTopo marker or FLEX point):
  //   flex: cave=Ridge Cave; station=E1
  // → { cave, station }. One per description; case-insensitive keys.
  function flexTag(desc) {
    const m = /(?:^|\n|>)\s*flex\s*:\s*([^\n<]+)/i.exec(String(desc || ''));
    if (!m) return null;
    const out = {};
    m[1].split(';').forEach(kv => { const i = kv.indexOf('='); if (i > 0) out[kv.slice(0, i).trim().toLowerCase()] = kv.slice(i + 1).trim(); });
    return out.cave ? { cave: out.cave, station: out.station || '' } : null;
  }
  const makeFlexTag = (cave, station) => `flex: cave=${cave}; station=${station}`;

  // ── Segments (optional): shots of a cave surveyed together ────────────────
  // { id, cave, name, date, team, desc, shots: [[from, to]…], check: { done, total } }
  // `check`: how many of its shots were checked against the original notes.
  const segmentsOf = (S, cid) => Object.values((S && S.segments) || {}).filter(g => !g.removed && (cid == null || g.cave === cid));
  // Lookups for a cave: shot "from|to" (either way) → segment ids, station → segment ids.
  function segmentIndex(S, cid) {
    const shot = new Map(), station = new Map();
    const add = (m, k, id) => { const a = m.get(k); if (!a) m.set(k, [id]); else if (!a.includes(id)) a.push(id); };
    segmentsOf(S, cid).forEach(g => g.shots.forEach(([a, b]) => {
      add(shot, a + '|' + b, g.id); add(shot, b + '|' + a, g.id);
      add(station, a, g.id); add(station, b, g.id);
    }));
    return { shot, station };
  }
  const segmentsAt = (S, cid, name) => segmentsOf(S, cid).filter(g => g.shots.some(([a, b]) => a === name || b === name));
  // ── Which shots of a cave have a survey scan (Colour by → Scans, computer and phone) ──
  // A scan here is a document (or a page of one) in Survey notes or Sketches, a TopoDroid export included: the notes
  // somebody has to have. It covers what it is tagged to: a station, a range of stations, a survey or a segment. One
  // tagged only to the cave says nothing about which shots it holds: it covers none and is counted in `loose`.
  // → { has(station), codes: Set of surveys, segs: Set of segment ids, any, loose }
  function scanCover(D, cid) {
    const exact = new Set(), ranges = new Map(), codes = new Set(), segs = new Set(), loose = new Set();
    const split = x => { const m = /^(.*?)(\d+)([^\d]*)$/.exec(String(x).trim()); return m ? { pre: m[1], num: +m[2] } : null; };
    const add = (target, doc) => {
      const t = parseTarget(target);
      if (t.cave !== cid) return;
      if (t.kind === 'station') exact.add(String(t.name).trim());
      else if (t.kind === 'survey') codes.add(t.code);
      else if (t.kind === 'segment') segs.add(t.seg);
      else if (t.kind === 'cave') loose.add(doc);
      else if (t.kind === 'area') String(t.spec || '').split(',').forEach(item => {      // the same reading as areaHas, split once
        item = item.trim();
        const k = item.indexOf('~');
        if (k < 0) { if (item) exact.add(item); return; }
        const a = split(item.slice(0, k)), b = split(item.slice(k + 1));
        if (!a || !b || a.pre !== b.pre) return;
        if (!ranges.has(a.pre)) ranges.set(a.pre, []);
        ranges.get(a.pre).push([Math.min(a.num, b.num), Math.max(a.num, b.num)]);
      });
    };
    const paper = g => g === 'notes' || g === 'sketches';
    Object.values((D && D.docs) || {}).forEach(d => {
      const pages = d.pages || [];
      if (d.deleted || (!pages.length && !d.file)) return;
      if (pages.length ? pages.some(p => paper(pageGroup(d, p))) : paper(docGroupOf(d))) (d.tagList || Object.keys(d.tags || {})).forEach(t => add(t, d.id));
      pages.forEach(p => { if (p && p.targets && paper(pageGroup(d, p))) p.targets.forEach(t => add(t, d.id)); });
    });
    const has = name => {
      const n = String(name || '').trim();
      if (!n) return false;
      if (exact.has(n)) return true;
      const x = ranges.size ? split(n) : null, r = x && ranges.get(x.pre);
      return !!r && r.some(([lo, hi]) => x.num >= lo && x.num <= hi);
    };
    return { has, codes, segs, any: !!(exact.size || ranges.size || codes.size || segs.size), loose: loose.size };
  }
  // The shots of one cave, all of them: [{ a, b, code, scan? }] (scan: known to have one) → [true | false], in the same order.
  // A shot has a scan when both its stations have one, or its survey or segment has. With one station only, it is the
  // shot that ties a survey to another one: it was written down with its own survey, so the station that is not the
  // other survey's decides (when both or neither are shared, the one named like most of the survey's stations).
  function scanShots(cover, shots, segIdx) {
    const at = new Map(), names = new Map();
    const pre = n => { const m = /^(.*?)\d+[^\d]*$/.exec(n); return m ? m[1] : n; };
    shots.forEach(s => [s.a, s.b].forEach(n => {
      if (!n) return;
      let c = at.get(n); if (!c) at.set(n, c = new Set());
      if (c.has(s.code)) return;
      c.add(s.code);
      let k = names.get(s.code); if (!k) names.set(s.code, k = new Map());
      k.set(pre(n), (k.get(pre(n)) || 0) + 1);
    }));
    return shots.map(s => {
      if (s.scan || cover.codes.has(s.code)) return true;
      if (cover.segs.size && segIdx && (segIdx.shot.get(s.a + '|' + s.b) || []).some(id => cover.segs.has(id))) return true;
      const A = cover.has(s.a), B = cover.has(s.b);
      if (A === B) return A;
      const yes = A ? s.a : s.b, no = A ? s.b : s.a;
      if (!no) return true;
      const ty = at.get(yes).size > 1, tn = at.get(no).size > 1;
      if (ty !== tn) return tn;
      const k = names.get(s.code);
      return k.get(pre(yes)) > k.get(pre(no));
    });
  }
  // What a proposal is about: its entry's target (notes, leads, survey versions carry one).
  function proposalTarget(p) {
    const e = p && p.entry;
    if (!e) return '';
    if (e.target) return e.target;
    if (e.op === 'lead.set' || e.op === 'note.set') return '';
    return e.cave && e.tie ? T.station(e.cave, e.tie) : '';
  }
  // Review state of every segment of a cave: open problems (suggested notes of
  // kind "issue", suggested survey versions; suggested leads and other notes
  // counted apart, as `leads` and `notes`) and accepted problem notes (kind "issue") on the
  // segment or its stations, documents, how much was checked.
  // state: problem · review · checked · partly · unchecked.
  function segmentStates(S, D, cid) {
    const segs = segmentsOf(S, cid), out = {};
    const idx = segmentIndex(S, cid);
    const bump = (t, key) => {
      const p = parseTarget(t);
      if (p.cave !== cid) return;
      const ids = p.kind === 'segment' ? [p.seg] : p.kind === 'station' ? (idx.station.get(p.name) || []) : [];
      ids.forEach(id => { if (out[id]) out[id][key]++; });
    };
    segs.forEach(g => { out[g.id] = { open: 0, leads: 0, notes: 0, problems: 0, docs: 0, done: g.check ? +g.check.done || 0 : 0, total: g.check ? +g.check.total || 0 : 0 }; });
    // Suggested leads are counted apart: a lead isn't something wrong with the survey.
    // Problems are suggested notes of kind "issue" and suggested survey versions; other notes count as `notes`.
    reviewQueue(S, D).forEach(p => {
      const e = p.entry;
      bump(proposalTarget(p), e.op === 'lead.set' ? 'leads' : (e.op === 'note.set' && e.kind === 'issue') || e.op === 'survey.version' ? 'open' : 'notes');
    });
    Object.values(S.notes).forEach(n => { if (!n.deleted && n.kind === 'issue') bump(n.target, 'problems'); });
    Object.values((D && D.docs) || {}).forEach(d => { if (!d.deleted) docTargets(d).forEach(t => bump(t, 'docs')); });
    Object.values(out).forEach(o => {
      const f = o.total ? o.done / o.total : 0;
      o.state = o.problems ? 'problem' : o.open ? 'review' : f >= 0.9 ? 'checked' : f > 0 ? 'partly' : 'unchecked';
    });
    return out;
  }
  const docsForTarget = (D, target) => Object.values(D.docs).filter(d => !d.deleted && d.tags[target]);

  // ── Sync files ────────────────────────────────────────────────────────────
  // What goes in a sync file for project P: its entries and the entries of
  // its documents, either everything or what was not in this device's last
  // sync file for P (`sent`: { scope: { dev: lastSeq } }), plus the pages
  // those document entries reference.
  function selectForSync(projectEntries, docEntries, S, D, sent, mode) {
    const all = mode === 'all';
    const after = (scope, e) => all || !(sent && sent[scope] && sent[scope][e.dev] >= e.seq);
    const pScope = projScope(S.id);
    const docIds = new Set(Object.values(D.docs).filter(d => docInProject(d, S)).map(d => d.id));
    // A document entry, or an accept / reject of one (they name the proposal, not the document).
    const docOf = e => e.doc ? docIds.has(e.doc)
      : [].concat(e.ref != null ? [e.ref] : [], e.refs || []).some(r => { const x = D.byId.get(r); return x && x.doc && docIds.has(x.doc); });
    const out = { [pScope]: projectEntries.filter(e => after(pScope, e)),
                  [DOCS]: docEntries.filter(e => after(DOCS, e) && docOf(e)) };
    const blobs = new Set();
    out[DOCS].forEach(e => (e.pages || e.add || []).forEach(p => p && p.h && blobs.add(p.h + '.' + (p.ext || 'jpg'))));
    out[pScope].forEach(e => { if (e.op === 'cavefile.set' && e.h) blobs.add(e.h + '.' + (e.ext || 'plt')); });   // survey files travel too
    out[pScope].forEach(e => { if (e.op === 'layer.set' && e.blob) blobs.add(e.blob); });
    out[pScope].forEach(e => { if (e.op === 'inv.log') invPhotos(e.photos).forEach(p => blobs.add(p.h + '.' + p.ext)); });   // an inventory entry's photos
    const next = clone(sent || {});
    Object.keys(out).forEach(sc => out[sc].forEach(e => {
      const m = next[sc] || (next[sc] = {});
      if (!(m[e.dev] >= e.seq)) m[e.dev] = e.seq;
    }));
    return { entries: out, blobs: [...blobs], sent: next,
             count: out[pScope].length + out[DOCS].length };
  }
  function syncManifest(S, dev, who, sel) {
    const scopes = {};
    Object.keys(sel.entries).forEach(sc => {
      const m = scopes[sc] = {};
      sel.entries[sc].forEach(e => { const r = m[e.dev] || (m[e.dev] = { from: e.seq, to: e.seq, n: 0 }); r.from = Math.min(r.from, e.seq); r.to = Math.max(r.to, e.seq); r.n++; });
    });
    return { format: 'flex-sync', version: FORMAT, created: nowIso(), from: { dev, who: who || '' },
             project: { id: S.id, name: S.name || '' }, scopes, blobs: sel.blobs.length };
  }
  // Entries from a sync file that this device doesn't have yet, per scope and device.
  function newEntries(knownIds, incoming) {
    const out = [];
    const seen = new Set();
    incoming.forEach(e0 => {
      const e = fixLegacy(e0);                           // (a survey.set / survey.delete written before `sid`: given its own id back)
      if (!e || !e.id || !e.dev || !(e.seq > 0) || knownIds.has(e.id) || seen.has(e.id)) return;
      if (e.id !== e.dev + '.' + e.seq) return;          // malformed: skip rather than guess
      seen.add(e.id);
      out.push(e);
    });
    return out.sort((a, b) => (a.dev === b.dev ? a.seq - b.seq : (a.dev < b.dev ? -1 : 1)));
  }

  // ── Field survey: numbers and reduction (shared by the viewer and FLEX) ──
  // A cell as typed → { v, raw, flag }. LRUD: "3/5" is a ledge, the larger
  // value is used; a hyphen, comma or space between numbers is flagged.
  function parseNum(raw, kind) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { v: null, raw: '' };
    if (kind === 'lrud') {
      if (/^\d*\.?\d+\s*\/\s*\d*\.?\d+(\s*\/\s*\d*\.?\d+)*$/.test(s)) {
        const parts = s.split('/').map(Number);
        return { v: Math.max(...parts), raw: s, note: 'ledge: larger value used' };
      }
      if (/^\d*\.?\d+\s*[-,\s]\s*\d*\.?\d+$/.test(s)) return { v: null, raw: s, flag: 'two numbers — which one?' };
    }
    const v = Number(s.replace(',', '.'));
    if (!isFinite(v)) return { v: null, raw: s, flag: 'not a number' };
    return { v, raw: s };
  }
  function shotFlags(sh, sv) {
    const f = [], ft = (sv.lenUnit || 'ft') === 'ft';
    const len = parseNum(sh.len), az = parseNum(sh.az), inc = parseNum(sh.inc);
    if (len.flag || len.v == null) f.push('length ' + (len.flag || 'missing'));
    else if (len.v <= 0) f.push('length ≤ 0');
    else if (len.v > (ft ? 400 : 120)) f.push('length unusually long');
    if (az.flag) f.push('azimuth ' + az.flag);
    else if (az.v != null && (az.v < 0 || az.v >= 360)) f.push('azimuth outside 0–360');
    if (inc.flag) f.push('inclination ' + inc.flag);
    else if (inc.v != null && Math.abs(inc.v) > 90) f.push('inclination beyond ±90');
    if (az.v == null && (inc.v == null || Math.abs(inc.v) < 90) && !az.flag) {
      if (parseNum(sh.baz).v == null) f.push('azimuth missing');
    }
    const baz = parseNum(sh.baz), binc = parseNum(sh.binc);
    if (baz.flag) f.push('back azimuth ' + baz.flag);
    if (binc.flag) f.push('back inclination ' + binc.flag);
    if (az.v != null && baz.v != null) {
      const d = Math.abs(((az.v - (baz.v + 180)) % 360 + 540) % 360 - 180);
      if (d > 2) f.push(`fore/back azimuth differ by ${d.toFixed(1)}°`);
    }
    if (inc.v != null && binc.v != null && Math.abs(inc.v + binc.v) > 2)
      f.push(`fore/back inclination differ by ${Math.abs(inc.v + binc.v).toFixed(1)}°`);
    ['l', 'r', 'u', 'd'].forEach(k => {
      const p = parseNum(sh[k], 'lrud');
      if (p.flag) f.push(k.toUpperCase() + ' ' + p.flag);
      else if (p.v != null && (p.v < 0 || p.v * (ft ? FT : 1) > 300)) f.push(k.toUpperCase() + ' implausible');
    });
    if (!String(sh.from || '').trim() || !String(sh.to || '').trim()) f.push('station name missing');
    return f;
  }
  // One reading per shot: fore and back averaged; a backsight alone stands in.
  function shotReading(sh) {
    const az = parseNum(sh.az).v, baz = parseNum(sh.baz).v;
    const inc = parseNum(sh.inc).v, binc = parseNum(sh.binc).v;
    let A = null;
    if (az != null && baz != null) {
      const b = (baz + 180) % 360;
      const s = Math.sin(az * Math.PI / 180) + Math.sin(b * Math.PI / 180), c = Math.cos(az * Math.PI / 180) + Math.cos(b * Math.PI / 180);
      A = (Math.atan2(s, c) * 180 / Math.PI + 360) % 360;
    } else if (az != null) A = az;
    else if (baz != null) A = (baz + 180) % 360;
    let I = null;
    if (inc != null && binc != null) I = (inc - binc) / 2;
    else if (inc != null) I = inc;
    else if (binc != null) I = -binc;
    return { len: parseNum(sh.len).v, az: A, inc: I == null ? 0 : I };
  }
  // Shots → positions in a frame of x = east, y = north, z = up (metres).
  // `known`: Map key → [x, y, z]; keys are `${prefix}${station name}`.
  // `decl(sv, tiePos)` → { v, src }; `conv(tiePos)` → grid convergence (0 in a true-north frame).
  // Works outward from every known station in both directions; reports
  // closures (both ends known) and shots that are not tied in.
  function computeSurvey(sv, known, { prefix = '', decl, conv } = {}) {
    const key = n => prefix + String(n || '').trim();
    const pos = new Map();
    const get = k => pos.get(k) || (known.has(k) ? known.get(k).slice() : null);
    const tie = get(key(sv.tie)) || null;
    const D = decl ? decl(sv, tie) : { v: 0, src: 'none' };
    const C = conv ? conv(tie) : 0;
    const unit = (sv.lenUnit || 'ft') === 'ft' ? FT : 1;
    const legs = [], closures = [];
    const vec = (r, sign) => {
      const g = ((r.az == null ? 0 : r.az) + D.v - C) * Math.PI / 180, i = r.inc * Math.PI / 180;
      const L = r.len * unit, hz = L * Math.cos(i);
      return [sign * hz * Math.sin(g), sign * hz * Math.cos(g), sign * L * Math.sin(i)];
    };
    const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const todo = sv.shots.map((sh, i) => ({ sh, i, r: shotReading(sh) })).filter(o => o.r.len != null && o.r.len > 0);
    let progress = true, travelled = 0;
    const done = new Set();
    while (progress) {
      progress = false;
      for (const o of todo) {
        if (done.has(o.i)) continue;
        const fk = key(o.sh.from), tk = key(o.sh.to);
        const F = get(fk), Tp = get(tk);
        if (F && Tp) {
          const calc = add(F, vec(o.r, 1));
          travelled += o.r.len * unit;
          closures.push({ shot: o.i, at: o.sh.to, err: dist(calc, Tp), along: travelled, dz: calc[2] - Tp[2] });
          legs.push({ i: o.i, from: o.sh.from, to: o.sh.to, a: F, b: Tp });
        } else if (F) { const b = add(F, vec(o.r, 1)); pos.set(tk, b); legs.push({ i: o.i, from: o.sh.from, to: o.sh.to, a: F, b }); travelled += o.r.len * unit; }
        else if (Tp) { const a = add(Tp, vec(o.r, -1)); pos.set(fk, a); legs.push({ i: o.i, from: o.sh.from, to: o.sh.to, a, b: Tp }); travelled += o.r.len * unit; }
        else continue;
        done.add(o.i); progress = true;
      }
    }
    const loose = sv.shots.map((_, i) => i).filter(i => !done.has(i));
    legs.sort((x, y) => x.i - y.i);
    return { pos, legs, closures, loose, decl: D, conv: C };
  }
  // LRUD per station (at From by default, or at To), metres; '–' = not measured.
  function stationLruds(sv) {
    const unit = (sv.lenUnit || 'ft') === 'ft' ? FT : 1, out = new Map();
    sv.shots.forEach(sh => {
      const at = (sv.lrudAt === 'to' ? sh.to : sh.from);
      if (!at) return;
      const v = ['l', 'r', 'u', 'd'].map(k => { const p = parseNum(sh[k], 'lrud'); return p.v == null ? null : p.v * unit; });
      if (v.every(x => x == null)) return;
      const k = String(at).trim();
      if (!out.has(k)) out.set(k, v.map(x => (x == null ? '–' : x)));
    });
    return out;
  }

  // ── Field survey: station names and declination, as people write them ──────
  // The next free station name after `name`: its trailing number counted up (T6 → T7, A09 → A10)
  // until taken(candidate) says it is free; a name with no number gets "1" (X → X1). A form that
  // suggested the next number without looking would offer names the cave already uses, and a shot
  // to a name that exists is a loop closure onto that station, not a new station.
  function nextStationName(name, taken) {
    const step = n => {
      const m = /^(.*?)(\d+)$/.exec(String(n || '').trim());
      if (!m) return (String(n || '').trim() || 'A') + '1';
      const k = String(Number(m[2]) + 1);
      return m[1] + (m[2].length > k.length ? k.padStart(m[2].length, '0') : k);
    };
    let nm = step(name);
    for (let i = 0; i < 2000 && typeof taken === 'function' && taken(nm); i++) nm = step(nm);
    return nm;
  }
  // Declination the way it is said: "10.3° E", "12.0° W" (east is positive).
  function fmtDecl(v, digits) {
    const d = digits == null ? 1 : digits, x = Number(v);
    if (!isFinite(x)) return '?';
    const r = Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
    return Math.abs(r).toFixed(d) + '° ' + (r < 0 ? 'W' : 'E');
  }
  // What a person types for it: "10.3", "-12", "12 W", "e 10.3°", "12,5w" → degrees east, or null.
  function parseDecl(text) {
    const s = String(text == null ? '' : text).replace(/°/g, '').replace(',', '.').trim();
    if (!s) return null;
    let m = /^([+-]?\d*\.?\d+)\s*([EeWw])?$/.exec(s), num, hemi;
    if (m) { num = m[1]; hemi = m[2]; }
    else if ((m = /^([EeWw])\s*([+-]?\d*\.?\d+)$/.exec(s))) { hemi = m[1]; num = m[2]; }
    else return null;
    let v = Number(num);
    if (!isFinite(v)) return null;
    if (hemi) v = /[Ww]/.test(hemi) ? -Math.abs(v) : Math.abs(v);
    return Math.abs(v) <= 180 ? v : null;
  }

  // ── Caves inside one survey file ─────────────────────────────────────────
  // Suggested caves: stations joined by underground shots form one cave;
  // surface shots (a surface survey, or a P-flagged point) don't join. Each
  // survey goes with the cave holding most of its stations.
  // segments: [{ survey, surface, points: [{ name, surface }] }]
  function suggestCaves(segments) {
    const parent = new Map();
    const find = x => { let r = x; while (parent.get(r) !== r) r = parent.get(r); let y = x; while (parent.get(y) !== r) { const n = parent.get(y); parent.set(y, r); y = n; } return r; };
    const node = n => { if (!parent.has(n)) parent.set(n, n); return n; };
    const union = (a, b) => { const ra = find(node(a)), rb = find(node(b)); if (ra !== rb) parent.set(ra, rb); };
    const surfaceSurveys = new Set();
    (segments || []).forEach(seg => {
      if (seg.surface) surfaceSurveys.add(seg.survey || '');
      let prev = null;
      (seg.points || []).forEach(p => {
        if (!p.name) { prev = null; return; }
        node(p.name);
        if (prev && !seg.surface && !p.surface && !prev.surface) union(prev.name, p.name);
        prev = p;
      });
    });
    const votes = {};                       // survey → { root → count }
    (segments || []).forEach(seg => {
      if (seg.surface) return;
      (seg.points || []).forEach(p => {
        if (!p.name || p.surface) return;
        const v = votes[seg.survey || ''] || (votes[seg.survey || ''] = {});
        const r = find(p.name);
        v[r] = (v[r] || 0) + 1;
      });
    });
    const groups = {};
    Object.keys(votes).forEach(sv => {
      const best = Object.entries(votes[sv]).sort((a, b) => b[1] - a[1])[0][0];
      (groups[best] || (groups[best] = { surveys: [], stations: 0 })).surveys.push(sv);
    });
    const size = {};
    parent.forEach((_, n) => { const r = find(n); size[r] = (size[r] || 0) + 1; });
    const out = Object.entries(groups).map(([r, g]) => ({ surveys: g.surveys.sort(), stations: size[r] || 0 }))
      .sort((a, b) => b.stations - a.stations);
    return { caves: out, surface: [...surfaceSurveys].filter(s => !votes[s]).sort() };
  }

  // Caves by the names people gave the surveys. A big survey file (a valley in one Compass project) often has a survey a cave,
  // with the cave's name as its description: "Lantern Cave", "Side leads -Lantern", "Ridge surface survey".
  //   list: [{ code, desc }] · known: the names the project and its lists already have
  // → { caves: [{ name, surveys, known }], surface: [codes], rest: [codes without a description] }
  // known false: a name nobody's list has, so a person should look at it.
  function namedCaves(list, known) {
    const K = { caves: [...new Set((known || []).map(n => String(n || '').trim()).filter(Boolean))].map((n, i) => ({ id: i, name: n, names: [n] })) };
    const caves = new Map(), surface = [], rest = [], put = (key, name, code, is) => { const c = caves.get(key) || caves.set(key, { name, surveys: [], known: is }).get(key); c.surveys.push(code); };
    list.forEach(({ code, desc }) => {
      const text = String(desc || '').replace(/\s+/g, ' ').trim(), whole = plainWords(text);
      if (!whole) { rest.push(code); return; }
      if (/\bsurface\b/i.test(text) && !K.caves.some(c => plainWords(c.name) === whole)) { surface.push(code); return; }
      // The whole of it, else the part after a dash ("Side leads -Lantern"), else the one before. Without "Cave" at the end only
      // if one cave can be meant. A cave it is only near does not count: "small pit near Lantern Cave".
      const parts = [text].concat(text.replace(/\b(near|above|below|under|behind|beside|by|next to|close to)\b.*$/i, '').split(/\s+-\s*|-\s+|[–—]/).reverse()).filter(t => plainWords(t));
      let hit = [];
      for (const f of [plainWords, s => plainWords(s).replace(/ (cave|caves|pit)$/, '')]) for (const t of parts) if (!hit.length) { const l = K.caves.filter(c => f(c.name) === f(t)); if (l.length === 1) hit = l; }
      if (hit.length) put('k' + hit[0].id, hit[0].name, code, true);
      else put('n' + whole, text.replace(/^[?\s-]+|[?\s-]+$/g, '').slice(0, 60) || text.slice(0, 60), code, false);
    });
    return { caves: [...caves.values()], surface, rest };
  }
  /** The project's caves as its Overview spreadsheet lists them (the "Caves" tab: a line of headings with Cave): their names, or null. */
  function readCaveSheet(rows) {
    const cell = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    for (let i = 0; i < Math.min((rows || []).length, 15); i++) {
      const k = (rows[i] || []).findIndex(v => /^(cave|cave name|name of the cave)$/i.test(cell(v)));
      if (k < 0) continue;
      const seen = new Set();
      return rows.slice(i + 1).map(r => cell((r || [])[k]).slice(0, 60)).filter(n => { const w = plainWords(n); return w && !/^(the )?(whole|all of the|entire) (project|area)$/.test(w) && !seen.has(w) && seen.add(w); });
    }
    return null;
  }

  // ── Systems and multi-cave survey files (doc 14, rule 3) ───────────────────
  // Totals of a system: length adds up; depth is the deepest cave's, or — when statsOf gives the heights (lo / hi, m) —
  // the span of all of them together (caves of one system are connected, so the system is as deep as its extremes).
  // statsOf(cid) → { len, depth, lo?, hi? } | null
  function systemTotals(sys, statsOf) {
    let len = 0, depth = 0, lo = Infinity, hi = -Infinity, n = 0, seen = 0;
    (sys.caves || []).forEach(cid => {
      const x = statsOf(cid);
      n++;
      if (!x) return;
      seen++;
      len += +x.len || 0;
      depth = Math.max(depth, +x.depth || 0);
      if (Number.isFinite(x.lo) && Number.isFinite(x.hi)) { lo = Math.min(lo, x.lo); hi = Math.max(hi, x.hi); }
    });
    if (Number.isFinite(lo) && Number.isFinite(hi)) depth = Math.max(depth, hi - lo);
    return { caves: n, loaded: seen, len, depth };
  }
  // Which caves claim a survey of a file: a source without `surveys` claims the whole file.
  const claims = (c, file, code) => (c.sources || []).some(s => s && s.file === file && (!s.surveys || !s.surveys.length || s.surveys.includes(code)));
  // The groups inside a survey file: the caves made of its surveys, the surveys marked surface, and the rest
  // ("Surface / not yet sorted"). A file that is not multi-cave and has one cave reads as that cave holding it all.
  // codes: the survey codes in the file.
  function fileGroups(S, file, codes) {
    const f = (S && S.cavefiles && S.cavefiles[file]) || {};
    const surface = (f.surface || []).filter(c => codes.includes(c));
    const caves = liveCaves(S).filter(c => (c.sources || []).some(s => s && s.file === file)).map(c => ({ id: c.id, name: c.name, surveys: [] }));
    const unsorted = [];
    codes.forEach(code => {
      if (surface.includes(code)) return;
      const g = caves.find(x => claims(S.caves[x.id], file, code));
      if (g) g.surveys.push(code); else unsorted.push(code);
    });
    return { multi: !!f.multi, surface, caves, unsorted };
  }
  // The records that make a file multi-cave with the caves the user settled on.
  //   assign: { <survey code>: 'surface' | 'unsorted' | { cave: <cave id> } | { name: <new cave's name> } }
  // Caves keep their other files; a cave left with no survey of this file drops the file from its sources. A cave id that
  // is not in the project is made. Returns { ops, caves: { <cave id>: [codes] } }; entries are ready for record().
  function planMulti(S, file, codes, assign, uid) {
    const f = (S && S.cavefiles && S.cavefiles[file]) || {};
    const per = {}, fresh = {}, names = {}, surf = [];
    codes.forEach(code => {
      const a = assign[code];
      if (a === 'surface') { surf.push(code); return; }
      if (!a || a === 'unsorted') return;
      let id = a.cave;
      if (!id && a.name) { id = fresh[a.name] || (fresh[a.name] = uid()); }
      if (id) { (per[id] || (per[id] = [])).push(code); if (a.name) names[id] = a.name; }
    });
    const ops = [];
    const old = f.surface || [];
    const add = surf.filter(c => !old.includes(c)), del = old.filter(c => codes.includes(c) && !surf.includes(c));
    const cf = { op: 'cavefile.set', file };
    if (!f.multi) cf.multi = true;
    if (add.length) cf.surfaceAdd = add;
    if (del.length) cf.surfaceDel = del;
    if (Object.keys(cf).length > 2) ops.push(cf);
    const ids = new Set(Object.keys(per));
    liveCaves(S).forEach(c => { if ((c.sources || []).some(s => s && s.file === file)) ids.add(c.id); });
    ids.forEach(id => {
      const c = S.caves[id] && !S.caves[id].removed ? S.caves[id] : null, mine = (per[id] || []).slice().sort();
      const rest = ((c && c.sources) || []).filter(s => s && s.file !== file);
      const sources = mine.length ? rest.concat([{ file, surveys: mine }]) : rest;
      const renamed = c && names[id] && names[id] !== c.name;
      if (c && same(c.sources || [], sources) && !renamed) return;
      const op = { op: 'cave.set', cave: id, sources };
      if (!c) { op.name = names[id] || ''; op.created = true; } else { op.prevSources = clone(c.sources || []); if (renamed) { op.name = names[id]; op.prevName = c.name; } }
      ops.push(op);
    });
    // Aliases made the whole file one cave; with several caves in it the file name must not pick one.
    if (S.aliases && S.aliases[file] && ids.size > 1) ops.push({ op: 'cave.unalias', cave: S.aliases[file], alias: file });
    return { ops, caves: per };
  }
  // Undo of system.set / cave.set made here / cavefile.set flags: the entry that puts the earlier state back (or null).
  function systemUndo(e) {
    if (e.op !== 'system.set') return null;
    const o = { op: 'system.set', system: e.system, base: [e.id] };
    let n = 0;
    if (e.created) { o.removed = true; return o; }
    if (e.removed != null) { o.removed = !e.removed; n++; }
    if (e.prevName != null) { o.name = e.prevName; n++; }
    if (e.add && e.add.length) { o.remove = e.add; n++; }
    if (e.remove && e.remove.length) { o.add = e.remove; n++; }
    return n ? o : null;
  }
  function multiUndo(e) {
    if (e.op === 'cave.set') {
      if (e.created) return { op: 'cave.set', cave: e.cave, removed: true };
      if (e.prevSources) return Object.assign({ op: 'cave.set', cave: e.cave, sources: e.prevSources }, e.prevName != null ? { name: e.prevName } : {});
    }
    if (e.op === 'cavefile.set' && !e.removed && !e.h && (e.multi != null || e.surfaceAdd || e.surfaceDel))
      return { op: 'cavefile.set', file: e.file, multi: e.multi != null ? !e.multi : undefined, surfaceAdd: e.surfaceDel, surfaceDel: e.surfaceAdd };
    return null;
  }
  // Entrances of a cave (markers whose tag carries its id): the main one is where the file is placed, else the first found.
  // tags: [{ cid, station, at: [lon, lat, h?], z?, placedHere? }] (project_features.js scanTags). Returns the cave's tags, main first.
  function entrancesOf(tags, cid) {
    const mine = (tags || []).filter(t => t && t.cid === cid);
    const i = mine.findIndex(t => t.placedHere);
    if (i > 0) mine.unshift(mine.splice(i, 1)[0]);
    return mine.map((t, k) => Object.assign({}, t, { main: k === 0 }));
  }
  // How a file is fitted to its entrance markers: the first marker places it, every other marker (another entrance, or
  // the entrance of another cave in the same file) pins its station (a control point) so the whole file follows them.
  // tags: markers of the file's caves, main first; stations: the file's station names (a marker on none is left out).
  function entranceFit(tags, stations) {
    const has = n => !stations || (stations.has ? stations.has(n) : stations.includes(n));
    const use = (tags || []).filter(t => t && t.station && t.at && has(t.station));
    if (!use.length) return null;
    const main = use[0], seen = new Set([main.station]), pins = [];
    use.slice(1).forEach(t => {
      if (seen.has(t.station)) return;
      seen.add(t.station);
      pins.push({ station: t.station, lat: t.at[1], lon: t.at[0], elev: Number.isFinite(t.z) ? t.z : (t.at[2] || 0) });
    });
    return { main, pins };
  }

  // ── Inventories: what is kept where, worked out from a dated log ──────────
  // A cache of gear or supplies at a station (target station:<cid>:<name>) or a surface point (feature:<fid>).
  // Four records, in the project's log, or My data's when there is no project (same rules as leads: append only,
  // merged by entry id, `base` links show edits that never saw each other):
  //   inv.set      { inv, target, fields: { name, desc, mode ('log' | 'list'), list }, prev, base }   create / edit
  //                (a chest carried by a move also has listBy: { who, t }, when its list was last edited: its age carries over)
  //   inv.log      { inv, log, date, by, action, items: [{ name, qty }], all, photos: [{ h, ext, w?, ht?, name? }], text,
  //                  removed, prev, base }                                                              one dated entry
  //   inv.del / inv.restore { inv, base }
  // Actions: left (adds), took (subtracts), checked (sets the counts seen; `all`: that was everything, so what is not
  // listed is gone), note (text and photos only). An `inv.log` with the same `log` id is an edit of that entry (whole
  // or partial, like a note); `removed: true` takes it out of the log (the history keeps it).
  // Contents come from the log in date order, never stored. Photos are pages by content hash, like documents' pages.
  const INV = {
    actions: ['left', 'took', 'checked', 'note'],
    labels: { left: 'Left', took: 'Took', checked: 'Checked', note: 'Note' },
    modes: ['log', 'list'],
    staleDays: 365,                    // an item nobody has counted for this long is "possibly out of date"
  };
  const INV_LOG_KEYS = ['date', 'by', 'action', 'items', 'all', 'photos', 'text'];
  const invKey = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().toLowerCase();
  const invName = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 80);
  const round3 = x => Math.round(x * 1000) / 1000;
  // A quantity as typed ("3", "2,5", 4): none or text counts as 1; never below 0.
  function invQty(v) {
    if (v === 0 || v === '0') return 0;
    if (v == null || v === '') return 1;
    const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? round3(n) : 1;
  }
  // The items of one entry: names tidied, empty ones dropped, the same item twice added together.
  function invItems(list) {
    const out = [], at = new Map();
    (Array.isArray(list) ? list : []).forEach(it => {
      const name = invName(it && it.name);
      if (!name) return;
      const q = invQty(it.qty), k = invKey(name);
      if (at.has(k)) { out[at.get(k)].qty = round3(out[at.get(k)].qty + q); return; }
      at.set(k, out.length);
      out.push({ name, qty: q });
    });
    return out;
  }
  // Photos of an entry: page references (content hash + type), the rest of a page's details kept when sane.
  function invPhotos(list) {
    return (Array.isArray(list) ? list : []).filter(p => p && /^[0-9a-f]{64}$/.test(String(p.h || ''))).map(p => {
      const o = { h: String(p.h), ext: String(p.ext || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4) || 'jpg' };
      ['w', 'ht'].forEach(k => { if (Number.isFinite(+p[k]) && +p[k] > 0) o[k] = Math.round(+p[k]); });
      if (p.name) o.name = String(p.name).slice(0, 120);
      return o;
    });
  }
  // A date as typed → "2026-03-02" / "2026-03" (2026-3-2, 2026/03/02, 2026.3 are tidied); anything else ("2019", "c. 1975") stays as written.
  function invDate(v) {
    const t = String(v == null ? '' : v).trim(), m = /^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?$/.exec(t);
    return m ? m[1] + '-' + m[2].padStart(2, '0') + (m[3] ? '-' + m[3].padStart(2, '0') : '') : t;
  }
  // Days from the start of a (possibly partial) date, "2026-03-02" / "2026-03" / "2026", to `now` (ms).
  function invAge(dk, now) {
    const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(dk || ''));
    if (!m) return null;
    return Math.floor((now - Date.UTC(+m[1], (m[2] ? +m[2] : 1) - 1, m[3] ? +m[3] : 1)) / 864e5);
  }
  const invNow = o => (o && o.now != null ? (typeof o.now === 'number' ? o.now : Date.parse(o.now)) : Date.now());

  // The counts after a log (entries in date order, removed ones already out).
  //   left adds · took subtracts (never below 0; what could not be taken off is kept as `short`, a sign the record is
  //   incomplete) · checked sets what was seen (all: true also empties whatever it did not list).
  // → { items: [{ key, name, qty, first, changed, checked, short }] (those still there, by name),
  //     gone: [{ name, changed, checked }], checked: date of the latest check, '' if never }
  function invContents(log) {
    const m = new Map();
    let checked = '';
    const get = it => {
      const k = invKey(it.name);
      let r = m.get(k);
      if (!r) m.set(k, r = { key: k, name: it.name, qty: 0, first: '', changed: '', checked: '', by: '', short: 0 });
      return r;                                      // (named as first written; edit that entry to correct a spelling)
    };
    log.forEach(e => {
      const by = e.by || (e.created && e.created.who) || '';                 // who last touched an item
      if (e.action !== 'note') e.items.forEach(it => { get(it).by = by; });
      if (e.action === 'left') e.items.forEach(it => { const r = get(it); if (!r.first) r.first = e.date; if (it.qty) { r.qty = round3(r.qty + it.qty); r.changed = e.date; } });
      else if (e.action === 'took') e.items.forEach(it => {
        const r = get(it);
        if (!r.first) r.first = e.date;
        if (!it.qty) return;
        r.qty = round3(r.qty - it.qty);
        if (r.qty < 0) { r.short = round3(r.short - r.qty); r.qty = 0; }
        r.changed = e.date;
      });
      else if (e.action === 'checked') {
        const listed = new Set();
        e.items.forEach(it => { const r = get(it); listed.add(r.key); if (!r.first) r.first = e.date; if (r.qty !== it.qty) r.changed = e.date; r.qty = it.qty; r.checked = e.date; });
        if (e.all) m.forEach(r => { if (!listed.has(r.key)) { if (r.qty) r.changed = e.date; r.qty = 0; r.checked = e.date; r.by = by; } });
        checked = e.date;                            // (date order: the last one is the latest)
      }
    });
    const all = [...m.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    return { items: all.filter(r => r.qty > 0), gone: all.filter(r => r.qty <= 0).map(r => ({ name: r.name, changed: r.changed, checked: r.checked, by: r.by })), checked };
  }
  /** When a line of the contents was last changed or counted: { date, counted (the latest was a count) }; date '' when nobody said. */
  function invItemUpdated(c) {
    const ch = dateKey(c.changed) || dateKey(c.first), ck = dateKey(c.checked);
    if (!ch && !ck) return { date: String(c.changed || c.checked || c.first || ''), counted: !c.changed && !!c.checked };      // (written some other way: as it is)
    return ck >= ch ? { date: ck, counted: true } : { date: ch, counted: false };
  }
  /**
   * When an inventory was last updated, and by whom: { date, by }, or null when no date is known (never a guess). The latest day of
   * its log; for one kept in the spreadsheet also of its lines (Last changed, Checked, First left, with their By); for a
   * simple list the day the list was last edited.
   */
  function invUpdated(I) {
    if (I.mode === 'list') {
      const l = I.fieldBy && I.fieldBy.list, d = l && !l.unknown && String(I.list || '').trim() ? new Date(l.t) : null, p = n => String(n).padStart(2, '0');
      return d && !isNaN(d) ? { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, by: l.who || '' } : null;
    }
    let date = '', who = [];
    const see = (d, by) => { if (!d || d < date) return; if (d > date) { date = d; who = []; } if (by && !who.includes(by)) who.push(by); };
    (I.log || []).forEach(e => see(e.dk, e.by || (e.created && e.created.who) || ''));
    if (I.gear) {
      (I.contents || []).concat(I.gone || []).forEach(c => see([c.first, c.changed, c.checked].map(dateKey).sort().pop(), c.by));
      if (I.sheetUpdated) see(dateKey(I.sheetUpdated.date), I.sheetUpdated.by);
    }
    return date ? { date, by: who.length > 3 ? who.slice(0, 3).join(', ') + ` +${who.length - 3}` : who.join(', ') } : null;
  }
  // "Possibly out of date": an item counts as known since its last check, else since it was first seen; a list since
  // it was last edited. Flags depend on the clock, so replay marks them for now and a host may mark again.
  function invMarkStale(I, now, days) {
    I.contents.forEach(c => {
      c.since = c.checked || c.first;
      c.age = invAge(dateKey(c.since), now);
      c.stale = c.age != null && c.age > days;
    });
    I.checkedAge = I.checked ? invAge(dateKey(I.checked), now) : null;
    if (I.mode === 'list') {
      const t = I.fieldBy.list ? Date.parse(I.fieldBy.list.t) : NaN;
      I.listAge = Number.isFinite(t) ? Math.floor((now - t) / 864e5) : null;
      I.stale = !!I.list.trim() && I.listAge != null && I.listAge > days;
    } else I.stale = I.contents.some(c => c.stale);
    I.staleDays = days;
    return I;
  }
  // A copy of an inventory with the stale flags worked out for another moment or limit: { now (ms or ISO), staleDays }.
  function invMark(I, o) {
    const c = Object.assign({}, I, { contents: I.contents.map(x => Object.assign({}, x)) });
    return invMarkStale(c, invNow(o), o && o.staleDays != null ? o.staleDays : INV.staleDays);
  }
  const invSortLog = (a, b) => (a.dk < b.dk ? -1 : a.dk > b.dk ? 1 : a.created.t < b.created.t ? -1 : a.created.t > b.created.t ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const invText = v => (v == null ? '' : String(v));
  /** One entry of the log: its records in order, a field an edit leaves out stays. */
  function invLogOf(inv, lr) {
    const e0 = lr.entries[0], lastE = lr.entries[lr.entries.length - 1], hs = heads(lr);
    const E = { id: lr.id, inv, date: '', by: '', action: 'note', items: [], all: false, photos: [], text: '', removed: false,
                created: { who: e0.who, t: e0.t }, updated: { who: lastE.who, t: lastE.t }, history: lr.entries.map(e => e.id), heads: hs.map(e => e.id) };
    lr.entries.forEach(e => {
      INV_LOG_KEYS.forEach(k => { if (e[k] !== undefined) E[k] = clone(e[k]); });
      if (e.removed != null) E.removed = !!e.removed;
    });
    E.action = INV.actions.includes(E.action) ? E.action : 'note';
    E.items = invItems(E.items);
    E.photos = invPhotos(E.photos);
    E.all = E.action === 'checked' && !!E.all;
    E.by = invText(E.by); E.text = invText(E.text); E.date = invDate(E.date);
    // The day it happened; an entry with none (or nothing readable) counts from the day it was recorded.
    E.dk = dateKey(E.date) || invText(e0.t).slice(0, 10);
    if (!dateKey(E.date)) E.date = E.dk;
    if (hs.length > 1) {
      const by = {};
      hs.forEach(e => INV_LOG_KEYS.concat(['removed']).forEach(k => { if (e[k] !== undefined) (by[k] || (by[k] = [])).push({ id: e.id, v: e[k], who: e.who, t: e.t }); }));
      Object.keys(by).forEach(k => { if (by[k].length > 1 && new Set(by[k].map(x => JSON.stringify(x.v))).size > 1) (E.conflicts || (E.conflicts = {}))[k] = by[k]; });
    }
    return E;
  }
  function invRecord(r) {
    const first = r.entries[0] || null;
    const I = { id: r.id, target: '', name: '', desc: '', mode: 'log', list: '', fields: {}, fieldBy: {}, deleted: false, orphan: !first,
                created: first ? { who: first.who, t: first.t } : null, updated: null, history: r.entries.map(e => e.id), heads: [] };
    r.entries.forEach(e => {
      if (e.target) { I.target = String(e.target); I.byHand = !e.auto; }
      if (e.gear && e.gear.id) { I.gear = { id: String(e.gear.id), gid: e.gear.gid }; if (e === first) I.fromSheet = true; }
      if (e.op === 'inv.del') { I.deleted = true; return; }
      if (e.op === 'inv.restore') { I.deleted = false; return; }
      Object.keys(e.fields || {}).forEach(k => {
        I.fields[k] = clone(e.fields[k]);
        // (a list carried by a move keeps when it was last edited and by whom, so "possibly out of date" does not start over)
        const lb = k === 'list' && e.listBy && Number.isFinite(Date.parse(e.listBy.t)) ? e.listBy : null;
        I.fieldBy[k] = lb ? { who: String(lb.who == null ? e.who : lb.who), t: String(lb.t) } : Object.assign({ who: e.who, t: e.t }, k === 'list' && e.source === 'export' ? { unknown: true } : {});          // (taken from a map that did not say when)
      });
      if (e.source) I.source = e.source;
    });
    const f = I.fields, str = v => (v == null ? '' : String(v));
    I.name = str(f.name); I.desc = str(f.desc); I.list = str(f.list);
    I.mode = f.mode === 'list' ? 'list' : 'log';
    const last = r.entries[r.entries.length - 1];
    if (last) I.updated = { who: last.who, t: last.t };
    // Two edits that never saw each other (neither is in the other's `base`): per field, both kept.
    if (r.entries.length) {
      const hs = heads({ entries: r.entries });
      I.heads = hs.map(e => e.id);
      if (hs.length > 1) {
        const by = {};
        hs.forEach(e => Object.keys(e.fields || {}).forEach(k => (by[k] || (by[k] = [])).push({ id: e.id, v: e.fields[k], who: e.who, t: e.t })));
        Object.keys(by).forEach(k => { if (by[k].length > 1 && new Set(by[k].map(x => JSON.stringify(x.v))).size > 1) (I.conflicts || (I.conflicts = {}))[k] = by[k]; });
      }
    }
    // The log: every `log` id is one entry, edits applied in order.
    const log = [];
    r.logs.forEach(lr => { log.push(invLogOf(r.id, lr)); });
    // In the project's Inventory spreadsheet (below): which tab, and what of the log is in its counts.
    I.sent = [];
    (r.marks || []).forEach(m => {
      if (m.send) { I.send = true; I.sendT = m.t; I.keep = false; } else if (m.keep) { I.keep = true; I.send = false; }
      if (m.sheet && m.gid != null && !I.fromSheet) I.gear = { id: String(m.sheet), gid: m.gid };
      I.sent.push(...(m.upto || []));
    });
    Object.defineProperty(I, 'records', { value: r.logs });
    I.log = log.filter(e => !e.removed).sort(invSortLog);
    const C = invContents(I.log);
    I.contents = C.items; I.gone = C.gone; I.checked = C.checked;
    I.lastDate = I.log.length ? I.log[I.log.length - 1].date : '';
    I.photos = [];                                         // every photo, newest first, with its date
    I.log.slice().reverse().forEach(e => e.photos.forEach(p => I.photos.push(Object.assign({}, p, { date: e.date, by: e.by || e.created.who, log: e.id }))));
    return invMarkStale(I, Date.now(), INV.staleDays);
  }
  /**
   * The inventories of a log: entries are the effective inv.* entries in replay order (replayProject passes them).
   * → { <inv id>: { id, target, name, desc, mode, list, deleted, orphan (log entries but no inv.set yet), created, updated,
   *      heads, conflicts?, log: [entry] by date (oldest first; entry: { id, date, by, action, items, all, photos, text,
   *      created, conflicts? }), contents: [{ name, qty, first, changed, checked, since, age, stale, short }], gone, checked,
   *      lastDate, photos, stale } }
   */
  function replayInventories(entries) {
    const recs = {};
    (entries || []).forEach(e => {
      if (!e || e.inv == null || e.inv === '') return;
      const id = String(e.inv), rec = recs[id] || (recs[id] = { id, entries: [], logs: new Map() });
      if (e.op === 'inv.log') {
        const lid = String(e.log != null && e.log !== '' ? e.log : e.id);
        (rec.logs.get(lid) || rec.logs.set(lid, { id: lid, entries: [] }).get(lid)).entries.push(e);
      } else if (e.op === 'inv.sheet') (rec.marks || (rec.marks = [])).push(e);
      else rec.entries.push(e);
    });
    const out = {};
    Object.values(recs).forEach(r => { out[r.id] = invRecord(r); });
    return out;
  }
  // Live inventories (placed, not removed), by name; those at a target; at a station / a surface point.
  const liveInventories = S => Object.values((S && S.inventories) || {}).filter(i => !i.deleted && i.target && !(i.fromSheet && !inGear(S, i))).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1));
  const invsOn = (S, target) => liveInventories(S).filter(i => i.target === target);

  // ── Inventories kept in the project's Inventory spreadsheet ───────────────
  // sheet.set with kind 'gear' names an Excel file with one tab an inventory and one line an item (Item, Qty, Cave, Where,
  // Owner, Condition, First left, Last changed, Checked, By, Notes). The spreadsheet is the main copy of what is there: its counts
  // are read on each computer and never copied into the log. What FLEX adds is the dated log: an entry (left, took, checked,
  // with its photos) is an inv.log as ever, and its counts go to the spreadsheet (project-gear.js, sheet_gear.js).
  //   an inventory of a tab: id gearInvId(spreadsheet, tab); it has records here only once someone placed it on the map or
  //     added an entry: inv.set with `gear` { id: the spreadsheet, gid: the tab } (`auto`: the place its lines name, not one chosen by hand)
  //   one first made in FLEX: inv.sheet { inv, sheet, gid, upto } says which tab it became
  //   inv.sheet also says which entries are in the spreadsheet by now (upto: record ids); `send`: a person chose to put an older
  //     one there; `keep`: it stays in FLEX
  const GEAR_COLS = {
    item: ['item', 'items', 'what', 'thing'], qty: ['qty', 'quantity', 'count', 'how many', 'number'], cave: ['cave', 'cave name'], where: ['where', 'place', 'location', 'station'], owner: ['owner', 'whose'],
    cond: ['condition', 'state'], first: ['first left', 'left', 'left on'], changed: ['last changed', 'changed'], checked: ['checked', 'last checked'], by: ['by', 'who', 'checked by'],
    notes: ['notes', 'note', 'comments'], recent: ['recently added'], id: ['flex id'],
  };
  const gearInvId = (sheet, gid) => 'gs' + sheetIdMark(sheet, '') + '-' + gid;
  /** A date cell: a spreadsheet's day number, or text. */
  const gearDay = v => (typeof v === 'number' && v > 20000 && v < 90000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10) : invDate(v));
  const GEAR_MARKS = 20;
  /** What a change leaves in the hidden column of the lines it touched, so that it is never counted twice. */
  const gearMark = upto => sheetIdMark(String(upto[upto.length - 1] || ''), 'gear');
  /**
   * One tab: rows are its cells unformatted (days as numbers). null when it is not an inventory (no Item and Qty headings), else
   * { head, cols, lines: [{ row, name, q (the count), text (a count that is not a number, as written), cave, where, owner, cond, first, changed, checked, by, notes, recent, marks }] }.
   */
  function readGearTab(rows) {
    const cell = v => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
    const title = v => cell(v).toLowerCase().replace(/\([^)]*\)/g, '').replace(/[?:*]/g, '').trim();
    let head = -1, col = null;
    for (let i = 0; i < Math.min((rows || []).length, 15) && head < 0; i++) {
      const c = {};
      (rows[i] || []).forEach((v, k) => { const t = title(v), key = t && Object.keys(GEAR_COLS).find(x => GEAR_COLS[x].includes(t)); if (key && c[key] === undefined) c[key] = k; });
      if (c.item !== undefined && c.qty !== undefined) { head = i; col = c; }
    }
    if (head < 0 || (rows[head] || []).some(v => /^inventory$/.test(title(v)))) return null;          // (with an Inventory column: a list of several, joined by the spreadsheet)
    const lines = [];
    rows.slice(head + 1).forEach((r, i) => {
      const raw = k => (col[k] === undefined ? '' : (r || [])[col[k]]), at = k => cell(raw(k)), name = at('item');
      if (!name) return;
      const n = typeof raw('qty') === 'number' ? raw('qty') : /^\d+([.,]\d+)?$/.test(at('qty')) ? Number(at('qty').replace(',', '.')) : at('qty') ? NaN : 1;
      const o = { row: head + 2 + i, name, q: Number.isFinite(n) && n >= 0 ? round3(n) : 1, text: Number.isFinite(n) && n >= 0 ? '' : at('qty') };
      ['cave', 'where', 'owner', 'cond', 'by', 'notes'].forEach(k => { o[k] = at(k); });
      ['first', 'changed', 'checked'].forEach(k => { o[k] = gearDay(raw(k)); });
      if (at('recent') && !recentIsOld(at('recent'))) o.recent = at('recent');
      const m = /^x:([a-z0-9,]*)$/.exec(at('id'));
      o.marks = m ? m[1].split(',').filter(Boolean) : [];
      lines.push(o);
    });
    return { head: head + 1, cols: col, lines };
  }
  /** The lines as FLEX names them: a name used on two lines says where each is, a count in words is part of the name. */
  function gearNames(lines) {
    const n = new Map();
    lines.forEach(l => n.set(invKey(l.name), (n.get(invKey(l.name)) || 0) + 1));
    const used = new Set();
    return lines.map(l => {
      let t = l.name + (l.text ? ` (${l.text})` : '');
      if (n.get(invKey(l.name)) > 1) {
        const k = ['where', 'owner', 'cond'].find(x => l[x] && !lines.some(o => o !== l && invKey(o.name) === invKey(l.name) && invKey(o[x]) === invKey(l[x])));
        t += ` (${k ? l[k] : 'line ' + l.row})`;
      }
      if (used.has(invKey(t))) t += ` (line ${l.row})`;
      used.add(invKey(t));
      return t;
    });
  }
  /**
   * One change of FLEX's log on a tab's lines, which are changed in place: { upto, was (the entry as the spreadsheet has it, null: none), now (null: taken out) }.
   * left adds, took subtracts, checked sets. Counted in the spreadsheet since: a left or took from before is in that count already. What FLEX can't be
   * sure of changes no count and goes in Notes as "check this". about: { cave, where, today } for a new line. → the lines touched (new ones have no row).
   */
  function gearStep(lines, todo, about) {
    const { was, now } = todo, E = now || was, out = new Set(), shown = gearNames(lines), who = E.by || E.who || 'someone', day = E.dk;
    const find = name => { const k = invKey(name), a = lines.filter((l, i) => shown[i] && invKey(shown[i]) === k); if (a.length === 1) return a[0]; const b = lines.filter(l => invKey(l.name) === k); return b.length > 1 ? b : b[0] || null; };
    const say = (l, t) => { const s = `check this: ${t} (${who}, ${day})`; if (!String(l.notes || '').includes(s)) { l.notes = [l.notes, s].filter(Boolean).join(' · '); out.add(l); } };
    const add = (name, q) => { const l = { row: 0, name, q, text: '', cave: about.cave || '', where: about.where || '', owner: '', cond: '', first: day, changed: day, checked: '', by: who, notes: '', recent: `${who}, ${about.today || day}`, marks: [], fresh: true }; lines.push(l); out.add(l); return l; };
    const set = (l, q) => { if (l.q !== q) { l.q = q; if (!(l.changed > day)) l.changed = day; } l.by = who; out.add(l); };
    const moves = new Map(), move = (e, k) => { if (e && (e.action === 'left' || e.action === 'took')) e.items.forEach(i => { const m = moves.get(invKey(i.name)) || { name: i.name, d: 0 }; m.d = round3(m.d + (e.action === 'left' ? k : -k) * i.qty); moves.set(invKey(i.name), m); }); };
    move(was, -1); move(now, 1);
    moves.forEach(({ name, d }) => {
      if (!d) return;
      const l = find(name), did = `${d > 0 ? 'left' : 'took'} ${Math.abs(d)}`;
      if (Array.isArray(l)) return say(l[0], did + ', there are ' + l.length + ' lines');
      if (!l) { if (d > 0) add(name, d); else say(add(name, 0), did + ', it was not listed'); return; }
      if (l.checked && dateKey(l.checked) > day) return;
      if (l.text) return say(l, did);
      const had = l.q;
      set(l, Math.max(0, round3(had + d)));
      if (had + d < 0) say(l, `${did}, ${had} ${had === 1 ? 'was' : 'were'} listed`);
    });
    if (now && now.action === 'checked') {
      const seen = new Set();
      const count = (l, q) => {
        if (l.text ? l.q !== q : (dateKey(l.checked) || '') > day || (dateKey(l.changed) || '') > day) { if (l.q !== q) say(l, `counted ${q}`); return; }
        set(l, q); l.checked = day;
      };
      now.items.forEach(i => {
        const l = find(i.name);
        if (Array.isArray(l)) { l.forEach(x => seen.add(x)); return say(l[0], `counted ${i.qty}, there are ${l.length} lines`); }
        if (l) { seen.add(l); return count(l, i.qty); }
        const n = add(i.name, i.qty); n.checked = day; seen.add(n);
      });
      if (now.all) lines.forEach(l => { if (!seen.has(l) && l.q) count(l, 0); });
    } else if (was && was.action === 'checked') { const l = was.items.length && find(was.items[0].name); if (l) say(Array.isArray(l) ? l[0] : l, 'a count was taken back'); }
    if (now && now.text && now.text !== (was && was.text) && now.items.length) {
      const l = [...out][0], t = now.text.replace(/\s+/g, ' ').slice(0, 300);
      if (l && !String(l.notes || '').includes(t)) l.notes = [l.notes, t].filter(Boolean).join(' · ');
    }
    return [...out];
  }
  /** What of an inventory's log is not in the spreadsheet yet, oldest first: [{ log, upto, was, now }]. sent: the record ids that are. */
  function gearTodos(I, sent) {
    const out = [];
    ((I && I.records) || new Map()).forEach(r => {
      // (a phone's copy of an entry the computer has anyway is not another one)
      const own = r.entries.some(e => e.source !== 'export' && e.prev === null), left = r.entries.filter(e => !sent.has(e.id) && !(e.source === 'export' && (own || I.fromSheet)));
      if (!left.length) return;
      const state = es => { if (!es.length) return null; const E = invLogOf(I.id, { id: r.id, entries: es }); return E.removed ? null : { action: E.action, items: E.items, all: E.all, text: E.text, by: E.by, who: E.created.who, dk: E.dk }; };
      const was = state(r.entries.filter(e => !left.includes(e))), now = state(r.entries), o = { log: r.id, upto: left.map(e => e.id), was, now, t: left[0].t };
      o.none = same(was, now) || ![was, now].some(e => e && e.action !== 'note');          // nothing for the spreadsheet: a note, photos
      out.push(o);
    });
    return out.sort((a, b) => { const x = (a.now || a.was || {}).dk || '', y = (b.now || b.was || {}).dk || ''; return x < y ? -1 : x > y ? 1 : a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
  }
  /**
   * An inventory of the spreadsheet as FLEX shows it: the tab's counts with FLEX's unsent entries on top, and FLEX's log.
   * tab: { gid, name, lines }; rec: its record here (or null); sent: the record ids already in these counts.
   */
  function gearRecord(rec, tab, sheet, sent, now) {
    const lines = clone(tab.lines), todo = rec ? gearTodos(rec, sent).filter(t => !t.none) : [];
    todo.forEach(t => gearStep(lines, t, {}));
    const names = gearNames(lines), I = rec ? Object.assign({}, rec) : invRecord({ id: gearInvId(sheet, tab.gid), entries: [], logs: new Map() });
    if (rec) Object.defineProperty(I, 'records', { value: rec.records });
    const items = lines.map((l, i) => ({ key: invKey(names[i]), name: names[i], qty: l.q, first: l.first || l.changed || l.checked, changed: l.changed, checked: l.checked, by: l.by || '', short: 0, where: l.where || '', info: [l.owner, l.cond, l.notes].filter(Boolean).join(' · ') }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    Object.assign(I, { name: tab.name, mode: 'log', deleted: false, orphan: false, conflicts: undefined, gear: { id: sheet, gid: tab.gid }, waiting: todo.length, contents: items.filter(c => c.qty > 0), gone: items.filter(c => c.qty <= 0),
      checked: items.reduce((m, c) => (c.checked > m ? c.checked : m), '') });
    return invMarkStale(I, now || Date.now(), INV.staleDays);
  }
  /** The same on a phone, from what a computer sent along (invPayload with gear). entries: the phone's own records are the ones it does not name. */
  function gearFromExport(rec, exp, now) {
    const rest = c => { const i = String(c.info || ''), w = String(c.where || ''); return !w ? i : i === w ? '' : i.startsWith(w + ' · ') ? i.slice(w.length + 3) : i; };      // (info has the place in it too, for an older app)
    const tab = { gid: exp.gear.gid, name: String(exp.name || ''), lines: (exp.contents || []).map((c, i) => ({ row: i + 1, name: c.name, q: c.qty, text: '', first: c.since || '', changed: c.changed || '', checked: c.checked || '', where: c.where || '', by: c.by || '', notes: rest(c), marks: [] })) };
    const sent = new Set(exp.gear.sent || []);
    if (rec) rec.records.forEach(r => r.entries.forEach(e => { if (e.dev === 'export') sent.add(e.id); }));
    const I = gearRecord(rec, tab, exp.gear.id, sent, now);
    if (exp.updated) I.sheetUpdated = exp.updated;                       // (its lines at 0 are not in the export)
    return I;
  }
  /** Is this inventory's main copy the project's Inventory spreadsheet? */
  const inGear = (S, I) => !!(I && I.gear && S && S.sheets && S.sheets.gear && I.gear.id === S.sheets.gear.id);
  /** Inventories kept in FLEX that could go in the spreadsheet: a dated log (a simple list has no counts). late: made since the project has its spreadsheet. */
  const gearCouldGo = I => !I.deleted && !!I.target && I.mode !== 'list' && !I.fromSheet;
  /** Those that go now: [inventory]. */
  function gearNew(S) {
    const sh = S.sheets.gear;
    return sh ? Object.values(S.inventories).filter(I => !inGear(S, I) && gearCouldGo(I) && !I.keep && (I.send || (String(I.created.t) >= String(sh.t) && !I.source))) : [];
  }

  // The body of the inv.set that turns inventory `cur` (null: a new one) into `next` ({ target, name, desc, mode, list },
  // any subset); null when nothing changes. The host adds `inv` (a new id for a new one) and records it.
  function invSetBody(cur, next) {
    const fields = {}, prev = {};
    ['name', 'desc', 'mode', 'list'].forEach(k => {
      if (next[k] == null) return;
      let v = String(next[k]);
      if (k === 'name') v = invName(v);
      else if (k === 'mode') v = v === 'list' ? 'list' : 'log';
      const was = cur ? String(cur[k] == null ? '' : cur[k]) : '';
      if (!cur || v !== was) { fields[k] = v; prev[k] = cur ? was : null; }
    });
    const body = { op: 'inv.set', fields };
    if (next.target && (!cur || cur.target !== String(next.target))) body.target = String(next.target);
    if (!cur) { body.prev = null; return body; }
    if (body.target) prev.target = cur.target;
    if (!Object.keys(fields).length && !body.target) return null;
    body.prev = prev;
    body.base = cur.heads.slice();
    return body;
  }
  // The body of an inv.log: a new entry of inventory `inv` (id), or with `cur` (an entry of the replayed log) its edit.
  // draft: { date, by, action, items, all, photos, text }; the date is today when none. null when an edit changes nothing.
  function invLogBody(inv, draft, cur) {
    const day = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const action = INV.actions.includes(draft.action) ? draft.action : 'note';
    const c = {
      date: dateKey(draft.date) ? invDate(draft.date) : day(new Date()), by: String(draft.by == null ? '' : draft.by).trim().slice(0, 80), action,
      items: invItems(draft.items), all: action === 'checked' && !!draft.all, photos: invPhotos(draft.photos), text: String(draft.text == null ? '' : draft.text).trim(),
    };
    if (action === 'note') c.items = [];
    if (!cur) return Object.assign({ op: 'inv.log', inv, log: uid(12), prev: null }, c);
    const was = {};
    INV_LOG_KEYS.forEach(k => { was[k] = clone(cur[k]); });
    was.by = cur.by; was.all = !!cur.all;
    if (same(was, c) && !cur.removed) return null;
    return Object.assign({ op: 'inv.log', inv, log: cur.id, prev: was, base: cur.heads.slice() }, c, cur.removed ? { removed: false } : {});
  }
  // The body that takes an entry out of the log (History can undo it); `cur`: the entry as replayed.
  function invLogRemoveBody(inv, cur) {
    const was = {};
    INV_LOG_KEYS.forEach(k => { was[k] = clone(cur[k]); });
    return { op: 'inv.log', inv, log: cur.id, removed: true, prev: was, base: cur.heads.slice() };
  }
  // The entry that undoes one of the inv.* entries (a body without id / dev / seq / t / who, like tripUndo), or null:
  // a new inventory is removed, an edit goes back, a removal is restored; a new log entry is taken out, an edit goes
  // back, a removed one comes back.
  function invUndo(e) {
    if (!e || e.proposed || !e.inv) return null;
    const out = { inv: e.inv, base: [e.id] };
    switch (e.op) {
      case 'inv.set': {
        if (e.prev === null) return Object.assign(out, { op: 'inv.del' });
        if (!e.prev || typeof e.prev !== 'object') return null;
        const back = {}, now = {};
        Object.keys(e.fields || {}).forEach(k => { back[k] = e.prev[k] == null ? '' : e.prev[k]; now[k] = e.fields[k]; });
        const o = Object.assign(out, { op: 'inv.set', fields: back, prev: now });
        if (e.target && e.prev.target) { o.target = e.prev.target; now.target = e.target; }
        return Object.keys(back).length || o.target ? o : null;
      }
      case 'inv.del': return Object.assign(out, { op: 'inv.restore' });
      case 'inv.restore': return Object.assign(out, { op: 'inv.del' });
      case 'inv.log': {
        const here = {};
        INV_LOG_KEYS.forEach(k => { if (e[k] !== undefined) here[k] = clone(e[k]); });
        if (e.prev === null) return Object.assign(out, { op: 'inv.log', log: e.log, removed: true, prev: here });
        if (!e.prev || typeof e.prev !== 'object') return null;
        return Object.assign(out, { op: 'inv.log', log: e.log }, clone(e.prev), { removed: false, prev: Object.assign(here, e.removed ? { removed: true } : {}) });
      }
      default: return null;
    }
  }
  // Take an inventory that came in an export (caves.json `inventories`: id, name, desc, mode, list, log) into a library that
  // does not have it yet: the inv.set (same id, so every device that adopts it makes the same record) and one inv.log per
  // exported entry (same log ids), as bodies for the host to record, oldest first. Records two devices both made from the
  // same export have equal values, so they merge into one inventory without a conflict. `target`: the place in this library
  // (the export's `target` names the writer's own cave key, so the host maps it to the project's cave).
  function invAdoptBodies(exp, target) {
    const out = [Object.assign({ op: 'inv.set', inv: String(exp.id), target: String(target), fields: { name: invName(exp.name), desc: String(exp.desc || ''), mode: exp.mode === 'list' ? 'list' : 'log', list: String(exp.list || '') }, prev: null, source: 'export' }, exp.gear ? { gear: { id: String(exp.gear.id), gid: exp.gear.gid } } : {}, exp.gear && exp.gear.auto ? { auto: true } : {}, exp.listBy && exp.listBy.t ? { listBy: { who: String(exp.listBy.who || ''), t: String(exp.listBy.t) } } : {})];
    (Array.isArray(exp.log) ? exp.log : []).forEach(e => {
      if (!e || !e.id) return;
      const action = INV.actions.includes(e.action) ? e.action : 'note';
      out.push({ op: 'inv.log', inv: String(exp.id), log: String(e.id), date: String(e.date || ''), by: String(e.by || ''), action, items: invItems(e.items), all: action === 'checked' && !!e.all,
        photos: invPhotos(e.photos), text: String(e.text || ''), prev: null });
    });
    return out;
  }
  // Inventories go where their place goes: with a cave that moves to another project (caveBundle), or with a surface
  // point that moves between a project and My data (the point has a new id there, so the target is rewritten).
  // `list`: replayed inventories of the source. The destination gets the same inventory id and the same log entry ids,
  // so moving again, or finishing a move that stopped halfway, adds nothing twice; what the destination already has is
  // left as it is (a removed copy there is restored first). Bodies without id / dev / seq / t / who, which the host adds.
  // Each entry keeps its writer in `by`. Photos are pages by content hash: the host copies the files (invPhotoBlobs).
  function invMoveEntries(list, destS, retarget) {
    const out = [];
    (list || []).forEach(I => {
      if (!I || !I.id) return;
      const d = destS && destS.inventories && destS.inventories[I.id], cur = d && d.target ? d : null;
      if (cur && cur.deleted) out.push({ op: 'inv.restore', inv: I.id, base: cur.heads.slice() });
      const set = invSetBody(cur, { target: retarget ? retarget(I.target) : I.target, name: I.name, desc: I.desc, mode: I.mode, list: I.list });
      if (set) out.push(Object.assign(set, { inv: I.id }, I.source ? { source: I.source } : {}, set.fields.list !== undefined && I.fieldBy && I.fieldBy.list ? { listBy: { who: I.fieldBy.list.who, t: I.fieldBy.list.t } } : {}));
      const have = new Set(cur ? cur.log.map(e => e.id) : []);
      (I.log || []).forEach(e => {
        if (!have.has(e.id)) out.push({ op: 'inv.log', inv: I.id, log: e.id, date: e.date, by: e.by || (e.created && e.created.who) || '', action: e.action, items: invItems(e.items),
          all: !!e.all, photos: invPhotos(e.photos), text: e.text || '', prev: null });
      });
    });
    return out;
  }
  // What the source records to let them go: each is removed (its history stays; History can undo it).
  function invMoveClear(list, S) {
    const out = [];
    (list || []).forEach(I => { const c = I && S && S.inventories && S.inventories[I.id]; if (c && !c.deleted) out.push({ op: 'inv.del', inv: I.id, base: c.heads.slice() }); });
    return out;
  }
  // The photo files of some inventories: [{ h, ext }], once each.
  function invPhotoBlobs(list) {
    const m = new Map();
    (list || []).forEach(I => ((I && I.photos) || []).forEach(p => m.set(p.h + '.' + p.ext, { h: p.h, ext: p.ext })));
    return [...m.values()];
  }
  // The chests at a surface point that moves between a project and My data (it has a new id there: `toId`):
  // { put: entries for the destination, clear: entries that let them go at the source, photos: [{ h, ext }] }.
  function featureInvMove(S, fromId, destS, toId) {
    const list = invsOn(S, T.feature(fromId)).filter(i => !i.fromSheet), target = T.feature(toId);
    return { put: invMoveEntries(list, destS, () => target), clear: invMoveClear(list, S), photos: invPhotoBlobs(list) };
  }

  // A one-line account of what is there ("Rope 50 m ×2, Stove"), for lists and markers.
  function invLine(I, max) {
    if (I.mode === 'list') return String(I.list || '').split('\n').map(s => s.trim()).filter(Boolean).join(', ');
    const q = c => (c.qty === 1 ? '' : ' ×' + c.qty);
    const all = I.contents.map(c => c.name + q(c));
    return max && all.length > max ? all.slice(0, max).join(', ') + ` +${all.length - max}` : all.join(', ');
  }
  // The inventory as the export carries it (caves.json `inventories`): the host adds where it is. gear: when the spreadsheet it is
  // kept in was read; its contents then are the counts, and `sent` the log's records those have in them already.
  function invPayload(I, gear) {
    const recs = gear && I.records ? [...I.records.values()].flatMap(r => r.entries.map(e => e.id)) : [];
    return Object.assign(gear ? { gear: { id: I.gear.id, gid: I.gear.gid, at: gear, auto: !I.byHand, sent: recs } } : {}, {
      id: I.id, target: I.target, name: I.name, desc: I.desc, mode: I.mode, list: I.list,
      contents: I.contents.map(c => ({ name: c.name, qty: c.qty, changed: c.changed, checked: c.checked, since: c.since, stale: !!c.stale, by: c.by || undefined, where: c.where || undefined, info: [c.where, c.info].filter(Boolean).join(' · ') || undefined })),      // since: counted, else first seen (a viewer works out `stale` on its own clock from it)
      checked: I.checked, stale: !!I.stale, updated: (gear && invUpdated(I)) || undefined,
      listBy: I.mode === 'list' && I.fieldBy && I.fieldBy.list && !I.fieldBy.list.unknown ? { who: I.fieldBy.list.who, t: I.fieldBy.list.t } : undefined,      // when the list was last edited
      log: I.log.map(e => {
        const o = { id: e.id, date: e.date, by: e.by || e.created.who || '', action: e.action, items: e.items.map(x => ({ name: x.name, qty: x.qty })), text: e.text };
        if (e.all) o.all = true;
        if (e.photos.length) o.photos = e.photos.map(p => ({ h: p.h, ext: p.ext }));
        return o;
      }),
    });
  }

  // ── Ridgewalking marks: what somebody found at a ridgewalking feature ─────
  // On the phone a feature of a "V2 - Ridgewalking" export (a pit, a crack, an opening the LiDAR saw) is marked
  // cave, pit, nothing or not reached. Features are worked out again at every export and their numbers change, so
  // A MARK BELONGS TO A PLACE: it keeps its own position and what was known about the feature then, and is tied
  // to a feature by nearness when it is shown (rmarkMatch), never by a feature id (kept as a hint only).
  //   rmark.set { mark, kind: 'cave' | 'pit' | 'nothing' | 'unreached', note, lon, lat, h,
  //               feat: { id, depth, returns, entrance: 'true' | 'guessed' | 'none', size: [dx, dy, dz] },
  //               removed, prev (what it was before: for undo; null = new), base }
  // Each field: the last writer in replay order, so changing a mark is a new record and the latest wins; every
  // record stays in `history` (who said what, when). `removed` takes the mark away, removed: false brings it back.
  // Two phones that mark the same feature without knowing of each other make two marks (two ids) a few metres
  // apart at most: both are kept, the later one speaks for the feature and the other shows in its history.
  const RMARK_KINDS = ['cave', 'pit', 'nothing', 'unreached'];
  const RMARK_LABELS = { cave: 'Cave', pit: 'Pit', nothing: 'Nothing', unreached: 'Not reached' };
  const RMARK_COLOURS = { cave: '#43c463', pit: '#3d8bff', nothing: '#9aa0a6', unreached: '#ffb020' };
  const RMARK_MATCH_M = 6;             // a mark speaks for the nearest feature whose anchor is within this (horizontal), or whose box it is in
  const RMARK_BOX_PAD_M = 2;           // … a feature's box counts this much wider
  const RMARK_UP_M = 25;               // … and never one this far above or below it (features stacked in a cliff)
  const rmarkKind = k => (RMARK_KINDS.includes(k) ? k : null);
  const rmNum = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  function rmarkFeat(f) {
    if (!f || typeof f !== 'object') return null;
    const o = {};
    if (f.id != null && f.id !== '') o.id = String(f.id).slice(0, 40);
    ['depth', 'returns'].forEach(k => { const v = rmNum(f[k]); if (v !== null && v >= 0) o[k] = k === 'returns' ? Math.round(v) : Math.round(v * 100) / 100; });
    if (['true', 'guessed', 'none'].includes(f.entrance)) o.entrance = f.entrance;
    if (Array.isArray(f.size) && f.size.length === 3 && f.size.every(v => rmNum(v) !== null)) o.size = f.size.map(v => Math.round(Number(v) * 10) / 10);
    return Object.keys(o).length ? o : null;
  }
  function applyRmark(S, e) {
    if (e.mark == null || e.mark === '') return;
    const id = String(e.mark);
    let m = S.rmarks[id];
    if (!m) {
      if (rmNum(e.lon) === null || rmNum(e.lat) === null) return;                 // a mark needs a place
      m = S.rmarks[id] = { id, kind: '', note: '', lon: 0, lat: 0, h: null, feat: null, removed: false, created: { t: e.t, who: e.who }, history: [], heads: [] };
    }
    if (e.kind != null && rmarkKind(e.kind)) m.kind = e.kind;                     // (a kind this reader does not know leaves the mark as it was)
    if (e.note != null) m.note = String(e.note).slice(0, 2000);
    if (rmNum(e.lon) !== null && rmNum(e.lat) !== null && Math.abs(Number(e.lat)) <= 90 && Math.abs(Number(e.lon)) <= 180) { m.lon = Number(e.lon); m.lat = Number(e.lat); }
    if (e.h !== undefined) m.h = rmNum(e.h);
    if (e.feat !== undefined) m.feat = rmarkFeat(e.feat);
    if (e.removed != null) m.removed = !!e.removed;
    m.history.push({ id: e.id, t: e.t, who: e.who, kind: e.kind != null ? String(e.kind) : undefined, note: e.note != null ? String(e.note) : undefined, removed: e.removed != null ? !!e.removed : undefined });
    m.updated = { t: e.t, who: e.who };
    m.heads = [e.id];                  // a change names the record it was made on (`base`), so it is replayed after it whatever the clocks say
  }
  // Live marks (placed, with a kind, not removed), the latest change first.
  const liveRmarks = S => Object.values((S && S.rmarks) || {}).filter(m => !m.removed && m.kind)
    .sort((a, b) => String(b.updated.t).localeCompare(String(a.updated.t)) || a.id.localeCompare(b.id));
  // Metres between two lon/lat places (flat-earth at their latitude: good to a centimetre over a few hundred metres).
  function rmarkMetres(a, b) {
    const k = Math.PI / 180, R = 6371008.8, la = (Number(a.lat) + Number(b.lat)) / 2 * k;
    return Math.hypot((Number(b.lon) - Number(a.lon)) * k * Math.cos(la) * R, (Number(b.lat) - Number(a.lat)) * k * R);
  }
  // The body of the rmark.set that turns mark `cur` (null: a new one at next.lon / lat / h) into `next`
  // ({ kind, note, lon, lat, h, feat, removed }: only what is given changes), or null when nothing would change.
  function rmarkBody(cur, next) {
    next = next || {};
    const body = { op: 'rmark.set', mark: cur ? cur.id : (next.id != null && next.id !== '' ? String(next.id) : uid(12)) }, was = {};
    if (!cur) {
      if (!rmarkKind(next.kind) || rmNum(next.lon) === null || rmNum(next.lat) === null) return null;
      Object.assign(body, { kind: next.kind, note: String(next.note || '').trim(), lon: Math.round(Number(next.lon) * 1e7) / 1e7, lat: Math.round(Number(next.lat) * 1e7) / 1e7 });
      if (rmNum(next.h) !== null) body.h = Math.round(Number(next.h) * 100) / 100;
      const f = rmarkFeat(next.feat); if (f) body.feat = f;
      body.prev = null;
      return body;
    }
    if (next.kind != null && rmarkKind(next.kind) && next.kind !== cur.kind) { body.kind = next.kind; was.kind = cur.kind; }
    if (next.note != null && String(next.note).trim() !== cur.note) { body.note = String(next.note).trim(); was.note = cur.note; }
    if (next.removed != null && !!next.removed !== !!cur.removed) { body.removed = !!next.removed; was.removed = !!cur.removed; }
    if (next.feat !== undefined) { const f = rmarkFeat(next.feat); if (JSON.stringify(f) !== JSON.stringify(cur.feat)) { body.feat = f; was.feat = clone(cur.feat); } }
    if (rmNum(next.lon) !== null && rmNum(next.lat) !== null && (Math.abs(next.lon - cur.lon) > 1e-8 || Math.abs(next.lat - cur.lat) > 1e-8)) {
      body.lon = Math.round(Number(next.lon) * 1e7) / 1e7; body.lat = Math.round(Number(next.lat) * 1e7) / 1e7; was.lon = cur.lon; was.lat = cur.lat;
      if (rmNum(next.h) !== null) { body.h = Math.round(Number(next.h) * 100) / 100; was.h = cur.h; }
    }
    if (!Object.keys(was).length) return null;
    body.prev = was;
    if (cur.heads && cur.heads.length) body.base = cur.heads.slice();
    return body;
  }
  // The entry that undoes an rmark.set (a body, like tripUndo), or null.
  function rmarkUndo(e) {
    if (!e || e.op !== 'rmark.set' || e.prev === undefined) return null;
    const out = { op: 'rmark.set', mark: e.mark, base: [e.id] };
    if (e.prev === null) return Object.assign(out, { removed: true, prev: { removed: false } });
    const now = {};
    Object.keys(e.prev).forEach(k => { out[k] = clone(e.prev[k]); now[k] = e[k] === undefined ? null : clone(e[k]); });
    out.prev = now;
    return out;
  }
  // The change log's wording for an rmark.set (the phone's log and the desktop's History say the same).
  function rmarkDescribe(e) {
    if (e.removed === true) return 'Mark on a ridgewalking feature removed';
    if (e.removed === false && !e.kind) return 'Mark on a ridgewalking feature put back';
    const k = e.kind ? (RMARK_LABELS[e.kind] || e.kind) : null, note = e.note ? ' \u2014 \u201c' + String(e.note).slice(0, 60) + '\u201d' : '';
    if (e.prev === null) return 'Ridgewalking feature marked: ' + (k || '?') + note;
    return 'Ridgewalking mark ' + (k ? 'changed to ' + k : 'note changed') + note;
  }
  /**
   * Which mark speaks for which feature. marks: [{ id, lon, lat, h?, updated: { t } … }] (liveRmarks, or an export's);
   * features: [{ id, lon, lat, h?, box?: [west m, south m, east m, north m] round its anchor … }].
   * A mark goes to the NEAREST feature whose anchor is within o.match metres (RMARK_MATCH_M) of it, or inside whose box
   * (+ o.pad) it lies, and not more than o.up metres above or below it when both heights are known. A feature takes
   * the latest of its marks (by updated.t, then id); its other marks are `also`. A mark no feature takes is `alone`:
   * still shown, at its own place.
   * → { byFeature: { <feature id>: { mark, also: [marks], d (metres) } }, alone: [marks], ofMark: { <mark id>: <feature id> } }
   */
  function rmarkMatch(marks, features, o) {
    o = o || {};
    const match = o.match != null ? o.match : RMARK_MATCH_M, pad = o.pad != null ? o.pad : RMARK_BOX_PAD_M, up = o.up != null ? o.up : RMARK_UP_M;
    const k = Math.PI / 180, R = 6371008.8;
    const feats = (features || []).filter(f => f && rmNum(f.lon) !== null && rmNum(f.lat) !== null);
    // features in cells of about 30 m, so a mark looks at the few around it, not at all of them
    const lat0 = feats.length ? Number(feats[0].lat) : 0, mx = k * R * Math.cos(lat0 * k), my = k * R, CELL = 30;
    const cells = new Map(), key = (i, j) => i + ':' + j;
    feats.forEach(f => {
      f._x = Number(f.lon) * mx; f._y = Number(f.lat) * my;
      const b = Array.isArray(f.box) && f.box.length === 4 ? f.box : [0, 0, 0, 0];
      for (let i = Math.floor((f._x + b[0] - pad - match) / CELL); i <= Math.floor((f._x + b[2] + pad + match) / CELL); i++)
        for (let j = Math.floor((f._y + b[1] - pad - match) / CELL); j <= Math.floor((f._y + b[3] + pad + match) / CELL); j++) {
          const c = cells.get(key(i, j)); if (c) c.push(f); else cells.set(key(i, j), [f]);
        }
    });
    const out = { byFeature: {}, alone: [], ofMark: {} };
    const later = (a, b) => { const c = String((a.updated && a.updated.t) || '').localeCompare(String((b.updated && b.updated.t) || '')); return c !== 0 ? c > 0 : String(a.id) > String(b.id); };
    (marks || []).forEach(m => {
      if (!m || rmNum(m.lon) === null || rmNum(m.lat) === null) return;
      const x = Number(m.lon) * mx, y = Number(m.lat) * my;
      let best = null, bd = Infinity;
      (cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL))) || []).forEach(f => {
        if (rmNum(m.h) !== null && rmNum(f.h) !== null && Math.abs(m.h - f.h) > up) return;
        const d = Math.hypot(x - f._x, y - f._y), b = Array.isArray(f.box) && f.box.length === 4 ? f.box : null;
        const inBox = !!b && x - f._x >= b[0] - pad && x - f._x <= b[2] + pad && y - f._y >= b[1] - pad && y - f._y <= b[3] + pad;
        if ((d <= match || inBox) && d < bd) { bd = d; best = f; }
      });
      if (!best) { out.alone.push(m); return; }
      out.ofMark[m.id] = best.id;
      const cur = out.byFeature[best.id];
      if (!cur) out.byFeature[best.id] = { mark: m, also: [], d: bd };
      else if (later(m, cur.mark)) { cur.also.push(cur.mark); cur.mark = m; cur.d = bd; }
      else cur.also.push(m);
    });
    feats.forEach(f => { delete f._x; delete f._y; });
    return out;
  }
  // The mark a new mark at this place would change: the latest of the live marks within `within` metres (RMARK_MATCH_M), or null.
  function rmarkNear(marks, place, within) {
    const w = within != null ? within : RMARK_MATCH_M;
    let best = null;
    (marks || []).forEach(m => { if (rmarkMetres(m, place) <= w && (!best || String((m.updated && m.updated.t) || '') > String((best.updated && best.updated.t) || ''))) best = m; });
    return best;
  }
  // The marks as an export carries them (ridge_marks.json): the live ones inside a lon/lat box [w, s, e, n] (and a
  // polygon ring [[lon, lat], …] when given), each with who and when and how often it was changed.
  function rmarksPayload(S, bbox, ring) {
    const inRing = (lon, lat) => { if (!ring || ring.length < 3) return true; let ins = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j];
        if ((a[1] > lat) !== (b[1] > lat) && lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; }
      return ins; };
    return liveRmarks(S).filter(m => (!bbox || (m.lon >= bbox[0] && m.lon <= bbox[2] && m.lat >= bbox[1] && m.lat <= bbox[3])) && inRing(m.lon, m.lat))
      .map(m => { const o = { id: m.id, kind: m.kind, note: m.note, lon: m.lon, lat: m.lat, who: m.updated.who || '', t: m.updated.t || '', changes: m.history.length };
        if (m.h !== null) o.h = m.h; if (m.feat) o.feat = clone(m.feat); return o; });
  }
  // An export's mark as the viewer and the matcher read it (the same shape as a replayed one), or null.
  function rmarkFromExport(x) {
    if (!x || x.id == null || !rmarkKind(x.kind) || rmNum(x.lon) === null || rmNum(x.lat) === null) return null;
    return { id: String(x.id), kind: x.kind, note: String(x.note || ''), lon: Number(x.lon), lat: Number(x.lat), h: rmNum(x.h), feat: rmarkFeat(x.feat), removed: false,
             created: { t: String(x.t || ''), who: String(x.who || '') }, updated: { t: String(x.t || ''), who: String(x.who || '') }, history: [], heads: [], exported: true };
  }

  // ── Entrances: a station people go in at ──────────────────────────────────
  // Marked by a person on a station's card, never guessed. How many trips went through a passage is counted from them
  // (passage-trips.js).
  //   entrance.set { entrance: 'station:<cid>:<name>', on: true | false, prev: true | false | null (never marked), base }
  // The last writer in replay order. on: false also takes away a mark that came with an export.
  function applyEntrance(S, e) {
    const p = parseTarget(e.entrance);
    if (!p || p.kind !== 'station' || !p.cave || !p.name || typeof e.on !== 'boolean') return;
    const id = String(e.entrance), x = S.entrances[id] || (S.entrances[id] = { id, cave: p.cave, station: p.name, on: false, history: [] });
    x.on = e.on; x.history.push(e.id); x.heads = [e.id]; x.updated = { t: e.t, who: e.who };
  }
  /** The marks of one cave: Map(station name → true, or false where one was taken away). */
  const entranceMarks = (S, cid) => new Map(Object.values((S && S.entrances) || {}).filter(x => x.cave === cid).map(x => [x.station, x.on]));
  /** The body of the entrance.set that marks a station, or takes its mark away. */
  function entranceBody(S, target, on) {
    const cur = S && S.entrances && S.entrances[target];
    return Object.assign({ entrance: target, on: !!on, prev: cur ? cur.on : null }, cur ? { base: cur.heads.slice() } : {});
  }
  const entranceUndo = e => ({ op: 'entrance.set', entrance: e.entrance, on: !e.on, prev: e.on, base: [e.id] });

  return {
    entranceMarks, entranceBody, entranceUndo,
    RMARK_KINDS, RMARK_LABELS, RMARK_COLOURS, RMARK_MATCH_M, RMARK_BOX_PAD_M, RMARK_UP_M, liveRmarks, rmarkBody, rmarkUndo, rmarkMatch, rmarkNear, rmarkMetres, rmarksPayload, rmarkFromExport, rmarkDescribe,   // ridgewalking marks (the section above)
    INV, invKey, invQty, invItems, invPhotos, invName, invDate, invAge, invMark, replayInventories, liveInventories, invsOn, invSetBody, invLogBody, invLogRemoveBody, invUndo, invAdoptBodies, invMoveEntries, invMoveClear, invPhotoBlobs, featureInvMove, invLine, invItemUpdated, invUpdated, invPayload,   // inventories (the section above)
    GEAR_COLS, GEAR_MARKS, gearInvId, gearMark, readGearTab, gearNames, gearStep, gearTodos, gearRecord, gearFromExport, gearCouldGo, gearNew, inGear,
    FORMAT, FT, DOCS, projScope, scopeProject, sha256, uid, clone, nowIso, same, cmp, sortEntries, surveyCode,
    T, parseTarget, sameLeads, areaHas, DOC_KINDS, DOC_KIND_LABELS, docMedia, dateKey, resolveProposals, reviewQueue, causalOrder, LEAD, LEAD_FIELDS, RIG_FIELDS, LISTS, movedTo, FILE_LIST, readFileSheet, cavesIn, placesIn, fileWords, fileType, sameFile, inFolder, cellList, readCaveSheet, namedCaves, fileOutbox, suggestFile, ropeLine, byDrop, liveRigs, rigState, rigLook, surveyPath, ropeCurve, ROPE_GLSL, drawRigIcon, readLeadSheet, readRigSheet, readSheet, leadSheetCell, sheetIdCell, recentIsOld, sameValue, sheetFields, sheetOutbox, couldGo, leadLists, statusLabel, leadActive, heads,
    replayProject, replayDocs, caveForName, liveCaves, notesOn, leadsOn,
    docInProject, docInbox, docsOf, docsForStation, docsForTarget, pageFor,
    pageZoom, pageKeepIn, DOC_GROUPS, docGroup, docGroupOf, pageGroup, groupDocs, groupLabel, scanStatus, scanPagesOf, SCAN_STATES, SCANFIX_FIELDS, scanFixesOf, suggestKind, exifCamera, docTargets, hasPageTags, docsFor, pagesCovering, areaSpan, normalizeSpec, specTarget, areaStations, areaIndex, areaTouches,
    segmentsOf, segmentIndex, segmentsAt, scanCover, scanShots, proposalTarget, segmentStates, liveCavefiles, liveLayers, areaLabelsOf, areaLabelId, areaLabelState, areaLabelUndo, areaLabelsOnMap, areaLabelDescribe,
    tripState, tripEdit, tripUndo, tripsOf, tripsFor, tripGroups, tripMoves, tripDays, fullDay, TRIP_NONE,
    snapshotTime, entriesAt, replayProjectAt, replayDocsAt, changeDays, caveBundle, moveRenames, caveMoveEntries, caveMoveClear, moveRecord, movesOf,
    liveFeatures, liveGroups, groupPath, PROCESS_GROUP_KIND, PROCESS_GROUP_NAME, processGroup, processAreas, areaRing, areaRingKey, processAreaState, presetClean, PROCESS_PRESETS, livePresets, featuresGeoJSON, featuresKML, featuresGPX, flexTag, makeFlexTag,
    selectForSync, syncManifest, newEntries,
    parseNum, shotFlags, shotReading, computeSurvey, stationLruds, nextStationName, fmtDecl, parseDecl, fixLegacy, suggestCaves,
    liveSystems, systemsOf, systemTotals, fileGroups, planMulti, systemUndo, multiUndo, entrancesOf, entranceFit,
  };
});
