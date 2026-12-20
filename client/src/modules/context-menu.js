/**
 * context-menu.js — Right-click / long-press context menu for the Cesium globe.
 *
 * Adapted from another FLEX implementation (credits: THIRD_PARTY.md).
 * Extra services added: Windy, PeakFinder.
 * All constants are inlined — no external module dependencies.
 */

// ── Constants ─────────────────────────────────────────────────────────────────
const LONG_PRESS_MS     = 500;
const TOAST_DURATION_MS = 2000;
const RIGHT_DRAG_TOLERANCE_PX = 6;   // a right-press that moves further is a drag, not a click
// Web Mercator: metres per pixel at zoom 0 at the equator
const WEB_MERCATOR_C    = 156543;

// ── Pure helpers ──────────────────────────────────────────────────────────────

/**
 * Convert camera altitude to an approximate web-map zoom level (1–20).
 */
export function altitudeToZoom(altitude, lat = 0) {
  const latRad = (lat * Math.PI) / 180;
  const metersPerPixel = altitude / 512;
  const zoom = Math.log2((WEB_MERCATOR_C * Math.cos(latRad)) / metersPerPixel);
  return Math.round(Math.max(1, Math.min(20, zoom)));
}

/**
 * Format lat/lng for display.
 */
export function formatCoords(lat, lng, decimals = 6) {
  return `${lat.toFixed(decimals)}, ${lng.toFixed(decimals)}`;
}

/**
 * Build external-map URLs for a given position.
 * Returns an ordered object: { key: { name, url } }.
 */
export function generateExternalMapUrls(lat, lng, zoom) {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  const absLat  = Math.abs(lat).toFixed(4);
  const absLng  = Math.abs(lng).toFixed(4);

  return {
    calTopo:       { name: 'CalTopo',       url: `https://caltopo.com/map.html#ll=${lat},${lng}&z=${zoom}&b=mbt` },
    googleMaps:    { name: 'Google Maps',   url: `https://www.google.com/maps/@${lat},${lng},${zoom}z` },
    gaiaGPS:       { name: 'Gaia GPS',      url: `https://www.gaiagps.com/map/?loc=${zoom}/${lng}/${lat}` },
    windy:         { name: 'Windy',         url: `https://www.windy.com/?${lat.toFixed(4)},${lng.toFixed(4)},${zoom}` },
    weatherGov:    { name: 'Weather.gov',   url: `https://forecast.weather.gov/MapClick.php?lat=${lat}&lon=${lng}` },
    peakFinder:    { name: 'PeakFinder',    url: `https://www.peakfinder.org/?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}` },
    openStreetMap: { name: 'OpenStreetMap', url: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${zoom}/${lat.toFixed(4)}/${lng.toFixed(4)}` },
    bingMaps:      { name: 'Bing Maps',     url: `https://www.bing.com/maps?cp=${lat}~${lng}&lvl=${zoom}` },
    ngmdb:         { name: 'NGMDB Mapview', url: `https://ngmdb.usgs.gov/mapview/?center=${lng},${lat}&zoom=${zoom}` },
    geoHack:       { name: 'GeoHack',       url: `https://geohack.toolforge.org/geohack.php?params=${absLat}_${latDir}_${absLng}_${lngDir}` },
  };
}

// ── The ring (menu redesign) ─────────────────────────────────────────────────
// Right-click opens a ring of up to 8 actions around the spot; More… in its middle opens the full list
// below (everything it had before). Settings › Look › "Ring menu on right-click" off = the list at once.
export const RING_MAX = 8;
/**
 * The ring's buttons, in order (clockwise from the top), from what this spot offers.
 *   sel   the spot's own items (window._selMenu: { label, run, lead?, inv? })
 *   has   { project, section, measure } what is available
 *   act   { copy, point, line, section, measure, caltopo } the fixed actions (functions)
 * The spot's own leads / inventory / weather come first, then the fixed ones, then the spot's
 * selection items while there is room. → [{ key, label, title, run }]
 */
export function ringItems({ sel = [], has = {}, act = {} } = {}) {
  const out = [];
  const push = (key, label, title, run) => { if (typeof run === 'function' && out.length < RING_MAX) out.push({ key, label, title: title || label, run }); };
  const short = it => it.label.replace(/…$/, '').replace(/^Add inventory here \((.*)\)$/, 'Inventory at $1').replace(/^Add lead at /, 'Lead at ');
  sel.filter(it => it && it.lead).slice(0, 1).forEach(it => push('lead', short(it) + '…', it.label, it.run));
  sel.filter(it => it && it.inv).slice(0, 1).forEach(it => push('inv', short(it) + '…', it.label, it.run));
  sel.filter(it => it && !it.lead && !it.inv && /^Weather here/.test(it.label)).slice(0, 1).forEach(it => push('weather', 'Weather', it.label, it.run));
  push('copy', 'Copy coords', 'Copy the coordinates of this spot', act.copy);
  if (has.project) push('point', '＋ Point…', 'Draw a point in the project (then click where it goes)', act.point);
  if (has.project) push('line', '＋ Line…', 'Draw a line in the project', act.line);
  if (has.section) push('section', 'Section…', 'A LiDAR section: click its two ends', act.section);
  if (has.measure) push('measure', 'Depth', 'Depth measurement on or off (V)', act.measure);
  push('caltopo', 'CalTopo ↗', 'Open this spot in CalTopo', act.caltopo);
  const rest = sel.filter(it => it && !it.lead && !it.inv && !/^Weather here/.test(it.label));
  rest.slice().reverse().forEach(it => push('sel', it.label, 'Select ' + it.label, it.run));   // the most precise (station) first
  return out;
}
/** Where button k of n sits, around the centre (clockwise from the top), radius r. */
export function ringSpot(k, n, r) {
  const a = -Math.PI / 2 + (2 * Math.PI * k) / Math.max(1, n);
  return { x: Math.round(r * Math.cos(a)), y: Math.round(r * Math.sin(a)) };
}

// ── DOM factory ───────────────────────────────────────────────────────────────

export function createContextMenuElement({ document: doc = document } = {}) {
  const menu = doc.createElement('div');
  menu.id        = 'mapContextMenu';
  menu.className = 'map-context-menu';
  menu.innerHTML = `
    <div id="contextMenuSelect"></div>
    <div id="contextMenuLeads"></div>
    <div class="context-menu-coords" id="contextMenuCoords"
         data-action="copyCoords" title="Click to copy coordinates">--</div>
    <div class="context-menu-divider"></div>
    <div id="contextMenuLinks"></div>
  `;
  return menu;
}

// ── Controller ────────────────────────────────────────────────────────────────

export class ContextMenuController {
  constructor({ Cesium, cesiumViewer, document: doc = document, window: win = window } = {}) {
    this.Cesium        = Cesium;
    this.cesiumViewer  = cesiumViewer;
    this.document      = doc;
    this.window        = win;
    this.menuElement   = null;
    this.currentCoords = null;
    this.currentAltitude = null;
    this._boundHandlers  = {};
  }

  initialize() {
    // Create and mount the menu element
    this.menuElement = this.document.getElementById('mapContextMenu');
    if (!this.menuElement) {
      this.menuElement = createContextMenuElement({ document: this.document });
      this.document.body.appendChild(this.menuElement);
    }

    this._setupEventListeners();

    // Suppress Cesium's built-in right-click handler (camera tilt reset) so it
    // doesn't fight with our context menu.
    try {
      this.cesiumViewer.screenSpaceEventHandler.setInputAction(
        () => {},
        this.Cesium.ScreenSpaceEventType.RIGHT_CLICK
      );
    } catch (_) { /* viewer may not expose this in all builds */ }
  }

  _setupEventListeners() {
    const canvas = this.cesiumViewer.canvas;

    this._boundHandlers.contextMenu  = (e) => this._handleContextMenu(e);
    this._boundHandlers.clickOutside = (e) => this._handleClickOutside(e);
    this._boundHandlers.keydown      = (e) => this._handleKeydown(e);
    this._boundHandlers.menuClick    = (e) => this._handleMenuClick(e);

    // A right-drag (orbit, and anything else bound to it) ends with the
    // browser's contextmenu event on release, which would open the menu after
    // every orbit. Remember where the right button went down and how far it
    // has moved; only a click that stayed put opens the menu. Window capture
    // so the moves are seen whatever the canvas handlers do with them.
    this._rightDown = null;   // {x, y, moved}
    this._boundHandlers.ptrDown = (e) => {
      if (e.button === 2) this._rightDown = { x: e.clientX, y: e.clientY, moved: false };
    };
    this._boundHandlers.ptrMove = (e) => {
      const d = this._rightDown;
      if (d && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > RIGHT_DRAG_TOLERANCE_PX) {
        d.moved = true;
      }
    };
    // Windows fires contextmenu on release, macOS and Linux on press. On press
    // nothing is known yet, so the menu waits for the release (see below).
    this._pendingMenu = null;   // {x, y} while a press-time contextmenu waits
    this._boundHandlers.ptrUp = (e) => {
      if (e.button !== 2) return;
      const d = this._rightDown, pending = this._pendingMenu;
      this._pendingMenu = null;
      if (pending) {
        this._rightDown = null;
        if (!(d && d.moved)) this._showMenuAtPosition(pending.x, pending.y);
      }
    };
    this.window.addEventListener('pointerdown', this._boundHandlers.ptrDown, true);
    this.window.addEventListener('pointermove', this._boundHandlers.ptrMove, true);
    this.window.addEventListener('pointerup',   this._boundHandlers.ptrUp,   true);

    canvas.addEventListener('contextmenu', this._boundHandlers.contextMenu);
    this.document.addEventListener('click',   this._boundHandlers.clickOutside);
    this.document.addEventListener('keydown', this._boundHandlers.keydown);
    this.menuElement.addEventListener('click', this._boundHandlers.menuClick);

    this._setupLongPress(canvas);
  }

  _setupLongPress(canvas) {
    let longPressTimer = null;
    let touchStartPos  = null;
    const MOVE_THRESHOLD = 10; // px

    this._boundHandlers.touchStart = (e) => {
      if (e.touches.length !== 1) return;
      touchStartPos  = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      longPressTimer = setTimeout(() => {
        this._showMenuAtPosition(touchStartPos.x, touchStartPos.y);
      }, LONG_PRESS_MS);
    };

    this._boundHandlers.touchMove = (e) => {
      if (!touchStartPos || !longPressTimer) return;
      const dx = e.touches[0].clientX - touchStartPos.x;
      const dy = e.touches[0].clientY - touchStartPos.y;
      if (Math.sqrt(dx * dx + dy * dy) > MOVE_THRESHOLD) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    this._boundHandlers.touchEnd = () => {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      touchStartPos = null;
    };

    canvas.addEventListener('touchstart',  this._boundHandlers.touchStart,  { passive: true });
    canvas.addEventListener('touchmove',   this._boundHandlers.touchMove,   { passive: true });
    canvas.addEventListener('touchend',    this._boundHandlers.touchEnd,    { passive: true });
    canvas.addEventListener('touchcancel', this._boundHandlers.touchEnd,    { passive: true });
  }

  _handleContextMenu(e) {
    e.preventDefault();
    const d = this._rightDown;
    if (d && (e.buttons & 2)) {
      // Fired on press (macOS/Linux): decide on release.
      this._pendingMenu = { x: e.clientX, y: e.clientY };
      return;
    }
    this._rightDown = null;
    if (d && (d.moved ||
        Math.hypot(e.clientX - d.x, e.clientY - d.y) > RIGHT_DRAG_TOLERANCE_PX)) {
      return;   // it was a drag (orbit etc.), not a click
    }
    this._showMenuAtPosition(e.clientX, e.clientY);
  }

  _showMenuAtPosition(screenX, screenY) {
    const { Cesium, cesiumViewer: viewer } = this;

    // Convert viewport (clientX/clientY) coordinates to canvas-relative coordinates.
    // Cesium pick APIs expect coordinates relative to the canvas element, NOT the
    // browser viewport — the canvas may be offset from the viewport origin.
    const canvas  = viewer.canvas;
    const rect    = canvas.getBoundingClientRect();
    const canvasX = screenX - rect.left;
    const canvasY = screenY - rect.top;
    const canvasPos = new Cesium.Cartesian2(canvasX, canvasY);

    let lat, lng;

    // Primary: ray-cast against loaded terrain tiles (most accurate)
    try {
      const ray       = viewer.camera.getPickRay(canvasPos);
      const cartesian = ray && viewer.scene.globe.pick(ray, viewer.scene);
      if (cartesian && Cesium.defined(cartesian)) {
        const carto = Cesium.Cartographic.fromCartesian(cartesian);
        lat = Cesium.Math.toDegrees(carto.latitude);
        lng = Cesium.Math.toDegrees(carto.longitude);
      }
    } catch (_) { /* terrain tile may not yet be loaded */ }

    // Secondary: depth-buffer pick — works for 3D models / point clouds
    if (lat === undefined) {
      try {
        const cartesian = viewer.scene.pickPosition(canvasPos);
        if (cartesian && Cesium.defined(cartesian)) {
          const carto = Cesium.Cartographic.fromCartesian(cartesian);
          lat = Cesium.Math.toDegrees(carto.latitude);
          lng = Cesium.Math.toDegrees(carto.longitude);
        }
      } catch (_) { /* depth-testing may be unavailable */ }
    }

    // Final fallback: project camera straight down to the ellipsoid
    if (lat === undefined || lng === undefined) {
      const carto = viewer.scene.globe.ellipsoid.cartesianToCartographic(viewer.camera.positionWC);
      lat = Cesium.Math.toDegrees(carto.latitude);
      lng = Cesium.Math.toDegrees(carto.longitude);
    }

    const camCarto = viewer.scene.globe.ellipsoid.cartesianToCartographic(viewer.camera.positionWC);
    this.currentAltitude = camCarto.height;
    this.currentCoords   = { lat, lng };

    // On a cave object: a "Select" section on top (selection.js).
    this._selItems = [];
    try { if (typeof this.window._selMenu === 'function') this._selItems = this.window._selMenu(canvasPos) || []; } catch (e) { console.warn('[context-menu] select', e); }

    this._updateMenuContent();
    if (this._ringOn()) { this.hide(); this._showRing(screenX, screenY); return; }
    this._positionMenu(screenX, screenY);
    this.menuElement.classList.add('visible');
  }

  _ringOn() { try { return this.window.localStorage.getItem('flex.ring') !== '0'; } catch (_) { return true; } }
  /** The ring around (x, y); More… in the middle opens the full list there. */
  _showRing(x, y) {
    const doc = this.document, win = this.window;
    let ring = doc.getElementById('mapRing');
    if (!ring) {
      ring = doc.createElement('div'); ring.id = 'mapRing'; ring.className = 'map-ring'; ring.setAttribute('role', 'menu');
      doc.body.appendChild(ring);
      ring.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        e.stopPropagation();
        if (b.dataset.more) { const r = ring._at; this.hideRing(); this._positionMenu(r.x, r.y); this.menuElement.classList.add('visible'); return; }
        const it = (this._ring || [])[Number(b.dataset.i)];
        this.hideRing();
        if (it) { try { it.run(); } catch (err) { console.warn('[context-menu] ring', err); } }
      });
    }
    const has = { project: !!(win._pj && win._pj.pid && win._pjf && win._pjf.startDraw), section: !!(win._lidarSection && win._lidarSection.start), measure: typeof win._toggleMeasure === 'function' };
    const { lat, lng } = this.currentCoords, zoom = altitudeToZoom(this.currentAltitude, lat);
    const act = {
      copy: () => this._copyCoordinates(),
      point: () => win._pjf.startDraw('point', ''),
      line: () => win._pjf.startDraw('line', ''),
      section: () => win._lidarSection.start(),
      measure: () => win._toggleMeasure(),
      caltopo: () => win.open(generateExternalMapUrls(lat, lng, zoom).calTopo.url, '_blank', 'noopener'),
    };
    this._ring = ringItems({ sel: this._selItems || [], has, act });
    const R = 78, n = this._ring.length;
    // Keep the whole ring inside the window.
    const cx = Math.max(R + 70, Math.min(win.innerWidth - R - 70, x)), cy = Math.max(R + 24, Math.min(win.innerHeight - R - 24, y));
    ring._at = { x, y };
    ring.style.left = cx + 'px'; ring.style.top = cy + 'px';
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    ring.innerHTML = '<span class="map-ring-dot" style="left:' + (x - cx) + 'px;top:' + (y - cy) + 'px"></span>' +
      '<button type="button" class="map-ring-more" data-more="1" title="Everything for this spot (the full menu)">More…</button>' +
      this._ring.map((it, k) => { const p = ringSpot(k, n, R); return `<button type="button" class="map-ring-i" role="menuitem" data-i="${k}" data-key="${it.key}" title="${esc(it.title)}" style="left:${p.x}px;top:${p.y}px">${esc(it.label)}</button>`; }).join('');
    ring.classList.add('visible');
  }
  hideRing() { const r = this.document.getElementById('mapRing'); if (r) r.classList.remove('visible'); }

  _updateMenuContent() {
    const { lat, lng } = this.currentCoords;
    const selEl = this.menuElement.querySelector('#contextMenuSelect');
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const row = (it, i) => `<div class="context-menu-item" data-action="select" data-i="${i}"><span class="context-menu-text">${esc(it.label)}</span></div>`;
    if (selEl) {
      const items = (this._selItems || []).map((it, i) => [it, i]).filter(([it]) => !it.lead && !it.inv);
      selEl.innerHTML = items.length ? '<div class="context-menu-head">Select</div>' + items.map(([it, i]) => row(it, i)).join('') + '<div class="context-menu-divider"></div>' : '';
    }
    // Items with lead: true (flex-leads.js: Add lead at a station) get their own section.
    let leadEl = this.menuElement.querySelector('#contextMenuLeads');
    if (!leadEl && selEl) { leadEl = this.document.createElement('div'); leadEl.id = 'contextMenuLeads'; selEl.after(leadEl); }
    if (leadEl) {
      const items = (this._selItems || []).map((it, i) => [it, i]).filter(([it]) => it.lead);
      leadEl.innerHTML = items.length ? '<div class="context-menu-head">Leads</div>' + items.map(([it, i]) => row(it, i)).join('') + '<div class="context-menu-divider"></div>' : '';
    }
    // Items with inv: true (inventory.js: Add inventory here) are a section of their own, after the leads.
    let invEl = this.menuElement.querySelector('#contextMenuInv');
    if (!invEl && leadEl) { invEl = this.document.createElement('div'); invEl.id = 'contextMenuInv'; leadEl.after(invEl); }
    if (invEl) {
      const items = (this._selItems || []).map((it, i) => [it, i]).filter(([it]) => it.inv);
      invEl.innerHTML = items.length ? '<div class="context-menu-head">Inventory</div>' + items.map(([it, i]) => row(it, i)).join('') + '<div class="context-menu-divider"></div>' : '';
    }
    const zoom = altitudeToZoom(this.currentAltitude, lat);

    const coordsEl = this.menuElement.querySelector('#contextMenuCoords');
    if (coordsEl) coordsEl.textContent = formatCoords(lat, lng);

    const linksEl = this.menuElement.querySelector('#contextMenuLinks');
    if (linksEl) {
      const urls = generateExternalMapUrls(lat, lng, zoom);
      linksEl.innerHTML = Object.values(urls)
        .map(({ name, url }) =>
          `<a href="${url}" target="_blank" rel="noopener noreferrer"
              class="context-menu-item context-menu-link">
            <span class="context-menu-text">${name}</span>
            <span class="context-menu-external">↗</span>
          </a>`
        )
        .join('');
    }
  }

  _positionMenu(x, y) {
    const menu = this.menuElement;
    // Measure off-screen first
    menu.style.left = '0';
    menu.style.top  = '0';
    const { width, height } = menu.getBoundingClientRect();

    let left = x + 2;
    let top  = y + 2;
    if (left + width  > this.window.innerWidth  - 10) left = x - width  - 2;
    if (top  + height > this.window.innerHeight - 10) top  = y - height - 2;

    menu.style.left = `${Math.max(10, left)}px`;
    menu.style.top  = `${Math.max(10, top)}px`;
  }

  hide() {
    this.menuElement?.classList.remove('visible');
  }

  _handleClickOutside(e) {
    if (this.menuElement && !this.menuElement.contains(e.target)) this.hide();
    const r = this.document.getElementById('mapRing');
    if (r && !r.contains(e.target)) this.hideRing();
  }

  _handleKeydown(e) {
    if (e.key === 'Escape') { this.hide(); this.hideRing(); }
  }

  _handleMenuClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'copyCoords') this._copyCoordinates();
    if (btn.dataset.action === 'select') { const it = (this._selItems || [])[Number(btn.dataset.i)]; if (it) it.run(); }
    this.hide();
  }

  async _copyCoordinates() {
    if (!this.currentCoords) return;
    const text = formatCoords(this.currentCoords.lat, this.currentCoords.lng);
    try {
      await this.window.navigator.clipboard.writeText(text);
      this._showToast('Coordinates copied');
    } catch (e) {
      console.error('[context-menu] clipboard write failed:', e);
    }
  }

  _showToast(message) {
    let toast = this.document.getElementById('contextMenuToast');
    if (!toast) {
      toast = this.document.createElement('div');
      toast.id        = 'contextMenuToast';
      toast.className = 'context-menu-toast';
      this.document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('visible');
    setTimeout(() => toast.classList.remove('visible'), TOAST_DURATION_MS);
  }

  dispose() {
    const canvas = this.cesiumViewer?.canvas;
    if (canvas) {
      canvas.removeEventListener('contextmenu',  this._boundHandlers.contextMenu);
      canvas.removeEventListener('touchstart',   this._boundHandlers.touchStart);
      canvas.removeEventListener('touchmove',    this._boundHandlers.touchMove);
      canvas.removeEventListener('touchend',     this._boundHandlers.touchEnd);
      canvas.removeEventListener('touchcancel',  this._boundHandlers.touchEnd);
    }
    this.window.removeEventListener('pointerdown', this._boundHandlers.ptrDown, true);
    this.window.removeEventListener('pointermove', this._boundHandlers.ptrMove, true);
    this.window.removeEventListener('pointerup',   this._boundHandlers.ptrUp,   true);
    this.document.removeEventListener('click',   this._boundHandlers.clickOutside);
    this.document.removeEventListener('keydown', this._boundHandlers.keydown);
    if (this.menuElement) {
      this.menuElement.removeEventListener('click', this._boundHandlers.menuClick);
      this.menuElement.remove();
    }
    this.document.getElementById('contextMenuToast')?.remove();
    this.document.getElementById('mapRing')?.remove();
  }
}

// ── Factory ───────────────────────────────────────────────────────────────────

export function initializeContextMenu(options) {
  const controller = new ContextMenuController(options);
  controller.initialize();
  return controller;
}
