// Browser check of Add layer → Map file… for a KMZ and two GeoPDFs (custom-layers.js addKmz / addPdf), with files
// made here (made-up place) and stand-ins for the store: the picture each one makes is read back and checked.
// Not part of tools/test_*.js: it needs Playwright and Chromium.
//
//   node tools/browser_menu/check_layer_files.js
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = +process.env.PORT || 8741;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script>
window._stored = []; window._records = []; window._toasts = [];
window._pjApi = { toast: m => _toasts.push(m) };
window._myData = { record: async (op, e) => { _records.push(e); }, state: async () => ({ layers: {} }) };
const realFetch = window.fetch.bind(window);
window.fetch = async (u, o) => { if (String(u).startsWith('/api/mine/blob')) { _stored.push(o.body); return new Response(JSON.stringify({ h: String(_stored.length).padStart(64, '0') }), { status: 200 }); } return realFetch(u, o); };
</script>
<script src="/PotreeCopied/libs/proj4/proj4.js"></script>
<script src="/viewer_build/libs/jszip.min.js"></script>
<script src="/client/libs/pdfjs/pdf.min.js"></script>
<script>
window._loadPdfJs = async () => { const t = await (await fetch('/client/libs/pdfjs/pdf.worker.min.js')).text(); pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([t], { type: 'application/javascript' })); return pdfjsLib; };
</script>
<script src="/client/src/modules/layer-links.js"></script>
<script src="/client/src/modules/layer-files.js"></script>
<script src="/client/src/modules/custom-layers.js"></script>
<script>
// the colour of the last stored picture at a lon/lat, by its recorded bounds
window.colourAt = async (lon, lat) => {
  const rec = _records[_records.length - 1], bmp = await createImageBitmap(new Blob([_stored[_stored.length - 1]], { type: 'image/webp' }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
  const [w, s, e, n] = rec.bounds, px = Math.floor((lon - w) / (e - w) * bmp.width), py = Math.floor((n - lat) / (n - s) * bmp.height);
  return Array.from(x.getImageData(px, py, 1, 1).data);
};
window.half = async (w, h, left, right) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = left; x.fillRect(0, 0, w / 2, h); x.fillStyle = right; x.fillRect(w / 2, 0, w / 2, h); return new Promise(r => c.toBlob(r, 'image/png')); };
</script></body></html>`;
// A one-page PDF: a 400 x 300 pt page, the map in [50 50 350 250]: its west half red, its east half blue, grey around.
function pdf(pageExtra) {
  const content = '0.6 g 0 0 400 300 re f 1 0 0 rg 50 50 150 200 re f 0 0 1 rg 200 50 150 200 re f';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R /Resources << >> ' + pageExtra + ' >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream'];
  let out = '%PDF-1.6\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = out.length;
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF';
  return out;
}
const ISO = pdf('/VP [ << /Type /Viewport /BBox [50 50 350 250] /Measure << /Type /Measure /Subtype /GEO /Bounds [0 0 0 1 1 1 1 0] /GPTS [45.4 -100.3 45.5 -100.3 45.5 -100.2 45.4 -100.2] /LPTS [0 0 0 1 1 1 1 0] >> >> ]');
// TerraGo: 10 m a point from UTM zone 14 (400000, 5030000) at the page's corner
const LGI = pdf('/LGIDict [ << /Type /LGIDict /CTM [(10) (0) (0) (10) (400000) (5030000)] /Neatline [(50) (50) (50) (250) (350) (250) (350) (50)] /Projection << /ProjectionType (UT) /Zone 14 /Hemisphere (N) /Datum (NAR) >> >> ]');
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/page.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(PAGE); }
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(b); }); }).listen(PORT);
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const red = c => c[0] > 200 && c[2] < 60 && c[3] > 200, blue = c => c[2] > 200 && c[0] < 60 && c[3] > 200, clear = c => c[3] < 30;
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto('http://localhost:' + PORT + '/page.html'); await pg.waitForFunction('window._customLayers && window._layerFiles');

  // ── GeoPDF, the ISO way ──
  let r = await pg.evaluate(async text => {
    await _customLayers.addPdf(new File([text], 'Sample quad.pdf', { type: 'application/pdf' }));
    const rec = _records[_records.length - 1];
    return { rec, west: await colourAt(-100.275, 45.45), east: await colourAt(-100.225, 45.45), nearEdge: await colourAt(-100.2995, 45.4995), toast: _toasts[_toasts.length - 1] };
  }, ISO);
  ok('GeoPDF (ISO): one imagery layer named after the file', r.rec.kind === 'imagery' && r.rec.name === 'Sample quad' && /\.webp$/.test(r.rec.blob), r.rec);
  ok('…its box is the map\'s, not the page\'s', r.rec.bounds.every((v, i) => Math.abs(v - [-100.3, 45.4, -100.2, 45.5][i]) < 0.0015), r.rec.bounds);
  ok('…west half red, east half blue, right up to the corner', red(r.west) && blue(r.east) && red(r.nearEdge), r);
  // ── GeoPDF, the TerraGo way ──
  r = await pg.evaluate(async text => {
    await _customLayers.addPdf(new File([text], 'Old quad.pdf', { type: 'application/pdf' }));
    const rec = _records[_records.length - 1], ll = (x, y) => proj4('+proj=utm +zone=14 +datum=WGS84 +units=m +no_defs', 'WGS84', [400000 + 10 * x, 5030000 + 10 * y]);
    const sw = ll(50, 50), ne = ll(350, 250), w = ll(125, 150), e = ll(275, 150), out = ll(20, 150);
    return { rec, sw, ne, west: await colourAt(w[0], w[1]), east: await colourAt(e[0], e[1]) };
  }, LGI);
  ok('GeoPDF (TerraGo, UTM): its box from the matrix', Math.abs(r.rec.bounds[0] - r.sw[0]) < 0.002 && Math.abs(r.rec.bounds[1] - r.sw[1]) < 0.002 && Math.abs(r.rec.bounds[2] - r.ne[0]) < 0.002 && Math.abs(r.rec.bounds[3] - r.ne[1]) < 0.002, r);
  ok('…west half red, east half blue', red(r.west) && blue(r.east), r);
  // ── an ordinary PDF ──
  const msg = await pg.evaluate(async text => { try { await _customLayers.addPdf(new File([text], 'Notes.pdf')); return 'added'; } catch (e) { return e.message; } }, pdf(''));
  ok('an ordinary PDF is refused in plain words', /not a GeoPDF/.test(msg), msg);

  // ── KMZ: two pictures side by side, one a web link ──
  r = await pg.evaluate(async () => {
    const zip = new JSZip();
    zip.file('doc.kml', '<kml><Document><GroundOverlay><name>W</name><Icon><href>files/w.png</href></Icon><LatLonBox><north>45.5</north><south>45.4</south><east>-100.25</east><west>-100.3</west></LatLonBox></GroundOverlay>' +
      '<GroundOverlay><name>E</name><Icon><href>files/e.png</href></Icon><LatLonBox><north>45.5</north><south>45.4</south><east>-100.2</east><west>-100.25</west></LatLonBox></GroundOverlay>' +
      '<GroundOverlay><name>Web</name><Icon><href>https://tiles.example.com/a.png</href></Icon><LatLonBox><north>45.6</north><south>45.5</south><east>-100.2</east><west>-100.3</west></LatLonBox></GroundOverlay></Document></kml>');
    zip.file('files/w.png', await half(100, 280, '#f00', '#f00')); zip.file('files/e.png', await half(100, 280, '#00f', '#00f'));
    const before = _stored.length;
    await _customLayers.addFile(new File([await zip.generateAsync({ type: 'blob' })], 'Trail map.kmz'));
    const rec = _records[_records.length - 1];
    return { rec, west: await colourAt(-100.28, 45.45), east: await colourAt(-100.22, 45.45), toast: _toasts[_toasts.length - 1], stored: _stored.length - before };
  });
  ok('KMZ: one imagery layer over both pictures', r.rec.kind === 'imagery' && r.rec.name === 'Trail map' && JSON.stringify(r.rec.bounds) === '[-100.3,45.4,-100.2,45.5]', r.rec);
  ok('…each picture in its place', red(r.west) && blue(r.east), r);
  ok('…the web-link picture left out and said so; nothing fetched', /2 pictures/.test(r.toast) && /1 picture is a web link and left out/.test(r.toast), r.toast);
  const noMap = await pg.evaluate(async () => { try { await _customLayers.addFile(new File(['<kml><Document><Placemark><Point><coordinates>-100.25,45.5</coordinates></Point></Placemark></Document></kml>'], 'points.kml')); return 'added'; } catch (e) { return e.message; } });
  ok('a KML of points: no map picture, pointed to Data Files', /no map picture/.test(noMap) && /Data Files/.test(noMap), noMap);
  ok('no page errors', errs.length === 0, errs);
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.stack); process.exit(1); });
