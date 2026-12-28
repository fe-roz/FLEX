// A made-up project workbook for tests: an .xlsx as Excel writes one (shared texts, dates with a format, a filter, a dropdown,
// colours, hidden tabs, formulas with their last result), and a way to change it as another person would.
//
//   await write(file, [{ title, rows, hidden, filter: 'A2:U900', formulas: { A3: ['IF(1,2)', 'its result'] }, protect, open: ['A3'] }])
//                                a cell: text, a number, or { d: '2026-06-13' } for a date
//   await read(file) → { tabs: { title: rows }, book }          await edit(file, book => …)
'use strict';
const fs = require('fs'), path = require('path');
const JSZip = require('../viewer_build/libs/jszip.min.js'), XF = require('../xlsx_file.js');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"', HEAD0 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
async function write(file, tabs) {
  const z = { file: (n, t) => zip.file(n, t, { createFolders: false }) }, zip = new JSZip(), strings = [], str = s => { let i = strings.indexOf(s); if (i < 0) i = strings.push(s) - 1; return i; };
  z.file('[Content_Types].xml', `${HEAD0}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${tabs.map((t, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`);
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', rel = l => `${HEAD0}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([id, t, to]) => `<Relationship Id="${id}" Type="${REL}/${t}" Target="${to}"/>`).join('')}</Relationships>`;
  z.file('_rels/.rels', rel([['rId1', 'officeDocument', 'xl/workbook.xml']]));
  z.file('xl/_rels/workbook.xml.rels', rel(tabs.map((t, i) => ['rId' + (i + 1), 'worksheet', `worksheets/sheet${i + 1}.xml`]).concat([['rId900', 'styles', 'styles.xml'], ['rId901', 'sharedStrings', 'sharedStrings.xml']])));
  // Looks: 0 plain, 1 a date, 2 a heading, 3 a cell that may be changed in a protected tab
  z.file('xl/styles.xml', `${HEAD0}<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf></cellXfs></styleSheet>`);
  tabs.forEach((t, i) => {
    const F = t.formulas || {}, open = t.open || [], body = t.rows.map((r, y) => {
      const cells = []; for (let x = 0; x < Math.max(r.length, ...Object.keys(F).filter(k => +k.replace(/\D/g, '') === y + 1).map(k => k.charCodeAt(0) - 64)); x++) {
        const at = XF.letters(x) + (y + 1), v = r[x], f = F[at], s = v && v.d ? ' s="1"' : open.includes(at) ? ' s="3"' : t.head === y + 1 ? ' s="2"' : '';
        if (f) cells.push(`<c r="${at}" t="str"><f>${esc(f[0])}</f>${f[1] === undefined ? '' : `<v>${esc(f[1])}</v>`}</c>`);
        else if (v && v.d) cells.push(`<c r="${at}"${s}><v>${Date.parse(v.d) / 864e5 + 25569}</v></c>`);
        else if (typeof v === 'number') cells.push(`<c r="${at}"${s}><v>${v}</v></c>`);
        else if (v !== undefined && v !== '') cells.push(`<c r="${at}"${s} t="s"><v>${str(v)}</v></c>`);
        else if (s) cells.push(`<c r="${at}"${s}/>`);
      }
      return cells.length ? `<row r="${y + 1}" spans="1:${r.length || 1}">${cells.join('')}</row>` : '';
    }).join('');
    z.file(`xl/worksheets/sheet${i + 1}.xml`, `${HEAD0}<worksheet ${NS}><dimension ref="A1:${XF.letters(Math.max(1, ...t.rows.map(r => r.length)) - 1)}${t.rows.length}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="2" width="22" customWidth="1"/><col min="3" max="16384" width="11"/></cols><sheetData>${body}</sheetData>${t.protect ? '<sheetProtection sheet="1" objects="1"/>' : ''}${t.filter ? `<autoFilter ref="${t.filter}"/>` : ''}<conditionalFormatting sqref="A3:A900"><cfRule type="expression" priority="1"><formula>$A3="Open"</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="F3:F900"><formula1>"Open,Confirmed"</formula1></dataValidation></dataValidations><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`);
  });
  z.file('xl/sharedStrings.xml', `${HEAD0}<sst ${NS} count="${strings.length}" uniqueCount="${strings.length}">${strings.map(s => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`);
  const names = tabs.map((t, i) => (t.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${t.title}'!${t.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('');
  z.file('xl/workbook.xml', `${HEAD0}<workbook ${NS}><sheets>${tabs.map((t, i) => `<sheet name="${esc(t.title)}" sheetId="${i + 1}"${t.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${names ? `<definedNames>${names}</definedNames>` : ''}<calcPr calcId="191029"/></workbook>`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}
async function read(file) { const book = await XF.load(fs.readFileSync(file)); return { book, tabs: Object.fromEntries(book.tabs.map(t => [t.name, t.rows])) }; }
/** Somebody else changes it: fn gets the book (xlsx_file.js). */
async function edit(file, fn) {
  const book = await XF.load(fs.readFileSync(file)); fn(book, n => book.tabs.find(t => t.name === n));
  fs.writeFileSync(file, await book.save());
  const s = fs.statSync(file); fs.utimesSync(file, s.atime, new Date(s.mtimeMs + 1000 + Math.random() * 1000));      // (a clock that counts whole seconds)
}
/** FLEX's own folders in T, and a project "Sample Ridge" in a folder of its own: { pid, dir, at: file → its place in the project }. */
function project(T) {
  Object.assign(process.env, { FLEX_LIBRARY_DIR: path.join(T, 'user', 'library'), FLEX_PROJECTS_DIR: path.join(T, 'user', 'projects'), FLEX_SHEETS_DIR: path.join(T, 'sheets1'), FLEX_PROJECT_INDEX: '0' });
  const dir = path.join(T, 'shared', 'Sample Ridge'); fs.mkdirSync(dir, { recursive: true });
  const lib = require('../library.js'), r = lib.openFolder(dir, { create: true, name: 'Sample Ridge' });
  return { pid: r.id, dir, lib, at: f => path.join(dir, f) };
}
/** One computer's FLEX, reading and saving workbooks: { api(path, body) → the answer, of(file) → what says which file it is, M, close }. */
async function computer(P, sheetsDir, { check = 1 } = {}) {
  const http = require('http');
  Object.assign(process.env, { FLEX_SHEETS_DIR: sheetsDir, FLEX_SHEETS_CHECK_MS: String(check), FLEX_SHEETS_RETRY_MS: '600000' });
  ['../sheet_files.js', '../sheet_gear.js'].forEach(f => delete require.cache[require.resolve(f)]);
  const M = require('../sheet_files.js'), srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); M.handle(q, r, u.pathname.slice(1), Object.fromEntries(u.searchParams)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, of = file => ({ sheet: M.sheetId(P.pid, file), project: P.pid, file });
  const api = async (p, b) => (await fetch(`http://127.0.0.1:${port}/${p}`, b ? { method: 'POST', body: JSON.stringify(b) } : undefined)).json();
  return { api, of, M, port, list: (file, kind = 'leads') => api(`${kind === 'gear' ? 'gear' : 'leads'}?${new URLSearchParams(Object.assign({ kind }, of(file)))}`), close: () => srv.close() };
}
/** Rows as FLEX reads them. */
const seen = rows => rows.map(r => r.map(v => (v && v.d ? v.d : v)));
module.exports = { write, read, edit, seen, project, computer };
module.exports.ROWS = [
  ['Show:', 'Open leads', 'Closed leads'],
  ['Open?', 'Cave', 'Area', 'Station', 'Scan', 'Status', 'Needs', 'Priority', 'Description', 'Potential', 'Air', 'Water', 'Width (m)', 'Height (ft)', 'Seen (m)', 'Hazards', 'Surveyed into', 'Found by', 'Found on', 'Checked', 'Our own column'],
  ['Open', 'Lantern Cave', 'Breezeway', 'bw14', 'BW p2', 'Confirmed', 'Aid climb', '1', 'Black opening up high', 'High', 'Strong out', 'Dry', '1,5', '10', '9', 'Exposure / fall, Cold / wet', '', 'Ana Example', '2026-06-13', '2026-09-05', 'x'],
  ['Open', 'Lantern', '', 'BW99', '', 'Open', '', '3', 'Station that is not there'],
  ['Open', 'Somewhere Else Cave', '', 'A1', '', 'Open', '', '2', 'A cave the project does not have'],
  [],
  ['Open', 'Lantern Cave', '', '', '', 'Open'],
  ['Closed', 'Lantern Cave', 'Old Gallery', 'BW2', '', 'Dead end', 'Boulder choke, Sediment dig', '4', 'Closes down', '', '', '', 'about 1'],
  ['Closed', 'Lantern Cave', '', 'BW1', '', 'Given up', '', '', 'A status of their own'],
];
const HEAD = ['Item', 'Qty', 'Cave', 'Where', 'Owner', 'Condition', 'First left', 'Last changed', 'Checked', 'By', 'Notes'], D = d => ({ d });
module.exports.GEAR = () => [
  { title: 'Climb bag', rows: [HEAD.slice(), ['Rope, 9 mm, 30 m', 2, 'Lantern Cave', 'At BW14', 'Project', 'Good', D('2026-06-13'), D('2026-06-13'), D('2026-09-05'), 'Ana Example'],
    ['Bolt hangers, 8 mm', 14, 'Lantern Cave', 'Front pocket', 'Project', 'Good', D('2026-06-13'), D('2026-09-05'), D('2026-09-05'), 'Ana Example', 'Took 6 for the climb.'], ['Webbing', '200 ft', 'Lantern Cave', 'At BW14', 'Project']] },
  { title: 'Field house', rows: [HEAD.slice(), ['Drill', 1, 'Whole project', 'Shelf 1', 'Project', 'Good', '', D('2026-08-22'), D('2026-08-22'), 'Cy Placeholder'], ['Rope', 1, '', 'Shelf 1'], ['Rope', 3, '', 'Shelf 2']] },
  { title: 'New inventory', rows: [HEAD.slice()] }, { title: 'New inventory 2', hidden: true, rows: [HEAD.slice()] },
  { title: 'Choices', rows: [['Condition', 'Cave'], ['Good', 'Lantern Cave']] },
  { title: 'All gear', hidden: true, rows: [['Inventory'].concat(HEAD), ['Climb bag', 'Rope, 9 mm, 30 m', 2]] },
];
// (no End station: a workbook from before it had one; RIG_END adds it)
const RIG = ['Cave', '#', 'Where', 'Station', 'Type', 'Drop (m)', 'Rope (m)', 'Anchors', 'Rebelays', 'In place', 'Last rigged', 'By', 'Notes'];
module.exports.RIG = () => [RIG.slice(), ['Lantern Cave', '1', 'First step', 'BW1', 'Handline', '3', '9', 'Natural', '', 'Yes', '2026-06-13', 'Ana Example', ''],
  ['Lantern Cave', '2', 'Bell pitch', 'BW14', 'Pit', '21,5', '30', '2 bolts', '1', 'No', '2026-06-13', 'Ana Example', 'Rub at the lip'],
  ['Lantern Cave', '', '', 'BW2', '', '', '9.2'], ['Lantern Cave', '3'], ['Somewhere Else Cave', '1', 'Old shaft', 'A1', 'Pit', '12', '20']];
module.exports.RIG_END = () => module.exports.RIG().map((r, i) => r.slice(0, 4).concat(['End station', 'BW2', 'bw16'][i] || '', r.slice(4)));
// The list of a project's files ("All files").
module.exports.FILES = () => [['File', 'Type', 'Caves', 'About', 'Date', 'By', 'Notes', 'Link'],
  ['Sample area map', 'GIS', 'Whole project', 'Contours and trails', '2026-01-01', 'Ana Example', '', 'https://example.com/map'],
  ['Lantern BW scans', 'Survey scan', 'Lantern Cave, Paper Moon Cave', 'OG1 to OG12', '2026-08-22', 'Ana Example', '2 pages', 'https://example.com/scan'],
  ['Notes of a day', 'Other', 'Lantern Cave', '', '', '', 'In Inbox'],
  ['Bell pitch drawing.pdf', 'Survey scan', 'Lantern Cave', 'The drop at BW14, survey BW', '', 'Bo Sample', '', '']];
