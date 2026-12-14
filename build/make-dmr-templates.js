'use strict';
// Makes the two DMR templates the program fills (src/stage2/dmr-templates/dmr-wbm.xlsx and dmr-obm.xlsx) from a
// filled-in sample report of each kind: every data cell is emptied, the shared strings are moved into the cells
// (so no text of the sample stays in the file) and personal file properties are reset. Layout, styles, logo, print
// setup and named ranges stay as they are.
//   node build/make-dmr-templates.js <wbm-sample.xlsx> <obm-sample.xlsx>
const fs = require('fs');
const path = require('path');
const { Workbook, colNum } = require('../src/services/xlsxfill');

const cols = (from, to) => { const out = []; for (let n = colNum(from); n <= colNum(to); n++) { let s = ''; let x = n; while (x) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.floor((x - 1) / 26); } out.push(s); } return out; };
const grid = (cs, r1, r2) => { const out = []; for (let r = r1; r <= r2; r++) for (const c of cs) out.push(c + r); return out; };

// Every cell the program writes (and so every cell that held the sample's data).
const DMR_DATA = [
  'BB2', 'AB7', 'AT7', 'BL7',
  ...grid(['H', 'AB', 'AT', 'BL'], 8, 11),
  ...grid(['A', 'Q', 'W', 'AC', 'AJ', 'AS', 'AY'], 14, 21),
  'BL13', 'BL14', 'BL15', ...grid(['BE', 'BL'], 18, 20), 'BL21',
  ...grid(['M', 'P', 'AB', 'AF'], 24, 34),
  ...grid(['AU', 'BA', 'BN'], 23, 34),
  ...grid(['P', 'U', 'Z', 'AE'], 36, 81),
  ...grid(['AJ', 'AT', 'AY', 'BC', 'BH', 'BN'], 37, 51),
  'AJ53', 'AJ73',
  ...grid(cols('B', 'AI'), 83, 89),
  ...grid(['L', 'AC'], 91, 98).filter((r) => !/^AC95$/.test(r)), 'L91', 'L92', 'L93', 'L94', 'L95', 'L96',
  ...grid(['AT', 'BM'], 91, 94),
  'AR96', 'AR97', ...grid(['AR', 'AT'], 99, 102),
  ...grid(['L', 'R', 'X', 'AD'], 101, 105),
  ...grid(['AY', 'BF', 'BP'], 97, 102),
  ...grid(['AY', 'BF', 'BK', 'BP'], 105, 115),
  'AT104', 'AT105',
  ...grid(['P'], 108, 115), ...grid(['AD'], 107, 115),
];
// The cells in rows 91-98 of columns L and AC that are labels, not values.
const DMR_KEEP = new Set(['L97', 'L98', 'AC95', 'L99']);

const INV_DATA = [
  'V2', 'L7', 'U7', 'AC7',
  ...grid(['D', 'L', 'U', 'AC'], 8, 11),
  ...grid(['A', 'F', 'I', 'K', 'M', 'O', 'Q', 'S', 'U', 'W', 'Y', 'AA', 'AC', 'AE'], 14, 63),
  ...grid(['G', 'J', 'M'], 67, 73),
  ...grid(['X', 'AA', 'AD'], 67, 68), ...grid(['X', 'AA', 'AD'], 71, 73),
  ...grid(['A', 'G', 'I', 'K'], 76, 84), ...grid(['A', 'G', 'I', 'K'], 87, 91),
  ...grid(['M', 'S', 'U', 'W'], 77, 88), ...grid(['M', 'S', 'U', 'W'], 91, 101),
  ...grid(['AA', 'AE'], 75, 92),
  ...grid(['G'], 94, 101), ...grid(['AE'], 94, 97),
];

// Professional look, same layout: navy section bars with white bold titles, pale blue-grey label cells, a blue accent,
// navy outer frames and light grey inner rules; a print footer (well report, date printed, page x of y); the sheets
// open at the top and are not locked, so the report can still be edited before it is sent.
const NAVY = 'FF12355B'; const LABEL = 'FFE9EFF6'; const ACCENT = 'FF1F6FB2'; const RULE = 'FFA9B7C6';
function restyle(wb) {
  wb.edit('xl/styles.xml', (x) => x
    .replace(/<fgColor rgb="FF008445"\/>/g, `<fgColor rgb="${NAVY}"/>`)
    .replace(/<fgColor theme="9" tint="[^"]*"\/>/g, `<fgColor rgb="${LABEL}"/>`)
    .replace(/<fgColor theme="4" tint="[^"]*"\/>/g, `<fgColor rgb="${ACCENT}"/>`)
    .replace(/(<borders[\s\S]*?<\/borders>)/, (b) => b
      .replace(/(style="(?:medium|thick)"(?:\/>|>\s*<color)[^>]*?)indexed="64"/g, `$1rgb="${NAVY}"`)
      .replace(/(style="(?:thin|hair|dotted)"(?:\/>|>\s*<color)[^>]*?)indexed="64"/g, `$1rgb="${RULE}"`)));
  for (const name of ['DMR', 'Inventory']) {
    const sh = wb.sheet(name);
    const fix = (x) => x
      .replace(/<sheetProtection[^>]*\/>/, '')
      .replace(/(<sheetView\b[^>]*?)\stopLeftCell="[^"]*"/, '$1')
      .replace(/<selection\b[^>]*\/>/g, '<selection activeCell="A1" sqref="A1"/>')
      .replace(/<pageMargins[^>]*\/>/, '<pageMargins left="0.3" right="0.25" top="0.25" bottom="0.4" header="0" footer="0.15"/>')
      .replace(/<headerFooter[\s\S]*?<\/headerFooter>|<headerFooter[^>]*\/>/, '')
      .replace(/(<pageSetup[^>]*\/>)/, '$1<headerFooter><oddFooter>&amp;L&amp;"Arial,Regular"&amp;8Daily Drilling Fluids Report · &amp;A&amp;C&amp;"Arial,Regular"&amp;8Printed &amp;D &amp;T&amp;R&amp;"Arial,Regular"&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>');
    sh.head = fix(sh.head); sh.tail = fix(sh.tail);
  }
}

function rawSi(xml) { return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => m[1]); }

function clean(src, out) {
  const wb = new Workbook(fs.readFileSync(src));
  const sstXml = wb.entries.find((e) => e.name === 'xl/sharedStrings.xml').data.toString('utf8');
  const si = rawSi(sstXml);
  for (const [name, data] of [['DMR', DMR_DATA], ['Inventory', INV_DATA]]) {
    const sh = wb.sheet(name);
    for (const ref of data) if (!(name === 'DMR' && DMR_KEEP.has(ref)) && sh.cell(ref)) sh.set(ref, '');
  }
  // Leftover formula results ("0") outside the data cells, such as the spare rows.
  for (const name of ['DMR', 'Inventory']) {
    const sh = wb.sheet(name);
    for (const row of sh.rows.values()) for (const ref of [...row.cells.keys()]) if (sh.text(ref, wb.sst) === '0') sh.set(ref, '');
  }
  // Shared strings into the cells themselves, keeping rich text runs.
  for (const name of Object.keys(wb.sheetFiles)) {
    const sh = wb.sheet(name);
    for (const row of sh.rows.values()) {
      for (const c of row.cells.values()) {
        if (!/\bt="s"/.test(c.attrs)) continue;
        const v = Number((c.body.match(/<v>(\d+)<\/v>/) || [])[1]);
        c.attrs = c.attrs.replace(/\bt="s"/, 't="inlineStr"');
        c.body = `<is>${si[v]}</is>`;
      }
    }
  }
  wb.edit('xl/sharedStrings.xml', () => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"/>');
  wb.edit('xl/workbook.xml', (x) => x.replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<x15ac:absPath[^>]*\/>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/, ''));
  wb.edit('docProps/core.xml', (x) => x.replace(/<dc:creator>[^<]*<\/dc:creator>/, '<dc:creator>Daily Mud Report</dc:creator>')
    .replace(/<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/, '<cp:lastModifiedBy>Daily Mud Report</cp:lastModifiedBy>'));
  wb.edit('docProps/app.xml', (x) => x.replace(/<Company>[^<]*<\/Company>/, '<Company></Company>').replace(/<Manager>[^<]*<\/Manager>/, ''));
  restyle(wb);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, wb.toBuffer());
  console.log('wrote', out);
}

if (require.main === module) {
  const [wbm, obm] = process.argv.slice(2);
  if (!wbm || !obm) { console.error('usage: node build/make-dmr-templates.js <wbm-sample.xlsx> <obm-sample.xlsx>'); process.exit(1); }
  const dir = path.join(__dirname, '..', 'src', 'stage2', 'dmr-templates');
  clean(wbm, path.join(dir, 'dmr-wbm.xlsx'));
  clean(obm, path.join(dir, 'dmr-obm.xlsx'));
}
module.exports = { DMR_DATA, INV_DATA };
