// iphone/zip.js: reading files out of a zip, and refusing broken ones.
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const { ROOT, MAP_ZIPS, makeZip } = require('./helpers');

const source = fs.readFileSync(path.join(ROOT, 'iphone', 'zip.js'), 'utf8');
const { listZip, readZipEntry } = new Function(source + '\nreturn { listZip, readZipEntry };')();
const FILES = { 'caves.json': '{"a":1}', 'höhle.txt': 'cave '.repeat(5000), 'empty.txt': '' };

async function readAll(zipBytes) {
  const file = new Blob([zipBytes]), result = {};
  for (const [name, entry] of await listZip(file)) result[name] = await (await readZipEntry(file, entry)).text();
  return result;
}

test('reads compressed files', async () => assert.deepEqual(await readAll(makeZip(FILES)), FILES));
test('reads stored files', async () => assert.deepEqual(await readAll(makeZip(FILES, { stored: true })), FILES));
test('reads a zip that ends in a comment', async () =>
  assert.deepEqual(await readAll(makeZip(FILES, { comment: 'made by hand' })), FILES));

test('reads every file of a zip written by the exporter', async () => {
  const files = await readAll(fs.readFileSync(MAP_ZIPS.small));
  assert.equal(JSON.parse(files['caves.json']).meta.name, 'Cave Ridge');
  assert.ok(files['terrain.glb'].startsWith('glTF'));
});

test('refuses a file that is not a zip', () => assert.rejects(listZip(new Blob(['hello'])), /not a zip/));
test('refuses an empty file', () => assert.rejects(listZip(new Blob([])), /not a zip/));
test('refuses a download that was cut short', () =>
  assert.rejects(listZip(new Blob([makeZip(FILES).subarray(0, 60)])), /not a zip/));

test('refuses a damaged file list', async () => {
  const zip = makeZip(FILES);
  zip.writeUInt32LE(0, zip.readUInt32LE(zip.length - 6));
  await assert.rejects(listZip(new Blob([zip])), /damaged/);
});

test('refuses a file whose size is wrong', async () => {
  const zip = makeZip(FILES), directory = zip.readUInt32LE(zip.length - 6);
  zip.writeUInt32LE(999, directory + 24);
  await assert.rejects(readAll(zip), /damaged or incomplete/);
});

test('refuses compression it cannot read', async () => {
  const zip = makeZip(FILES), directory = zip.readUInt32LE(zip.length - 6);
  zip.writeUInt16LE(12, directory + 10);
  await assert.rejects(readAll(zip), /compression type/);
});

test('refuses a zip over 4 GB', async () => {
  const zip = makeZip(FILES);
  zip.writeUInt32LE(0xffffffff, zip.length - 6);
  await assert.rejects(listZip(new Blob([zip])), /4 GB/);
});
