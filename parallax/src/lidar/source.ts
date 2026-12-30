// Where points come from: a USGS Entwine cloud streamed live, an Entwine folder on this computer, or a COPC file (link
// or local file). All of them end up as the same octree in local metres, so the view cannot tell them apart.
import { Copc, Las } from 'copc';
import proj4 from 'proj4';

export type Node = {
  id: number; key: string; d: number; ix: number; iy: number; iz: number; count: number;
  parent: Node | null; children: (Node | null)[]; page?: any; pageState: 0 | 1 | 2;
  min: [number, number, number]; size: [number, number, number]; r: number;
  copc?: any;
};
export type Job = { kind: 'ept' | 'copc'; url?: string; blob?: Blob; begin?: number; end?: number; count: number; format?: number; reclen?: number; scale?: number[]; offset?: number[];
  frame: Frame; min: [number, number, number]; size: number };
export type Frame = { x0: number; y0: number; kx: number; ky: number; kz: number };

const A = 6378137, E2 = 0.00669437999014;

export class Source {
  name = ''; kind: 'ept' | 'copc' = 'ept'; root!: Node; frame!: Frame; span = 128; points = 0;
  nodes = new Map<string, Node>(); private nid = 1;
  private cube!: number[]; conf!: number[]; mercator = false; proj: any = null; wkt = '';
  private files: Map<string, File> | null = null; private base = ''; private query = ''; private copc: any; private getter: any; private blob: Blob | null = null; private copcUrl = '';

  static async ept(url: string, files: Map<string, File> | null, focus?: [number, number]) {
    const s = new Source(); s.kind = 'ept'; s.files = files;
    const q = url.indexOf('?'); s.query = q < 0 ? '' : url.slice(q); s.base = (q < 0 ? url : url.slice(0, q)).replace(/ept\.json$/, '');
    const m = await s.json('ept.json');
    if (m.dataType !== 'laszip') throw new Error(`This Entwine cloud stores its points as "${m.dataType}". The proof reads laszip only.`);
    s.name = s.base.replace(/\/$/, '').split('/').pop() || 'Entwine cloud';
    s.span = m.span || m.ticks || 128; s.points = m.points; s.cube = m.bounds; s.conf = m.boundsConforming || m.bounds;
    s.wkt = m.srs?.wkt || ''; s.mercator = String(m.srs?.horizontal) === '3857' || /Pseudo-Mercator/.test(s.wkt);
    s.setFrame(focus);
    s.root = s.make('0-0-0-0', null); s.root.pageState = 0; await s.expand(s.root);
    return s;
  }

  static async copcFile(from: string | File, focus?: [number, number]) {
    const s = new Source(); s.kind = 'copc';
    if (typeof from === 'string') { s.copcUrl = from; s.name = from.split('/').pop()!.split('?')[0]; } else { s.blob = from; s.name = from.name; }
    s.getter = async (b: number, e: number) => {
      if (s.blob) return new Uint8Array(await s.blob.slice(b, e).arrayBuffer());
      const r = await fetch(s.copcUrl, { headers: { Range: `bytes=${b}-${e - 1}` } });
      if (r.status !== 206) throw new Error('That server cannot send part of a file, so a COPC file cannot be streamed from it.');
      return new Uint8Array(await r.arrayBuffer());
    };
    const c = s.copc = await Copc.create(s.getter);
    s.cube = c.info.cube; s.conf = [...c.header.min, ...c.header.max]; s.points = c.header.pointCount; s.wkt = c.wkt || '';
    s.span = Math.round((s.cube[3] - s.cube[0]) / c.info.spacing);
    s.mercator = /Pseudo-Mercator/.test(s.wkt); s.setFrame(focus);
    s.root = s.make('0-0-0-0', null); s.root.page = c.info.rootHierarchyPage; await s.expand(s.root);
    return s;
  }

  private file(p: string) { return this.files!.get(p); }
  private async json(p: string) {
    if (this.files) { const f = this.file(p); if (!f) throw new Error(`${p} is missing from that folder`); return JSON.parse(await f.text()); }
    const r = await fetch(this.base + p + this.query); if (!r.ok) throw new Error(`${r.status} for ${p}`); return r.json();
  }

  /** Local frame in true metres, centred on the place being looked at. Web Mercator stretches the ground; this undoes it. */
  private setFrame(focus?: [number, number]) {
    const c = this.conf; let kx = 1, ky = 1, kz = 1, xy: [number, number] = [(c[0] + c[3]) / 2, (c[1] + c[4]) / 2];
    if (!this.mercator && this.wkt) {
      try { const w = this.wkt.startsWith('COMPD_CS') ? (this.wkt.match(/PROJCS\[.*?\](?=,VERT_CS)/s)?.[0] || this.wkt) : this.wkt; this.proj = proj4(w); } catch { this.proj = null; }
      const m = this.proj?.oProj?.to_meter; if (m) { kx = ky = m; }
      if (/VERT_CS\[.*?UNIT\["[^"]*(foot|feet|ft)[^"]*"/is.test(this.wkt)) kz = 0.3048006096;
    }
    if (focus) xy = this.fromLonLat(focus);
    if (this.mercator) {
      const lat = this.toLonLatRaw(xy[0], xy[1])[1] * Math.PI / 180, w = Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
      kx = Math.cos(lat) / w; ky = Math.cos(lat) * (1 - E2) / w ** 3;
    }
    this.frame = { x0: Math.round(xy[0]), y0: Math.round(xy[1]), kx, ky, kz };
  }
  fromLonLat([lon, lat]: [number, number]): [number, number] {
    if (this.mercator) return [lon * Math.PI / 180 * A, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * A];
    if (!this.proj) throw new Error('This cloud does not say which map projection it is in.');
    return this.proj.forward([lon, lat]) as [number, number];
  }
  private toLonLatRaw(x: number, y: number): [number, number] {
    if (this.mercator) return [x / A * 180 / Math.PI, (2 * Math.atan(Math.exp(y / A)) - Math.PI / 2) * 180 / Math.PI];
    return this.proj ? this.proj.inverse([x, y]) as [number, number] : [NaN, NaN];
  }
  localToLonLat(x: number, y: number) { const f = this.frame; return this.toLonLatRaw(x / f.kx + f.x0, y / f.ky + f.y0); }
  lonLatToLocal(p: [number, number]): [number, number] { const f = this.frame, [x, y] = this.fromLonLat(p); return [(x - f.x0) * f.kx, (y - f.y0) * f.ky]; }
  get rootSpacing() { return this.root.size[0] / this.span; }
  localBounds() { const f = this.frame, c = this.conf; return [(c[0] - f.x0) * f.kx, (c[1] - f.y0) * f.ky, c[2] * f.kz, (c[3] - f.x0) * f.kx, (c[4] - f.y0) * f.ky, c[5] * f.kz]; }

  private make(key: string, parent: Node | null): Node {
    const [d, ix, iy, iz] = key.split('-').map(Number), f = this.frame, c = this.cube, w = 2 ** -d;
    const sx = (c[3] - c[0]) * w, sy = (c[4] - c[1]) * w, sz = (c[5] - c[2]) * w;
    const min: [number, number, number] = [(c[0] + ix * sx - f.x0) * f.kx, (c[1] + iy * sy - f.y0) * f.ky, (c[2] + iz * sz) * f.kz];
    const size: [number, number, number] = [sx * f.kx, sy * f.ky, sz * f.kz];
    const n: Node = { id: this.nid++, key, d, ix, iy, iz, count: 0, parent, children: new Array(8).fill(null), pageState: 2, min, size, r: Math.hypot(...size) / 2 };
    this.nodes.set(key, n);
    if (parent) parent.children[(ix & 1) * 4 + (iy & 1) * 2 + (iz & 1)] = n;
    return n;
  }

  /** Reads the next page of the tree under a node. */
  async expand(n: Node) {
    if (n.pageState !== 0 && !(this.kind === 'copc' && n.page && n.pageState !== 1)) return;
    n.pageState = 1;
    try {
      const counts: [string, number, any][] = [], pages: [string, any][] = [];
      if (this.kind === 'ept') {
        const h = await this.json(`ept-hierarchy/${n.key}.json`);
        for (const k in h) h[k] === -1 ? pages.push([k, null]) : h[k] > 0 && counts.push([k, h[k], null]);
      } else {
        const h: any = await Copc.loadHierarchyPage(this.getter, n.page);
        for (const k in h.nodes) counts.push([k, h.nodes[k].pointCount, h.nodes[k]]);
        for (const k in h.pages) pages.push([k, h.pages[k]]);
      }
      const all = [...counts.map(c => ({ k: c[0], c: c[1], x: c[2], p: false, pg: null as any })), ...pages.map(p => ({ k: p[0], c: 0, x: null, p: true, pg: p[1] }))]
        .sort((a, b) => parseInt(a.k) - parseInt(b.k));
      for (const e of all) {
        let node = this.nodes.get(e.k);
        if (!node) {
          const [d, x, y, z] = e.k.split('-').map(Number), par = this.nodes.get(`${d - 1}-${x >> 1}-${y >> 1}-${z >> 1}`);
          if (!par) continue;
          node = this.make(e.k, par);
        }
        if (e.p) { node.pageState = 0; node.page = e.pg; } else { node.count = e.c; node.copc = e.x; if (node !== n) node.pageState = 2; }
      }
      n.pageState = 2; n.page = undefined;
    } catch (e) { n.pageState = 0; throw e; }
  }

  job(n: Node): Job {
    const base = { frame: this.frame, min: n.min, size: n.size[0], count: n.count };
    if (this.kind === 'ept') {
      const p = `ept-data/${n.key}.laz`;
      return this.files ? { kind: 'ept', blob: this.file(p), ...base } : { kind: 'ept', url: this.base + p + this.query, ...base };
    }
    const h = this.copc.header, b = n.copc.pointDataOffset, e = b + n.copc.pointDataLength;
    return { kind: 'copc', url: this.blob ? undefined : this.copcUrl, blob: this.blob ? this.blob.slice(b, e) : undefined, begin: b, end: e, format: h.pointDataRecordFormat, reclen: h.pointDataRecordLength, scale: h.scale, offset: h.offset, ...base };
  }
}
