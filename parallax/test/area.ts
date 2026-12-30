import { Source, Node } from '../src/lidar/source'; import { decode } from '../src/lidar/decode'; import { Brain } from '../src/lidar/brain';
const [name, lon, lat, half] = [process.argv[2], +process.argv[3], +process.argv[4], +(process.argv[5] || 150)];
const s = await Source.ept(`https://s3-us-west-2.amazonaws.com/usgs-lidar-public/${name}/ept.json`, null, lon ? [lon, lat] : undefined);
console.log(s.name, 'frame', s.frame.kx.toFixed(4), 'rootSp', s.rootSpacing.toFixed(1));
const want: Node[] = []; const go = async (n: Node) => { if (n.pageState === 0) await s.expand(n);
  if (n.min[0] > half || n.min[1] > half || n.min[0] + n.size[0] < -half || n.min[1] + n.size[1] < -half) return; if (n.count) want.push(n); for (const c of n.children) if (c) await go(c); };
await go(s.root); console.log('nodes', want.length, 'pts', want.reduce((a, n) => a + n.count, 0));
const b = new Brain(); let t = Date.now(), bytes = 0; const cls: any = {};
let i = 0; await Promise.all(Array.from({ length: 8 }, async () => { while (i < want.length) { const n = want[i++]; const r = await decode(s.job(n)); if (r.n !== n.count) console.log('COUNT MISMATCH', n.key, r.n, n.count); bytes += r.bytes; for (const c of r.cls) cls[c] = (cls[c] || 0) + 1;
  b.add({ id: n.id, ox: n.min[0], oy: n.min[1], oz: n.min[2], spacing: s.rootSpacing / 2 ** n.d, leaf: true, ...r } as any, n.size, false); } }));
console.log('decode+add s', (Date.now() - t) / 1e3, 'MB', bytes / 1e6, 'classes', cls, 'ground cells pts', b.ground.points);
for (let pass = 0; pass < 2; pass++) { t = Date.now(); for (const o of b.nodes.values()) b.scoreNode(o); console.log('score s', (Date.now() - t) / 1e3, 'cands', b.cx.length); }
const tab: any = {}; let kept = 0; const deep: any[] = [];
for (const o of b.nodes.values()) { for (let j = 0; j < o.n; j++) { const k = o.cls[j]; const e = tab[k] ||= { n: 0, terrain: 0, lead: 0, veg: 0, noise: 0, mixed: 0 }; e.n++; const q = [...o.s.subarray(j * 4, j * 4 + 4)], m = Math.max(...q); if (m < 140) e.mixed++; else e[['terrain', 'lead', 'veg', 'noise'][q.indexOf(m)]]++;
  const x = o.ox + o.pos[j * 3], y = o.oy + o.pos[j * 3 + 1]; if (q[1] > 150 && Math.abs(x) < half && Math.abs(y) < half) deep.push([x, y, o.oz + o.pos[j * 3 + 2], o.h[j] * .02, k]); } kept += b.keep(o).n; }
console.table(tab); console.log('kept always drawn', kept);
const g = new Map<string, any>(); for (const p of deep) { const k = Math.round(p[0] / 5) + ',' + Math.round(p[1] / 5); const e = g.get(k) || { n: 0, min: 0 }; e.n++; e.min = Math.min(e.min, p[3]); g.set(k, e); }
console.log('lead groups 5 m', g.size, [...g].sort((a, b) => b[1].n - a[1].n).slice(0, 12).map(e => e[0] + ':' + e[1].n + '/' + e[1].min.toFixed(1)).join('  '));
