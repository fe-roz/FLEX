// The one structure every feature uses. A point, a track, a cave and a map layer are all an Item: the same id, name, folder,
// on/off switch and style, kept in one Store with one undo. A new kind of thing needs a drawer (view/features.ts), and
// lists, saving, undo, search, selecting and export work for it at once.

/** Longitude, latitude, height above sea level in metres. Height null: lies on the ground. */
export type P3 = [number, number, number | null];
export type Kind = 'point' | 'track' | 'area' | 'polygon' | 'cave' | 'shape' | 'map' | 'picture' | 'doc';
export type Style = { color?: string; width?: number; opacity?: number };
export type Item = {
  id: string; kind: Kind; name: string; on: boolean; folder: string; made: string;
  /** Where it came from: '' made here, otherwise the opened project or file. */ from: string;
  style: Style; note?: string; pts?: P3[]; data?: any;
};
export const KINDS: Record<Kind, { one: string; many: string; pane: string }> = {
  point: { one: 'Point', many: 'Points', pane: 'surface' }, track: { one: 'Track', many: 'Tracks', pane: 'surface' }, area: { one: 'Area', many: 'Areas', pane: 'surface' },
  polygon: { one: 'Underground polygon', many: 'Underground polygons', pane: 'caves' }, cave: { one: 'Cave', many: 'Caves', pane: 'caves' }, shape: { one: '3D shape', many: '3D shapes', pane: 'caves' },
  map: { one: 'Map', many: 'Maps', pane: 'map' }, picture: { one: 'Picture on the map', many: 'Pictures on the map', pane: 'map' },
  doc: { one: 'Document', many: 'Documents', pane: 'project' },
};
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

type Change = { label: string; before: [string, Item | null][]; after: [string, Item | null][] };
export class Store {
  items = new Map<string, Item>(); picked: string | null = null; private past: Change[] = []; private future: Change[] = []; private subs: ((ids: Set<string> | null) => void)[] = []; private saver: any; private db: Promise<IDBDatabase | null>;
  constructor() {
    this.db = new Promise(r => { try { const q = indexedDB.open('parallax', 1); q.onupgradeneeded = () => q.result.createObjectStore('items', { keyPath: 'id' }); q.onsuccess = () => r(q.result); q.onerror = () => r(null); } catch { r(null); } });
  }
  /** Called after every change, with what changed (null: everything). */
  on(f: (ids: Set<string> | null) => void) { this.subs.push(f); }
  private tell(ids: Set<string> | null) { for (const f of this.subs) f(ids); }
  get(id: string | null) { return id ? this.items.get(id) || null : null; }
  list(kind?: Kind) { const L = [...this.items.values()]; return kind ? L.filter(i => i.kind === kind) : L; }
  pick(id: string | null) { const old = this.picked; if (old === id) return; this.picked = id; this.tell(new Set([old, id].filter(Boolean) as string[])); }

  make(kind: Kind, o: Partial<Item>): Item { return { id: uid(), kind, name: KINDS[kind].one, on: true, folder: '', made: new Date().toISOString(), from: '', style: {}, ...o }; }
  /** One change, one step of undo. null removes. */
  put(label: string, change: (Item | { id: string; gone: true })[], undoable = true) {
    const before: Change['before'] = [], after: Change['after'] = [];
    for (const c of change) { const was = this.items.get(c.id) || null, now = 'gone' in c ? null : c; before.push([c.id, was]); after.push([c.id, now]); }
    if (undoable) { this.past.push({ label, before, after }); if (this.past.length > 200) this.past.shift(); this.future = []; }
    this.apply(after);
  }
  add(label: string, ...items: Item[]) { this.put(label, items); return items[0]; }
  /** Changes fields of one item. Merging: dragging a slider makes one undo step, not a hundred. */
  edit(id: string, o: Partial<Item>, label = 'Edit') {
    const i = this.items.get(id); if (!i) return; const next = { ...i, ...o, style: { ...i.style, ...(o.style || {}) } }, last = this.past[this.past.length - 1];
    if (last && last.label === label && last.after.length === 1 && last.after[0][0] === id && last.after[0][1] === i && !this.future.length && Date.now() - this.lastEdit < 1500) { last.after[0][1] = next; this.apply(last.after); } else this.put(label, [next]);
    this.lastEdit = Date.now();
  }
  private lastEdit = 0;
  remove(ids: string[], label = 'Delete') { this.put(label, ids.filter(i => this.items.has(i)).map(id => ({ id, gone: true as const }))); }
  private apply(c: Change['after']) { const ids = new Set<string>(); for (const [id, i] of c) { if (i) this.items.set(id, i); else { this.items.delete(id); if (this.picked === id) this.picked = null; } ids.add(id); } this.write(c); this.tell(ids); }
  undo() { const c = this.past.pop(); if (!c) return null; this.future.push(c); this.apply(c.before); return c.label; }
  redo() { const c = this.future.pop(); if (!c) return null; this.past.push(c); this.apply(c.after); return c.label; }

  // Kept in this browser only. An opened project is a copy: nothing is ever written back to its folder.
  private late = new Map<string, Item | null>();
  private write(c: Change['after']) { for (const [id, i] of c) this.late.set(id, i); clearTimeout(this.saver); this.saver = setTimeout(() => this.flush(), 400); }
  async flush() { const db = await this.db; if (!db || !this.late.size) return; const t = db.transaction('items', 'readwrite'), s = t.objectStore('items'); for (const [id, i] of this.late) { if (i) s.put(i); else s.delete(id); } this.late.clear(); }
  async load() { const db = await this.db; if (!db) return; const all: Item[] = await new Promise(r => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); }); for (const i of all) this.items.set(i.id, i); this.tell(null); }
}
