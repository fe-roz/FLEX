// lidar-local.js (📊 LiDAR → Local LiDAR), the pure parts: sizes in words, what the ticked projects add up to, whether a
// download fits the limit and the disk (said before Download is pressed), the line and the buttons of a copy's card, the
// ring handed to the server. And that the page loads the module and has its host in the LiDAR pane.
// Run: node tools/test_lidar_local_panel.js
'use strict';
const fs = require('fs'), path = require('path');
const M = require('./load_classic')(path.join(__dirname, '..', 'client', 'src', 'modules', 'lidar-local.js'));
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) { pass++; console.log('ok   ' + l); } else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 400) : '')); } };

ok('sizes: B, KB, MB, GB', M.fmtBytes(12) === '12 B' && M.fmtBytes(12400) === '12 KB' && M.fmtBytes(3.4e8) === '340 MB' && M.fmtBytes(1.24e9) === '1.2 GB' && M.fmtBytes(1.2e11) === '120 GB');
const groups = [{ key: 'a', count: 4, bytes: 900000, sized: 4 }, { key: 'b', count: 2, bytes: 750000, sized: 2 }, { key: 'c', count: 300, bytes: 0, sized: 0, whole: true }];
let t = M.totals(groups, { a: true, b: false, c: false });
ok('totals: only what is ticked', t.groups === 1 && t.files === 4 && t.bytes === 900000 && t.unsized === 0 && !t.whole, t);
t = M.totals(groups, { a: true, b: true, c: true });
ok('totals: a whole project adds its files, of unknown size', t.groups === 3 && t.files === 306 && t.bytes === 1650000 && t.unsized === 300 && t.whole, t);
ok('total line: nothing ticked, sized, partly unsized', M.totalLine(M.totals(groups, {})) === 'Tick the projects to take.' && /^Ticked: 4 files, about 900 KB\./.test(M.totalLine(M.totals(groups, { a: true })))
  && /300 files of unknown size not counted/.test(M.totalLine(t)) && /size not known yet/.test(M.totalLine(M.totals(groups, { c: true }))), M.totalLine(t));
const st = { used: 60e9, limit: 100e9, free: 500e9, margin: 2e9 };
ok('fits: inside the limit and the disk', M.fits(30e9, st).ok && M.fits(0, st).ok && M.fits(5e9, null).ok);
let f = M.fits(50e9, st);
ok('fits: over the limit says the numbers', !f.ok && /about 50 GB/.test(f.why) && /holds 60 GB/.test(f.why) && /limit is 100 GB/.test(f.why) && /40 GB is left/.test(f.why), f.why);
f = M.fits(30e9, { used: 0, limit: 100e9, free: 31e9, margin: 2e9 });
ok('fits: over the free disk (less the margin) says so', !f.ok && /31 GB free/.test(f.why) && /2\.0 GB is kept free/.test(f.why), f.why);
ok('fits: free space unknown: only the limit counts', M.fits(30e9, { used: 0, limit: 100e9, free: null }).ok);

const ready = { state: 'Ready', files: { total: 6, done: 6, bad: 0 }, bytes: { disk: 2.3e9, expected: 1.1e9 }, points: 1934894, ept: {}, can: { load: true, check: true, build: true, delete: true } };
ok('card: a Ready copy', M.copyLine(ready) === '6 files · 2.3 GB on disk · 1 934 894 points' && M.actions(ready).map(a => a.act).join() === 'load,check,build,log,delete' && M.actions(ready)[0].primary && M.actions(ready)[2].label === 'Build again', M.actions(ready));
const down = { state: 'Downloading', files: { total: 12, done: 3, bad: 0 }, bytes: { disk: 4.5e7, expected: 1.2e8 }, job: { kind: 'download' }, can: { pause: true, cancel: true } };
ok('card: downloading: Pause only', M.copyLine(down) === '3 of 12 files · 45 MB on disk of about 120 MB' && M.actions(down).map(a => a.act).join() === 'pause');
const paused = { state: 'Paused', files: { total: 12, done: 3, bad: 1 }, bytes: { disk: 4.5e7, expected: 1.2e8 }, can: { download: true, check: true, delete: true } };
ok('card: paused: Go on, Check, Delete; a bad file is counted', M.actions(paused).map(a => a.label).join() === 'Go on,Check,Delete' && / · 1 bad · /.test(M.copyLine(paused)) && M.actions(paused)[2].danger);
ok('card: waiting in the queue: Do not start; building: Stop and Log', M.actions({ state: 'Queued', job: { waiting: true }, can: { cancel: true } })[0].label === 'Do not start' && M.actions({ state: 'Building', job: {}, can: { cancel: true } }).map(a => a.label).join() === 'Stop,Log');
ok('card: downloaded: Build is the main button; an error keeps the log', M.actions({ state: 'Downloaded', can: { check: true, build: true, delete: true } }).find(a => a.primary).act === 'build' && M.actions({ state: 'Error', can: { build: true, delete: true } }).some(a => a.act === 'log'));
ok('states: a word and a tone for each', ['NotStarted', 'Queued', 'Downloading', 'Paused', 'Incomplete', 'Error', 'Downloaded', 'Building', 'Ready'].every(s => M.STATE[s]) && M.TONE.Ready === 'ok' && M.TONE.Error === 'bad');
ok('ring: from a polygon, a box, a closed ring; too few corners is null', M.ringOf({ polygon: [[0, 0], [1, 0], [1, 1]] }).length === 3 && M.ringOf({ bbox: [-100.57, 45.12, -100.55, 45.14], polygon: null }).length === 4
  && M.ringOf({ ring: [[0, 0], [1, 0], [1, 1], [0, 0]] }).length === 3 && M.ringOf({ ring: [[0, 0], [1, 1]] }) === null && M.ringOf(null) === null);

const root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), src = fs.readFileSync(path.join(root, 'client', 'src', 'modules', 'lidar-local.js'), 'utf8');
ok('page: the host sits in the LiDAR pane after Point Clouds, and the module is loaded', html.indexOf('id="lidarlocal-host"') > html.indexOf('id="lp-pc-body"') && html.indexOf('id="lidarlocal-host"') < html.indexOf('<!-- Scene toggles -->') && /<script src="client\/src\/modules\/lidar-local\.js"><\/script>/.test(html));
ok('module: one base and only /api/lidar-local/ routes; ticks are keep-box checkboxes', (src.match(/fetch\(/g) || []).length === 2 && (src.match(/fetch\(API \+/g) || []).length === 2 && /const API = BASE \+ '\/api\/lidar-local\/'/.test(src) && !/type="checkbox"(?![^>]*keep-box)/.test(src));
ok('help: a Local LiDAR section', /id="locallidar"/.test(fs.readFileSync(path.join(root, 'help.html'), 'utf8')));
ok('process: a saved area links to it', /data-act="lidarlocal"/.test(fs.readFileSync(path.join(root, 'client', 'src', 'modules', 'analyze-area.js'), 'utf8')));
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
