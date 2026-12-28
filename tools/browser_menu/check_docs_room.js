// Browser check of what Process says about scans before a map is made, all made up: their number and size on the phone for the
// caves in the area, a warning when a map has no room for them all, and the question before it is made. What it needs: see
// cave_app.js.   node tools/browser_menu/check_docs_room.js [--shot folder]
'use strict';
const { phoneSize } = require('../../export_docs.js');
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const LON = -100.5678, LAT = 45.1234, box = (dx, s) => [[LON + dx - s, LAT - s], [LON + dx + s, LAT - s], [LON + dx + s, LAT + s], [LON + dx - s, LAT + s]];

(async () => {
  const { b, p, shot } = await require('./cave_app.js')();
  const errs = [], asked = [], sent = [], told = []; let answer = false, big = 0;
  p.on('pageerror', e => errs.push(String(e)));
  p.on('dialog', d => { told.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await p.route('**/api/export/docs-info*', async r => {                       // the server's own answer, or one for `big` scans of 700 KB
    asked.push(new URL(r.request().url()).searchParams.get('caves'));
    if (!big) return r.continue();
    return r.fulfill({ json: { ok: true, docs: 900, pages: big, bytes: big * 700 * 1024, skipped: {}, phone: phoneSize(Array.from({ length: big }, () => ({ size: 700 * 1024, ext: 'jpg' }))) } });
  });
  await p.route('**/api/export/terrain', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { error: 'stopped by the check' } }); });
  const seen = () => p.evaluate(() => { const w = document.getElementById('export_docs_why'); return { count: document.getElementById('export_docs_count').textContent, why: w.offsetParent ? w.textContent : '', est: document.getElementById('export_estimate').textContent }; });
  // A slow computer needs longer: look again until it says what is expected (at most 20 s more), then it is judged as it is.
  const until = async good => { let s = await seen(); for (let i = 0; i < 80 && !good(s); i++) { await p.waitForTimeout(250); s = await seen(); } return s; };
  const area = async (ring, good) => { await p.evaluate(r => window._exportSetPolygon(r, 'Made up'), ring); await p.waitForTimeout(4000); return until(good); };
  await p.evaluate(() => { window._process.open(); });
  await p.waitForTimeout(4000);
  let s = await until(s => /whole project: 0 documents/.test(s.count));
  ok('no area yet: the whole project', /whole project: 0 documents/.test(s.count) && !s.why && asked.every(a => a === null), [s, asked]);
  s = await area(box(0, 0.01), s => asked[asked.length - 1] === 'c1' && !/whole project/.test(s.count));
  ok('an area with the cave: only its scans are asked for', asked[asked.length - 1] === 'c1' && !/whole project/.test(s.count), [s, asked]);
  const n = asked.length; await p.waitForTimeout(3000);
  ok('nothing changes: not asked again', asked.length === n, asked);
  const plain = s.est;
  big = 3000; s = await area(box(0, 0.0101), s => /3000 pages/.test(s.count) && s.est !== plain);
  ok('3,000 scans fit: their size on the phone, no warning, and they count in the estimate', /3000 pages, about 718 MB on the phone/.test(s.count) && !s.why && s.est !== plain, [s, plain]);
  big = 10000; s = await area(box(0, 0.0102), s => /will not fit/.test(s.why));
  ok('10,000 scans do not: how many stay out', /^About 1,440 of 10,000 scan pages will not fit/.test(s.why) && /a map holds 2 GB/.test(s.why) && /one map per area/.test(s.why), s);
  await p.evaluate(() => document.getElementById('export_docs_on').scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); await shot('docs-room');
  const make = async () => { await p.evaluate(() => { document.getElementById('export_map_name').value = 'Made up'; const t = document.getElementById('export_terrain_source'), o = document.createElement('option'); o.value = 'x'; document.getElementById('export_ept_select').appendChild(o); document.getElementById('export_ept_select').value = 'x'; t.value = 'lidar'; window._exportRun(); });
    await p.waitForTimeout(1500); return p.evaluate(() => ({ t: document.getElementById('export_status_text').textContent, off: document.getElementById('export_run_btn').disabled })); };
  s = await make();
  ok('Make: asked first; Cancel makes nothing and the button is back', told.length === 1 && /will not fit/.test(told[0]) && !sent.length && /Not made/.test(s.t) && !s.off, [told, s, sent.length]);
  answer = true; await make();
  ok('... OK makes it', told.length === 2 && sent.length === 1 && sent[0].docs_caves.join() === 'c1', [told.length, sent.length]);
  await p.evaluate(() => document.getElementById('export_docs_on').click()); await p.waitForTimeout(4000); s = await seen();
  ok('without documents: no warning', !s.why, s);
  await make(); ok('... and no question', told.length === 2 && sent.length === 2 && !sent[1].docs_project, [told.length, sent.length]);
  await p.evaluate(() => document.getElementById('export_docs_on').click());
  big = 0; s = await area(box(1, 0.01), () => asked[asked.length - 1] === '-');
  ok('an area without the cave: no cave\'s scans', asked[asked.length - 1] === '-', asked);
  ok('no errors', !errs.length, errs);
  console.log(`${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0);
})();
