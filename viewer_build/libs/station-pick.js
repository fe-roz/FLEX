/* station-pick.js -- "Pick on map" of the portable viewer / FLEX Field: a tap on the map fills in a station, instead of
 * typing its name (viewer.html ffStationInput; the computer's is client/src/modules/station-pick.js). Exposes window.StationPick.
 *
 * The window steps aside and the map moves as always. A tap rings the nearest station of that cave, whatever else is under
 * the finger, and for a rope draws it to there (rig-ropes.js preview). "Use A7" in the bar, or a second tap on it, takes it;
 * another tap picks another, since a finger is wider than the space between two stations.
 *
 * Battery: draws when a tap changes something, nothing in between.
 */
(function (root) {
  'use strict';
  const REACH_PX = 48, AGAIN_PX = 28;
  let now = null, ring = null;
  function ringAt(st) {
    if (!ring) {
      const c = document.createElement('canvas'); c.width = c.height = 96;
      const g = c.getContext('2d'); [['rgba(0,0,0,.8)', 14], ['#ffe600', 8]].forEach(([s, w]) => { g.beginPath(); g.arc(48, 48, 36, 0, 2 * Math.PI); g.strokeStyle = s; g.lineWidth = w; g.stroke(); });
      ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true, sizeAttenuation: false }));
      ring.renderOrder = 6; ring.raycast = function () {}; scene.add(ring);
    }
    ring.visible = !!st;
    if (st) { ring.position.copy(st.pos); const u = 30 * 2 * Math.tan(camera.fov * Math.PI / 360) / (renderer.domElement.clientHeight || 1); ring.scale.set(u, u, 1); }
    requestRender(); wakeRender();
  }
  /** Ask for a station of the cave. title: what for; skip: the button that goes on without one; not: the station that can't be it;
   *  preview(station | null). → Promise<its name, or null> */
  function start({ cave, title, skip, not, preview }) {
    if (now) now.stop(null);
    return new Promise(resolve => {
      const bar = el('div', 'sp-bar'), text = el('div', 'sp-title', title), row = el('div', 'fp-row'), use = el('button', 'fp-btn active', ''), back = el('button', 'fp-btn', skip || 'Back');
      const card = infoPanel.classList.contains('open');
      use.id = 'sp-use'; back.id = 'sp-back'; use.hidden = true;
      row.append(back, use); bar.append(text, row); document.body.appendChild(bar);
      infoPanel.classList.remove('open');            // the card would cover half the map
      const stop = name => {
        if (!now) return;
        now = null; bar.remove(); ringAt(null); if (preview) preview(null);
        if (card) infoPanel.classList.add('open');
        resolve(name);
      };
      use.addEventListener('click', () => stop(now.at.name)); back.addEventListener('click', () => stop(null));
      now = { cave: cave || '', not, stop, at: null, take(st) { now.at = st; use.hidden = false; use.textContent = 'Use ' + st.name; ringAt(st); if (preview) preview(st); } };
    });
  }
  /** Every tap on the map while picking (viewer.html onPointerTap): x, y on the map. */
  function tap(x, y, rect) {
    const v = new THREE.Vector3(), near = [];
    const scr = st => { v.copy(st.pos).project(camera); return v.z > 1 || v.z < -1 ? Infinity : Math.hypot((v.x + 1) / 2 * rect.width - x, (1 - v.y) / 2 * rect.height - y); };
    if (now.at && scr(now.at) <= AGAIN_PX) { now.stop(now.at.name); return; }
    stationMap.forEach(st => {
      if (!st.name || (st.cave || '') !== now.cave || st === now.not || FlexFx.tapFactor(st.pos) < 0.2) return;
      const d = scr(st); if (d <= REACH_PX) near.push([d, camera.position.distanceTo(st.pos), st]);
    });
    if (!near.length) { showToast('No station there. Tap closer to one'); return; }
    const best = Math.min(...near.map(q => q[0])) + 4;             // as good as on top of each other: the one in front
    now.take(near.filter(q => q[0] <= best).sort((a, b) => a[1] - b[1])[0][2]);
  }
  root.StationPick = { start, tap, on: () => !!now };
})(window);
