// Builds the iPhone app: a folder of static files to put on any https host.
//
//   node tools/build_iphone_app.js [output folder]     (default: iphone/dist)
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'iphone', 'dist'));
const APP_FILES = ['index.html', 'app.js', 'zip.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];

const libs = fs.readdirSync(path.join(ROOT, 'viewer_build', 'libs')).map(name => 'libs/' + name);
const sources = [
  ...APP_FILES.map(name => [name, path.join(ROOT, 'iphone', name)]),
  ...['viewer.html', ...libs].map(name => [name, path.join(ROOT, 'viewer_build', name)]),
];

const serviceWorker = fs.readFileSync(path.join(ROOT, 'iphone', 'sw.js'), 'utf8');
const hash = crypto.createHash('sha256').update(serviceWorker);
for (const [name, source] of sources) {
  const content = fs.readFileSync(source);
  hash.update(name).update(content);
  fs.mkdirSync(path.dirname(path.join(OUT, name)), { recursive: true });
  fs.writeFileSync(path.join(OUT, name), content);
}

// The build id changes with any file, which is how phones notice an update.
const build = hash.digest('hex').slice(0, 12);
const cached = ['./', ...sources.map(([name]) => name)];
fs.writeFileSync(path.join(OUT, 'sw.js'), serviceWorker
  .replace('__BUILD__', build)
  .replace('__APP_FILES__', JSON.stringify(cached)));
console.log(`Built ${OUT} (${build})`);
