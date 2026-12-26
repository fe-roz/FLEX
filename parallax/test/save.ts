// Saves every point of a small area to a flat file for quick experiments: bin.ts <dataset> <lon> <lat> <half> <out>
import { Source, Node } from '../src/lidar/source'; import { decode } from '../src/lidar/decode'; import { writeFileSync } from 'fs';
const [name, lon, lat, half, out] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5], process.argv[6]];
const s = await Source.ept(`https://s3-us-west-2.amazonaws.com/usgs-lidar-public/${name}/ept.json`, null, [lon, lat]);
const want: Node[] = []; const go = async (n: Node) => { if (n.pageState === 0) await s.expand(n);
  if (n.min[0] > half || n.min[1] > half || n.min[0] + n.size[0] < -half || n.min[1] + n.size[1] < -half) return; if (n.count) want.push(n); for (const c of n.children) if (c) await go(c); };
await go(s.root); let N = 0; const parts: any[] = []; let i = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: 12 }, async () => { while (i < want.length) { const n = want[i++], r = await decode(s.job(n)); parts.push([n, r]); N += r.n; } }));
const F = new Float64Array(N * 9); let k = 0; for (const [n, r] of parts) for (let j = 0; j < r.n; j++) { const x = r.pos[j * 3] + n.min[0], y = r.pos[j * 3 + 1] + n.min[1]; if (Math.abs(x) > half || Math.abs(y) > half) continue; F.set([x, y, r.pos[j * 3 + 2] + n.min[2], r.cls[j], r.ret[j] & 15, r.ret[j] >> 4, r.psid[j], r.gps[j], r.inten[j]], k); k += 9; }
writeFileSync(out, Buffer.from(F.buffer, 0, k * 8)); console.log('nodes', want.length, 'read', N, 'kept', k / 9, 's', (Date.now() - t0) / 1e3);
