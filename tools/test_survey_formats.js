// Tests of viewer_build/libs/survey-formats.js — survey files from other
// programs (Therion, Survex, CSV, Compass .dat) read into FLEX Field's
// field-survey shape. Made-up surveys only.
//
//   node tools/test_survey_formats.js
'use strict';
const path = require('path');
const SF = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'survey-formats.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const near = (a, b, tol = 1e-3) => Math.abs(Number(a) - Number(b)) <= tol;

// 1) Therion, as TopoDroid writes it: splays with "-" / ".", LRUD in dimensions, team, date, declination.
{
  const th = [
    'encoding utf-8',
    '# made-up practice survey',
    'survey practice -title "Practice passage"',
    '  centreline',
    '    date 2026.11.08',
    '    team "Ana Example"',
    '    team "Bo Sample" instruments',
    '    declination 10.5 degrees',
    '    units length meters',
    '    units compass clino degrees',
    '    data normal from to length compass clino',
    '    1 2 4.20 45.0 -5.0   # first leg',
    '    1 - 1.10 135.0 0.0',
    '    2 3 3.00 90.0 10.0',
    '    - 3 2.00 0.0 20.0',
    '    flags duplicate',
    '    3 4 1.00 180 0',
    '    flags not duplicate',
    '    3 5 2.5 - down',
    '    data dimensions station left right up down',
    '    1 0.5 0.6 1.0 0.2',
    '    9 1 1 1 1',
    '  endcentreline',
    'endsurvey',
  ].join('\n');
  const r = SF.parse('practice.th', th);
  ok('therion: format', r.format === 'therion', r.format);
  ok('therion: one survey', r.surveys.length === 1, r.surveys.length);
  const sv = r.surveys[0];
  ok('therion: name from survey block', sv.name === 'practice', sv.name);
  ok('therion: date', sv.date === '2026-11-08', sv.date);
  ok('therion: team', sv.team === 'Ana Example, Bo Sample', sv.team);
  ok('therion: declination', sv.decl === 10.5, sv.decl);
  ok('therion: metres', sv.lenUnit === 'm', sv.lenUnit);
  ok('therion: 4 legs', sv.shots.length === 4, sv.shots.map(s => s.from + '-' + s.to));
  ok('therion: 2 splays', sv.splays.length === 2, sv.splays);
  ok('therion: leg values', sv.shots[0].from === '1' && sv.shots[0].to === '2' && sv.shots[0].len === '4.2' && sv.shots[0].az === '45' && sv.shots[0].inc === '-5', sv.shots[0]);
  ok('therion: comment kept', sv.shots[0].note === 'first leg', sv.shots[0].note);
  ok('therion: line number kept', sv.shots[0].line === 12, sv.shots[0].line);
  const back = sv.splays.find(s => s.from === '3');
  ok('therion: "- 3" splay turned round', back && back.az === '180' && back.inc === '-20', back);
  ok('therion: duplicate flag', sv.shots[2].flags === 'dup' && !sv.shots[3].flags, sv.shots.map(s => s.flags));
  ok('therion: "down" clino', sv.shots[3].inc === '-90', sv.shots[3]);
  ok('therion: LRUD from dimensions at From', sv.shots[0].l === '0.5' && sv.shots[0].d === '0.2', sv.shots[0]);
  ok('therion: LRUD at a station no shot starts from is reported', sv.warnings.some(w => /passage size/.test(w)), sv.warnings);
  ok('therion: legs length skips duplicates', near(SF.legLength(sv), 4.2 + 3 + 2.5), SF.legLength(sv));
  ok('therion: stations in order', SF.stationsOf(sv).join(',') === '1,2,3,4,5', SF.stationsOf(sv));
}

// 2) Therion: feet, other column order, two centrelines in nested surveys.
{
  const th = [
    'survey outer',
    ' survey upper',
    '  centerline',
    '   units length feet',
    '   data normal from to compass clino tape',
    '   A1 A2 10 0 25',
    '  endcenterline',
    ' endsurvey',
    ' centreline',
    '  data normal from to length compass clino left right up down',
    '  B1 B2 3 270 0 1 1 2 0.5',
    ' endcentreline',
    'endsurvey',
  ].join('\n');
  const r = SF.parse('x.th', th);
  ok('therion nested: two surveys', r.surveys.length === 2, r.surveys.map(s => s.name));
  ok('therion nested: dotted names', r.surveys[0].name === 'outer.upper' && r.surveys[1].name === 'outer', r.surveys.map(s => s.name));
  ok('therion nested: feet kept as feet', r.surveys[0].lenUnit === 'ft' && r.surveys[0].shots[0].len === '25' && r.surveys[0].shots[0].az === '10', r.surveys[0]);
  ok('therion nested: LRUD columns on the shot', r.surveys[1].shots[0].u === '2' && r.surveys[1].shots[0].d === '0.5', r.surveys[1].shots[0]);
}

// 3) Survex: *begin blocks, splays "..", *units, *declination, passage data, *equate reported.
{
  const svx = [
    '; made-up practice survey',
    '*begin practice',
    '*date 2026.10.03',
    '*team "Cy Test" compass',
    '*declination 9.75 degrees',
    '*units tape feet',
    '*data normal from to tape compass clino',
    '0 1 12.5 100 -3 ; entrance leg',
    '1 2 8 200 up',
    '1 .. 4 300 0',
    '*flags splay',
    '2 2a 3 10 0',
    '*flags not splay',
    '*data passage station left right up down',
    '1 1 2 3 0.5',
    '*equate 2 other.1',
    '*end practice',
  ].join('\n');
  const r = SF.parse('practice.svx', svx);
  ok('survex: format', r.format === 'survex', r.format);
  const sv = r.surveys[0];
  ok('survex: one survey named by *begin', r.surveys.length === 1 && sv.name === 'practice', r.surveys.map(s => s.name));
  ok('survex: date, team, declination', sv.date === '2026-10-03' && sv.team === 'Cy Test' && sv.decl === 9.75, sv);
  ok('survex: feet', sv.lenUnit === 'ft', sv.lenUnit);
  ok('survex: 2 legs, 2 splays', sv.shots.length === 2 && sv.splays.length === 2, { s: sv.shots, p: sv.splays });
  ok('survex: up clino', sv.shots[1].inc === '90', sv.shots[1]);
  ok('survex: comment', sv.shots[0].note === 'entrance leg', sv.shots[0]);
  // Passage data are in metres by default while the tape is in feet: 1 m → 3.281 ft.
  ok('survex: passage sizes converted to the shot unit', near(sv.shots[1].l, 1 / 0.3048) && near(sv.shots[1].d, 0.5 / 0.3048), sv.shots[1]);
  ok('survex: equate reported', r.warnings.some(w => /equate/.test(w)), r.warnings);
}

// 4) Survex: *declination auto → none (the phone's model is used), grads, metres default.
{
  const r = SF.parse('a.svx', '*declination auto 0 0 0\n*units compass grads\n*data normal from to length bearing gradient\nX1 X2 5 100 0\n');
  const sv = r.surveys[0];
  ok('survex auto: no declination', sv.decl === null, sv.decl);
  ok('survex grads: 100 gon = 90°', sv.shots[0].az === '90', sv.shots[0]);
  ok('survex default metres', sv.lenUnit === 'm', sv.lenUnit);
  ok('survex no *begin: file name', sv.name === 'a', sv.name);
}

// 5) CSV with a header, units in the header, splays with an empty "to", a survey column.
{
  const csv = [
    'Survey,From,To,Length (m),Azimuth,Inclination,Left,Right,Up,Down,Comment',
    'T1,0,1,5.5,10,-2,1,1,2,0,start',
    'T1,1,,2.0,90,0,,,,,splay',
    'T1,1,2,"3,0",20,5,,,,,',
    'T2,5,6,1,180,0,,,,,',
  ].join('\n');
  const r = SF.parse('shots.csv', csv);
  ok('csv: format', r.format === 'csv', r.format);
  ok('csv: two surveys by column', r.surveys.length === 2 && r.surveys[0].name === 'T1', r.surveys.map(s => s.name));
  const sv = r.surveys[0];
  ok('csv: metres from header', sv.lenUnit === 'm', sv.lenUnit);
  ok('csv: legs and splay', sv.shots.length === 2 && sv.splays.length === 1, sv);
  ok('csv: LRUD', sv.shots[0].l === '1' && sv.shots[0].u === '2', sv.shots[0]);
}

// 6) CSV with "#" metadata and the header as a comment (as some apps write), no units → asked.
{
  const csv = [
    '# date 2026.09.01',
    '# declination 11.2',
    '# from to tape compass clino',
    'A0 A1 3.1 15 -4',
    'A1 - 1.5 100 2',
  ].join('\n');
  const r = SF.parse('export.csv', csv);
  const sv = r.surveys[0];
  ok('csv comment header: read', sv && sv.shots.length === 1 && sv.splays.length === 1, r);
  ok('csv comment header: date + declination', sv.date === '2026-09-01' && sv.decl === 11.2, sv);
  ok('csv: no units → null (the wizard asks)', sv.lenUnit === null, sv.lenUnit);
}

// 7) CSV without from/to/length columns: nothing, and says why.
{
  const r = SF.parse('notes.csv', 'name,value\na,1\n');
  ok('csv: not shots', r.surveys.length === 0 && r.warnings.length === 1, r);
}

// 8) Compass .dat: two surveys, backsights, flags, corrections, LRUD in the file's order.
{
  const dat = [
    'Practice Cave',
    'SURVEY NAME: P1',
    'SURVEY DATE: 7 4 2026  COMMENT: made up',
    'SURVEY TEAM:',
    'Ana Example,Bo Sample',
    'DECLINATION: 10.00  FORMAT: DDDDLUDRLADBF  CORRECTIONS: 1.00 0.00 0.50',
    '',
    'FROM TO LENGTH BEARING INC LEFT UP DOWN RIGHT AZM2 INC2 FLAGS COMMENTS',
    '',
    'P0 P1 10.00 90.00 -5.00 1.00 2.00 3.00 4.00 271.00 5.00 #|L# by the pool',
    'P1 P2 5.00 180.00 0.00 -9.90 -9.90 -9.90 -9.90 -999.00 -999.00',
    'P2 P3 5.00 180.00 0.00 0 0 0 0 0 0 #|X#',
    '\f',
    'Practice Cave',
    'SURVEY NAME: P2',
    'SURVEY DATE: 12 30 98',
    'SURVEY TEAM:',
    '',
    'DECLINATION: -2.50  FORMAT: DMMDLRUDLAD',
    '',
    'FROM TO LENGTH BEARING INC LEFT RIGHT UP DOWN',
    '',
    'Q1 Q2 3.00 45.00 10.00 0.5 0.5 1 1',
  ].join('\r\n');
  const r = SF.parse('practice.dat', dat);
  ok('dat: format', r.format === 'compass', r.format);
  ok('dat: two surveys', r.surveys.length === 2, r.surveys.map(s => s.name));
  const [a, b] = r.surveys;
  ok('dat: header', a.name === 'P1' && a.date === '2026-07-04' && a.team === 'Ana Example, Bo Sample' && a.decl === 10, a);
  ok('dat: feet', a.lenUnit === 'ft', a.lenUnit);
  ok('dat: corrections applied', a.shots[0].len === '10.5' && a.shots[0].az === '91', a.shots[0]);
  ok('dat: backsights kept as read', a.shots[0].baz === '271' && a.shots[0].binc === '5', a.shots[0]);
  ok('dat: LRUD order L U D R', a.shots[0].l === '1' && a.shots[0].u === '2' && a.shots[0].d === '3' && a.shots[0].r === '4', a.shots[0]);
  ok('dat: L flag → dup, comment', a.shots[0].flags === 'dup' && a.shots[0].note === 'by the pool', a.shots[0]);
  ok('dat: missing values empty', a.shots[1].l === '' && a.shots[1].baz === '', a.shots[1]);
  ok('dat: X shot left out and said', a.shots.length === 2 && a.warnings.some(w => /flagged X/.test(w)), a);
  ok('dat: two-digit year', b.date === '1998-12-30', b.date);
  ok('dat: metres format', b.lenUnit === 'm' && b.decl === -2.5 && b.shots[0].r === '0.5' && b.shots[0].u === '1', b);
}

// 8b) PocketTopo text export: two trips, legs and splays (four values), extend markers.
{
  const txt = [
    'TRIP',
    'DATE 2026-05-02',
    'DECLINATION     3.50',
    'DATA',
    '1.0\t1.1\t137.48\t-12.27\t4.700\t>',
    '1.1\t\t153.66\t-2.40\t1.405',
    '1.1\t1.2\t200.00\t5.00\t3.000\t<',
    'TRIP',
    'DATE 2026-05-03',
    'DECLINATION     3.60',
    'DATA',
    '1.2 2.0 10.0 0.0 2.0',
    'PLAN',
    'POLYLINE BLUE',
    '0.1 0.2',
  ].join('\n');
  const r = SF.parse('pocket.txt', txt);
  ok('pockettopo: format', r.format === 'pockettopo', r.format);
  ok('pockettopo: two trips', r.surveys.length === 2 && r.surveys[0].name === 'pocket trip 1', r.surveys.map(s => s.name));
  const a = r.surveys[0];
  ok('pockettopo: header', a.date === '2026-05-02' && a.decl === 3.5 && a.lenUnit === 'm', a);
  ok('pockettopo: legs and a splay', a.shots.length === 2 && a.splays.length === 1 && a.splays[0].from === '1.1' && a.splays[0].len === '1.405', a);
  ok('pockettopo: leg values', a.shots[0].from === '1.0' && a.shots[0].to === '1.1' && a.shots[0].az === '137.48' && a.shots[0].inc === '-12.27' && a.shots[0].len === '4.7', a.shots[0]);
  ok('pockettopo: drawing not read as shots', r.surveys[1].shots.length === 1 && !r.surveys[1].warnings.length, r.surveys[1]);
}

// 9) What is not a survey file.
{
  const r = SF.parse('photo.jpg', '\u0000\u0001binary');
  ok('unknown: no format', r.format === null && r.surveys.length === 0, r);
}

// 10) Renaming: tie mapping, then prefix for the rest; the shots then reduce with FlexLib like typed ones.
{
  const sv = SF.parse('p.th', 'centreline\ndata normal from to length compass clino\n0 1 10 90 0\n1 2 10 0 0\n1 - 2 180 0\nendcentreline\n').surveys[0];
  const map = new Map([['0', 'A12']]);
  const ren = SF.renameStations(sv, map, 'N', new Set(['1', '2']));
  ok('rename: tie and prefix', ren.shots[0].from === 'A12' && ren.shots[0].to === 'N1' && ren.shots[1].to === 'N2' && ren.splays[0].from === 'N1', ren);
  ok('rename: original untouched', sv.shots[0].from === '0', sv.shots[0]);
  const known = new Map([['A12', [100, 200, 50]]]);
  const res = FL.computeSurvey({ shots: ren.shots, lenUnit: 'm', tie: 'A12' }, known, { decl: () => ({ v: 0 }) });
  const p2 = res.pos.get('N2');
  ok('rename: reduces from the tie', p2 && near(p2[0], 110) && near(p2[1], 210) && near(p2[2], 50), p2);
}

// Short data lines: splays without LRUD columns kept; a short shot kept with a warning.
{
  const th = ['survey short', 'centreline', 'units length meters', 'data normal from to length compass clino left right up down',
    '1 2 3 10 0 1 1 1 1', '1 - 1.5 0 0', '2 3 4 20', 'endcentreline', 'endsurvey'].join('\n');
  const r = SF.parse('short.th', th), sv = r.surveys[0];
  ok('short: splay without LRUD kept', sv.splays.length === 1, sv.splays);
  ok('short: shot without clino kept', sv.shots.length === 2 && sv.shots[1].inc === '', sv.shots);
  ok('short: warned once', [...r.warnings, ...sv.warnings].filter(w => /fewer readings/.test(w)).length === 1, [r.warnings, sv.warnings]);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
