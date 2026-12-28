// Browser check of what a project keeps, in the whole app with a real Cesium globe and a made-up cave: nothing goes into the
// project before Save, Save writes only what changed, switching with something unsaved asks first, and a project opened again
// (or after a reload) has its caves where they were saved. Read from the project's own log on the disk, not only from the
// screen. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_save_switch.js [--shot folder]
'use strict';
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const CAVE = 'Example Cave';

(async () => {
  const { b, p, shot, PORT, LIB } = await require('./cave_app.js')();
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  /** Every line in the project's folder. */
  const log = (dir = LIB) => { const out = []; (function walk(d) { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.jsonl$/.test(e.name)) out.push(...fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(x => JSON.parse(x))); } })(dir); return out; };
  const files = l => l.filter(e => e.op === 'cavefile.set');
  const button = () => p.evaluate(() => { const x = document.getElementById('session_save_btn'); return (x.querySelector('.tb-l') || x).textContent.trim(); });
  const now = () => p.evaluate(n => { const c = window._ws.caves().find(x => x.name === n); return { pid: window._pj.pid, lat: c ? c.georef.lat : null, owns: !!(window._pj.pid && window._pjWs.owns(n)), mine: window._ws.recents().some(r => r.name === n), asking: !!document.querySelector('.pj-modal') }; }, CAVE);
  /** The cave stands somewhere else, as after dragging it: 0.001 degrees at a time. */
  const shift = n => p.evaluate(async ([name, n]) => { const w = window._ws, c = w.caves().find(x => x.name === name), g = Object.assign({}, c.georef, { lat: +(45.1234 + n * 0.001).toFixed(6) }); w.switching = true; try { w.removeCave(name); w.loadCave(name, c.text, g, null); } finally { w.switching = false; } await window._pjWs.badge(); }, [CAVE, n]);
  const lat = n => +(45.1234 + n * 0.001).toFixed(6);
  const save = () => p.evaluate(() => window._pjWs.save());
  /** Change the project; a question on the way is answered with the button that says so. */
  const go = async (pid, answer) => {
    await p.evaluate(pid => { window.__went = null; window._pj._setProject(pid).then(r => { window.__went = [r]; }); }, pid);
    let asked = null;
    await p.waitForFunction(() => window.__went || document.querySelector('.pj-modal'));
    if (await p.$('.pj-modal')) { asked = await p.textContent('.pj-modal'); if (answer) await p.click(`.pj-modal button:has-text("${answer}")`); }
    await p.waitForFunction(() => window.__went, null, { timeout: 90000 });
    return asked;
  };
  await p.evaluate(async port => { await fetch(`http://localhost:${port}/api/lib/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'other', name: 'Other test' }) }); }, PORT);

  // A cave loaded beside the project, then moved into it
  const first = log().length;
  await p.evaluate(() => window._pjWs.badge());
  ok('a cave loaded beside the project does not wait for Save', await button() === 'Save' && !(await now()).owns, await button());
  await p.evaluate(n => window._pjWs.moveCave(n, 'in'), CAVE);
  ok('moved into the project: one change waits, and nothing is in the project yet', await button() === 'Save · 1' && log().length === first, [await button(), log().length - first]);
  await save();
  let f = files(log());
  ok('Save puts it in once, with its place', f.length === 1 && f[0].file === CAVE && !!f[0].h && f[0].place.lat === lat(0) && await button() === 'Save', f);
  let n = log().length;
  await save();
  ok('Save again writes nothing', log().length === n, log().length - n);

  // Moved on the map
  await shift(1);
  ok('the cave moved: it waits, the project is as it was', await button() === 'Save · 1' && log().length === n, [await button(), log().length - n]);
  await save();
  f = log().slice(n);
  ok('Save writes that one change: the place, not the survey file again', log().length === n + 1 && files(log()).filter(e => e.place && e.place.lat === lat(1) && !e.h).length === 1, f);

  // Switching with something unsaved
  n = log().length; await shift(2);
  let asked = await go('other', 'Cancel'), s = await now();
  ok('switching with an unsaved change asks first', !!asked && asked.includes('1 change not saved') && asked.includes(CAVE), asked);
  ok('Cancel: still here, the change still waits', s.pid === 'big' && s.lat === lat(2) && await button() === 'Save · 1' && log().length === n, s);
  await go('other', 'Switch without them'); s = await now();
  ok('switched without it: the cave is put away and the project untouched', s.pid === 'other' && s.lat === null && log().length === n, s);
  asked = await go('big'); s = await now();
  ok('opened again: the cave is back where it was saved, and nobody is asked', !asked && s.lat === lat(1) && s.owns && await button() === 'Save', [asked, s]);
  await shift(3); await go('other', 'Save them, then switch'); s = await now();
  ok('saved, then switched: one more line', s.pid === 'other' && log().length === n + 1 && files(log()).some(e => e.place && e.place.lat === lat(3)), [s, log().length - n]);
  ok('nothing of it is in the other project', !files(log(path.join(LIB, '..', 'p-other'))).length);
  await go('big'); ok('and there again', (await now()).lat === lat(3), await now());

  // The same cave loaded at another place while no project is open
  const text = await p.evaluate(n => window._ws.caves().find(c => c.name === n).text, CAVE);
  await go(null);
  await p.evaluate(([n, t, la]) => { const w = window._ws; w.switching = true; try { w.loadCave(n, t, { mode: 'anchor', station: 'P0_0', survey: 'P0', lat: la, lon: -100.5678, elev: 600, declination: 0 }, null); } finally { w.switching = false; } }, [CAVE, text, lat(5)]);
  await go('big'); s = await now();
  ok('opening the project: its own place wins over the one loaded', s.lat === lat(3) && await p.evaluate(() => window._ws.caves().length) === 1 && await button() === 'Save', s);

  // Discard
  n = log().length; await shift(4); await p.evaluate(() => window._pjWs.discard()); s = await now();
  ok('Discard brings the saved place back and writes nothing', s.lat === lat(3) && await button() === 'Save' && log().length === n, s);

  // After a reload (cave_app.js forgets the open project at every load: said again here, as the browser kept it)
  const kept = await p.evaluate(() => { window._sessionSave(); return localStorage.getItem('flex.project'); });
  ok('the browser remembers the open project', kept === 'big', kept);
  await p.addInitScript(k => { localStorage.setItem('flex.project', k); }, kept);
  await p.reload();
  await p.waitForFunction(n => window._ws && window._pjWs && window._pj && window._pj.pid && !window._pjWsState.entering && window._ws.caves().some(c => c.name === n), CAVE, { timeout: 120000 });
  s = await now();
  ok('after a reload the cave is where it was saved, once', s.lat === lat(3) && s.owns && await p.evaluate(() => window._ws.caves().length) === 1, s);
  ok('and the reload wrote nothing', log().length === n, log().length - n); await shot('reload');

  // Out to My data
  await p.evaluate(n => window._pjWs.moveCave(n, 'out'), CAVE);
  ok('moved out to My data: waits for Save', await button() === 'Save · 1' && log().length === n, await button());
  await save(); s = await now(); f = files(log()).slice(-1)[0];
  ok('saved: out of the project, in My data, still on the map', f.removed === true && !s.owns && s.mine && s.lat === lat(3), [f, s]);

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
