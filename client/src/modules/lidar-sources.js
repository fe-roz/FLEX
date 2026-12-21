// lidar-sources.js — 📊 LiDAR › Sources: one card for each place point clouds come from, at the top of the LiDAR pane.
//
//   USGS 3DEP         the USGS footprints on the map (the switch that was "Show LiDAR Datasets" under Scene; L flips it
//                     too) and "Copy an area to this computer…" (opens Local LiDAR)
//   OpenTopography    its footprints on the map (was "Show OpenTopo Datasets" under Scene) and their status
//   Local LiDAR       the copies on this computer: how many, how many ready, the room they take; Open shows the
//                     Local LiDAR section (lidar-local.js), where the copies are made and loaded
//   Your own scans    the Entwine folder you link and serve (entwine-local.js; the block #ll-own of Local LiDAR)
//   LAN server        point clouds a LiDAR server on your network lists (the block #ll-lan-box of Local LiDAR)
//
// The cards hold the same controls as before (moved, ids and handlers kept), so every other file that reads or
// presses them works unchanged. Settings › Look › "LiDAR Sources cards" turns it off: every control goes back where
// it was (flex.lidar.sources = '0', kept on this computer).
// Each card's line (on, off, 2 copies · 1 ready …) is worked out only while the LiDAR pane is open: when it opens, on a
// switch's change, and every 3 s while it stays open (local reads only; the server is asked once when the pane opens).
//
// window._lidarSources = { on(), set(on), paint(), cards() }
(function () {
  'use strict';
  const w = window, doc = document, $ = id => doc.getElementById(id);
  const LS = 'flex.lidar.sources';
  const pane = $('lidarCollapsible'), wrap = pane && pane.querySelector('.lp-panel-wrap');
  if (!pane || !wrap) return;
  const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const fmtBytes = b => { b = +b || 0; return b >= 1e9 ? (b / 1e9).toFixed(b >= 1e10 ? 0 : 1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.round(b / 1e3) + ' KB'; };
  const on = () => { try { return localStorage.getItem(LS) !== '0'; } catch (_) { return true; } };

  // ── The section and its cards ──
  const sec = el('div', 'lp-section'); sec.id = 'lidar-sources';
  const head = el('div', 'lp-section-header'); head.innerHTML = '<span class="lp-section-arrow">▸</span> Sources';
  head.addEventListener('click', () => { if (w._lpToggle) w._lpToggle(head); });
  const body = el('div', 'lp-section-body open'); body.id = 'ls-body';
  sec.append(head, body);
  const CARDS = [
    { k: 'usgs', name: 'USGS 3DEP', note: 'USGS LiDAR over the US, streamed from the internet. Pick a footprint on the map to load its point cloud.' },
    { k: 'ot', name: 'OpenTopography', note: 'Point clouds OpenTopography hosts. Pick a footprint on the map to load one.' },
    { k: 'local', name: 'Local LiDAR', note: 'USGS LiDAR copied to this computer: loads without the internet.' },
    { k: 'own', name: 'Your own scans', note: '' },
    { k: 'lan', name: 'LAN server', note: '' },
  ];
  const C = {};
  CARDS.forEach(d => {
    const c = el('div', 'ls-card'); c.dataset.src = d.k;
    const top = el('div', 'ls-c1'), nm = el('span', 'ls-nm', d.name), st = el('span', 'ls-st');
    top.append(nm, st); c.appendChild(top);
    if (d.note) c.appendChild(el('div', 'ls-note', d.note));
    const slot = el('div', 'ls-slot'), btns = el('div', 'ls-btns');
    c.append(slot, btns); body.appendChild(c);
    C[d.k] = { card: c, st, slot, btns };
  });
  const btn = (k, text, fn, id) => { const b = el('button', 'll-btn', text); b.type = 'button'; if (id) b.id = id; b.addEventListener('click', fn); C[k].btns.appendChild(b); return b; };
  const openLocal = () => { if (w._lidarLocal) w._lidarLocal.open(); };
  btn('usgs', 'Copy an area to this computer…', openLocal, 'ls-usgs-copy');
  btn('local', 'Open Local LiDAR', openLocal, 'ls-local-open');
  const localLine = el('div', 'ls-note'); localLine.id = 'ls-local-line'; C.local.slot.appendChild(localLine);

  // ── Moving the existing controls in and back out (a marker stays where each came from) ──
  const moves = [];          // { node, card, mark }
  function plan() {
    if (moves.length) return true;
    const row = id => { const x = $(id); return x && x.closest('.lp-row'); };
    const found = [[row('lp-showlidar-chk'), 'usgs'], [row('lp-showopentopo-chk'), 'ot'], [$('ll-own'), 'own'], [$('ll-lan-box'), 'lan']];
    if (found.some(([n]) => !n)) return false;
    found.forEach(([node, k]) => moves.push({ node, card: k, mark: doc.createComment('lidar-sources: ' + k) }));
    return true;
  }
  let applied = null;
  function apply() {
    const want = on();
    if (!plan()) { sec.hidden = true; return; }                       // Local LiDAR not built yet: try again shortly
    if (want === applied) return;
    applied = want;
    if (want) {
      const host = $('lidarlocal-host');
      if (!sec.parentNode) wrap.insertBefore(sec, host || wrap.children[1] || null);
      moves.forEach(m => { if (m.node.parentNode && m.node.parentNode !== C[m.card].slot) { m.node.parentNode.insertBefore(m.mark, m.node); C[m.card].slot.appendChild(m.node); } });
      sec.hidden = false;
    } else {
      moves.forEach(m => { if (m.mark.parentNode) { m.mark.parentNode.insertBefore(m.node, m.mark); m.mark.remove(); } });
      sec.hidden = true;
    }
    paint();
  }

  // ── Each card's line ──
  let entwine = null;        // GET /api/entwine/config: null = not asked yet
  async function ask() {
    try { const r = await fetch('/api/entwine/config', { cache: 'no-store' }); const j = await r.json(); entwine = j && j.linked !== false ? j : { linked: false }; } catch (_) { entwine = { unknown: true }; }
    try { if (w._lidarLocal && w._lidarLocal.refresh) await w._lidarLocal.refresh(); } catch (_) {}
    paint();
  }
  const setSt = (k, text, tone) => { const s = C[k].st; if (s.textContent !== text) s.textContent = text; s.className = 'ls-st' + (tone ? ' ' + tone : ''); };
  function paint() {
    if (sec.hidden) return;
    const chk = id => { const x = $(id); return !!(x && x.checked); };
    setSt('usgs', chk('lp-showlidar-chk') ? 'footprints on' : 'footprints off', chk('lp-showlidar-chk') ? 'ok' : '');
    const ot = (($('lp-ot-status') || {}).textContent || '').trim();
    setSt('ot', chk('lp-showopentopo-chk') ? (ot || 'footprints on') : 'footprints off', chk('lp-showopentopo-chk') ? 'ok' : '');
    const L = w._lidarLocal && w._lidarLocal.state ? w._lidarLocal.state() : null;
    if (!L || L.avail == null) setSt('local', '…');
    else if (L.avail === false) setSt('local', 'not available', 'warn');
    else {
      const n = L.list.length, ready = L.list.filter(d => d.state === 'Ready').length, busy = L.list.some(d => d.job);
      setSt('local', n ? `${n} cop${n === 1 ? 'y' : 'ies'} · ${ready} ready` + (busy ? ' · working' : '') : 'none yet', busy ? 'run' : ready ? 'ok' : '');
      const s = L.status, t = s ? `${fmtBytes(s.used)} of ${fmtBytes(s.limit)} used` + (s.entwine && !s.entwine.found ? ' · Entwine not found (no builds)' : '') : '';
      if (localLine.textContent !== t) localLine.textContent = t;
    }
    if (!entwine) setSt('own', '…');
    else if (entwine.unknown) setSt('own', 'not available', 'warn');
    else if (entwine.linked === false) setSt('own', 'not linked');
    else setSt('own', entwine.enabled ? 'linked · served' : 'linked · not served', entwine.enabled ? 'ok' : 'warn');
    let lan = ''; try { lan = localStorage.getItem('flex.lanServer') || ''; } catch (_) {}
    setSt('lan', lan ? 'address set' : 'no address');
  }

  // ── Wiring ──
  const isOpen = () => pane.classList.contains('show');
  let tick = null;
  function watch() {
    clearInterval(tick); tick = null;
    if (!isOpen() || !on()) return;
    ask();
    tick = setInterval(() => { if (isOpen()) paint(); else { clearInterval(tick); tick = null; } }, 3000);
  }
  new MutationObserver(watch).observe(pane, { attributes: true, attributeFilter: ['class'] });
  body.addEventListener('change', () => setTimeout(paint, 0));
  body.addEventListener('click', e => { if (e.target.closest('#entwine-btn, #ll-lan-show')) setTimeout(ask, 1500); });

  function set(v) {
    try { localStorage.setItem(LS, v ? '1' : '0'); } catch (_) {}
    const box = $('lidar-sources-on'); if (box) box.checked = !!v;
    apply(); if (v) watch();
  }
  let tries = 0;
  const start = () => { apply(); if (!moves.length) { if (++tries < 40) setTimeout(start, 250); } else if (isOpen()) watch(); };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => setTimeout(start, 0)); else setTimeout(start, 0);

  const css = el('style');
  css.textContent = `
  #lidar-sources .ls-card { border: 1px solid rgba(255,255,255,.15); border-radius: 4px; padding: 5px 7px; margin: 4px 0; font-size: 11px; }
  #lidar-sources .ls-c1 { display: flex; gap: 6px; align-items: baseline; }
  #lidar-sources .ls-nm { flex: 1; min-width: 0; font-weight: 600; color: rgba(255,255,255,.9); }
  #lidar-sources .ls-st { font-size: 9.5px; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; padding: 0 6px; color: rgba(255,255,255,.7); white-space: nowrap; max-width: 60%; overflow: hidden; text-overflow: ellipsis; }
  #lidar-sources .ls-st.ok { border-color: #7bd88f; color: #7bd88f; } #lidar-sources .ls-st.warn { border-color: #ffb86b; color: #ffb86b; } #lidar-sources .ls-st.run { border-color: #8ab4f8; color: #8ab4f8; }
  #lidar-sources .ls-note { font-size: 10.5px; color: rgba(255,255,255,.55); margin: 2px 0; }
  #lidar-sources .ls-slot .lp-row { margin: 3px 0; } #lidar-sources .ls-slot .ll-h { display: none; }
  #lidar-sources .ls-btns { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; } #lidar-sources .ls-btns:empty { display: none; }
  html[data-look="instrument"] #lidar-sources .ls-card { border-color: var(--fx-line, #2d313a); border-radius: var(--fx-r, 2px); background: rgba(255,255,255,.02); }
  html[data-look="instrument"] #lidar-sources .ls-nm { text-transform: uppercase; letter-spacing: .05em; font-size: 10.5px; color: var(--fx-text, #eceef2); }
  html[data-look="instrument"] #lidar-sources .ls-st { border-radius: var(--fx-r, 2px); }
  html[data-look="instrument"] #lidar-sources .ls-st.ok { border-color: var(--fx-ok, #6fcf97); color: var(--fx-ok, #6fcf97); }
  html[data-look="instrument"] #lidar-sources .ls-st.warn { border-color: var(--fx-warn, #ffd166); color: var(--fx-warn, #ffd166); }
  html[data-look="instrument"] #lidar-sources .ls-note { color: var(--fx-muted, #969cab); }`;
  doc.head.appendChild(css);

  w._lidarSources = { on, set, paint, cards: () => CARDS.map(d => ({ k: d.k, status: C[d.k].st.textContent })) };
})();
