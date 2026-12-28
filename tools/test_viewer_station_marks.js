// The phone viewer and a station that holds several things: the number on its lead mark, its chests, and going between an
// inventory's card and the station by touch. Made-up export (tools/make_synthetic_export.py: numpy, scipy, Pillow,
// pygltflib) in headless Chromium.
//
//   node tools/test_viewer_station_marks.js          (SHOT=folder also saves pictures)
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.log('FAIL ' + l + (i !== undefined ? ' ' + JSON.stringify(i).slice(0, 600) : '')); } };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'flexsm-')), out = path.join(work, 'export');
const env = Object.assign({}, process.env), extra = path.join(os.homedir(), 'opt/pylibs');
if (fs.existsSync(extra)) env.PYTHONPATH = extra + (env.PYTHONPATH ? ':' + env.PYTHONPATH : '');
execFileSync('python3', [path.join(root, 'tools/make_synthetic_export.py'), out, '--extent-km', '2'], { env, stdio: 'pipe' });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream' };
const srv = http.createServer((q, r) => {
  const f = path.join(out, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(out) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  return r.end(fs.readFileSync(f));
});
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const c = await b.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true, deviceScaleFactor: process.env.SHOT ? 2 : 1 }), p = await c.newPage(), errs = [];
  p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(String(e.message)));
  await p.goto(`http://127.0.0.1:${srv.address().port}/viewer.html`);
  await p.waitForFunction(() => typeof stationMap !== 'undefined' && stationMap.size > 5 && document.querySelector('.ff-modal'), null, { timeout: 90000 });
  const modal = t => p.locator('.ff-modal button', { hasText: t }).last().click();
  await modal('New project'); await p.fill('.ff-modal input', 'Sample Ridge'); await modal('Create');
  await p.waitForFunction(() => ffReady && ffPid && ffLinks.byName['Cave Ridge']);
  const N = await p.evaluate(() => {                    // a station with none of its own, away from the others
    ffSetAuthor('Ana');
    const free = [...stationMap.values()].filter(s => s.name && s.cave === 'Cave Ridge' && !(s.leads || []).length);
    return free[Math.floor(free.length / 2)].name;
  });
  const lead = (id, status = 'open') => p.evaluate(([n, i, s]) => { ffRecord('lead.set', { lead: i, target: ffStTarget(stationMap.get('Cave Ridge|' + n)), fields: { status: s, desc: 'Lead ' + i } }, null); }, [N, id, status]);
  const mark = () => p.evaluate(n => { const s = stationMap.get('Cave Ridge|' + n)._leadSprite; return s ? { shown: s.visible, n: s.userData.n || 1, own: s.material.map === _leadTex, h: s.scale.y / (s.userData.k || 1) } : null; }, N);
  await lead('one'); await p.waitForTimeout(200);
  const m1 = await mark();
  ok('one lead: the plain mark', m1 && m1.shown && m1.n === 1 && m1.own, m1);
  await lead('two'); await lead('three'); await p.waitForTimeout(200);
  let m = await mark();
  ok('three leads: numbered, the "?" the same size', m.shown && m.n === 3 && !m.own && Math.abs(m.h / m1.h - 1) < 0.01, [m1, m]);
  await p.evaluate(n => {
    const t = ffStTarget(stationMap.get('Cave Ridge|' + n));
    ['Rope bag', 'Water cache'].forEach((x, i) => ffRecord('inv.set', { inv: 'made' + i, target: t, fields: { name: x, desc: '', mode: 'list', list: 'one thing' } }, null));
    ffRecord('rig.set', { rig: 'r1', target: t, fields: { no: 1, where: 'First step', rope: 9 } }, null);
    ViewerInv.redraw();
  }, N);
  const inv = await p.evaluate(n => ViewerInv.at(stationMap.get('Cave Ridge|' + n)).map(i => i.id), N);
  ok('two inventories there', inv.length === 2, inv);
  // Far away: chests as small as the lead marks, without their names.
  const chests = d => p.evaluate(async ([n, d]) => { flyToPoint(stationMap.get('Cave Ridge|' + n).pos, d); await new Promise(r => setTimeout(r, 2500)); return ViewerInv.sprites().filter(s => /^made/.test(s.id)).map(s => ({ named: s.named, px: s.px })); }, [N, d]);
  let far = await chests(25); ok('close by: two chests, each with its name', far.length === 2 && far.every(s => s.named), far);
  far = await chests(1200); ok('far away: small, without names', far.length === 2 && far.every(s => !s.named && s.px <= 13), far);
  // Touch
  await p.evaluate(n => { flyToPoint(stationMap.get('Cave Ridge|' + n).pos, 25); }, N); await p.waitForTimeout(2500);
  const spot = (dx, dy) => p.evaluate(([n, x, y]) => { const r = renderer.domElement.getBoundingClientRect(), v = stationMap.get('Cave Ridge|' + n).pos.clone().project(camera); return [r.left + (v.x + 1) / 2 * r.width + x, r.top + (1 - v.y) / 2 * r.height + y]; }, [N, dx, dy]);
  const tap = async (dx, dy) => { const [x, y] = await spot(dx, dy); await p.touchscreen.tap(x, y); await p.waitForTimeout(400); };
  const state = () => p.evaluate(() => ({ st: _selMesh && _selMesh._station.name, info: infoPanel.classList.contains('open') && document.getElementById('info-rows').innerText, inv: ViewerInv.isOpen() && document.getElementById('inv-card').innerText }));
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone-station.png') });
  await tap(0, -14); let s = await state();
  ok('a tap on the "?" selects the station', s.st === N && !s.inv, s);
  ok('…its card lists the leads, the rigging and the inventories', ['Lead one', 'Lead two', 'Lead three', 'First step', '2 inventories'].every(t => s.info.includes(t)), s.info);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone-station-card.png') });
  await p.click('#info-close');
  await tap(22, 0); s = await state();
  ok('a tap on a chest opens the inventory', /Rope bag|Water cache/.test(s.inv || ''), s);
  ok('…with the station and what else is there', s.inv && s.inv.includes(N) && /3 leads/.test(s.inv) && /1 rigging note/.test(s.inv) && /Rope bag/.test(s.inv) && /Water cache/.test(s.inv), s.inv);
  if (process.env.SHOT) await p.screenshot({ path: path.join(process.env.SHOT, 'phone-chest-card.png') });
  await p.tap('#inv-card .ic-other'); await p.waitForTimeout(200);
  const title = s.inv && s.inv.split('\n')[0], t2 = ((await state()).inv || '').split('\n')[0];
  ok('…the other inventory by touch', t2 && t2 !== title, [title, t2]);
  await p.tap('#inv-card .ic-station'); await p.waitForTimeout(300); s = await state();
  ok('…the station by touch', s.st === N && !s.inv && s.info.includes('Lead one'), s);
  await p.click('#info-close');
  await tap(-6, 0); s = await state();
  ok('a tap at the station itself selects it', s.st === N && !s.inv, s);
  // Leads closed
  await lead('two', 'surveyed'); await lead('three', 'surveyed'); await p.waitForTimeout(200); m = await mark();
  const act = await p.evaluate(n => ffLeadsAt(stationMap.get('Cave Ridge|' + n)).filter(x => x.active).length, N);
  ok('leads closed: the number follows', act === 1 && m.n === 1 && m.own, [act, m]);
  ok('no errors in the page', !errs.length, errs);
  await b.close(); srv.close(); fs.rmSync(work, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
