// Tests of viewer_build/libs/flexlib.js — the project library shared by the
// viewer / FLEX Field and desktop FLEX: replay, conflicts, documents, sync
// selection and merging, the field-survey reduction, suggested caves.
// Synthetic data only.
//
//   node tools/test_flexlib.js
'use strict';
const path = require('path');
const L = require(path.join(__dirname, '..', 'viewer_build', 'libs', 'flexlib.js'));

let pass = 0, fail = 0;
const ok = (label, cond, info) => { if (cond) pass++; else { fail++; console.error('FAIL ' + label + (info !== undefined ? '\n  ' + JSON.stringify(info) : '')); } };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// A tiny log writer per device, as the hosts do it.
function device(dev, who) {
  let seq = 0, clock = Date.parse('2026-10-25T10:00:00Z');
  return (op, data, at) => {
    seq++;
    const t = new Date(at != null ? at : (clock += 1000)).toISOString();
    return Object.assign({ id: dev + '.' + seq, dev, seq, t, who, op }, data);
  };
}
const A = device('phoneA', 'Ana'), B = device('phoneB', 'Bo'), PC = device('pc', 'Cy');
const pid = 'proj1', cid = 'cave1', cid2 = 'cave2';

// 1) Project, caves, aliases
{
  const log = [
    PC('project.set', { name: 'Cave Ridge area' }),
    PC('cave.set', { cave: cid, name: 'Cave Ridge', sources: [{ file: 'CaveRidge-V1.plt' }] }),
    PC('cave.alias', { cave: cid, alias: 'CaveRidge-V1.plt' }),
    PC('cave.set', { cave: cid2, name: 'Little Pit' }),
    PC('cave.alias', { cave: cid, alias: 'CaveRidge-V2.plt' }),
    PC('project.lists', { add: { types: ['Needs SCUBA'] } }),
  ];
  const S = L.replayProject(log, pid);
  ok('project name', S.name === 'Cave Ridge area');
  ok('two caves', L.liveCaves(S).length === 2);
  ok('alias → cave', L.caveForName(S, 'CaveRidge-V2.plt') === cid);
  ok('name → cave (case-insensitive)', L.caveForName(S, 'little pit') === cid2);
  ok('unknown → null', L.caveForName(S, 'Other') === null);
  const lists = L.leadLists(S);
  ok('lead types extended per project', lists.types.some(x => x[0] === 'Needs SCUBA') && lists.types.some(x => x[0] === 'Bedrock dig'));
  ok('same entry merged twice counts once', L.replayProject(log.concat(log), pid).log.length === log.length);
}

// 2) Notes: edits, a conflict, its resolution
{
  const st = L.T.station(cid, 'A3');
  const n1 = A('note.set', { note: 'n1', target: st, text: 'Drips here' });
  const n2 = A('note.set', { note: 'n1', text: 'Drips here, cold air', base: [n1.id] });
  let S = L.replayProject([n1, n2], pid);
  ok('note edited', S.notes.n1.text === 'Drips here, cold air' && S.notes.n1.target === st && !S.notes.n1.conflict);
  ok('notesOn station', L.notesOn(S, st).length === 1);
  // Two phones edit the same note without seeing each other.
  const b1 = B('note.set', { note: 'n1', text: 'Drips; mud floor', base: [n2.id] });
  const a3 = A('note.set', { note: 'n1', text: 'Drips; strong air out', base: [n2.id] });
  S = L.replayProject([n1, n2, b1, a3], pid);
  ok('conflict flagged, both kept', S.notes.n1.conflict && S.notes.n1.conflict.length === 2, S.notes.n1);
  ok('…shows the later one meanwhile', S.notes.n1.text === 'Drips; strong air out');
  const fix = PC('note.set', { note: 'n1', text: 'Drips; mud floor; strong air out', base: [b1.id, a3.id] });
  S = L.replayProject([n1, n2, b1, a3, fix], pid);
  ok('saving over both resolves it', !S.notes.n1.conflict && S.notes.n1.text.includes('mud floor'));
  ok('history keeps every version', S.notes.n1.history.length === 5);
  const del = A('note.set', { note: 'n1', text: '', base: [fix.id] });
  S = L.replayProject([n1, n2, b1, a3, fix, del], pid);
  ok('removed note', S.notes.n1.deleted && L.notesOn(S, st).length === 0);
}

// 3) Leads: per-field last writer, conflicts only on the same field
{
  const st = L.T.station(cid, 'B3');
  const l1 = PC('lead.set', { lead: 'L1', target: st, fields: { status: 'open', types: ['Sediment dig'], desc: 'Mud fill, air' }, source: 'breakout' });
  const a = A('lead.set', { lead: 'L1', fields: { status: 'confirmed', air: 'Blowing out' }, base: [l1.id] });
  const b = B('lead.set', { lead: 'L1', fields: { w: 0.4, h: 0.3 }, base: [l1.id] });
  let S = L.replayProject([l1, a, b], pid);
  const ld = S.leads.L1;
  ok('lead fields merged', ld.fields.status === 'confirmed' && ld.fields.w === 0.4 && ld.fields.types[0] === 'Sediment dig', ld);
  ok('different fields: no conflict', !ld.conflicts, ld.conflicts);
  ok('who changed status', ld.fieldBy.status.who === 'Ana');
  ok('created = the first entry, even with a slower clock', ld.created.who === 'Cy');
  const b2 = B('lead.set', { lead: 'L1', fields: { status: 'deadend' }, base: [b.id] });
  S = L.replayProject([l1, a, b, b2], pid);
  ok('confirmed is active', L.leadActive(ld));
  ok('same field both ways: conflict', S.leads.L1.conflicts && S.leads.L1.conflicts.status.length === 2, S.leads.L1);
  const del = A('lead.del', { lead: 'L1', base: [a.id, b2.id] });
  S = L.replayProject([l1, a, b, b2, del], pid);
  ok('lead deleted', S.leads.L1.deleted && L.leadsOn(S, st).length === 0);
  ok('status label', L.statusLabel('deadend') === 'Dead end');
  ok('closed statuses leave the active list', ['surveyed', 'deadend', 'mopped', 'notalead'].every(v => !L.leadActive({ fields: { status: v } }))
     && ['open', 'confirmed', 'unknown', undefined].every(v => L.leadActive({ fields: { status: v } })));
}

// Inventories (inv.set / inv.log / inv.del / inv.restore): contents worked out from a dated log, conflicts, undo,
// list mode, photos, "possibly out of date".
{
  const D1 = device('invA', 'Ana'), D2 = device('invB', 'Bo');
  const st = L.T.station(cid, 'T6'), H = n => String(n).repeat(64).slice(0, 64);
  const mk = (dev, op, data, at) => dev(op, data, at);
  const day = d => Date.parse(d + 'T12:00:00Z');
  const set = mk(D1, 'inv.set', { inv: 'iv1', target: st, fields: { name: 'Rope cache', desc: 'Blue barrel behind the boulder', mode: 'log' }, prev: null });
  const left = mk(D1, 'inv.log', { inv: 'iv1', log: 'e1', date: '2026-01-10', action: 'left', items: [{ name: 'Rope 50 m', qty: 2 }, { name: 'Stove', qty: 1 }], text: 'In the blue barrel', prev: null });
  const took = mk(D2, 'inv.log', { inv: 'iv1', log: 'e2', date: '2026-02-01', by: 'Bo and Cy', action: 'took', items: [{ name: 'rope 50 m', qty: 1 }], prev: null });
  let S = L.replayProject([set, left, took], pid);
  let I = S.inventories.iv1;
  ok('inventory: one, at its target, with name, description, mode', I && I.target === st && I.name === 'Rope cache' && I.desc.startsWith('Blue barrel') && I.mode === 'log' && !I.deleted && !I.orphan, I);
  ok('inventory: listed live, found by target, none elsewhere', L.liveInventories(S).length === 1 && L.invsOn(S, st).length === 1 && L.invsOn(S, L.T.station(cid, 'T7')).length === 0 && L.invsOn(S, L.T.feature('f1')).length === 0);
  ok('inventory: log sorted by date, with who (by, else the author)', I.log.map(e => e.id).join() === 'e1,e2' && I.log[0].created.who === 'Ana' && I.log[1].by === 'Bo and Cy');
  ok('contents: left adds, took subtracts (names match without case), by name', I.contents.map(c => c.name + ' ' + c.qty).join('|') === 'Rope 50 m 1|Stove 1', I.contents);
  ok('contents: last change per item; never checked yet', I.contents[0].changed === '2026-02-01' && I.contents[1].changed === '2026-01-10' && !I.contents[0].checked && I.checked === '', I.contents);
  ok('contents: an empty replay has no inventories', Object.keys(L.replayProject([PC('project.set', { name: 'x' })], pid).inventories).length === 0);

  // checked sets the counts seen; items it does not list are untouched, unless it was a complete count
  const chk = mk(D1, 'inv.log', { inv: 'iv1', log: 'e3', date: '2026-03-02', action: 'checked', items: [{ name: 'Rope 50 m', qty: 3 }, { name: 'Tarp', qty: 1 }], prev: null });
  I = L.replayProject([set, left, took, chk], pid).inventories.iv1;
  ok('checked: sets the counts it lists, adds new items, leaves the others', I.contents.map(c => c.name + ' ' + c.qty).join('|') === 'Rope 50 m 3|Stove 1|Tarp 1', I.contents);
  ok('checked: last-checked date for the item and the inventory; changed only where the number changed', I.contents[0].checked === '2026-03-02' && I.contents[0].changed === '2026-03-02' && !I.contents[1].checked && I.contents[2].checked === '2026-03-02' && I.checked === '2026-03-02', I.contents);
  const chkSame = mk(D1, 'inv.log', { inv: 'iv1', log: 'e3', date: '2026-03-02', action: 'checked', items: [{ name: 'Rope 50 m', qty: 1 }], prev: null });
  I = L.replayProject([set, left, took, chkSame], pid).inventories.iv1;
  ok('checked: the same number is a check, not a change', I.contents[0].qty === 1 && I.contents[0].changed === '2026-02-01' && I.contents[0].checked === '2026-03-02', I.contents[0]);
  const chkAll = mk(D1, 'inv.log', { inv: 'iv1', log: 'e3', date: '2026-03-02', action: 'checked', all: true, items: [{ name: 'Rope 50 m', qty: 1 }], prev: null });
  I = L.replayProject([set, left, took, chkAll], pid).inventories.iv1;
  ok('checked, complete count: what it does not list is gone (kept as gone, with the date)', I.contents.map(c => c.name).join() === 'Rope 50 m' && I.gone.length === 1 && I.gone[0].name === 'Stove' && I.gone[0].checked === '2026-03-02', I);
  const chk0 = mk(D1, 'inv.log', { inv: 'iv1', log: 'e3', date: '2026-03-02', action: 'checked', items: [{ name: 'Stove', qty: 0 }], prev: null });
  I = L.replayProject([set, left, took, chk0], pid).inventories.iv1;
  ok('checked with 0: that item is gone, the rest stays', I.contents.map(c => c.name).join() === 'Rope 50 m' && I.gone[0].name === 'Stove');
  // took more than was recorded: never below zero, the record is flagged short
  const over = mk(D1, 'inv.log', { inv: 'iv1', log: 'e4', date: '2026-04-01', action: 'took', items: [{ name: 'Stove', qty: 3 }, { name: 'Carbide', qty: 1 }], prev: null });
  I = L.replayProject([set, left, took, over], pid).inventories.iv1;
  ok('took more than there was: 0 left and the shortfall noted (not negative)', I.contents.map(c => c.name).join() === 'Rope 50 m' && I.gone.some(g => g.name === 'Stove') && I.gone.some(g => g.name === 'Carbide'), I);
  const short = L.replayProject([set, left, over], pid).inventories.iv1;
  ok('...and its short count is kept for the table', short.gone.length === 2, short.gone);
  // quantities: none means 1, comma decimals, the same item twice in one entry
  ok('quantities: none counts as 1, "2,5" is 2.5, text is 1, 0 stays 0', L.invQty(undefined) === 1 && L.invQty('') === 1 && L.invQty('2,5') === 2.5 && L.invQty('abc') === 1 && L.invQty(0) === 0 && L.invQty('0') === 0 && L.invQty(-3) === 1);
  ok('items: tidied, the same item twice is added up, empty names dropped', JSON.stringify(L.invItems([{ name: '  Rope  50 m ', qty: 2 }, { name: 'rope 50 M', qty: '1' }, { name: '', qty: 4 }, null])) === '[{"name":"Rope 50 m","qty":3}]');

  // a backdated entry slots into its day; the order of reading changes nothing
  const back = mk(D2, 'inv.log', { inv: 'iv1', log: 'e5', date: '2026-01-20', action: 'took', items: [{ name: 'Stove', qty: 1 }], prev: null });
  I = L.replayProject([set, left, took, chk, back], pid).inventories.iv1;
  ok('dates: a late entry for an earlier day is counted at that day (the later check wins)', I.log.map(e => e.id).join() === 'e1,e5,e2,e3' && I.contents.map(c => c.name + ' ' + c.qty).join('|') === 'Rope 50 m 3|Tarp 1', { log: I.log.map(e => e.id), c: I.contents });
  const all = [set, left, took, chk, back, over];
  const shuffled = [over, back, chk, took, left, set];
  ok('replay does not depend on the order entries are read', JSON.stringify(L.replayProject(all, pid).inventories.iv1.contents) === JSON.stringify(L.replayProject(shuffled, pid).inventories.iv1.contents));
  ok('the same entry merged twice counts once', L.replayProject(all.concat(all), pid).inventories.iv1.log.length === 5);

  // dates as typed are tidied; approximate ones stay as written
  ok('dates: 2026-3-2, 2026/03/02 and 2026.3 are tidied; a year or "c. 1975" stay', L.invDate('2026-3-2') === '2026-03-02' && L.invDate(' 2026/03/02 ') === '2026-03-02' && L.invDate('2026.3') === '2026-03' && L.invDate('2019') === '2019' && L.invDate('c. 1975') === 'c. 1975' && L.invDate(null) === ''
    && L.invLogBody('iv1', { date: '2026-3-2', action: 'note', text: 'x' }).date === '2026-03-02' && L.replayProject([set, mk(D1, 'inv.log', { inv: 'iv1', log: 'e5', date: '2026-3-2', action: 'note', text: 'x' })], pid).inventories.iv1.log[0].dk === '2026-03-02');
  // approximate dates sort and show as typed
  const yr = mk(D1, 'inv.log', { inv: 'iv1', log: 'e6', date: '2019', action: 'left', items: [{ name: 'Old ladder', qty: 1 }], prev: null });
  I = L.replayProject([set, yr, left], pid).inventories.iv1;
  ok('dates: a year-only entry sorts first and shows as typed; an entry with no date counts from the day it was recorded', I.log[0].date === '2019' && I.log[1].date === '2026-01-10'
    && L.replayProject([set, mk(D1, 'inv.log', { inv: 'iv1', log: 'e7', action: 'note', text: 'hi' }, day('2026-05-05'))], pid).inventories.iv1.log[0].date === '2026-05-05');

  // possibly out of date: counted long ago, or never counted and left long ago
  const base = L.replayProject([set, left, took, chk], pid).inventories.iv1;
  const m1 = L.invMark(base, { now: day('2026-09-01') }), m2 = L.invMark(base, { now: day('2027-04-01') }), m3 = L.invMark(base, { now: day('2027-04-01'), staleDays: 800 });
  ok('stale: nothing is, within a year of the last count (Stove: left 2026-01-10, never counted)', m1.contents.every(c => !c.stale) && !m1.stale, m1.contents);
  ok('stale: counted items turn stale after the limit, and uncounted ones from the day they were first left', m2.contents.map(c => c.name + ':' + c.stale).join('|') === 'Rope 50 m:true|Stove:true|Tarp:true' && m2.stale, m2.contents);
  ok('stale: the limit can be set; the copy leaves the replayed inventory alone', m3.contents.every(c => !c.stale) && base.contents.every(c => c.stale === (c.age > 365)));
  const mixed = L.invMark(L.replayProject([set, left, chk], pid).inventories.iv1, { now: day('2026-12-01') });
  ok('stale: an item counted recently is fresh next to one never counted and left a year ago', mixed.contents.find(c => c.name === 'Tarp').stale === false && mixed.contents.find(c => c.name === 'Stove').stale === (Math.floor((day('2026-12-01') - Date.UTC(2026, 0, 10)) / 864e5) > 365) && L.invAge('2026-01-10', day('2026-01-20')) === 10 && L.invAge('x', 0) === null);

  // conflicts: inv.set fields per field; a log entry edited twice without seeing the other
  const e2a = mk(D1, 'inv.set', { inv: 'iv1', fields: { name: 'Rope store' }, prev: { name: 'Rope cache' }, base: [set.id] });
  const e2b = mk(D2, 'inv.set', { inv: 'iv1', fields: { desc: 'Under the ledge' }, prev: { desc: 'Blue barrel behind the boulder' }, base: [set.id] });
  I = L.replayProject([set, e2a, e2b], pid).inventories.iv1;
  ok('inv.set: edits of different fields both count, no conflict', I.name === 'Rope store' && I.desc === 'Under the ledge' && !I.conflicts, I.conflicts);
  const e3b = mk(D2, 'inv.set', { inv: 'iv1', fields: { name: 'Rope depot' }, base: [set.id] });
  I = L.replayProject([set, e2a, e3b], pid).inventories.iv1;
  ok('inv.set: the same field changed on two devices is a conflict, both kept', I.conflicts && I.conflicts.name && I.conflicts.name.length === 2 && ['Rope store', 'Rope depot'].includes(I.name), I.conflicts);
  const fix = mk(D1, 'inv.set', { inv: 'iv1', fields: { name: 'Rope depot' }, base: [e2a.id, e3b.id] });
  ok('inv.set: saving over both resolves it', !L.replayProject([set, e2a, e3b, fix], pid).inventories.iv1.conflicts);
  const l2a = mk(D1, 'inv.log', { inv: 'iv1', log: 'e1', items: [{ name: 'Rope 50 m', qty: 5 }], base: [left.id] });
  const l2b = mk(D2, 'inv.log', { inv: 'iv1', log: 'e1', items: [{ name: 'Rope 50 m', qty: 4 }], base: [left.id] });
  const l2c = mk(D2, 'inv.log', { inv: 'iv1', log: 'e1', text: 'Both barrels', base: [left.id] });
  I = L.replayProject([set, left, l2a, l2b], pid).inventories.iv1;
  ok('inv.log: one entry edited on two devices: conflict on that field, both kept', I.log[0].conflicts && I.log[0].conflicts.items.length === 2, I.log[0].conflicts);
  I = L.replayProject([set, left, l2a, l2c], pid).inventories.iv1;
  ok('inv.log: edits of different fields of one entry both count', !I.log[0].conflicts && I.log[0].text === 'Both barrels' && I.log[0].items[0].qty === 5, I.log[0]);
  I = L.replayProject([set, left, l2a, l2b, mk(D1, 'inv.log', { inv: 'iv1', log: 'e1', items: [{ name: 'Rope 50 m', qty: 4 }], base: [l2a.id, l2b.id] })], pid).inventories.iv1;
  ok('inv.log: saving over both resolves it', !I.log[0].conflicts && I.log[0].items[0].qty === 4);

  // remove and undo
  const rm = mk(D1, 'inv.log', { inv: 'iv1', log: 'e2', removed: true, prev: { date: '2026-02-01', by: 'Bo and Cy', action: 'took', items: [{ name: 'rope 50 m', qty: 1 }], all: false, photos: [], text: '' }, base: [took.id] });
  I = L.replayProject([set, left, took, rm], pid).inventories.iv1;
  ok('inv.log: a removed entry is out of the log and the counts', I.log.length === 1 && I.contents.find(c => c.name === 'Rope 50 m').qty === 2, I.log);
  const unrm = Object.assign(D1('x', {}), L.invUndo(Object.assign({ id: 'invA.99' }, rm)));
  I = L.replayProject([set, left, took, rm, unrm], pid).inventories.iv1;
  ok('undo of a removed entry brings it back as it was', I.log.map(e => e.id).join() === 'e1,e2' && I.log[1].by === 'Bo and Cy' && I.contents.find(c => c.name === 'Rope 50 m').qty === 1, I.log);
  const undoNew = Object.assign(D1('x', {}), L.invUndo(left));
  I = L.replayProject([set, left, took, undoNew], pid).inventories.iv1;
  ok('undo of a new entry takes it out', I.log.map(e => e.id).join() === 'e2' && undoNew.removed === true && undoNew.log === 'e1');
  const edit = Object.assign(mk(D1, 'inv.log', { inv: 'iv1', log: 'e1', items: [{ name: 'Rope 50 m', qty: 9 }], prev: { items: left.items }, base: [left.id] }));
  const undoEdit = Object.assign(D1('x', {}), L.invUndo(edit));
  I = L.replayProject([set, left, edit, undoEdit], pid).inventories.iv1;
  ok('undo of an edit puts the earlier items back', I.log[0].items.length === 2 && I.log[0].items[0].qty === 2, I.log[0].items);
  const del = mk(D1, 'inv.del', { inv: 'iv1', base: set.heads });
  S = L.replayProject([set, left, del], pid);
  ok('inv.del: gone from the live list, the record and its log kept', S.inventories.iv1.deleted && L.liveInventories(S).length === 0 && S.inventories.iv1.log.length === 1);
  const res = Object.assign(D1('x', {}), L.invUndo(del));
  ok('undo of a removal: inv.restore brings it back; undo of that removes it again', res.op === 'inv.restore' && L.liveInventories(L.replayProject([set, left, del, res], pid)).length === 1 && L.invUndo(Object.assign({ id: 'q.1' }, res)).op === 'inv.del');
  const un1 = L.invUndo(set);
  ok('undo of a new inventory removes it', un1.op === 'inv.del' && un1.inv === 'iv1');
  const un2 = Object.assign(D1('x', {}), L.invUndo(e2a));
  ok('undo of a rename puts the name back', L.replayProject([set, e2a, un2], pid).inventories.iv1.name === 'Rope cache' && un2.fields.name === 'Rope cache');
  ok('undo: proposals and unknown things have none', L.invUndo(Object.assign({}, left, { proposed: { by: 'x' } })) === null && L.invUndo({ id: 'a.1', op: 'note.set', inv: 'iv1' }) === null && L.invUndo(null) === null);

  // list mode: a simple list; the log stays for when it is switched back
  const toList = mk(D1, 'inv.set', { inv: 'iv1', fields: { mode: 'list', list: '2 ropes\nstove\nblue tarp' }, prev: { mode: 'log', list: '' }, base: [set.id] });
  I = L.replayProject([set, left, took, toList], pid).inventories.iv1;
  ok('list mode: mode and text kept; the log still replays', I.mode === 'list' && I.list.startsWith('2 ropes') && I.log.length === 2 && I.contents.length === 2, I);
  ok('list mode: one line for lists and markers', L.invLine(I) === '2 ropes, stove, blue tarp' && L.invLine(base) === 'Rope 50 m ×3, Stove, Tarp' && L.invLine(L.replayProject([set, left], pid).inventories.iv1) === 'Rope 50 m ×2, Stove' && L.invLine(base, 2) === 'Rope 50 m ×3, Stove +1');
  const listLate = L.invMark(I, { now: Date.parse(toList.t) + 400 * 864e5 }), listSoon = L.invMark(I, { now: Date.parse(toList.t) + 10 * 864e5 });
  ok('list mode: a list nobody edited for a year is possibly out of date', listLate.stale && !listSoon.stale && listLate.listAge === 400, [listLate.stale, listSoon.stale, listLate.listAge]);
  const back2 = mk(D1, 'inv.set', { inv: 'iv1', fields: { mode: 'log' }, prev: { mode: 'list' }, base: [toList.id] });
  ok('switching back to the log shows the counts again', L.replayProject([set, left, took, toList, back2], pid).inventories.iv1.mode === 'log');

  // photos: page references with the date of their entry, newest first; page types kept; bad hashes dropped
  const ph = mk(D1, 'inv.log', { inv: 'iv1', log: 'e8', date: '2026-05-01', action: 'note', text: 'Barrel lid', photos: [{ h: H(1), ext: 'jpg', w: 800, ht: 600, name: 'lid.jpg' }, { h: 'zz', ext: 'jpg' }, { h: H(2), ext: 'PNG' }], prev: null });
  I = L.replayProject([set, left, ph], pid).inventories.iv1;
  ok('photos: kept as pages with the entry date, newest first, bad hashes dropped', I.photos.length === 2 && I.photos[0].date === '2026-05-01' && I.photos[0].log === 'e8' && I.photos[1].ext === 'png' && I.photos[0].w === 800, I.photos);
  const sel = L.selectForSync([set, left, ph].map((e, i) => Object.assign({ scope: 'x' }, e)), [], L.replayProject([set, left, ph], pid), L.replayDocs([]), null, 'all');
  ok('sync file: the photos of inventory entries travel as pages', sel.blobs.includes(H(1) + '.jpg') && sel.blobs.includes(H(2) + '.png') && sel.count === 3, sel.blobs);

  // an archive's suggestion changes nothing until accepted
  const prop = mk(D2, 'inv.log', { inv: 'iv1', log: 'e9', date: '1998-07-01', action: 'left', items: [{ name: 'Ladder', qty: 1 }], proposed: { by: 'archive', confidence: 0.7, evidence: [] } });
  I = L.replayProject([set, left, prop], pid).inventories.iv1;
  ok('proposal: not counted before it is accepted', !I.contents.some(c => c.name === 'Ladder'));
  const acc = mk(D1, 'accept', { ref: prop.id });
  I = L.replayProject([set, left, prop, acc], pid).inventories.iv1;
  ok('proposal: accepted, it is an entry of the log at its date', I.contents.some(c => c.name === 'Ladder') && I.log[0].id === 'e9' && I.log[0].date === '1998-07-01', I.log.map(e => e.id));

  // a log with no inv.set yet (the other half arrives in a later sync file): kept, not listed
  S = L.replayProject([left], pid);
  ok('orphan log: the inventory is there but not placed, so not listed', S.inventories.iv1.orphan && S.inventories.iv1.log.length === 1 && L.liveInventories(S).length === 0);
  ok('orphan log: it joins its inventory once the inv.set comes', !L.replayProject([left, set], pid).inventories.iv1.orphan && L.liveInventories(L.replayProject([left, set], pid)).length === 1);

  // surface point target, move to another target
  const fset = mk(D1, 'inv.set', { inv: 'iv2', target: L.T.feature('f1'), fields: { name: 'Dig kit', mode: 'log' }, prev: null });
  S = L.replayProject([set, fset], pid);
  ok('surface point: found by its feature target', L.invsOn(S, 'feature:f1').map(i => i.name).join() === 'Dig kit' && L.liveInventories(S).map(i => i.name).join() === 'Dig kit,Rope cache');
  const mv = mk(D1, 'inv.set', { inv: 'iv2', target: L.T.station(cid, 'T7'), fields: {}, prev: { target: 'feature:f1' }, base: [fset.id] });
  ok('moved to another place: the target follows the latest edit', L.replayProject([set, fset, mv], pid).inventories.iv2.target === L.T.station(cid, 'T7'));

  // an inventory that came in an export is adopted with the same ids on every device: they merge into one, no conflict
  const exp = L.invPayload(L.replayProject([set, left, took, chk, ph], pid).inventories.iv1);
  const adopt = L.invAdoptBodies(exp, L.T.station(cid2, 'T6'));
  ok('adopt: an inv.set with the export\'s id and one inv.log per exported entry (same log ids, oldest first)', adopt[0].op === 'inv.set' && adopt[0].inv === 'iv1' && adopt[0].target === L.T.station(cid2, 'T6') && adopt[0].fields.name === 'Rope cache' && adopt[0].source === 'export'
    && adopt.slice(1).map(b => b.log).join() === 'e1,e2,e3,e8' && adopt.slice(1).every(b => b.op === 'inv.log' && b.inv === 'iv1'), adopt.map(b => b.log || b.op));
  const onA = adopt.map(b => { const { op, ...d } = b; return D1(op, d); }), onB = adopt.map(b => { const { op, ...d } = b; return D2(op, d); });
  const merged = L.replayProject(onA.concat(onB), pid).inventories.iv1, solo = L.replayProject(onA, pid).inventories.iv1;
  ok('adopt: two devices adopting the same export make one inventory with the same log and counts, and no conflicts', merged.log.length === 4 && JSON.stringify(merged.contents) === JSON.stringify(solo.contents) && !merged.conflicts && merged.log.every(e => !e.conflicts)
    && merged.contents.map(c => c.name + c.qty).join() === 'Rope 50 m3,Stove1,Tarp1' && merged.photos.length === 2 && merged.photos[0].h === H(1), merged.log.map(e => e.id));
  ok('adopt: a bad export entry is skipped, a list-mode export keeps its list', L.invAdoptBodies({ id: 'x', name: 'N', mode: 'list', list: 'a', log: [null, { date: '2026-01-01' }] }, 'feature:f1').length === 1 && L.invAdoptBodies({ id: 'x', mode: 'list', list: 'a' }, 'feature:f1')[0].fields.list === 'a');

  // building the records
  const nb = L.invSetBody(null, { target: st, name: '  Rope   cache ', desc: 'x', mode: 'list', list: 'a' });
  ok('invSetBody: a new inventory', nb.op === 'inv.set' && nb.target === st && nb.fields.name === 'Rope cache' && nb.fields.mode === 'list' && nb.prev === null && !('base' in nb), nb);
  const cur = L.replayProject([set, left], pid).inventories.iv1;
  ok('invSetBody: nothing changed is null; a change carries prev and base', L.invSetBody(cur, { name: 'Rope cache', mode: 'log' }) === null
    && JSON.stringify(L.invSetBody(cur, { name: 'Depot' }).prev) === '{"name":"Rope cache"}' && L.invSetBody(cur, { name: 'Depot' }).base[0] === set.id);
  const lb = L.invLogBody('iv1', { date: '2026-06-01', action: 'left', items: [{ name: 'Tarp', qty: '2' }], photos: [{ h: H(3), ext: 'jpg' }] });
  ok('invLogBody: a new entry (id, normalised items, prev null)', lb.op === 'inv.log' && lb.inv === 'iv1' && /^[a-z0-9]{12}$/.test(lb.log) && lb.items[0].qty === 2 && lb.prev === null && lb.photos.length === 1 && lb.all === false, lb);
  ok('invLogBody: today when no date; a note carries no items; "all" only on a check', /^\d{4}-\d{2}-\d{2}$/.test(L.invLogBody('iv1', { action: 'note', items: [{ name: 'x' }], all: true, text: 't' }).date) && L.invLogBody('iv1', { action: 'note', items: [{ name: 'x' }] }).items.length === 0 && L.invLogBody('iv1', { action: 'left', all: true, items: [] }).all === false && L.invLogBody('iv1', { action: 'checked', all: true, items: [] }).all === true);
  const ent = L.replayProject([set, left], pid).inventories.iv1.log[0];
  ok('invLogBody: an edit with no change is null; with a change it keeps the log id, prev and base', L.invLogBody('iv1', { date: ent.date, by: ent.by, action: ent.action, items: ent.items, photos: ent.photos, text: ent.text }, ent) === null
    && (e => e.log === 'e1' && e.prev.text === 'In the blue barrel' && e.base[0] === left.id && e.text === 'Changed')(L.invLogBody('iv1', { date: ent.date, action: ent.action, items: ent.items, text: 'Changed' }, ent)));
  const lrm = L.invLogRemoveBody('iv1', ent);
  ok('invLogRemoveBody: removed, with the entry as it was for the undo', lrm.removed === true && lrm.log === 'e1' && lrm.prev.items.length === 2 && lrm.base[0] === left.id);
  const pay = L.invPayload(L.replayProject([set, left, took, chk, ph], pid).inventories.iv1);
  ok('invPayload: what the export carries (contents with dates, the log with photo references)', pay.id === 'iv1' && pay.target === st && pay.contents.length === 3 && pay.checked === '2026-03-02' && pay.log.length === 4
    && pay.log[3].photos[0].h === H(1) && pay.log[0].by === 'Ana' && pay.log[1].by === 'Bo and Cy' && pay.contents[0].checked === '2026-03-02' && pay.contents[0].since === '2026-03-02' && pay.contents[1].since === '2026-01-10' && !('created' in pay.log[0]), pay);
  ok('invPayload: it survives JSON (it goes into caves.json)', JSON.stringify(JSON.parse(JSON.stringify(pay))) === JSON.stringify(pay));

  // entries made by something else (a sync file, an older build, a bug) must never stop the log from replaying
  {
    const J = (op, d) => Object.assign({ id: 'j.' + Math.random().toString(36).slice(2), dev: 'j', seq: 1, t: '2026-06-01T00:00:00Z', who: 'x', op }, d);
    const junk = [J('inv.set', { inv: 'ij', target: 5, fields: 'nope' }), J('inv.set', { inv: 'ij', target: 'station:c:A', fields: { name: null, mode: 7, list: { a: 1 } } }),
      J('inv.log', { inv: 'ij', log: 'x1', items: 'rope', photos: 'p', date: {}, action: 3, text: 9, by: [] }), J('inv.log', { inv: 'ij', log: 'x2', items: [null, 4, { name: {}, qty: 'q' }, { name: 'ok', qty: -2 }], photos: [null, 3, { h: 5 }], date: '2026-02-30' }),
      J('inv.log', { inv: 'ij', items: [{ name: 'a', qty: 1 }], action: 'left' }), J('inv.log', { inv: '', log: 'x3' }), J('inv.log', { log: 'x4' }), J('inv.del', { inv: 'ij' }), J('inv.restore', { inv: 'nowhere' }),
      J('inv.log', { inv: 'ij', log: 'x5', removed: 'yes' })];
    let S = null, threw = null;
    try { S = L.replayProject(junk, pid); L.liveInventories(S).forEach(i => { L.invPayload(i); L.invLine(i); L.invMark(i, { now: 0 }); }); } catch (e) { threw = e; }
    ok('junk inv.* entries replay without an error (bad ones are tamed or skipped)', !threw && S && S.inventories.ij && S.inventories.ij.log.every(e => ['left', 'took', 'checked', 'note'].includes(e.action) && Array.isArray(e.items)), threw && String(threw.stack).slice(0, 300));
  }

  // any order of reading the same entries gives the same inventory (what devices merge into must not depend on file order)
  {
    const mixed = [set, left, took, chk, back, over, edit, rm, unrm, e2a, e2b, toList, back2, ph, prop, acc, del, res];
    const fixedNow = day('2027-01-01'), view = es => JSON.stringify(Object.values(L.replayProject(es, pid).inventories).map(i => L.invMark(i, { now: fixedNow })).map(i => [i.id, i.target, i.name, i.desc, i.mode, i.list, i.deleted, i.heads, i.conflicts || null,
      i.log.map(e => [e.id, e.date, e.items, e.text, e.removed, e.conflicts || null]), i.contents.map(c => [c.name, c.qty, c.changed, c.checked, c.stale]), i.gone, i.checked, i.stale]));
    const base0 = view(mixed);
    let same0 = true, seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let k = 0; k < 60 && same0; k++) { const p = mixed.slice().sort(() => rnd() - 0.5); same0 = view(p) === base0; }
    ok('inventories: 60 random orders of the same mixed log (edits, removals, undo, a suggestion, two devices) replay identically', same0);
  }
}

// Inventories move with their place: a cave to another project (caveBundle, caveMoveEntries, caveMoveClear), a surface
// point between a project and My data (featureInvMove). Same inventory id and log entry ids on the other side; the source
// removes its copy.
{
  const D1 = device('mvA', 'Ana'), D2 = device('mvB', 'Bo'), X = device('mvX', 'Cy'), H = n => String(n).repeat(64).slice(0, 64);
  const st1 = L.T.station('c1', 'T6');
  const caveSet = (c, n) => D1('cave.set', { cave: c, name: n });
  const set1 = D1('inv.set', { inv: 'iv1', target: st1, fields: { name: 'Rope cache', desc: 'Blue barrel', mode: 'log', list: '' }, prev: null });
  const left = D1('inv.log', { inv: 'iv1', log: 'e1', date: '2026-01-10', by: 'Ana', action: 'left', items: [{ name: 'Rope 50 m', qty: 2 }, { name: 'Stove', qty: 1 }], photos: [{ h: H(1), ext: 'jpg', w: 800, ht: 600 }], text: 'In the barrel', prev: null });
  const took = D2('inv.log', { inv: 'iv1', log: 'e2', date: '2026-02-01', action: 'took', items: [{ name: 'rope 50 m', qty: 1 }], prev: null });         // no `by`: Bo wrote it
  const mist = D1('inv.log', { inv: 'iv1', log: 'e3', date: '2026-02-02', action: 'left', items: [{ name: 'Tarp', qty: 1 }], prev: null });
  const mistRm = D1('inv.log', { inv: 'iv1', log: 'e3', removed: true, prev: { date: '2026-02-02', action: 'left', items: [{ name: 'Tarp', qty: 1 }] }, base: [mist.id] });
  const set2 = D1('inv.set', { inv: 'iv2', target: L.T.station('c2', 'B1'), fields: { name: 'Other cache', mode: 'log' }, prev: null });
  const listAt = Date.parse('2025-01-05T10:00:00Z');
  const set3 = D1('inv.set', { inv: 'iv3', target: L.T.feature('f1'), fields: { name: 'Dig kit', desc: '', mode: 'list', list: '2 spades\nrope' }, prev: null }, listAt);
  const ph3 = D1('inv.log', { inv: 'iv3', log: 'p1', date: '2025-01-05', action: 'note', text: 'Lid', photos: [{ h: H(2), ext: 'jpg' }], prev: null });
  const srcLog = [caveSet('c1', 'Cave Ridge'), caveSet('c2', 'Little Pit'), set1, left, took, mist, mistRm, set2, set3, ph3];
  const S = L.replayProject(srcLog, 'src');
  const onlyInv = list => list.filter(e => /^inv\./.test(e.op));
  const stamp = (list, dev) => list.map(e => { const { op, ...d } = e; return (dev || X)(op, d); });

  const B = L.caveBundle(S, null, 'c1');
  ok('move: the bundle holds the chests at the cave\'s stations (not another cave\'s, not a surface point\'s), counted', B.inventories.map(i => i.id).join() === 'iv1' && B.counts.inventories === 1 && L.caveBundle(S, null, 'c2').inventories.map(i => i.id).join() === 'iv2', B.counts);
  ok('move: the photos of the chest\'s entries are among the files to copy', B.blobs.some(b => b.h === H(1) && b.ext === 'jpg') && !B.blobs.some(b => b.h === H(2)), B.blobs);
  const T0 = L.replayProject([], 'dst');
  const ins = onlyInv(L.caveMoveEntries(B, T0, {}));
  ok('move: the destination gets the inv.set (same id, place, fields; new, so prev null and no base) and one inv.log per live entry (same ids)', ins[0].op === 'inv.set' && ins[0].inv === 'iv1' && ins[0].target === st1 && ins[0].prev === null && !('base' in ins[0]) && ins[0].fields.name === 'Rope cache'
    && ins[0].fields.desc === 'Blue barrel' && ins.slice(1).map(e => e.op + ':' + e.log).join() === 'inv.log:e1,inv.log:e2' && ins.slice(1).every(e => e.prev === null), ins);
  ok('move: who wrote each entry is kept (by, else the author); an entry that was removed is not carried', ins[1].by === 'Ana' && ins[2].by === 'Bo' && !ins.some(e => e.log === 'e3'), ins.map(e => e.by));
  const all1 = L.caveMoveEntries(B, T0, {});
  const T1 = L.replayProject(stamp(all1), 'dst'), I0 = S.inventories.iv1, I1 = T1.inventories.iv1;
  ok('destination: the same chest (id, place, name, description), the same log, counts and photo', I1 && !I1.deleted && I1.target === st1 && I1.name === 'Rope cache' && I1.desc === 'Blue barrel' && I1.log.map(e => e.id + ':' + e.by).join() === I0.log.map(e => e.id + ':' + (e.by || e.created.who)).join()
    && JSON.stringify(I1.contents.map(c => [c.name, c.qty, c.changed])) === JSON.stringify(I0.contents.map(c => [c.name, c.qty, c.changed])) && I1.photos.length === 1 && I1.photos[0].h === H(1) && !T1.inventories.iv2, I1);
  ok('destination: listed live, found at its station; the other cave\'s chest did not come', L.liveInventories(T1).map(i => i.id).join() === 'iv1' && L.invsOn(T1, st1).length === 1);
  ok('moving again adds nothing (also from a destination that has it all)', onlyInv(L.caveMoveEntries(B, T1, {})).length === 0, onlyInv(L.caveMoveEntries(B, T1, {})).map(e => e.op));
  // a move that stopped halfway: only what is missing is added
  const half = L.replayProject(stamp(all1.filter(e => e.op !== 'inv.log' || e.log !== 'e2')), 'dst');
  ok('a move that stopped halfway: finishing adds only the missing entry', onlyInv(L.caveMoveEntries(B, half, {})).map(e => e.op + ':' + (e.log || '')).join() === 'inv.log:e2');
  // the source lets go
  const clr = onlyInv(L.caveMoveClear(B, S));
  ok('source: one inv.del for the chest, built on what it saw', clr.length === 1 && clr[0].op === 'inv.del' && clr[0].inv === 'iv1' && clr[0].base.join() === I0.heads.join(), clr);
  const S2 = L.replayProject(srcLog.concat(stamp(clr)), 'src');
  ok('source: the chest is removed (its log stays, History can undo), the other cave\'s and the point\'s stay', S2.inventories.iv1.deleted && S2.inventories.iv1.log.length === 2 && L.liveInventories(S2).map(i => i.id).sort().join() === 'iv2,iv3');
  ok('source: removing again adds nothing', onlyInv(L.caveMoveClear(B, S2)).length === 0);
  // back again: restored, plus what was written meanwhile, nothing twice
  const newer = X('inv.log', { inv: 'iv1', log: 'e9', date: '2026-03-01', by: 'Cy', action: 'checked', items: [{ name: 'Rope 50 m', qty: 1 }], prev: null });
  const T1b = L.replayProject(stamp(all1).concat(newer), 'dst'), B2 = L.caveBundle(T1b, null, 'c1');
  const back = onlyInv(L.caveMoveEntries(B2, S2, {}));
  ok('moving back: the removed copy is restored and only the new entry is added', back.map(e => e.op + ':' + (e.log || '')).join() === 'inv.restore:,inv.log:e9' && back[0].base.join() === S2.inventories.iv1.heads.join(), back.map(e => e.op));
  const S3 = L.replayProject(srcLog.concat(stamp(clr), stamp(back)), 'src');
  ok('moving back: live again, with the log of both sides', !S3.inventories.iv1.deleted && S3.inventories.iv1.log.map(e => e.id).join() === 'e1,e2,e9' && S3.inventories.iv1.checked === '2026-03-01' && L.liveInventories(S3).length === 3);
  ok('a bundle from an older host (no inventories) still moves', onlyInv(L.caveMoveEntries(Object.assign({}, B, { inventories: undefined }), T0, {})).length === 0 && onlyInv(L.caveMoveClear(Object.assign({}, B, { inventories: undefined }), S)).length === 0);

  // a surface point between a project and My data: the point has a new id there, so the place follows it
  const M0 = L.replayProject([], 'mine');
  const FM = L.featureInvMove(S, 'f1', M0, 'pf-f1');
  ok('point: the chest is put at the point\'s new id (same inventory id; the list and its mode kept) and the old one let go', FM.put[0].op === 'inv.set' && FM.put[0].inv === 'iv3' && FM.put[0].target === 'feature:pf-f1' && FM.put[0].fields.mode === 'list' && FM.put[0].fields.list === '2 spades\nrope'
    && FM.put.slice(1).map(e => e.log).join() === 'p1' && FM.clear.length === 1 && FM.clear[0].op === 'inv.del' && FM.clear[0].inv === 'iv3', FM);
  ok('point: the photo files to copy are listed', FM.photos.length === 1 && FM.photos[0].h === H(2) && FM.photos[0].ext === 'jpg', FM.photos);
  const M1 = L.replayProject(stamp(FM.put), 'mine'), J = M1.inventories.iv3;
  ok('point: in the other store it is at the new place, as a list, with its entry and photo', J.target === 'feature:pf-f1' && J.mode === 'list' && J.log.length === 1 && J.photos.length === 1 && L.invsOn(M1, 'feature:pf-f1').length === 1 && L.invsOn(M1, 'feature:f1').length === 0);
  ok('point: the list keeps when it was last edited, so it is still possibly out of date (and a list edited today is not)', J.fieldBy.list.t === new Date(listAt).toISOString() && J.fieldBy.list.who === 'Ana' && L.invMark(J, { now: Date.parse('2026-06-01T00:00:00Z') }).stale === true
    && L.invMark(J, { now: listAt + 30 * 864e5 }).stale === false, J.fieldBy);
  ok('point: moving it again adds nothing; a point with no chest, or a chest on another point, gives nothing', L.featureInvMove(S, 'f1', M1, 'pf-f1').put.length === 0 && L.featureInvMove(S, 'nothing-here', M0, 'x').put.length === 0 && L.featureInvMove(S, 'nothing-here', M0, 'x').clear.length === 0);
  const SB = L.replayProject(srcLog.concat(stamp(FM.clear)), 'src');
  ok('point: the source copy is removed; the cave\'s chests are untouched', SB.inventories.iv3.deleted && !SB.inventories.iv1.deleted && L.featureInvMove(SB, 'f1', M1, 'pf-f1').clear.length === 0);
  // the way back: the project already has the removed chest (same id): restored, its place follows the point's new id there
  const MB = L.featureInvMove(M1, 'pf-f1', SB, 'g7');
  ok('point: back into the project: restored there (it was removed), placed at the new point, entries not doubled', MB.put.map(e => e.op).join() === 'inv.restore,inv.set' && MB.put[1].target === 'feature:g7' && MB.put[1].prev.target === 'feature:f1' && MB.clear.length === 1, MB.put.map(e => e.op));
  const SC = L.replayProject(srcLog.concat(stamp(FM.clear), stamp(MB.put)), 'src');
  ok('point: …live at the new point with one copy of each entry', !SC.inventories.iv3.deleted && SC.inventories.iv3.target === 'feature:g7' && SC.inventories.iv3.log.length === 1 && L.invsOn(SC, 'feature:g7').length === 1 && SC.inventories.iv3.fieldBy.list.t === new Date(listAt).toISOString());
}

// causalOrder and the replay never stop on an entry whose `base` is not a list (a damaged or foreign entry)
{
  const E = (id, dev, seq, t, extra) => Object.assign({ id, dev, seq, t, who: 'x', op: 'note.set', note: 'n1', target: 'cave:c9', text: id }, extra);
  const odd = [E('o.1', 'o', 1, '2026-06-01T00:00:00Z', { base: 'o.0' }), E('p.1', 'p', 1, '2026-06-01T00:00:01Z', { base: 5 }), E('q.1', 'q', 1, '2026-06-01T00:00:02Z', { base: null }),
    E('r.1', 'r', 1, '2026-06-01T00:00:03Z', { base: {} }), E('s.1', 's', 1, '2026-06-01T00:00:04Z', { base: true }), E('t.1', 't', 1, '2026-06-01T00:00:05Z', { base: [] })];
  let out = null, err = null;
  try { out = L.causalOrder(odd); } catch (e) { err = e; }
  ok('causalOrder: a base that is not a list does not throw, and every entry is kept', !err && out && out.length === odd.length && new Set(out.map(e => e.id)).size === odd.length, err && err.message);
  // one id written as a string is read as a one-entry list: the entry still comes after the one it names, whatever the clocks say
  const first = E('a.1', 'a', 1, '2026-06-02T00:00:00Z'), after = E('b.1', 'b', 1, '2026-06-01T00:00:00Z', { base: 'a.1', text: 'after' });
  ok('causalOrder: a base written as one id is still honoured (it comes after the entry it names)', L.causalOrder([after, first]).map(e => e.id).join() === 'a.1,b.1' && L.causalOrder([first, after]).map(e => e.id).join() === 'a.1,b.1');
  let S4 = null, err2 = null;
  try { S4 = L.replayProject(odd.concat(first, after), 'p'); L.replayDocs(odd.map(e => Object.assign({}, e, { op: 'doc.add', doc: 'd' + e.id, pages: [] }))); } catch (e) { err2 = e; }
  ok('replay: such entries do not stop the project or the documents replaying (heads and proposals read them the same way)', !err2 && S4 && S4.notes.n1 && S4.notes.n1.text, err2 && err2.message);
  const prop = E('u.1', 'u', 1, '2026-06-03T00:00:00Z', { op: 'lead.set', lead: 'L1', fields: { status: 'open' }, base: 'x.1', proposed: { by: 'archive', confidence: 0.5 } });
  let S5 = null, err3 = null;
  try { S5 = L.replayProject([prop, E('v.1', 'v', 1, '2026-06-03T00:00:01Z', { op: 'accept', ref: 'u.1', base: 7 })], 'p'); } catch (e) { err3 = e; }
  ok('proposals: an accepted suggestion whose base is not a list is accepted all the same', !err3 && S5 && S5.leads.L1 && S5.leads.L1.fields.status === 'open', err3 && err3.message);
}

// 4) Documents: pages, tags, rotation, membership, inbox
{
  const S = L.replayProject([PC('cave.set', { cave: cid, name: 'Cave Ridge' }), PC('lead.set', { lead: 'L9', target: L.T.station(cid, 'A1'), fields: { status: 'open' } })], pid);
  const pg = h => ({ h, ext: 'jpg', w: 1000, ht: 1400, name: h + '.jpg' });
  const docs = [
    PC('doc.add', { doc: 'd1', title: 'Survey book p1–3', kind: 'survey notes', pages: [pg('aaa'), pg('bbb')], tags: [L.T.project(pid)] }),
    PC('doc.add', { doc: 'd2', title: 'Trip report', pages: [pg('ccc')], tags: [L.T.project('otherProject')] }),
    A('doc.add', { doc: 'd3', title: 'Lead photo', pages: [pg('ddd')], tags: [L.T.lead('L9')] }),
    A('doc.tag', { doc: 'd1', target: L.T.survey(cid, 'A') }),
    A('doc.tag', { doc: 'd1', target: L.T.station(cid, 'A3') }),
    B('doc.rotate', { doc: 'd1', h: 'bbb', rot: 90 }),
    B('doc.pages', { doc: 'd1', add: [pg('eee'), pg('aaa')] }),
    B('doc.add', { doc: 'd4', title: 'Unsorted scan', pages: [pg('fff')], tags: [L.T.project(pid)] }),
    PC('doc.tag', { doc: 'd2', target: L.T.cave(cid) }),
    PC('doc.untag', { doc: 'd1', target: L.T.station(cid, 'A3') }),
    A('doc.set', { doc: 'd4', fields: { title: 'Scan 12' } }),
  ];
  const D = L.replayDocs(docs);
  ok('pages kept once (re-add ignored), in order', D.docs.d1.pages.map(p => p.h).join() === 'aaa,bbb,eee', D.docs.d1.pages);
  ok('rotation', D.docs.d1.pages[1].rot === 90);
  ok('tag then untag', !D.docs.d1.tags[L.T.station(cid, 'A3')] && D.docs.d1.tags[L.T.survey(cid, 'A')]);
  const mine = L.docsOf(D, S).map(d => d.id).sort().join();
  ok('docs of the project (by project, cave, lead tags)', mine === 'd1,d2,d3,d4', mine);
  ok('d2 also in its other project', L.docInProject(D.docs.d2, { id: 'otherProject', caves: {}, leads: {} }));
  ok('inbox = only the project tag', L.docInbox(D.docs.d4, S) && !L.docInbox(D.docs.d1, S));
  const fs = L.docsForStation(D, S, cid, 'A3', ['A']);
  ok('station docs: survey level after untag', fs.station.length === 0 && fs.survey.map(d => d.id).join() === 'd1' && fs.cave.map(d => d.id).join() === 'd2', fs);
  ok('lead docs', L.docsForTarget(D, L.T.lead('L9')).map(d => d.id).join() === 'd3');
  ok('doc title edited', D.docs.d4.title === 'Scan 12');

  // 5) Sync selection: everything, then only what is new since
  const pLog = [PC('note.set', { note: 'nn', target: L.T.station(cid, 'A1'), text: 'x' })];
  const S2 = L.replayProject([PC('cave.set', { cave: cid, name: 'Cave Ridge' }), PC('lead.set', { lead: 'L9', target: L.T.station(cid, 'A1'), fields: {} })].concat(pLog), pid);
  const projEntries = S2.log;
  let sel = L.selectForSync(projEntries, docs, S2, D, null, 'since');
  ok('first sync file: all of the project', sel.entries[L.projScope(pid)].length === projEntries.length);
  ok('…and every entry of its documents (d1–d4)', sel.entries.docs.length === docs.length, sel.entries.docs.map(e => e.doc));
  ok('…with their pages', sel.blobs.sort().join() === 'aaa.jpg,bbb.jpg,ccc.jpg,ddd.jpg,eee.jpg,fff.jpg', sel.blobs);
  const sent = sel.sent;
  const later = A('doc.tag', { doc: 'd4', target: L.T.station(cid, 'A1') });
  const notMine = A('doc.add', { doc: 'd5', title: 'Elsewhere', pages: [pg('zzz')], tags: [L.T.project('otherProject')] });
  const D2 = L.replayDocs(docs.concat([later, notMine]));
  sel = L.selectForSync(projEntries, docs.concat([later, notMine]), S2, D2, sent, 'since');
  ok('next sync file: only the new entry', sel.count === 1 && sel.entries.docs[0].id === later.id, sel.entries);
  ok('…no pages already sent, none of other projects', sel.blobs.length === 0, sel.blobs);
  ok('"everything" ignores what was sent', L.selectForSync(projEntries, docs, S2, D, sent, 'all').count === projEntries.length + docs.length);
  const man = L.syncManifest(S2, 'pc', 'Cy', L.selectForSync(projEntries, docs, S2, D, null, 'all'));
  ok('manifest ranges', man.scopes.docs.pc.n === 4 && man.scopes.docs.phoneA.n === 4 && man.project.id === pid, man);

  // 6) Merging: union by id, malformed skipped
  const known = new Set(docs.slice(0, 5).map(e => e.id));
  const inc = docs.concat([{ id: 'x.1', dev: 'y', seq: 1, t: 'z', op: 'doc.add' }, docs[7]]);
  const nw = L.newEntries(known, inc);
  ok('only unknown entries, once each', nw.length === docs.length - 5 && new Set(nw.map(e => e.id)).size === nw.length, nw.map(e => e.id));
}

// 7) Field survey reduction
{
  const known = new Map([['c|A0', [0, 0, 0]], ['c|A1', [10, 0, 0]]]);
  const sv = { tie: 'A1', lenUnit: 'm', shots: [
    { from: 'A1', to: 'F1', len: '10', az: '0', inc: '0' },
    { from: 'F1', to: 'F2', len: '10', az: '90', baz: '270', inc: '10', binc: '-10' },
    { from: 'F2', to: 'A0', len: '30', az: '250', inc: '0' },
    { from: 'X1', to: 'X2', len: '5', az: '0', inc: '0' },
  ] };
  const r = L.computeSurvey(sv, known, { prefix: 'c|', decl: () => ({ v: 0, src: 'test' }), conv: () => 0 });
  const F1 = r.pos.get('c|F1'), F2 = r.pos.get('c|F2');
  ok('F1 north of A1', near(F1[0], 10) && near(F1[1], 10) && near(F1[2], 0), F1);
  ok('F2: fore/back averaged, 10° up', near(F2[0], 10 + 10 * Math.cos(10 * Math.PI / 180)) && near(F2[2], 10 * Math.sin(10 * Math.PI / 180)), F2);
  ok('closure onto A0 reported', r.closures.length === 1 && r.closures[0].at === 'A0' && r.closures[0].err > 1, r.closures);
  ok('untied shot reported', r.loose.join() === '3');
  const r2 = L.computeSurvey(sv, known, { prefix: 'c|', decl: () => ({ v: 10, src: 'x' }), conv: () => 2 });
  const g = (0 + 10 - 2) * Math.PI / 180;
  ok('declination − convergence applied', near(r2.pos.get('c|F1')[0], 10 + 10 * Math.sin(g)) && near(r2.pos.get('c|F1')[1], 10 * Math.cos(g)));
  ok('ledge n/n → larger', L.parseNum('3/5', 'lrud').v === 5 && L.parseNum('3-5', 'lrud').flag);
  ok('flags', L.shotFlags({ from: 'a', to: 'b', len: '10', az: '10', baz: '200', inc: '0' }, { lenUnit: 'ft' }).some(f => /differ/.test(f)));
  const lr = L.stationLruds({ lenUnit: 'ft', shots: [{ from: 'A', to: 'B', l: '2/4', r: '1', u: '', d: '3' }] });
  ok('LRUD per station in metres', near(lr.get('A')[0], 4 * 0.3048) && lr.get('A')[2] === '–');
}

// 7b) Field survey: suggested station names skip the ones in use; declination as written and read
{
  const used = new Set(['T7', 'T8', 'T9']);
  ok('next name: the number counted up', L.nextStationName('T6') === 'T7' && L.nextStationName('A09') === 'A10' && L.nextStationName('A99') === 'A100');
  ok('next name: names in use are skipped', L.nextStationName('T6', n => used.has(n)) === 'T10' && L.nextStationName('T6', () => false) === 'T7');
  ok('next name: a name with no number gets 1; blank starts at A1', L.nextStationName('X') === 'X1' && L.nextStationName('') === 'A1' && L.nextStationName('  T6 ') === 'T7');
  ok('next name: a name that is never free stops', typeof L.nextStationName('T1', () => true) === 'string');
  ok('decl: said with E / W', L.fmtDecl(10.34) === '10.3° E' && L.fmtDecl(-12) === '12.0° W' && L.fmtDecl(0) === '0.0° E' && L.fmtDecl(-0.04) === '0.0° E' && L.fmtDecl(NaN) === '?');
  ok('decl: read with or without E / W', L.parseDecl('10.3') === 10.3 && L.parseDecl('-12') === -12 && L.parseDecl('12 W') === -12 && L.parseDecl('e 10.3°') === 10.3 && L.parseDecl('12,5w') === -12.5 && L.parseDecl('+3 e') === 3);
  ok('decl: nonsense and a blank are null', L.parseDecl('') === null && L.parseDecl('ten') === null && L.parseDecl('10 N') === null && L.parseDecl('400') === null && L.parseDecl(null) === null);
  ok('decl: said and read agree', [10.3, -12, 0, 17.5, -3.2].every(v => L.parseDecl(L.fmtDecl(v)) === v));
}

// 7c) Field survey: every change to a survey counts. survey.set / survey.delete once wrote the survey's id over the
//     entry's own id, so each later change looked like a copy of the first and was dropped (a declination typed after
//     anything else was lost) and a sync file refused them. New entries say `sid`; old ones are read as if they did.
{
  const W = device('phoneW', 'Wu');
  const sv = { id: 'sv1', name: 'Field 1', cave: cid, tie: 'A1', lenUnit: 'ft', decl: null, shots: [] };
  const log = [W('survey.add', { survey: sv }), W('survey.set', { sid: 'sv1', patch: { lenUnit: 'm' } }), W('survey.set', { sid: 'sv1', patch: { decl: -12 } }), W('survey.set', { sid: 'sv1', patch: { name: 'Renamed' } })];
  const S = L.replayProject(log, pid);
  ok('survey.set: three changes, all applied', S.surveys.sv1.lenUnit === 'm' && S.surveys.sv1.decl === -12 && S.surveys.sv1.name === 'Renamed', S.surveys.sv1);
  const old = [W('survey.add', { survey: sv }), W('survey.set', { id: 'sv1', patch: { lenUnit: 'm' } }), W('survey.set', { id: 'sv1', patch: { decl: -12 } }), W('survey.set', { id: 'sv1', patch: { name: 'Renamed' } })];
  ok('legacy survey.set (the survey in `id`): the entries really did collide', new Set(old.slice(1).map(e => e.id)).size === 1);
  const S2 = L.replayProject(old, pid);
  ok('legacy survey.set: every change counts all the same', S2.surveys.sv1.lenUnit === 'm' && S2.surveys.sv1.decl === -12 && S2.surveys.sv1.name === 'Renamed', S2.surveys.sv1);
  const fx = old.slice(1).map(L.fixLegacy);
  ok('fixLegacy gives each its own id back and names the survey in sid', fx.every((e, i) => e.sid === 'sv1' && e.id === e.dev + '.' + e.seq && e.id !== old[i + 1].id) && new Set(fx.map(e => e.id)).size === 3, fx);
  ok('fixLegacy leaves the right ones alone', L.fixLegacy(log[1]) === log[1] && L.fixLegacy(log[0]) === log[0] && L.fixLegacy(null) === null);
  ok('a sync file with legacy survey.set entries: they come in, once each', L.newEntries(new Set(), old.slice(1)).length === 3 && L.newEntries(new Set([fx[0].id]), old.slice(1)).length === 2);
  const S3 = L.replayProject(log.concat(W('survey.delete', { sid: 'sv1', prev: sv })), pid);
  ok('survey.delete after changes still deletes', !S3.surveys.sv1 && !S3.order.includes('sv1'));
  const S4 = L.replayProject(old.concat(W('survey.delete', { id: 'sv1', prev: sv })), pid);
  ok('legacy survey.delete after legacy changes deletes too', !S4.surveys.sv1 && !S4.order.includes('sv1'));
  // an entry that is a copy of another stays one entry
  ok('the same entry merged twice still counts once', L.replayProject(log.concat(log), pid).surveys.sv1.name === 'Renamed' && L.replayProject(log.concat(log), pid).log.length === 4);
}

// 8) Suggested caves inside one file
{
  const P = names => names.map(n => (typeof n === 'string' ? { name: n } : n));
  const segs = [
    { survey: 'A', points: P(['A1', 'A2', 'A3']) },
    { survey: 'B', points: P(['A3', 'B1', 'B2']) },              // joins A underground
    { survey: 'SURF', surface: true, points: P(['A1', 'S1', 'C1']) },  // surface: joins nothing
    { survey: 'C', points: P(['C1', 'C2']) },
    { survey: 'D', points: P(['C2', { name: 'D1', surface: true }, 'D2', 'D3']) },  // P-flagged point breaks the link
  ];
  const s = L.suggestCaves(segs);
  const groups = s.caves.map(c => c.surveys.join('+')).sort();
  ok('caves: A+B, C, D apart; surface survey listed', groups.join(' | ') === 'A+B | C | D' && s.surface.join() === 'SURF', s);
}

// 9) SHA-256 against Node's
{
  const crypto = require('crypto');
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100000]) {
    const b = crypto.randomBytes(n);
    const want = crypto.createHash('sha256').update(b).digest('hex');
    if (L.sha256(new Uint8Array(b)) !== want) { ok('sha256 ' + n, false); break; }
    if (n === 100000) ok('sha256 matches Node for 0…100000 bytes', true);
  }
}

// 10) Archive additions (doc 11): proposals, kinds/dates, area tags, sightings, survey versions
{
  const AI = device('archive-ai', 'archive-ai');
  const st = L.T.station(cid, 'A14');
  const base = [
    PC('project.set', { name: 'Cave Ridge area' }),
    PC('cave.set', { cave: cid, name: 'Cave Ridge' }),
  ];
  // A lead read off a 1978 sketch: a fact (the mark is there) with a tie note…
  const s1 = AI('lead.set', { lead: 'L78', target: st, source: 'archive', fields: { status: 'open', desc: '? at the end of the crawl',
    confidence: 0.7, tie: 'nearest label A14 ~3 cm away, two stations past it' }, base: [],
    sighting: { doc: 'd78', h: 'a'.repeat(64), box: [100, 200, 40, 40], date: '1978' } });
  // …and a status suggestion as a proposal.
  const p1 = AI('lead.set', { lead: 'L78', fields: { status: 'surveyed', into: 'B' }, base: [s1.id],
    proposed: { by: 'model-x', confidence: 0.9, evidence: [{ text: 'survey B dated 1994 continues from A14' }] } });
  const p2 = AI('lead.set', { lead: 'L78', fields: { priority: '1' }, base: [s1.id],
    proposed: { by: 'model-x', confidence: 0.3, evidence: [] } });
  const s2 = AI('lead.set', { lead: 'L78', fields: {}, base: [s1.id], sighting: { doc: 'd94', h: 'b'.repeat(64), date: '1994' } });
  let S = L.replayProject(base.concat([s1, p1, p2, s2]), pid);
  let Ld = S.leads.L78;
  ok('archive lead: on a station, active, tie note kept', Ld && Ld.target === st && L.leadActive(Ld) && /A14/.test(Ld.fields.tie), Ld);
  ok('two sightings', Ld.sightings.length === 2 && Ld.sightings[1].date === '1994', Ld.sightings);
  ok('proposals change nothing', Ld.fields.status === 'open' && !Ld.fields.priority);
  ok('review queue: both, most confident first', L.reviewQueue(S, null).map(p => p.id).join() === [p1.id, p2.id].join());
  // The reviewer accepts the status suggestion with a correction, rejects the other.
  const acc = PC('accept', { ref: p1.id, fields: { into: 'B (1994)' }, base: [p1.id, s2.id] });
  const rej = PC('reject', { ref: p2.id, why: 'no evidence' });
  S = L.replayProject(base.concat([s1, p1, p2, s2, acc, rej]), pid);
  Ld = S.leads.L78;
  ok('accepted: status applied with the correction', Ld.fields.status === 'surveyed' && Ld.fields.into === 'B (1994)' && !L.leadActive(Ld), Ld.fields);
  ok('rejected one not applied', !Ld.fields.priority);
  ok('queue empty', L.reviewQueue(S, null).length === 0);
  ok('accepted lead has one head (no false conflict)', Ld.heads.length === 1 && !Ld.conflicts, Ld.heads);
  ok('history keeps the proposal', Ld.history.includes(p1.id) && S.byId.get(p1.id).proposed);
  // Accept arriving before the proposal in time (clock skew): still applies.
  const skewAcc = Object.assign({}, acc, { t: '2000-01-01T00:00:00.000Z' });
  S = L.replayProject(base.concat([s1, p1, p2, s2, skewAcc]), pid);
  ok('accept with an early clock still applies after its proposal', S.leads.L78.fields.status === 'surveyed');
  // Bulk accept with refs
  const bulk = PC('accept', { refs: [p1.id, p2.id], base: [p1.id, p2.id, s2.id] });
  S = L.replayProject(base.concat([s1, p1, p2, s2, bulk]), pid);
  ok('bulk accept', S.leads.L78.fields.status === 'surveyed' && S.leads.L78.fields.priority === '1');

  // Documents: kind, approximate date, coordinates flag, per-page kind, proposed tag, area tag
  const dAdd = AI('doc.add', { doc: 'd78', title: 'Sketch sheet 3', kind: 'sketch-plan', date: '1970s', has_coordinates: false,
    pages: [{ h: 'a'.repeat(64), ext: 'jpg', w: 2000, ht: 1500, kind: 'sketch-plan' }, { h: 'c'.repeat(64), ext: 'jpg', w: 2000, ht: 1500, kind: 'shot-table' }],
    tags: [L.T.project(pid)] });
  const tagP = AI('doc.tag', { doc: 'd78', target: L.T.area(cid, 'A10~A22,B3'), proposed: { by: 'model-x', confidence: 0.8, evidence: [{ text: 'labels A12, A15, A20', page: { h: 'a'.repeat(64), box: [0, 0, 10, 10] } }] } });
  let D = L.replayDocs([dAdd, tagP]);
  ok('doc kind, approximate date, flag, page kinds', D.docs.d78.kind === 'sketch-plan' && D.docs.d78.date === '1970s' && D.docs.d78.has_coordinates === false
     && D.docs.d78.pages[1].kind === 'shot-table', D.docs.d78);
  ok('dateKey sorts approximate dates', L.dateKey('1970s') === '1970' && L.dateKey('c. 1975') === '1975' && L.dateKey('1994-07-16') === '1994-07-16');
  ok('proposed tag not applied; doc in the inbox', !D.docs.d78.tags[L.T.area(cid, 'A10~A22,B3')] && L.reviewQueue(null, D).length === 1);
  const accT = PC('accept', { ref: tagP.id, base: [tagP.id] });
  D = L.replayDocs([dAdd, tagP, accT]);
  const S0 = L.replayProject(base, pid);
  const at = n => L.docsForStation(D, S0, cid, n, ['A']);
  ok('area tag accepted → shows on A15 and B3, not A23 or A1', at('A15').area.length === 1 && at('B3').area.length === 1 && !at('A23').area.length && !at('A1').area.length);
  ok('areaHas: suffixes and exact names', L.areaHas('A10~A22', 'A10a') && L.areaHas('A22~A10', 'A12') && !L.areaHas('A10~A22', 'B12') && L.areaHas('X1,Y2', 'Y2') && !L.areaHas('X1', 'X10'));
  ok('area target parses', L.parseTarget(L.T.area(cid, 'A10~A22')).spec === 'A10~A22' && L.parseTarget(L.T.area(cid, 'A10~A22')).cave === cid);
  const SP = L.replayProject(base, pid);
  const sel = L.selectForSync(base, [dAdd, tagP, accT], SP, D, null, 'all');
  ok('sync file carries the accept of a document proposal', sel.entries.docs.some(e => e.id === accT.id), sel.entries.docs.map(e => e.op));
  ok('docInProject via area tag only', L.docInProject({ tagList: [L.T.area(cid, 'A1')] }, SP));

  // Survey versions: beside the original, never replacing it
  const v1 = AI('survey.version', { cave: cid, code: 'A', version: 'A-1978-transcribed', raw: { shots: [{ from: 'A1', to: 'A2', len: '12.5', az: '40', inc: '-5' }] },
    provenance: [{ doc: 'd78', h: 'c'.repeat(64), box: [10, 10, 500, 300] }], note: 'transcribed from the shot table' });
  S = L.replayProject(base.concat([v1]), pid);
  ok('survey version kept with provenance', S.surveyVersions[cid + '|A'].length === 1 && S.surveyVersions[cid + '|A'][0].provenance[0].doc === 'd78');
}

// 11) Segments (optional): shots surveyed together, page targets, review state
{
  const AI = device('archive-ai', 'archive');
  const segT = L.T.segment(cid, 's1');
  ok('segment target parses', (t => t.kind === 'segment' && t.cave === cid && t.seg === 's1')(L.parseTarget(segT)));
  const log = [
    PC('cave.set', { cave: cid, name: 'Cave Ridge' }),
    AI('segment.set', { seg: 's1', cave: cid, name: 'A 1994-07-16', date: '1994-07-16', team: 'Ana, Bo', shots: [['A1', 'A2'], ['A2', 'A3']], check: { done: 2, total: 2 } }),
    AI('segment.set', { seg: 's2', cave: cid, name: 'A 1995', shots: [['A3', 'A4'], ['A4', 'A5']], check: { done: 1, total: 2 } }),
    AI('segment.set', { seg: 's3', cave: cid, name: 'B', shots: [['B1', 'B2']] }),
    AI('segment.set', { seg: 's4', cave: cid, name: 'gone', shots: [['C1', 'C2']] }),
    AI('segment.del', { segs: ['s4'] }),
    AI('note.set', { note: 'n1', target: L.T.station(cid, 'A4'), text: 'Azimuth 123 on paper, 132 in the data', kind: 'issue',
                     proposed: { by: 'archive', confidence: 0.8, evidence: [{ text: 'p3' }] } }),
    AI('survey.version', { cave: cid, code: 'B', version: 'missing-1', target: L.T.station(cid, 'B2'), tie: 'B2',
                           raw: { lenUnit: 'ft', shots: [{ from: 'B2', to: 'B2a', len: 10, az: 90, inc: 0 }] }, proposed: { by: 'archive', confidence: 0.6 } }),
  ];
  let S = L.replayProject(log, pid);
  ok('three live segments', L.segmentsOf(S, cid).length === 3);
  ok('deleted segment kept but removed', S.segments.s4 && S.segments.s4.removed);
  const idx = L.segmentIndex(S, cid);
  ok('shot lookup both ways', idx.shot.get('A2|A1')[0] === 's1' && idx.shot.get('A3|A4')[0] === 's2');
  ok('tie station in two segments', idx.station.get('A3').length === 2);
  ok('segments at a station', L.segmentsAt(S, cid, 'A3').map(g => g.id).sort().join() === 's1,s2');
  const D0 = L.replayDocs([AI('doc.add', { doc: 'd1', title: 'Book', pages: [{ h: 'aa', ext: 'jpg' }, { h: 'bb', ext: 'jpg', targets: [L.T.segment(cid, 's2')] }],
                                         tags: [L.T.segment(cid, 's2')] })]);
  ok('page for a target', L.pageFor(D0.docs.d1, L.T.segment(cid, 's2')) === 1 && L.pageFor(D0.docs.d1, 'x') === 0);
  ok('segment docs reach its stations', L.docsForStation(D0, S, cid, 'A4', ['A']).segment.length === 1);
  ok('…not other stations', L.docsForStation(D0, S, cid, 'B1', ['B']).segment.length === 0);
  ok('doc tagged to a segment is in the project', L.docInProject(D0.docs.d1, S));
  let st = L.segmentStates(S, D0, cid);
  ok('checked segment', st.s1.state === 'checked', st.s1);
  ok('open issue on a station → review', st.s2.state === 'review' && st.s2.open === 1 && st.s2.docs === 1, st.s2);
  ok('missing-survey proposal on its tie', st.s3.state === 'review', st.s3);
  ok('proposal target of a survey version', L.proposalTarget(S.proposals[log[7].id]) === L.T.station(cid, 'B2'));
  // Accept the issue: a note of kind "issue" → problem; turn down the survey version → back to unchecked.
  log.push(PC('accept', { ref: log[6].id }), PC('reject', { ref: log[7].id }));
  S = L.replayProject(log, pid);
  st = L.segmentStates(S, D0, cid);
  ok('accepted issue is a note with its kind', S.notes.n1 && S.notes.n1.kind === 'issue');
  ok('accepted issue → problem', st.s2.state === 'problem', st.s2);
  ok('turned down → unchecked', st.s3.state === 'unchecked', st.s3);
  ok('no segments: nothing changes', L.segmentsOf(L.replayProject([PC('cave.set', { cave: cid, name: 'X' })], pid), cid).length === 0);
}

// 12) Workspace: survey files with placement, layers; sync carries the files
{
  const log = [
    PC('project.set', { name: 'Ridge' }),
    PC('cavefile.set', { file: 'Ridge.plt', h: 'a'.repeat(64), ext: 'plt', place: { mode: 'anchor', station: 'A1', lat: 1, lon: 2, elev: 3 } }),
    PC('layer.set', { layer: 'l1', kind: 'pointcloud', url: 'https://x/ept.json', name: 'cloud' }),
    PC('layer.set', { layer: 'l2', kind: 'caltopo', url: 'https://caltopo.com/m/ABC', interval: 30, name: 'CalTopo' }),
    A('cavefile.set', { file: 'Ridge.plt', place: { mode: 'anchor', station: 'A1', lat: 1.5, lon: 2, elev: 3 } }, Date.parse('2030-01-01')),
    PC('layer.set', { layer: 'l1', removed: true }, Date.parse('2030-01-02')),
  ];
  const S = L.replayProject(log, pid);
  const cf = L.liveCavefiles(S);
  ok('survey file with its hash', cf.length === 1 && cf[0].h === 'a'.repeat(64));
  ok('placement edited on another device', cf[0].place.lat === 1.5 && cf[0].placed.who === 'Ana');
  ok('layers: removed one gone', L.liveLayers(S).map(l => l.id).join() === 'l2' && L.liveLayers(S)[0].interval === 30);
  const sel = L.selectForSync(log, [], S, L.replayDocs([]), null, 'all');
  ok('sync file carries the survey file', sel.blobs.includes('a'.repeat(64) + '.plt'), sel.blobs);
  const S2 = L.replayProject(log.concat([PC('cavefile.set', { file: 'Ridge.plt', removed: true })]), pid);
  ok('survey file removed from the project', L.liveCavefiles(S2).length === 0);
}

// 13) Surface features and groups; downloads; cave tags
{
  const log = [
    PC('group.set', { group: 'g1', name: 'Entrances' }),
    PC('group.set', { group: 'g2', name: 'Upper', parent: 'g1', color: '#ff0000' }),
    PC('feature.set', { feature: 'f1', kind: 'point', coords: [[-100.5678, 45.1234, 1500]], name: 'Pit A', desc: 'flex: cave=Ridge Cave; station=A1', group: 'g2' }),
    PC('feature.set', { feature: 'f2', kind: 'line', coords: [[-100.5678, 45.1234], [-100.5778, 45.1334]], name: 'Approach', group: 'g1' }),
    PC('feature.set', { feature: 'f3', kind: 'area', coords: [[0, 0], [1, 0], [1, 1]], name: 'Zone' }),
    PC('feature.set', { feature: 'f4', kind: 'point', coords: [[1, 1]], name: 'Gone', removed: true }),
  ];
  const S = L.replayProject(log, pid);
  ok('live features', L.liveFeatures(S).map(f => f.id).sort().join() === 'f1,f2,f3');
  ok('features of a group', L.liveFeatures(S, 'g2').map(f => f.id).join() === 'f1');
  ok('group path', L.groupPath(S, 'g2').map(g => g.name).join('/') === 'Entrances/Upper');
  const gj = L.featuresGeoJSON(S, 'g1');
  ok('GeoJSON of a group includes its sub-groups', gj.features.length === 2 && gj.features.find(f => f.id === 'f1').properties.folder === 'Entrances/Upper');
  ok('area closes its ring', L.featuresGeoJSON(S).features.find(f => f.id === 'f3').geometry.coordinates[0].length === 4);
  const kml = L.featuresKML(S, '', 'T');
  ok('KML keeps folders', /<Folder><name>Entrances<\/name><Folder><name>Upper<\/name>/.test(kml) && /Pit A/.test(kml) && /Zone/.test(kml));
  const gpx = L.featuresGPX(S, '');
  ok('GPX: waypoint and tracks', /<wpt lat="45.1234" lon="-100.5678"><name>Pit A/.test(gpx) && (gpx.match(/<trk>/g) || []).length === 2);
  ok('cave tag read', JSON.stringify(L.flexTag('Big entrance\nflex: cave=Ridge Cave; station=A1')) === JSON.stringify({ cave: 'Ridge Cave', station: 'A1' }));
  ok('cave tag in HTML descriptions', L.flexTag('<div>note</div><div>FLEX: Cave = Ridge Cave ; Station = 0</div>').station === '0');
  ok('no tag', L.flexTag('just a pit') === null);
  ok('tag made', L.flexTag(L.makeFlexTag('Ridge Cave', 'A1')).cave === 'Ridge Cave');
  const S2 = L.replayProject(log.concat([PC('group.set', { group: 'g1', removed: true })]), pid);
  ok('removing a group moves its features to the top', L.liveFeatures(S2).find(f => f.id === 'f1').group === '' && L.liveGroups(S2).length === 0);
}

// Height source of a point: kept, replaced with the coordinates, dropped when the place changes without one.
{
  const PH = (d, t) => Object.assign({ id: 'h' + Math.random().toString(36).slice(2, 8), t, who: 'T', dev: 'pc', op: 'feature.set' }, d);
  const S = L.replayProject([
    PH({ feature: 'h1', kind: 'point', coords: [[-100.5678, 45.1234, 1500]], name: 'A', hsrc: { k: 'ground', t: 'world' } }, '2026-11-01T00:00:00Z'),
    PH({ feature: 'h2', kind: 'point', coords: [[-100.5678, 45.1234, 1500]], name: 'B', hsrc: { k: 'file', fileH: 1510 } }, '2026-11-01T00:00:00Z'),
    PH({ feature: 'h3', kind: 'point', coords: [[-100.5678, 45.1234]], name: 'Old' }, '2026-11-01T00:00:00Z'),
    PH({ feature: 'h1', name: 'A2' }, '2026-11-01T00:01:00Z'),
    PH({ feature: 'h2', coords: [[-100.57, 45.12, 1400]] }, '2026-11-01T00:02:00Z'),
    PH({ feature: 'h3', coords: [[-100.57, 45.12, 1400]], hsrc: { k: 'ground', t: 'world+ab' } }, '2026-11-01T00:03:00Z'),
  ], 'p-h');
  ok('hsrc kept through a rename', S.features.h1.hsrc.k === 'ground' && S.features.h1.hsrc.t === 'world');
  ok('hsrc dropped when the place moves without one', S.features.h2.hsrc === undefined && S.features.h2.coords[0][2] === 1400);
  ok('hsrc set by a later record', S.features.h3.hsrc.t === 'world+ab');
}

// Map layers: a picture with its bounds; bad bounds ignored.
{
  const PL = (op, d, t) => Object.assign({ id: 'ml' + Math.random().toString(36).slice(2, 8), t: t || '2026-11-01T00:00:00Z', who: 'T', dev: 'pc', op }, d);
  const S = L.replayProject([PL('layer.set', { layer: 'img1', kind: 'imagery', blob: 'ab.webp', bounds: [-100.6, 45.1, -100.5, 45.2], name: 'Hillshade' }),
    PL('layer.set', { layer: 'img2', kind: 'imagery', blob: 'cd.webp', bounds: [1, 2, 'x', 4], name: 'Bad' }),
    PL('layer.set', { layer: 't1', kind: 'tiles', url: 'https://t/{z}/{x}/{y}.png', name: 'Tiles' })], 'p-ml');
  ok('map image keeps its bounds', JSON.stringify(S.layers.img1.bounds) === '[-100.6,45.1,-100.5,45.2]' && S.layers.img1.kind === 'imagery', S.layers.img1);
  ok('bad bounds are not kept', S.layers.img2.bounds === undefined);
  ok('tile link kept as a layer', S.layers.t1.url === 'https://t/{z}/{x}/{y}.png' && L.liveLayers(S).length === 3);
}

// Tiles a project made (its hillshade): bounds and the zoom levels there are; bad levels ignored.
{
  const PL = (op, d) => Object.assign({ id: 'mz' + Math.random().toString(36).slice(2, 8), t: '2026-11-01T00:00:00Z', who: 'T', dev: 'pc', op }, d);
  const S = L.replayProject([PL('layer.set', { layer: 'hs1', kind: 'tiles', url: '/api/terrain/tiles/p1/Ridge/{z}/{x}/{y}.png', bounds: [-120.1, 38, -120, 38.1], minZoom: 14, maxZoom: 19, name: 'Hillshade' }),
    PL('layer.set', { layer: 'hs2', kind: 'tiles', url: 'https://t/{z}/{x}/{y}.png', minZoom: -1, maxZoom: 2.5, name: 'Bad zooms' }),
    PL('layer.set', { layer: 'hs3', kind: 'tiles', url: 'https://t/{z}/{x}/{y}.png', maxZoom: '18', name: 'Text zoom' })], 'p-mz');
  ok('tiles keep bounds and zoom levels', S.layers.hs1.minZoom === 14 && S.layers.hs1.maxZoom === 19 && JSON.stringify(S.layers.hs1.bounds) === '[-120.1,38,-120,38.1]', S.layers.hs1);
  ok('bad zoom levels are not kept', !('minZoom' in S.layers.hs2) && !('maxZoom' in S.layers.hs2) && !('maxZoom' in S.layers.hs3));
  const S2 = L.replayProject([PL('layer.set', { layer: 'hs1', kind: 'tiles', url: 'u', minZoom: 14, maxZoom: 19 }), PL('layer.set', { layer: 'hs1', name: 'Renamed' })], 'p-mz');
  ok('renaming keeps the zoom levels', S2.layers.hs1.maxZoom === 19 && S2.layers.hs1.name === 'Renamed');
}

// Area labels on a project survey file (arealabel.set): add, rename, move,
// remove; two devices; undo; stable ids for labels moved in from a cave's look.
{
  const D1 = device('pcA', 'Ana'), D2 = device('pcB', 'Bo');
  const a1 = D1('arealabel.set', { label: 'l1', file: 'Ridge.plt', text: 'Big Room', n: 9, e: 0, v: -2, prev: null });
  const a2 = D1('arealabel.set', { label: 'l2', file: 'Ridge.plt', text: 'Test hall', n: 20, e: 5, v: 0, prev: null });
  const a3 = D1('arealabel.set', { label: 'l3', file: 'Other.plt', text: 'Elsewhere', n: 1, e: 1, v: 1, prev: null });
  let S = L.replayProject([a1, a2, a3], pid);
  ok('area labels: two on the file, in the order made', L.areaLabelsOf(S, 'Ridge.plt').map(a => a.text).join() === 'Big Room,Test hall');
  ok('area labels: every file', L.areaLabelsOf(S).length === 3);
  ok('area labels: position kept', S.arealabels.l1.n === 9 && S.arealabels.l1.v === -2);
  // Device 2 renames l1 while device 1 moves it: both edits count (different fields).
  const b1 = D2('arealabel.set', { label: 'l1', text: 'Big Room (upper)', prev: L.areaLabelState(S.arealabels.l1), base: [a1.id] });
  const a4 = D1('arealabel.set', { label: 'l1', n: 12, e: 1, v: -1, prev: L.areaLabelState(S.arealabels.l1), base: [a1.id] });
  const merged = L.replayProject([a1, a2, a3, a4], pid), both = L.replayProject([b1, a1, a2, a3, a4], pid);
  ok('area labels: one device’s move', merged.arealabels.l1.n === 12 && merged.arealabels.l1.text === 'Big Room');
  ok('area labels: rename on one device, move on the other: both kept', both.arealabels.l1.text === 'Big Room (upper)' && both.arealabels.l1.n === 12, both.arealabels.l1);
  ok('area labels: same result whichever log is read first', JSON.stringify(L.areaLabelsOf(L.replayProject([a4, a3, b1, a2, a1], pid))) === JSON.stringify(L.areaLabelsOf(both)));
  // Both rename it: the later one wins on every device.
  const a5 = D1('arealabel.set', { label: 'l2', text: 'Hall A' }, Date.parse('2026-10-25T12:00:00Z'));
  const b2 = D2('arealabel.set', { label: 'l2', text: 'Hall B' }, Date.parse('2026-10-25T12:00:05Z'));
  ok('area labels: two renames, the later wins', L.replayProject([b2, a5, a2], pid).arealabels.l2.text === 'Hall B' && L.replayProject([a2, a5, b2], pid).arealabels.l2.text === 'Hall B');
  // Removal, and undo of it.
  S = L.replayProject([a1, a2, a3, a4], pid);
  const rm = D1('arealabel.set', { label: 'l2', removed: true, prev: L.areaLabelState(S.arealabels.l2), base: [a2.id] });
  S = L.replayProject([a1, a2, a3, a4, rm], pid);
  ok('area labels: removed is not listed', L.areaLabelsOf(S, 'Ridge.plt').map(a => a.id).join() === 'l1' && S.arealabels.l2.removed);
  const un = Object.assign(D1('x', {}), L.areaLabelUndo(rm));
  S = L.replayProject([a1, a2, a3, a4, rm, un], pid);
  ok('area labels: undo of a removal brings it back as it was', S.arealabels.l2 && !S.arealabels.l2.removed && S.arealabels.l2.text === 'Test hall' && S.arealabels.l2.n === 20, S.arealabels.l2);
  const un2 = Object.assign(D1('x', {}), L.areaLabelUndo(a4));
  S = L.replayProject([a1, a2, a3, a4, rm, un, un2], pid);
  ok('area labels: undo of a move puts it back', S.arealabels.l1.n === 9 && S.arealabels.l1.e === 0 && S.arealabels.l1.v === -2, S.arealabels.l1);
  const un3 = Object.assign(D1('x', {}), L.areaLabelUndo(a3));
  ok('area labels: undo of adding one removes it', L.areaLabelsOf(L.replayProject([a1, a2, a3, un3], pid), 'Other.plt').length === 0);
  ok('area labels: an entry without prev has no undo', L.areaLabelUndo(a5) === null);
  ok('area labels: history per label', S.arealabels.l1.history.length === 3 && S.arealabels.l1.history[0] === a1.id);
  // Labels kept in a cave's look before: the same id on every device.
  const lb = { text: 'Big Room', n: 9, e: 0, v: 0 };
  const id1 = L.areaLabelId('Ridge.plt', lb), id2 = L.areaLabelId('Ridge.plt', { text: 'Big Room', n: 9.0001, e: 0, v: 0 });
  ok('area labels: moved-in label ids are stable', id1 === id2 && /^al[0-9a-f]{16}$/.test(id1) && id1 !== L.areaLabelId('Other.plt', lb) && id1 !== L.areaLabelId('Ridge.plt', { text: 'Big room', n: 9, e: 0, v: 0 }));
  const m1 = D1('arealabel.set', Object.assign({ label: id1, file: 'Ridge.plt', prev: null }, lb)), m2 = D2('arealabel.set', Object.assign({ label: id1, file: 'Ridge.plt', prev: null }, lb));
  ok('area labels: two devices moving the same label in: one label', L.areaLabelsOf(L.replayProject([m1, m2], pid), 'Ridge.plt').length === 1);
  // Labels from a phone: a place on the globe, no survey coordinates.
  const xyz = a => [(a.lon + 100) * 1e5, (a.lat - 45) * 1e5, a.h], P0 = { lat: 45.001, lon: -100.002, h: 300 }, P1 = { lat: 45.003, lon: -100.001, h: 290 };
  const shown = (log, exp) => L.areaLabelsOnMap(L.replayProject(log, pid), exp, xyz).map(x => x.text + '@' + x.xyz.map(Math.round)).sort().join(' | ');
  const f1 = D1('arealabel.set', { label: 'f1', cave: 'c1', text: 'Crystal alcove', at: P0, prev: null });
  let F = L.replayProject([f1], pid).arealabels.f1;
  ok('area labels, phone: its place and cave are kept, not placed in the survey yet', F.cave === 'c1' && F.at.h === 300 && !F.placed && F.file === '');
  ok('area labels, phone: a place with a hole in it is refused', !L.replayProject([D1('arealabel.set', { label: 'f9', text: 'x', at: { lat: 45, lon: null, h: 2 } })], pid).arealabels.f9.at);
  ok('area labels, phone: shown at its place, with those of the map', shown([f1], [{ text: 'Big Room', xyz: [1, 2, 3] }]) === 'Big Room@1,2,3 | Crystal alcove@-200,100,300', shown([f1], [{ text: 'Big Room', xyz: [1, 2, 3] }]));
  const f2 = D1('arealabel.set', { label: 'f1', at: P1, prev: L.areaLabelState(F), base: [f1.id] });
  ok('area labels, phone: moved, and undone', shown([f1, f2], []) === 'Crystal alcove@-100,300,290' && shown([f1, f2, Object.assign(D1('x', {}), L.areaLabelUndo(f2))], []) === 'Crystal alcove@-200,100,300');
  const f3 = D2('arealabel.set', { label: 'f1', file: 'Ridge.plt', n: 5, e: 6, v: 7, at: P1, base: [f2.id] });
  F = L.replayProject([f1, f2, f3], pid).arealabels.f1;
  ok('area labels, phone: settled on the computer: both kept, still shown', F.placed && F.n === 5 && F.at.h === 290 && shown([f1, f2, f3], []) === 'Crystal alcove@-100,300,290');
  F = L.replayProject([f1, f2, f3, D1('arealabel.set', { label: 'f1', at: P0, base: [f3.id] })], pid).arealabels.f1;
  ok('area labels, phone: moved again after that: to be settled again', !F.placed && F.at.h === 300);
  // The map's own label, changed on a phone. Without an id (an older map): `of` says which.
  const own = { text: 'Big Room', xyz: xyz(P0) }, g1 = D1('arealabel.set', { label: 'g1', cave: 'c1', of: Object.assign({ text: 'Big Room' }, P0), text: 'Great Room', at: P0, prev: { text: 'Big Room', at: P0, removed: false } });
  ok('area labels, phone: a renamed label of an older map is shown once', shown([g1], [own, { text: 'Big Room', xyz: [1, 2, 3] }]) === 'Big Room@1,2,3 | Great Room@-200,100,300');
  ok('area labels, phone: … removed, it is gone, and undo brings it back', shown([g1, D1('arealabel.set', { label: 'g1', removed: true })], [own]) === '' && shown([g1, Object.assign(D1('x', {}), L.areaLabelUndo(g1))], [own]) === 'Big Room@-200,100,300');
  // With an id: the log wins, unless the map was made with the log's latest change in it.
  const h1 = D2('arealabel.set', { label: 'h1', file: 'Ridge.plt', text: 'Hall', n: 1, e: 1, v: 1, prev: null }), h2 = D1('arealabel.set', { label: 'h1', text: 'Long Hall' });
  const mapA = [{ id: 'h1', text: 'Hall', xyz: [1, 2, 3], seen: [h1.id] }], mapB = [{ id: 'h1', text: 'Long Hall', xyz: [4, 5, 6], seen: [h1.id, h2.id] }];
  ok('area labels, phone: a label with an id, changed since the map was made, and before', shown([h1, h2], mapA) === 'Long Hall@1,2,3' && shown([h1, h2], mapB) === 'Long Hall@4,5,6' && shown([], mapA) === 'Hall@1,2,3');
  // Older readers: no arealabels, and logs without the op replay as before.
  ok('area labels: bad ones ignored', Object.keys(L.replayProject([D1('arealabel.set', { file: 'Ridge.plt', text: 'No id' })], pid).arealabels).length === 0);
  ok('area labels: an op a reader does not know changes nothing else', JSON.stringify(Object.keys(L.replayProject([a1, D1('arealabel.frobnicate', { label: 'l1' })], pid).arealabels)) === '["l1"]');
}

// 12) Documents: groups, the strict order for a selection, tags on one page (decided 2026-11-08)
{
  const DV = device('docs-pc', 'Cy'), c1 = 'cave1', c2 = 'cave2', c3 = 'cave3';
  const H = n => String(n).repeat(64).slice(0, 64);
  const pg = (n, extra) => Object.assign({ h: H(n), ext: 'jpg', w: 1000, ht: 1400, name: 'p' + n + '.jpg' }, extra || {});
  const proj = [
    DV('cave.set', { cave: c1, name: 'Cave Ridge' }), DV('cave.set', { cave: c2, name: 'Little Pit' }), DV('cave.set', { cave: c3, name: 'Third Hole' }),
    DV('segment.set', { seg: 's1', cave: c1, name: 'Trip 1994', shots: [['T1', 'T2'], ['T2', 'T3']] }),
  ];
  const S = L.replayProject(proj, pid);
  const P = L.T.project(pid);
  const add = (doc, title, kind, tags, pages, extra) => DV('doc.add', Object.assign({ doc, title, kind, pages: pages || [pg(doc.length)], tags }, extra || {}));
  const log = [
    add('book', 'Sketchbook 3', 'sketch-plan', [P, L.T.survey(c1, 'T')], [pg(1), pg(2), pg(3), pg(4), pg(5)]),
    DV('doc.pagetag', { doc: 'book', h: H(3), target: L.T.area(c1, 'T6~T8') }),
    DV('doc.pagetag', { doc: 'book', h: H(5), target: L.T.area(c1, 'T5~T12') }),
    add('photo', 'Passage photo', 'photo', [P, L.T.station(c1, 'T6')]),
    add('shots', 'Shot table T', 'shot-table', [P, L.T.survey(c1, 'T')]),
    add('seg', 'Trip report 1994', 'trip-report', [L.T.segment(c1, 's1')]),
    add('u-sk', 'Survey U sketch', 'sketch-plan', [P, L.T.survey(c1, 'U')]),
    add('other-cave', 'Other cave sketch', 'sketch-plan', [L.T.survey(c2, 'T')]),
    add('other-cave2', 'Other cave map', 'map', [L.T.cave(c2)]),
    add('cave-map', 'Cave map', 'map', [P, L.T.cave(c1)]),
    add('cave-sk', 'Cave overview', 'sketch-plan', [L.T.cave(c1)]),
    add('inbox', 'Unsorted scan', '', [P]),
    add('gone', 'Deleted', 'sketch-plan', [L.T.survey(c1, 'T')]),
    DV('doc.del', { doc: 'gone' }),
    // a document tagged to the project only, with one page tagged to a station: found there, not in the inbox
    add('paged', 'Loose book', 'notes', [P], [pg(6), pg(7)]),
    DV('doc.pagetag', { doc: 'paged', h: H(7), target: L.T.station(c1, 'T9') }),
    add('c3-sk', 'Third hole sketch', 'sketch-plan', [L.T.survey(c3, 'A')]),
  ];
  const D = L.replayDocs(log);
  const ids = r => r.items.map(x => x.id).join();
  const T7 = L.docsFor(D, S, L.T.station(c1, 'T7'), { codes: ['T'] });

  // Page tags: on the page, by its content hash
  ok('page tag lands on the page', D.docs.book.pages[2].targets.join() === L.T.area(c1, 'T6~T8') && !D.docs.book.pages[0].targets, D.docs.book.pages.map(q => q.targets));
  ok('doc tags are unchanged by page tags', D.docs.book.tagList.join() === [P, L.T.survey(c1, 'T')].join());
  ok('docTargets = doc tags + page tags', L.docTargets(D.docs.book).includes(L.T.area(c1, 'T6~T8')) && L.docTargets(D.docs.book).includes(P));

  // Strict order
  ok('T7: the sketchbook first, at the page that covers it (a range)', T7.level === 'area' && T7.items[0].id === 'book' && T7.items[0].page === 2 && T7.items[0].via === 'page' && T7.items[0].tag === L.T.area(c1, 'T6~T8'), T7.items[0]);
  ok('T7: own level is station/area, not a fallback', T7.own && !T7.items[0].fallback && T7.items[0].from === 'stations T6–T8', T7.items[0]);
  ok('T7: the survey’s shot table follows (survey notes it has none of), labelled', T7.items.length === 2 && T7.items[1].id === 'shots' && T7.items[1].fallback && T7.items[1].level === 'survey' && T7.items[1].from === 'survey T', T7.items);
  ok('T7: never other surveys, other caves, the cave’s own, the inbox', !['u-sk', 'other-cave', 'other-cave2', 'cave-map', 'cave-sk', 'inbox', 'gone', 'seg', 'photo'].some(i => ids(T7).includes(i)), ids(T7));
  const T6 = L.docsFor(D, S, L.T.station(c1, 'T6'), { codes: ['T'] });
  ok('T6: the station’s photo before the range page; both are its own level', T6.items[0].id === 'photo' && T6.items[0].level === 'station' && T6.items[1].id === 'book' && T6.items[1].level === 'area' && T6.items[1].page === 2, T6.items.map(x => [x.id, x.level, x.page]));
  ok('T6: narrower range wins the page (T6~T8 before T5~T12)', T6.items[1].pages.join() === '2,4' && T6.items[1].page === 2, T6.items[1]);
  ok('T6: grouped Survey notes (from the survey), Sketches, Media', T6.groups.map(g => g.id).join() === 'notes,sketches,media' && T6.groups[0].fallback && T6.groups[0].from === 'survey T' && !T6.groups[1].fallback && T6.groups[2].items[0].id === 'photo', T6.groups.map(g => [g.id, g.from]));
  ok('T6 without the top-up: only its own level', ids(L.docsFor(D, S, L.T.station(c1, 'T6'), { codes: ['T'], topUp: false })) === 'photo,book');
  const T1 = L.docsFor(D, S, L.T.station(c1, 'T1'), { codes: ['T'] });
  ok('T1: the segment’s documents first, then survey notes/sketches it lacks', T1.level === 'segment' && T1.items[0].id === 'seg' && T1.items.slice(1).map(x => x.id).sort().join() === 'book,shots' && T1.items[1].from === 'survey T', T1.items.map(x => [x.id, x.level]));
  const T11 = L.docsFor(D, S, L.T.station(c1, 'T11'), { codes: ['T'] });
  ok('T11: only the wide range covers it (page 5); the survey’s other docs follow', T11.items[0].id === 'book' && T11.items[0].page === 4 && T11.items[0].via === 'page', T11.items[0]);
  const T20 = L.docsFor(D, S, L.T.station(c1, 'T20'), { codes: ['T'] });
  ok('T20: nothing at its own level → the survey’s, labelled', T20.level === 'survey' && !T20.own && ids(T20).split(',').sort().join() === 'book,shots' && T20.items.every(x => x.fallback && x.from === 'survey T'), ids(T20));
  ok('T20: the survey’s sketchbook is opened at its first page', T20.items.find(x => x.id === 'book').page === 0 && T20.items.find(x => x.id === 'book').via === 'doc');
  const U2 = L.docsFor(D, S, L.T.station(c1, 'U2'), { codes: ['U'] });
  ok('U2: the other survey’s own sketch only', ids(U2) === 'u-sk' && U2.level === 'survey', ids(U2));
  const V1 = L.docsFor(D, S, L.T.station(c1, 'V1'), { codes: ['V'] });
  ok('V1: no survey docs → the cave’s, labelled', V1.level === 'cave' && ids(V1).split(',').sort().join() === 'cave-map,cave-sk' && V1.items[0].from === 'the cave Cave Ridge', V1.items.map(x => [x.id, x.from]));
  const W1 = L.docsFor(D, S, L.T.station(c3, 'A1'), { codes: ['A'] });
  ok('another cave’s station: that cave’s survey only', ids(W1) === 'c3-sk', ids(W1));
  const Z1 = L.docsFor(D, S, L.T.station('nocave', 'Z1'), { codes: ['Z'] });
  ok('a cave with nothing → the project’s untagged documents, and no document tagged to a cave', Z1.level === 'project' && ids(Z1) === 'inbox' && !Z1.own, ids(Z1));
  ok('the loose book (project + a tagged page) is not in the inbox, not general', !L.docInbox(D.docs.paged, S) && L.docInbox(D.docs.inbox, S) && !ids(Z1).includes('paged'));
  const T9 = L.docsFor(D, S, L.T.station(c1, 'T9'), { codes: ['T'] });
  ok('T9: a page tagged to the station shows its document (and the wide range page)', T9.items.map(x => x.id).slice(0, 2).join() === 'paged,book' && T9.items[0].page === 1, T9.items.map(x => [x.id, x.page]));
  ok('docInProject through a page tag only', L.docInProject({ tagList: ['project:elsewhere'], pages: [{ targets: [L.T.station(c1, 'T9')] }] }, S) && !L.docInProject({ tagList: ['project:elsewhere'], pages: [{ targets: [L.T.station('zz', 'T9')] }] }, S));

  // A survey, a cave, the project
  const sv = L.docsFor(D, S, L.T.survey(c1, 'T'), { stations: ['T1', 'T6', 'T7', 'T8', 'T9'] });
  ok('survey T: its own documents only (tagged to it)', sv.level === 'survey' && sv.own && ids(sv).split(',').sort().join() === 'book,shots', ids(sv));
  ok('survey with nothing → the cave’s, never another survey’s', ids(L.docsFor(D, S, L.T.survey(c1, 'Q'), {})).split(',').sort().join() === 'cave-map,cave-sk' && L.docsFor(D, S, L.T.survey(c1, 'Q'), {}).level === 'cave');
  const c2doc = L.docsFor(D, S, L.T.survey(c2, 'Q'), {});
  ok('survey of a cave whose map is tagged to it: that map', c2doc.level === 'cave' && ids(c2doc) === 'other-cave2', ids(c2doc));
  const sw = L.docsFor(D, S, L.T.survey(c3, 'B'), { stations: [] });
  ok('survey B of a cave whose only sketch is survey A’s: never survey A’s → the project’s untagged documents', sw.level === 'project' && ids(sw) === 'inbox', ids(sw));
  const inside = L.docsFor(D, S, L.T.survey(c1, 'U2x'), { stations: [] });
  ok('a survey with no docs and no stations → the cave’s', inside.level === 'cave');
  const t2 = [add('only-station', 'T3 only', 'sketch-plan', [L.T.station(c1, 'W3')]), add('only-range', 'Range', 'sketch-plan', [P], [pg(8)]), DV('doc.pagetag', { doc: 'only-range', h: H(8), target: L.T.area(c1, 'W1~W5') })];
  const D2 = L.replayDocs(log.concat(t2));
  ok('survey W, no docs of its own: the pages/docs of its stations (within), range or station', L.docsFor(D2, S, L.T.survey(c1, 'W'), { stations: ['W1', 'W2', 'W3'] }).level === 'within'
     && ids(L.docsFor(D2, S, L.T.survey(c1, 'W'), { stations: ['W1', 'W2', 'W3'] })).split(',').sort().join() === 'only-range,only-station', ids(L.docsFor(D2, S, L.T.survey(c1, 'W'), { stations: ['W1', 'W2', 'W3'] })));
  ok('…without the survey’s station list it falls back to the cave', L.docsFor(D2, S, L.T.survey(c1, 'W'), {}).level === 'cave');
  ok('opts.within = false: a survey / cave goes straight to the parent', L.docsFor(D2, S, L.T.survey(c1, 'W'), { stations: ['W1', 'W2', 'W3'], within: false }).level === 'cave' && L.docsFor(D, S, L.T.cave(c3), { within: false }).level === 'project');
  const cv = L.docsFor(D, S, L.T.cave(c1), {});
  ok('cave: its own documents only', cv.level === 'cave' && cv.own && ids(cv).split(',').sort().join() === 'cave-map,cave-sk', ids(cv));
  const cv3 = L.docsFor(D, S, L.T.cave(c3), {});
  ok('cave with none of its own: what is tagged inside it (its surveys, stations, pages), labelled', cv3.level === 'within' && ids(cv3) === 'c3-sk' && cv3.items[0].from === 'its surveys and stations', cv3.items);
  const pr = L.docsFor(D, S, L.T.project(pid), {});
  ok('project: the untagged documents', pr.level === 'project' && ids(pr) === 'inbox', ids(pr));
  ok('nothing anywhere → empty', L.docsFor(L.replayDocs([]), S, L.T.station(c1, 'T7'), { codes: ['T'] }).empty === true && L.docsFor(null, S, L.T.station(c1, 'T7'), {}).items.length === 0);
  ok('lead / feature: exactly what is tagged to it', ids(L.docsFor(L.replayDocs([add('ld', 'Lead photo', 'photo', [L.T.lead('L1')])]), S, L.T.lead('L1'), {})) === 'ld');

  // docsForStation keeps its shape and sees page tags
  const old = L.docsForStation(D, S, c1, 'T6', ['T']);
  ok('docsForStation: station / area / survey lists, page tags included', old.station.map(d => d.id).join() === 'photo' && old.area.map(d => d.id).join() === 'book' && old.survey.map(d => d.id).join() === 'shots' && old.cave.map(d => d.id).sort().join() === 'cave-map,cave-sk' && old.segment.length === 0, old);
  ok('docsForStation: the page-tagged station', L.docsForStation(D, S, c1, 'T9', ['T']).station.map(d => d.id).join() === 'paged');

  // pageFor sees ranges
  ok('pageFor: exact page tag, a range covering a station, else the first', L.pageFor(D.docs.book, L.T.area(c1, 'T6~T8')) === 2 && L.pageFor(D.docs.book, L.T.station(c1, 'T7')) === 2 && L.pageFor(D.docs.book, L.T.station(c1, 'T11')) === 4 && L.pageFor(D.docs.book, L.T.station(c1, 'T1')) === 0);
  ok('pagesCovering: every page that has the station', L.pagesCovering(D.docs.book, L.T.station(c1, 'T7')).join() === '2,4');

  // Page tags through the log: untag, reorder, remove and put back, a tag before its page, old entries
  const more = [DV('doc.pageuntag', { doc: 'book', h: H(5), target: L.T.area(c1, 'T5~T12') }), DV('doc.pagetag', { doc: 'book', h: H(2), target: L.T.station(c1, 'T2') })];
  let D3 = L.replayDocs(log.concat(more));
  ok('untagging a page removes only that tag', D3.docs.book.pages[4].targets.length === 0 && D3.docs.book.pages[2].targets.length === 1 && D3.docs.book.pages[1].targets.join() === L.T.station(c1, 'T2'));
  const re = DV('doc.order', { doc: 'book', order: [H(5), H(4), H(3), H(2), H(1)] });
  D3 = L.replayDocs(log.concat(more, [re]));
  ok('reordering pages: the tags stay with their pages (by hash, not by position)', D3.docs.book.pages.map(q => q.h[0]).join('') === '54321' && D3.docs.book.pages[2].targets.join() === L.T.area(c1, 'T6~T8') && D3.docs.book.pages[3].targets.join() === L.T.station(c1, 'T2') && L.pageFor(D3.docs.book, L.T.station(c1, 'T7')) === 2);
  const drop = DV('doc.droppage', { doc: 'book', h: H(3), page: D.docs.book.pages[2], at: 2 });
  const undo = DV('doc.pages', { doc: 'book', add: [D.docs.book.pages[2]], at: 2 });
  D3 = L.replayDocs(log.concat([drop]));
  ok('removing a page takes its tag with it', D3.docs.book.pages.length === 4 && L.docsFor(D3, S, L.T.station(c1, 'T7'), { codes: ['T'] }).items[0].page === 3 && L.docsFor(D3, S, L.T.station(c1, 'T7'), { codes: ['T'] }).items[0].tag === L.T.area(c1, 'T5~T12'));
  D3 = L.replayDocs(log.concat([drop, undo]));
  ok('putting the page back (undo) brings its tag back', D3.docs.book.pages.length === 5 && D3.docs.book.pages[2].h === H(3) && D3.docs.book.pages[2].targets.join() === L.T.area(c1, 'T6~T8'));
  const early = DV('doc.pagetag', { doc: 'late', h: H(9), target: L.T.station(c1, 'T4') }), lateAdd = DV('doc.pages', { doc: 'late', add: [pg(9)] });
  D3 = L.replayDocs([add('late', 'Late page', 'sketch-plan', [P], [pg(8)]), Object.assign({}, early, { t: '2026-10-25T09:00:00.000Z' }), lateAdd]);
  ok('a page tag that arrives before its page waits for it', D3.docs.late.pages.length === 2 && D3.docs.late.pages[1].targets && D3.docs.late.pages[1].targets.join() === L.T.station(c1, 'T4'), D3.docs.late.pages);
  ok('tagging twice is one tag; a tag without a target is ignored', (() => { const d = L.replayDocs([add('x', 'x', '', [P], [pg(1)]), DV('doc.pagetag', { doc: 'x', h: H(1), target: 'station:c:Q' }), DV('doc.pagetag', { doc: 'x', h: H(1), target: 'station:c:Q' }), DV('doc.pagetag', { doc: 'x', h: H(1) })]); return d.docs.x.pages[0].targets.length === 1; })());
  // An old reader's view: a log without any of the new ops replays as before; old entries with page targets (segments) still work
  const oldLog = [DV('doc.add', { doc: 'o1', title: 'Book', pages: [{ h: 'aa', ext: 'jpg' }, { h: 'bb', ext: 'jpg', targets: [L.T.segment(c1, 's1')] }], tags: [L.T.segment(c1, 's1')] })];
  const Do = L.replayDocs(oldLog);
  ok('old entries replay unchanged (page targets from doc.add, no new fields)', Do.docs.o1.pages[1].targets.join() === L.T.segment(c1, 's1') && Do.docs.o1.pages[0].targets === undefined && L.pageFor(Do.docs.o1, L.T.segment(c1, 's1')) === 1);
  ok('…and a segment’s page still opens first for a station in it', L.docsFor(Do, S, L.T.station(c1, 'T2'), { codes: ['T'] }).items[0].page === 1);
  ok('an op the reader does not know about a page changes nothing', L.replayDocs(oldLog.concat([DV('doc.pagefrob', { doc: 'o1', h: 'bb' })])).docs.o1.pages.length === 2);
  // proposals: a suggested page tag changes nothing until accepted
  const prop = DV('doc.pagetag', { doc: 'book', h: H(1), target: L.T.station(c1, 'T4'), proposed: { by: 'archive', confidence: 0.7 } });
  D3 = L.replayDocs(log.concat([prop]));
  ok('a suggested page tag is not applied; accepted it is', !D3.docs.book.pages[0].targets && L.reviewQueue(null, D3).length === 1
     && L.replayDocs(log.concat([prop, DV('accept', { ref: prop.id, base: [prop.id] })])).docs.book.pages[0].targets.join() === L.T.station(c1, 'T4'));
  // sync and moving a cave carry page tags
  const selA = L.selectForSync(S.log, log, S, D, null, 'all');
  ok('a sync file carries the page-tag entries of the project’s documents', selA.entries.docs.filter(e => e.op === 'doc.pagetag').length === 3, selA.entries.docs.map(e => e.op));
  const oneDoc = L.replayDocs([add('pg-only', 'Pages only', 'sketch-plan', ['project:zzz'], [pg(3)]), DV('doc.pagetag', { doc: 'pg-only', h: H(3), target: L.T.station(c1, 'T3') })]);
  ok('moving a cave takes along documents that only have a page tagged to it', L.caveBundle(S, oneDoc, c1).docs.join() === 'pg-only');
  ok('segment counts include documents with a tagged page', L.segmentStates(S, L.replayDocs([add('sgd', 's', '', [P], [pg(1)]), DV('doc.pagetag', { doc: 'sgd', h: H(1), target: L.T.segment(c1, 's1') })]), c1).s1.docs === 1);

  // The tag a person types: one name is a station, a range or a list is an area
  const sp = x => L.specTarget(c1, x);
  ok('typed station → station tag', sp('T6') === L.T.station(c1, 'T6') && sp('  T6 ') === L.T.station(c1, 'T6'));
  ok('typed ranges → area tag, the same spec however it is written', ['T6~T8', 'T6 to T8', 'T6–T8', 'T6 - T8', 'T6~8', 'T6-8'].every(x => sp(x) === L.T.area(c1, 'T6~T8')), ['T6~T8', 'T6 to T8', 'T6–T8', 'T6 - T8', 'T6~8', 'T6-8'].map(sp));
  ok('typed list → area tag', sp('T6~T8, T12') === L.T.area(c1, 'T6~T8,T12') && sp('T6,T9') === L.T.area(c1, 'T6,T9'));
  ok('a known station with a hyphen stays a station', L.specTarget(c1, 'A1-2', ['A1-2']) === L.T.station(c1, 'A1-2') && L.specTarget(c1, 'A1-2', []) === L.T.area(c1, 'A1~A2'));
  ok('nothing typed → no tag', sp('') === null && sp('  ,  ') === null);
  ok('areaHas still reads what normalizeSpec wrote', L.areaHas(L.normalizeSpec('T6-8'), 'T7') && !L.areaHas(L.normalizeSpec('T6-8'), 'T9'));
  ok('area span: a range counts its numbers', L.areaSpan('T6~T8') === 3 && L.areaSpan('T5~T12') === 8 && L.areaSpan('A1,B2') === 2 && L.areaSpan('A10~A22,B3') === 14);
  ok('stations an area covers, from a list', L.areaStations('T6~T8', ['T5', 'T6', 'T7', 'T8', 'T9', 'U7']).join() === 'T6,T7,T8');
  // areaTouches over a prepared index gives the same answer as asking areaHas name by name
  (() => {
    const names = ['A1', 'A2', 'A10', 'A10a', 'A22', 'B3', 'T6', 'T7', 'T8', 'X-1', '12', 'C5b'], ix = L.areaIndex(names);
    const specs = ['A1', 'A10~A22', 'A22~A10', 'A5~A9', 'A2~A5,B3', 'B3', 'B4~B9', 'T6~T8', 'T9~T12', 'U1~U4', 'X-1', 'C1~C9', '12', '', ' , ', 'A1~', '~A5', 'A~B', 'T6~8', 'A10a', 'A10a~A10a'];
    const bad = specs.filter(sp => L.areaTouches(sp, ix) !== names.some(n => L.areaHas(sp, n)));
    ok('areaTouches (prepared index) agrees with areaHas for every spec and station', bad.length === 0, bad);
    ok('areaIndex ignores blanks and repeats', L.areaTouches('Q1', L.areaIndex(['', ' ', 'Q1', 'Q1'])) && !L.areaTouches('Q1', L.areaIndex([])) && !L.areaTouches('Q1', L.areaIndex(null)));
  })();

  // Groups
  ok('four groups, in order', L.DOC_GROUPS.map(g => g.id).join() === 'notes,sketches,media,other' && L.DOC_GROUPS.map(g => g.label).join() === 'Survey notes,Sketches,Media,Other');
  const gr = { 'shot-table': 'notes', notes: 'notes', topodroid: 'notes', 'sketch-plan': 'sketches', 'sketch-profile': 'sketches', 'cross-sections': 'sketches', photo: 'media', video: 'media',
    'trip-report': 'other', map: 'other', letter: 'other', other: 'other', '': 'other', 'something new': 'other', 'Survey Notes': 'notes', 'field notes': 'notes', Sketch: 'sketches', Photos: 'media' };
  ok('every kind has its group; old and free-typed kinds are mapped, unknown is Other', Object.keys(gr).every(k => L.docGroup(k) === gr[k]), Object.keys(gr).filter(k => L.docGroup(k) !== gr[k]));
  ok('every kind the list offers is in a group', L.DOC_KINDS.every(k => L.DOC_GROUPS.some(g => g.kinds.includes(k))));
  const gd = k => ({ kind: k, pages: [], tags: {}, tagList: [] });
  ok('a document with no kind: photo images are Media, a PDF is Other', L.docGroupOf({ kind: '', pages: [{ name: 'a.jpg' }, { name: 'b.png' }] }) === 'media' && L.docGroupOf({ kind: '', pages: [{ name: 'a.pdf' }] }) === 'other' && L.docGroupOf(gd('')) === 'other');
  ok('a video file is Media whatever the kind', L.docGroupOf({ kind: 'trip-report', file: { ext: 'mp4' }, pages: [] }) === 'media');
  ok('a page’s own kind wins for the page', L.pageGroup({ kind: 'notes', pages: [] }, { kind: 'sketch-plan' }) === 'sketches' && L.pageGroup({ kind: 'notes', pages: [] }, {}) === 'notes');
  ok('a kind on the pages only decides the document', L.docGroupOf({ kind: '', pages: [{ name: 'a.jpg', kind: 'shot-table' }] }) === 'notes');
  ok('groupDocs: groups in order, empty ones left out (or all)', L.groupDocs([D.docs.photo, D.docs.book, D.docs.shots, D.docs['cave-map']]).map(g => g.id + ':' + g.docs.map(d => d.id).join('+')).join() === 'notes:shots,sketches:book,media:photo,other:cave-map' && L.groupDocs([], { all: true }).length === 4 && L.groupDocs([]).length === 0);
  ok('an item takes the group of the page it was found by', (() => { const dd = L.replayDocs([add('mix', 'Mixed', 'sketch-plan', [P], [pg(1), pg(2, { kind: 'shot-table' })]), DV('doc.pagetag', { doc: 'mix', h: H(2), target: L.T.station(c1, 'M1') })]); const r = L.docsFor(dd, S, L.T.station(c1, 'M1'), {}); return r.items[0].group === 'notes' && r.items[0].page === 1; })());
  // New documents: a sensible kind
  const sk = (name, type, camera) => L.suggestKind({ name, type, camera });
  ok('suggested kinds: camera photo → Media, scan → Survey notes, video, TopoDroid export', sk('IMG_0412.jpg') === 'photo' && sk('PXL_2026.jpg') === 'photo' && sk('whatever.jpg', 'image/jpeg', true) === 'photo' && sk('scan 12.tif') === 'notes'
     && sk('Survey book p3.jpg') === 'notes' && sk('T6 sketch.png') === 'sketch-plan' && sk('clip.mp4', 'video/mp4') === 'video' && sk('plot.dxf') === 'topodroid' && sk('report.pdf') === 'other' && sk('field notes.pdf') === 'notes' && sk('cave.jpg', 'image/jpeg') === 'photo', ['IMG_0412.jpg', 'scan 12.tif', 'Survey book p3.jpg', 'T6 sketch.png', 'clip.mp4', 'plot.dxf', 'report.pdf', 'cave.jpg'].map(n => sk(n)));
  ok('suggested kinds always belong to a group', ['photo', 'notes', 'sketch-plan', 'video', 'topodroid', 'other'].every(k => L.DOC_KINDS.includes(k)));
  // exifCamera: a JPEG with an Exif block that has a Make tag
  const jpeg = (withMake) => { const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, withMake ? 0x0f : 0x12, withMake ? 0x01 : 0x01, 2, 0, 2, 0, 0, 0, 0x41, 0, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0].concat(tiff), len = body.length + 2;
    return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255].concat(body, [0xff, 0xd9])); };
  ok('exifCamera: Make present → camera; no Make or not a JPEG → not', L.exifCamera(jpeg(true)) === true && L.exifCamera(jpeg(false)) === false && L.exifCamera(Uint8Array.from([1, 2, 3])) === false && L.exifCamera(null) === false);
}

// Ridgewalking marks: a mark belongs to a place; the latest wins; tied to features by nearness
{
  const LAT = 45.1234, LON = -100.5678, MX = 111320 * Math.cos(LAT * Math.PI / 180), MY = 110574;
  const at = (x, y) => ({ lon: LON + x / MX, lat: LAT + y / MY });                       // metres east / north of the example place
  const first = L.rmarkBody(null, Object.assign({ kind: 'pit', note: ' 8 m free drop ', h: 512.345, feat: { id: 'f12', depth: 9.87654, returns: 43.2, entrance: 'true', size: [3, 2.44, 9.9], junk: 1 } }, at(0, 0)));
  ok('rmark: a new mark: its own id, kind, trimmed note, place to 1e-7 degrees, height, what was known of the feature; prev null',
    first.op === 'rmark.set' && /^[0-9a-z]{12}$/i.test(first.mark) && first.kind === 'pit' && first.note === '8 m free drop' && near(first.lon, LON, 1e-7) && first.h === 512.35 &&
    JSON.stringify(first.feat) === JSON.stringify({ id: 'f12', depth: 9.88, returns: 43, entrance: 'true', size: [3, 2.4, 9.9] }) && first.prev === null, first);
  ok('rmark: no kind, an unknown kind or no place: no record', L.rmarkBody(null, at(0, 0)) === null && L.rmarkBody(null, Object.assign({ kind: 'dragon' }, at(0, 0))) === null && L.rmarkBody(null, { kind: 'cave' }) === null);
  const { op: _o, ...b1 } = first;
  const log = [A('rmark.set', b1)];
  let S = L.replayProject(log, pid);
  let m = S.rmarks[first.mark];
  ok('rmark: replayed: kind, note, place, who and when; one line of history', m && m.kind === 'pit' && m.note === '8 m free drop' && near(m.lat, LAT, 1e-7) && m.h === 512.35 && m.feat.returns === 43 && m.created.who === 'Ana' && m.history.length === 1 && L.liveRmarks(S).length === 1, m);
  // changing it is a new record; the latest wins; the history keeps both
  const ch = L.rmarkBody(m, { kind: 'cave', note: 'goes: 30 m of passage' });
  ok('rmark: a change names only what changed, what it was, and the record it was made on (so a phone whose clock is behind still comes after)', ch.base[0] === log[0].id && ch.mark === m.id && ch.kind === 'cave' && ch.note === 'goes: 30 m of passage' && ch.prev.kind === 'pit' && ch.prev.note === '8 m free drop' && !('lon' in ch) && !('feat' in ch), ch);
  ok('rmark: no change, no record', L.rmarkBody(m, { kind: 'pit', note: '8 m free drop' }) === null && L.rmarkBody(m, {}) === null);
  const { op: _o2, ...b2 } = ch;
  log.push(B('rmark.set', b2));
  S = L.replayProject(log, pid); m = S.rmarks[first.mark];
  ok('rmark: the latest wins, history kept (Ana: pit, then Bo: cave)', m.kind === 'cave' && m.note === 'goes: 30 m of passage' && m.updated.who === 'Bo' && m.created.who === 'Ana' && m.history.map(h => h.who + ':' + h.kind).join() === 'Ana:pit,Bo:cave' && near(m.lat, LAT, 1e-7), m.history);
  // undo, remove, bring back
  const un = L.rmarkUndo(log[1]);
  ok('rmark: undo of a change goes back (and can itself be undone)', un.op === 'rmark.set' && un.kind === 'pit' && un.note === '8 m free drop' && un.prev.kind === 'cave' && un.base[0] === log[1].id, un);
  const { op: _o3, ...b3 } = un;
  ok('rmark: …replayed: a pit again', L.replayProject(log.concat([A('rmark.set', b3)]), pid).rmarks[first.mark].kind === 'pit');
  const un0 = L.rmarkUndo(log[0]);
  ok('rmark: undo of a new mark removes it', un0.removed === true && un0.mark === first.mark && L.rmarkUndo({ op: 'rmark.set', mark: 'x' }) === null && L.rmarkUndo({ op: 'note.set' }) === null);
  const { op: _o4, ...b4 } = L.rmarkBody(m, { removed: true });
  let S2 = L.replayProject(log.concat([A('rmark.set', b4)]), pid);
  ok('rmark: removed: not among the live ones, still in the project with its history', L.liveRmarks(S2).length === 0 && S2.rmarks[first.mark].removed === true && S2.rmarks[first.mark].history.length === 3);
  const { op: _o5, ...b5 } = L.rmarkBody(S2.rmarks[first.mark], { removed: false });
  ok('rmark: …and back', L.liveRmarks(L.replayProject(log.concat([A('rmark.set', b4), A('rmark.set', b5)]), pid)).length === 1);
  ok('rmark: a record with no place makes no mark; a kind a reader does not know leaves the mark as it was', (() => {
    const made = A('rmark.set', b1); const S3 = L.replayProject([A('rmark.set', { mark: 'x1', kind: 'cave' }), made, B('rmark.set', { mark: first.mark, kind: 'sump', note: 'wet', base: [made.id] })], pid);
    return !S3.rmarks.x1 && S3.rmarks[first.mark].kind === 'pit' && S3.rmarks[first.mark].note === 'wet' && S3.rmarks[first.mark].history.length === 2;
  })());
  // the same log merged twice and in another order: the same marks
  ok('rmark: merging is a union: a sync file read twice, entries in any order, give the same marks', (() => {
    const a = L.replayProject(log, pid), b = L.replayProject(log.slice().reverse().concat(log), pid);
    return JSON.stringify(a.rmarks) === JSON.stringify(b.rmarks);
  })());
  // a reader that does not know the kind of record: everything else is as it was, nothing throws
  ok('an entry of a kind this reader does not know is kept in the log and changes nothing else (how an older FLEX reads rmark.set)', (() => {
    const base = [PC('project.set', { name: 'Cave Ridge area' }), PC('cave.set', { cave: cid, name: 'Cave Ridge' })];
    const S0 = L.replayProject(base, pid), S1 = L.replayProject(base.concat([A('zz.future', { thing: 1, lon: 3 }), A('rmark.set', b1)]), pid);
    const strip = x => { const o = Object.assign({}, x); delete o.rmarks; delete o.log; delete o.byId; return JSON.stringify(o); };
    return strip(S0) === strip(S1) && S1.log.length === 4 && S1.byId.has(A('x', {}).id.replace(/\d+$/, '') + '6') === false;
  })());
  ok('rmark records travel in a sync file like any project entry (no new format)', (() => {
    const D = L.replayDocs([]); const sel = L.selectForSync(log, [], L.replayProject(log, pid), D, null, 'all');
    return sel.entries[L.projScope(pid)].filter(e => e.op === 'rmark.set').length === 2 && sel.blobs.length === 0;
  })());

  // two phones mark the same feature differently, not knowing of each other: two marks, the later speaks for it
  const fa = L.rmarkBody(null, Object.assign({ kind: 'nothing', note: 'a dip, no hole' }, at(1.5, -1)));
  const fb = L.rmarkBody(null, Object.assign({ kind: 'cave', note: 'small entrance under the ledge' }, at(-1, 2)));
  const ea = A('rmark.set', (({ op, ...r }) => r)(fa), Date.parse('2026-11-01T10:00:00Z')), eb = B('rmark.set', (({ op, ...r }) => r)(fb), Date.parse('2026-11-02T09:00:00Z'));
  const SA = L.replayProject([ea, eb], pid), SB = L.replayProject([eb, ea], pid);
  ok('two phones, one feature: both marks are kept, on either phone, whatever the order of merging', L.liveRmarks(SA).length === 2 && JSON.stringify(SA.rmarks) === JSON.stringify(SB.rmarks) && L.liveRmarks(SA)[0].kind === 'cave');
  const feats = [Object.assign({ id: 'f1', h: 500, box: [-2, -2, 2, 2] }, at(0, 0)), Object.assign({ id: 'f2', h: 500 }, at(40, 0)), Object.assign({ id: 'f3', h: 500 }, at(9, 0))];
  let M = L.rmarkMatch(L.liveRmarks(SA), feats);
  ok('…the later one (Bo: cave) speaks for the feature, the other (Ana: nothing) is listed with it', M.byFeature.f1 && M.byFeature.f1.mark.kind === 'cave' && M.byFeature.f1.also.length === 1 && M.byFeature.f1.also[0].kind === 'nothing' && !M.byFeature.f2 && !M.byFeature.f3 && M.alone.length === 0 &&
    M.ofMark[fa.mark] === 'f1' && M.ofMark[fb.mark] === 'f1', M);
  ok('…and a phone that already has a mark there changes that mark instead of making a third', L.rmarkNear(L.liveRmarks(SA), at(0, 0)).id === fb.mark && L.rmarkNear(L.liveRmarks(SA), at(30, 0)) === null);

  // nearness: the distances
  const mk = (id, x, y, t, h) => Object.assign({ id, kind: 'pit', updated: { t: t || '2026-11-01T00:00:00Z' }, h: h === undefined ? 500 : h }, at(x, y));
  const one = (x, y, fs, h) => { const r = L.rmarkMatch([mk('m', x, y, null, h)], fs || feats); return r.ofMark.m || (r.alone.length ? 'alone' : '?'); };
  ok('a mark 5 m from a feature’s anchor is that feature’s; 7 m away it stands alone (the distance is 6 m)', L.RMARK_MATCH_M === 6 && one(45, 0) === 'f2' && one(40, 5.9) === 'f2' && one(47, 0) === 'alone' && one(40, -6.2) === 'alone');
  ok('a metre is a metre: the same east and north, at this latitude', near(L.rmarkMetres(at(0, 0), at(6, 0)), 6, 0.05) && near(L.rmarkMetres(at(0, 0), at(0, 6)), 6, 0.05) && near(L.rmarkMetres(at(3, 4), at(0, 0)), 5, 0.05));
  ok('between two features the nearer one takes it', one(5, 0) === 'f3' && one(4, 0) === 'f1' && one(4.4, 0) === 'f1' && one(4.6, 0) === 'f3');
  ok('a long feature takes a mark anywhere over it: inside its box (+ 2 m), however far from its anchor', (() => {
    const long = [Object.assign({ id: 'crack', h: 500, box: [-1, -30, 1, 2] }, at(100, 0))];
    return one(100, -28, long) === 'crack' && one(102.5, -20, long) === 'crack' && one(104, -20, long) === 'alone' && one(100, -33, long) === 'alone' && one(100, 7.5, long) === 'alone';
  })());
  ok('a feature far above or below (a cliff: over 25 m) does not take it; without heights the plan distance decides', (() => {
    const hi = [Object.assign({ id: 'top', h: 560 }, at(0, 0))];
    return one(1, 0, hi) === 'alone' && one(1, 0, hi, 540) === 'top' && one(1, 0, hi, null) === 'top' && one(1, 0, [Object.assign({ id: 'top' }, at(0, 0))]) === 'top';
  })());
  ok('a mark whose feature is gone in a new export is still there: alone, at its own place', (() => {
    const r = L.rmarkMatch([mk('old', 200, 200)], feats); return r.alone.length === 1 && r.alone[0].id === 'old' && Object.keys(r.byFeature).length === 0;
  })());
  ok('a feature renumbered and moved 3 m in a new export keeps its mark (the id is only a hint)', (() => {
    const before = [Object.assign({ id: 'f7' }, at(0, 0))], after = [Object.assign({ id: 'f91' }, at(2, 2.2)), Object.assign({ id: 'f7' }, at(300, 300))];
    const mark = Object.assign(mk('k', 0, 0), { feat: { id: 'f7' } });
    return L.rmarkMatch([mark], before).ofMark.k === 'f7' && L.rmarkMatch([mark], after).ofMark.k === 'f91';
  })());
  ok('no features, no marks, marks without a place: nothing breaks', (() => {
    const r = L.rmarkMatch([mk('a', 0, 0), { id: 'bad' }, null], []), r2 = L.rmarkMatch([], feats), r3 = L.rmarkMatch(null, null);
    return r.alone.length === 1 && Object.keys(r2.byFeature).length === 0 && r3.alone.length === 0;
  })());
  ok('20,000 features and 500 marks are matched quickly (a grid, not every pair)', (() => {
    const fs = [], ms = []; let sd = 3; const rnd = () => (sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 20000; i++) fs.push(Object.assign({ id: 'f' + i }, at(rnd() * 4000, rnd() * 4000)));
    for (let i = 0; i < 500; i++) { const f = fs[i * 37]; ms.push(Object.assign({ id: 'm' + i, kind: 'cave', updated: { t: '' } }, { lon: f.lon + 1 / MX, lat: f.lat })); }
    const t0 = Date.now(), r = L.rmarkMatch(ms, fs), ms_ = Date.now() - t0;
    return Object.keys(r.ofMark).length === 500 && ms_ < 400 && fs.every(f => !('_x' in f));
  })());

  // what an export carries
  const pay = L.rmarksPayload(SA, [LON - 0.001, LAT - 0.001, LON + 0.001, LAT + 0.001]);
  ok('an export carries the live marks inside its area, with who and when', pay.length === 2 && pay[0].kind === 'cave' && pay[0].who === 'Bo' && pay[0].t === eb.t && pay[0].changes === 1 && pay[0].note === 'small entrance under the ledge' && !('history' in pay[0]), pay);
  ok('…not the ones outside the box or the polygon, nor removed ones', L.rmarksPayload(SA, [LON + 0.01, LAT, LON + 0.02, LAT + 0.01]).length === 0 &&
    L.rmarksPayload(SA, null, [[LON - 0.001, LAT + 0.00001], [LON + 0.001, LAT + 0.00001], [LON, LAT + 0.002]]).length === 1 && L.rmarksPayload(S2, null).length === 0);
  const back = L.rmarkFromExport(pay[0]);
  ok('…and reads back as a mark the matcher takes (flagged as the export’s); nonsense reads as nothing', back.id === fb.mark && back.kind === 'cave' && back.exported === true && back.updated.who === 'Bo' && L.rmarkMatch([back], feats).ofMark[fb.mark] === 'f1' &&
    L.rmarkFromExport({ id: 'x', kind: 'cave' }) === null && L.rmarkFromExport(null) === null && L.rmarkFromExport({ id: 'x', kind: 'what', lon: 1, lat: 2 }) === null);
  ok('the four kinds, their names and colours', L.RMARK_KINDS.join() === 'cave,pit,nothing,unreached' && L.RMARK_LABELS.unreached === 'Not reached' && L.RMARK_KINDS.every(k => /^#[0-9a-f]{6}$/.test(L.RMARK_COLOURS[k])));
}

{ // scanStatus: scans (Survey notes and Sketches pages), digitized, confirmed; TopoDroid apart
  const docs = [
    { id: 'a', kind: 'shot-table', pages: [{ h: '1', scan: 'confirmed' }, { h: '2', scan: 'digitized' }, { h: '3' }] },
    { id: 'b', kind: 'sketch-plan', pages: [{ h: '4' }, { h: '5', scan: 'digitized' }] },
    { id: 'c', kind: 'photo', pages: [{ h: '6', scan: 'digitized' }] },
    { id: 'd', kind: 'topodroid', pages: [{ h: '7' }] },
    { id: 'e', kind: 'notes', deleted: true, pages: [{ h: '8' }] },
    { id: 'f', kind: 'other', pages: [{ h: '9', kind: 'cross-sections' }, { h: '10' }] },
  ];
  const S = L.scanStatus(docs);
  const sp = L.scanPagesOf(docs);
  ok('scanPagesOf: a row per scan page with its status; no media, TopoDroid or removed documents', sp.length === 6 && sp.map(x => x.doc.id + x.i + ':' + x.status).join() === 'a0:confirmed,a1:digitized,a2:,b0:,b1:digitized,f0:', sp.map(x => x.doc.id + x.i + ':' + x.status));
  ok('scanStatus counts', S.scans === 6 && S.digitized === 3 && S.confirmed === 1 && S.topodroid === 1, S);
  const E = (seq, x) => Object.assign({ id: 'pc.' + seq, dev: 'pc', seq, t: '2026-01-01T00:00:0' + seq + 'Z', who: 'T', doc: 'q' }, x);
  const D = L.replayDocs([E(1, { op: 'doc.add', kind: 'shot-table', pages: [{ h: 'p1' }, { h: 'p2' }] }),
    E(2, { op: 'doc.page', h: 'p1', fields: { scan: 'digitized' } }), E(3, { op: 'doc.page', h: 'p2', fields: { scan: 'confirmed' } }),
    E(4, { op: 'doc.page', h: 'p2', fields: { scan: 'bogus' } }), E(5, { op: 'doc.page', h: 'p1', fields: { scan: '' } })]);
  const pq = D.docs.q.pages;
  ok('doc.page sets and clears a page\'s scan status, ignores other values', pq[0].scan === undefined && pq[1].scan === 'confirmed', pq);
  ok('a TopoDroid export kind counts apart', L.scanStatus([{ kind: 'topodroid-export', pages: [{ h: 'z' }] }]).topodroid === 1);
  ok('scanStatus empty', JSON.stringify(L.scanStatus([])) === '{"scans":0,"digitized":0,"confirmed":0,"topodroid":0,"noshots":0}' && L.scanStatus(null).scans === 0);
}

{ // zooming a page: the point under the pointer stays, 1 to 10 times, and an edge goes to the middle at most
  const v = L.pageZoom({ z: 2, x: 30, y: -10 }, { x: 100, y: 50 }, 5), on = (w, a) => (a - w.x) / w.z;
  ok('pageZoom keeps the point', v.z === 5 && Math.abs(on(v, 100) - on({ z: 2, x: 30 }, 100)) < 1e-9 && Math.abs((50 - v.y) / 5 - (50 + 10) / 2) < 1e-9, v);
  ok('pageZoom limits', L.pageZoom(v, { x: 0, y: 0 }, 99).z === 10 && JSON.stringify(L.pageZoom(v, { x: 9, y: 9 }, 0.2)) === '{"z":1,"x":0,"y":0}');
  ok('pageKeepIn', JSON.stringify(L.pageKeepIn({ z: 2, x: 900, y: -9000 }, { w: 400, h: 600 })) === '{"z":2,"x":400,"y":-600}' && L.pageKeepIn({ z: 1, x: 50, y: 5 }, { w: 400, h: 600 }).x === 0);
}

console.log((fail ? 'FAILED ' : 'ok ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
