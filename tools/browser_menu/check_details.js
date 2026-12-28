// Browser check of the details panel, in the whole app with a real Cesium globe and a made-up cave: cave, survey, segment
// and station one click deeper each, the path of names above the card, its Files and History tabs, a surface point in
// brief and the larger panel beside it (hover, pin, drag, Esc), and that a video really stops when the panel closes.
// Not part of tools/test_*.js; what it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_details.js [--shot folder]
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const S = (a, c) => [`P30_${a}`, `P30_${c}`], POINT = [-100.5672, 45.1245];

(async () => {
  const { b, p, look, state, click, clear, shot, PORT } = await require('./cave_app.js')({ log: [
    { op: 'segment.set', seg: 's1', cave: 'c1', name: 'Sample trip', date: '1999-05-01', shots: [S(48, 49), S(49, 50), S(50, 51), S(51, 52)] },
    { op: 'note.set', note: 'n1', target: 'station:c1:P30_50', text: 'Example note: drips here' },
    { op: 'feature.set', feature: 'f1', kind: 'point', name: 'Example spot', desc: 'A made-up place with a description', coords: [POINT] },
  ] });
  const errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 400)));
  const until = async (f, a, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(100)) if (await p.evaluate(f, a)) return true; return false; };
  /** The panel takes the mouse only while it is tested itself (cave_app.js: else it can stand over the next place to click). */
  await p.addStyleTag({ content: 'body.hands #flex-inspector, body.hands #flex-inspector * { pointer-events: auto !important; }' });
  const hands = on => p.evaluate(on => document.body.classList.toggle('hands', on), on);
  /** Off the panel again; on a slow computer the mouse rested on it long enough to open the larger one, which would take the next Esc. */
  const off = async () => { await hands(false); await p.mouse.move(5, 690); await p.evaluate(() => window._info.collapse()); };
  const crumbs = () => p.$$eval('#flex-inspector .ins-crumb', a => a.map(e => e.textContent.trim() + (e.classList.contains('cur') ? '*' : '')));
  const crumb = async t => { await hands(true); await p.click(`#flex-inspector .ins-crumb:has-text("${t}")`); await off(); await p.waitForTimeout(200); return state(); };
  const big = () => p.evaluate(() => { const x = document.getElementById('info-x'); return x && { title: x.querySelector('.inf-x-title').textContent, text: x.querySelector('.inf-x-body').textContent, pinned: x.querySelector('.inf-x-pin').classList.contains('on') }; });
  const shown = () => p.evaluate(() => document.getElementById('flex-inspector').classList.contains('open'));

  // Two made-up documents: a photo and a video, both of the station
  const webm = await p.evaluate(async () => { const c = document.createElement('canvas'); c.width = 160; c.height = 90; const g = c.getContext('2d'), r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }), parts = [];
    r.ondataavailable = e => parts.push(e.data); const end = new Promise(z => { r.onstop = z; }); r.start(200);
    /* three seconds, and longer on a slow computer that has no picture in it by then */ const kb = () => parts.reduce((n, b) => n + b.size, 0) / 1000; for (let i = 0; i < 60 || (i < 600 && kb() < 5); i++) { g.fillStyle = `hsl(${i * 6},80%,50%)`; g.fillRect(0, 0, 160, 90); await new Promise(z => setTimeout(z, 50)); } r.stop(); await end;
    const u = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ''; u.forEach(x => { s += String.fromCharCode(x); }); return btoa(s); });
  ok('a made-up video to play', webm.length > 5000, webm.length);
  await p.route(/\/api\/lib\/file\?.*clip\.webm/, r => r.fulfill({ contentType: 'video/webm', body: Buffer.from(webm, 'base64') }));
  const docs = [{ op: 'doc.add', doc: 'photo00000000001', who: 'T', title: 'Example photo', kind: 'photo', pages: [], tags: ['station:c1:P30_50'] },
    { op: 'doc.add', doc: 'video00000000001', who: 'T', title: 'Example clip', kind: 'video', pages: [], tags: ['station:c1:P30_50'] },
    { op: 'doc.file', doc: 'video00000000001', who: 'T', file: { h: 'a'.repeat(64), ext: 'webm', name: 'clip.webm', path: 'clip.webm', size: 1000 } }];
  const put = await (await fetch(`http://localhost:${PORT}/api/lib/append-many?scope=docs&project=big`, { method: 'POST', body: JSON.stringify(docs) })).json();
  ok('the made-up documents are in', put.n === 3, put);
  await p.evaluate(() => window._pj._setProject('big', { keep: true }));

  // One click deeper each time
  await look('P30_50', 20);
  let s = await click(...S(50, 51), 0.5); ok('a shot: the cave', s.level === 'cave' && (await crumbs()).join() === 'Example Cave*', [s, await crumbs()]);
  s = await click(...S(50, 51), 0.5); ok('again: the survey', s.level === 'survey' && (await crumbs()).join() === 'Example Cave,Survey P30*', [s, await crumbs()]);
  s = await click(...S(50, 51), 0.5);
  ok('again: the segment the shot is in, in its own panel', s.level === 'segment' && (await crumbs()).join() === 'Example Cave,Survey P30,Segment Sample trip*' && await p.evaluate(() => window._pjSeg.dockOpen()), [s, await crumbs()]);
  await shot('segment');
  s = await click(...S(50, 51), 0.4);
  ok('again: the station nearer the click, the segment panel gone', s.level === 'station' && s.station === 'P30_50' && !await p.evaluate(() => window._pjSeg.dockOpen()), s);
  ok('the path says it all', (await crumbs()).join() === 'Example Cave,Survey P30,Segment Sample trip,P30_50*', await crumbs());
  s = await crumb('Survey P30'); ok('a click on a name in the path goes there', s.level === 'survey' && s.code === 'P30', s);
  s = await crumb('Example Cave'); ok('and to the cave', s.level === 'cave' && (await crumbs()).length === 1, s);
  await clear(); ok('Esc: nothing selected, the panel gone', !(await state()).level && !await shown());
  await look('P30_20', 20); await click(...S(20, 21), 0.5); await click(...S(20, 21), 0.5); s = await click(...S(20, 21), 0.4);
  ok('a shot in no segment: from the survey straight to the station', s.level === 'station' && s.station === 'P30_20' && (await crumbs()).length === 3, [s, await crumbs()]);
  await clear();

  // The card's tabs
  await look('P30_50', 20); s = await click(...S(50, 51), 0.04);
  ok('the station by its own click', s.level === 'station' && s.station === 'P30_50', s);
  const tab = async t => { await hands(true); await p.click(`#pj-card .pj-card-tabs button:has-text("${t}")`); await off(); return p.textContent('#pj-card'); };
  ok('its note is on the card', /drips here/.test(await p.textContent('#pj-card')));
  let t = await tab('Files'); ok('Files: its photo and its video', /Files \(2\)/.test(t) && /Example photo/.test(t) && /Example clip/.test(t), t.slice(0, 400));
  t = await tab('History'); ok('History: who wrote the note', /History \([1-9]/.test(t) && /note/i.test(t) && /\bT\b/.test(t), t.slice(0, 400));
  await tab('Details');

  // The larger panel of the station, and its video
  await p.mouse.move(5, 690); await hands(true); await p.evaluate(() => window._info.expand());
  let x = await big(); ok('the larger panel: position, survey, note and media', !!x && /P30_50/.test(x.title) && /Position/.test(x.text) && /drips here/.test(x.text) && /Videos \(1\)/.test(x.text) && /Photos \(1\)/.test(x.text), x);
  const lie = await p.evaluate(() => { const r = q => document.querySelector(q).getBoundingClientRect(), x = r('#info-x'), c = r('#flex-inspector'); return { foot: x.bottom, over: x.right > c.left && x.left < c.right, x: [x.left, x.right], c: [c.left, c.right] }; });
  ok('it stands beside the details panel, its foot in the window', lie.foot <= 700 && !lie.over, lie);
  await p.evaluate(() => { const c = document.getElementById('flex-inspector'); window._info.collapse(); c.dispatchEvent(new MouseEvent('mouseenter')); window._info.expand(); c.dispatchEvent(new MouseEvent('mouseleave')); window._info.expand(); });
  await p.waitForTimeout(800); ok('asked for again just after the mouse left, it stays', !!await big());
  const play = async () => { await p.click('#info-x .inf-tile.vid'); return until(() => { const v = window.__v = document.querySelector('#info-x video'); return v && !v.paused && v.currentTime > 0; }); };
  const dead = () => p.evaluate(() => { const v = window.__v; return { paused: v.paused, src: v.getAttribute('src'), inPage: document.contains(v), all: document.querySelectorAll('video').length }; });
  const stopped = d => d.paused && !d.src && !d.inPage && d.all === 0;
  ok('the video plays in it', await play(), await p.evaluate(() => { const v = document.querySelector('#info-x video'); return v && [v.paused, v.currentTime, v.error && v.error.message]; })); await shot('video');
  x = await big(); ok('and keeps the panel open', !!x && x.pinned, x && x.pinned);
  await p.click('#info-x button:has-text("Stop")'); ok('Stop ends it', stopped(await dead()), await dead());
  await play(); await p.keyboard.press('Escape'); ok('Esc closes the panel and ends it; the station stays', !await big() && stopped(await dead()) && (await state()).station === 'P30_50', [await dead(), await state()]);
  await p.evaluate(() => window._info.expand()); await play(); await p.click('#info-x .inf-x-close'); ok('so does its ×', !await big() && stopped(await dead()), await dead());
  await p.evaluate(() => window._info.expand()); await play(); await hands(false); s = await click(...S(51, 52), 0.04);
  ok('and so does selecting something else', s.station === 'P30_51' && stopped(await dead()), [s, await dead()]);
  await clear();

  // A point on the surface
  const pick = () => p.evaluate(() => { window.cesiumViewer.selectedEntity = window._pjf.entityFor('f1'); });
  await until(() => window._pjf.entityFor('f1'));
  await p.evaluate(([lon, lat]) => { const v = window.cesiumViewer; v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(lon, lat, 900) }); v.scene.requestRender(); }, POINT);
  await p.mouse.move(5, 690); await pick();
  ok('a point: its name and words in brief', await until(() => { const e = document.querySelector('#flex-inspector .ins-brief'); return e && /made-up place/.test(e.textContent) && /Example spot/.test(document.querySelector('.ins-title').textContent); }), await p.textContent('#flex-inspector'));
  ok('the larger panel is not there by itself', !await big()); await hands(true);
  await p.waitForSelector('#flex-inspector', { state: 'visible' }); await p.waitForTimeout(500);
  const box = await p.locator('#flex-inspector').boundingBox(); await p.mouse.move(box.x + 60, box.y + 14); await p.mouse.move(box.x + 64, box.y + 14);
  ok('resting the mouse on the panel opens it', await until(() => document.getElementById('info-x'))); x = await big();
  ok('with the place, its height and what is near', !!x && /45\.1245/.test(x.text) && /Nearby/.test(x.text) && !x.pinned, x); await shot('larger');
  await p.mouse.move(5, 690); ok('moving away closes it', await until(() => !document.getElementById('info-x')));
  await p.mouse.move(box.x + 60, box.y + 14); await until(() => document.getElementById('info-x'));
  /** Where its header is, once it stands still: its heights and distances arrive a little later and can make it taller. */
  const still = async () => { for (let a = null, i = 0; i < 40; i++) { const h = await p.locator('#info-x .inf-x-title').boundingBox(); if (a && a.x === h.x && a.y === h.y) return h; a = h; await p.waitForTimeout(150); } };
  const h = await still(); await p.mouse.move(h.x + 20, h.y + 8); await p.mouse.down(); await p.mouse.move(h.x - 80, h.y + 108, { steps: 5 }); await p.mouse.up();
  const h2 = await p.locator('#info-x .inf-x-title').boundingBox(); ok('dragged by its header it moves and is pinned', Math.abs(h2.x - h.x + 100) < 3 && Math.abs(h2.y - h.y - 100) < 3 && (await big()).pinned, [h, h2]);
  await p.mouse.move(5, 690); await p.waitForTimeout(1000); ok('and stays when the mouse leaves', !!await big());
  await p.keyboard.press('Escape'); ok('Esc: the larger panel first', !await big() && await shown());
  await p.keyboard.press('Escape'); ok('then the panel', await until(() => !document.getElementById('flex-inspector').classList.contains('open')));

  ok('no page errors', !errs.length, errs.slice(0, 3));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', String(e.stack || e).slice(0, 900)); process.exit(1); });
