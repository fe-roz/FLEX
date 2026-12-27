// An Excel file (.xlsx), read and changed cell by cell. sheet_files.js uses it for a project's workbook.
//
// People keep their own things in that file: colours, dropdowns, filters, formulas, other tabs. So FLEX never writes the
// workbook anew: it changes the few cells it means to in the text of the file, and every other part is put back as it was.
//
//   const book = await load(buffer)        throws { code: 'busy' } when it can't be read (half synced), { code: 'sheet' } when it never will
//   book.tabs → [{ name, hidden, rows }]   rows: the cells' values, a list a line. Text, numbers, days as "2026-08-22"; a formula's
//                                          cell has its last result, '' when it was never calculated
//   book.set(tab, row, col, value)         row from 1, col from 0. '' empties it. A day goes in as a date where the column has dates.
//                                          Its colours and format stay; a new line looks like the one above it
//   book.fixed(tab, row, col) → why this cell may not be written (calculated, protected), or ''
//   book.addColumns(tab, head, [{ title, hidden }])   after the last column; a filter over the list goes on over them
//   book.rename(tab, name)                 formulas that name the tab follow; a hidden one is shown
//   book.addTab(name, like, headings)      an empty list with the look of tab `like`
//   await book.save() → buffer
'use strict';
const JSZip = require('./viewer_build/libs/jszip.min.js');
const MAX = 80 << 20;
const bad = (message, code) => Object.assign(new Error(message), { code });

// ── XML, as far as a workbook needs it ───────────────────────────────────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = s => (s.includes('&') ? s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] || m)) : s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Characters XML can't hold are written _x0001_ in a workbook (and a text that looks like that gets its _ written so).
const cellText = s => unesc(s).replace(/_x([0-9a-f]{4})_/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, '\n');
const textCell = s => esc(s.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, ''));
const attr = (s, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(s); return m ? unesc(m[1] === undefined ? m[2] : m[1]) : undefined; };
/** The attributes with one set (null: without it). */
const withAttr = (s, name, v) => { const re = new RegExp(`(^|\\s)${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`), t = v === null ? '' : ` ${name}="${esc(v)}"`; return re.test(s) ? s.replace(re, () => t) : s.replace(/\s*$/, '') + t; };
const el = (name, g = 'g') => new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, g);
const all = (s, name) => [...String(s || '').matchAll(el(name))].map(m => ({ all: m[0], at: m.index, a: m[1], in: m[2] || '' }));
const texts = s => all(s.replace(el('rPh'), ''), 't').map(t => cellText(t.in)).join('');            // (rPh: how to say it, in Japanese)

const letters = n => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const number = l => [...l.toUpperCase()].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1;
const place = r => { const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(r || ''); return m ? { c: number(m[1]), r: +m[2] } : null; };
const area = r => { const [a, b] = String(r || '').split(':').map(place); return a ? { c0: a.c, r0: a.r, c1: (b || a).c, r1: (b || a).r } : null; };
const areaText = (o, d = '') => `${d}${letters(o.c0)}${d}${o.r0}:${d}${letters(o.c1)}${d}${o.r1}`;
const DAY = /^\d{4}-\d\d-\d\d$/;
const isDateFormat = (id, code) => (code === undefined ? (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)
  : /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, '')));

async function load(buf) {
  if (buf.length > MAX) throw bad('That file is too big for FLEX', 'sheet');
  if (buf.length > 8 && buf.readUInt32BE(0) === 0xd0cf11e0) throw bad('That file has a password, or it is an old Excel file (.xls). FLEX reads .xlsx without a password', 'sheet');
  const unread = () => bad('The file can’t be read right now. It may still be syncing', 'busy');
  let zip; try { zip = await JSZip.loadAsync(buf); } catch (_) { throw unread(); }
  const read = async p => { const f = zip.file(p); if (!f) return null; try { return (await f.async('string')).replace(/^\ufeff/, ''); } catch (_) { throw unread(); } };
  const relsOf = async p => all(await read(p.replace(/([^/]*)$/, '_rels/$1.rels')), 'Relationship').map(r => {
    const t = attr(r.a, 'Target') || '', parts = (t[0] === '/' ? t.slice(1) : p.replace(/[^/]*$/, '') + t).split('/'), out = [];
    parts.forEach(x => { if (x === '..') out.pop(); else if (x !== '.') out.push(x); });
    return { id: attr(r.a, 'Id'), type: attr(r.a, 'Type') || '', part: out.join('/') };
  });
  const main = ((await relsOf('')).find(r => /\/officeDocument$/.test(r.type)) || { part: 'xl/workbook.xml' }).part;
  let wb = await read(main);
  if (!wb) throw bad('That is not an Excel workbook', 'sheet');
  const rels = await relsOf(main), byType = t => (rels.find(r => r.type.endsWith('/' + t)) || {}).part;
  const styles = (byType('styles') && await read(byType('styles'))) || '', strings = all(byType('sharedStrings') ? await read(byType('sharedStrings')) : '', 'si').map(s => texts(s.in));
  const formats = new Map(all((all(styles, 'numFmts')[0] || { in: '' }).in, 'numFmt').map(f => [+attr(f.a, 'numFmtId'), attr(f.a, 'formatCode') || '']));
  const looks = all((all(styles, 'cellXfs')[0] || { in: '' }).in, 'xf').map(x => { const id = +attr(x.a, 'numFmtId') || 0, p = all(x.in, 'protection')[0]; return { date: isDateFormat(id, formats.get(id)), open: !!p && /^(0|false)$/.test(attr(p.a, 'locked') || '') }; });
  const zero = /^(1|true)$/.test(attr((all(wb, 'workbookPr')[0] || { a: '' }).a, 'date1904') || '') ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const changed = new Map();                       // part → its new text
  const book = { tabs: [], changed: false };

  // ── A tab ──────────────────────────────────────────────────────────────────
  async function readTab(name, hidden, part) {
    const xml = await read(part);
    if (xml === null) throw unread();
    const root = /<(\w+:)?worksheet(?=[\s>])/.exec(xml);
    if (!root) return null;                                                      // a chart on a tab of its own
    const P = root[1] || '', d = /<(?:\w+:)?sheetData\s*(?:\/>|>)/.exec(xml);
    if (!d) return null;
    const none = /\/>$/.test(d[0]), end = none ? d.index + d[0].length : xml.lastIndexOf(`</${P}sheetData>`);
    const t = { name, hidden, part, P, pre: xml.slice(0, d.index), post: none ? xml.slice(end) : xml.slice(end + P.length + 12), lines: new Map(), rows: [], spill: [], edited: false };
    let n = 0;
    for (const m of (none ? '' : xml.slice(d.index + d[0].length, end)).matchAll(el('row'))) {
      n = +attr(m[1], 'r') || n + 1;
      const L = { a: m[1], text: m[0], cells: null, src: m[2] || '' };
      t.lines.set(n, L);
      const v = [];
      if (L.src) cellsOf(t, n).forEach((c, i) => { while (v.length < i) v.push(''); v[i] = valueOf(c); });
      L.cells = null;                                                            // made again if the line is changed
      if (n <= 200000) { while (t.rows.length < n - 1) t.rows.push([]); t.rows[n - 1] = v; }
    }
    t.locked = /^(1|true)$/.test(attr((all(t.post, 'sheetProtection')[0] || { a: '' }).a, 'sheet') || '');
    return t;
  }
  /** One line's cells: column → { a: attributes, in, f: has a formula }. */
  function cellsOf(t, n) {
    const L = t.lines.get(n);
    if (L.cells) return L.cells;
    L.cells = new Map();
    let i = -1;
    for (const m of L.src.matchAll(el('c'))) {
      const at = place(attr(m[1], 'r')); i = at ? at.c : i + 1;
      const c = { a: m[1], in: m[2] || '', f: /<(?:\w+:)?f[\s/>]/.test(m[2] || '') };
      if (c.f) { const f = all(c.in, 'f')[0], r = f && attr(f.a, 't') === 'array' && area(attr(f.a, 'ref')); if (r && (r.c1 > r.c0 || r.r1 > r.r0) && !t.spill.some(x => x.c0 === r.c0 && x.r0 === r.r0)) t.spill.push(r); }
      L.cells.set(i, c);
    }
    return L.cells;
  }
  const lookOf = c => looks[+attr(c.a, 's') || 0] || {};
  function valueOf(c) {
    const type = attr(c.a, 't') || 'n';
    if (type === 'inlineStr') return texts(c.in);
    const m = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c.in), v = m ? m[1] : '';
    if (v === '' || type === 'e') return '';
    if (type === 's') return strings[+v] === undefined ? '' : strings[+v];
    if (type === 'str') return cellText(v);
    if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
    if (type === 'd') return v.slice(0, 10);
    const x = Number(v);
    if (!Number.isFinite(x)) return unesc(v);
    if (x >= 1 && x < 2958466 && lookOf(c).date) return new Date(zero + Math.floor(x) * 864e5).toISOString().slice(0, 10);
    return Number(x.toPrecision(15));
  }
  const at = (t, row, col) => (t.lines.has(row) ? cellsOf(t, row).get(col) : undefined);
  /** The look of the cell above, for one that isn't there yet. */
  function lookAbove(t, row, col, want = () => true) { for (let r = row - 1; r > 0 && r > row - 3000; r--) { const c = at(t, r, col); if (c && want(c)) return attr(c.a, 's'); } return undefined; }

  book.fixed = (t, row, col) => {
    const c = at(t, row, col);
    if ((c && c.f) || t.spill.some(r => row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1)) return 'That cell is calculated in the spreadsheet';
    return t.locked && !(c && lookOf(c).open) ? 'Those cells are protected in the spreadsheet' : '';
  };
  book.set = (t, row, col, value) => {
    const why = book.fixed(t, row, col);
    if (why) throw bad(why, 'line');
    if (!t.lines.has(row)) t.lines.set(row, { a: ` r="${row}"`, cells: new Map(), src: '' });
    const L = t.lines.get(row), cells = cellsOf(t, row), P = t.P;
    let s = cells.has(col) ? attr(cells.get(col).a, 's') : lookAbove(t, row, col), v = value == null ? '' : value, type = null, body = '';
    if (DAY.test(v)) {
      const date = c => lookOf(c).date, d = (looks[+s || 0] || {}).date ? s : lookAbove(t, row, col, date);
      if (d !== undefined) { s = d; body = `<${P}v>${Math.round((Date.parse(v) - zero) / 864e5)}</${P}v>`; }
    }
    if (body) { /* a date */ } else if (typeof v === 'number') body = `<${P}v>${v}</${P}v>`;
    else if (v !== '') { type = 'inlineStr'; body = `<${P}is><${P}t xml:space="preserve">${textCell(String(v))}</${P}t></${P}is>`; }
    cells.set(col, { a: ` r="${letters(col)}${row}"${s === undefined ? '' : ` s="${s}"`}${type ? ` t="${type}"` : ''}`, in: body, f: false });
    // What was calculated from this line is out of date: without its old result until the workbook is opened again.
    cells.forEach((c, i) => { if (c.f && /<(?:\w+:)?v[\s>]/.test(c.in)) { c.in = c.in.replace(el('v'), ''); c.a = withAttr(c.a, 't', null); if (t.rows[row - 1]) t.rows[row - 1][i] = ''; } });
    L.text = null; t.edited = book.changed = true;
    while (t.rows.length < row) t.rows.push([]);
    const r = t.rows[row - 1]; while (r.length < col) r.push(''); r[col] = v;
  };

  book.addColumns = (t, head, cols) => {
    const from = t.rows.reduce((m, r) => Math.max(m, r.length), 0), to = from + cols.length - 1, P = t.P, look = at(t, head, from - 1);
    cols.forEach((c, i) => {
      book.set(t, head, from + i, c.title);
      if (look && attr(look.a, 's') !== undefined) { const x = at(t, head, from + i); x.a = withAttr(x.a, 's', attr(look.a, 's')); }
      if (c.hidden) hide(t, from + i);
    });
    const wide = o => o && o.r0 === head && o.c0 < from && o.c1 >= from - 1 && o.c1 < to && Object.assign(o, { c1: to });
    t.post = t.post.replace(new RegExp(`(<${P}autoFilter\\s[^>]*?ref=")([^"]+)(")`), (m, a, r, z) => { const o = wide(area(r)); return o ? a + areaText(o) + z : m; });
    const nth = book.tabs.indexOf(t), i0 = t.index;
    wb = wb.replace(el('definedName'), (m, a, v) => {                             // the filter's own hidden name
      if (!/^_xlnm\._FilterDatabase$/.test(attr(a, 'name') || '') || +attr(a, 'localSheetId') !== i0 || nth < 0) return m;
      const p = /^(.*!)([^!]+)$/.exec(v), o = p && wide(area(p[2].replace(/\$/g, '')));
      return o ? m.replace(`>${v}<`, () => `>${p[1]}${areaText(o, '$')}<`) : m;
    });
    changed.set(main, wb);
  };
  /** Hide one column: out of whatever width it has now. */
  function hide(t, col) {
    const n = col + 1, P = t.P, had = all(t.pre, 'cols')[0], list = all(had ? had.in : '', 'col').map(c => ({ a: c.a, min: +attr(c.a, 'min'), max: +attr(c.a, 'max') })), out = [];
    let a = ' width="9"';
    list.forEach(c => {
      if (c.max < n || c.min > n) { out.push(c); return; }
      a = c.a;
      if (c.min < n) out.push({ a: c.a, min: c.min, max: n - 1 });
      if (c.max > n) out.push({ a: c.a, min: n + 1, max: c.max });
    });
    out.push({ a: withAttr(a, 'hidden', '1'), min: n, max: n });
    const text = `<${P}cols>${out.sort((x, y) => x.min - y.min).map(c => `<${P}col${withAttr(withAttr(c.a, 'min', c.min), 'max', c.max)}/>`).join('')}</${P}cols>`;
    t.pre = had ? t.pre.replace(had.all, () => text) : t.pre + text;
  }

  book.names = () => all((all(wb, 'sheets')[0] || { in: '' }).in, 'sheet').map(s => attr(s.a, 'name') || '');      // charts on a tab of their own too

  // ── The workbook's tabs ────────────────────────────────────────────────────
  const quoted = n => `'${n.replace(/'/g, "''")}'!`, named = n => new RegExp(['\'', '&apos;', '&#39;'].map(q => (q + esc(n.replace(/'/g, "''")) + q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '!').join('|'), 'g');
  book.rename = (t, name) => {
    const re = named(t.name), to = esc(quoted(name)), old = t.name;
    wb = wb.replace(el('sheet'), (m, a) => (attr(a, 'name') === old ? m.replace(a, () => withAttr(withAttr(a, 'name', name), 'state', null)) : m)).replace(re, () => to);
    changed.set(main, wb);
    book.tabs.forEach(x => {
      const f = s => s.replace(re, () => to);
      if (re.test(x.pre + x.post)) { x.pre = f(x.pre); x.post = f(x.post); x.edited = true; }
      re.lastIndex = 0;
      x.lines.forEach((L, n) => {
        const has = L.text === null ? [...L.cells.values()].some(c => c.in.search(re) >= 0) : L.text.search(re) >= 0;
        if (!has) return;
        cellsOf(x, n).forEach(c => { if (c.f) c.in = f(c.in); }); L.text = null; x.edited = true;
      });
    });
    t.name = name; t.hidden = false; book.changed = true;
  };
  book.addTab = (name, like, headings) => {
    const n = k => { let i = 1; while (k(i)) i++; return i; }, ids = all(wb, 'sheet').map(s => +attr(s.a, 'sheetId') || 0), dir = main.replace(/[^/]*$/, ''), relPart = main.replace(/([^/]*)$/, '_rels/$1.rels');
    const file = `worksheets/flex${n(i => zip.file(`${dir}worksheets/flex${i}.xml`) || changed.has(`${dir}worksheets/flex${i}.xml`))}.xml`, id = 'rIdFlex' + n(i => book.rels.includes(`"rIdFlex${i}"`));
    const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const W = (/<(\w+:)?workbook[\s>]/.exec(wb) || [])[1] || '';
    const pre = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
    const t = { name, hidden: false, part: dir + file, P: '', pre, post: '</worksheet>', lines: new Map(), rows: [], spill: [], edited: true, index: book.tabs.length };
    const head = like && like.t.lines.has(like.head) ? cellsOf(like.t, like.head) : new Map(), look = head.size ? attr([...head.values()][0].a, 's') : undefined;
    t.lines.set(1, { a: ' r="1"', cells: new Map(headings.map((h, i) => [i, { a: ` r="${letters(i)}1"${look === undefined ? '' : ` s="${look}"`} t="inlineStr"`, in: `<is><t>${esc(h)}</t></is>`, f: false }])), src: '', text: null });
    t.rows.push(headings.slice());
    wb = wb.replace(new RegExp(`</${W}sheets>`), m => `<${W}sheet xmlns:r="${R}" name="${esc(name)}" sheetId="${Math.max(0, ...ids) + 1}" r:id="${id}"/>${m}`);
    book.rels = book.rels.replace(/<\/(\w+:)?Relationships>/, (m, p) => `<${p || ''}Relationship Id="${id}" Type="${R}/worksheet" Target="${file}"/>${m}`);
    book.types = book.types.replace(/<\/(\w+:)?Types>/, (m, p) => `<${p || ''}Override PartName="/${dir}${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>${m}`);
    changed.set(main, wb); changed.set(relPart, book.rels); changed.set('[Content_Types].xml', book.types);
    book.tabs.push(t); book.changed = true;
    return t;
  };

  book.save = async () => {
    // Everything is calculated again when the workbook is opened (its formulas know nothing of FLEX's changes yet).
    const calc = all(wb, 'calcPr')[0], W = (/<(\w+:)?workbook[\s>]/.exec(wb) || [])[1] || '';
    if (calc) wb = wb.replace(calc.all, () => `<${W}calcPr${withAttr(calc.a, 'fullCalcOnLoad', '1')}/>`);
    else for (const after of ['definedNames', 'externalReferences', 'functionGroups', 'sheets']) { const e = `</${W}${after}>`; if (wb.includes(e)) { wb = wb.replace(e, () => `${e}<${W}calcPr fullCalcOnLoad="1"/>`); break; } }
    changed.set(main, wb);
    book.tabs.filter(t => t.edited).forEach(t => {
      const P = t.P;
      let c1 = 0, r1 = 0;
      const body = [...t.lines.keys()].sort((a, b) => a - b).map(n => {
        const L = t.lines.get(n);
        if (L.text === null || L.text === undefined) {
          const cells = [...cellsOf(t, n)].sort((a, b) => a[0] - b[0]);
          if (cells.length) { c1 = Math.max(c1, cells[cells.length - 1][0]); r1 = n; }
          L.text = `<${P}row${withAttr(withAttr(L.a, 'r', n), 'spans', null)}>${cells.map(([i, c]) => { const a = withAttr(c.a, 'r', letters(i) + n); return c.in ? `<${P}c${a}>${c.in}</${P}c>` : `<${P}c${a}/>`; }).join('')}</${P}row>`;
          L.src = L.text.slice(L.text.indexOf('>') + 1, L.text.lastIndexOf('<')); L.cells = null;
        }
        return L.text;
      }).join('');
      const pre = t.pre.replace(new RegExp(`(<${P}dimension\\s[^>]*?ref=")([^"]+)(")`), (m, a, r, z) => { const o = area(r); return o ? a + areaText(Object.assign(o, { c1: Math.max(o.c1, c1), r1: Math.max(o.r1, r1) })) + z : m; });
      changed.set(t.part, `${pre}<${P}sheetData>${body}</${P}sheetData>${t.post}`);
    });
    changed.forEach((text, part) => zip.file(part, text, { createFolders: false }));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });      // (a part that didn't change goes back as it was packed)
  };

  book.rels = (await read(main.replace(/([^/]*)$/, '_rels/$1.rels'))) || ''; book.types = (await read('[Content_Types].xml')) || '';
  for (const [index, s] of all((all(wb, 'sheets')[0] || { in: '' }).in, 'sheet').entries()) {
    const r = /\s\w+:id\s*=\s*["']([^"']+)["']/.exec(s.a), rel = r && rels.find(x => x.id === r[1]);
    const t = rel && /\/worksheet$/.test(rel.type) ? await readTab(attr(s.a, 'name') || '', /hidden/i.test(attr(s.a, 'state') || ''), rel.part) : null;
    if (t) book.tabs.push(Object.assign(t, { index }));
  }
  return book;
}

module.exports = { load, letters };
