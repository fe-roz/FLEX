// Which shots of a cave have a survey scan (flexlib scanCover / scanShots: Colour by → Scans on the computer and the phone).
// Made-up names. node tools/test_scan_cover.js
'use strict';
const FL = require('../viewer_build/libs/flexlib.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 400) : '')); } };
const C = 'c1';
let seq = 0;
const add = (doc, kind, tags, pages, more) => Object.assign({ id: 't.' + (++seq), dev: 't', seq, t: '2026-01-01T00:00:00Z', who: 'T', op: 'doc.add', doc, title: doc, kind, tags, pages: pages || [{ h: 'h' + seq, ext: 'jpg' }] }, more || {});
const cover = (...e) => FL.scanCover(FL.replayDocs(e), C);
const run = (cov, list, segs) => FL.scanShots(cov, list.map(([a, b, code]) => ({ a, b, code })), segs).map(x => (x ? 1 : 0)).join('');

// What a document covers
const r = cover(add('d1', 'notes', [`area:${C}:XX3~XX5,YY1`]));
ok('a range covers its stations and no others', ['XX2', 'XX3', 'XX4a', 'XX5', 'XX6', 'YY1', 'YY2', 'X4', ''].map(n => +r.has(n)).join('') === '011101000', ['XX2', 'XX3', 'XX4a', 'XX5', 'XX6', 'YY1', 'YY2', 'X4', ''].map(n => +r.has(n)));
const spec = 'A10~A2,B7,P1_5~P1_9,C1~D4', names = ['A1', 'A2', 'A5x', 'A10', 'A11', 'B7', 'B70', 'P1_4', 'P1_7', 'P2_7', 'C2', 'D4', 'Z'];
ok('the same reading of a range as areaHas', names.every(n => cover(add('d', 'notes', [`area:${C}:${spec}`])).has(n) === FL.areaHas(spec, n)));
ok('a page tag covers too', cover(add('d2', 'notes', [], [{ h: 'p', ext: 'jpg', targets: [`station:${C}:XX1`] }])).has('XX1'));
ok('photos, maps and trip reports are not survey scans', !cover(add('d3', 'photo', [`station:${C}:XX1`]), add('d4', 'map', [`station:${C}:XX1`]), add('d5', 'trip-report', [`station:${C}:XX1`])).any);
ok('a page of another kind decides for itself', (() => { const c = cover(add('d6', 'photo', [], [{ h: 'a', ext: 'jpg', kind: 'sketch-plan', targets: [`station:${C}:XX1`] }, { h: 'b', ext: 'jpg', targets: [`station:${C}:XX2`] }])); return c.has('XX1') && !c.has('XX2'); })());
ok('a PDF counts, a document with nothing in it does not', cover(add('d7', 'notes', [`station:${C}:XX1`], []), { id: 't.800', dev: 't', seq: 800, t: '2026-01-02T00:00:00Z', who: 'T', op: 'doc.file', doc: 'd7', file: { h: 'f'.repeat(64), ext: 'pdf' } }).any && !cover(add('d8', 'notes', [`station:${C}:XX1`], [])).any);
ok('another cave’s scans do not count', !cover(add('d9', 'notes', ['station:c2:XX1'])).any);
ok('a scan of the whole cave covers no station, and is counted', (() => { const c = cover(add('d10', 'notes', [`cave:${C}`])); return !c.any && c.loose === 1; })());
const a = add('d11', 'notes', [`station:${C}:XX1`]);
ok('a removed document does not count', !cover(a, { id: 't.900', dev: 't', seq: 900, t: '2026-01-02T00:00:00Z', who: 'T', op: 'doc.del', doc: 'd11' }).any);

// Which shots
const trips = [['AA4', 'AA5', 'T1'], ['AA5', 'AA6', 'T1'], ['AA5', 'XX1', 'T2'], ['XX1', 'XX2', 'T2'], ['XX2', 'XX3', 'T2'], ['XX3', 'XX4', 'T3']];
ok('a survey with its scan is green from the shot that ties it in', run(cover(add('e1', 'notes', [`area:${C}:XX1~XX3`])), trips) === '001110');
ok('its neighbour’s scan does not make that shot green', run(cover(add('e2', 'notes', [`area:${C}:AA1~AA6`])), trips) === '110000');
ok('a survey continued from a scanned one is still missing', run(cover(add('e3', 'notes', [`area:${C}:XX1~XX3`])), [['XX2', 'XX3', 'T2'], ['XX3', 'XX4', 'T3'], ['XX4', 'XX5', 'T3']]) === '100');
ok('…and the other way round: only the continuation is scanned', run(cover(add('e4', 'notes', [`area:${C}:XX4~XX5`])), [['XX2', 'XX3', 'T2'], ['XX3', 'XX4', 'T3'], ['XX4', 'XX5', 'T3']]) === '011');
const loop = [['XX1', 'XX2', 'T2'], ['XX2', 'XX3', 'T2'], ['XX3', 'AA5', 'T2'], ['XX3', 'BB1', 'T4'], ['AA4', 'AA5', 'T1']];
ok('a loop closed onto another survey belongs to the one that closed it', run(cover(add('e5', 'notes', [`area:${C}:XX1~XX3`])), loop) === '11100' && run(cover(add('e6', 'notes', [`area:${C}:AA1~AA9`])), loop) === '00001', run(cover(add('e6', 'notes', [`area:${C}:AA1~AA9`])), loop));
ok('a gap inside one survey is missing', run(cover(add('e7', 'notes', [`area:${C}:XX1~XX2`])), [['XX1', 'XX2', 'T2'], ['XX2', 'XX3', 'T2'], ['XX3', 'XX4', 'T2']]) === '100');
ok('a scan tagged to the survey', run(cover(add('e8', 'notes', [`survey:${C}:T2`])), trips) === '001110');
ok('a scan tagged to a segment', run(cover(add('e9', 'notes', [`segment:${C}:g1`])), trips, { shot: new Map([['XX3|XX4', ['g1']]]) }) === '000001');
ok('a shot known to come from a scan', FL.scanShots(cover(), [{ a: 'Q1', b: 'Q2', code: 'Q', scan: true }, { a: 'Q2', b: 'Q3', code: 'Q' }]).join() === 'true,false');
ok('no scans: everything missing; no shots: nothing', run(cover(), trips) === '000000' && run(cover(), []) === '');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
