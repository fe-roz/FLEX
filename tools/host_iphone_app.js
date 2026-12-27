// Serves the iPhone app from this Mac to iPhones on the same wifi, over https.
// Setup steps: iphone/README.md.
//
//   node tools/host_iphone_app.js                      serve until Ctrl+C
//   node tools/host_iphone_app.js --new-certificate    replace the certificate first
//
// iPhones only allow offline storage on https pages they trust. The first run
// makes a certificate for this Mac's name, and each iPhone is told to trust it once.
'use strict';
const { execFileSync } = require('child_process');
const { X509Certificate } = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

const PORT = 8443;
const CERTIFICATE_FOLDER = path.join(os.homedir(), '.flex-iphone');   // outside the repo: it holds a private key
const DAYS_VALID = 800;                                               // iPhones refuse more than 825
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

const certificateFiles = folder => ({
  key: path.join(folder, 'mac.key'),
  certificate: path.join(folder, 'mac.crt'),
  forPhone: path.join(folder, 'FLEX-iPhone.crt'),
});

/**
 * Makes the Mac's certificate, and the one phones install to trust it.
 * The key that signs it is thrown away, so nobody can use a phone's trust to pose as another site.
 */
function makeCertificate(folder, host) {
  const files = certificateFiles(folder);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-certificate-'));
  const inWork = name => path.join(work, name);
  const openssl = (...args) => execFileSync('/usr/bin/openssl', args, { stdio: 'pipe' });
  // The two names must differ, or the Mac's certificate looks like it signed itself.
  const writeSettings = name => fs.writeFileSync(inWork('settings'), `
[req]
distinguished_name = subject
prompt = no
[subject]
CN = ${name}
[signer]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign
subjectKeyIdentifier = hash
[mac]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:${host}
`);
  try {
    writeSettings(`FLEX iPhone app on ${host}`);
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', DAYS_VALID, '-config', inWork('settings'),
      '-extensions', 'signer', '-keyout', inWork('signer.key'), '-out', inWork('signer.crt'));
    writeSettings(host);
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', inWork('settings'),
      '-keyout', inWork('mac.key'), '-out', inWork('mac.csr'));
    openssl('x509', '-req', '-sha256', '-days', DAYS_VALID, '-in', inWork('mac.csr'), '-CA', inWork('signer.crt'),
      '-CAkey', inWork('signer.key'), '-CAcreateserial', '-extfile', inWork('settings'), '-extensions', 'mac',
      '-out', inWork('mac.crt'));

    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.copyFileSync(inWork('mac.key'), files.key);
    fs.chmodSync(files.key, 0o600);
    fs.copyFileSync(inWork('mac.crt'), files.certificate);
    fs.copyFileSync(inWork('signer.crt'), files.forPhone);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Why the saved certificate cannot be used for this host, or null when it can. */
function certificateProblem(folder, host) {
  const certificate = new X509Certificate(fs.readFileSync(certificateFiles(folder).certificate));
  if (!certificate.checkHost(host)) {
    return `This Mac is now called ${host}, but its certificate is for ${certificate.subject.replace('CN=', '')}.\n` +
      'Phones keep their maps under the old name, so changing the name back is best\n' +
      '(System Settings > General > Sharing > Local hostname).';
  }
  if (new Date(certificate.validTo) < new Date()) return `The certificate ran out on ${certificate.validTo}.`;
  return null;
}

/** Builds the app and reads it into memory: { '/app.js': { type, content } }. Nothing else can be served. */
function loadApp() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-iphone-app-'));
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'build_iphone_app.js'), folder], { stdio: 'pipe' });
    const pages = {};
    for (const name of [...fs.readdirSync(folder), ...fs.readdirSync(path.join(folder, 'libs')).map(lib => 'libs/' + lib)]) {
      if (name === 'libs') continue;
      const type = TYPES[path.extname(name)] || 'application/octet-stream';
      pages['/' + name] = { type, content: fs.readFileSync(path.join(folder, name)) };
    }
    pages['/'] = pages['/index.html'];
    return pages;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Starts the https server; resolves once it is listening. */
function startServer(folder, port) {
  const files = certificateFiles(folder);
  const pages = new Map(Object.entries(loadApp()));
  const options = { key: fs.readFileSync(files.key), cert: fs.readFileSync(files.certificate) };
  const server = https.createServer(options, (request, response) => {
    const page = pages.get(request.url.split('?')[0]);
    if (!page) { response.writeHead(404).end('Not found'); return; }
    response.writeHead(200, { 'Content-Type': page.type, 'Cache-Control': 'no-cache' });
    response.end(page.content);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('This only runs on a Mac.');
  const host = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim().toLowerCase() + '.local';
  const files = certificateFiles(CERTIFICATE_FOLDER);

  if (process.argv.includes('--new-certificate') || !fs.existsSync(files.certificate)) {
    makeCertificate(CERTIFICATE_FOLDER, host);
    console.log('Made a new certificate. Every iPhone has to install it: see iphone/README.md.\n');
  }
  const problem = certificateProblem(CERTIFICATE_FOLDER, host);
  if (problem) throw new Error(problem + '\nTo make a new certificate, run this again with --new-certificate.');

  await startServer(CERTIFICATE_FOLDER, PORT);
  console.log(`FLEX Field is at      https://${host}:${PORT}/`);
  console.log(`Certificate to send   ${files.forPhone}`);
  console.log('\nOnly devices on this wifi can open it. Press Ctrl+C to stop.');
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Is this already running in another window?` : error.message);
    process.exit(1);
  });
}

module.exports = { DAYS_VALID, certificateFiles, makeCertificate, certificateProblem, startServer };
