// A stand-in for Google for tests: the sign-in page (answers at once, as if the person had picked), the token address and
// the Sheets API. Made-up data. start() → { url, env, state }: set env before loading google_sheets.js.
'use strict';
const http = require('http'), crypto = require('crypto');
const CLIENT = '123-made.apps.googleusercontent.com', SECRET = 'made-up-secret';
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
      const m = /^\/sheets\/([^/]+)(?:\/values\/(.+))?$/.exec(u.pathname);
      if (!m) return send({}, 404);
      if (q.method !== 'GET') { S.wrote = true; return send({}, 400); }
      if (q.headers.authorization !== 'Bearer ' + S.access) return send({ error: { message: 'bad token' } }, 401);
      const k = S.books[m[1]];
      if (!k) return send({ error: { message: 'not found' } }, 404);
      if (k.error) return send({ error: k.error }, k.error.code);
      if (!m[2]) return send({ properties: { title: k.title }, sheets: k.tabs.map((t, i) => ({ properties: { sheetId: i + 100, title: t.title, hidden: t.hidden, sheetType: 'GRID' } })) });
      const name = decodeURIComponent(m[2]).replace(/^'|'$/g, '').replace(/''/g, "'"), t = k.tabs.find(x => x.title === name);
      return t ? send({ values: t.rows }) : send({ error: { message: 'no tab' } }, 400);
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
