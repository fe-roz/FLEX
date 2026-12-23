// lead_reviews.js — the server side of Review leads (client/src/modules/lead-review.js; rules: lead_review_core.js).
//
// A lead file opened for review is kept in FLEX's own folder, user_files/lead-reviews/<id>/ (private, not in the repo):
//   source.<ext>     the file as it was opened (geojson, kml, kmz, csv)
//   leads.json       its leads, with heights read from the LiDAR when the file had none
//   log.jsonl        one line for each answer, added at once: { t, by, lead, review }; nothing is ever taken out of it
//   review.geojson   leads and answers together, written again shortly after each answer (for other programs to read)
// and user_files/lead-reviews/words.json: the kinds as the person has worded them.
// <id> comes from the file's name and its places, so opening the same file again goes on where it was left.
//
//   GET  list                     [{ id, name, file, n, looked, t }], the last used first
//   GET  open?id=                 { id, name, file, format, datum, leads, reviews, kinds }
//   POST start?name=              body: { file, format, name, datum, leads, reviews } → the same as open
//   POST source?id=&ext=          body: the file's bytes          GET source?id= → them
//   POST review?id=               { lead, change: { kind?, setting?, sure?, comment? }, by } → { review }
//   POST height?id=               { lead, ground, feature, depth, from }
//   GET / POST kinds              { kinds }
// Nothing here goes online.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./lead_review_core.js');

const ID_RE = /^[a-z0-9-]{1,80}$/, EXTS = ['geojson', 'kml', 'kmz', 'csv'], MAX = 256 * 1024 * 1024, WRITE_MS = 400;

module.exports = function leadReviews({ root }) {
  const open = new Map();                                 // id → { meta, reviews, timer }
  const dir = id => path.join(root, id);
  const json = (res, d, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(d)); };
  function body(req) {
    return new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > MAX) { no(new Error('the file is too large')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
  }
  /** Written beside, then moved into place: a stop half way leaves the old file. */
  function write(file, data) { const t = file + '.tmp'; fs.writeFileSync(t, data); fs.renameSync(t, file); }
  const lines = f => { let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch (_) {} return t.split('\n').map(l => { try { return l ? JSON.parse(l) : null; } catch (_) { return null; } }).filter(Boolean); };
  const kindsFile = () => path.join(root, 'words.json');
  function kinds() { let s = null; try { s = JSON.parse(fs.readFileSync(kindsFile(), 'utf8')).kinds; } catch (_) {} return C.kindsWith(s); }

  function load(id) {
    if (!ID_RE.test(String(id || ''))) throw new Error('no such review');
    let R = open.get(id);
    if (!R) {
      let meta; try { meta = JSON.parse(fs.readFileSync(path.join(dir(id), 'leads.json'), 'utf8')); } catch (_) { throw new Error('no such review'); }
      R = { meta, reviews: C.replay(meta.reviews, lines(path.join(dir(id), 'log.jsonl'))), timer: null, keys: new Map(meta.leads.map(l => [l.key, l])) };
      open.set(id, R);
    }
    return R;
  }
  const view = (id, R) => ({ id, name: R.meta.name, file: R.meta.file, format: R.meta.format, datum: R.meta.datum, leads: R.meta.leads, reviews: R.reviews, kinds: kinds() });
  function writeOut(id) {
    const R = open.get(id); if (!R) return;
    clearTimeout(R.timer); R.timer = null;
    write(path.join(dir(id), 'review.geojson'), C.toGeoJSON(R.meta.leads, R.reviews, { name: R.meta.name, file: R.meta.file, vertical_datum: R.meta.datum || '', kinds: kinds() }));
  }
  function soon(id) { const R = open.get(id); if (R && !R.timer) R.timer = setTimeout(() => { try { writeOut(id); } catch (e) { console.warn('[lead reviews]', e.message); } }, WRITE_MS); }
  function log(id, e) {
    const f = path.join(dir(id), 'log.jsonl');
    let nl = ''; try { const s = fs.statSync(f).size; if (s) { const h = fs.openSync(f, 'r'), b = Buffer.alloc(1); fs.readSync(h, b, 0, 1, s - 1); fs.closeSync(h); if (b[0] !== 10) nl = '\n'; } } catch (_) {}    // a line cut short by a crash: do not write onto it
    fs.appendFileSync(f, nl + JSON.stringify(e) + '\n');
  }

  function start(o) {
    if (!o || !Array.isArray(o.leads) || !o.leads.length) throw new Error('no leads in the file');
    const file = String(o.file || 'leads').replace(/^.*[\\/]/, '').slice(0, 200);
    const slug = file.replace(/\.[a-z0-9]{1,8}$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'leads';
    const h = crypto.createHash('sha256'); o.leads.forEach(l => h.update(`${l.key}|${(+l.lon).toFixed(6)}|${(+l.lat).toFixed(6)}\n`));
    const id = slug + '-' + h.digest('hex').slice(0, 10);
    let old = null; try { old = load(id); } catch (_) {}
    const reviews = {};
    // What the file says already, unless FLEX has a later answer for that lead (dates compare as text: both are UTC).
    const fromFile = o.reviews || {};
    Object.keys(fromFile).forEach(k => { const r = C.cleanReview(fromFile[k]); if (r && C.looked(r)) reviews[k] = r; });
    if (old) {
      const now = new Date().toISOString();
      const said = new Set(lines(path.join(dir(id), 'log.jsonl')).map(l => l.lead));                  // answers taken back here count as FLEX's word too
      Object.keys(reviews).forEach(k => {
        const mine = old.reviews[k], theirs = reviews[k];
        if (said.has(k) && !mine) return;
        if (mine && !(/^\d{4}-/.test(theirs.at) && theirs.at > mine.at)) return;
        old.reviews[k] = theirs; log(id, { t: now, by: 'the opened file', lead: k, review: theirs });
      });
      // A newer edition of the same leads (guesses or heights added since): its fields, and a height read here where it has none.
      const was = old.keys;
      o.leads.forEach(l => { const w = was.get(l.key); if (w && w.elevFrom && l.feature == null && l.ground == null) { l.feature = w.feature; l.ground = w.ground; l.depth = w.depth; l.elevFrom = w.elevFrom; } });
      old.meta = Object.assign({}, old.meta, { leads: o.leads, name: o.name || old.meta.name, datum: o.datum || old.meta.datum, format: o.format, file });
      old.keys = new Map(o.leads.map(l => [l.key, l]));
      write(path.join(dir(id), 'leads.json'), JSON.stringify(old.meta));
    } else {
      fs.mkdirSync(dir(id), { recursive: true });
      const meta = { version: 1, file, name: String(o.name || slug).slice(0, 120), format: o.format, datum: String(o.datum || ''), started: new Date().toISOString(), leads: o.leads, reviews };
      write(path.join(dir(id), 'leads.json'), JSON.stringify(meta));
    }
    const R = load(id);
    writeOut(id);
    return view(id, R);
  }

  function list() {
    let ds = []; try { ds = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name); } catch (_) {}
    const out = [];
    ds.forEach(id => { try {
      const R = load(id); let t = 0; ['log.jsonl', 'leads.json'].forEach(f => { try { t = Math.max(t, fs.statSync(path.join(dir(id), f)).mtimeMs); } catch (_) {} });
      out.push({ id, name: R.meta.name, file: R.meta.file, n: R.meta.leads.length, looked: C.counts(R.meta.leads, R.reviews).looked, t });
    } catch (_) {} });
    return out.sort((a, b) => b.t - a.t);
  }

  async function handle(req, res, rest, q) {
    q = q || {};
    try {
      const get = req.method === 'GET', post = req.method === 'POST';
      if (get && rest === 'list') return json(res, { reviews: list() });
      if (get && rest === 'kinds') return json(res, { kinds: kinds() });
      if (get && rest === 'open') return json(res, view(q.id, load(q.id)));
      if (get && rest === 'source') {
        load(q.id);
        const ext = EXTS.find(e => fs.existsSync(path.join(dir(q.id), 'source.' + e))); if (!ext) return json(res, { error: 'the opened file was not kept' }, 404);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Lead-Ext': ext });
        return res.end(fs.readFileSync(path.join(dir(q.id), 'source.' + ext)));
      }
      if (!post) return json(res, { error: 'not found' }, 404);
      if (rest === 'source') {
        load(q.id); if (!EXTS.includes(q.ext)) throw new Error('not a lead file');
        const b = await body(req);
        EXTS.forEach(e => { if (e !== q.ext) try { fs.unlinkSync(path.join(dir(q.id), 'source.' + e)); } catch (_) {} });
        write(path.join(dir(q.id), 'source.' + q.ext), b);
        return json(res, { ok: true });
      }
      const o = JSON.parse((await body(req)).toString('utf8') || '{}');
      if (rest === 'start') return json(res, start(o));
      if (rest === 'kinds') { const k = C.kindsWith(o.kinds); fs.mkdirSync(root, { recursive: true }); write(kindsFile(), JSON.stringify({ kinds: k }, null, 1)); open.forEach((_, id) => soon(id)); return json(res, { kinds: k }); }
      const R = load(q.id), l = R.keys.get(o.lead);
      if (!l) throw new Error('no such lead');
      if (rest === 'review') {
        const t = new Date().toISOString(), by = String(o.by || '').slice(0, 80), r = C.mergeReview(R.reviews[o.lead], o.change || {}, by, t);
        log(q.id, { t, by, lead: o.lead, review: r });                       // on disk before the page is told it is saved
        if (r) R.reviews[o.lead] = r; else delete R.reviews[o.lead];
        soon(q.id);
        return json(res, { ok: true, review: r });
      }
      if (rest === 'height') {
        const n = v => (typeof v === 'number' && isFinite(v) ? v : null);
        if ((l.feature != null || l.ground != null) && !l.elevFrom) throw new Error('the file has its own height for this lead');
        l.ground = n(o.ground); l.feature = n(o.feature); l.depth = n(o.depth); l.elevFrom = String(o.from || 'the loaded LiDAR').slice(0, 240);
        write(path.join(dir(q.id), 'leads.json'), JSON.stringify(R.meta)); soon(q.id);
        return json(res, { ok: true });
      }
      return json(res, { error: 'not found' }, 404);
    } catch (e) { return json(res, { error: e.message || String(e) }, 400); }
  }
  return { handle, start, load, list, writeOut, flush: () => open.forEach((R, id) => { if (R.timer) writeOut(id); }) };
};
