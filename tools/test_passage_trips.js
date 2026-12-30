// How many known trips went through a passage, and when it was last seen (viewer_build/libs/passage-trips.js). Made-up caves.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const PT = require('../viewer_build/libs/passage-trips.js');

const FT = 0.3048;
let row = 0;
/** One survey of one shot. Every shot is drawn far from the others unless `at` says where, so nothing is taken for a resurvey. */
const shot = (survey, a, b, day, o = {}) => {
  const len = o.len || 100, y = (row++) * 500, pa = o.at || [0, y, 0], pb = o.to || [pa[0] + len, pa[1], pa[2]];
  const wh = { W: (o.wide || 6) * FT, H: (o.high || 7) * FT };
  return { survey, a, b, day, pa, pb, whA: wh, whB: wh, cave: o.cave || 'Cave Ridge', skip: o.skip };
};
const count = (shots, doors = ['1'], opts) => {
  const r = PT.run(shots, doors, opts), by = {};
  shots.forEach((s, i) => { by[s.survey] = { trips: r.count[i], maybe: r.maybe[i], last: r.last[i], known: r.known[i] }; });
  return Object.assign(by, { all: r });
};

test('the only way in gets a trip for every survey beyond it', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('B', '2', '3', '2005-01-01'), shot('C', '3', '4', '2010-01-01')]);
  assert.deepEqual([r.A.trips, r.B.trips, r.C.trips], [3, 2, 1]);
  assert.deepEqual([r.A.last, r.B.last, r.C.last], ['2010-01-01', '2010-01-01', '2010-01-01']);
  assert.equal(r.all.from, '2001-01-01');
});
test('a side passage does not get the trips that went past it', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('side', '2', '5', '2002-01-01', { len: 3 }), shot('B', '2', '3', '2010-01-01')]);
  assert.deepEqual([r.side.trips, r.side.maybe, r.side.last], [1, 0, '2002-01-01']);
});
const loop = (len, high) => [shot('A', '1', '2', '2001-01-01'), shot('left', '2', '3', '2002-01-01'), shot('right', '2', '3', '2003-01-01', { len, high }), shot('B', '3', '4', '2010-01-01')];
test('round a loop the easiest way counts, and one nearly as easy is a maybe', () => {
  const near = count(loop(140));
  assert.deepEqual([near.left.trips, near.right.trips, near.right.maybe], [2, 1, 1]);
  const far = count(loop(200));
  assert.deepEqual([far.right.trips, far.right.maybe], [1, 0]);
});
test('easiest, not shortest: a long walk wins over a short crawl', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('crawl', '2', '3', '2002-01-01', { high: 2 }), shot('walk', '2', '3', '2003-01-01', { len: 200 }), shot('B', '3', '4', '2010-01-01')]);
  assert.deepEqual([r.crawl.trips, r.walk.trips], [1, 2]);
  assert.equal(Math.round(PT.cost(100, 6 * FT, 2 * FT, 0) / 100), 4);
});
test('a trip did not use a passage that was found later, unless there is no other way', () => {
  const later = count([shot('A', '1', '2', '2001-01-01'), shot('old', '2', '3', '2002-01-01'), shot('new', '2', '3', '2015-01-01', { len: 50 }), shot('B', '3', '4', '2010-01-01')]);
  assert.deepEqual([later.old.trips, later.new.trips, later.new.maybe], [2, 1, 0]);
  const only = count([shot('A', '1', '2', '2001-01-01'), shot('far', '3', '4', '2005-01-01'), shot('link', '2', '3', '2010-01-01')]);
  assert.deepEqual([only.link.trips, only.all.late], [2, 1]);
});
test('every trip comes in at the entrance that is easiest for it', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('B', '2', '3', '2003-01-01'), shot('C', '3', '4', '2005-01-01')], ['1', '4']);
  assert.deepEqual([r.A.trips, r.B.trips, r.C.trips], [2, 1, 1]);
});
test('surveys of one day are one trip, also in two places', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('B', '2', '3', '2005-01-01'), shot('C', '2', '4', '2005-01-01')]);
  assert.deepEqual([r.A.trips, r.all.trips], [2, 2]);
});
test('a survey without a date is a trip that says nothing about when', () => {
  const r = count([shot('A', '1', '2', '2001-01-01'), shot('no date', '2', '3', null)]);
  assert.deepEqual([r.A.trips, r.A.last, r['no date'].trips, r['no date'].last], [2, '2001-01-01', 1, null]);
});
test('a resurvey under other names shares its count with the passage it is in', () => {
  const old = shot('old', '1', '2', '1980-01-01', { at: [0, 0, 0] }), beyond = shot('beyond', '2', '3', '1990-01-01', { at: [100, 0, 0], to: [100, 100, 0] });
  const again = shot('again', 'R1', 'R2', '2020-01-01', { at: [0, 1, 0] }), below = shot('below', '1', '9', '1981-01-01', { at: [0, 0, 0], to: [90, 0, -40] });
  const r = count([old, beyond, again, below]);
  assert.deepEqual([r.old.trips, r.again.trips, r.old.last, r.again.known], [3, 3, '2020-01-01', 1]);
  assert.equal(r.below.trips, 1);
});
test('no count without an entrance, for a piece that is not joined, or for a survey over the ground', () => {
  const shots = [shot('A', '1', '2', '2001-01-01'), shot('piece', '8', '9', '2002-01-01'), shot('ground', '2', '7', '2003-01-01', { skip: true })];
  const r = count(shots);
  assert.deepEqual([r.A.trips, r.piece.known, r.ground.known], [1, 0, 0]);
  assert.deepEqual([...count(shots, []).all.known], [0, 0, 0]);
  assert.ok(PT.isSurface('T12 — Ridge surface survey') && !PT.isSurface('Surface stream'));
});
test('dates: the field wins, else the end of the name; 1900 and nonsense are no date', () => {
  assert.equal(PT.dayOf('2019-07-04', 'T1 (2001-01-01)'), '2019-07-04');
  assert.equal(PT.dayOf(null, 'T1 — North crawl (2001-02-03)'), '2001-02-03');
  assert.equal(PT.dayOf('1900-01-01', 'T1'), null);
  assert.equal(PT.dayOf('', 'T1 (2001-13-03)'), null);
});
test('a slice at a time gives the same as all at once', async () => {
  const shots = loop(140), all = PT.run(shots, ['1']);
  const slow = await new Promise(done => PT.runSoon(shots, ['1'], done, 0));
  assert.deepEqual(slow, all);
  let called = false;
  PT.runSoon(shots, ['1'], () => { called = true; }).cancel();
  await new Promise(done => setTimeout(done, 30));
  assert.equal(called, false);
});
test('the ramp: red at 1, orange by 3, green from 20, the same step for every doubling', () => {
  const at = n => PT.hex(PT.tripsT(n));
  assert.equal(at(1), '#ff3d3d'); assert.equal(at(3), '#ffa033'); assert.equal(at(86), '#2c4d3b'); assert.equal(at(500), at(86));
  assert.ok(Math.abs((PT.tripsT(2) - PT.tripsT(1)) - (PT.tripsT(40) - PT.tripsT(20))) < 1e-9);
  assert.equal(PT.seenT('1976-01-01', '1976-01-01', '2026-01-01'), 0);
  assert.equal(PT.seenT('2026-01-01', '1976-01-01', '2026-01-01'), 1);
  assert.ok(Math.abs(PT.seenT('2001-01-01', '1976-01-01', '2026-01-01') - 0.5) < 0.001);
});
test('a marked entrance in the project: the last word counts, and it can be undone', () => {
  const FL = require('../viewer_build/libs/flexlib.js'), T = 'station:c1:A1';
  const e = (seq, dev, body) => Object.assign({ id: `${dev}.${seq}`, dev, seq, t: `2026-10-0${seq}T10:00:00Z`, who: 'Ana', op: 'entrance.set' }, body);
  const one = e(1, 'x', FL.entranceBody(null, T, true)), P1 = FL.replayProject([one], 'p');
  assert.equal(P1.entrances[T].on, true);
  assert.deepEqual([...FL.entranceMarks(P1, 'c1')], [['A1', true]]);
  const two = e(2, 'y', FL.entranceBody(P1, T, false));
  assert.deepEqual([two.prev, two.base], [true, ['x.1']]);
  assert.equal(FL.replayProject([two, one], 'p').entrances[T].on, false);
  assert.equal(FL.replayProject([one, two, e(3, 'y', FL.entranceUndo(two))], 'p').entrances[T].on, true);
  assert.deepEqual(FL.replayProject([e(1, 'x', { entrance: 'cave:c1', on: true }), e(2, 'x', { entrance: T })], 'p').entrances, {});
});
