// Reads single files out of a zip without loading the whole zip into memory.
// FLEX exports can be hundreds of MB, which is more than iOS allows a page.
'use strict';

const END_RECORD = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const END_RECORD_SIZE = 22;
const DIRECTORY_ENTRY_SIZE = 46;
const LARGE_FIELD = 0x0001, IS_LARGE = 0xffffffff;   // a number too big for its place is in the entry's extra field instead
const LOCAL_HEADER_SIZE = 30;
const MAX_COMMENT_SIZE = 0xffff;
const STORED = 0, DEFLATED = 8;

async function viewOf(blob) { return new DataView(await blob.arrayBuffer()); }

/** The entry's packed size, size and offset. Python moves them to the extra field from 2 GB on. */
function numbersOf(directory, at, extraStart) {
  const numbers = { size: directory.getUint32(at + 24, true), packedSize: directory.getUint32(at + 20, true), offset: directory.getUint32(at + 42, true) };
  const large = Object.keys(numbers).filter(key => numbers[key] === IS_LARGE);     // stored in this order
  const extraEnd = extraStart + directory.getUint16(at + 30, true);
  for (let field = extraStart; large.length && field + 4 <= extraEnd; field += 4 + directory.getUint16(field + 2, true)) {
    if (directory.getUint16(field, true) !== LARGE_FIELD) continue;
    large.splice(0).forEach((key, i) => { numbers[key] = Number(directory.getBigUint64(field + 4 + 8 * i, true)); });
  }
  if (large.length) throw new Error('That zip is damaged.');
  return numbers;
}

/** Lists a zip's files as a Map: name → { method, packedSize, size, offset }. */
async function listZip(file) {
  const tailStart = Math.max(0, file.size - END_RECORD_SIZE - MAX_COMMENT_SIZE);
  const tail = await viewOf(file.slice(tailStart));
  let end = tail.byteLength - END_RECORD_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== END_RECORD) end--;
  if (end < 0) throw new Error('That file is not a zip, or it did not finish downloading.');

  const count = tail.getUint16(end + 10, true);
  const directorySize = tail.getUint32(end + 12, true);
  const directoryStart = tail.getUint32(end + 16, true);
  if (directoryStart === 0xffffffff) throw new Error('Zips over 4 GB are not supported.');

  const directory = await viewOf(file.slice(directoryStart, directoryStart + directorySize));
  const entries = new Map();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (directory.getUint32(at, true) !== DIRECTORY_ENTRY) throw new Error('That zip is damaged.');
    const nameLength = directory.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, at + DIRECTORY_ENTRY_SIZE, nameLength));
    entries.set(name, {
      method: directory.getUint16(at + 10, true),
      ...numbersOf(directory, at, at + DIRECTORY_ENTRY_SIZE + nameLength),
    });
    at += DIRECTORY_ENTRY_SIZE + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
  }
  return entries;
}

/** Unpacks one file from the zip into a Blob. */
async function readZipEntry(file, entry) {
  const header = await viewOf(file.slice(entry.offset, entry.offset + LOCAL_HEADER_SIZE));
  const start = entry.offset + LOCAL_HEADER_SIZE + header.getUint16(26, true) + header.getUint16(28, true);
  const packed = file.slice(start, start + entry.packedSize);

  let blob;
  if (entry.method === STORED) blob = packed;
  else if (entry.method === DEFLATED) {
    blob = await new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  } else throw new Error('That zip uses a compression type this app cannot read.');

  if (blob.size !== entry.size) throw new Error('That zip is damaged or incomplete.');
  return blob;
}
