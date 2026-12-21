// globe-watchdog.js — bring the globe back when it does not appear at startup.
//
// Two ways the globe can stay missing (a black screen with stars), both fixed here:
//
// 1. The world terrain for a root tile failed to load. Cesium asks for the two
//    level-0 terrain tiles once; if a request fails (no network yet after the
//    computer wakes, a hiccup at the terrain server), the tile is marked failed
//    for good, because a root tile has no parent to borrow terrain from. Half
//    the globe, or all of it, then never shows and nothing retries. Here the
//    globe's tiles are asked for again, with growing waits (2 s, 4 s, ... 60 s),
//    and at once when the browser says it is back online.
//
// 2. A map layer stalls. Cesium makes a level-0 tile drawable in the frame a
//    layer's picture for it finishes loading (if the terrain mesh is in by
//    then), or once every layer has finished, even by failing. At startup a
//    picture from the browser's cache often arrives before the terrain mesh is
//    built, so that chance is missed; the globe then waits for every other
//    layer, and one layer whose tile server never answers keeps it away for
//    good. That layer can even be a hidden one: its level-0 pictures stay
//    attached to the tiles when the layer was added shown and hidden right
//    away. Or one that is not in the layer list any more: the viewer's own
//    first layer, removed at startup, left its pictures on the tiles. Here a
//    hidden or removed layer in the way is detached from the tiles (a hidden
//    one is attached again when it is shown), and a shown one is switched off and on,
//    which is what fixes it by hand: Cesium never hides already-drawn level-0
//    tiles when a layer is shown again, so the layer stays shown and fills in
//    whenever its server answers. If the globe is still missing after that,
//    all its tiles are built again.
//
// For anything else it writes one line starting with "[globe]" to the console:
// what the root tiles, the terrain, the camera and the layers were doing.
// window.flexGlobeReport() writes that line on demand.
//
// Uses Cesium internals (globe._surface._levelZeroTiles, tile and imagery
// states, QuadtreePrimitive.invalidateAllTiles, the tile provider's
// _onLayerRemoved), checked against Cesium 1.122 and 1.130;
// on any surprise it does nothing.
(function () {
  'use strict';
  const CHECK_MS = 1000;       // how often to look
  const STUCK_MS = 6000;       // how long a tile may wait before a layer is nudged
  const MAX_NUDGES = 8;        // layer nudges per page load
  const RETRY_FIRST_MS = 2000, RETRY_MAX_MS = 60000, MAX_RETRIES = 30;   // terrain re-asks

  let stuckSince = 0, nudges = 0, told = false, lastFrame = -1;
  let retries = 0, nextRetryAt = 0, lastTerrainError = '', hookedProvider = null;

  // Imagery states (Cesium ImageryState): UNLOADED 0, TRANSITIONING 1, RECEIVED 2, TEXTURE_LOADED 3, READY 4,
  // FAILED 5, INVALID 6, PLACEHOLDER 7. (Until Dec 2026 this took 3, 4, 5 for the settled ones.)
  const settled = im => !im || im.state === 4 || im.state === 5 || im.state === 6;
  // QuadtreeTileLoadState.FAILED 3; TerrainState.FAILED 0.
  const rootFailed = t => !!t && !t.renderable && (t.state === 3 || (t.data && t.data.terrainState === 0));

  function retryWait(n) { return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * Math.pow(2, n)); }

  // The layers whose picture for one of these tiles has not settled. kind 'shown': in the layer list and shown.
  // kind 'loose': hidden, or not in the list at all (removed from it with its pictures left on the tiles, as
  // happened to the viewer's own first layer) - nothing will ever finish or remove those pictures.
  function stalledLayers(v, tiles, kind) {
    const out = new Set();
    for (const tile of tiles) {
      const imagery = (tile.data && tile.data.imagery) || [];
      for (const ti of imagery) {
        const im = ti.loadingImagery;                  // (a picture already there does not count for Cesium while this one loads)
        if (!im || settled(im)) continue;
        const l = im.imageryLayer;
        if (!l) continue;
        const shown = !!l.show && v.imageryLayers.indexOf(l) >= 0;
        if (shown === (kind === 'shown')) out.add(l);
      }
    }
    return [...out];
  }
  const layerNames = layers => layers.map(l => '"' + (l.name || 'a layer') + '"').join(', ');

  // Take layers' pictures off the loaded tiles, as Cesium does when a layer is hidden or removed.
  function detach(v, layers) {
    const tp = v.scene.globe._surface && v.scene.globe._surface.tileProvider;
    if (!tp || typeof tp._onLayerRemoved !== 'function') return false;
    for (const l of layers) tp._onLayerRemoved(l, v.imageryLayers.indexOf(l));
    return true;
  }

  // Keep the last terrain error (Cesium's own message), for the [globe] line.
  function hookTerrainErrors(globe) {
    const tp = globe.terrainProvider;
    if (!tp || tp === hookedProvider || !tp.errorEvent || !tp.errorEvent.addEventListener) return;
    hookedProvider = tp;
    tp.errorEvent.addEventListener(err => {
      lastTerrainError = String((err && err.message) || err || '').slice(0, 200);
      // With a listener Cesium no longer prints the error itself: keep it in the console.
      console.warn('[globe] terrain: ' + lastTerrainError);
    });
  }

  // One line with everything that says why there is no globe.
  function report(v) {
    const globe = v.scene.globe, parts = [];
    const roots = globe._surface && globe._surface._levelZeroTiles;
    if (!Array.isArray(roots) || !roots.length) parts.push('no root tiles yet');
    else {
      const st = ['start', 'loading', 'done', 'failed'];
      parts.push('root tiles: ' + roots.map(t => (t.renderable ? 'drawn' : 'not drawn') + ' (' + (st[t.state] || t.state) +
        ', terrain ' + (t.data ? (t.data.vertexArray ? 'in' : (t.data.terrainState === 0 ? 'failed' : 'waiting')) : 'none') + ')').join(', '));
    }
    parts.push('globe ' + (globe.show ? 'shown' : 'HIDDEN'));
    parts.push('terrain provider ' + (globe.terrainProvider ? globe.terrainProvider.constructor.name : 'none') +
      (lastTerrainError ? ' (last error: ' + lastTerrainError + ')' : ''));
    if (retries) parts.push('terrain asked again ' + retries + 'x');
    try {
      const c = v.camera.positionCartographic;
      const ok = c && isFinite(c.height) && isFinite(c.latitude) && isFinite(c.longitude);
      if (!ok) parts.push('camera position NOT A NUMBER');
      else {
        const g = globe.getHeight(c);
        parts.push('camera ' + Math.round(c.height) + ' m' + (g === undefined ? ', ground not loaded' : ', ' + Math.round(c.height - g) + ' m above ground') +
          (v.scene.cameraUnderground ? ', UNDERGROUND' : '') + ', pitch ' + Math.round(v.camera.pitch * 180 / Math.PI) + '°');
      }
    } catch (_) { parts.push('camera unreadable'); }
    const lz = v.imageryLayers, names = [];
    for (let i = 0; i < lz.length; i++) { const l = lz.get(i); names.push((l.name || 'layer ' + i) + (l.show ? '' : ' (hidden)') + (l.ready === false ? ' (not ready)' : '')); }
    parts.push('layers: ' + (names.join(', ') || 'none'));
    parts.push('online ' + (navigator.onLine !== false ? 'yes' : 'NO'));
    return '[globe] ' + parts.join('; ');
  }

  // Ask for every globe tile again (the failed root tiles included).
  function reaskTerrain(v, why) {
    const s = v.scene.globe._surface;
    if (!s || typeof s.invalidateAllTiles !== 'function') return false;
    retries++;
    nextRetryAt = Date.now() + retryWait(retries);
    console.warn('[globe] the world terrain did not load' + (lastTerrainError ? ' (' + lastTerrainError + ')' : '') +
      ' - asking for it again' + (why ? ' (' + why + ')' : '') + ', try ' + retries);
    s.invalidateAllTiles();
    stuckSince = 0;
    return true;
  }

  function check() {
    const v = window.cesiumViewer;
    if (!v || v.isDestroyed()) return;
    const globe = v.scene.globe;
    if (!globe) return;
    hookTerrainErrors(globe);
    if (!globe.show) { stuckSince = 0; return; }
    // Only while frames are being drawn (a background tab draws none: nothing to judge).
    const frame = v.scene.frameState && v.scene.frameState.frameNumber;
    if (frame === lastFrame) return;
    lastFrame = frame;
    const roots = globe._surface && globe._surface._levelZeroTiles;
    const rootsOk = Array.isArray(roots) && roots.length;
    const now = Date.now();
    // 1. A root tile whose terrain failed never comes back by itself: ask again.
    if (rootsOk && roots.some(rootFailed)) {
      if (!nextRetryAt) nextRetryAt = now + RETRY_FIRST_MS;      // first sighting: a short grace
      if (now >= nextRetryAt && retries < MAX_RETRIES) reaskTerrain(v);
      return;
    }
    if (rootsOk && retries && roots.every(t => t && t.renderable) && nextRetryAt) {
      console.warn('[globe] the world terrain is back after ' + retries + ' tr' + (retries > 1 ? 'ies' : 'y'));
      nextRetryAt = 0;
    }
    // No globe at all: no root tile drawable (or none made yet).
    const notDrawn = rootsOk ? roots.filter(t => t && !t.renderable) : [];
    if (rootsOk && notDrawn.length < roots.length) { stuckSince = 0; return; }
    if (!stuckSince) { stuckSince = now; return; }
    if (now - stuckSince < STUCK_MS || nudges >= MAX_NUDGES) return;
    const stuckSince0 = stuckSince;
    // 2. Terrain is in (it has a mesh) but a layer's picture is still loading.
    const withMesh = notDrawn.filter(t => t.data && t.data.vertexArray);
    nudges++; stuckSince = now;
    // a. A hidden layer, or one no longer in the list, in the way: off the tiles with it.
    const loose = stalledLayers(v, withMesh, 'loose');
    const gone = loose.filter(l => v.imageryLayers.indexOf(l) < 0), hiddenOnes = loose.filter(l => !gone.includes(l));
    if (loose.length && detach(v, loose)) {
      if (hiddenOnes.length) console.warn('[globe] no globe yet: the hidden layer' + (hiddenOnes.length > 1 ? 's ' : ' ') + layerNames(hiddenOnes) +
        ' never answered and held it back - set aside until shown');
      if (gone.length) console.warn('[globe] no globe yet: ' + gone.length + ' layer' + (gone.length > 1 ? 's' : '') +
        ' no longer in the list still held it back - cleared');
    }
    // b. A shown layer: off and on (it stays shown and fills in when its server answers).
    let layers = stalledLayers(v, withMesh, 'shown');
    if (!layers.length && loose.length) return;
    if (!layers.length) {
      // Something else: say what, once, for the bug report. Then the by-hand fix (a shown layer off and
      // on), and from the third time on every globe tile is built again.
      if (!told) { told = true; console.warn(report(v) + ' (no globe after ' + Math.round((now - stuckSince0) / 1000) + ' s)'); }
      if (nudges >= 3 && withMesh.length) {
        console.warn('[globe] still no globe - building its tiles again');
        v.scene.globe._surface.invalidateAllTiles();
        return;
      }
      layers = [];
      for (let i = 0; i < v.imageryLayers.length; i++) { const l = v.imageryLayers.get(i); if (l.show) layers.push(l); }
      if (!layers.length) return;
    }
    console.warn('[globe] no globe yet: waiting on ' + layerNames(layers) +
      ' - showing the globe without ' + (layers.length > 1 ? 'them' : 'it') + ' until ' + (layers.length > 1 ? 'they load' : 'it loads'));
    // Cesium notices show changes once per frame, so the off and the on must
    // land in different frames.
    for (const l of layers) l.show = false;
    setTimeout(() => { for (const l of layers) l.show = true; }, 250);
  }

  // Back online with a root tile still failed: ask at once.
  window.addEventListener('online', () => {
    try {
      const v = window.cesiumViewer, roots = v && v.scene.globe._surface && v.scene.globe._surface._levelZeroTiles;
      if (Array.isArray(roots) && roots.some(rootFailed)) reaskTerrain(v, 'back online');
    } catch (_) { /* stay out of the way */ }
  });

  window.flexGlobeReport = () => { const v = window.cesiumViewer; const line = v ? report(v) : '[globe] no viewer'; console.warn(line); return line; };

  // Hook the terrain errors as soon as the viewer exists (the startup failures come in its first frames).
  let early = 0;
  const hookEarly = () => {
    try { const v = window.cesiumViewer; if (v && !v.isDestroyed()) { hookTerrainErrors(v.scene.globe); clearInterval(early); return true; } } catch (_) { clearInterval(early); return true; }
    return false;
  };
  if (!hookEarly()) early = setInterval(hookEarly, 50);
  setInterval(() => { try { check(); } catch (e) { /* Cesium changed: stay out of the way */ } }, CHECK_MS);
})();
