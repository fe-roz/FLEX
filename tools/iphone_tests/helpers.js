// Shared by the iPhone tests: building zips, serving the app, and an iPhone-sized WebKit.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const WORK = path.join(__dirname, 'work');
const MAP_ZIPS = { small: path.join(WORK, 'FLEX-Cave-Ridge.zip'), tiled: path.join(WORK, 'FLEX-Tiled-Ridge.zip') };
const PLACE = { latitude: 45.1234, longitude: -100.5678, accuracy: 5 };   // where the made-up maps are
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const tempFolder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'flex-iphone-'));

/** Zip bytes from { name: content }. */
function makeZip(files, { stored = false, comment = '' } = {}) {
  const locals = [], directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content), packed = stored ? data : zlib.deflateRawSync(data), nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    directory.push(entry, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directoryBytes = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, directoryBytes, end, Buffer.from(comment)]);
}

function buildApp(out) {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build_iphone_app.js'), out]);
  return out;
}

/** Serves a folder under /flex/, as GitHub Pages would. stop() cuts it off, like losing signal. */
async function serve(folder, port = 0) {
  const server = http.createServer((request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname.replace(/^\/flex\//, '') || 'index.html';
    const file = path.join(folder, name);
    if (!fs.existsSync(file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(port, resolve));
  const usedPort = server.address().port;
  return {
    port: usedPort,
    url: `http://localhost:${usedPort}/flex/`,
    stop: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); },
  };
}

/** Accepts connections on a port and never answers, like a Mac that is asleep or out of wifi range. */
async function serveSilence(port) {
  const sockets = new Set();
  const server = net.createServer(socket => { sockets.add(socket); socket.on('error', () => {}); });
  await new Promise(resolve => server.listen(port, resolve));
  return {
    stop: () => { sockets.forEach(socket => socket.destroy()); return new Promise(resolve => server.close(resolve)); },
  };
}

/** An iPhone-like WebKit whose storage lives in `profile`, so it can be closed and reopened. */
async function openPhone(profile) {
  const { webkit, devices } = require('playwright');
  const phone = await webkit.launchPersistentContext(profile, {
    ...devices['iPhone 15'], permissions: ['geolocation'], geolocation: PLACE,
  });
  phone.setDefaultTimeout(20000);
  return phone;
}

const waitForStatus = (page, text) =>
  page.waitForFunction(wanted => document.getElementById('status').textContent.includes(wanted), text);

async function openApp(phone, url) {
  const page = await phone.newPage();
  await page.goto(url);
  await waitForStatus(page, 'Ready');
  return page;
}

/** Imports a zip (a path, or bytes) and waits for the outcome message. */
async function importZip(page, zip, outcome = 'ready to use offline') {
  // The last import's message goes first: "Import failed" from that one would end the wait before this one is done.
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.setInputFiles('#zip', Buffer.isBuffer(zip) ? { name: 'map.zip', mimeType: 'application/zip', buffer: zip } : zip);
  await waitForStatus(page, outcome);
}

module.exports = { ROOT, MAP_ZIPS, PLACE, tempFolder, makeZip, buildApp, serve, serveSilence, openPhone, openApp, importZip, waitForStatus };
