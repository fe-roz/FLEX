/**
 * layers.js — Layer catalog and Knockout-bound viewModel.
 *
 * All imagery layers are managed through a two-tier system:
 *   LAYER_CATALOG  — the full set of available layers (never all loaded at once)
 *   active layers  — whatever is currently in cesiumViewer.imageryLayers
 *
 * flex.js decides which catalog entries are "active" (added to Cesium) based on
 * the saved session or the hardcoded defaults.  UI render + add/remove also live
 * in flex.js.  This module only owns the catalog definition and the low-level
 * Cesium add/remove helpers.
 */

// ---------------------------------------------------------------------------
// Reference set once by loadLayers()
// ---------------------------------------------------------------------------

import { refCatalog } from './ref-layers.js';

let imageryLayers = null;

// ---------------------------------------------------------------------------
// viewModel — Knockout-tracked state for the layer toolbar
// ---------------------------------------------------------------------------

export const viewModel = {
  showlidar:    false,
  showOpenTopo: false,
  googleMapsOn: false,
  usgsRef:      true,   // on by default; usgs-auto.js turns it on/off from each cloud's projection
  usgsRefAuto:  true,   // false once the person flips the switch by hand
  egm96:        false, // precise EGM96 geoid lookup (credits: THIRD_PARTY.md) — replaces fixed -32 m when on
  cesiumRender: true,  // toggle Cesium's render call each frame (false = Potree-only for perf testing)
  layers:       [],   // active ImageryLayer objects, top → bottom order

  raise: function (layer) {
    imageryLayers.raise(layer);
    updateLayerList();
  },
  lower: function (layer) {
    imageryLayers.lower(layer);
    updateLayerList();
  },
  canRaise: function (layerIndex) {
    return layerIndex > 0;
  },
  canLower: function (layerIndex) {
    return layerIndex >= 0 && layerIndex < imageryLayers.length - 1;
  }
};

// ---------------------------------------------------------------------------
// Layer catalog — full set of available layers (not all active by default)
// ---------------------------------------------------------------------------

const layerCatalog = [];
export { layerCatalog as LAYER_CATALOG };

function buildLayerCatalog() {
  layerCatalog.splice(0, layerCatalog.length);
  layerCatalog.push(
    // ── Base maps ──────────────────────────────────────────────────────────
    {
      name:  "Bing Maps Aerial",
      base:  true,   // a base map (what is under everything), not an overlay: the On screen pill (on-screen.js)
      alpha: 1.0,
      createProvider: () => Cesium.createWorldImageryAsync()
    },
    {
      name:  "Bing Maps Road",
      base:  true,   // a base map (what is under everything), not an overlay: the On screen pill (on-screen.js)
      alpha: 1.0,
      createProvider: () =>
        Cesium.createWorldImageryAsync({
          style: Cesium.IonWorldImageryStyle.ROAD
        })
    },
    {
      name:  "ArcGIS World Street Maps",
      base:  true,   // a base map (what is under everything), not an overlay: the On screen pill (on-screen.js)
      alpha: 1.0,
      createProvider: () =>
        Cesium.ArcGisMapServerImageryProvider.fromUrl(
          "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer"
        )
    },
    {
      name:  "OpenStreetMaps",
      base:  true,   // a base map (what is under everything), not an overlay: the On screen pill (on-screen.js)
      alpha: 1.0,
      createProvider: () => new Cesium.OpenStreetMapImageryProvider()
    },
    {
      name:  "USGS Shaded Relief",
      base:  true,   // a base map (what is under everything), not an overlay: the On screen pill (on-screen.js)
      alpha: 1.0,
      createProvider: () =>
        new Cesium.WebMapTileServiceImageryProvider({
          url:             "https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/WMTS",
          layer:           "USGSShadedReliefOnly",
          style:           "default",
          format:          "image/jpeg",
          tileMatrixSetID: "default028mm",
          maximumLevel:    19,
          credit:          "U. S. Geological Survey"
        })
    },
    // ── Overlays ───────────────────────────────────────────────────────────
    {
      name:  "Slope Angle",
      alpha: 1.0,
      createProvider: () =>
        new Cesium.UrlTemplateImageryProvider({
          url: new Cesium.Resource({
            url:   "https://caltopo.com/tile/sg/{z}/{x}/{y}.png",
            proxy: new Cesium.DefaultProxy("/proxy?url=")
          }),
          tilingScheme: new Cesium.WebMercatorTilingScheme(),
          maximumLevel: 18
        })
    },
    {
      name:  "US Karst Map",
      alpha: 1.0,
      createProvider: () =>
        new Cesium.UrlTemplateImageryProvider({
          url:          "https://tiles.arcgis.com/tiles/hoKRg7d6zCP8hwp2/arcgis/rest/services/Carbonate_Karst/MapServer/tile/{z}/{y}/{x}?blankTile=false",
          tilingScheme: new Cesium.WebMercatorTilingScheme(),
          maximumLevel: 18
        })
    },
    {
      name:  "Roads & Trails (OSM)",
      alpha: 0.6,
      // OSM tiles are CORS-enabled — no proxy needed.
      createProvider: () =>
        new Cesium.UrlTemplateImageryProvider({
          url:          "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
          tilingScheme: new Cesium.WebMercatorTilingScheme(),
          maximumLevel: 19,
          credit:       "© OpenStreetMap contributors"
        })
    },
    {
      name:  "NGMDB Mosaic",
      alpha: 1.0,
      createProvider: () => {
        const base = "https://ngmdb.usgs.gov/imagery/rest/services/mapview/ngmdbMosaic/ImageServer/exportImage";
        return new Cesium.UrlTemplateImageryProvider({
          customTags: {
            ngmdbProxy: (imageryProvider, x, y, level) => {
              const tilingScheme = imageryProvider.tilingScheme;
              const rect = tilingScheme.tileXYToNativeRectangle(x, y, level);
              return base +
                "?f=image" +
                "&bbox="    + rect.west + "," + rect.south + "," + rect.east + "," + rect.north +
                "&bboxSR=102100&imageSR=102100&size=512,512" +
                "&format=jpgpng" +
                '&mosaicRule={"ascending":true}';
            }
          },
          url:               "/proxy?url={ngmdbProxy}",
          tilingScheme:      new Cesium.WebMercatorTilingScheme(),
          tileWidth:         512,
          tileHeight:        512,
          maximumLevel:      12,
          enablePickFeatures: false
        });
      }
    },
    {
      name:  "Snow Depth",
      alpha: 1.0,
      createProvider: () =>
        new Cesium.UrlTemplateImageryProvider({
          url:          "https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export?bbox={westProjected}%2C{southProjected}%2C{eastProjected}%2C{northProjected}&bboxSR=102100&imageSR=102100&format=png32&transparent=true&layers=show%3A3&f=image",
          maximumLevel: 15
        })
    },
    {
      name:  "Sentinel-2 Cloudless 2023",
      alpha: 1.0,
      createProvider: () =>
        new Cesium.WebMapServiceImageryProvider({
          url: new Cesium.Resource({
            url:   "https://tiles.maps.eox.at/wms",
            proxy: new Cesium.DefaultProxy("/proxy?url=")
          }),
          layers:     "s2cloudless-2023",
          parameters: { format: "image/jpeg", transparent: "false" },
          maximumLevel: 15,
          credit: "EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2023)"
        })
    },
    // ── Reference (ref-layers.js): mines, mining claims, roads with names, motor vehicle use, hot springs, fossils ──
    ...refCatalog()
  );
}

// ---------------------------------------------------------------------------
// Layer list helpers
// ---------------------------------------------------------------------------

function updateLayerList() {
  const n = imageryLayers.length;
  viewModel.layers.splice(0, viewModel.layers.length);
  // Push highest index first so viewModel.layers[0] = topmost (rendered last)
  for (let i = n - 1; i >= 0; --i) {
    viewModel.layers.push(imageryLayers.get(i));
  }
}

/**
 * Internal: add a catalog layer to imageryLayers and Knockout-track it. createProvider is the catalog entry's
 * function. A layer added hidden does not make its provider yet (making one can ask its server for metadata,
 * as the Bing ones do): a hidden layer goes online only once it is shown. Until then it is a layer whose
 * provider is still to come (Cesium's ImageryLayer.fromProviderAsync), which the globe ignores while hidden.
 * Returns the ImageryLayer, or null on failure.
 */
async function addLayerOption(name, createProvider, alpha, show) {
  const opts = { show: Cesium.defaultValue(show, true), alpha: Cesium.defaultValue(alpha, 1.0) };
  try {
    let layer, wake = null, failed = false;
    const say = () => { const A = window._pjApi; if (A && A.toast) A.toast(`“${name}” could not be loaded (its server did not answer). Reload FLEX to try again.`); };
    if (opts.show) {
      // Made with its show state, not added shown and hidden afterwards: a layer added shown asks its server
      // for tiles at once and ties them to the globe's tiles (globe-watchdog.js has the story).
      layer = new Cesium.ImageryLayer(await Promise.resolve(createProvider()), opts);
    } else {
      const shown = new Promise(resolve => { wake = resolve; });
      layer = Cesium.ImageryLayer.fromProviderAsync(shown.then(() => createProvider()), opts);
      // Its server could not be reached when it was shown: hidden again and said, not left half-made on the
      // globe (a layer that never gets its provider would hold back every new globe tile).
      layer.errorEvent.addEventListener(error => {
        console.error(`[layers] could not show "${name}": ${(error && error.message) || error}`);
        failed = true;
        say();
        layer.show = false;
      });
    }
    imageryLayers.add(layer);
    layer.name  = name;
    Cesium.knockout.track(layer, ["alpha", "show", "name"]);
    if (wake) Cesium.knockout.getObservable(layer, "show").subscribe(on => {
      if (on && wake) { const w = wake; wake = null; w(); }
      else if (on && failed) { say(); setTimeout(() => { layer.show = false; }, 0); }   // it cannot be made a second time
    });
    updateLayerList();
    return layer;
  } catch (error) {
    console.error(`[layers] error creating "${name}": ${error}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * loadLayers() — removes Cesium's auto-added default imagery layer and builds
 * the catalog.  Does NOT add any active layers — flex.js is responsible for
 * deciding which catalog entries to activate (based on saved session or defaults).
 */
export async function loadLayers() {
  imageryLayers = cesiumViewer.imageryLayers;

  // Remove whatever default layer Cesium added (typically Bing via Ion token).
  while (imageryLayers.length > 0) {
    imageryLayers.remove(imageryLayers.get(0), false /* don't destroy */);
  }

  buildLayerCatalog();
}

/**
 * addCatalogLayer(name, show, alpha)
 * Looks up a catalog entry by name, creates its provider, and adds it to the
 * active Cesium imagery stack.  Returns the ImageryLayer or null on failure.
 * Safe to call if the layer is already active — returns the existing layer.
 */
export async function addCatalogLayer(name, show = true, alpha = 1.0) {
  const def = layerCatalog.find(d => d.name === name);
  if (!def) {
    console.warn('[layers] Unknown catalog layer:', name);
    return null;
  }
  // Return existing layer if already active
  for (let i = 0; i < imageryLayers.length; i++) {
    if (imageryLayers.get(i).name === name) return imageryLayers.get(i);
  }
  return addLayerOption(name, def.createProvider, alpha, show);
}

/**
 * removeCatalogLayer(layer)
 * Removes an active ImageryLayer from the Cesium stack and updates viewModel.
 */
export function removeCatalogLayer(layer) {
  if (!imageryLayers || !layer) return;
  imageryLayers.remove(layer, true /* destroy provider */);
  updateLayerList();
}

export { updateLayerList };
