// layer-files.js: the map pictures of a KML, and where a GeoPDF is. Made-up places only.
//   node tools/test_layer_files.js
'use strict';
const path = require('path'), zlib = require('zlib');
const load = require('./load_classic');
const LL = load(path.join(__dirname, '..', 'client', 'src', 'modules', 'layer-links.js'));
const F = load(path.join(__dirname, '..', 'client', 'src', 'modules', 'layer-files.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const near = (a, b, e) => Math.abs(a - b) <= e;

(async () => {
  // ── KML ──
  const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>Test map</name>
  <Placemark><name>A point</name><Point><coordinates>-100.25,45.5</coordinates></Point></Placemark>
  <Folder><GroundOverlay><name>East</name><drawOrder>2</drawOrder><Icon><href>files/east.jpg</href></Icon>
    <LatLonBox><north>45.5</north><south>45.4</south><east>-100.2</east><west>-100.25</west><rotation>10</rotation></LatLonBox></GroundOverlay></Folder>
  <GroundOverlay><name>West</name><drawOrder>1</drawOrder><Icon><href>files/west.jpg</href></Icon>
    <LatLonBox><north>45.5</north><south>45.4</south><east>-100.25</east><west>-100.3</west></LatLonBox></GroundOverlay>
  <GroundOverlay><name>Quad</name><Icon><href>q.png</href></Icon><gx:LatLonQuad><coordinates>-100.3,45.3 -100.2,45.3 -100.2,45.4 -100.3,45.4</coordinates></gx:LatLonQuad></GroundOverlay>
  <GroundOverlay><name>No box</name><Icon><href>x.png</href></Icon></GroundOverlay>
  <GroundOverlay><name>Upside down</name><Icon><href>x.png</href></Icon><LatLonBox><north>45</north><south>46</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>
  </Document></kml>`;
  const ov = F.kmlOverlays(KML, LL.parseXml);
  ok('kml: the map pictures at any depth, in drawing order; the ones without a sane box left out', ov.map(o => o.name).join() === 'Quad,West,East', ov.map(o => o.name));
  ok('kml: box, picture, rotation', ov[2].href === 'files/east.jpg' && ov[2].rotation === 10 && ov[2].west === -100.25 && ov[1].rotation === 0 && ov[0].south === 45.3 && ov[0].north === 45.4, ov);
  ok('kml: none in a file of points', F.kmlOverlays('<kml><Document><Placemark><Point><coordinates>1,2</coordinates></Point></Placemark></Document></kml>', LL.parseXml).length === 0);
  const two = ov.slice(1), lay = F.kmzLayout(two, [{ w: 500, h: 1400 }, { w: 250, h: 700 }], 4096);
  ok('kmz layout: the box around all', JSON.stringify(lay.bounds) === '[-100.3,45.4,-100.2,45.5]');
  ok('kmz layout: as fine as the finest picture', lay.width === 1000 && near(lay.height, 1400, 40) && lay.scale === 1, lay);
  ok('kmz layout: places and the turn (counter-clockwise → canvas minus)', near(lay.place[0].cx, lay.width / 4, 1) && near(lay.place[1].cx, lay.width * 3 / 4, 1) && near(lay.place[0].cy, lay.height / 2, 1) && lay.place[0].angle === 0 && near(lay.place[1].angle, -10 * Math.PI / 180, 1e-9), lay.place);
  const small = F.kmzLayout(two, [{ w: 5000, h: 14000 }, { w: 2500, h: 7000 }], 4096);
  ok('kmz layout: at most maxSide a side', Math.max(small.width, small.height) === 4096 && small.scale < 0.3, small);

  // ── PDF objects ──
  const pdfOf = parts => Buffer.from(parts.join('\n'), 'latin1');
  const MEASURE = '<< /Type /Measure /Subtype /GEO /Bounds [0 0 0 1 1 1 1 0] /GPTS [45.4 -100.3 45.5 -100.3 45.5 -100.2 45.4 -100.2] /LPTS [0 0 0 1 1 1 1 0] /GCS 9 0 R >>';
  const plain = pdfOf(['%PDF-1.6', '1 0 obj', '<< /Type /Page /MediaBox [0 0 400 300] /VP [ << /Type /Viewport /BBox [50 50 350 250] /Measure 5 0 R >> ] >>', 'endobj',
    '4 0 obj', '<< /Length 9 >>', 'stream', '\x00\x01 obj \x02', 'endstream', 'endobj', '5 0 obj', MEASURE, 'endobj', '%%EOF']);
  const inflate = async d => new Uint8Array(zlib.inflateSync(Buffer.from(d)));
  let objs = await F.pdfObjects(new Uint8Array(plain), inflate);
  ok('pdf: objects read, a stream\'s bytes not mistaken for objects', /\/Viewport/.test(objs[1]) && /\/GPTS/.test(objs[5]) && Object.keys(objs).length === 3, Object.keys(objs));
  let g = F.pdfGeoref(objs);
  ok('geopdf (ISO): the box and four points, lat/lon the right way round', g.how === 'measure' && JSON.stringify(g.bbox) === '[50,50,350,250]' && g.points.length === 4
    && g.points[0].x === 50 && g.points[0].y === 50 && g.points[0].lat === 45.4 && g.points[0].lon === -100.3 && g.points[2].x === 350 && g.points[2].y === 250 && g.points[2].lon === -100.2, g);
  // the same, inline and inside a compressed object stream, with a small inset map that must lose
  const inner1 = '<< /Type /Page /VP [ << /Type /Viewport /BBox [10 10 40 40] /Measure << /Subtype /GEO /GPTS [1 1 2 1 2 2 1 2] /LPTS [0 0 0 1 1 1 1 0] >> >> << /Type /Viewport /BBox [50 250 350 50] /Measure ' + MEASURE + ' >> ] >>';
  const body = inner1 + ' ', head = '7 0 ';
  const packed = zlib.deflateSync(Buffer.from(head + body, 'latin1'));
  const comp = Buffer.concat([Buffer.from('%PDF-1.6\n3 0 obj\n<< /Type /ObjStm /N 1 /First ' + head.length + ' /Length ' + packed.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'), packed, Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')]);
  objs = await F.pdfObjects(new Uint8Array(comp), inflate);
  ok('pdf: objects inside a compressed object stream', /\/Viewport/.test(objs[7] || ''), Object.keys(objs));
  g = F.pdfGeoref(objs);
  ok('geopdf (ISO): inline Measure, the biggest map wins, a box given upside down is put right', g.how === 'measure' && JSON.stringify(g.bbox) === '[50,50,350,250]' && g.points[0].lat === 45.4, g);
  // TerraGo
  const lgi = { 1: '<< /Type /Page /LGIDict [ << /Type /LGIDict /CTM [(10) (0) (0) (10) (400000) (5030000)] /Neatline [(50) (50) (50) (250) (350) (250) (350) (50)] /Projection << /ProjectionType (UT) /Zone 14 /Hemisphere (N) /Datum (NAR) >> >> ] >>' };
  g = F.pdfGeoref(lgi);
  ok('geopdf (TerraGo): matrix, UTM zone, outline', g.how === 'lgi' && g.ctm.join() === '10,0,0,10,400000,5030000' && g.zone === 14 && g.south === false && g.neatline.length === 4 && g.neatline[2].join() === '350,250', g);
  let msg = ''; try { F.pdfGeoref({ 1: '<< /LGIDict << /CTM [1 0 0 1 0 0] /Projection << /ProjectionType /LE >> >> >>' }); } catch (e) { msg = e.message; }
  ok('geopdf (TerraGo): another projection is refused with what to do', /LE/.test(msg) && /GeoTIFF/.test(msg), msg);
  msg = ''; try { F.pdfGeoref({ 1: '<< /Type /Page /MediaBox [0 0 10 10] >>' }); } catch (e) { msg = e.message; }
  ok('an ordinary PDF: "does not say where it is"', /not a GeoPDF/.test(msg), msg);

  // ── the fit ──
  const corners = [{ u: 0, v: 0, x: -100.3, y: 45.4 }, { u: 0, v: 100, x: -100.3, y: 45.5 }, { u: 200, v: 100, x: -100.2, y: 45.5 }, { u: 200, v: 0, x: -100.2, y: 45.4 }];
  const f = F.projective(corners);
  ok('fit: exact at the corners, straight in between', near(f(0, 0)[0], -100.3, 1e-9) && near(f(200, 100)[1], 45.5, 1e-9) && near(f(100, 50)[0], -100.25, 1e-9) && near(f(100, 50)[1], 45.45, 1e-9), f(100, 50));
  const trap = F.projective([{ u: 0, v: 0, x: 0, y: 0 }, { u: 1, v: 0, x: 10, y: 0 }, { u: 1, v: 1, x: 8, y: 10 }, { u: 0, v: 1, x: 2, y: 10 }]);
  ok('fit: a trapezoid (not affine) is met at all four corners', near(trap(1, 1)[0], 8, 1e-9) && near(trap(0, 1)[0], 2, 1e-9) && near(trap(0.5, 0.5)[0], 5, 1e-9));
  ok('fit: points on one line give no fit', F.projective([{ u: 0, v: 0, x: 0, y: 0 }, { u: 1, v: 1, x: 1, y: 1 }, { u: 2, v: 2, x: 2, y: 2 }, { u: 3, v: 3, x: 3, y: 3 }]) === null && F.projective(corners.slice(0, 3)) === null);
  ok('point in polygon', F.pointIn(1, 1, [[0, 0], [2, 0], [2, 2], [0, 2]]) && !F.pointIn(3, 1, [[0, 0], [2, 0], [2, 2], [0, 2]]));

  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.stack); process.exit(1); });
