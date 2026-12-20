// The first-run layer order (cesium-viewer.js DEFAULT_LAYERS, setupLayerActivation): base maps at the bottom,
// overlays over them; a saved session's order is kept. A stand-in for Cesium's imagery stack: each add goes on top.
//   node tools/test_default_layers.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const cv = await import('../client/src/modules/cesium-viewer.js');
  const run = async savedSession => {
    const stack = [];                                   // index 0 = bottom (drawn first), as Cesium's imageryLayers
    const addCatalogLayer = async (name, show, alpha) => { const l = { name, show, alpha }; stack.push(l); return l; };
    const obs = () => ({ subscribe() {} });
    const Cesium = { knockout: { getObservable: obs } };
    cv.setupLayerActivation({ Cesium, viewModel: {}, layersReady: Promise.resolve(), savedSession, addCatalogLayer, subscribeLayerToSession() {}, renderLayerList() {},
      saveSession() {}, potreeViewer: { scene: { pointclouds: [] } }, applyPcMatrix() {}, getCaveImports: () => [], caveColourChanged() {} });
    await new Promise(r => setTimeout(r, 30));
    return stack;
  };
  let st = await run(null);
  const at = n => st.findIndex(l => l.name === n);
  ok('fresh setup: OpenStreetMaps at the bottom, shown', at('OpenStreetMaps') === 0 && st[0].show === true, st.map(l => l.name));
  ok('…Slope and NGMDB drawn over it', at('Slope Angle') > at('OpenStreetMaps') && at('NGMDB Mosaic') > at('OpenStreetMaps'), st.map(l => l.name));
  ok('…the base maps below the overlays', at('Bing Maps Aerial') < at('NGMDB Mosaic') && at('Bing Maps Aerial') < at('Slope Angle'));
  ok('…only OpenStreetMaps shown, 4 layers', st.length === 4 && st.filter(l => l.show).map(l => l.name).join() === 'OpenStreetMaps');
  // a saved session (top → bottom, as viewModel lists them): its order is kept, OpenStreetMaps on top as saved
  const saved = { layers: { layers: [{ name: 'OpenStreetMaps', show: true, alpha: 1 }, { name: 'Slope Angle', show: true, alpha: 0.5 }, { name: 'Bing Maps Aerial', show: false, alpha: 1 }] } };
  st = await run(saved);
  ok('saved session: its own order, untouched', st.map(l => l.name).join() === 'Bing Maps Aerial,Slope Angle,OpenStreetMaps' && st[1].alpha === 0.5, st.map(l => l.name));
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
