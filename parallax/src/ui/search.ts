// G: one search over functions, your own things and places. Nothing leaves this computer while you type; looking a name up
// online only happens when you choose that row.
import type { Ctx } from '../app';
import { commands } from '../core/commands';
import { Item, KINDS, Store } from '../core/model';
export function startSearch(c: Ctx, store: Store, go: (i: Item) => void, pick: (i: Item) => void) {
  const { $, esc } = c, box = $('search'), q = $('q'); let rows: (() => void)[] = [], at = 0;
  const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean), fits = (t: string, w: string[]) => { const l = t.toLowerCase(); return w.every(x => l.includes(x)); };
  function draw(places?: any[]) {
    const s = q.value.trim(), w = words(s); rows = []; at = 0; const row = (name: string, small: string, f: () => void) => { rows.push(f); return `<button data-i="${rows.length - 1}" class="${rows.length === 1 ? 'on' : ''}">${esc(name)}${small ? ` <small>${esc(small)}</small>` : ''}</button>`; };
    const f = [...commands.values()].filter(k => k.id !== 'search' && fits(k.name + ' ' + k.group, w)).slice(0, 14).map(k => row(k.name, k.key || '', k.run)).join(''), m = !w.length ? '' : store.list().filter(i => fits(i.name + ' ' + i.folder + ' ' + (i.note || ''), w)).slice(0, 30).map(i => row(i.name, KINDS[i.kind].one, () => { pick(i); go(i); })).join('');
    const st = w.length ? store.list('cave').flatMap(i => i.data.stations.filter((x: any) => x.name.toLowerCase() === s.toLowerCase()).slice(0, 3).map((x: any) => row(`Station ${x.name}`, i.name, () => go(store.make('point', { pts: [[x.lon, x.lat, x.h]] })))) ).join('') : '';
    const n = s.replace(/[°,;]/g, ' ').match(/^(-?\d+(?:\.\d+)?)\s*([NS])?\s+(-?\d+(?:\.\d+)?)\s*([EW])?$/i); let map = ''; if (n) { let la = +n[1], lo = +n[3]; if (/s/i.test(n[2] || '')) la = -Math.abs(la); if (/w/i.test(n[4] || '')) lo = -Math.abs(lo); if (Math.abs(la) <= 90 && Math.abs(lo) <= 180) map += row(`Go to ${la}, ${lo}`, '', () => c.flyTo(lo, la)); }
    if (places) map += places.length ? places.map(p => row(p.display_name, '', () => c.flyTo(+p.lon, +p.lat))).join('') : '<small style="padding:0 8px">Nothing found.</small>'; else if (w.length && !n) map += row(`Search places online for “${s}”`, 'sends these words to OpenStreetMap', online);
    $('hits').innerHTML = `<div><h4>Functions</h4>${f}</div><div><h4>Your things</h4>${m}${st}</div><div><h4>Map</h4>${map}</div>`;
  }
  async function online() { box.hidden = false; try { const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=' + encodeURIComponent(q.value.trim())); draw(await r.json()); } catch { c.toast('The online search did not answer.'); } }
  const run = (i: number) => { const f = rows[i]; if (!f) return; if (f !== online) box.hidden = true; q.blur(); f(); };
  q.oninput = () => draw(); q.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); run(at); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % Math.max(1, rows.length); for (const b of $('hits').querySelectorAll('button')) { b.classList.toggle('on', +b.dataset.i === at); if (+b.dataset.i === at) b.scrollIntoView({ block: 'nearest' }); } } else if (e.key === 'Escape') { box.hidden = true; q.blur(); } };
  $('hits').onclick = (e: any) => { const b = e.target.closest('button'); if (b) run(+b.dataset.i); }; addEventListener('pointerdown', e => { if (!box.hidden && !(e.target as HTMLElement).closest('#search')) box.hidden = true; });
  return () => { box.hidden = false; q.value = ''; draw(); q.focus(); };
}
