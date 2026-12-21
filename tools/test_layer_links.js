// layer-links.js: a WMS / WMTS / ArcGIS link → layer entries FLEX can draw. Example addresses only, no network.
//   node tools/test_layer_links.js
'use strict';
const path = require('path');
const L = require('./load_classic')(path.join(__dirname, '..', 'client', 'src', 'modules', 'layer-links.js'));
let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };

// ── guessing ──
ok('guess: tile link', L.guess('https://tiles.example.com/{z}/{x}/{y}.png') === 'xyz');
ok('guess: ArcGIS', L.guess('https://gis.example.com/arcgis/rest/services/Geo/MapServer') === 'arcgis' && L.guess('https://gis.example.com/arcgis/rest/services/Geo/FeatureServer/3?token=abc') === 'arcgis');
ok('guess: an ArcGIS WMTS', L.guess('https://gis.example.com/arcgis/rest/services/Geo/MapServer/WMTS') === 'wmts');
ok('guess: WMS, WMTS, unknown', L.guess('https://maps.example.com/geoserver/wms?service=WMS&request=GetCapabilities') === 'wms' && L.guess('https://maps.example.com/wmts/1.0.0/WMTSCapabilities.xml') === 'wmts' && L.guess('https://maps.example.com/maps') === 'unknown');
ok('capabilities link: request parameters replaced, a key kept', L.capabilitiesUrl('https://maps.example.com/wms?map=geo&key=K1&REQUEST=GetMap&layers=a', 'wms') === 'https://maps.example.com/wms?map=geo&key=K1&SERVICE=WMS&REQUEST=GetCapabilities');
ok('capabilities link: a WMTS .xml is used as it is', L.capabilitiesUrl('https://maps.example.com/wmts/1.0.0/WMTSCapabilities.xml', 'wmts') === 'https://maps.example.com/wmts/1.0.0/WMTSCapabilities.xml');

// ── XML ──
const x = L.parseXml('<?xml version="1.0"?><!-- c --><a:Top v="1"><b n=\'q &amp; r\'>one &lt; two<![CDATA[ <raw> ]]></b><c/></a:Top>');
ok('xml: names without prefix, attributes, text, CDATA, empty tags', x.kids[0].name === 'Top' && x.kids[0].attrs.v === '1' && x.kids[0].kids[0].attrs.n === 'q & r' && x.kids[0].kids[0].text === 'one < two <raw> ' && x.kids[0].kids[1].name === 'c', x.kids[0]);

// ── WMS ──
const WMS13 = `<?xml version="1.0"?><WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms">
<Service><Title>Example geology</Title></Service>
<Capability><Request><GetMap><Format>image/jpeg</Format><Format>image/png</Format></GetMap></Request>
<Layer><Title>Root</Title><CRS>EPSG:3857</CRS><CRS>CRS:84</CRS>
  <Layer queryable="1"><Name>geo:units</Name><Title>Rock units</Title>
    <EX_GeographicBoundingBox><westBoundLongitude>-101</westBoundLongitude><eastBoundLongitude>-100</eastBoundLongitude><southBoundLatitude>45</southBoundLatitude><northBoundLatitude>46</northBoundLatitude></EX_GeographicBoundingBox></Layer>
  <Layer><Title>Folder</Title><Layer><Name>faults</Name><Title>Faults</Title></Layer></Layer>
</Layer></Capability></WMS_Capabilities>`;
const w = L.wmsLayers(WMS13);
ok('wms 1.3: named layers at any depth, CRS inherited', w.version === '1.3.0' && w.title === 'Example geology' && w.layers.map(l => l.name).join() === 'geo:units,faults' && w.layers.every(l => l.crs === 'merc'), w);
ok('wms: png preferred, bounds read', w.format === 'image/png' && JSON.stringify(w.layers[0].bounds) === '[-101,45,-100,46]' && w.layers[1].bounds === null);
const wu = L.wmsUrl('https://maps.example.com/wms?map=geo&request=GetCapabilities&service=WMS', w, w.layers[0]);
ok('wms 1.3 link: GetMap in Web Mercator by box', wu === 'https://maps.example.com/wms?map=geo&SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=geo%3Aunits&STYLES=&FORMAT=image%2Fpng&TRANSPARENT=TRUE&CRS=EPSG:3857&BBOX={westProjected},{southProjected},{eastProjected},{northProjected}&WIDTH=256&HEIGHT=256', wu);
const WMS11 = `<WMT_MS_Capabilities version="1.1.1"><Service><Title>Old</Title></Service><Capability><Request><GetMap><Format>image/gif</Format><Format>image/jpeg</Format></GetMap></Request>
<Layer><SRS>EPSG:4326 EPSG:26913</SRS><Layer><Name>topo</Name><Title>Topo</Title><LatLonBoundingBox minx="-101" miny="45" maxx="-100" maxy="46"/></Layer>
<Layer><Name>utm_only</Name><SRS>EPSG:26913</SRS></Layer></Layer></Capability></WMT_MS_Capabilities>`;
const w1 = L.wmsLayers(WMS11);
ok('wms 1.1.1: lon/lat when there is no Web Mercator; jpeg when no png', w1.version === '1.1.1' && w1.format === 'image/jpeg' && w1.layers.length === 2 && w1.layers[0].crs === 'geo', w1);
const wu1 = L.wmsUrl('https://maps.example.com/cgi-bin/mapserv', w1, w1.layers[0]);
ok('wms 1.1.1 link: SRS=EPSG:4326, degrees', /SRS=EPSG:4326&BBOX=\{west\},\{south\},\{east\},\{north\}/.test(wu1) && wu1.startsWith('https://maps.example.com/cgi-bin/mapserv?SERVICE=WMS&VERSION=1.1.1'), wu1);
const w13geo = L.wmsUrl('https://maps.example.com/wms', { version: '1.3.0', format: 'image/png' }, { name: 'a', crs: 'geo' });
ok('wms 1.3 in lon/lat uses CRS:84 (lon first)', /CRS=CRS:84&BBOX=\{west\},\{south\}/.test(w13geo));
let threw = false; try { L.wmsLayers('<html><body>Not found</body></html>'); } catch (_) { threw = true; }
ok('wms: a web page is refused', threw);

// ── WMTS ──
const tm = (id, z) => `<TileMatrix><ows:Identifier>${id}</ows:Identifier><ScaleDenominator>${559082264.0287178 / Math.pow(2, z)}</ScaleDenominator><TileWidth>256</TileWidth><TileHeight>256</TileHeight></TileMatrix>`;
const WMTS = `<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink">
<ows:ServiceIdentification><ows:Title>Example tiles</ows:Title></ows:ServiceIdentification>
<ows:OperationsMetadata><ows:Operation name="GetTile"><ows:DCP><ows:HTTP><ows:Get xlink:href="https://maps.example.com/wmts?key=K1&amp;"/></ows:HTTP></ows:DCP></ows:Operation></ows:OperationsMetadata>
<Contents>
 <Layer><ows:Title>Shaded relief</ows:Title><ows:Identifier>relief</ows:Identifier><ows:WGS84BoundingBox><ows:LowerCorner>-101 45</ows:LowerCorner><ows:UpperCorner>-100 46</ows:UpperCorner></ows:WGS84BoundingBox>
  <Style isDefault="true"><ows:Identifier>grey</ows:Identifier></Style><Format>image/png</Format>
  <TileMatrixSetLink><TileMatrixSet>utm</TileMatrixSet></TileMatrixSetLink><TileMatrixSetLink><TileMatrixSet>web</TileMatrixSet></TileMatrixSetLink>
  <ResourceURL format="image/png" resourceType="tile" template="https://maps.example.com/wmts/relief/{Style}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png"/></Layer>
 <Layer><ows:Identifier>kvp only</ows:Identifier><Style><ows:Identifier>default</ows:Identifier></Style><Format>image/jpeg</Format><TileMatrixSetLink><TileMatrixSet>pref</TileMatrixSet></TileMatrixSetLink></Layer>
 <Layer><ows:Identifier>utm_layer</ows:Identifier><Format>image/png</Format><TileMatrixSetLink><TileMatrixSet>utm</TileMatrixSet></TileMatrixSetLink></Layer>
 <Layer><ows:Identifier>timed</ows:Identifier><Format>image/png</Format><TileMatrixSetLink><TileMatrixSet>web</TileMatrixSet></TileMatrixSetLink>
  <ResourceURL format="image/png" resourceType="tile" template="https://maps.example.com/wmts/timed/{Time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png"/></Layer>
 <TileMatrixSet><ows:Identifier>web</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>${[0, 1, 2, 3].map(z => tm(String(z), z)).join('')}</TileMatrixSet>
 <TileMatrixSet><ows:Identifier>pref</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::900913</ows:SupportedCRS>${[0, 1, 2].map(z => tm('EPSG:900913:' + z, z)).join('')}</TileMatrixSet>
 <TileMatrixSet><ows:Identifier>utm</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::26913</ows:SupportedCRS>${tm('0', 0)}</TileMatrixSet>
</Contents></Capabilities>`;
const t = L.wmtsLayers(WMTS, 'https://maps.example.com/wmts?SERVICE=WMTS&REQUEST=GetCapabilities');
ok('wmts: only layers with a tile set on the web-map grid', t.title === 'Example tiles' && t.layers.map(l => l.name).join() === 'relief,kvp only,timed', t.layers.map(l => l.name));
ok('wmts: the template filled in, levels and bounds', t.layers[0].url === 'https://maps.example.com/wmts/relief/grey/web/{z}/{y}/{x}.png' && t.layers[0].maxZoom === 3 && JSON.stringify(t.layers[0].bounds) === '[-101,45,-100,46]', t.layers[0]);
ok('wmts: no template → a key-value link, the level prefix kept, the key kept', t.layers[1].url === 'https://maps.example.com/wmts?key=K1&SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=kvp%20only&STYLE=default&FORMAT=image%2Fjpeg&TILEMATRIXSET=pref&TILEMATRIX=EPSG%3A900913%3A{z}&TILEROW={y}&TILECOL={x}' && t.layers[1].maxZoom === 2, t.layers[1].url);
ok('wmts: a template with a dimension FLEX cannot fill falls back to key-value', /REQUEST=GetTile/.test(t.layers[2].url) && !/\{Time\}/.test(t.layers[2].url), t.layers[2].url);

// ── ArcGIS ──
const P = L.arcgisParts('https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer/2/query?where=1%3D1&f=json&token=T1');
ok('arcgis: base, type, sub-layer, token kept', P.base === 'https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer' && P.type === 'MapServer' && P.sub === 2 && P.query === 'token=T1', P);
ok('arcgis: where to read its description', L.arcgisInfoUrl('https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer/2') === 'https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer?f=json'
  && L.arcgisInfoUrl('https://gis.example.com/a/FeatureServer/4?token=T1') === 'https://gis.example.com/a/FeatureServer/4?f=json&token=T1');
const lods = [0, 1, 2, 3, 4].map(z => ({ level: z, resolution: 156543.03392800014 / Math.pow(2, z) }));
const cachedInfo = { mapName: 'Relief', singleFusedMapCache: true, tileInfo: { rows: 256, cols: 256, spatialReference: { wkid: 102100, latestWkid: 3857 }, lods },
  fullExtent: { xmin: -11243000, ymin: 5621000, xmax: -11131000, ymax: 5780000, spatialReference: { wkid: 102100 } } };
const a1 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Relief/MapServer', cachedInfo);
ok('arcgis MapServer, cached on the web grid: its tiles, levels, bounds', a1.layers.length === 1 && a1.layers[0].entry.url === 'https://gis.example.com/arcgis/rest/services/Relief/MapServer/tile/{z}/{y}/{x}' && a1.layers[0].entry.maxZoom === 4
  && a1.layers[0].entry.bounds && Math.abs(a1.layers[0].entry.bounds[0] + 101) < 0.01 && a1.title === 'Relief', a1.layers[0]);
const a2 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer/2?token=T1', { mapName: 'Layers', layers: [{ id: 2, name: 'Faults' }], singleFusedMapCache: false });
ok('arcgis MapServer, not cached: pictures by box, the one sub-layer, token kept', a2.layers[0].entry.url === 'https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer/export?bbox={westProjected}%2C{southProjected}%2C{eastProjected}%2C{northProjected}&bboxSR=3857&imageSR=3857&size=256%2C256&format=png32&transparent=true&layers=show%3A2&f=image&token=T1'
  && a2.layers[0].title === 'Faults' && a2.title === 'Units', a2);
const a3 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Geo/Units/MapServer', null);
ok('arcgis MapServer whose description could not be read: still pictures by box', /\/export\?bbox=/.test(a3.layers[0].entry.url) && a3.title === 'Units');
const a4 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Scans/ImageServer', { name: 'Scans', singleFusedMapCache: false });
ok('arcgis ImageServer: exportImage by box', /\/ImageServer\/exportImage\?bbox=\{westProjected\}.*format=jpgpng&f=image$/.test(a4.layers[0].entry.url), a4.layers[0].entry.url);
const a5 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Sites/FeatureServer', { layers: [{ id: 0, name: 'Points', type: 'Feature Layer' }, { id: 1, name: 'Group', subLayerIds: [2] }, { id: 2, name: 'Lines' }, { id: 3, name: 'A table', type: 'Table' }] });
ok('arcgis FeatureServer: its feature layers to pick from', a5.layers.map(l => l.title).join() === 'Points,Lines' && a5.layers[1].entry.kind === 'features' && a5.layers[1].entry.url === 'https://gis.example.com/arcgis/rest/services/Sites/FeatureServer/2', a5.layers);
const a6 = L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Sites/FeatureServer/0?token=T1', { name: 'Points', extent: { xmin: -101, ymin: 45, xmax: -100, ymax: 46, spatialReference: { wkid: 4326 } } });
ok('arcgis FeatureServer layer: one features entry, token kept, bounds', a6.layers.length === 1 && a6.layers[0].entry.url === 'https://gis.example.com/arcgis/rest/services/Sites/FeatureServer/0?token=T1' && a6.layers[0].title === 'Points' && JSON.stringify(a6.layers[0].entry.bounds) === '[-101,45,-100,46]', a6.layers[0]);
threw = false; try { L.arcgisLayers('https://gis.example.com/arcgis/rest/services/Sites/FeatureServer', null); } catch (e) { threw = /number/.test(e.message); }
ok('arcgis FeatureServer without its list: asks for the layer number', threw);
threw = false; try { L.arcgisLayers('https://gis.example.com/a/MapServer', { error: { code: 499, message: 'Token Required' } }); } catch (e) { threw = /Token Required/.test(e.message); }
ok('arcgis: the service\'s own error is passed on', threw);
ok('whole-world bounds are not kept', L.okBounds([-180, -90, 180, 90]) === null && L.okBounds([1, 2, 1, 3]) === null);

// ── what can be baked into an export ──
ok('bakeable: by tile number or by box, nothing else', L.bakeable('https://x.example.com/{z}/{x}/{y}.png') && L.bakeable(wu) && L.bakeable(a2.layers[0].entry.url) && L.bakeable(wu1) && !L.bakeable('https://x.example.com/map.png') && !L.bakeable('https://x.example.com/?bbox={west},{south}'));
ok('isBoxTemplate', L.isBoxTemplate(wu) && !L.isBoxTemplate('https://x.example.com/{z}/{x}/{y}.png'));

console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
