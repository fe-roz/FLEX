// server.js itself, over http: which files it hands out and which never, the proxy, magnetic declination.
// Runs on a copy of FLEX in a temp folder. No internet.   node tools/test_server.js
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { test, before, after } = require('node:test');
const { startFlexCopy } = require('./flex_copy');

let flex;
before(async () => { flex = await startFlexCopy(); });
after(() => flex.stop());

/** A request with the path exactly as written: fetch() would tidy up ".." first. */
const get = (address, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port: flex.port, path: address, method, headers }, response => {
    let body = '';
    response.on('data', data => { body += data; });
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
  }).on('error', reject).end();
});
const put = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

test('the page and its scripts are served, and an unchanged file is not sent twice', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-type'], 'text/html');
  assert.match(page.body, /flex\.js/);
  assert.equal((await get('/flex.js')).headers['content-type'], 'application/javascript');

  const again = await get('/', { headers: { 'If-None-Match': page.headers.etag } });
  assert.deepEqual([again.status, again.body], [304, '']);
  fs.appendFileSync(path.join(flex.folder, 'index.html'), '\n');
  assert.equal((await get('/', { headers: { 'If-None-Match': page.headers.etag } })).status, 200, 'sent again once it changed');
  assert.equal((await get('/nothing-here.html')).status, 404);
});

test('keys, sign-ins and settings are never handed out', async () => {
  put(path.join(flex.folder, 'user_files', 'caltopo_key.json'), 'SECRET');
  put(path.join(flex.folder, 'user_files', 'sheets', 'leads.json'), 'SECRET');
  put(path.join(flex.folder, '.caltopo_session'), 'SECRET');
  for (const address of ['/user_files/caltopo_key.json', '/user_files/sheets/leads.json', '/.caltopo_session', '/client/../.caltopo_session', '/user_files%2fcaltopo_key.json']) {
    const { status, body } = await get(address);
    assert.ok(status === 404 && !body.includes('SECRET'), `${address}: ${status}`);
  }
});

test('nothing outside the FLEX folder is handed out, also not from a folder whose name starts the same', async () => {
  put(path.join(flex.outside, 'notes.txt'), 'SECRET');
  put(path.join(flex.outside, 'FLEX-private', 'cave.txt'), 'SECRET');
  for (const address of ['/../notes.txt', '/%2e%2e/notes.txt', '/..%2fnotes.txt', '/../FLEX-private/cave.txt', '/..%2fFLEX-private%2fcave.txt']) {
    assert.ok(!(await get(address)).body.includes('SECRET'), address);
  }
});

test('an address that makes no sense gets an answer, and the server keeps running', async () => {
  assert.equal((await get('/%')).status, 400);
  assert.equal((await get('/%E0%A4%A')).status, 400);
  assert.ok(flex.running());
  assert.equal((await get('/')).status, 200);
});

test('the proxy: only listed sites, never FLEX itself, and your cookies stay here', async () => {
  let seen;
  const site = http.createServer((request, response) => { seen = request; response.end('a map tile'); });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  try {
    const target = `http://127.0.0.1:${site.address().port}/tile?x=1&y=2`;
    const tile = await get('/proxy?url=' + encodeURIComponent(target), { headers: { Cookie: 'login=1', Origin: 'http://elsewhere' } });
    assert.deepEqual([tile.status, tile.body, seen.url], [200, 'a map tile', '/tile?x=1&y=2']);
    assert.equal(tile.headers['access-control-allow-origin'], '*');
    assert.deepEqual([seen.headers.cookie, seen.headers.origin], [undefined, undefined]);
  } finally { site.close(); }

  assert.equal((await get('/proxy?url=' + encodeURIComponent('https://not-listed.example/'))).status, 403);
  assert.equal((await get('/proxy?url=' + encodeURIComponent(flex.url + '/index.html'))).status, 403);
  assert.equal((await get('/proxy')).status, 400);
});

test('declination: WMM for now, IGRF for old surveys, and bad places are refused', async () => {
  const ask = async query => { const { status, body } = await get('/api/declination?' + query); return { status, ...JSON.parse(body) }; };
  const now = await ask('lat=45.1234&lon=-100.5678&year=2026'), old = await ask('lat=45&lon=10&year=1950');
  assert.ok(Math.abs(now.declination - 5.275) < 0.01 && /WMM/.test(now.source), JSON.stringify(now));
  assert.ok(Math.abs(old.declination + 3.9065) < 0.01 && /IGRF/.test(old.source), JSON.stringify(old));
  for (const query of ['', 'lat=91&lon=0', 'lat=0&lon=-181', 'lat=north&lon=0']) assert.equal((await ask(query)).status, 400, query);
});
