// decl-year.js: the survey date a placed cave's declination is looked up for. Made-up surveys only.
//   node tools/test_decl_year.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const sb = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../client/src/modules/decl-year.js'), 'utf8'), sb);
const D = sb.module.exports;
let pass = 0, fail = 0; const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', l, i === undefined ? '' : JSON.stringify(i)); } };
const parsed = {
  surveys: [{ code: 'B', desc: 'Back room', date: '2004-03-15' }, { code: 'A', desc: 'Entrance', date: '1995-07-02' }, { code: 'C', desc: 'no date' }],
  stations: [{ name: 'A1', survey: 'A' }, { name: 'B7', survey: 'B' }, { name: 'C3', survey: 'C' }],
};
let s = D.surveyDateFor(parsed, 'B7');
ok('the anchor station\'s own survey', s && s.code === 'B' && s.iso === '2004-03-15' && s.how === 'station', s);
s = D.surveyDateFor(parsed, 'X.A1');
ok('station given as survey.station', s && s.code === 'A', s);
s = D.surveyDateFor(parsed, 'C3');
ok('undated survey: the earliest dated one', s && s.code === 'A' && s.how === 'earliest', s);
s = D.surveyDateFor(parsed, 'nope', 'B');
ok('survey code given wins', s && s.code === 'B', s);
ok('no dates: null', D.surveyDateFor({ surveys: [{ code: 'A' }], stations: [] }, 'A1') === null && D.surveyDateFor(null) === null);
ok('decimal year', D.decimalYear('1995-01-01') === 1995 && Math.abs(D.decimalYear('1995-07-02') - 1995.5) < 0.01, D.decimalYear('1995-07-02'));
let y = D.declYearFor(parsed, 'A1');
ok('declYearFor: survey year and a label saying so', Math.abs(y.year - 1995.5) < 0.01 && /survey A, 1995-07-02/.test(y.label), y);
y = D.declYearFor({ surveys: [] }, 'A1', '', new Date(Date.UTC(2027, 5, 1)));
ok('no dates: today', y.year === 2027 && /today/.test(y.label), y);
y = D.declYearFor({ surveys: [{ code: 'A', date: '1890-01-01' }], stations: [{ name: 'A1', survey: 'A' }] }, 'A1', '', new Date(Date.UTC(2027, 5, 1)));
ok('a date before the models: taken at 1900, and said', y.year === 1900 && /model taken at 1900/.test(y.label), y);
console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
