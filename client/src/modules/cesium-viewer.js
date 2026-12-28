// The Cesium viewer: creation and options, camera field of view, InfoBox sandbox,
// globe and scene settings (translucency, collision, camera controller), the optional
// photorealistic 3D tileset, and activation of the imagery layers (saved session or
// first-run defaults).
// Moved out of flex.js unchanged (flex.js split, wave 3; see client/src/README.md).
//
// Pure:  cesiumViewerOptions(Cesium, terrainProvider), DEFAULT_LAYERS, GLOBE_TRANSLUCENCY
// Setup (Cesium passed in, never imported):
//   setupCesiumViewer({ Cesium, terrainProvider })              -> viewer  (also window.cesiumViewer)
//   setupInfoBox({ cesiumViewer })
//   setupCesiumScene({ Cesium, cesiumViewer })                  -> { scene, canvas, ellipsoid }
//   setupCameraController({ cesiumViewer })                     (called just before cesium-interactions)
//   addPhotorealisticTileset({ Cesium, cesiumViewer })          (async; never throws)
//   setupLayerActivation({ Cesium, viewModel, layersReady, savedSession, addCatalogLayer,
//     subscribeLayerToSession, renderLayerList, saveSession, potreeViewer, applyPcMatrix,
//     getCaveImports, caveColourChanged })
//   showTerrainTrouble(terrainTrouble(err, token))              (terrainTrouble is pure)
// terrainProvider is made in flex.js (`await Cesium.createWorldTerrainAsync()` stays there:
// the browser tests rewrite that exact text to a flat terrain).

import { restoreUsgsRef, applyAutoUsgsRef, isAutoWrite } from "./usgs-auto.js";

// Options for new Cesium.Viewer; the render loop is ours (render-loop.js).
export function cesiumViewerOptions(Cesium, terrainProvider) {
  return {
    useDefaultRenderLoop: false,
    terrainProvider,
    // No layer of the viewer's own: it made one (Bing aerial through Cesium ion) that asked its server for
    // tiles at every start, only for layers.js to remove it; its pictures stayed on the globe's root tiles
    // and, when that server was slow, kept the globe (or its eastern half) from showing. layers.js adds ours.
    baseLayer: false,
    animation: false,
    baseLayerPicker: false,
    timeline: false,
    navigationHelpButton: false,
    terrainShadows: Cesium.ShadowMode.DISABLED,
  };
}

// Globe translucency: front faces fade in between 400 m and 1000 m (near 0.7, far 1).
export const GLOBE_TRANSLUCENCY = { nearDistance: 400.0, nearAlpha: 0.0, farDistance: 1000.0, farAlpha: 1.0, nearValue: 0.7, farValue: 1 };

// First-run layer stack (bottom -> top). Only OSM is visible; the others are in the list but off.
// Bottom → top (each one is added on top of the last): the base maps first, then the overlays over them, so
// switching Slope or NGMDB on shows it over OpenStreetMaps. (Until Dec 2026 OpenStreetMaps came last and was
// drawn over the overlays on a fresh setup.) Saved sessions keep their own order.
export const DEFAULT_LAYERS = [
  { name: 'OpenStreetMaps',   show: true,  alpha: 1.0 },
  { name: 'Bing Maps Aerial', show: false, alpha: 1.0 },
  { name: 'NGMDB Mosaic',     show: false, alpha: 1.0 },
  { name: 'Slope Angle',      show: false, alpha: 1.0 },
];

// Why Cesium's terrain did not come, in words for a person. err: what createWorldTerrainAsync threw; token: the key in use.
export function terrainTrouble(err, token) {
  const code = err && err.statusCode, t = String(token || '').trim();
  const fix = 'Put your own key from ion.cesium.com/tokens (a free account) in Tokens.js, in FLEX’s folder, then reload the page.';
  if (!t || /^Paste/i.test(t)) return { title: 'No Cesium key yet: the ground is flat', text: fix };
  if (code === 401) return { title: 'Cesium does not accept the key in Tokens.js: the ground is flat', text: 'It may be mistyped, cut short or deleted. ' + fix };
  if (code === 403 || code === 404) return { title: 'The Cesium key in Tokens.js can’t open Cesium World Terrain: the ground is flat', text: 'Add Cesium World Terrain to My Assets at ion.cesium.com and let the key use it, then reload the page.' };
  return { title: 'Cesium’s terrain can’t be reached: the ground is flat', text: 'Check the internet connection, then reload the page.' + (code ? ` (Cesium answered ${code}.)` : '') };
}

// The note on the map, until it is closed.
export function showTerrainTrouble({ title, text }) {
  const d = document.createElement('div'), h = document.createElement('b'), p = document.createElement('div'), x = document.createElement('button');
  d.id = 'terrain-trouble'; d.setAttribute('role', 'alert');
  d.style.cssText = 'position:fixed;left:50%;bottom:44px;transform:translateX(-50%);z-index:5000;max-width:min(520px,90vw);padding:10px 40px 10px 14px;background:rgba(24,28,34,.96);color:#e8ece9;border:1px solid #d9a441;border-radius:6px;font-size:13px;line-height:1.4;';
  h.textContent = title; p.textContent = text;
  x.type = 'button'; x.textContent = '×'; x.title = 'Close'; x.setAttribute('aria-label', 'Close');
  x.style.cssText = 'position:absolute;top:4px;right:8px;background:none;border:0;color:inherit;font-size:18px;cursor:pointer;';
  x.addEventListener('click', () => d.remove());
  d.append(h, p, x);
  document.body.appendChild(d);
}

export function setupCesiumViewer({ Cesium, terrainProvider }) {
  window.cesiumViewer = new Cesium.Viewer('cesiumContainer', cesiumViewerOptions(Cesium, terrainProvider));
  window.cesiumViewer.camera.frustum.fov = (90*Cesium.Math.PI)/180;
  return window.cesiumViewer;
}

// Cesium's InfoBox uses a sandboxed iframe that blocks scripts by default.
// Remove the sandbox entirely so entity description HTML renders correctly.
export function setupInfoBox({ cesiumViewer }) {
  const infoBoxFrame = cesiumViewer.infoBox?.frame;
  if (infoBoxFrame) {
    infoBoxFrame.removeAttribute("sandbox");
  }
}

// Scene/globe settings and the canvas focus.
export function setupCesiumScene({ Cesium, cesiumViewer }) {
  const scene = cesiumViewer.scene;
  scene.screenSpaceCameraController.enableCollisionDetection = false;
  const canvas = cesiumViewer.canvas;
  canvas.setAttribute("tabindex", "0"); // needed to put focus on the canvas
  canvas.onclick = function () {
    canvas.focus();
  };
  const ellipsoid = scene.globe.ellipsoid;
  const T = GLOBE_TRANSLUCENCY;
  scene.globe.translucency.enabled = true;
  scene.globe.translucency.frontFaceAlphaByDistance = new Cesium.NearFarScalar(
    T.nearDistance, T.nearAlpha, T.farDistance, T.farAlpha);
  scene.globe.translucency.frontFaceAlphaByDistance.nearValue = T.nearValue;
  scene.globe.translucency.frontFaceAlphaByDistance.farValue = T.farValue;
  return { scene, canvas, ellipsoid };
}

// Disable the default event handlers except translate/zoom/tilt/look (rotate is ours).
export function setupCameraController({ cesiumViewer }) {
  const scene = cesiumViewer.scene;
  scene.screenSpaceCameraController.enableRotate = false;
  scene.screenSpaceCameraController.enableTranslate = true;
  scene.screenSpaceCameraController.enableZoom = true;
  scene.screenSpaceCameraController.enableTilt = true;
  scene.screenSpaceCameraController.enableLook = true;
}

// Google photorealistic 3D tiles, added hidden (primitives[0]); the "Google Maps" switch shows it.
export async function addPhotorealisticTileset({ Cesium, cesiumViewer }) {
  try {
    const tileset = await Cesium.createGooglePhotorealistic3DTileset();
    cesiumViewer.scene.primitives.add(tileset);
    cesiumViewer.scene.primitives._primitives[0].show = false;
  } catch (error) {
    console.log(`Error creating tileset: ${error}`);
  }
}

// Activate layers - either from the saved session or the first-run defaults.
// loadLayers() only strips Cesium's built-in layer and builds the catalog; it adds
// nothing to the scene. We add layers here so the session controls exactly which catalog
// entries are in the active stack.
export function setupLayerActivation({
  Cesium, viewModel, layersReady, savedSession, addCatalogLayer, subscribeLayerToSession, renderLayerList,
  saveSession, potreeViewer, applyPcMatrix, getCaveImports, caveColourChanged,
}) {
  layersReady.then(async () => {
    const savedLayers = savedSession?.layers?.layers;

    if (savedLayers?.length) {
      // Session exists: re-add saved layers.  They're stored top->bottom in
      // viewModel order, so add in reverse so index-0 ends up on top.
      for (let i = savedLayers.length - 1; i >= 0; i--) {
        const { name, show, alpha } = savedLayers[i];
        const layer = await addCatalogLayer(name, show, alpha);
        if (layer) subscribeLayerToSession(layer);
      }
      restoreUsgsRef(viewModel, savedSession.layers);   // old sessions (no manual flag) stay automatic
    } else {
      // No session: add the default active layers (bottom -> top order).
      for (const d of DEFAULT_LAYERS) {
        const layer = await addCatalogLayer(d.name, d.show, d.alpha);
        if (layer) subscribeLayerToSession(layer);
      }
    }

    // Subscribe viewModel-level settings that should persist + live-update loaded clouds
    Cesium.knockout.getObservable(viewModel, 'usgsRefAuto').subscribe(auto => {
      if (auto) applyAutoUsgsRef(viewModel, potreeViewer.scene.pointclouds, console.log);
      saveSession();
    });
    ['usgsRef', 'egm96'].forEach(key => {
      Cesium.knockout.getObservable(viewModel, key).subscribe(() => {
        // A hand flip of the switch is a manual choice; the automatic one stops.
        if (key === 'usgsRef' && !isAutoWrite()) viewModel.usgsRefAuto = false;
        saveSession();
        potreeViewer.scene.pointclouds.forEach(applyPcMatrix);
        // The height filter's ground grid was binned under the old Z matrix: bin it again.
        if (window._hagStore && window._hagStore.rebin) window._hagStore.rebin();
        // Caves follow the point clouds' datum shift (_pcDatumDz).
        getCaveImports().forEach((imp, i) => { if (imp.georef) window._rerenderCave(i); });
        caveColourChanged();
      });
    });

    renderLayerList();
  });
}
