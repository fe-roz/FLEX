// A stand-in for Google for tests: the sign-in page (answers at once, as if the person had picked), the token address and
// the Sheets API. Made-up data. start() → { url, env, state }: set env before loading google_sheets.js.
'use strict';
const http = require('http'), crypto = require('crypto');
const CLIENT = '123-made.apps.googleusercontent.com', SECRET = 'made-up-secret';
const SERIAL = d => Date.parse(d) / 864e5 + 25569;             // a day as a spreadsheet counts it
module.exports = function start() {
  const S = { books: {}, picks: null, deny: false, refresh: 'refresh-1', access: null, down: false, seen: [], codes: new Map(), log: [], n: 0 };
  const srv = http.createServer((q, r) => {
    let b = ''; q.on('data', c => { b += c; }); q.on('end', () => {
      const u = new URL(q.url, 'http://x'), f = new URLSearchParams(b), send = (o, c = 200) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
      S.log.push(q.method + ' ' + u.pathname);
      if (S.down) return send({ error: { message: 'down' } }, 503);
      if (u.pathname === '/auth') {
        const p = u.searchParams; S.seen.push(Object.fromEntries(p));
        const to = new URL(p.get('redirect_uri')); to.searchParams.set('state', p.get('state'));
        if (S.deny) to.searchParams.set('error', 'access_denied');
        else { const code = 'code' + (++S.n); S.codes.set(code, p); to.searchParams.set('code', code); to.searchParams.set('scope', p.get('scope')); if (S.picks) to.searchParams.set('picked_file_ids', S.picks); }
        r.writeHead(302, { Location: to.toString() }); return r.end();
      }
      if (u.pathname === '/token') {
        if (f.get('client_id') !== CLIENT || f.get('client_secret') !== SECRET) return send({ error: 'invalid_client' }, 401);
        if (f.get('grant_type') === 'refresh_token') { if (f.get('refresh_token') !== S.refresh) return send({ error: 'invalid_grant' }, 400); }
        else {
          const p = S.codes.get(f.get('code')); S.codes.delete(f.get('code'));
          if (!p || p.get('redirect_uri') !== f.get('redirect_uri') || crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== p.get('code_challenge')) return send({ error: 'invalid_grant' }, 400);
        }
        S.access = 'access-' + (++S.n);
        return send(Object.assign({ access_token: S.access, expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' }, f.get('grant_type') === 'refresh_token' ? {} : { refresh_token: S.refresh }));
      }
      if (u.pathname === '/revoke') { S.revoked = f.get('token'); return send({}); }
      const m = /^\/sheets\/([^/]+)(?:\/values(?:\/(.+)|:batch(?:Update|Get)))?$/.exec(u.pathname);
      if (!m) return send({}, 404);
      if (q.headers.authorization !== 'Bearer ' + S.access) return send({ error: { message: 'bad token' } }, 401);
      const post = q.method === 'POST', act = post && /^(.+?)(\/values)?:batchUpdate$/.exec(u.pathname.slice(8)), k = S.books[act ? act[1] : m[1]];
      if (!k) return send({ error: { message: 'not found' } }, 404);
      if (k.error) return send({ error: k.error }, k.error.code);
      if (post) {
        if (!act) return send({}, 404);
        if (S.look) return send({ error: { code: 403, message: 'The caller does not have permission' } }, 403);
        const o = JSON.parse(b); S.wrote = (S.wrote || 0) + 1;
        if (S.before) { const f1 = S.before; S.before = null; f1(k); }                        // someone else, a moment earlier
        if (act[2]) {
          const typed = o.valueInputOption === 'USER_ENTERED';
          if (typed ? !o.data.every(d => /^\d{4}-\d\d-\d\d$/.test(d.values[0][0])) : o.valueInputOption !== 'RAW') return send({ error: { message: 'tests expect RAW, or days' } }, 400);
          const cells = o.data.map(d => { const c = /^'(.+)'!([A-Z]+)(\d+)$/.exec(d.range); return { t: k.tabs.find(x => x.title === c[1].replace(/''/g, "'")), c: [...c[2]].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1, r: c[3] - 1, v: typed ? SERIAL(d.values[0][0]) : d.values[0][0] }; });
          if (cells.some(x => (x.t.locked || []).includes(x.c))) return send({ error: { code: 400, message: 'You are trying to edit a protected cell or object.' } }, 400);
          if (cells.some(x => x.r >= (x.t.rowCount || 1000) || x.c >= (x.t.columnCount || 26))) return send({ error: { code: 400, message: 'exceeds grid limits' } }, 400);
          cells.forEach(x => { while (x.t.rows.length <= x.r) x.t.rows.push([]); const r1 = x.t.rows[x.r]; while (r1.length <= x.c) r1.push(''); r1[x.c] = x.v; });
          if (S.lose) { S.lose = false; r.destroy(); return undefined; }                       // done, but the answer never arrives
          return send({});
        }
        o.requests.forEach(x => {
          const kind = Object.keys(x)[0], y = x[kind], tab = id => k.tabs.find((t, i) => (t.gid === undefined ? i + 100 : t.gid) === id); k.asked = (k.asked || []).concat(kind);
          if (kind === 'appendDimension') { const f1 = y.dimension === 'ROWS' ? 'rowCount' : 'columnCount', t = tab(y.sheetId); t[f1] = (t[f1] || (f1 === 'rowCount' ? 1000 : 26)) + y.length; }
          if (kind === 'updateCells') { const r1 = tab(y.start.sheetId).rows[y.start.rowIndex]; while (r1.length < y.start.columnIndex) r1.push(''); y.rows[0].values.forEach((v, i) => { r1[y.start.columnIndex + i] = v.userEnteredValue.stringValue; }); }
          if (kind === 'updateSheetProperties') Object.assign(tab(y.properties.sheetId), { title: y.properties.title, hidden: y.properties.hidden });
          if (kind === 'addSheet') k.tabs.push({ gid: y.properties.sheetId, title: y.properties.title, rows: [[]] });
          if (kind === 'updateDimensionProperties') tab(y.range.sheetId).hiddenColumn = y.range.startIndex;
          if (kind === 'setBasicFilter') tab(y.filter.range.sheetId).basicFilter = y.filter;
          if (kind === 'updateFilterView') { const t = tab(y.filter.range.sheetId); t.filterViews.find(f1 => f1.filterViewId === y.filter.filterViewId).range = y.filter.range; }
        });
        return send({});
      }
      if (/:batchGet$/.test(u.pathname)) {
        if (u.searchParams.get('dateTimeRenderOption') !== 'SERIAL_NUMBER') return send({ error: { message: 'tests expect days as numbers' } }, 400);
        const F = u.searchParams.get('valueRenderOption') === 'FORMULA';
        return send({ valueRanges: u.searchParams.getAll('ranges').map(g => {
          const c = /^'(.+?)'(?:!([A-Z]+)(\d+))?$/.exec(g), t = k.tabs.find(x => x.title === c[1].replace(/''/g, "'"));
          if (!c[2]) return { values: t.rows };
          const ci = [...c[2]].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1, v = (t.rows[c[3] - 1] || [])[ci];
          return { values: [[F && (t.formulas || []).includes(ci) ? '=X' + ci : v === undefined ? '' : v]] };
        }) });
      }
      if (!m[2]) return send({ properties: { title: k.title }, sheets: k.tabs.map((t, i) => ({ properties: { sheetId: t.gid === undefined ? i + 100 : t.gid, title: t.title, hidden: t.hidden, sheetType: 'GRID', gridProperties: { rowCount: t.rowCount || 1000, columnCount: t.columnCount || 26 } }, basicFilter: t.basicFilter, filterViews: t.filterViews })) });
      const row = /^(.*)!(\d+):\d+$/.exec(decodeURIComponent(m[2])), name = (row ? row[1] : decodeURIComponent(m[2])).replace(/^'|'$/g, '').replace(/''/g, "'"), t = k.tabs.find(x => x.title === name);
      if (t && row) return send({ values: [(t.rows[row[2] - 1] || []).map((v, i) => ((t.formulas || []).includes(i) ? '=X' + i : v))] });
      return t ? send({ values: t.rows.map(r1 => r1.map(v => (typeof v === 'number' ? String(v) : v))) }) : send({ error: { message: 'no tab' } }, 400);
    });
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + srv.address().port;
    res({ url, state: S, close: () => srv.close(), app: JSON.stringify({ installed: { client_id: CLIENT, client_secret: SECRET, redirect_uris: ['http://localhost'] } }),
      env: { FLEX_GOOGLE_AUTH: url + '/auth', FLEX_GOOGLE_TOKEN: url + '/token', FLEX_GOOGLE_REVOKE: url + '/revoke', FLEX_GOOGLE_SHEETS: url + '/sheets' } });
  }));
};
module.exports.ROWS = [
  ['Show:', 'Open leads', 'Closed leads'],
  ['Open?', 'Cave', 'Area', 'Station', 'Scan', 'Status', 'Needs', 'Priority', 'Description', 'Potential', 'Air', 'Water', 'Width (m)', 'Height (ft)', 'Seen (m)', 'Hazards', 'Surveyed into', 'Found by', 'Found on', 'Checked', 'Our own column'],
  ['Open', 'Lantern Cave', 'Breezeway', 'bw14', 'BW p2', 'Confirmed', 'Aid climb', '1', 'Black opening up high', 'High', 'Strong out', 'Dry', '1,5', '10', '9', 'Exposure / fall, Cold / wet', '', 'Ana Example', '2026-06-13', '2026-09-05', 'x'],
  ['Open', 'Lantern', '', 'BW99', '', 'Open', '', '3', 'Station that is not there'],
  ['Open', 'Somewhere Else Cave', '', 'A1', '', 'Open', '', '2', 'A cave the project does not have'],
  [],
  ['Open', 'Lantern Cave', '', '', '', 'Open'],
  ['Closed', 'Lantern Cave', 'Old Gallery', 'BW2', '', 'Dead end', 'Boulder choke, Sediment dig', '4', 'Closes down', '', '', '', 'about 1'],
  ['Closed', 'Lantern Cave', '', 'BW1', '', 'Given up', '', '', 'A status of their own'],
];
module.exports.SERIAL = SERIAL;
const HEAD = ['Item', 'Qty', 'Cave', 'Where', 'Owner', 'Condition', 'First left', 'Last changed', 'Checked', 'By', 'Notes'], D = SERIAL;
module.exports.GEAR = () => [
  { title: 'Climb bag', rows: [HEAD.slice(), ['Rope, 9 mm, 30 m', 2, 'Lantern Cave', 'At BW14', 'Project', 'Good', D('2026-06-13'), D('2026-06-13'), D('2026-09-05'), 'Ana Example'],
    ['Bolt hangers, 8 mm', 14, 'Lantern Cave', 'Front pocket', 'Project', 'Good', D('2026-06-13'), D('2026-09-05'), D('2026-09-05'), 'Ana Example', 'Took 6 for the climb.'], ['Webbing', '200 ft', 'Lantern Cave', 'At BW14', 'Project']] },
  { title: 'Field house', rows: [HEAD.slice(), ['Drill', 1, 'Whole project', 'Shelf 1', 'Project', 'Good', '', D('2026-08-22'), D('2026-08-22'), 'Cy Placeholder'], ['Rope', 1, '', 'Shelf 1'], ['Rope', 3, '', 'Shelf 2']] },
  { title: 'New inventory', rows: [HEAD.slice()] }, { title: 'New inventory 2', hidden: true, rows: [HEAD.slice()] },
  { title: 'Choices', rows: [['Condition', 'Cave'], ['Good', 'Lantern Cave']] },
  { title: 'All gear', hidden: true, rows: [['Inventory'].concat(HEAD), ['Climb bag', 'Rope, 9 mm, 30 m', 2]] },
];
const RIG = ['Cave', '#', 'Where', 'Station', 'Type', 'Drop (m)', 'Rope (m)', 'Anchors', 'Rebelays', 'In place', 'Last rigged', 'By', 'Notes'];
module.exports.RIG = () => [RIG.slice(), ['Lantern Cave', '1', 'First step', 'BW1', 'Handline', '3', '9', 'Natural', '', 'Yes', '2026-06-13', 'Ana Example', ''],
  ['Lantern Cave', '2', 'Bell pitch', 'BW14', 'Pit', '21,5', '30', '2 bolts', '1', 'No', '2026-06-13', 'Ana Example', 'Rub at the lip'],
  ['Lantern Cave', '', '', 'BW2', '', '', '9.2'], ['Lantern Cave', '3'], ['Somewhere Else Cave', '1', 'Old shaft', 'A1', 'Pit', '12', '20']];
// The list of a project's files ("All files" of an Overview spreadsheet).
module.exports.FILES = () => [['File', 'Type', 'Caves', 'About', 'Date', 'By', 'Notes', 'Link'],
  ['Sample area map', 'GIS', 'Whole project', 'Contours and trails', '2026-01-01', 'Ana Example', '', 'https://example.com/map'],
  ['Lantern BW scans', 'Survey scan', 'Lantern Cave, Paper Moon Cave', 'OG1 to OG12', '2026-08-22', 'Ana Example', '2 pages', 'https://example.com/scan'],
  ['Notes of a day', 'Other', 'Lantern Cave', '', '', '', 'In Inbox'],
  ['Bell pitch drawing.pdf', 'Survey scan', 'Lantern Cave', 'The drop at BW14, survey BW', '', 'Bo Sample', '', '']];
