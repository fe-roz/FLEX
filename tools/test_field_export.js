// Tests of viewer_build/libs/field-export.js — FLEX Field surveys written as
// Compass .dat and CSV (read back with survey-formats.js), and the survey
// check. Made-up surveys only.
//
//   node tools/test_field_export.js
'use strict';
const path = require('path');
const SE = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'field-export.js'));
const SF = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'survey-formats.js'));
const FL = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const near = (a, b, tol = 0.011) => Math.abs(Number(a) - Number(b)) <= tol;
const num = (raw, kind) => FL.parseNum(raw, kind);

const ft = {
  id: 's1', name: 'Practice loop', cave: 'Example Cave', date: '2026-11-08', team: 'Ana Example, Bo Sample', decl: '', declUsed: 11.25,
  lenUnit: 'ft', lrudAt: 'from', tie: 'A1',
  shots: [
    { id: 'a', from: 'A1', to: 'P1', len: '12.5', az: '45', inc: '-5', l: '2', r: '3', u: '4', d: '1', note: 'first, leg' },
    { id: 'b', from: 'P1', to: 'P2', len: '20', az: '90', inc: '0', baz: '270.5', binc: '0.5', l: '', r: '', u: '', d: '' },
    { id: 'c', from: 'P2', to: 'P3', len: '8', az: '', inc: '90', l: '1', r: '1', u: '', d: '' },
    { id: 'd', from: 'P2', to: 'P1', len: '20.1', az: '270', inc: '0', flags: 'dup' },
    { id: 'e', from: 'P3', to: 'P4', len: '6', az: '180', inc: 'down' },
  ],
  splays: [{ from: 'P1', len: '3.2', az: '10', inc: '5', note: '' }],
};

// 1) Compass .dat round trip.
{
  const r = SE.toCompass([ft], { num });
  ok('dat: form feed ends the block', /\f/.test(r.text));
  ok('dat: backsights in the FORMAT', /FORMAT: DDDDLUDRLADBF/.test(r.text), r.text.split('\r\n')[5]);
  ok('dat: declination used', /DECLINATION:\s+11\.25/.test(r.text));
  ok('dat: date m d yyyy', /SURVEY DATE: 11 8 2026/.test(r.text));
  ok('dat: survey name without spaces', /SURVEY NAME: Practice_loop/.test(r.text));
  ok('dat: splays warned', r.warnings.some(w => /splay/.test(w)), r.warnings);
  const back = SF.parse('out.dat', r.text);
  ok('dat: read back as compass', back.format === 'compass', back.format);
  const sv = back.surveys[0];
  ok('dat: one survey', back.surveys.length === 1);
  ok('dat: 5 shots back', sv && sv.shots.length === 5, sv && sv.shots.length);
  ok('dat: team back', sv.team === 'Ana Example, Bo Sample', sv.team);
  ok('dat: date back', sv.date === '2026-11-08', sv.date);
  ok('dat: decl back', near(sv.decl, 11.25));
  const a = sv.shots[0];
  ok('dat: length', near(a.len, 12.5) && a.from === 'A1' && a.to === 'P1', a);
  ok('dat: lrud', near(a.l, 2) && near(a.r, 3) && near(a.u, 4) && near(a.d, 1), a);
  ok('dat: comment', a.note === 'first, leg', a.note);
  ok('dat: missing lrud stays missing', sv.shots[1].l === '' && sv.shots[1].u === '', sv.shots[1]);
  ok('dat: backsight', near(sv.shots[1].baz, 270.5) && near(sv.shots[1].binc, 0.5), sv.shots[1]);
  ok('dat: no backsight stays missing', sv.shots[0].baz === '' || sv.shots[0].baz == null, sv.shots[0].baz);
  ok('dat: plumb shot gets bearing 0', near(sv.shots[2].az, 0) && near(sv.shots[2].inc, 90), sv.shots[2]);
  ok('dat: duplicate flag', sv.shots[3].flags === 'dup', sv.shots[3]);
  ok('dat: "down" written as -90', near(sv.shots[4].inc, -90), sv.shots[4]);
}

// 2) Metres are written as feet; LRUD at To.
{
  const m = Object.assign({}, ft, { lenUnit: 'm', lrudAt: 'to', shots: [{ id: 'x', from: '1', to: '2', len: '3.048', az: '10', inc: '0', l: '0.3048', r: '', u: '', d: '' }], splays: [] });
  const r = SE.toCompass([m], { num });
  ok('dat m: FORMAT no backsights, LRUD at To', /FORMAT: DDDDLUDRLADNT/.test(r.text), r.text.split('\r\n')[5]);
  const sv = SF.parse('m.dat', r.text).surveys[0];
  ok('dat m: 10 ft', near(sv.shots[0].len, 10), sv.shots[0]);
  ok('dat m: LRUD 1 ft', near(sv.shots[0].l, 1), sv.shots[0]);
  ok('dat m: lrudAt to', sv.lrudAt === 'to', sv.lrudAt);
  ok('dat m: no splay warning', !r.warnings.length, r.warnings);
}

// 3) Two surveys in one .dat.
{
  const two = SE.toCompass([ft, Object.assign({}, ft, { name: 'Second', splays: [] })], { num });
  const back = SF.parse('two.dat', two.text);
  ok('dat: two surveys back', back.surveys.length === 2 && back.surveys[1].name === 'Second', back.surveys.map(s => s.name));
}

// 4) CSV round trip, splays kept.
{
  const r = SE.toCsv([ft], { num });
  ok('csv: units line', /# units: ft/.test(r.text));
  const back = SF.parse('out.csv', r.text);
  ok('csv: read back as csv', back.format === 'csv', back.format);
  const sv = back.surveys[0];
  ok('csv: survey name from column', sv.name === 'Practice loop', sv.name);
  ok('csv: 5 shots', sv.shots.length === 5, sv.shots.length);
  ok('csv: 1 splay', sv.splays.length === 1 && sv.splays[0].from === 'P1', sv.splays);
  ok('csv: unit ft', sv.lenUnit === 'ft', sv.lenUnit);
  ok('csv: date, team', sv.date === '2026-11-08' && sv.team === 'Ana Example, Bo Sample', [sv.date, sv.team]);
  ok('csv: decl', near(sv.decl, 11.25), sv.decl);
  ok('csv: quoted comment', sv.shots[0].note === 'first, leg', sv.shots[0].note);
  ok('csv: dup flag', sv.shots[3].flags === 'dup', sv.shots[3]);
  ok('csv: backsight', near(sv.shots[1].baz, 270.5), sv.shots[1]);
  ok('csv: down', near(sv.shots[4].inc, -90), sv.shots[4]);
  const t = SF.parse('to.csv', SE.toCsv([Object.assign({}, ft, { lrudAt: 'to' })], { num }).text).surveys[0];
  ok('csv: lrud at to kept', t.lrudAt === 'to', t.lrudAt);
  const mixed = SE.toCsv([ft, Object.assign({}, ft, { lenUnit: 'm' })], { num });
  ok('csv: mixed units warned', mixed.warnings.length === 1, mixed.warnings);
}

// 5) Check.
{
  const sv = JSON.parse(JSON.stringify(ft));
  sv.shots.push({ id: 'f', from: 'P4', to: 'P4', len: '2', az: '0', inc: '0' });
  sv.shots.push({ id: 'g', from: 'P1', to: 'P2', len: '20.2', az: '90', inc: '0' });
  sv.shots.push({ id: 'h', from: 'Long station name', to: 'P5', len: '1', az: '1', inc: '1' });
  sv.team = '';
  const issues = SE.check(sv, { num, flagsOf: s => FL.shotFlags(s, sv), loose: [7], closures: [{ shot: 6, at: 'P2', err: 1.5, along: 30 }],
    known: n => n === 'A1', declSource: 'WMM 2026' });
  const has = (kind, shot) => issues.some(i => i.kind === kind && (shot === undefined || i.shot === shot));
  ok('check: same station both ends', has('self', 'f'), issues);
  ok('check: repeat shot (not the dup one)', has('repeat', 'g') && !has('repeat', 'd'), issues.filter(i => i.kind === 'repeat'));
  ok('check: loose', has('loose', 'h'));
  ok('check: closure over 2% is fix', issues.some(i => i.kind === 'closure' && i.level === 'fix'), issues.filter(i => i.kind === 'closure'));
  ok('check: no LRUD stations listed', issues.some(i => i.kind === 'lrud' && /P3|P4|P5/.test(i.text)), issues.filter(i => i.kind === 'lrud'));
  ok('check: tie station not asked for LRUD', !issues.some(i => i.kind === 'lrud' && /\bA1\b/.test(i.text)));
  ok('check: space in name', issues.some(i => i.kind === 'name' && /space/.test(i.text)));
  ok('check: long name', issues.some(i => i.kind === 'name' && /12/.test(i.text)));
  ok('check: no team', has('team'));
  ok('check: date present, not asked', !has('date'));
  ok('check: unknown declination', SE.check(sv, { declSource: 'unknown — enter it' }).some(i => i.kind === 'decl'));
  ok('check: clean survey only info-free', SE.check({ date: '2026-01-01', team: 'X', lenUnit: 'm', shots: [{ id: 'z', from: 'A', to: 'B', len: '3', az: '1', inc: '0', l: '1' }], splays: [] },
    { num, known: n => n === 'A', flagsOf: () => [] }).filter(i => i.level !== 'info').length === 1); // B has no LRUD
  const fp1 = SE.fingerprint(ft), fp2 = SE.fingerprint(Object.assign({}, ft, { shots: ft.shots.map((s, i) => i ? s : Object.assign({}, s, { len: '12.6' })) }));
  ok('fingerprint changes with a reading', fp1 !== fp2);
  ok('fingerprint ignores the name', fp1 === SE.fingerprint(Object.assign({}, ft, { name: 'other' })));
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
