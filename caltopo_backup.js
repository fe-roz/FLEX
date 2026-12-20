// caltopo_backup.js — an automatic, versioned backup of a project's CalTopo maps, in the project itself.
//
// Drive keeps old versions of an ordinary file only for 30 days or 100 versions, so a map that changes often loses its
// history fast; dated snapshots in the folder last as long as the folder. Run by a worker (worker.js) about every hour,
// so it happens while nobody has FLEX open; it only reads CalTopo (a READ key is enough) and needs the key on the
// worker. The key never goes into the project.
//
//   <project>/FLEX/CalTopo backup/<map id>/latest.json        the whole map as CalTopo returns it (markers, lines, areas,
//                                                             folders, with descriptions, colours, symbols, who and when)
//   <project>/FLEX/CalTopo backup/<map id>/latest.kml         the same as KML, for CalTopo and Google Earth
//   <project>/FLEX/CalTopo backup/<map id>/changes.jsonl      one line per change: { at, what: added|changed|removed, fid, title }
//   <project>/FLEX/CalTopo backup/<map id>/snapshots/<YYYY-MM-DD>.json   the last copy of each day the map changed
//
// Nothing is written when the map has not changed. Only the worker writes these files (one writer per file, as
// everywhere in a shared project). Restoring (compare a snapshot with the map now, pick items, send them through
// the usual Send to CalTopo review) comes later; nothing is ever written to CalTopo from here.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^[A-Za-z0-9]{1,40}$/;
const feats = r => (r && r.state && Array.isArray(r.state.features) ? r.state.features : []);
const titleOf = f => (f && f.properties && (f.properties.title || f.properties.class)) || '';
const sig = f => JSON.stringify([f.geometry || null, f.properties || {}]);

function diff(a, b) {
  const A = new Map(feats(a).map(f => [String(f.id), f])), B = new Map(feats(b).map(f => [String(f.id), f])), out = [];
  B.forEach((f, id) => { const o = A.get(id); if (!o) out.push({ what: 'added', fid: id, title: titleOf(f) }); else if (sig(o) !== sig(f)) out.push({ what: 'changed', fid: id, title: titleOf(f) }); });
  A.forEach((f, id) => { if (!B.has(id)) out.push({ what: 'removed', fid: id, title: titleOf(f) }); });
  return out;
}
/** What the map holds, independent of when it was pulled (CalTopo's own timestamp on the answer is left out). */
const contentKey = r => crypto.createHash('sha256').update(JSON.stringify(feats(r).map(f => [String(f.id), sig(f)]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)))).digest('hex');

const escX = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const coord = p => (Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]) ? `${+p[0]},${+p[1]}${Number.isFinite(+p[2]) && p[2] != null ? ',' + (+p[2]) : ''}` : null);
const coords = a => (Array.isArray(a) ? a.map(coord).filter(Boolean).join(' ') : '');
function geomKml(g) {
  if (!g) return '';
  switch (g.type) {
    case 'Point': { const c = coord(g.coordinates); return c ? `<Point><coordinates>${c}</coordinates></Point>` : ''; }
    case 'LineString': return `<LineString><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
    case 'Polygon': return `<Polygon>${(g.coordinates || []).map((r, i) => `<${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}><LinearRing><coordinates>${coords(r)}</coordinates></LinearRing></${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}>`).join('')}</Polygon>`;
    case 'MultiPoint': return `<MultiGeometry>${(g.coordinates || []).map(c => geomKml({ type: 'Point', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiLineString': return `<MultiGeometry>${(g.coordinates || []).map(c => geomKml({ type: 'LineString', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiPolygon': return `<MultiGeometry>${(g.coordinates || []).map(c => geomKml({ type: 'Polygon', coordinates: c })).join('')}</MultiGeometry>`;
    case 'GeometryCollection': return `<MultiGeometry>${(g.geometries || []).map(geomKml).join('')}</MultiGeometry>`;
    default: return '';
  }
}
/** The map as KML: one folder per CalTopo folder (by folderId), the rest at the top. */
function toKml(result, name) {
  const all = feats(result), folders = all.filter(f => f.properties && f.properties.class === 'Folder');
  const pm = f => {
    const g = geomKml(f.geometry); if (!g) return '';
    const p = f.properties || {};
    return `<Placemark><name>${escX(p.title || '')}</name>${p.description ? `<description>${escX(p.description)}</description>` : ''}${g}</Placemark>`;
  };
  const inFolder = new Map(folders.map(f => [String(f.id), []])), top = [];
  all.filter(f => !(f.properties && f.properties.class === 'Folder')).forEach(f => { const k = f.properties && f.properties.folderId != null ? String(f.properties.folderId) : ''; (inFolder.get(k) || top).push(f); });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${escX(name || 'CalTopo map')}</name>\n`
    + folders.map(fo => `<Folder><name>${escX((fo.properties || {}).title || 'Folder')}</name>\n${inFolder.get(String(fo.id)).map(pm).filter(Boolean).join('\n')}\n</Folder>`).join('\n')
    + '\n' + top.map(pm).filter(Boolean).join('\n') + '\n</Document></kml>\n';
}

function writeAtomic(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = path.join(path.dirname(f), '.' + path.basename(f) + '.' + process.pid + '.part');
  fs.writeFileSync(t, data); fs.renameSync(t, f);
}
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const day = ms => new Date(ms).toISOString().slice(0, 10);

/**
 * One map into the project's backup folder. result: the map as CalTopo returned it. → { changed, changes, dir, snapshot }
 * (changed: false = the map is as last backed up, nothing written).
 */
function backupMap(projectDir, mapId, result, { name = '', now = Date.now() } = {}) {
  if (!ID_RE.test(String(mapId || ''))) throw new Error('bad map id');
  const dir = path.join(projectDir, 'FLEX', 'CalTopo backup', String(mapId));
  const latestF = path.join(dir, 'latest.json'), old = readJson(latestF);
  const key = contentKey(result);
  if (old && old.flexBackup && old.flexBackup.key === key) return { changed: false, changes: [], dir };
  const changes = old ? diff(old, result) : feats(result).map(f => ({ what: 'added', fid: String(f.id), title: titleOf(f) }));
  const doc = Object.assign({}, result, { flexBackup: { map: String(mapId), name: String(name || ''), at: new Date(now).toISOString(), key, features: feats(result).length } });
  const text = JSON.stringify(doc);
  writeAtomic(latestF, text);
  writeAtomic(path.join(dir, 'latest.kml'), toKml(result, name || mapId));
  writeAtomic(path.join(dir, 'snapshots', day(now) + '.json'), text);          // the last copy of the day stays
  if (changes.length) {
    fs.mkdirSync(dir, { recursive: true });
    const at = new Date(now).toISOString();
    fs.appendFileSync(path.join(dir, 'changes.jsonl'), changes.map(c => JSON.stringify(Object.assign({ at, first: !old || undefined }, c))).join('\n') + '\n');
  }
  return { changed: true, changes, dir, snapshot: path.join(dir, 'snapshots', day(now) + '.json') };
}

/** Every CalTopo map of a project: maps = [{ id, name }], pull(id) → CalTopo's answer. → [{ id, ok, changed, changes, error }] */
async function backupProject(projectDir, maps, pull, opts = {}) {
  const out = [];
  for (const m of maps) {
    try {
      const r = backupMap(projectDir, m.id, await pull(m.id), { name: m.name, now: opts.now ? opts.now() : Date.now() });
      out.push({ id: m.id, ok: true, changed: r.changed, changes: r.changes.length });
    } catch (e) { out.push({ id: m.id, ok: false, error: String(e && e.message || e).slice(0, 200), offline: !!(e && e.offline) }); }
  }
  return out;
}

module.exports = { backupMap, backupProject, toKml, diff, contentKey };
