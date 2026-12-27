// Tests replacing a loaded cave's survey with a newer Breakout file: trips keep their codes when one is put in before
// them, a file that sits somewhere else is put back, a file without coordinates takes the old places, and what changed
// is counted (survey-replace.js, breakout.js). Made-up survey only.
//
//   node tools/test_replace_breakout.js
'use strict';
const path = require('path');
const mods = path.join(__dirname, '..', 'client', 'src', 'modules');
const { parsePLT } = require(path.join(mods, 'compass-plt.js'));
const { breakoutToPlt } = require(path.join(mods, 'breakout.js'));
const R = require(path.join(mods, 'survey-replace.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;

const trip = (name, date, names) => ({ name, date, distUnit: 'm', angleUnit: 'deg',
  survey: names.flatMap((s, i) => (i ? [{ measurements: [{ dir: 'fs', dist: '10', azm: '90', inc: '0' }] }, { station: s }] : [{ station: s }])) });
const at = (o, off = [0, 0, 0]) => Object.fromEntries(Object.entries(o).map(([k, [e, n, v]]) => [k, { east: String(e + off[0]), north: String(n + off[1]), elev: String(v + off[2]) }]));
const P = { A1: [1000, 2000, 100], A2: [1010, 2000, 100], A3: [1020, 2000, 100], B1: [1030, 2000, 100], B2: [1040, 2000, 100] };
const file = (trips, stations, leads = []) => ({ caves: { 'Sample Cave': { trips, leads, ...(stations ? { fixedStations: [{ utmZone: 16, distUnit: 'm', stations }] } : {}) } } });
const T1 = trip('First', '2020-01-01', ['A1', 'A2', 'A3']), T2 = trip('Second', '2021-01-01', ['A3', 'B1', 'B2']);
const load = (f, o) => { const c = breakoutToPlt(f, o)[0]; return { plt: c.plt, stats: c.stats, parsed: parsePLT(c.plt) }; };
const old = load(file([T1, T2], at(P), [{ station: 'A3', description: 'crawl' }, { station: 'B2', description: 'pit' }]));
const codeOf = (parsed, desc) => (parsed.surveys.find(s => s.desc.startsWith(desc)) || {}).code;

ok('codes by order', codeOf(old.parsed, 'First') === 'T0001' && codeOf(old.parsed, 'Second') === 'T0002');

// 1) A trip put in first, one renamed, one gone.
{
  const N0 = trip('Older one found', '2019-01-01', ['A1', 'C1', 'C2']);
  const st = { ...P, C1: [1000, 2010, 100], C2: [1000, 2020, 100] };
  const nw = load(file([N0, T1, T2], at(st)));
  ok('without help the codes shift', codeOf(nw.parsed, 'First') === 'T0002');
  const k = R.keepSurveyCodes(old.parsed, nw.parsed, nw.plt), p = parsePLT(k.text);
  ok('old trips keep their codes', codeOf(p, 'First') === 'T0001' && codeOf(p, 'Second') === 'T0002', p.surveys);
  ok('the new one gets a code nobody had', codeOf(p, 'Older one') === 'T0003' && k.added.length === 1 && k.kept === 2 && !k.gone.length, k.added);
  ok('shots follow their trip', p.segments.filter(s => s.survey === 'T0003').every(s => s.points.every(q => /^(A1|C)/.test(q.name))));
  const re = load(file([trip('Second, corrected', '2021-01-02', ['A3', 'B1', 'B2'])], at(P)));
  const k2 = R.keepSurveyCodes(old.parsed, re.parsed, re.plt);
  ok('a renamed trip is found by its shots', codeOf(parsePLT(k2.text), 'Second') === 'T0002');
  ok('the trip that went is named', k2.gone.length === 1 && k2.gone[0].code === 'T0001', k2.gone);
  const other = load(file([T1, trip('Third', '2022-01-01', ['B2', 'D1'])], at({ ...P, D1: [1050, 2000, 100] })));
  const k3 = R.keepSurveyCodes(old.parsed, other.parsed, other.plt);
  ok('a new trip never takes the code of one that went', codeOf(parsePLT(k3.text), 'Third') === 'T0003', k3.added);
}
// 2) Two trips of one name and date: told apart by their shots.
{
  const a = trip('Same', '2020-01-01', ['A1', 'A2']), b = trip('Same', '2020-01-01', ['A2', 'A3']);
  const o = load(file([a, b], at(P))), n = load(file([b, a], at(P)));
  const p = parsePLT(R.keepSurveyCodes(o.parsed, n.parsed, n.plt).text);
  const c = x => p.segments.find(s => s.points.some(q => q.name === x)).survey;
  ok('same name twice', c('A1') === 'T0001' && c('A3') === 'T0002', [c('A1'), c('A3')]);
}
// 3) The whole file somewhere else: put back, and one real correction stays.
{
  const P2 = { ...P, B2: [1042, 2000, 100] };
  const nw = load(file([T1, T2], at(P2, [50, -20, 3])));
  const s = R.fileShift(old.parsed, nw.parsed);
  ok('the shift is found', near(s.e, -50) && near(s.n, 20) && near(s.v, -3) && s.n0 === 5, s);
  const p = R.stationMap(parsePLT(R.shiftText(nw.plt, s)));
  const o = R.stationMap(old.parsed);
  ok('back in place', ['A1', 'A2', 'A3', 'B1'].every(k => near(p.get(k).e, o.get(k).e) && near(p.get(k).n, o.get(k).n) && near(p.get(k).v, o.get(k).v)));
  ok('a corrected station stays corrected', near(p.get('B2').e - o.get('B2').e, 2));
  ok('names, trips and shots untouched', parsePLT(R.shiftText(nw.plt, s)).segments.length === nw.parsed.segments.length && p.size === 5);
}
// 4) No coordinates in the file: the loaded survey's places are used.
{
  const seed = new Map([...R.stationMap(old.parsed)].map(([k, s]) => [k, [s.e, s.n, s.v]]));
  const f = file([T1, T2, trip('New', '2026-01-01', ['B2', 'E1'])], null);
  ok('without them nothing can be placed', !load(f).parsed.segments.length);
  const nw = load(f, { seedFor: () => seed }), m = R.stationMap(nw.parsed);
  ok('old ones where they were, new ones worked out', nw.stats.seeded && near(m.get('A1').e, 1000) && near(m.get('E1').e, 1050) && near(m.get('E1').n, 2000), m.get('E1'));
  ok('a file with coordinates is not touched by them', !load(file([T1, T2], at(P, [5, 0, 0])), { seedFor: () => seed }).stats.seeded);
}
// 5) Leads.
{
  const nw = load(file([T1, T2], at(P), [{ station: 'A3', description: 'crawl', done: true }, { station: 'B1', description: 'dome' }]));
  const c = R.leadChanges(old.parsed, nw.parsed);
  ok('new, done, gone', c.added.length === 1 && c.added[0].station === 'B1' && c.done.length === 1 && c.gone.length === 1 && c.gone[0].station === 'B2', c);
}
// 6) Leads between stations, in other letter case, and at stations that aren't there.
{
  const nw = load(file([T1, T2], at(P), [{ station: 'A1.5', description: 'low' }, { station: 'b1-b2', description: 'loop' }, { station: 'a3', description: 'x' }, { station: 'Q9', description: 'far' }, { description: 'nowhere' }, { station: 'B2.5', description: 'end' }]));
  const L = nw.parsed.leads.map(l => l.station + ' ' + l.d);
  ok('hung on a station, saying where', L.join('; ') === 'A1 (between A1 and A2) low; B1 (B1 to B2) loop; A3 x; B2 (at B2.5) end', L);
  ok('the others are handed back', nw.stats.lostLeads.map(l => l.station).join() === 'Q9,', nw.stats.lostLeads);
}
ok('spread', R.spread([{ name: 'a', d: 1 }, { name: 'b', d: 5 }, { name: 'c', d: 2 }]).at === 'b' && R.spread([]).n === 0);

console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
