// The ring menu's pure part (context-menu.js): ringItems, ringSpot.
//   node tools/test_ring_menu.js
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
(async () => {
  const { ringItems, ringSpot, RING_MAX } = await import('../client/src/modules/context-menu.js');
  const f = () => {};
  const act = { copy: f, point: f, line: f, section: f, measure: f, caltopo: f };
  let r = ringItems({ act, has: {} });
  ok('nothing open: copy and CalTopo only', r.map(i => i.key).join() === 'copy,caltopo', r);
  r = ringItems({ act, has: { project: true, section: true, measure: true } });
  ok('with a project, a section tool and depth', r.map(i => i.key).join() === 'copy,point,line,section,measure,caltopo', r);
  const sel = [{ label: 'Cave Owl Hollow Cave', run: f }, { label: 'Survey B', run: f }, { label: 'Station B12', run: f },
    { lead: true, label: 'Add lead at B12…', run: f }, { inv: true, label: 'Add inventory here (B12)…', run: f }, { label: 'Weather here', run: f }];
  r = ringItems({ act, has: { project: true, section: true, measure: true }, sel });
  ok('the spot first: lead, inventory, weather; at most 8', r.length === RING_MAX && r.slice(0, 3).map(i => i.label).join('|') === 'Lead at B12…|Inventory at B12…|Weather', r.map(i => i.label));
  ok('…then the fixed ones while there is room', r.slice(3).map(i => i.key).join() === 'copy,point,line,section,measure', r.map(i => i.key));
  r = ringItems({ act, has: {}, sel });
  ok('room left: the most precise selection first (station)', r.map(i => i.label).slice(5).join('|') === 'Station B12|Survey B|Cave Owl Hollow Cave', r.map(i => i.label));
  ok('a missing action is left out', ringItems({ act: { caltopo: f }, has: { project: true } }).map(i => i.key).join() === 'caltopo');
  const top = ringSpot(0, 4, 80), right = ringSpot(1, 4, 80);
  ok('spots: clockwise from the top', top.x === 0 && top.y === -80 && right.x === 80 && right.y === 0, [top, right]);
  console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
