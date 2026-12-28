// mbtiles_api.js: an MBTiles file put into a project folder, described, and served tile by tile; both ways of reading SQLite
// (node:sqlite where this Node has it, the Python helper always). The files are made here with python3's sqlite3; made-up tiles
// around -100.25, 45.5.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawnSync } = require('child_process');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) { pass++; console.log('ok   ' + l); } else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 400) : '')); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mbt-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 7)]);
// z 10: x 226, y (XYZ) 365 is at about -100.25, 45.5. MBTiles rows count from the south: row = 1023 - 365 = 658.
function make(name, { meta = {}, tiles = [], noTiles = false }) {
  const f = path.join(tmp, name);
  const py = `
import sqlite3, sys, json, base64
spec = json.loads(sys.stdin.read()); c = sqlite3.connect(spec['f'])
c.execute('CREATE TABLE metadata (name text, value text)')
for k, v in spec['meta'].items(): c.execute('INSERT INTO metadata VALUES (?, ?)', (k, v))
if not spec['noTiles']:
    c.execute('CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob)')
    for z, x, r, d in spec['tiles']: c.execute('INSERT INTO tiles VALUES (?, ?, ?, ?)', (z, x, r, base64.b64decode(d)))
c.commit(); c.close()`;
  const r = spawnSync('python3', ['-c', py], { input: JSON.stringify({ f, meta, noTiles, tiles: tiles.map(t => [t[0], t[1], t[2], t[3].toString('base64')]) }) });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return f;
}
const full = make('full.mbtiles', { meta: { name: 'Made-up quad', format: 'png', bounds: '-100.5,45.25,-100.0,45.75', minzoom: '9', maxzoom: '10' }, tiles: [[10, 226, 658, PNG], [9, 113, 329, PNG]] });
const bare = make('bare.mbtiles', { tiles: [[10, 226, 658, JPG], [10, 227, 657, JPG], [8, 56, 164, JPG]] });
const vector = make('vector.mbtiles', { meta: { format: 'pbf' }, tiles: [[10, 226, 658, Buffer.from([0x1f, 0x8b, 8, 0, 0, 0])]] });
const empty = make('empty.mbtiles', { noTiles: true });
const notDb = path.join(tmp, 'text.mbtiles'); fs.writeFileSync(notDb, 'hello '.repeat(100));

const projDir = path.join(tmp, 'Project A'), mineDir = path.join(tmp, 'mine');
fs.mkdirSync(projDir); fs.mkdirSync(mineDir);
const library = { projDir: id => (id === 'pA' ? projDir : null), safeName: require('../library').safeName, madeDir: require('../library').madeDir, findMade: require('../library').findMade };

async function run(via) {
  if (via === 'python') process.env.FLEX_MBTILES_VIA = 'python'; else delete process.env.FLEX_MBTILES_VIA;
  delete require.cache[require.resolve('../mbtiles_api')];
  const api = require('../mbtiles_api')({ library, mineDir, python: 'python3' });
  if (via === 'node' && !api.native) { console.log('skip node:sqlite (this Node has none)'); return; }
  ok(via + ': reads SQLite the expected way', api.native === (via === 'node'));
  const srv = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); api.handle(req, res, decodeURIComponent(u.pathname).slice('/api/mbtiles/'.length), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port + '/api/mbtiles/';
  const put = async (file, qs) => { const r = await fetch(base + 'put?' + qs, { method: 'POST', body: fs.readFileSync(file) }); return { status: r.status, j: await r.json() }; };
  const get = async p => { const r = await fetch(base + p); return { status: r.status, type: r.headers.get('content-type'), b: Buffer.from(await r.arrayBuffer()) }; };

  let r = await put(full, 'project=pA&name=' + encodeURIComponent('Quad 50% (north).mbtiles'));
  ok(via + ': put into the project', r.status === 200 && r.j.ok && r.j.scope === 'pA' && r.j.file === 'Quad 50% (north)', r);
  ok(via + ': the file is in .flex/made/Maps, no .part left', fs.existsSync(path.join(projDir, '.flex', 'made', 'Maps', 'Quad 50% (north).mbtiles')) && !fs.readdirSync(path.join(projDir, '.flex', 'made', 'Maps')).some(n => /\.part$/.test(n)));
  ok(via + ': its own description is used', r.j.name === 'Made-up quad' && r.j.format === 'png' && r.j.minZoom === 9 && r.j.maxZoom === 10 && JSON.stringify(r.j.bounds) === '[-100.5,45.25,-100,45.75]', r.j);
  const enc = encodeURIComponent('Quad 50% (north)');
  let t = await get('t/pA/' + enc + '/10/226/365');
  ok(via + ': a tile, y from the top', t.status === 200 && t.type === 'image/png' && t.b.equals(PNG), { s: t.status, type: t.type, n: t.b.length });
  t = await get('t/pA/' + enc + '/10/226/365.png');
  ok(via + ': an extension on y is fine', t.b.equals(PNG));
  t = await get('t/pA/' + enc + '/10/226/658');
  ok(via + ': a tile the file lacks is a clear picture', t.status === 200 && t.type === 'image/png' && !t.b.equals(PNG) && t.b[0] === 0x89);
  t = await get('t/pA/' + enc + '/10/5000/1');
  ok(via + ': a tile number off the map is refused', t.status === 404);
  t = await get('t/pA/' + encodeURIComponent('../../x') + '/10/226/365');
  ok(via + ': a name that leaves the folder is refused', t.status === 404);
  t = await get('t/nobody/' + enc + '/10/226/365');
  ok(via + ': an unknown project is refused', t.status === 404);
  t = await get('info/pA/' + enc);
  ok(via + ': info for a file already there', t.status === 200 && JSON.parse(t.b).maxZoom === 10);
  t = await get('info/pA/Gone');
  ok(via + ': info for a missing file says so', t.status === 404 && JSON.parse(t.b).ok === false);

  r = await put(bare, 'name=bare.mbtiles');
  ok(via + ': no project open goes to My data', r.j.ok && r.j.scope === 'mine' && fs.existsSync(path.join(mineDir, 'maps', 'bare.mbtiles')), r);
  ok(via + ': zooms and format read from the tiles', r.j.minZoom === 8 && r.j.maxZoom === 10 && r.j.format === 'jpg' && r.j.name === 'bare', r.j);
  const b = r.j.bounds;
  ok(via + ': bounds worked out from the tiles', b && Math.abs(b[0] - (226 / 1024 * 360 - 180)) < 1e-6 && Math.abs(b[2] - (228 / 1024 * 360 - 180)) < 1e-6 && b[1] < 45.5 && b[3] > 45.5 && b[3] - b[1] < 0.6, b);
  t = await get('t/mine/bare/10/227/366');
  ok(via + ': jpg tile with its type', t.type === 'image/jpeg' && t.b.equals(JPG));
  r = await put(bare, 'project=nofolder&name=again');
  ok(via + ': a project without a folder keeps it in My data', r.j.ok && r.j.scope === 'mine' && r.j.file === 'again', r.j);
  r = await put(full, 'name=bare.mbtiles');
  t = await get('t/mine/bare/10/226/365');
  ok(via + ': the same name added again replaces the file', r.j.ok && r.j.format === 'png' && t.b.equals(PNG), r.j);

  r = await put(vector, 'name=vector');
  ok(via + ': vector tiles are refused, nothing kept', r.status === 400 && /vector/.test(r.j.error) && !fs.existsSync(path.join(mineDir, 'maps', 'vector.mbtiles')) && !fs.existsSync(path.join(mineDir, 'maps', 'vector.mbtiles.part')), r);
  r = await put(empty, 'name=empty');
  ok(via + ': a database without tiles is refused', r.status === 400 && /not an MBTiles/.test(r.j.error), r);
  r = await put(notDb, 'name=text');
  ok(via + ': a file that is not SQLite is refused', r.status === 400 && /not an MBTiles/.test(r.j.error) && !fs.existsSync(path.join(mineDir, 'maps', 'text.mbtiles')), r);
  api.stop(); await new Promise(r => srv.close(r));
  fs.rmSync(path.join(projDir, '.flex', 'made'), { recursive: true, force: true }); fs.rmSync(path.join(mineDir, 'maps'), { recursive: true, force: true });
}
(async () => {
  await run('node'); await run('python');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
