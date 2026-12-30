// Browser check of area labels that come from a phone (a place on the globe, no survey coordinates), in the whole app with
// a real Cesium globe and a made-up cave: they are drawn in their cave, get its survey coordinates once, stand for the label
// they were made from, and go out with their id in the next export. What it needs and its options: cave_app.js.
//
//   node tools/browser_menu/check_phone_labels.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const F = 'Example Cave';
const LOG = [{ op: 'cavefile.set', file: F, h: 'a'.repeat(64), ext: 'plt', place: null, removed: false }, { op: 'cave.alias', cave: 'c1', alias: F },
  { op: 'arealabel.set', label: 'pc1', file: F, text: 'Big Room', n: 80, e: 40, v: 2, prev: null }];

(async () => {
  const { b, p, shot, look } = await require('./cave_app.js')({ log: LOG });
  const record = d => p.evaluate(({ op, ...data }) => window._pjApi.record(op, data), d);
  const at = (n, e, v) => p.evaluate(q => window._caveLabelAt(window._caveImports[0], q), { n, e, v });
  const list = () => p.evaluate(F => window._pjLabels.list(F).map(l => [l.id, l.text, ...[l.n, l.e, l.v].map(x => Math.round(x * 100) / 100)]).sort(), F);
  const rec = id => p.evaluate(id => window._pj.P.arealabels[id], id);
  const drawn = () => p.evaluate(() => window._caveImports[0]._areaLabelIds.map(i => window.cesiumViewer.entities.getById(i).name).sort());
  const settled = async id => { for (let i = 0; i < 60; i++) { if ((await rec(id)).placed) return true; await p.waitForTimeout(250); } return false; };
  const near = (r, n, e, v) => Math.hypot(r.n - n, r.e - e, r.v - v) < 0.05;

  await record({ op: 'arealabel.set', label: 'ph1', cave: 'c1', text: 'Crystal alcove', at: await at(200, 100, -3), prev: null });
  ok('a phone’s label gets its cave’s survey coordinates', await settled('ph1') && near(await rec('ph1'), 200, 100, -3) && (await rec('ph1')).file === F, await rec('ph1'));
  ok('…and is drawn', (await drawn()).join() === 'Big Room,Crystal alcove', await drawn());
  ok('…once: nothing more is written', await p.evaluate(async F => { const n = window._pj.proj.length; await window._pjLabels.settle(F); return window._pj.proj.length === n; }, F));

  // The computer's own label, renamed on a phone whose map did not know its id.
  const p0 = await at(80, 40, 2);
  await record({ op: 'arealabel.set', label: 'ph2', cave: 'c1', of: { text: 'Big Room', ...p0 }, text: 'Great Room', at: p0, prev: { text: 'Big Room', at: p0, removed: false } });
  ok('a label renamed on a phone takes the place of the old one', await settled('ph2') && (await list()).map(l => l[1]).join() === 'Crystal alcove,Great Room' && (await rec('pc1')).removed, await list());
  await p.waitForFunction(() => window._caveImports[0]._areaLabelIds.length === 2);
  ok('…on the map too', (await drawn()).join() === 'Crystal alcove,Great Room', await drawn());

  await record({ op: 'arealabel.set', label: 'ph1', at: await at(160, 60, 1) });
  ok('moved again on the phone', await settled('ph1') && near(await rec('ph1'), 160, 60, 1), await rec('ph1'));
  await p.evaluate(F => window._pjLabels.set(F, 'ph1', { n: 240, e: 16, v: 0 }), F);
  const r = await rec('ph1'), q = await at(240, 16, 0);
  ok('moved on the computer: its place on the globe goes along, for the phones', r.placed && near(r, 240, 16, 0) && Math.abs(r.at.lat - q.lat) < 1e-7 && Math.abs(r.at.lon - q.lon) < 1e-7 && Math.abs(r.at.h - q.h) < 0.05, [r, q]);

  const out = await p.evaluate(() => window._exportCaves(-101, 45, -100, 46, { walls: false }).labels);
  ok('an export names each label with its id and what it knows of it', out.length === 2 && out.every(l => l.id && l.seen.length) && out.find(l => l.id === 'ph1').seen.slice(-1)[0] === r.history.slice(-1)[0], out);
  await look('P10_20', 200); await shot('phone-labels');
  await b.close();
  console.log(`phone labels: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
