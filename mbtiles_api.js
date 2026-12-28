// mbtiles_api.js — MBTiles map files as layers (/api/mbtiles/*): the server half of Add layer › Map file… for a .mbtiles file
// (client/src/modules/custom-layers.js addMbtiles). An MBTiles file is one SQLite file of map tiles, often hundreds of MB, so it is
// not read into the browser and not kept as a library blob: it is copied once into the open project's folder (.flex/made/Maps/<name>.mbtiles, or FLEX/Maps/: library.madeDir;
// My data's maps/ folder with no project open) and its tiles are read from there one at a time.
//
//   POST /api/mbtiles/put?project=<pid>&name=<file name>   body: the file   → { ok, scope, file, name, format, bounds, minZoom, maxZoom }
//   GET  /api/mbtiles/info/<scope>/<file>                  → the same, for a file already there ({ ok: false } when it is gone)
//   GET  /api/mbtiles/t/<scope>/<file>/<z>/<x>/<y>         one tile, y counted from the top (XYZ); a tile the file does not have is a
//                                                          clear 1×1 picture, so a map with holes draws quietly
//   scope = a project id, or "mine" (My data). file = the name without ".mbtiles".
//
// Only picture tiles (png, jpg, webp) are served; a file of vector tiles (pbf) is refused at put. Nothing here goes online.
// SQLite is read with Node's own node:sqlite where this Node has it, otherwise through one long-lived Python helper (sqlite3 is
// part of Python). FLEX_MBTILES_VIA=python forces the helper (the tests use it to cover both).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_BYTES = 16 * 1024 * 1048576;          // one map file
const MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const CLEAR_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const MERC_LAT = 85.05112878;

const HELPER = `
import sys, json, sqlite3, base64
dbs = {}
def db(f):
    if f not in dbs:
        dbs[f] = sqlite3.connect('file:' + f.replace('?', '%3f').replace('#', '%23') + '?mode=ro', uri=True)
    return dbs[f]
for line in sys.stdin:
    try:
        q = json.loads(line); out = {'id': q['id']}
        if q['op'] == 'close':
            c = dbs.pop(q['file'], None)
            if c: c.close()
        elif q['op'] == 'tile':
            r = db(q['file']).execute('SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?', (q['z'], q['x'], q['y'])).fetchone()
            out['data'] = base64.b64encode(bytes(r[0])).decode() if r and r[0] is not None else None
        elif q['op'] == 'all':
            out['rows'] = [[(base64.b64encode(bytes(v)).decode() if isinstance(v, (bytes, memoryview)) else v) for v in r] for r in db(q['file']).execute(q['sql']).fetchall()]
    except Exception as e:
        out = {'id': q.get('id') if isinstance(q, dict) else None, 'error': str(e)}
    sys.stdout.write(json.dumps(out) + '\\n'); sys.stdout.flush()
`;

module.exports = function ({ library, mineDir, python }) {
  // ── SQLite, one of two ways ────────────────────────────────────────────────
  let native = null;
  if (process.env.FLEX_MBTILES_VIA !== 'python') { try { native = require('node:sqlite').DatabaseSync; } catch (_) { native = null; } }
  const open = new Map();        // file → DatabaseSync
  function ndb(file) {
    let d = open.get(file);
    if (!d) {
      d = new native(file, { readOnly: true }); open.set(file, d);
      if (open.size > 12) { const [k, old] = open.entries().next().value; try { old.close(); } catch (_) {} open.delete(k); }
    }
    return d;
  }
  let helper = null, seq = 0, buf = '';
  const waiting = new Map();
  function ask(q) {
    return new Promise((resolve, reject) => {
      if (!helper) {
        const tries = [python, 'python3', 'python'].filter(Boolean);
        const start = i => {
          const p = spawn(tries[i], ['-u', '-c', HELPER], { stdio: ['pipe', 'pipe', 'ignore'] });
          p.on('error', () => { if (helper === p) { helper = null; if (i + 1 < tries.length) { start(i + 1); for (const w of waiting.values()) helper.stdin.write(w.line); } else { for (const w of waiting.values()) w.reject(new Error('no way to read SQLite here (needs Node 22.13 or Python)')); waiting.clear(); } } });
          p.on('exit', () => { if (helper === p) { helper = null; for (const w of waiting.values()) w.reject(new Error('the map file reader stopped')); waiting.clear(); } });
          p.stdout.setEncoding('utf8');
          p.stdout.on('data', s => {
            buf += s; let k;
            while ((k = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, k); buf = buf.slice(k + 1);
              let m; try { m = JSON.parse(line); } catch (_) { continue; }
              const w = waiting.get(m.id); if (!w) continue; waiting.delete(m.id);
              if (m.error) w.reject(new Error(m.error)); else w.resolve(m);
            }
          });
          p.stdin.on('error', () => {});
          helper = p;
        };
        start(0);
      }
      const id = ++seq, line = JSON.stringify(Object.assign({ id }, q)) + '\n';
      waiting.set(id, { resolve, reject, line });
      helper.stdin.write(line);
    });
  }
  async function rows(file, sql) {
    if (native) return ndb(file).prepare(sql).all().map(r => Object.values(r));
    return (await ask({ op: 'all', file, sql })).rows;
  }
  async function tile(file, z, x, row) {
    if (native) {
      const r = ndb(file).prepare('SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?').get(z, x, row);
      return r && r.tile_data ? Buffer.from(r.tile_data) : null;
    }
    const m = await ask({ op: 'tile', file, z, x, y: row });
    return m.data ? Buffer.from(m.data, 'base64') : null;
  }
  async function closeFile(file) {
    if (native) { const d = open.get(file); if (d) { try { d.close(); } catch (_) {} open.delete(file); } }
    else if (helper) await ask({ op: 'close', file }).catch(() => {});
  }
  function stop() { for (const d of open.values()) { try { d.close(); } catch (_) {} } open.clear(); if (helper) { const p = helper; helper = null; try { p.stdin.end(); p.kill(); } catch (_) {} } }

  // ── Where the files are ────────────────────────────────────────────────────
  /** The folder for a scope's map files, or null. A project without a folder of its own keeps them in My data. */
  function mapsDir(scope) {
    if (scope === 'mine') return path.join(mineDir, 'maps');
    if (!ID_RE.test(scope || '')) return null;
    const pd = library.projDir(scope);
    return pd ? library.madeDir(pd, 'Maps') : null;
  }
  function fileOf(scope, name) {
    const dir = mapsDir(scope); if (!dir || !name) return null;
    const n = library.safeName(name); if (n !== name) return null;      // only names put() made
    return (scope !== 'mine' && library.findMade(library.projDir(scope), 'Maps', n + '.mbtiles')) || path.join(dir, n + '.mbtiles');
  }
  const typeOf = b => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg'
    : b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);

  /** What the file says about itself, and what its tiles say where it does not. Throws on a file FLEX cannot draw. */
  async function describe(file) {
    const meta = {};
    try { for (const [k, v] of await rows(file, 'SELECT name, value FROM metadata')) meta[String(k).toLowerCase()] = v == null ? '' : String(v); } catch (_) {}
    let lo = parseInt(meta.minzoom, 10), hi = parseInt(meta.maxzoom, 10);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      const [[a, b]] = await rows(file, 'SELECT MIN(zoom_level), MAX(zoom_level) FROM tiles');
      if (a == null) throw new Error('the file has no tiles in it');
      lo = +a; hi = +b;
    }
    let format = String(meta.format || '').toLowerCase();
    const [first] = await rows(file, 'SELECT tile_data FROM tiles WHERE zoom_level=' + (hi | 0) + ' LIMIT 1');
    const sample = first && first[0] != null ? (Buffer.isBuffer(first[0]) || first[0] instanceof Uint8Array ? Buffer.from(first[0]) : Buffer.from(String(first[0]), 'base64')) : null;
    const seen = sample ? typeOf(sample) : null;
    if (format === 'pbf' || format === 'mvt' || (sample && !seen)) throw new Error('this file holds vector tiles (shapes, not pictures); FLEX draws MBTiles of picture tiles (png, jpg, webp)');
    if (seen) format = seen.slice(6).replace('jpeg', 'jpg');
    let bounds = String(meta.bounds || '').split(',').map(Number);
    if (bounds.length !== 4 || !bounds.every(Number.isFinite) || !(bounds[0] < bounds[2]) || !(bounds[1] < bounds[3])) {
      const [[x0, x1, r0, r1]] = await rows(file, 'SELECT MIN(tile_column), MAX(tile_column), MIN(tile_row), MAX(tile_row) FROM tiles WHERE zoom_level=' + (hi | 0));
      const n = 2 ** hi, lon = x => x / n * 360 - 180, lat = r => Math.atan(Math.sinh(Math.PI * (2 * r / n - 1))) * 180 / Math.PI;   // rows count from the south (TMS)
      bounds = [lon(+x0), lat(+r0), lon(+x1 + 1), lat(+r1 + 1)];
    }
    bounds = [Math.max(-180, bounds[0]), Math.max(-MERC_LAT, bounds[1]), Math.min(180, bounds[2]), Math.min(MERC_LAT, bounds[3])].map(v => +v.toFixed(7));
    return { name: meta.name || '', format, bounds, minZoom: Math.max(0, lo), maxZoom: Math.min(24, hi) };
  }

  // ── Requests ───────────────────────────────────────────────────────────────
  const json = (res, o, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  function receive(req, part) {
    return new Promise((resolve, reject) => {
      const out = fs.createWriteStream(part); let n = 0, done = false;
      const fail = e => { if (done) return; done = true; out.destroy(); fs.rm(part, { force: true }, () => {}); reject(e); };
      req.on('data', c => { n += c.length; if (n > MAX_BYTES) { req.destroy(); fail(new Error('the file is larger than FLEX takes (16 GB)')); } });
      req.on('error', fail); req.on('aborted', () => fail(new Error('the upload stopped')));
      out.on('error', fail);
      out.on('finish', () => { if (!done) { done = true; resolve(n); } });
      req.pipe(out);
    });
  }
  async function put(req, res, q) {
    let scope = q.project && ID_RE.test(String(q.project)) && library.projDir(String(q.project)) ? String(q.project) : 'mine';
    const dir = mapsDir(scope);
    const name = library.safeName(String(q.name || 'Map').replace(/\.mbtiles$/i, ''));
    const file = path.join(dir, name + '.mbtiles'), part = file + '.part';
    if (library.guardWrite) library.guardWrite(dir);   // never into a look-only folder
    fs.mkdirSync(dir, { recursive: true });
    const bytes = await receive(req, part);
    try {
      const fd = fs.openSync(part, 'r'), head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
      if (bytes < 100 || !head.equals(MAGIC)) throw new Error('this is not an MBTiles file');
      const d = await describe(part); await closeFile(part);
      await closeFile(file);                                   // the same map added again replaces its file
      fs.renameSync(part, file);
      json(res, Object.assign({ ok: true, scope, file: name, bytes }, d, { name: d.name || name }));
    } catch (e) {
      await closeFile(part); fs.rmSync(part, { force: true });
      json(res, { ok: false, error: String(e.message || e).replace(/^no such table.*$/, 'this is not an MBTiles file (it has no tiles table)') }, 400);
    }
  }
  async function handle(req, res, rest, q) {
    try {
      if (req.method === 'POST' && rest === 'put') return await put(req, res, q || {});
      const parts = rest.split('/');                    // (server.js has decoded the path already)
      if (req.method === 'GET' && parts[0] === 'info' && parts.length === 3) {
        const f = fileOf(parts[1], parts[2]);
        if (!f || !fs.existsSync(f)) return json(res, { ok: false, error: 'the map file is not on this computer' }, 404);
        return json(res, Object.assign({ ok: true, scope: parts[1], file: parts[2] }, await describe(f)));
      }
      if (req.method === 'GET' && parts[0] === 't' && parts.length === 6) {
        const f = fileOf(parts[1], parts[2]), z = +parts[3], x = +parts[4], y = +String(parts[5]).replace(/\.\w+$/, '');
        if (!f || ![z, x, y].every(Number.isInteger) || z < 0 || z > 24 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return json(res, { ok: false, error: 'not found' }, 404);
        if (!fs.existsSync(f)) return json(res, { ok: false, error: 'the map file is not on this computer' }, 404);
        const b = await tile(f, z, x, 2 ** z - 1 - y), type = b && typeOf(b);
        res.writeHead(200, { 'Content-Type': type || 'image/png', 'Cache-Control': 'private, max-age=3600', 'Access-Control-Allow-Origin': '*' });
        return res.end(type ? b : CLEAR_PNG);
      }
      json(res, { ok: false, error: 'not found' }, 404);
    } catch (e) { if (!res.headersSent) json(res, { ok: false, error: String(e.message || e) }, 500); else res.end(); }
  }
  return { handle, describe, mapsDir, stop, native: !!native };
};
