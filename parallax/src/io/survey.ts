// Compass plot files (.plt) and Compass data files (.dat) into a cave: stations with their place on the Earth, shots, surveys, leads.
import proj4 from 'proj4';
export type Station = { name: string; lon: number; lat: number; h: number; lrud: number[] | null; survey: number; surface?: boolean };
export type Cave = { stations: Station[]; legs: [number, number, number, boolean][]; surveys: { code: string; desc: string; date: string }[]; leads: any[]; note?: string; move?: number[]; plan?: { e: number; n: number }[] };
export type Place = { zone?: number; south?: boolean; anchor?: { station?: string; lon: number; lat: number; h: number } };
const FT = .3048;
const day = (m: RegExpMatchArray | null) => m ? `${m[3].length === 2 ? '19' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
type Raw = { name: string; e: number; n: number; v: number; lrud: number[] | null; survey: number; surface: boolean };

export function readPlt(text: string, place?: Place): Cave {
  const st: Raw[] = [], at = new Map<string, number>(), legs: Cave['legs'] = [], surveys: Cave['surveys'] = [], leads: any[] = []; let sv = -1, last = -1, zone = 0, south = false, datum = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\x1a/g, '').trimEnd(), c = line[0], rest = line.slice(1).trim(); if (!c) continue;
    if (line.startsWith(';LEAD\t')) { const p = line.split('\t'); try { const o = JSON.parse(p.slice(2).join('\t')); leads.push({ station: p[1], text: o.d || '', done: !!o.done }); } catch { /* not a lead after all */ } continue; }
    if (c === 'N') { const code = rest.split(/\s+/)[0] || rest, after = rest.slice(code.length), d = after.match(/\sC(.*)$/); surveys.push({ code, desc: d ? d[1].trim() : '', date: day(after.match(/\bD\s+(\d{1,2})\s+(\d{1,2})\s+(\d{2,4})\b/)) }); sv = surveys.length - 1; last = -1; }
    else if (c === 'G') { const z = parseInt(rest, 10); if (z) { zone = Math.abs(z); south = z < 0; } } else if (c === 'O') datum = rest;
    else if (c === 'M' || c === 'D' || c === 'd') {
      const t = rest.replace(/"[^"]*"$/, '').trim().split(/\s+/), [n, e, v] = t.map(Number); if (![n, e, v].every(isFinite)) continue; let name = '', lrud: number[] | null = null, surface = false;
      for (let i = 3; i < t.length; i++) { const k = t[i]; if (k.length > 1 && k[0] === 'S') name = k.slice(1); else if (k === 'P') { const [l, u, d, r] = t.slice(i + 1, i + 5).map(Number); lrud = [l, u, d, r].map(x => x > 0 && x < 990 ? x * FT : 0); i += 4; } else if (k === 'I') i++; else if (k[0] === 'F' && k.includes('S')) surface = true; }
      const key = `${name}|${n.toFixed(2)}|${e.toFixed(2)}|${v.toFixed(2)}`; let i = at.get(key); if (i === undefined) { i = st.length; at.set(key, i); st.push({ name, e: e * FT, n: n * FT, v: v * FT, lrud, survey: Math.max(0, sv), surface }); } else if (lrud && !st[i].lrud) st[i].lrud = lrud;
      if (c === 'D' && last >= 0 && last !== i) { legs.push([last, i, Math.max(0, sv), surface]); if (!surface) { st[i].surface = false; st[last].surface = false; } } last = i;
    }
  }
  if (!surveys.length) surveys.push({ code: '', desc: '', date: '' }); if (!st.length) throw new Error('no stations in this file'); return seat({ st, legs, surveys, leads }, { zone: place?.zone || zone || undefined, south: place?.south ?? south, anchor: place?.anchor }, datum);
}
function seat(c: { st: Raw[]; legs: Cave['legs']; surveys: Cave['surveys']; leads: any[] }, p: Place, datum: string): Cave {
  let put: (r: Raw) => [number, number, number], note = '';
  if (p.anchor) { const a = p.anchor, o = c.st.find(s => s.name === a.station) || c.st[0], k = 111320, cs = Math.cos(a.lat * Math.PI / 180); put = r => [a.lon + (r.e - o.e) / (k * cs), a.lat + (r.n - o.n) / k, a.h + r.v - o.v]; }
  else if (p.zone) { const old = /1927|NAD ?27/i.test(datum), def = `+proj=utm +zone=${p.zone}${p.south ? ' +south' : ''} ${old ? '+ellps=clrk66 +towgs84=-8,160,176' : '+datum=WGS84'} +units=m +no_defs`; if (old) note = 'The file is in the old NAD27 datum, moved here by the simple rule (good to about 5 to 10 m).'; const q = proj4(def); put = r => { const [x, y] = q.inverse([r.e, r.n]); return [x, y, r.v]; }; }
  else throw new Error('NEEDS PLACE');
  return { stations: c.st.map(r => { const [lon, lat, h] = put(r); return { name: r.name, lon, lat, h, lrud: r.lrud, survey: r.survey, surface: r.surface }; }), legs: c.legs, surveys: c.surveys, leads: c.leads, note };
}
/** A Compass .dat holds shots, not places: they are strung together from the first station, loops left unclosed. */
export function readDat(text: string, place?: Place): Cave {
  const st: Raw[] = [], at = new Map<string, number>(), legs: Cave['legs'] = [], surveys: Cave['surveys'] = [], shots: { a: string; b: string; d: number[]; lrud: number[]; sv: number }[] = [];
  for (const part of text.split('\f')) {
    const L = part.replace(/\x1a/g, '').split(/\r?\n/).filter((l, i, a) => l.trim() || i < a.length - 1); const n = L.findIndex(l => /^SURVEY NAME:/i.test(l.trim())); if (n < 0) continue; const get = (re: RegExp) => part.match(re), code = L[n].split(':')[1].trim(), decl = parseFloat(get(/DECLINATION:\s*([-\d.]+)/i)?.[1] || '0') || 0; surveys.push({ code, desc: get(/COMMENT:(.*)/i)?.[1].trim() || '', date: day(get(/SURVEY DATE:\s*(\d{1,2})\s+(\d{1,2})\s+(\d{2,4})/i)) }); const sv = surveys.length - 1, h = L.findIndex(l => /^\s*FROM\s+TO\s/i.test(l));
    for (const l of L.slice(h + 1)) { const t = l.trim().split(/\s+/); if (t.length < 9) continue; const [len, az, inc, l_, u, d, r] = t.slice(2, 9).map(Number); if (!(len >= 0) || /#\|[A-Z]*[LX]/.test(l)) continue; const A = ((az > -900 ? az : 0) + decl) * Math.PI / 180, I = (Math.abs(inc) <= 90 ? inc : 0) * Math.PI / 180, m = len * FT, w = [l_, u, d, r].map(x => x > 0 && x < 990 ? x * FT : 0); shots.push({ a: t[0], b: t[1], d: [m * Math.cos(I) * Math.sin(A), m * Math.cos(I) * Math.cos(A), m * Math.sin(I)], lrud: w, sv }); }
  }
  if (!shots.length) throw new Error('no shots in this file'); const add = (name: string, e: number, n: number, v: number, survey: number) => { at.set(name, st.length); st.push({ name, e, n, v, lrud: null, survey, surface: false }); return st.length - 1; }; add(shots[0].a, 0, 0, 0, 0); let left = shots, lost = 0;
  while (left.length) { const next: typeof shots = []; for (const s of left) { const a = at.get(s.a), b = at.get(s.b); if (a === undefined && b === undefined) { next.push(s); continue; } const i = a ?? add(s.a, st[b!].e - s.d[0], st[b!].n - s.d[1], st[b!].v - s.d[2], s.sv), j = b ?? at.get(s.b) ?? add(s.b, st[i].e + s.d[0], st[i].n + s.d[1], st[i].v + s.d[2], s.sv); st[i].lrud ||= s.lrud; legs.push([i, j, s.sv, false]); } if (next.length === left.length) { lost = next.length; break; } left = next; }
  if (!place?.anchor) throw new Error('NEEDS PLACE'); const c = seat({ st, legs, surveys, leads: [] }, place, ''); c.note = `Strung together from the shots, loops not closed.${lost ? ` ${lost} shots are not joined to the rest and are left out.` : ''}`; return c;
}
export function facts(c: Cave) { let len = 0, lo = 1e9, hi = -1e9; const k = 111320; for (const [a, b, , s] of c.legs) { if (s) continue; const p = c.stations[a], q = c.stations[b]; len += Math.hypot((p.lon - q.lon) * k * Math.cos(p.lat * Math.PI / 180), (p.lat - q.lat) * k, p.h - q.h); } for (const s of c.stations) if (!s.surface) { lo = Math.min(lo, s.h); hi = Math.max(hi, s.h); } return { len, deep: hi - lo, stations: c.stations.length, surveys: c.surveys.length }; }
