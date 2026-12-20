// anchor-card.js — the details panel (inspector.js, #flex-inspector) as a card beside what was clicked
// (menu redesign, piece 5).
//
// When a click on the map opens the details panel, the panel leaves its place on the right and sits beside
// the clicked thing, with a short line to it, and follows it as the camera moves:
//   - it goes to the other side of the thing near the right edge or the minimap, and stays inside the window;
//   - when the thing goes off screen, the card folds to a small tab on the nearest edge, with an arrow that
//     points to it; a click on the tab flies back;
//   - dragging the card by its header pins it where it is dropped (until something else is clicked);
//   - with the segment panel open, or when the thing has no place (nothing under the click), it stays on the
//     right as before.
// Settings › Look › "Card beside the selection" turns it off (the panel stays on the right).
//
// Where the thing is: the selected Cesium entity's position, else the point under the click on the map.
// Nothing is stored but the setting; nothing is sent anywhere.
//
// window._anchorCard = { on, set, anchor(), setAnchor(cartesian|null), tick(), pinned() }
(function () {
  'use strict';
  const KEY = 'flex.ins.anchor';
  const on = () => { try { return localStorage.getItem(KEY) !== '0'; } catch (_) { return true; } };
  const V = () => window.cesiumViewer, C = () => window.Cesium;
  const box = () => document.getElementById('flex-inspector');
  const GAP = 26, M = 8;

  let anchor = null, pinned = false, down = null, hooked = false, wasOpen = false, lastClick = 0;
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); line.id = 'anchor-line'; line.setAttribute('aria-hidden', 'true');
  line.innerHTML = '<line x1="0" y1="0" x2="0" y2="0"/><circle r="4" cx="0" cy="0"/>';
  const tab = document.createElement('button'); tab.type = 'button'; tab.id = 'anchor-tab'; tab.hidden = true; tab.title = 'Fly back to the selection';
  tab.innerHTML = '<span class="at-arrow">➜</span><span class="at-t"></span>';
  document.body.append(line, tab);

  const toWin = p => {
    const Ce = C(), v = V(); if (!Ce || !v || !p) return null;
    const f = Ce.SceneTransforms && (Ce.SceneTransforms.worldToWindowCoordinates || Ce.SceneTransforms.wgs84ToWindowCoordinates);
    if (!f) return null;
    // Behind the camera: not on screen (worldToWindowCoordinates can still answer for points behind it).
    try {
      const cam = v.camera; if (cam && cam.position && cam.direction && Ce.Cartesian3) {
        const d = Ce.Cartesian3.subtract(p, cam.position, new Ce.Cartesian3());
        if (Ce.Cartesian3.dot(d, cam.direction) <= 0) return null;
      }
    } catch (_) {}
    try { return f(v.scene, p) || null; } catch (_) { return null; }
  };
  const posOfSelected = () => {
    const v = V(), e = v && v.selectedEntity; if (!e || !e.position) return null;
    try { const Ce = C(); const t = (v.clock && v.clock.currentTime) || (Ce && Ce.JulianDate && Ce.JulianDate.now()); return e.position.getValue ? e.position.getValue(t) : e.position; } catch (_) { return null; }
  };
  const posUnder = (x, y) => {
    const v = V(), Ce = C(); if (!v || !Ce) return null;
    const r = v.scene.canvas.getBoundingClientRect(), w = new Ce.Cartesian2(x - r.left, y - r.top);
    try { if (v.scene.pickPositionSupported) { const p = v.scene.pickPosition(w); if (p) return p; } } catch (_) {}
    try { const ray = v.camera.getPickRay(w); return v.scene.globe.pick(ray, v.scene) || null; } catch (_) { return null; }
  };

  // A plain click on the map: where it was, once the details panel has had its say.
  window.addEventListener('pointerdown', e => {
    down = e.button === 0 && e.target && e.target.tagName === 'CANVAS' && !e.target.closest('#toolbar, #flex-dock, #flex-rail, #flex-inspector') ? { x: e.clientX, y: e.clientY, t: Date.now() } : null;
  }, true);
  window.addEventListener('pointerup', e => {
    const d = down; down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || Date.now() - d.t > 400) return;
    lastClick = Date.now();
    setTimeout(() => { setAnchor(posOfSelected() || posUnder(d.x, d.y)); }, 60);
  }, true);

  function setAnchor(p) { anchor = p || null; pinned = false; clearPlace(); tick(); }
  function clearPlace() {
    const b = box(); if (!b) return;
    b.classList.remove('ins-anchored', 'ins-offscreen', 'ins-pinned');
    b.style.left = ''; b.style.top = ''; b.style.right = '';
    line.style.display = 'none'; tab.hidden = true;
  }
  const rectOf = id => { const e = document.getElementById(id); if (!e) return null; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return null; const r = e.getBoundingClientRect(); return r.width ? r : null; };
  const hit = (a, b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  function tick() {
    const b = box();
    if (!b) return;
    const open = b.classList.contains('open');
    // Opened by something other than a click on the map (a list, G, a link): beside the selected entity if
    // there is one, else on the right as before.
    if (open && !wasOpen && Date.now() - lastClick > 700) { anchor = posOfSelected(); pinned = false; }
    wasOpen = open;
    if (!on() || !open || !anchor || b.classList.contains('with-dock')) { if (b.classList.contains('ins-anchored') || !tab.hidden) clearPlace(); return; }
    if (pinned) { line.style.display = 'none'; tab.hidden = true; return; }
    const s = toWin(anchor), W = window.innerWidth, H = window.innerHeight;
    b.classList.add('ins-anchored'); b.style.right = 'auto';
    const off = !s || s.x < 0 || s.y < 0 || s.x > W || s.y > H;
    b.classList.toggle('ins-offscreen', off);
    if (off) {
      line.style.display = 'none';
      // The tab: on the nearest edge, the arrow toward the thing.
      let x = s ? s.x : W / 2, y = s ? s.y : H / 2, ang = 0;
      if (s) { const cx = W / 2, cy = H / 2; ang = Math.atan2(s.y - cy, s.x - cx); }
      else { ang = Math.PI / 2; }
      x = Math.max(M + 60, Math.min(W - M - 60, x)); y = Math.max(M + 16, Math.min(H - M - 16, y));
      if (!s) { x = W / 2; y = H - M - 16; }
      tab.hidden = false;
      tab.style.left = x + 'px'; tab.style.top = y + 'px';
      tab.querySelector('.at-arrow').style.transform = `rotate(${ang}rad)`;
      tab.querySelector('.at-t').textContent = (b.querySelector('.ins-title') || {}).textContent || 'Selection';
      return;
    }
    tab.hidden = true;
    const w = b.offsetWidth || 360, h = b.offsetHeight || 200;
    const mm = rectOf('mini_map_container');
    let left = s.x + GAP, top = s.y - Math.min(60, h / 2);
    top = Math.max(52, Math.min(H - h - M, top));
    const right = () => ({ left, top, right: left + w, bottom: top + h });
    if (left + w > W - M || hit(right(), mm)) left = s.x - GAP - w;               // the other side
    if (left < M) left = Math.max(M, Math.min(W - w - M, s.x + GAP));              // no room either side: inside the window
    b.style.left = Math.round(left) + 'px'; b.style.top = Math.round(top) + 'px';
    // The line: from the thing to the card's near edge.
    const ex = left > s.x ? left : left + w, ey = Math.max(top + 14, Math.min(top + h - 14, s.y));
    line.style.display = 'block';
    const l = line.querySelector('line'), c = line.querySelector('circle');
    l.setAttribute('x1', s.x); l.setAttribute('y1', s.y); l.setAttribute('x2', ex); l.setAttribute('y2', ey);
    c.setAttribute('cx', s.x); c.setAttribute('cy', s.y);
  }

  tab.addEventListener('click', () => {
    const v = V(), Ce = C(); if (!v || !Ce || !anchor) return;
    try { v.camera.flyToBoundingSphere(new Ce.BoundingSphere(anchor, 120), { duration: 1.2 }); } catch (_) {}
  });

  // Drag the card by its header: it stays where it is dropped.
  document.addEventListener('mousedown', e => {
    const b = box(); if (!b || !b.classList.contains('ins-anchored') || b.classList.contains('ins-offscreen')) return;
    const h = e.target.closest && e.target.closest('#flex-inspector .ins-head');
    if (!h || e.target.closest('button') || e.button !== 0) return;
    e.preventDefault();
    const r = b.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => {
      pinned = true; b.classList.add('ins-pinned'); line.style.display = 'none';
      b.style.left = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - dx)) + 'px';
      b.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy)) + 'px';
    };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });

  // Every frame Cesium draws (the camera moved); before Cesium is there, a slow timer.
  function hook() {
    const v = V(); if (hooked || !v || !v.scene || !v.scene.postRender) return;
    hooked = true; v.scene.postRender.addEventListener(tick);
    if (v.selectedEntityChanged) v.selectedEntityChanged.addEventListener(() => setTimeout(() => { if (Date.now() - lastClick > 700) setAnchor(posOfSelected()); }, 0));
  }
  setInterval(() => { hook(); if (!hooked) tick(); }, 500);
  window.addEventListener('resize', tick);

  const st = document.createElement('style');
  st.textContent = `
  #flex-inspector.ins-anchored { max-height: min(70vh, calc(100% - 60px)); bottom: auto; transition: none; }
  #flex-inspector.ins-anchored .ins-grip { display: none; }
  #flex-inspector.ins-anchored .ins-head { cursor: move; }
  #flex-inspector.ins-offscreen { display: none !important; }
  #anchor-line { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 9499; display: none; overflow: visible; }
  #anchor-line line { stroke: var(--fx-accent, #ff9a62); stroke-width: 1.5; }
  #anchor-line circle { fill: none; stroke: var(--fx-accent, #ff9a62); stroke-width: 2; }
  #anchor-tab { position: fixed; z-index: 9500; transform: translate(-50%, -50%); display: inline-flex; gap: 6px; align-items: center; max-width: 220px; padding: 4px 10px;
    background: var(--fx-panel, rgba(16,18,26,.96)); color: var(--fx-text, #e8e8ee); border: 1px solid var(--fx-accent, #ff9a62); border-radius: var(--fx-r, 12px);
    font: 12px var(--fx-font, system-ui, sans-serif); cursor: pointer; }
  #anchor-tab[hidden] { display: none; }
  #anchor-tab .at-arrow { display: inline-block; color: var(--fx-accent, #ff9a62); }
  #anchor-tab .at-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`;
  document.head.appendChild(st);

  window._anchorCard = {
    on, set: v => { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (_) {} if (!v) clearPlace(); tick(); },
    anchor: () => anchor, setAnchor, tick, pinned: () => pinned,
  };
})();
