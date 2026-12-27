// Tests of the Leads spreadsheet (google_sheets.js, flexlib readLeadSheet, server.js): signing in, picking, reading, the
// older copy when Google can't be reached, what is refused, and that keys are never served. A stand-in for Google
// (tools/fake_google.js), made-up leads, a temp folder.
//
//   node tools/test_google_sheets.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flexgs-'));
const FL = require(path.join(root, 'viewer_build', 'libs', 'flexlib.js'));
const fake = require('./fake_google.js');
let pass = 0, fail = 0;
const ok = (l, c, i) => { if (c) pass++; else { fail++; console.error('FAIL ' + l + (i !== undefined ? '\n  ' + JSON.stringify(i) : '')); } };
const call = (port, method, p, { body, headers } = {}) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: Object.assign({ Host: '127.0.0.1:' + port }, headers) }, x => { let t = ''; x.on('data', c => { t += c; }); x.on('end', () => { let o = null; try { o = JSON.parse(t); } catch (_) {} res({ status: x.statusCode, t, o, headers: x.headers }); }); });
  r.on('error', rej); r.end(body === undefined ? undefined : JSON.stringify(body));
});

(async () => {
  // ── The list in the spreadsheet ──────────────────────────────────────────
  const L = FL.readLeadSheet(fake.ROWS), a = L.leads[0];
  ok('headings found under another line; empty and prepared lines left out', L.head === 2 && L.leads.length === 5 && L.leads.map(x => x.row).join() === '3,4,5,8,9', L.leads.map(x => x.row));
  ok('one lead, every column', a.cave === 'Lantern Cave' && a.station === 'bw14' && a.scan === 'BW p2' && a.checked === '2026-09-05' && a.open && JSON.stringify(a.fields) === JSON.stringify({ status: 'confirmed', types: ['Aid climb'], priority: '1', potential: 'High', desc: 'Black opening up high',
    air: 'Strong out', water: 'Dry', w: 1.5, h: 3.05, seen: 9, hazards: ['Exposure / fall', 'Cold / wet'], found: 'Ana Example, 2026-06-13' }), a);
  ok('closed ones; a number people wrote in words stays', L.leads[3].open === false && L.leads[3].fields.status === 'deadend' && L.leads[3].fields.types.length === 2 && L.leads[3].fields.w === 'about 1', L.leads[3]);
  ok('a status of their own: open or closed as the spreadsheet says', L.leads[4].open === false && L.leads[4].fields.status === 'Given up', L.leads[4]);
  ok('other columns order; not a lead list: null', FL.readLeadSheet([['Status', 'Station', 'Cave name'], ['', '7', 'Pit A']]).leads[0].station === '7' && FL.readLeadSheet([['Item', 'Count'], ['Rope', '2']]) === null && FL.readLeadSheet([]) === null);
  const S = FL.replayProject([{ op: 'sheet.set', kind: 'leads', sheet: 'x1', name: 'Ours', id: 'a.1', dev: 'a', n: 1, t: '2026-01-01T00:00:00Z', who: 'T' }], 'p');
  ok('the project knows which spreadsheet', S.sheets.leads && S.sheets.leads.id === 'x1' && S.sheets.leads.name === 'Ours', S.sheets);

  // ── Signing in and reading ───────────────────────────────────────────────
  const G = await fake(), BOOK = 'madeUpSpreadsheet01', OTHER = 'madeUpSpreadsheet02';
  G.state.books[BOOK] = { title: 'Sample Ridge - Leads', tabs: [{ title: 'Choices', rows: [['Lead status']] }, { title: 'Leads', rows: fake.ROWS }] };
  G.state.books[OTHER] = { title: 'Rope list', tabs: [{ title: 'Ropes', rows: [['Item', 'Count']] }] };
  Object.assign(process.env, G.env, { FLEX_GOOGLE_DIR: dir });
  const M = require(path.join(root, 'google_sheets.js'));
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); M.handle(q, r, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, api = (m, p, body, headers) => call(port, m, '/' + p, { body, headers });
  ok('nothing set up yet', JSON.stringify((await api('GET', 'status')).o) === '{"app":false,"signedIn":false}');
  ok('a website client, or another file, is refused', (await api('POST', 'app', { text: '{"web":{}}' })).status === 400 && (await api('POST', 'app', { text: 'hello' })).status === 400);
  ok('the app file', (await api('POST', 'app', { text: G.app })).o.app === true);
  if (process.platform !== 'win32') ok('kept for this person only', (fs.statSync(M.APP_FILE).mode & 0o077) === 0);
  const before = (await api('GET', 'leads?sheet=' + BOOK)).o;
  ok('not signed in: said', before.code === 'signin' && before.leads.length === 0, before);
  const go = async (sheet, picks) => { G.state.picks = picks; const s = (await api('POST', 'start', sheet ? { sheet } : {})).o; const page = await fetch(s.url); return { s, page: await page.text(), r: (await api('GET', 'picked?state=' + s.state)).o }; };
  const p1 = await go(null, BOOK), asked = G.state.seen[0];
  ok('picked', p1.r.state === 'done' && p1.r.sheet.id === BOOK && /close this tab/.test(p1.page), p1.r);
  ok('asks only for picked files, only spreadsheets, with a check code', asked.scope === 'https://www.googleapis.com/auth/drive.file' && asked.trigger_onepick === 'true' && asked.prompt === 'consent' && asked.mimetypes === 'application/vnd.google-apps.spreadsheet' && asked.code_challenge_method === 'S256' && /^http:\/\/127\.0\.0\.1:\d+$/.test(asked.redirect_uri) && !asked.file_ids, asked);
  ok('that small listener is gone', await fetch(asked.redirect_uri).then(() => false, () => true));
  const r1 = (await api('GET', 'leads?fresh=1&sheet=' + BOOK)).o;
  ok('the leads', r1.leads.length === 5 && r1.title === 'Sample Ridge - Leads' && r1.tab === 'Leads' && r1.gid === 101 && !r1.old, r1);
  let n = G.state.log.length; await api('GET', 'leads?sheet=' + BOOK);
  ok('asked again at once: Google is not', G.state.log.length === n);
  ok('no secret or sign-in in any answer', !/made-up-secret|refresh-1|access-/.test(JSON.stringify([p1.s, p1.r, r1, (await api('GET', 'status')).o])));
  G.state.access = 'ended';
  ok('an ended pass is renewed by itself', !(await api('GET', 'leads?fresh=1&sheet=' + BOOK)).o.old);

  // ── When it doesn't work ─────────────────────────────────────────────────
  G.state.down = true;
  const r2 = (await api('GET', 'leads?fresh=1&sheet=' + BOOK)).o;
  ok('Google away: the last copy, said so', r2.old && r2.code === 'offline' && r2.leads.length === 5, r2);
  G.state.down = false;
  ok('no list of leads in it', (await api('GET', 'leads?fresh=1&sheet=' + OTHER)).o.code === 'sheet');
  ok('a spreadsheet that was not picked', (await api('GET', 'leads?fresh=1&sheet=notPickedByAnyone')).o.code === 'access');
  G.state.books.excelFile01 = { error: { code: 400, message: 'This operation is not supported for this document' } };
  ok('an Excel file: what to do', /Save as Google Sheets/.test((await api('GET', 'leads?fresh=1&sheet=excelFile01')).o.error));
  G.state.books.noApi000001 = { error: { code: 403, message: 'Google Sheets API has not been used in project 1 before or it is disabled' } };
  ok('the Sheets API is off: said', (await api('GET', 'leads?fresh=1&sheet=noApi000001')).o.code === 'app');
  const p2 = await go(BOOK, OTHER);
  ok('the project\'s own spreadsheet is asked for; another one is refused', G.state.seen[1].file_ids === BOOK && p2.r.state === 'failed' && /another spreadsheet/.test(p2.r.error), p2.r);
  G.state.deny = true; const p3 = await go(null, null); G.state.deny = false;
  ok('closed without picking', p3.r.state === 'failed' && /without picking/.test(p3.r.error), p3.r);
  const st = (await api('POST', 'start', {})).o, back = new URL(st.url).searchParams.get('redirect_uri');
  ok('an answer with another state is ignored', (await fetch(back + '/?state=wrong&code=x')).status === 404 && (await api('GET', 'picked?state=' + st.state)).o.state === 'waiting');
  ok('other websites are refused', (await api('GET', 'leads?sheet=' + BOOK, undefined, { Origin: 'https://example.com' })).status === 403 && (await api('GET', 'leads?sheet=' + BOOK, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status === 403
    && (await api('GET', 'status', undefined, { Host: 'evil.example' })).status === 403 && (await api('GET', 'status', undefined, { Origin: 'http://127.0.0.1:' + port, 'Sec-Fetch-Site': 'same-origin' })).status === 200);
  G.state.refresh = 'changed';
  const M2 = (await api('POST', 'app', { text: G.app }), G.state.access = 'x', (await api('GET', 'leads?fresh=1&sheet=' + BOOK)).o);
  ok('the sign-in ended: sign in again, the last copy stays', M2.code === 'signin' && M2.leads.length === 5, M2);
  await api('POST', 'signout', {});
  ok('sign out: forgotten here and at Google', !fs.existsSync(M.SIGN_FILE) && G.state.revoked === 'refresh-1' && (await api('GET', 'status')).o.signedIn === false);
  ok('nothing was ever written to the spreadsheet', !G.state.wrote);
  srv.close(); G.close();

  // ── The real server: keys are not served, the proxy does not reach FLEX itself ──
  const uf = path.join(root, 'user_files'), had = fs.existsSync(uf), key = path.join(uf, 'test-private-' + process.pid + '.json');
  fs.mkdirSync(uf, { recursive: true }); fs.writeFileSync(key, '{"secret":"made up"}');
  const sp = 20000 + process.pid % 20000;
  const p = spawn(process.execPath, ['-e', `require('./settings.js').server.port = ${sp}; require('./server.js');`], { cwd: root, env: Object.assign({}, process.env, { FLEX_LIBRARY_DIR: path.join(dir, 'lib'), FLEX_PROJECTS_DIR: path.join(dir, 'projects'), FLEX_ADB: 'off' }), stdio: 'ignore' });
  try {
    for (let i = 0; i < 80; i++) { if (await call(sp, 'GET', '/api/google/status').then(() => true, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
    ok('the server has the route', (await call(sp, 'GET', '/api/google/status')).o.app === true);
    const f = '/user_files/' + path.basename(key);
    ok('a file with keys is not served', (await call(sp, 'GET', f)).status === 404 && (await call(sp, 'GET', '/client/..' + f)).status === 404 && (await call(sp, 'GET', '/package.json')).status === 200);
    const via = u => call(sp, 'GET', '/proxy?url=' + encodeURIComponent(u));
    ok('nor through the proxy, nor the spreadsheet', (await via(`http://127.0.0.1:${sp}${f}`)).status === 403 && (await via(`http://localhost:${sp}/api/google/status`)).status === 403);
  } finally { p.kill(); fs.rmSync(key, { force: true }); if (!had) try { fs.rmdirSync(uf); } catch (_) {} }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
