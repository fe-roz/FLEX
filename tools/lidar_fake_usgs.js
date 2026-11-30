// lidar_fake_usgs.js — a made-up USGS for the Local LiDAR tests (lidar_local.py, lidar_local_api.js, the kit): one small
// HTTP server that answers like the three things lidar_local.py talks to, with the field names the real ones use and
// example names only.
//
//   /index/query                      the elevation index (ArcGIS REST query): features[].attributes, resultOffset paging
//   /tnm/products                     The National Map products: { total, items[] } with max / offset paging
//   /files/Projects/<p>/<w>/LAZ/<f>   the LAZ files (HEAD, Range), /files/Projects/<p>/<w>/0_file_download_links.txt
//   /_ctl                             GET = { hits, config }, POST { ... } = change the behaviour (see CONFIG below)
//
// Node:  const fake = await require('./lidar_fake_usgs').start();  fake.url, fake.config, fake.hits, fake.close()
// CLI:   node tools/lidar_fake_usgs.js   prints {"port": n} and serves until killed (the Python test drives it by /_ctl).
'use strict';
const http = require('http');

/** A file that passes for LAZ: a LAS 1.2 header (point format 1, compressed bit set), a laszip record that says
 *  "chunked", and the position of the chunk table (the last 8 bytes) at the start of the point data. */
function fakeLaz(points, bytes) {
  const HEAD = 227, VLR = 54 + 34, off = HEAD + VLR;
  bytes = Math.max(bytes | 0, off + 16);
  const b = Buffer.alloc(bytes);
  for (let i = off; i < bytes; i++) b[i] = (i * 31 + points) & 255;
  b.write('LASF', 0, 'latin1'); b[24] = 1; b[25] = 2;
  b.writeUInt16LE(HEAD, 94); b.writeUInt32LE(off, 96); b.writeUInt32LE(1, 100);
  b[104] = 1 | 0x80; b.writeUInt16LE(28, 105); b.writeUInt32LE(points >>> 0, 107);
  b.write('laszip encoded', HEAD + 2, 'latin1'); b.writeUInt16LE(22204, HEAD + 18); b.writeUInt16LE(34, HEAD + 20);
  b.writeUInt16LE(2, HEAD + 54);                                   // compressor: point-wise, chunked
  b.writeBigInt64LE(BigInt(bytes - 8), off);
  return b;
}

const O = [-100.5678, 45.1234];
/** The made-up scene: two projects with tiles (one of them an older project under /legacy/) and one known only by its file list. */
function scene() {
  const t = (project, dir, workunit, name, dx, dy, bytes, points, listed) => ({ project, dir, workunit, name, bytes, points, listed: listed || bytes,
    box: [O[0] + dx * 0.01, O[1] + dy * 0.01, O[0] + (dx + 1) * 0.01, O[1] + (dy + 1) * 0.01] });
  return {
    units: [
      { project: 'XX_Example_2020', workunit: 'XX_Example_A_2020', dir: 'XX_Example_2020/XX_Example_A_2020', ql: 'QL 2', collect_start: Date.UTC(2020, 4, 1), horiz_crs: '26913' },
      { project: 'XX_Old_2006_Legacy_Data', workunit: 'XX_Old_2006', dir: 'legacy/XX_Old_2006', ql: 'Other', collect_start: Date.UTC(2006, 3, 4), horiz_crs: '26913' },
      { project: 'XX_Other_2015', workunit: 'XX_Other_B_2015', dir: 'XX_Other_2015/XX_Other_B_2015', ql: 'QL 1', collect_start: Date.UTC(2015, 8, 9), horiz_crs: '26913' },
    ],
    tiles: [
      t('XX_Example_2020', 'XX_Example_2020/XX_Example_A_2020', 'XX_Example_A_2020', 'USGS_LPC_XX_Example_2020_a1.laz', 0, 0, 300000, 5000),
      t('XX_Example_2020', 'XX_Example_2020/XX_Example_A_2020', 'XX_Example_A_2020', 'USGS_LPC_XX_Example_2020_a2.laz', 1, 0, 200000, 4000),
      t('XX_Example_2020', 'XX_Example_2020/XX_Example_A_2020', 'XX_Example_A_2020', 'USGS_LPC_XX_Example_2020_a3.laz', 0, 1, 250000, 4500),
      t('XX_Example_2020', 'XX_Example_2020/XX_Example_A_2020', 'XX_Example_A_2020', 'USGS_LPC_XX_Example_2020_a4.laz', 1, 1, 150000, 3000),
      t('legacy', 'legacy/XX_Old_2006', 'XX_Old_2006', 'USGS_LPC_XX_Old_2006_000001.laz', 0, 0, 120000, 2000, 400000),      // listed larger than it is
      t('legacy', 'legacy/XX_Old_2006', 'XX_Old_2006', 'USGS_LPC_XX_Old_2006_000002.laz', 1, 0, 100000, 1500, 350000),
    ],
    manifest: { 'XX_Other_2015/XX_Other_B_2015': ['w1.laz', 'w2.laz', 'w3.laz'].map(n => ({ name: 'USGS_LPC_XX_Other_2015_' + n, bytes: 90000, points: 1000 })) },
  };
}

function start(opts) {
  opts = opts || {};
  const S = scene();
  // CONFIG: failIndex / failTnm = answer 503 that many times first; indexDown / tnmDown = always 503; tooFast { name: n } =
  // 429 with an HTML page n times; cut { name: bytes } = the first GET stops after that many bytes; slow { name: ms } =
  // a pause between 16 KB pieces; junk { name: true } = always an HTML page with status 200; noRange = ignore Range.
  const config = Object.assign({ failIndex: 0, failTnm: 0, indexDown: false, tnmDown: false, tooFast: {}, cut: {}, slow: {}, junk: {}, noRange: false }, opts.config || {});
  const hits = { index: 0, tnm: 0, head: {}, get: {}, range: {}, manifest: 0 };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname), base = 'http://127.0.0.1:' + srv.address().port;
    const json = (d, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (p === '/_ctl') {
      if (req.method === 'POST') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { Object.assign(config, JSON.parse(b || '{}')); } catch (_) {} json({ ok: true }); }); return; }
      return json({ hits, config });
    }
    if (p === '/index/query') {
      hits.index++;
      if (config.indexDown || config.failIndex-- > 0) return json({ message: 'busy' }, 503);
      if (u.searchParams.get('f') !== 'json' || !u.searchParams.get('geometry')) return json({ error: { code: 400, message: 'Invalid query' } });
      const off = +u.searchParams.get('resultOffset') || 0, n = Math.min(+u.searchParams.get('resultRecordCount') || 1000, config.indexPage || 1000);
      const feats = S.units.slice(off, off + n).map((x, i) => ({ attributes: { OBJECTID: off + i + 1, workunit: x.workunit, workunit_id: 100 + i, project: x.project, project_id: 200 + i,
        collect_start: x.collect_start, collect_end: x.collect_start, ql: x.ql, spec: 'USGS Lidar Base Specification 1.2', horiz_crs: x.horiz_crs, vert_crs: '5703',
        lpc_pub_date: x.collect_start, lpc_link: base + '/files/Projects/' + x.dir, metadata_link: '' } }));
      const d = { displayFieldName: 'workunit', fields: [], features: feats };
      if (off + n < S.units.length) d.exceededTransferLimit = true;
      return json(d);
    }
    if (p === '/tnm/products') {
      hits.tnm++;
      if (config.tnmDown || config.failTnm-- > 0) return json({ message: 'busy' }, 503);
      let box = null;
      const poly = u.searchParams.get('polygon'), bb = u.searchParams.get('bbox');
      if (poly) { const pts = poly.split(',').map(s => s.trim().split(/\s+/).map(Number)); box = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))]; }
      else if (bb) box = bb.split(',').map(Number);
      const ds = u.searchParams.get('datasets') === 'Lidar Point Cloud (LPC)';
      const all = !ds || !box ? [] : S.tiles.filter(t => !(t.box[2] < box[0] || t.box[0] > box[2] || t.box[3] < box[1] || t.box[1] > box[3]));
      const off = +u.searchParams.get('offset') || 0, max = +u.searchParams.get('max') || 10;
      const items = all.slice(off, off + max).map(t => { const url = base + '/files/Projects/' + t.dir + '/LAZ/' + t.name; return {
        title: 'USGS Lidar Point Cloud ' + t.workunit + ' ' + t.name.replace(/\.laz$/, '').slice(-6), sourceId: 'x', sourceName: 'ScienceBase', metaUrl: '', publicationDate: '2021-02-03',
        sizeInBytes: t.listed, extent: 'Varies', format: 'LAZ', downloadURL: url, downloadLazURL: url, urls: { LAZ: url }, datasets: [],
        boundingBox: { minX: t.box[0], maxX: t.box[2], minY: t.box[1], maxY: t.box[3] }, bestFitIndex: 0 }; });
      return json({ total: all.length, items, errors: [], messages: ['Retrieved ' + all.length + ' item(s)'], sciencebaseQuery: '', filteredOut: 0 });
    }
    let m = /^\/files\/Projects\/(.+)\/0_file_download_links\.txt$/.exec(p);
    if (m) {
      hits.manifest++;
      const list = S.manifest[m[1]];
      if (!list) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(list.map(f => base + '/files/Projects/' + m[1] + '/LAZ/' + f.name).join('\n') + '\n');
    }
    m = /^\/files\/Projects\/(.+)\/LAZ\/([^/]+)$/.exec(p);
    if (m) {
      const t = S.tiles.find(x => x.dir === m[1] && x.name === m[2]) || (S.manifest[m[1]] || []).find(x => x.name === m[2]);
      if (!t) { res.writeHead(404); return res.end('Not found'); }
      const name = t.name, body = fakeLaz(t.points, t.bytes);
      if (req.method === 'HEAD') { hits.head[name] = (hits.head[name] || 0) + 1; res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Accept-Ranges': 'bytes' }); return res.end(); }
      hits.get[name] = (hits.get[name] || 0) + 1;
      if (config.tooFast[name] > 0) { config.tooFast[name]--; res.writeHead(429, { 'Content-Type': 'text/html', 'Retry-After': '0' }); return res.end('<!DOCTYPE html><html><head><meta http-equiv="refresh" content="1"></head><body>wait</body></html>'); }
      if (config.junk[name]) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!DOCTYPE html><html><body>not the file</body></html>'); }
      let from = 0;
      const r = /^bytes=(\d+)-$/.exec(req.headers.range || '');
      if (r && !config.noRange && +r[1] < body.length) { from = +r[1]; hits.range[name] = (hits.range[name] || 0) + 1; }
      res.writeHead(from ? 206 : 200, Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': body.length - from, 'Accept-Ranges': 'bytes' },
        from ? { 'Content-Range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}));
      if (config.cut[name] > 0) { const n = config.cut[name]; delete config.cut[name]; res.write(body.subarray(from, from + n), () => res.destroy()); return; }
      const ms = config.slow[name];
      if (!ms) return res.end(body.subarray(from));
      let i = from;
      const step = () => { if (res.destroyed) return; if (i >= body.length) return res.end(); res.write(body.subarray(i, i + 16384)); i += 16384; setTimeout(step, ms); };
      return step();
    }
    res.writeHead(404); res.end('Not found');
  });
  return new Promise(ok => srv.listen(opts.port || 0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + srv.address().port;
    ok({ port: srv.address().port, url, indexUrl: url + '/index/query', tnmUrl: url + '/tnm/products', config, hits, scene: S, origin: O.slice(),
      close: () => new Promise(r => { srv.close(() => r()); if (srv.closeAllConnections) srv.closeAllConnections(); }) });
  }));
}

module.exports = { start, fakeLaz, scene, origin: O };
if (require.main === module) start({ port: +process.argv[2] || 0 }).then(f => { process.stdout.write(JSON.stringify({ port: f.port }) + '\n'); });
