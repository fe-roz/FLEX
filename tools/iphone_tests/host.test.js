// Hosting from a Mac: the certificate is one iPhones accept, and only the app is served.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const { test, before, after } = require('node:test');
const { tempFolder } = require('./helpers');
const { certificateFiles, makeCertificate, certificateProblem, startServer } = require('../host_iphone_app');

const HOST = 'test-mac.local';
const folder = tempFolder();
const files = certificateFiles(folder);
let server;

/** A request that trusts only the certificate phones install, as an iPhone would. */
function get(path, host = HOST) {
  return new Promise((resolve, reject) => {
    const options = { host: 'localhost', port: server.address().port, path, servername: host, ca: fs.readFileSync(files.forPhone) };
    https.get(options, response => {
      const parts = [];
      response.on('data', part => parts.push(part));
      response.on('end', () => resolve({ status: response.statusCode, type: response.headers['content-type'], body: Buffer.concat(parts).toString() }));
    }).on('error', reject);
  });
}

before(async () => {
  makeCertificate(folder, HOST);
  server = await startServer(folder, 0);
});
after(() => { server.closeAllConnections(); server.close(); });

test('Apple\'s own check accepts the certificate, for this Mac only', { skip: process.platform !== 'darwin' }, () => {
  const check = host => execFileSync('/usr/bin/security',
    ['verify-cert', '-c', files.certificate, '-r', files.forPhone, '-p', 'ssl', '-s', host], { stdio: 'pipe' });
  check(HOST);
  assert.throws(() => check('example.com'));
});

test('the certificate lasts no longer than iPhones allow', () => {
  const { validFrom, validTo } = new X509Certificate(fs.readFileSync(files.certificate));
  assert.ok((new Date(validTo) - new Date(validFrom)) / 86400000 <= 825);
});

test('the signing key is gone and the Mac\'s key is private', () => {
  assert.deepEqual(fs.readdirSync(folder).sort(), ['FLEX-iPhone.crt', 'mac.crt', 'mac.key']);
  assert.equal(fs.statSync(files.key).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(files.forPhone, 'utf8').includes('PRIVATE KEY'));
});

test('every file the app keeps offline is served', async () => {
  const worker = await get('/sw.js');
  assert.match(worker.type, /javascript/);
  const appFiles = JSON.parse(/const APP_FILES = (\[.*\]);/.exec(worker.body)[1]);
  assert.ok(appFiles.length > 6);
  for (const file of appFiles) assert.equal((await get('/' + file.replace('./', ''))).status, 200, file);
});

test('nothing outside the app is served', async () => {
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/mac.key', '/libs', '/libs/../../server.js', '/constructor']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test('a phone refuses the certificate under another name', async () => {
  await assert.rejects(get('/', 'example.com'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
});

test('a renamed Mac is told what to do', () => {
  assert.equal(certificateProblem(folder, HOST), null);
  assert.match(certificateProblem(folder, 'new-name.local'), /now called new-name\.local, but its certificate is for test-mac\.local/);
});
