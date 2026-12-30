// Service worker: serves the app and every imported map from the phone, so
// nothing needs a network connection after the first visit.
//
//   ./                         the map list
//   maps/<id>/viewer.html      the FLEX viewer, filled in for that map
//   maps/<id>/libs/...         the viewer's libraries
//   maps/<id>/terrain.glb ...  the map's own files, stored by app.js
'use strict';

const BUILD = '__BUILD__';                 // replaced by tools/build_iphone_app.js
const APP_CACHE = 'flex-app-' + BUILD;
const MAP_CACHE = 'flex-maps';             // never cleared by an app update
const APP_FILES = __APP_FILES__;

// A Home Screen app has no back button.
const BACK_LINK = '<a href="../../" style="pointer-events:auto;display:inline-block;padding:4px 14px 8px 0;' +
  'color:#7fdfff;text-decoration:none;font-size:15px">‹ Maps</a>';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    await cache.addAll(APP_FILES.map(file => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(name => name.startsWith('flex-app-') && name !== APP_CACHE);
    await Promise.all(old.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith(respond(url));
});

async function respond(url) {
  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  const [, mapId, file] = /^maps\/([A-Za-z0-9-]+)\/(.+)$/.exec(path) || [];

  if (file === 'viewer.html') return viewerPage(mapId);
  if (file && !file.startsWith('libs/')) {
    return (await fromCache(MAP_CACHE, path)) || new Response('Not found', { status: 404 });
  }
  const appFile = file || path || './';
  return (await fromCache(APP_CACHE, appFile)) || fetch(url.href);
}

async function fromCache(cacheName, path) {
  const cache = await caches.open(cacheName);
  return cache.match(new URL(path, self.registration.scope).href);
}

/** The viewer with its placeholders filled in for this map, as MainActivity.kt does on Android. */
async function viewerPage(mapId) {
  const info = await mapJson(mapId, 'map.json');
  const caves = await mapJson(mapId, 'caves.json');
  if (!info || !caves) return Response.redirect(self.registration.scope);

  const has = name => info.files.includes(name);
  const fileOr = (name, missing) => JSON.stringify(has(name) ? name : missing);
  const viewerObject = async (dataFile, infoFile) =>
    has(dataFile) && has(infoFile) ? (await mapJson(mapId, infoFile)).viewer || null : null;

  const values = {
    '"PLACEHOLDER_GLB_B64"': '"terrain.glb"',
    '"PLACEHOLDER_TEX_B64"': fileOr('tex_sat.jpg', ''),
    '"PLACEHOLDER_HS_B64"': fileOr('tex_hs.jpg', ''),
    '"PLACEHOLDER_HSB_B64"': fileOr('tex_hsb.jpg', ''),
    '"PLACEHOLDER_SLOPE_B64"': fileOr('tex_slope.jpg', ''),
    '"PLACEHOLDER_EXTRA_B64"': '{}',                 // read from tex_x1.jpg ... by the viewer
    '"PLACEHOLDER_WALLS_B64"': fileOr('walls.bin', ''),
    PLACEHOLDER_CAVES_JSON: scriptJson(caves),
    PLACEHOLDER_DOCS_JSON: 'null',                   // read from docs.json by the viewer
    PLACEHOLDER_RIDGE_JSON: scriptJson(await ridgeObject(mapId, has)),
    PLACEHOLDER_FEATURES_JSON: has('features.json') ? '"features.json"' : 'null',
    PLACEHOLDER_TREES_JSON: scriptJson(await viewerObject('trees.bin', 'trees.json')),
    PLACEHOLDER_BRUSH_JSON: scriptJson(await viewerObject('brush.bin', 'brush.json')),
  };

  let html = await (await fromCache(APP_CACHE, 'viewer.html')).text();
  // One pass, so text inside a map's data is never mistaken for a placeholder.
  html = html.replace(new RegExp(Object.keys(values).join('|'), 'g'), placeholder => values[placeholder]);
  html = html.replace('<div id="title-bar">', '$&' + BACK_LINK);
  html = html.replace('<head>', '$&<script>window.FF_PHONE_APP = true</script>');      // pins and private things (libs/my-things.js)
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function mapJson(mapId, file) {
  const stored = await fromCache(MAP_CACHE, `maps/${mapId}/${file}`);
  return stored ? stored.json() : null;
}

/** JSON that is safe inside a <script>: no text in it can close the tag. */
function scriptJson(value) { return JSON.stringify(value).replace(/</g, '\\u003c'); }

/** The map's ridgewalking files by name, or null for a map without them. */
async function ridgeObject(mapId, has) {
  if (!has('ridge_points.bin')) return null;
  const nameOf = file => (has(file) ? file : null);
  const info = has('ridge.json') ? await mapJson(mapId, 'ridge.json') : {};
  return {
    version: 1, counts: info.counts || {}, depthCap: 20,
    points: 'ridge_points.bin', patches: nameOf('ridge_patches.bin'), shapes: nameOf('ridge_shapes.bin'),
    features: nameOf('ridge_features.json'), marks: nameOf('ridge_marks.json'),
  };
}
