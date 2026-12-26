// Documents beside the 3D view: scans and photos can be zoomed, moved and turned, PDFs use the browser's own reader.
import type { Item } from '../core/model';
export function reader($: (id: string) => any, moved: () => void) {
  let doc: Item | null = null, n = 0, turn = 0, link = '', z = 1, x = 0, y = 0; const box = $('rbody') as HTMLElement;
  const place = () => { const i = box.querySelector('img'); if (i) i.style.transform = `translate(${x}px, ${y}px) scale(${z}) rotate(${turn * 90}deg)`; };
  const shut = () => { $('reader').hidden = true; box.replaceChildren(); URL.revokeObjectURL(link); link = ''; doc = null; moved(); };
  function page() {
    const P = doc!.data.pages; URL.revokeObjectURL(link); link = ''; box.replaceChildren(); z = 1; x = y = turn = 0; $('rname').textContent = doc!.name; $('rpage').textContent = P.length ? `${n + 1} of ${P.length}` : ''; $('rprev').disabled = !n; $('rnext').disabled = n >= P.length - 1; if (!P.length) { box.textContent = 'The pages of this document are not in the folder.'; return; }
    link = URL.createObjectURL(P[n].blob); const e = document.createElement(P[n].blob.type === 'application/pdf' ? 'iframe' : 'img') as any; e.src = link; e.draggable = false; e.alt = P[n].name; box.append(e);
  }
  $('rx').onclick = shut; $('rprev').onclick = () => { n--; page(); }; $('rnext').onclick = () => { n++; page(); }; $('rturn').onclick = () => { turn = (turn + 1) % 4; place(); }; $('rwide').onclick = () => { $('reader').classList.toggle('wide'); };
  box.addEventListener('wheel', e => { e.preventDefault(); const r = box.getBoundingClientRect(), k = Math.exp(-e.deltaY * .0015), nz = Math.min(20, Math.max(.3, z * k)), cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2; x = cx - (cx - x) * nz / z; y = cy - (cy - y) * nz / z; z = nz; place(); }, { passive: false });
  box.addEventListener('pointerdown', e => { if (e.button === 0) box.setPointerCapture(e.pointerId); }); box.addEventListener('pointermove', e => { if (e.buttons & 1) { x += e.movementX; y += e.movementY; place(); } });
  return (i: Item) => { doc = i; n = 0; $('reader').hidden = false; page(); moved(); };
}
