// Browser check of 📁 Project at work, in the whole app with a real Cesium globe and made-up projects: unsaved changes with
// Save and Discard, the number tiles opening their panels, the CalTopo map's row, what CalTopo lacks as a KML and what it
// has twice, a cave taken out of the project, and the list of projects: search, order, opening one from its card and its
// outline on the map. Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_project_rows.js [--shot folder]
'use strict';
const fs = require('fs');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const CAVE = 'Example Cave', LON = -100.567, LAT = 45.124, M = 1 / 111320;
const mark = (name, c) => `<Placemark><name>${name}</name>${c.length > 1 ? `<LineString><coordinates>${c.map(x => x.join(',')).join(' ')}</coordinates></LineString>` : `<Point><coordinates>${c[0].join(',')}</coordinates></Point>`}</Placemark>`;
const WAY = [[LON, LAT], [LON + 0.001, LAT + 0.001], [LON + 0.002, LAT]], SPOT = [[LON, LAT + 0.002]], SINK = [[LON + 0.001, LAT + 0.002]];
// The made-up CalTopo map: the spot 5 m off and spelled another way, the line as it is, and a sink of the same name 200 m off.
const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Sample map</name>${mark('example SPOT', [[SPOT[0][0], SPOT[0][1] + 5 * M]])}${mark('Example way', WAY)}${mark('Example sink', [[SINK[0][0], SINK[0][1] + 200 * M]])}</Document></kml>`;

(async () => {
  const { b, p, shot, PORT, LIB } = await require('./cave_app.js')({ log: [
    { op: 'group.set', group: 'g1', name: 'Sample folder' },
    { op: 'feature.set', feature: 'f1', kind: 'point', name: 'Example spot', coords: SPOT },
    { op: 'feature.set', feature: 'f2', kind: 'line', name: 'Example way', coords: WAY },
    { op: 'feature.set', feature: 'f3', kind: 'point', name: 'Example sink', group: 'g1', coords: SINK },
    { op: 'lead.set', lead: 'L1', target: 'station:c1:P5_5', fields: { status: 'open', desc: 'Made up' } },
  ] });
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  const until = async (f, a, ms = 30000) => { for (const t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(150)) if (await p.evaluate(f, a)) return true; return false; };
  const log = () => fs.readFileSync(LIB + '/' + fs.readdirSync(LIB).filter(f => /^log-/.test(f) && f !== 'log-t.jsonl')[0], 'utf8').split('\n').filter(Boolean).map(x => JSON.parse(x));
  const text = s => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent : ''; }, s);
  /** A button in the pane or a dialog, by its words. */
  const press = (where, t) => p.evaluate(([w, t]) => { const x = [...document.querySelectorAll(w + ' button')].find(e => e.textContent.includes(t)); if (!x) throw new Error('no button ' + t + ' in ' + w); x.click(); }, [where, t]);
  const pane = () => p.evaluate(() => { if (!document.querySelector('#projectCollapsible.show')) window._rail.open('#projectCollapsible'); });
  const place = () => p.evaluate(n => { const c = window._ws.caves().find(x => x.name === n); return c ? c.georef.lat : null; }, CAVE);
  const shift = n => p.evaluate(async ([name, n]) => { const w = window._ws, c = w.caves().find(x => x.name === name), g = Object.assign({}, c.georef, { lat: +(45.1234 + n * 0.001).toFixed(6) }); w.switching = true; try { w.removeCave(name); w.loadCave(name, c.text, g, null); } finally { w.switching = false; } await window._pjWs.badge(); }, [CAVE, n]);

  // Unsaved changes
  await p.evaluate(async n => { await window._pjWs.moveCave(n, 'in'); }, CAVE); await pane();
  ok('a waiting change is said in the pane, by name', await until(() => { const e = document.querySelector('.pjx-unsaved'); return e && /Unsaved changes · 1/.test(e.textContent) && /Example Cave/.test(e.textContent); }), await text('#pj-panel'));
  await press('.pjx-unsaved', 'Save into the project');
  ok('Save there puts it in, and the box goes', await until(() => !document.querySelector('.pjx-unsaved') && !!window._pj.P.cavefiles['Example Cave']) && log().filter(e => e.op === 'cavefile.set').length === 1);
  ok('it is the cave that had that name, not a second one: its lead stays with it', await p.evaluate(() => { const l = window.FlexLib.liveCaves(window._pj.P); return l.length === 1 && l[0].id === 'c1' && l[0].name === 'Example Cave' && window._pjApi.caveFor(window._caveImports[0], 'P5') === 'c1'; }), await p.evaluate(() => window.FlexLib.liveCaves(window._pj.P).map(c => [c.id, c.name])));
  const n0 = log().length; await shift(2);
  ok('the cave moved: it waits', await until(() => /moved: Example Cave/.test((document.querySelector('.pjx-unsaved') || {}).textContent)), await text('.pjx-unsaved')); await shot('unsaved');
  await press('.pjx-unsaved', 'Discard'); await p.waitForSelector('.pj-modal'); const asked = await text('.pj-modal'); await press('.pj-modal', 'Cancel');
  ok('Discard asks first, and Cancel keeps it', /Discard 1 change\?/.test(asked) && await place() === 45.1254 && !!await p.$('.pjx-unsaved'), asked);
  await press('.pjx-unsaved', 'Discard'); await p.waitForSelector('.pj-modal'); await press('.pj-modal', 'Discard them');
  ok('discarded: back at its saved place, nothing written', await until(n => { const c = window._ws.caves().find(x => x.name === n); return c && c.georef.lat === 45.1234 && !document.querySelector('.pjx-unsaved'); }, CAVE) && log().length === n0, [await place(), log().length - n0]);

  // The numbers
  ok('the tiles count what is there', await until(() => { const t = [...document.querySelectorAll('.pjx-pane .pjx-stat')].map(e => e.textContent).join('|'); return /1caves/.test(t) && /6000stations/.test(t) && /1open leads/.test(t) && /3points/.test(t); }), await text('.pjx-stats'));
  for (const [go, id] of [['caves', 'caveCollapsible'], ['leads', 'leadsCollapsible'], ['docs', 'docsCollapsible'], ['surface', 'featuresCollapsible']]) {
    await pane(); await p.waitForSelector(`.pjx-stat[data-go="${go}"]`, { state: 'visible' }); await p.click(`.pjx-stat[data-go="${go}"]`);
    ok(`the ${go} tile opens its panel`, await until(id => { const e = document.getElementById(id); return e.classList.contains('show') && e.offsetParent !== null; }, id));
  }

  // The CalTopo map
  await p.route(/\/proxy\?url=.*caltopo/, r => r.fulfill({ contentType: 'application/vnd.google-earth.kml+xml', body: KML }));
  await pane(); await p.evaluate(async () => { await window._pjApi.record('layer.set', { layer: 'l1', kind: 'caltopo', url: 'https://caltopo.com/m/XMPL1', name: 'Sample map', interval: 0 }); window._pjApi.render(); });
  ok('the project\'s CalTopo map has its row, not loaded yet', await until(() => /CalTopo map XMPL1/.test((document.querySelector('.pjx-ct') || {}).textContent) && /Load/.test(document.querySelector('.pjx-ct').textContent)), await text('.pjx-ct'));
  await press('.pjx-ct', 'Load');
  ok('loaded: its features are counted', await until(() => /3 features/.test((document.querySelector('.pjx-ct') || {}).textContent)), await text('.pjx-ct'));
  ok('one of ours is not in it: same name but 200 m off', await until(() => /1 of 3 surface features not in CalTopo/.test((document.querySelector('.pjx-unm') || {}).textContent)), await text('.pjx-unm')); await shot('caltopo');
  const [dl] = await Promise.all([p.waitForEvent('download'), press('.pjx-unm', 'Download them')]), kml = fs.readFileSync(await dl.path(), 'utf8');
  ok('the KML has that one alone, in its folder', /Example sink/.test(kml) && /Sample folder/.test(kml) && !/Example way/.test(kml) && !/Example spot/.test(kml), kml.slice(0, 600));
  await p.evaluate(() => window._rail.open('#featuresCollapsible')); await p.waitForSelector('[data-tool="dups"]', { state: 'attached' }); await p.evaluate(() => document.querySelector('[data-tool="dups"]').click());
  await p.waitForSelector('.pj-modal .sc-dup [data-i]'); const dups = await p.$$eval('.pj-modal .sc-dup b', a => a.map(e => e.textContent));
  ok('the two it has are listed as duplicates', dups.sort().join() === 'Example spot,Example way', dups);
  await p.evaluate(() => { const c = [...document.querySelectorAll('.pj-modal .sc-dup')].find(e => /Example way/.test(e.textContent)).querySelector('[data-i]'); c.click(); }); await press('.pj-modal', 'Remove ticked');
  ok('only the ticked one leaves the project', await until(() => { const l = window.FlexLib.liveFeatures(window._pj.P).map(f => f.name).sort().join(); return l === 'Example sink,Example way'; }), await p.evaluate(() => window.FlexLib.liveFeatures(window._pj.P).map(f => f.name)));

  // A cave out of the project
  const remove = () => p.evaluate(n => { window._pjWs.caveMenu(n, true).find(x => x[0] === 'Remove from project')[1](); }, CAVE);
  const inIt = () => p.evaluate(n => { const f = window._pj.P.cavefiles[n]; return !!f && !f.removed; }, CAVE);
  await remove(); await p.waitForSelector('.pj-modal'); await press('.pj-modal', 'Cancel'); ok('removing a cave asks; Cancel keeps it', await inIt());
  await remove(); await p.waitForSelector('.pj-modal'); await press('.pj-modal', 'Remove from project');
  ok('removed: out of the project, its file still in the history', await until(n => { const f = window._pj.P.cavefiles[n]; return !f || f.removed; }, CAVE) && log().filter(e => e.op === 'cavefile.set').length === 2);

  // The list of projects
  await p.evaluate(async port => { for (const [id, name] of [['aa', 'Aspen sample'], ['zz', 'Zebra sample']]) await fetch(`http://localhost:${port}/api/lib/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name }) }); window._pj.projects = await (await fetch('/api/lib/projects')).json(); }, PORT);
  await p.evaluate(() => { window._pjWs.discard && window._pjWs.discard(); return window._pj._setProject(null, { keep: true }); }); await pane();
  const cards = () => p.$$eval('.pjx-card', a => a.filter(e => e.style.display !== 'none').map(e => e.querySelector('b').textContent.trim()));
  ok('a card for each project, the one just open first', await until(() => document.querySelectorAll('.pjx-card').length === 3 && /Big test/.test(document.querySelector('.pjx-card b').textContent)), await cards());
  await p.selectOption('.pjx-sort', 'name'); ok('in the order of their names', (await cards()).join() === 'Aspen sample,Big test,Zebra sample', await cards());
  await p.waitForSelector('.pjx-q', { state: 'visible' }); await p.click('.pjx-q'); await p.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('pjx-q')); await p.keyboard.type('zeb');
  ok('the search leaves the one that matches', (await cards()).join() === 'Zebra sample', await cards()); await shot('projects');
  await p.keyboard.press('Escape'); ok('Esc clears it', (await cards()).length === 3, await cards());
  ok('the big one\'s outline is on the map', await until(() => { const d = window._pjxState.ds, e = d && d.show && d.entities.getById('pjx-fp-big'); return !!(e && e.polyline); }));
  await p.click('.pjx-card[data-id="big"] .pj-sub'); ok('a click on its card selects its outline', await until(() => { const e = window.cesiumViewer.selectedEntity; return e && e.id === 'pjx-fp-big' && document.querySelector('.pjx-card[data-id="big"]').classList.contains('on'); }));
  await p.evaluate(() => window.cesiumViewer.camera.cancelFlight()); await p.click('.pjx-card[data-id="zz"] button:has-text("Open")');
  ok('Open opens that project, the outlines go', await until(() => window._pj.pid === 'zz' && !window._pjxState.ds.show && /Zebra sample/.test((document.querySelector('.pjx-title') || {}).textContent)));

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
