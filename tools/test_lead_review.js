// Review leads: the rules (lead_review_core.js) and the server side (lead_reviews.js).
// Made-up leads at made-up places.
//
//   node tools/test_lead_review.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { Readable } = require('stream');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'lead_review_core.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 900) : '')); } };
const T1 = '2026-01-02T03:04:05.000Z';

const geo = JSON.stringify({ type: 'FeatureCollection', flex_leads: { version: 1, name: 'Sample round', vertical_datum: 'NAVD88 (EPSG:5703)' }, other: { kept: true }, features: [
  { type: 'Feature', id: 'tile-b1', geometry: { type: 'Point', coordinates: [20.001, 10.001] }, properties: { id: 'tile-b1', name: 'C001', group: 'C group 01, 2 leads', rank: 1, score: 0.91, was: 'B007', detector: 'cliff group', why: '3 low noise returns', ground_elev_m: 512.5, feature_elev_m: 506.25, guess: 'horizontal_entrance', guess_sure: 'medium', setting_guess: 'cliff_bottom', slope_deg: 71.5, extra: [1, 2] } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[20, 10], [21, 11]] }, properties: {} },
  { type: 'Feature', id: 'tile-b2', geometry: { type: 'Point', coordinates: [20.002, 10.001] }, properties: { id: 'tile-b2', name: 'C002', rank: 2, score: 0.5, ground_elev_m: null, feature_elev_m: null, guess: null, guess_sure: null } },
  { type: 'Feature', id: 'tile-b3', geometry: { type: 'Point', coordinates: [20.5, 10.5] }, properties: { id: 'tile-b3', name: 'C003', rank: 3, score: 0.7, ground_elev_m: 0 } }] });
const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Leads to check</name><Style id="s"><IconStyle/></Style>
<!-- <Placemark><name>not one</name></Placemark> -->
<Folder><name>C group 01, 2 leads</name>
<Placemark><name>C001</name><description>My notes: 

a pit &amp; a crack
second reason
score 0.91
first round: B007
id tile-b1</description><Point><coordinates>20.001000,10.001000,0</coordinates></Point></Placemark>
<Placemark><name>C002</name><description><![CDATA[My notes: typed <by> hand

why <Placemark> two
score 0.5
id tile-b2]]></description><ExtendedData><Data name="colour"><value>red</value></Data></ExtendedData><Point><altitudeMode>absolute</altitudeMode><coordinates>20.002,10.001,501.5</coordinates></Point></Placemark>
</Folder><Placemark><name>A line</name><LineString><coordinates>20,10 21,11</coordinates></LineString></Placemark>
<Folder><name>D group 01, 1 lead</name><Placemark><name>D001</name><Point><coordinates>20.5,10.5</coordinates></Point></Placemark></Folder></Document></kml>
`;

// ── GeoJSON ──
let g = C.parse(geo, 'C:\\x\\round.geojson');
ok('geojson: leads, name, datum, the line counted apart', g.leads.length === 3 && g.name === 'Sample round' && g.datum === 'NAVD88 (EPSG:5703)' && g.skipped === 1);
const a = g.leads[0];
ok('geojson: fields', a.key === 'tile-b1' && a.group === 'C group 01, 2 leads' && a.rank === 1 && a.feature === 506.25 && a.ground === 512.5 && a.guess === 'horizontal_entrance' && a.guessSure === 'medium' && a.detector === 'cliff group', a);
ok('null stays "no value"; 0 is a height', g.leads[1].feature === null && g.leads[1].guess === '' && g.leads[2].ground === 0);
ok('height: the feature, else the ground, else none', C.heightOf(a).h === 506.25 && C.heightOf(g.leads[2]).what === 'ground' && C.heightOf(g.leads[1]) === null);
ok('nothing is looked at yet', Object.keys(g.reviews).length === 0 && C.counts(g.leads, g.reviews).looked === 0);
const long = 'long words, "quotes" & <marks>\n\nsecond part ' + 'x'.repeat(3000);
const rv = { 'tile-b1': C.mergeReview(null, { kind: 'block_crack', setting: 'steep', sure: 4, comment: long }, 'Tester', T1) };
let out = JSON.parse(C.patch(geo, 'geojson', g.leads, rv));
ok('patched geojson: the answer in, the rest as it was', out.features[0].properties.review_kind === 'block_crack' && out.features[0].properties.review_sure === 4 && out.features[0].properties.review_comment === long && out.features[0].properties.review_at === T1 && out.features[0].properties.extra.length === 2 && out.other.kept && out.features.length === 4);
ok('…a lead not looked at gets no review field at all', !Object.keys(out.features[2].properties).some(k => /^review_/.test(k)));
g = C.parse(JSON.stringify(out), 'round.geojson');
ok('…and it reads back whole', JSON.stringify(g.reviews) === JSON.stringify(rv), g.reviews);
ok('…taking it back takes the fields out', !/review_/.test(C.patch(JSON.stringify(out), 'geojson', g.leads, {})));
ok('bad files say so', [['{"a":1}', 'x.json'], ['{oops', 'x.json'], ['a,b\n1,2', 'x.csv']].every(([t, n]) => { try { C.parse(t, n); return false; } catch (e) { return e.message.length > 10; } }));
const two = C.parse(JSON.stringify({ type: 'FeatureCollection', features: [1, 2].map(i => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [20 + i, 10] }, properties: { name: 'Same' } })) }), 'x.json');
ok('two leads with one name keep apart', two.leads[0].key === 'Same' && two.leads[1].key === 'Same#2');

// ── KML ──
let k = C.parse(kml, 'leads.kml');
ok('kml: three points, folders, the comment and the quoted one not taken', k.leads.length === 3 && k.skipped === 1 && k.leads.map(l => l.name).join() === 'C001,C002,D001' && k.leads[2].group === 'D group 01, 1 lead' && k.name === 'Leads to check', k);
ok('kml: reason, score, old name, id out of the description', k.leads[0].why === 'a pit & a crack\nsecond reason' && k.leads[0].score === 0.91 && k.leads[0].was === 'B007' && k.leads[0].key === 'tile-b1' && k.leads[0].rank === 1, k.leads[0]);
ok('kml: altitude 0 is no height, an absolute one is', C.heightOf(k.leads[0]) === null && C.heightOf(k.leads[1]).h === 501.5);
ok('kml: notes typed by hand come in as the comment', k.reviews['tile-b2'] && k.reviews['tile-b2'].comment === 'typed <by> hand' && !k.reviews['tile-b1'], k.reviews);
const kr = Object.assign({}, k.reviews, { 'tile-b1': rv['tile-b1'], D001: C.mergeReview(null, { kind: 'noise' }, '', T1) });
const kp = C.patch(kml, 'kml', k.leads, kr), kb = C.parse(kp, 'leads.kml');
ok('kml: answers read back whole', kb.reviews['tile-b1'].comment === long && kb.reviews['tile-b1'].kind === 'block_crack' && kb.reviews['tile-b1'].sure === 4 && kb.reviews.D001.kind === 'noise' && kb.reviews.D001.sure === null, kb.reviews);
ok('kml: in words on the notes line too, the reason kept', /My notes: Block creep, steep, 4\/5 sure: long words, &quot;quotes&quot; &amp; &lt;marks&gt;/.test(kp) && kb.leads[0].why === 'a pit & a crack\nsecond reason' && kb.leads[0].key === 'tile-b1');
ok('kml: other data, styles and comments stay', kp.includes('<Data name="colour"><value>red</value></Data><Data name="review_') && kp.includes('<Style id="s">') && kp.includes('<!-- <Placemark><name>not one'));
ok('kml: writing twice changes nothing more', C.patch(kp, 'kml', kb.leads, kr) === kp);
ok('kml: $ in a comment is only a $', C.parse(C.patch(kml, 'kml', k.leads, { D001: C.mergeReview(null, { comment: "$& $1 $'" }, '', T1), 'tile-b1': C.mergeReview(null, { comment: "$& $1 $'" }, '', T1) }), 'a.kml').reviews.D001.comment === "$& $1 $'");
const kx = C.patch(kml, 'kml', k.leads, { D001: C.mergeReview(null, { comment: 'a\u0001b\u000bc\td' }, '', T1) });
ok('kml: characters XML cannot hold are left out', !/[\u0001\u000b]/.test(kx) && C.parse(kx, 'a.kml').reviews.D001.comment === 'abc\td');
ok('kml: untouched leads are byte for byte the same', C.patch(kml, 'kml', k.leads, {}) === kml);

// ── CSV ──
const csv = 'rank,your_label,score,was,kind,why,lat,lon,id,ground_elev_m,feature_elev_m,guess,guess_sure\r\n1,,0.9,,sink,"deep, ""sharp""\r\nand wide",10.001,20.001,tile-b1,512,506,pit,high\r\n2,,0.8,,group,x,,,tile-b2,,,,\r\n';
const s = C.parse(csv, 'sheet.csv');
ok('csv: quotes, breaks, a row with no place counted apart', s.leads.length === 1 && s.skipped === 1 && s.leads[0].why === 'deep, "sharp"\r\nand wide'.replace(/\r\n/g, '\n') && s.leads[0].feature === 506 && s.leads[0].detector === 'sink' && s.leads[0].guessSure === 'high', s);
const sb = C.parse(C.patch(csv, 'csv', s.leads, { 'tile-b1': rv['tile-b1'] }), 'sheet.csv');
ok('csv: answers read back', sb.reviews['tile-b1'].comment === long && sb.leads[0].props.your_label === '');

// ── Answers ──
let r = C.mergeReview(null, { comment: 'only words' }, 'A', T1);
ok('a comment alone counts as looked at, with no kind', C.looked(r) && r.kind === '' && r.sure === null);
r = C.mergeReview(r, { kind: 'unsure' }, 'A', T1); ok('a change keeps the rest', r.comment === 'only words' && r.kind === 'unsure');
ok('where it sits: a guess in the file is not an answer; an unknown word is none', a.setting === 'cliff_bottom' && a.slope === 71.5 && !g.reviews['tile-b2'] && C.mergeReview(null, { setting: 'cliff_top' }, '', T1).setting === 'cliff_top' && C.mergeReview(null, { setting: 'nowhere' }, '', T1) === null);
ok('emptied = not looked at', C.mergeReview(r, { kind: '', comment: '' }, 'A', T1) === null);
ok('sureness out of 1 to 5 is none', C.mergeReview(null, { kind: 'pit', sure: 9 }, '', T1).sure === null);
const ks = C.kindsWith([{ key: 'noise', label: 'Junk', side: 'not', hidden: true }, { label: 'Old road', side: 'not' }, { label: '' }]);
ok('words: reworded, added, hidden; the built-in ones still there', ks[0].label === 'Junk' && ks[0].hidden && ks[1].key === 'old_road' && ks.length === C.KINDS.length + 1, ks);
const L = C.parse(geo, 'r').leads, some = { 'tile-b2': rv['tile-b1'] };
ok('next: the next not looked at, round the end, none left', C.nextKey(L, some, 'tile-b1', 1, 'todo') === 'tile-b3' && C.nextKey(L, some, 'tile-b3', 1, 'todo') === 'tile-b1' && C.nextKey(L, { 'tile-b2': r, 'tile-b3': r }, 'tile-b1', 1, 'todo') === null && C.nextKey(L, some, null, 1, 'todo') === 'tile-b1');
ok('next: nearest, and by kind', C.nextKey(L, {}, 'tile-b3', 1, 'all', 'near') === 'tile-b2' && C.nextKey(L, some, 'tile-b1', 1, 'block_crack') === 'tile-b2');
ok('best first goes by score', C.sorted(L, 'best').map(l => l.name).join() === 'C001,C003,C002');
const fr = C.fromReturns({ n: 7, z: [100, 100.4, 100.2, 130, 95, 94, 60], cls: [2, 2, 2, 5, 7, 7, 7] });
ok('heights from the cloud: ground from class 2, the feature from every return under it, noise included', fr.ground === 100.2 && fr.feature === 94 && fr.below === 3 && fr.n === 7, fr);
ok('…nothing below: no feature height; no returns: no answer', C.fromReturns({ n: 1, z: [5], cls: [1] }).feature === null && C.fromReturns({ n: 0, z: [], cls: [] }) === null);
{ // on a slope (45 degrees): the downhill side is ground, not something under it
  const mk = hole => { const s = { n: 0, z: [], cls: [], dx: [], dy: [] }, add = (x, y, z, c) => { s.dx.push(x); s.dy.push(y); s.z.push(z); s.cls.push(c); s.n++; };
    for (let x = -3; x <= 3; x += 0.5) for (let y = -3; y <= 3; y += 0.5) if (Math.hypot(x, y) <= 3) add(x, y, 200 + x + (hole && Math.hypot(x - 1, y) < 0.8 ? -4 : 0), 2);
    return { s, add }; };
  const a = mk(false), fa = C.fromReturns(a.s); ok('a plain slope: nothing below the ground', fa.ground === 200 && fa.below === 0 && fa.feature === null, fa);
  a.add(-2, 0, 193, 7); a.add(2, 0, 199.5, 7); const fb = C.fromReturns(a.s); ok('…noise under it is found, on the uphill side too', fb.below === 2 && fb.ground === 200, fb);
  const c = mk(true), fc = C.fromReturns(c.s); ok('a hole in the slope, itself classed as ground, is found', fc.ground === 200 && fc.below > 3 && fc.below < 12 && Math.abs(fc.feature - 197) < 0.3, fc);
  const e = mk(false); e.add(-2.5, 0, 197.5, 7); const fe = C.fromReturns(e.s); ok('low noise at the surface downhill is not under the ground', fe.below === 0 && !fe.rough, fe);
  const h = mk(false); h.add(2.5, 0, 200.5, 7); const fh = C.fromReturns(h.s); ok('under the slope uphill, yet higher than the lead: a depth below the ground', fh.feature === 200.5 && fh.ground === 200 && fh.depth === 2, fh);
  ok('an even slope is not called uncertain; too few ground returns are', !fa.rough && !fb.rough && fr.rough === true);
  const d = { n: 0, z: [], cls: [], dx: [], dy: [] }, put = (x, y, z, k) => { d.dx.push(x); d.dy.push(y); d.z.push(z); d.cls.push(k); d.n++; };
  for (let x = -3; x <= 3; x += 0.5) for (let y = -3; y <= 3; y += 0.5) if (Math.hypot(x, y) <= 3) put(x, y, x < -0.5 ? 100 : x > 0.5 ? 112 : 106 + 12 * x, 2);
  put(-2.5, 0, 90, 7); const fd = C.fromReturns(d); ok('a cliff: said to be uncertain, and low noise under it still counted', fd.rough === true && fd.below >= 1, fd);
}

// ── The server ──
(async () => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flexlr-')), 'lead-reviews');
  const mk = () => require(path.join(ROOT, 'lead_reviews.js'))({ root });
  let S = mk();
  const call = (method, rest, q, body) => new Promise(res => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]), { method });
    const o = { status: 0, writeHead(st, h) { this.status = st; this.h = h; }, end(b) { const t = Buffer.isBuffer(b) ? b : Buffer.from(String(b)); let j = null; try { j = JSON.parse(t); } catch (_) {} res({ status: this.status, j, b: t, h: this.h }); } };
    S.handle(req, o, rest, q || {});
  });
  const p = C.parse(geo, 'round.geojson'), startBody = () => Object.assign({ file: 'round.geojson' }, JSON.parse(JSON.stringify(p)));
  let x = await call('POST', 'start', {}, startBody()); const id = x.j.id;
  ok('start: an id, the leads, the words', x.status === 200 && /^round-[0-9a-f]{10}$/.test(id) && x.j.leads.length === 3 && x.j.kinds.length === C.KINDS.length, x.j);
  await call('POST', 'source', { id, ext: 'geojson' }, Buffer.from(geo));
  ok('the file is kept as it was opened', (await call('GET', 'source', { id })).b.toString() === geo);
  x = await call('POST', 'review', { id }, { lead: 'tile-b1', change: { kind: 'pit' }, by: 'Tester' });
  await call('POST', 'review', { id }, { lead: 'tile-b1', change: { sure: 5 }, by: 'Tester' });
  await call('POST', 'review', { id }, { lead: 'tile-b3', change: { kind: 'noise' }, by: 'Tester' });
  await call('POST', 'review', { id }, { lead: 'tile-b3', change: { kind: '' }, by: 'Tester' });
  ok('an answer is on disk when it is confirmed', x.j.review.kind === 'pit' && fs.readFileSync(path.join(root, id, 'log.jsonl'), 'utf8').split('\n').length === 5);
  fs.appendFileSync(path.join(root, id, 'log.jsonl'), '{"t":"cut sho');                    // the computer went off half way
  S = mk();
  await call('POST', 'review', { id }, { lead: 'tile-b2', change: { comment: 'after' }, by: '' });
  S = mk();
  x = await call('GET', 'open', { id });
  ok('after a restart: every answer, one taken back, a cut line does no harm', x.j.reviews['tile-b1'].sure === 5 && !x.j.reviews['tile-b3'] && x.j.reviews['tile-b2'].comment === 'after', x.j.reviews);
  x = await call('GET', 'list'); ok('list: counts', x.j.reviews.length === 1 && x.j.reviews[0].looked === 2 && x.j.reviews[0].n === 3, x.j);
  // the same file opened again, with an older answer in it and a guess added since
  const again = startBody(); again.leads[1].guess = 'sink'; again.reviews = { 'tile-b1': { kind: 'noise', sure: 1, comment: '', by: '', at: '2020-01-01T00:00:00Z' }, 'tile-b3': { kind: 'mine', at: '2020-01-01T00:00:00Z' } };
  x = await call('POST', 'start', {}, again);
  ok('opened again: goes on where it was; FLEX\'s later answers and take-backs win; the new guess is there', x.j.id === id && x.j.reviews['tile-b1'].kind === 'pit' && !x.j.reviews['tile-b3'] && x.j.leads[1].guess === 'sink', x.j.reviews);
  again.reviews = { 'tile-b1': { kind: 'sink', sure: 2, comment: 'later', by: 'Other', at: '2999-01-01T00:00:00Z' } };
  x = await call('POST', 'start', {}, again); ok('a later answer in the file comes in', x.j.reviews['tile-b1'].kind === 'sink');
  S = mk(); ok('…and stays after a restart', (await call('GET', 'open', { id })).j.reviews['tile-b1'].comment === 'later');
  x = await call('POST', 'height', { id }, { lead: 'tile-b2', ground: 500, feature: 490.5, depth: 8.25, from: 'the loaded LiDAR' });
  const x2 = await call('POST', 'height', { id }, { lead: 'tile-b1', ground: 1, feature: 1 });
  ok('a height read from the LiDAR is kept; the file\'s own is never replaced', x.status === 200 && x2.status === 400);
  again.reviews = {}; x = await call('POST', 'start', {}, again); ok('…and it stays when the file is opened again', x.j.leads[1].feature === 490.5 && x.j.leads[0].feature === 506.25);
  await call('POST', 'kinds', {}, { kinds: C.KINDS.map(q => (q.key === 'noise' ? Object.assign({}, q, { label: 'Junk' }) : q)).concat([{ label: 'Old road', side: 'not' }]) });
  S.flush(); S.writeOut(id);
  const rg = JSON.parse(fs.readFileSync(path.join(root, id, 'review.geojson'), 'utf8'));
  ok('review.geojson: answers, heights and the words used', rg.features.length === 3 && rg.features[0].properties.review_kind === 'sink' && rg.features[1].properties.feature_elev_m === 490.5 && rg.features[1].properties.below_ground_m === 8.25 && rg.flex_leads.kinds.some(q => q.key === 'old_road') && rg.flex_leads.vertical_datum === 'NAVD88 (EPSG:5703)' && !('review_at' in rg.features[2].properties), rg.features[1]);
  ok('…and it opens as a lead file', C.parse(JSON.stringify(rg), 'r.geojson').reviews['tile-b1'].comment === 'later');
  ok('no way out of the folder', (await Promise.all([call('GET', 'open', { id: '../x' }), call('GET', 'source', { id: '..' }), call('POST', 'source', { id, ext: '../js' }, Buffer.from('x')), call('POST', 'review', { id }, { lead: 'nope', change: {} })])).every(y => y.status === 400));
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
