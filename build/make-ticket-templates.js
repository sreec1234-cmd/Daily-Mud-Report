'use strict';
// Makes the three monthly ticket templates the program fills (src/stage2/ticket-templates/) from filled-in tickets:
//   service-ticket.xlsx      MASTER DATA (hidden), SERVICE TICKET, MONTHLY CONSUMPTION
//   engineering-ticket.xlsx  MONTHLY ENG WITH COST, MONTHLY ENGINEERING
//   obm-tracking.xlsx        OBM Tracking sheet, Deep OBM New Price Master (hidden)
// Everything of the sample is taken out: well, people, contract and order numbers, quantities, prices, remarks, file
// properties, printer settings, add-in parts. The layout, styles, logos, print setup and sheet protection stay.
// Room is added for the program: hidden spare rows in the lists (shown when a month needs them) and the 31st day of
// MONTHLY ENGINEERING. The formulas are written by the program (src/stage2/ticketfill.js).
//   node build/make-ticket-templates.js <service.xlsx> <engineering.xlsx> <obm-tracking.xlsx>
const fs = require('fs');
const path = require('path');
const { Workbook, colNum, splitRef } = require('../src/services/xlsxfill');

const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const mapRefs = (text, fn) => text.replace(/([A-Z]{1,3})(\d+)/g, (m, c, r) => { const o = fn(colNum(c), Number(r)); return colName(o.c) + o.r; });
// The ranges kept outside the cells: merges, conditional formats, drop lists.
function mapTail(sh, fn) {
  sh.tail = sh.tail
    .replace(/(<mergeCell ref=")([^"]+)"/g, (m, a, r) => `${a}${mapRefs(r, fn)}"`)
    .replace(/(<(?:conditionalFormatting|dataValidation)\b[^>]*\bsqref=")([^"]+)"/g, (m, a, r) => `${a}${mapRefs(r, fn)}"`)
    .replace(/<xm:sqref>([^<]+)<\/xm:sqref>/g, (m, r) => `<xm:sqref>${mapRefs(r, fn)}</xm:sqref>`);
}
function addMerges(sh, refs) {
  sh.tail = sh.tail.replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (m, body) => {
    const all = body + refs.map((r) => `<mergeCell ref="${r}"/>`).join('');
    return `<mergeCells count="${(all.match(/<mergeCell /g) || []).length}">${all}</mergeCells>`;
  });
}
// n hidden rows in front of row `at`, with the styles, height and one-row merges of row `src`.
function addRows(sh, at, n, src) {
  const own = [...sh.tail.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].filter((m) => Number(m[2]) === src && Number(m[4]) === src).map((m) => [m[1], m[3]]);
  const move = (c, r) => ({ c, r: r >= at ? r + n : r });
  const rows = new Map();
  for (const [r, row] of sh.rows) {
    const nr = r >= at ? r + n : r;
    const cells = new Map();
    for (const [ref, c] of row.cells) { const q = splitRef(ref).col + nr; cells.set(q, { attrs: c.attrs.replace(/\br="[A-Z]+\d+"/, `r="${q}"`), body: c.body }); }
    rows.set(nr, { attrs: row.attrs.replace(/\br="\d+"/, `r="${nr}"`), cells });
  }
  const s = sh.rows.get(src);
  for (let i = 0; i < n; i++) {
    const nr = at + i; const cells = new Map();
    for (const ref of s.cells.keys()) { const q = splitRef(ref).col + nr; const st = sh.style(ref); cells.set(q, { attrs: ` r="${q}"${st ? ` s="${st}"` : ''}`, body: '' }); }
    rows.set(nr, { attrs: `${s.attrs.replace(/\br="\d+"/, `r="${nr}"`).replace(/\shidden="1"/, '')} hidden="1"`, cells });
  }
  sh.rows = rows;
  mapTail(sh, move);
  addMerges(sh, own.flatMap(([a, b]) => Array.from({ length: n }, (_, i) => `${a}${at + i}:${b}${at + i}`)));
}
// One more column in front of column `at` (1-based), styled as the column before it.
function addColumn(sh, at) {
  const move = (c, r) => ({ c: c >= at ? c + 1 : c, r });
  for (const row of sh.rows.values()) {
    const cells = new Map();
    for (const [ref, c] of row.cells) {
      const { col, row: r } = splitRef(ref); const n = colNum(col);
      const q = colName(n >= at ? n + 1 : n) + r;
      cells.set(q, { attrs: c.attrs.replace(/\br="[A-Z]+\d+"/, `r="${q}"`), body: c.body });
      if (n === at - 1) { const st = sh.style(ref); const nw = colName(at) + r; cells.set(nw, { attrs: ` r="${nw}"${st ? ` s="${st}"` : ''}`, body: '' }); }
    }
    row.cells = cells;
  }
  mapTail(sh, move);
  sh.head = sh.head.replace(/<cols>([\s\S]*?)<\/cols>/, (m, body) => {
    const cols = [...body.matchAll(/<col\b[^>]*\/>/g)].map((x) => x[0]).flatMap((c) => {
      const a = Number(/min="(\d+)"/.exec(c)[1]); const b = Number(/max="(\d+)"/.exec(c)[1]);
      const put = (x, p, q) => x.replace(/min="\d+"/, `min="${p}"`).replace(/max="\d+"/, `max="${Math.min(q, 16384)}"`);
      if (b === at - 1) return [put(c, a, b + 1)];
      if (a >= at) return [put(c, a + 1, b + 1)];
      return [c];
    });
    return `<cols>${cols.join('')}</cols>`;
  });
}

const rawSi = (xml) => [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => m[1]);
// Shared strings into the cells, formulas out, and the parts that are not the ticket's own removed.
function strip(wb) {
  const si = rawSi(wb.entries.find((e) => e.name === 'xl/sharedStrings.xml').data.toString('utf8'));
  for (const name of Object.keys(wb.sheetFiles)) {
    const sh = wb.sheet(name);
    for (const row of sh.rows.values()) {
      for (const c of row.cells.values()) {
        if (/<f\b/.test(c.body)) { c.body = ''; c.attrs = c.attrs.replace(/\s+t="\w+"/, ''); continue; }
        if (!/\bt="s"/.test(c.attrs)) continue;
        const v = Number((/<v>(\d+)<\/v>/.exec(c.body) || [])[1]);
        c.attrs = c.attrs.replace(/\bt="s"/, 't="inlineStr"'); c.body = `<is>${si[v]}</is>`;
      }
    }
    sh.head = sh.head.replace(/(<sheetView\b[^>]*?)\stopLeftCell="[^"]*"/, '$1').replace(/<selection\b[^>]*\/>/g, '<selection activeCell="A1" sqref="A1"/>').replace(/(<sheetView\b[^>]*?)\sview="pageBreakPreview"/, '$1');
    sh.tail = sh.tail.replace(/(<pageSetup\b[^>]*?)\sr:id="[^"]*"/, '$1').replace(/<sortState\b[\s\S]*?<\/sortState>/, '').replace(/<ignoredErrors>[\s\S]*?<\/ignoredErrors>/, '').replace(/<rowBreaks\b[\s\S]*?<\/rowBreaks>/, '');
  }
  wb.edit('xl/sharedStrings.xml', () => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"/>');
  const gone = /^(customXml\/|docProps\/custom\.xml|xl\/webextensions\/|xl\/printerSettings\/|xl\/calcChain\.xml)/;
  wb.entries = wb.entries.filter((e) => !gone.test(e.name));
  for (const e of wb.entries) {
    if (/\.rels$/.test(e.name)) wb.edit(e.name, (x) => x.replace(/<Relationship\b[^>]*\/>/g, (r) => (/(customXml|custom\.xml|webextensions|printerSettings|calcChain)/.test(r) ? '' : r)));
  }
  wb.edit('[Content_Types].xml', (x) => x.replace(/<Override\b[^>]*\/>/g, (o) => (/PartName="\/(customXml|docProps\/custom|xl\/webextensions|xl\/calcChain)/.test(o) ? '' : o)));
  wb.edit('xl/workbook.xml', (x) => x.replace(/<mc:AlternateContent[\s\S]*?<\/mc:AlternateContent>/, '').replace(/<calcPr\b[^>]*\/>/, '<calcPr calcId="191029" fullCalcOnLoad="1"/>'));
  wb.edit('docProps/core.xml', (x) => x.replace(/<dc:creator>[^<]*<\/dc:creator>/, '<dc:creator>Daily Mud Report</dc:creator>').replace(/<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/, '<cp:lastModifiedBy>Daily Mud Report</cp:lastModifiedBy>')
    .replace(/<cp:lastPrinted>[^<]*<\/cp:lastPrinted>/, ''));
  wb.edit('docProps/app.xml', (x) => x.replace(/<Company>[^<]*<\/Company>/, '<Company></Company>').replace(/<Manager>[^<]*<\/Manager>/, ''));
}
const clear = (sh, a, b) => { const p = splitRef(a); const q = splitRef(b || a); for (let r = p.row; r <= q.row; r++) for (let c = colNum(p.col); c <= colNum(q.col); c++) { const ref = colName(c) + r; if (sh.cell(ref)) sh.set(ref, ''); } };
const printArea = (wb, name, area) => wb.edit('xl/workbook.xml', (x) => x.replace(new RegExp(`(<definedName name="_xlnm.Print_Area"[^>]*>)'${name}'![^<]*`), (m, a) => `${a}'${name}'!${area}`));

function service(src) {
  const wb = new Workbook(src); strip(wb);
  const m = wb.sheet('MASTER DATA'); clear(m, 'A2', 'E267');
  const t = wb.sheet('SERVICE TICKET');
  ['H3', 'H4', 'H5', 'H6', 'H7', 'C9', 'C10', 'A43', 'H43'].forEach((r) => clear(t, r)); clear(t, 'A12', 'I33'); clear(t, 'I34');
  addRows(t, 31, 38, 30);
  printArea(wb, 'SERVICE TICKET', '$A$1:$I$83');
  const c = wb.sheet('MONTHLY CONSUMPTION');
  clear(c, 'P6', 'P12'); clear(c, 'E14', 'AI14'); clear(c, 'B15', 'AK40'); clear(c, 'AK41'); clear(c, 'B43'); ['B50', 'K50', 'AD50', 'AJ55', 'AK55', 'AL55', 'AJ64', 'AK64'].forEach((r) => clear(c, r));
  addRows(c, 40, 34, 39);
  c.tail = c.tail.replace("'MASTER DATA'!$B$2:$B$97", () => "'MASTER DATA'!$B$2:$B$279");
  printArea(wb, 'MONTHLY CONSUMPTION', '$B$3:$AK$85');
  return wb;
}
function engineering(src) {
  const wb = new Workbook(src); strip(wb);
  const a = wb.sheet('MONTHLY ENG WITH COST');
  clear(a, 'P6', 'P12'); clear(a, 'E14', 'AI15'); clear(a, 'B17', 'AK36'); clear(a, 'AJ37'); clear(a, 'B39'); clear(a, 'B46'); clear(a, 'AH46');
  // Total cost: "5,040.000" needs more than the sample's width at this size.
  a.head = a.head.replace(/(<col min="37" max="37" width=")[^"]*"/, '$114.7109375"');
  const b = wb.sheet('MONTHLY ENGINEERING');
  clear(b, 'O6', 'O12'); clear(b, 'D14', 'AG15'); clear(b, 'B17', 'AH36'); clear(b, 'B39'); clear(b, 'B46'); clear(b, 'AA46');
  addColumn(b, colNum('AH'));
  printArea(wb, 'MONTHLY ENGINEERING', '$B$3:$AI$47');
  return wb;
}
function obm(src) {
  const wb = new Workbook(src); strip(wb);
  const t = wb.sheet('OBM Tracking sheet');
  ['H2', 'H3', 'H4', 'H6', 'H7', 'H8', 'A40', 'D40', 'F40', 'I40', 'J40'].forEach((r) => clear(t, r)); clear(t, 'A12', 'N32'); clear(t, 'F33', 'G33'); clear(t, 'M33', 'N33');
  addRows(t, 32, 40, 31);
  printArea(wb, 'OBM Tracking sheet', '$A$1:$N$80');
  const m = wb.sheet('Deep OBM New Price Master'); clear(m, 'A1', 'J3'); clear(m, 'A5', 'J516');
  return wb;
}

if (require.main === module) {
  const src = process.argv.slice(2);
  if (src.length !== 3) { console.error('usage: node build/make-ticket-templates.js <service.xlsx> <engineering.xlsx> <obm-tracking.xlsx>'); process.exit(1); }
  const dir = path.join(__dirname, '..', 'src', 'stage2', 'ticket-templates');
  fs.mkdirSync(dir, { recursive: true });
  [['service-ticket', service], ['engineering-ticket', engineering], ['obm-tracking', obm]].forEach(([n, fn], i) => {
    const out = path.join(dir, `${n}.xlsx`); fs.writeFileSync(out, fn(fs.readFileSync(src[i])).toBuffer()); console.log('wrote', out);
  });
}
module.exports = { addRows, addColumn, service, engineering, obm };
