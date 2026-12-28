// A copy of FLEX in a temp folder with its server running, for tests: nothing of yours in user_files is read or
// changed. Used by test_server.js and test_app_page.js.
'use strict';
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const NOT_NEEDED = /^(android|docs|iphone|tools)\//;

const START = `
  const settings = require('./settings.js');
  settings.server.port = 0;
  const http = require('http'), listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (...args) {
    this.once('listening', () => { settings.server.port = this.address().port; process.send(this.address().port); });
    return listen.apply(this, args);
  };
  require('./server.js');`;

/** { url, folder (FLEX's), outside (the folder it is in), running(), stop() } */
async function startFlexCopy() {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-copy-')), folder = path.join(outside, 'FLEX');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  for (const file of files.split('\n')) {
    if (!file || NOT_NEEDED.test(file) || !fs.existsSync(path.join(ROOT, file))) continue;
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(folder, file));
  }
  fs.copyFileSync(path.join(ROOT, 'Tokens.js.example'), path.join(folder, 'Tokens.js'));

  const env = { ...process.env, HOME: outside, USERPROFILE: outside, FLEX_ADB: 'off' };
  const server = spawn(process.execPath, ['-e', START], { cwd: folder, env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = '';
  server.stderr.on('data', data => { errors += data; });
  const port = await new Promise((resolve, reject) => {
    server.once('message', resolve);
    server.once('exit', () => reject(new Error('The server did not start.\n' + errors)));
  });
  return {
    url: `http://127.0.0.1:${port}`, port, folder, outside,
    running: () => server.exitCode === null && server.signalCode === null,
    stop() { server.kill(); fs.rmSync(outside, { recursive: true, force: true, maxRetries: 5 }); },
  };
}

module.exports = { ROOT, startFlexCopy };
