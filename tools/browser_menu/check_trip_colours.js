// Browser check of Colour by → Trips and Last seen on the computer, all made up: nothing is counted before an entrance is
// marked on a station's card; then lines, dots and walls take the colours, and a phone export carries dates and entrances.
// What it needs: see check_scans.js.
//
//   node tools/browser_menu/check_trip_colours.js [--shot folder]
'use strict';
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const ft = m => (m / 0.3048).toFixed(2);
// A second survey, years later, that goes on from the far end of passage 0 of the made-up cave (away from the others).
const extra = ['NLATE D 5 1 20 Cbeyond the end', `M 0 ${ft(0)} 0 SP0_0 P 1 1 1 1`.replace('M 0', 'M ' + ft(99 * 8)).replace('SP0_0', 'SP0_99'), ...[1, 2, 3].map(k => `D ${ft((99 + k * 3) * 8)} 0 0 SL${k} P 1 1 1 1`)].join('\n') + '\n';

(async () => {
  const { b, p, look, shot } = await require('./cave_app.js')({ extra });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.evaluate(() => { const imp = window._caveImports[0]; Object.assign(imp.displayOptions, { passageMode: 'smooth', showStations: true, passageOpacity: 0.6 }); window._setCaveColourMode('trips'); });
  const legend = () => p.evaluate(() => document.getElementById('lp-cave-colour-legend').textContent);
  ok('without an entrance the legend asks for one', /Mark as entrance/.test(await legend()), await legend());
  const grey = await p.evaluate(() => window._caveTrips(window._caveImports[0], 'trips').shot('P0_1', 'P0_2', 'P0'));
  ok('… and nothing is coloured', Math.max(...grey) - Math.min(...grey) < 0.1, grey);
  ok('a two-digit year is read as this century', await p.evaluate(() => window._pjPassTrips.surveyDate(window._caveImports[0], 'LATE') === '2020-05-01'));

  // The button on the card, as somebody presses it.
  await p.evaluate(() => { const s = window._pjPassTrips.cardRow({ kind: 'station', cave: { cid: 'c1', station: 'P0_0' } }); s.id = 'try-row'; document.body.appendChild(s); s.querySelector('button').click(); });
  await p.waitForFunction(() => /80\+/.test(document.getElementById('lp-cave-colour-legend').textContent), null, { timeout: 30000 });
  await p.waitForTimeout(1500);
  const r = await p.evaluate(() => {
    const imp = window._caveImports[0], T = window._caveTrips(imp, 'trips'), S = window._caveTrips(imp, 'seen'), P = window.PassageTrips, hex = c => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
    const drawn = new Set(), pts = imp._stationLayer.points; for (let i = 0; i < pts.length; i++) { const c = pts.get(i).color; drawn.add(hex([c.red, c.green, c.blue])); }
    const x = { main: hex(T.shot('P0_1', 'P0_2', 'P0')), beyond: hex(T.shot('P0_99', 'L1', 'LATE')), mainSeen: hex(S.shot('P0_1', 'P0_2', 'P0')), beyondSeen: hex(S.shot('L1', 'L2', 'LATE')), entrance: hex(T.station('P0_0', 'P0')),
      two: P.hex(P.tripsT(2)), one: P.hex(0), drawn: [...drawn] };
    return x;
  });
  ok('the way to the later survey has two trips, the survey itself one', r.main === r.two && r.beyond === r.one, r);
  ok('last seen: both on the day of the later one', r.mainSeen === r.beyondSeen && r.mainSeen !== r.one, r);
  ok('the dots are drawn in those colours, the entrance in its own', r.drawn.includes(r.two) && r.drawn.includes(r.one) && r.drawn.includes(r.entrance), r);
  await look('P0_10', 60); await shot('trips');
  await p.evaluate(() => window._setCaveColourMode('seen')); await p.waitForTimeout(800);
  ok('the scale of last seen starts at the oldest survey', /2000.*now/.test(await legend()), await legend());
  ok('the mark is in the project', await p.evaluate(() => Object.keys(window._pj.P.entrances).length === 1 && window._pjPassTrips.isEntrance('c1', 'P0_0')));
  ok('the export knows the entrance', await p.evaluate(() => window._pjPassTrips.entrancesOf(window._caveImports[0]).join() === 'P0|P0_0'));
  ok('back to surveys', await p.evaluate(() => { window._setCaveColourMode('survey'); return document.getElementById('lp-cave-colour-legend').style.display === 'none'; }));
  ok('no errors', !errs.length, errs);
  await b.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
