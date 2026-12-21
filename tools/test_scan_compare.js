// Compare with scan: the rules (client/src/modules/scan-compare-core.js) and the project entries it writes
// (flexlib scanfix.set / scanpin.set, doc.page scan 'noshots'). Made-up cave "Sample Hollow", made-up readings.
//
//   node tools/test_scan_compare.js
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'viewer_build', 'libs', 'flexlib.js'));
const C = require('./load_classic')(path.join(ROOT, 'client', 'src', 'modules', 'scan-compare-core.js'));
const { parseDat } = require(path.join(ROOT, 'client', 'src', 'modules', 'compass-dat.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info).slice(0, 600) : '')); } };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;

const hdr = (cave, name, { decl = '10.50', date = '7 10 1994', fmt = 'DDDDLUDRLADNF' } = {}) => [cave, 'SURVEY NAME: ' + name, `SURVEY DATE: ${date}  COMMENT:made-up`, 'SURVEY TEAM:', 'A. Caver; B. Caver', ' ',
  `DECLINATION: ${decl}  FORMAT: ${fmt}  CORRECTIONS: 0.00 0.00 0.00`, '', 'FROM TO LENGTH BEARING INC LEFT UP DOWN RIGHT', ''].join('\r\n');
const DAT = [hdr('Sample Hollow', 'B') + [
  'B1 B2 10.00 90.00 -5.00 1 2 3 4  #|# ',
  'B2 B3 20.00 180.00 0.00 1 1 1 1  #|# ',
  'B2 B2- 3.00 45.00 10.00 -999 -999 -999 -999  #|# ',
  'B3 B4 5.00 270.00 2.00 1 1 1 1  #|L# ',
  'B4 B5 7.00 0.00 0.00 1 1 1 1  #|X# ',
  'B5 B6 4.00 10.00 0.00 1 1 1 1  #|# '].join('\r\n'),
  hdr('Sample Hollow', 'Side Passage') + 'S1 S2 3.30 10.00 0.00 1 1 1 1  #|# '].join('\r\n\f') + '\r\n\f\x1a';
const dat = parseDat(DAT);

// ── rows, splays, length ──
const sv = dat.surveys[0], rows = C.rowsOf(sv);
ok('rows: every shot, in order, with LRUD', rows.length === 6 && rows[0].from === 'B1' && rows[0].to === 'B2' && rows[0].len === 10 && rows[0].az === 90 && rows[0].inc === -5 && rows[0].l === 1 && rows[0].r === 4, rows[0]);
ok('splay: a shot to "B2-"', rows[2].splay && !rows[1].splay && C.isSplay({ to: '' }) && C.isSplay({ to: '-' }) && C.isSplay({ to: '*' }) && !C.isSplay({ to: 'A10' }));
ok('flags: L left out of the length, X out of everything', rows[3].skip && !rows[3].out && rows[4].out && rows[4].skip && !rows[5].skip);
const len = C.surveyLength(rows, C.lenUnit(sv));
ok('length: splays and flagged shots left out (feet and metres)', len.own === 34 && near(len.m, 34 * 0.3048) && len.splays === 1 && len.left === 2, len);
ok('units: feet unless FORMAT says metres', C.lenUnit(sv) === 'ft' && C.lenUnit(parseDat(hdr('X', 'M', { fmt: 'DMMDLUDRLADNF' }) + 'M1 M2 1 0 0 1 1 1 1').surveys[0]) === 'm');

// ── which file ──
const dats = [{ path: 'Survey Data/Sample Hollow/SH.DAT', dat }, { path: 'Inbox/old copy.dat', dat }, { path: 'Survey Data/Other.dat', dat: parseDat(hdr('Elsewhere Cave', 'B') + 'X1 X2 1 0 0 1 1 1 1') }];
const f = C.findSurvey(dats, 'B', 'Sample Hollow');
ok('findSurvey: the survey by name, the cave\'s own file in Survey Data first', f.length === 3 && f[0].path === 'Survey Data/Sample Hollow/SH.DAT' && f[0].si === 0 && f[2].path === 'Survey Data/Other.dat', f.map(x => [x.path, x.score]));
ok('findSurvey: a name with spaces matches the PLT\'s "_" form', C.findSurvey(dats, 'Side_Passage', 'Sample Hollow')[0].survey.name === 'Side Passage');
ok('findSurvey: nothing for an unknown survey', C.findSurvey(dats, 'Q', 'Sample Hollow').length === 0);
ok('isDatPath: .dat files, not FLEX\'s own folder, not huge', C.isDatPath('Survey Data/a.DAT', 10) && !C.isDatPath('FLEX/Survey exports/a.dat', 10) && !C.isDatPath('a.plt', 1) && !C.isDatPath('a.dat', 20 << 20));

// ── corrections ──
ok('cleanValue: numbers, ranges, stations', C.cleanValue('len', '6,42').now === '6.42' && !C.cleanValue('az', '400').ok && !C.cleanValue('inc', '-95').ok && C.cleanValue('inc', '-12').now === '-12'
  && C.cleanValue('l', '-').now === '' && !C.cleanValue('len', 'abc').ok && !C.cleanValue('to', 'B 3').ok && C.cleanValue('to', 'B3a').now === 'B3a' && !C.cleanValue('from', '').ok && C.cleanValue('declination', '11.234').now === '11.23');
const file = 'Survey Data/Sample Hollow/SH.DAT';
const E = (seq, x) => Object.assign({ id: 'pc.' + seq, dev: 'pc', seq, t: '2026-03-01T10:00:' + String(seq).padStart(2, '0') + 'Z', who: 'Tester' }, x);
const fx = (seq, n, field, was, now, extra) => E(seq, Object.assign({ op: 'scanfix.set', fix: C.fixId(file, 'B', n, field), file, survey: 'B', n, from: rows[n] ? rows[n].from : '', to: rows[n] ? rows[n].to : '', field, was, now, page: 'p1', doc: 'd1' }, extra));
const S = L.replayProject([
  E(1, { op: 'project.set', name: 'Sample' }),
  fx(2, 1, 'len', '20', '21.5'),
  fx(3, 1, 'len', '20', '22'),                            // the same fix again: the last wins
  fx(4, 0, 'az', '90', '92'),
  fx(5, 0, 'az', '90', '93'),
  E(6, { op: 'scanfix.set', fix: C.fixId(file, 'B', 0, 'az'), removed: true }),
  fx(7, -1, 'declination', '10.5', '11.2'),
  fx(8, 5, 'len', '4', '4.4'),
  E(9, { op: 'scanfix.set', fix: 'bad', file, survey: 'B', n: 0, field: 'colour', now: 'red' }),
  E(10, { op: 'scanpin.set', page: 'p1', key: C.shotKey(file, 'B', 0), y: 0.2 }),
  E(11, { op: 'scanpin.set', page: 'p1', key: C.shotKey(file, 'B', 4), y: 0.6 }),
  E(12, { op: 'scanpin.set', page: 'p1', key: C.shotKey(file, 'B', 5), y: 1.7 }),
  E(13, { op: 'scanpin.set', page: 'p1', key: C.shotKey(file, 'B', 5), y: null }),
], 'pp');
const live = L.scanFixesOf(S, file, 'B');
ok('scanfix.set: last entry wins, removed ones gone, unknown fields refused', live.length === 3 && live.find(x => x.field === 'len' && x.n === 1).now === '22' && !live.some(x => x.field === 'az') && !S.scanfixes.bad, live);
ok('scanfix: history kept, survey-level declination is n = -1', S.scanfixes[C.fixId(file, 'B', 1, 'len')].history.length === 2 && live[0].n === -1 && live[0].field === 'declination');
ok('scanFixesOf: only that file and survey', L.scanFixesOf(S, file, 'Side Passage').length === 0 && L.scanFixesOf(S, 'other.dat', 'B').length === 0);
ok('scanpin.set: y kept between 0 and 1, null removes', Object.keys(S.scanpins).length === 2 && S.scanpins['p1|' + C.shotKey(file, 'B', 0)].y === 0.2);
ok('older replays ignore nothing else: project name still set', S.name === 'Sample');

const P = C.placeFixes(rows, live);
ok('placeFixes: by row, survey-level apart', P.byRow.get(1).len.now === '22' && P.byRow.get(5).len.now === '4.4' && P.survey.declination.now === '11.2' && !P.lost.length);
const fr = C.fixedRow(rows[1], P.byRow.get(1));
ok('fixedRow: the corrected value shown, the file\'s kept as was', fr.len === 22 && fr.fixed.len === '20' && rows[1].len === 20);
ok('length with corrections', C.surveyLength(rows.map(r => C.fixedRow(r, P.byRow.get(r.n))), 'ft').own === 34 + 2 + 0.4);
// A shot added above in the file: the fix follows its stations.
const moved = rows.slice(); moved.splice(0, 0, Object.assign({}, rows[0], { n: 0, from: 'B0', to: 'B1' })); moved.forEach((r, i) => { r.n = i; });
const P2 = C.placeFixes(moved, live);
ok('placeFixes: a fix finds its shot again by its stations when the file changed', P2.byRow.get(2) && P2.byRow.get(2).len.now === '22' && P2.byRow.get(6).len.now === '4.4', [...P2.byRow.keys()]);
const P3 = C.placeFixes(rows.slice(0, 2), live);
ok('placeFixes: a fix whose shot is gone is "lost"', P3.lost.length === 1 && P3.lost[0].n === 5);

// ── page marks ──
const pins = [{ n: 0, y: 0.2 }, { n: 4, y: 0.6 }];
ok('rowBand: own mark', C.rowBand(pins, 0).y === 0.2 && !C.rowBand(pins, 0).est);
ok('rowBand: between two marks', near(C.rowBand(pins, 2).y, 0.4, 1e-9) && C.rowBand(pins, 2).est && near(C.rowBand(pins, 2).h, 0.08));
ok('rowBand: past the marks a little, not off the page, not with one mark', near(C.rowBand(pins, 5).y, 0.7) && C.rowBand(pins, 20) === null && C.rowBand([{ n: 0, y: 0.2 }], 3) === null && C.rowBand([], 0) === null);

// ── declination ──
const d1 = C.declCheck(10.5, 9.8), d2 = C.declCheck(10.5, 10.3);
ok('declCheck: warns at half a degree', d1.known && d1.warn && near(d1.diff, 0.7) && d2.known && !d2.warn && !C.declCheck(10, null).known);
ok('survey date as a year and as text', near(C.yearOf(sv.date), 1994 + 6 / 12) && C.dateText(sv.date) === '1994-07-10' && C.yearOf(null) === null);

// ── pages of a survey, surveys of a page ──
const T = L.T, cid = 'c1';
const pg = (h, targets, extra) => Object.assign({ h, targets }, extra || {});
const docs = [
  { id: 'd1', title: 'Book', kind: 'notes', tags: { [T.project('pp')]: true }, tagList: [T.project('pp')], pages: [pg('a', [T.survey(cid, 'B')]), pg('b', [T.station(cid, 'B3')]), pg('c', [T.area(cid, 'S1~S2')]), pg('d', [])] },
  { id: 'd2', title: 'Plan', kind: 'sketch-plan', tagList: [T.survey(cid, 'B')], tags: {}, pages: [pg('e', []), pg('f', [T.station(cid, 'S2')])] },
  { id: 'd3', title: 'Photos', kind: 'photo', tagList: [T.survey(cid, 'B')], tags: {}, pages: [pg('g', [])] },
  { id: 'd4', title: 'Gone', kind: 'notes', deleted: true, tagList: [T.survey(cid, 'B')], tags: {}, pages: [pg('h', [])] },
  { id: 'd5', title: 'Map pdf', kind: 'notes', tagList: [T.survey(cid, 'B')], tags: {}, pages: [pg('i', [], { ext: 'pdf' })] },
];
const sp = C.surveyPages(L, docs, cid, 'B', ['B1', 'B2', 'B3', 'B4', 'B5', 'B6']);
ok('surveyPages: survey and station tags, a document\'s tags for its untagged pages; not photos, removed documents or PDFs', sp.map(x => x.h).join() === 'a,b,e', sp.map(x => [x.h, x.via]));
ok('surveyPages: how each was found', sp[0].via === 'survey' && sp[1].via === 'station' && sp[2].via === 'survey');
ok('surveyPages: a range covering the survey\'s stations', C.surveyPages(L, docs, cid, 'Side_Passage', ['S1', 'S2']).map(x => x.h).join() === 'c,f');
const caves = { [cid]: [{ code: 'B', stations: ['B1', 'B2', 'B3'] }, { code: 'Side_Passage', stations: ['S1', 'S2'] }] };
const sOf = c => caves[c] || [];
ok('pageSurveys: survey tag, station, range, document tags', C.pageSurveys(L, docs[0], 0, sOf).map(x => x.code).join() === 'B' && C.pageSurveys(L, docs[0], 1, sOf).map(x => x.code).join() === 'B'
  && C.pageSurveys(L, docs[0], 2, sOf).map(x => x.code).join() === 'Side_Passage' && C.pageSurveys(L, docs[1], 0, sOf).map(x => x.code).join() === 'B' && C.pageSurveys(L, docs[0], 3, sOf).length === 0);

// ── status ──
ok('status labels: four, Confirmed only by a person', C.STATUS.map(s => s.v).join() === ',digitized,confirmed,noshots' && C.statusLabel('confirmed') === 'Confirmed' && C.statusLabel(undefined) === 'Not looked at' && /Only a person/.test(C.STATUS[2].tip));
const D = L.replayDocs([E(1, { op: 'doc.add', doc: 'q', kind: 'sketch-plan', pages: [{ h: 'p1' }, { h: 'p2' }, { h: 'p3' }] }),
  E(2, { op: 'doc.page', doc: 'q', h: 'p1', fields: { scan: 'noshots' } }), E(3, { op: 'doc.page', doc: 'q', h: 'p2', fields: { scan: 'confirmed' } })]);
const st = L.scanStatus(Object.values(D.docs));
ok('noshots: kept on the page, counted apart and not among the scans', D.docs.q.pages[0].scan === 'noshots' && st.scans === 2 && st.noshots === 1 && st.confirmed === 1, st);

{ // checked by: who set each step, and when
  const W = (seq, who, x) => Object.assign(E(seq, x), { who });
  const D2 = L.replayDocs([W(1, 'A. Typist', { op: 'doc.add', doc: 'k', kind: 'notes', pages: [{ h: 'k1' }, { h: 'k2' }] }),
    W(2, 'A. Typist', { op: 'doc.page', doc: 'k', h: 'k1', fields: { scan: 'digitized' } }), W(3, 'B. Checker', { op: 'doc.page', doc: 'k', h: 'k1', fields: { scan: 'confirmed' } }),
    W(4, 'B. Checker', { op: 'doc.page', doc: 'k', h: 'k2', fields: { scan: 'confirmed' } }), W(5, 'A. Typist', { op: 'doc.page', doc: 'k', h: 'k2', fields: { scan: 'digitized' } })]);
  const k = D2.docs.k.pages;
  ok('checked by: the person who confirmed, apart from who digitized', k[0].scan === 'confirmed' && k[0].scanBy.digitized.who === 'A. Typist' && k[0].scanBy.confirmed.who === 'B. Checker' && /^2026-03-01T10:00:03/.test(k[0].scanBy.confirmed.t), k[0]);
  ok('back to digitized clears the check', k[1].scan === 'digitized' && !k[1].scanBy.confirmed && k[1].scanBy.digitized.who === 'A. Typist', k[1]);
  const D3 = L.replayDocs([W(1, 'A. Typist', { op: 'doc.add', doc: 'k', kind: 'notes', pages: [{ h: 'k1' }] }), W(2, 'B. Checker', { op: 'doc.page', doc: 'k', h: 'k1', fields: { scan: 'confirmed' } }), W(3, 'B. Checker', { op: 'doc.page', doc: 'k', h: 'k1', fields: { scan: '' } })]);
  ok('back to not looked at clears who', D3.docs.k.pages[0].scanBy === undefined && D3.docs.k.pages[0].scan === undefined);
}

console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
