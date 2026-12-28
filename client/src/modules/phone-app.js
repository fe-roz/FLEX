// phone-app.js — the FLEX Field app (Android) for download, from the file on this computer (phone_api.js:
// android/FLEX-Field-<version>.apk). window._phoneApp.
//
// A box of its own at the end of Process → 4 · Send to phone (#phone_app_box): version, size and date of the file,
// a warning when it is older than the app this FLEX goes with, or that there is none here. Asked for again each time
// the pane opens.
//
//   _phoneApp.refresh()   ask the server again; resolves to its answer
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const show = (id, on, as) => { $(id).style.display = on ? as || 'block' : 'none'; };

  function paint(r) {
    const a = r && r.app;
    $('phone_app_info').textContent = !r ? 'The FLEX server did not answer.'
      : !a ? 'The app file is not on this computer. FLEX looks for android/FLEX-Field-<version>.apk in its own folder.'
      : `Version ${a.version} · ${(a.bytes / 1048576).toFixed(0)} MB · ${new Date(a.time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
    const warn = r && r.older ? `This is an older app: this FLEX goes with version ${r.expected}. Newer things on a map may not show on the phone.` : '';
    $('phone_app_warn').textContent = warn; show('phone_app_warn', warn);
    show('phone_app_link', a); show('phone_app_help', a);
  }
  async function refresh() {
    let r = null;
    try { const x = await fetch('/api/phone/app'); if (x.ok) r = await x.json(); } catch (_) {}
    paint(r);
    return r;
  }
  function start() {
    if (!$('phone_app_box')) return;
    const panel = $('exportCollapsible');
    if (panel) new MutationObserver(() => { if (panel.classList.contains('show')) refresh(); }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    refresh();
  }
  window._phoneApp = { refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
