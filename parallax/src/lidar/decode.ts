// Decode worker: fetches one octree node and unpacks EVERY point in it with every field. Nothing is skipped or thinned.
import { Las } from 'copc';
import { createLazPerf } from 'laz-perf';
import wasm from 'laz-perf/lib/laz-perf.wasm';
import type { Job } from './source';

let lp: any;
const ready = createLazPerf({ wasmBinary: wasm } as any).then((m: any) => { lp = m; });

// Chrome opens 6 connections per host name. The public USGS bucket answers to three names, so reads are spread over them.
const B = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/', HOSTS = [B, 'https://s3.us-west-2.amazonaws.com/usgs-lidar-public/', 'https://usgs-lidar-public.s3.us-west-2.amazonaws.com/'];
const spread = (u: string) => { if (!u.startsWith(B)) return u; let h = 0; for (let i = B.length; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) >>> 0; return HOSTS[h % 3] + u.slice(B.length); };

async function bytes(j: Job) {
  if (j.blob) return new Uint8Array(await j.blob.arrayBuffer());
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(k ? j.url! : spread(j.url!), j.kind === 'copc' ? { headers: { Range: `bytes=${j.begin}-${j.end! - 1}` } } : undefined);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) { if (k >= 3) throw e; await new Promise(r => setTimeout(r, 400 * 2 ** k)); }
  }
}

/** Points per square metre of the surfaces in this node. Measured, not read off the tree, because COPC and EPT cut their trees differently. */
export function density(pos: Float32Array, n: number, size: number) {
  if (!n) return 0;
  for (let g = 32; ; g >>= 1) {
    const k = g / size, seen = new Uint8Array(g * g * g); let occ = 0; const at = (v: number) => Math.min(g - 1, Math.max(0, v * k | 0));
    for (let i = 0; i < n * 3; i += 3) { const c = (at(pos[i]) * g + at(pos[i + 1])) * g + at(pos[i + 2]); if (!seen[c]) { seen[c] = 1; occ++; } }
    if (n / occ >= 6 || g === 1) return n / (occ * (size / g) ** 2);
  }
}

export async function decode(j: Job) {
  await ready;
  const buf = await bytes(j);
  let n: number, fmt: number, len: number, sc: number[], of: number[], dec: any;
  const ptr = lp._malloc(buf.byteLength);
  lp.HEAPU8.set(buf, ptr);
  if (j.kind === 'ept') {
    const h: any = Las.Header.parse(buf);
    n = h.pointCount; fmt = h.pointDataRecordFormat; len = h.pointDataRecordLength; sc = h.scale; of = h.offset;
    dec = new lp.LASZip(); dec.open(ptr, buf.byteLength);
  } else {
    n = j.count; fmt = j.format!; len = j.reclen!; sc = j.scale!; of = j.offset!;
    dec = new lp.ChunkDecoder(); dec.open(fmt, len, ptr);
  }
  const rec = lp._malloc(len), f = j.frame, m = j.min;
  const pos = new Float32Array(n * 3), cls = new Uint8Array(n), ret = new Uint8Array(n), inten = new Uint16Array(n), psid = new Uint16Array(n), gps = new Float64Array(n), flags = new Uint8Array(n);
  const ext = fmt >= 6, hasT = ext || fmt === 1 || fmt >= 3, tAt = ext ? 22 : 20;
  try {
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      dec.getPoint(rec);
      const U = lp.HEAPU8, H = new DataView(U.buffer, rec, len);
      pos[k] = (H.getInt32(0, true) * sc[0] + of[0] - f.x0) * f.kx - m[0];
      pos[k + 1] = (H.getInt32(4, true) * sc[1] + of[1] - f.y0) * f.ky - m[1];
      pos[k + 2] = (H.getInt32(8, true) * sc[2] + of[2]) * f.kz - m[2];
      inten[i] = H.getUint16(12, true);
      const b = U[rec + 14];
      if (ext) { ret[i] = b & 15 | (b >> 4) << 4; flags[i] = U[rec + 15] & 15; cls[i] = U[rec + 16]; psid[i] = H.getUint16(20, true); }
      else { ret[i] = b & 7 | (b >> 3 & 7) << 4; const c = U[rec + 15]; cls[i] = c & 31; flags[i] = c >> 5; psid[i] = H.getUint16(18, true); }
      if (hasT) gps[i] = H.getFloat64(tAt, true);
    }
  } finally { lp._free(ptr); lp._free(rec); dec.delete(); }
  return { n, own: density(pos, n, j.size), pos, cls, ret, inten, psid, gps, flags, bytes: buf.byteLength };
}

if (typeof WorkerGlobalScope !== 'undefined') (self as any).onmessage = async (e: MessageEvent) => {
  const { id, job } = e.data;
  try { const r = await decode(job); (self as any).postMessage({ id, r }, [r.pos.buffer, r.cls.buffer, r.ret.buffer, r.inten.buffer, r.psid.buffer, r.gps.buffer, r.flags.buffer]); }
  catch (err: any) { (self as any).postMessage({ id, err: String(err?.message || err) }); }
};
declare const WorkerGlobalScope: any;
