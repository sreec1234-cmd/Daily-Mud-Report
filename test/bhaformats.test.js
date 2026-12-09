'use strict';
// BHA tallies in their own layouts: rig BHA worksheets, joint-by-joint tallies with merged cells, directional BHA
// sheets with gauge/body ODs, design-software exports on a hidden sheet, work string PDF reports and pictures.
// Synthetic look-alike layouts only: no real well data.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const X = require('../src/services/bhaextract');
const OCR = require('../src/services/ocr');
const { makePdf } = require('./pdfmaker');

const IN = 25.4; const FT = 0.3048; const LBFT = 1.48816394357;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const WELL = {
  name: 'KW-0402', well_number: '402', rig_name: 'Rig 4', client_name: 'Operator A', contractor_name: 'Drill Co',
  field: 'Field A', location: 'Block 1', country: 'Kuwait', contract_ref: 'C-1', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-03-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Test Engineer',
};
async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return { db, wellId: db.saveWellMaster(WELL) };
}
async function book(build) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
// Imports the extracted sheet (or the one named) and returns the preview and the stored BHA.
async function importBha(db, wellId, name, bytes, sheet = null) {
  const s = await db.importStart('bha', wellId, { name, bytes });
  const set = sheet ? db.importSheetSetup(s.token, { sheet }) : s;
  const opts = { sheet: set.sheet, headerRow: set.headerRow, mapping: set.mapping, units: set.units, edits: {}, options: {} };
  const preview = db.importPreview(s.token, opts);
  const res = await db.importCommit(s.token, { ...opts, mode: 'valid' });
  return { s, preview, bha: db.getBha(res.target_id) };
}
const totalFt = (b) => b.components.reduce((a, c) => a + c.length_m * (c.quantity || 1), 0) / FT;

test('values: fractions, inches marks, gauge/body pairs and sizes in descriptions', () => {
  assert.equal(X.parseNum('6-3/4"'), 6.75);
  assert.equal(X.parseNum('8 1/4"'), 8.25);
  assert.equal(X.parseNum('81/4"'), 8.25);
  assert.equal(X.parseNum('2.143"'), 2.143);
  assert.equal(X.parseNum('1,314.70'), 1314.7);
  assert.equal(X.parseNum('-'), null);
  assert.deepEqual(X.parseDia('15.75/9.5'), { d: 9.5, gauge: 15.75 });
  assert.deepEqual(X.parseDia('3/4'), { d: 0.75, gauge: null });
  assert.equal(X.sizeIn('16" DEEP BIT(NEW)'), 16);
  assert.equal(X.sizeIn('9 1/2" MOTOR'), 9.5);
  assert.equal(X.sizeIn('8-1/2" PDC'), 8.5);
  assert.equal(X.classifyHeader('TotalAccumLength'), 'cum');
  assert.equal(X.classifyHeader('Total.WT'), 'ignore');
  assert.equal(X.classifyHeader('FISH NECK OD'), 'ignore');
  assert.equal(X.classifyHeader('MaxOD'), 'gauge');
  assert.equal(X.classifyHeader('op (in)'), 'od'); // OCR reading of "OD (in)"
  assert.equal(X.classifyHeader('Lbs/ft'), 'weight');
  assert.equal(X.classifyHeader('weight Lbs'), 'ignore');
});

// Rig BHA worksheet: one BHA per sheet, joint by joint, bit nozzles in the box column, filler lines, TOTAL, signatures.
function rigSheet(wb, name, { bit, collars }) {
  const ws = wb.addWorksheet(name);
  ws.getCell('E1').value = 'BHA WORKSHEET';
  ws.getCell('C5').value = 'RIG:'; ws.getCell('D5').value = 'RIG-9';
  ws.getCell('C7').value = 'AREA:'; ws.getCell('D7').value = 'NORTH';
  ws.getRow(13).values = ['#', 'Stand', 'TOOL', 'LENGTH', 'TOTAL', 'SERIAL  NUMBER', 'PIN', 'BOX', 'O.D.', 'I.D.', 'FISH NECK OD', 'FISHING  LENGTH', 'PPF', 'TOTAL BHA WT.'];
  const rows = [
    [null, null, bit, 1.5, null, 'B-1', '6 5/8 Reg', '3X18', '17 1/2"', null, null, null, 150],
    [null, null, 'BIT SUB W/ FLOAT', 3, null, 'S-1', '6 5/8 Reg', '7 5/8 Reg', '9 1/2"', '3"', '9 1/2"', 'SLICK', 220],
  ];
  for (let i = 0; i < collars; i++) rows.push([i + 1, i % 3 === 2 ? Math.floor(i / 3) + 1 : 'X', '9 1/2" DC', 30 + (i % 3) * 0.5, null, `DC-${i + 1}`, '7 5/8 Reg', '7 5/8 Reg', '9 1/2"', '3"', '9 1/2"', 2.5, 220]);
  rows.push([null, null, 'X/O', 2, null, 'XO-1', '7 5/8 Reg', '6 5/8 REG', '8"', '3"', '8"', 'SLICK', 150]);
  rows.push([1, 'X', '8" JARS', 30, null, 'J-1', '6 5/8 REG', '6 5/8 REG', '8"', '3"', '8"', 1, 150]);
  let cum = 0;
  rows.forEach((r, k) => { cum += r[3]; r[4] = cum; ws.getRow(14 + k).values = r; });
  for (let k = 0; k < 4; k++) ws.getRow(14 + rows.length + k).values = [null, null, null, null, cum]; // filler lines
  ws.getRow(18 + rows.length).values = [null, null, 'TOTAL', null, cum];
  ws.getRow(19 + rows.length).values = [null, null, 'RIG SUPERVISOR', 'A. PERSON', null, null, null, null, 'OPERATOR:', 'B. PERSON'];
  ws.getCell('C3000').value = ' '; // stray cell far below the table
  return cum;
}

test('rig BHA worksheets: one BHA per sheet, joints grouped, nozzles noted, filler and totals ignored', async () => {
  const { db, wellId } = await setup();
  let tot1; let tot2;
  const bytes = await book((wb) => { tot1 = rigSheet(wb, 'BHA #1 - 17.5in Slick', { bit: '17 1/2" TCI BIT', collars: 6 }); tot2 = rigSheet(wb, 'BHA #2 - 17.5in Stiff', { bit: '17 1/2" KYM PDC', collars: 3 }); });
  const s = await db.importStart('bha', wellId, { name: 'rig.xlsx', bytes });
  const read = s.sheets.filter((x) => x.extracted).map((x) => x.name);
  assert.deepEqual(read, ['BHA #1 - 17.5in Slick (BHA read)', 'BHA #2 - 17.5in Stiff (BHA read)']);
  const { preview, bha } = await importBha(db, wellId, 'rig.xlsx', bytes);
  assert.equal(preview.summary.rejected, 0);
  assert.equal(bha.name, 'BHA #1 - 17.5in Slick (rig.xlsx)');
  const c = bha.components;
  assert.equal(c.length, 5);
  assert.equal(c[0].component_type, 'Bit'); near(c[0].od_mm, 17.5 * IN); assert.match(c[0].notes, /Nozzles 3X18/);
  assert.equal(c[0].connection, '6 5/8 Reg');
  assert.equal(c[2].quantity, 6); assert.equal(c[2].component_type, 'Drill collar');
  near(c[2].length_m, (30 + 30.5 + 31 + 30 + 30.5 + 31) / 6 * FT, 1e-9);
  assert.equal(c[2].serial_no, 'DC-1, DC-2, DC-3, DC-4, DC-5, DC-6');
  near(c[2].weight_kgm, 220 * LBFT, 1e-9);
  assert.equal(c[4].component_type, 'Jar');
  near(totalFt(bha), tot1, 1e-9);
  const second = await importBha(db, wellId, 'rig.xlsx', bytes, 'BHA #2 - 17.5in Stiff (BHA read)');
  near(totalFt(second.bha), tot2, 1e-9);
  assert.equal(second.bha.components[2].quantity, 3);
});

test('joint-by-joint tally with merged names, two-line headers, inch marks, and a closing note line', async () => {
  const { db, wellId } = await setup();
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('BHA');
    ws.mergeCells('A1:L1'); ws.getCell('A1').value = 'RIG-7 BHA';
    ws.getCell('B3').value = 'BHA Length:'; ws.getCell('D3').value = 250.5; ws.getCell('E3').value = 'ft';
    ws.getRow(5).values = ['Rack No.', 'Std No.', 'Items', 'Length ft', 'Total Length', 'Serial\nNumber', 'Pin', 'Box', 'OD\n(in)', 'ID\n(in)', 'Lbs/ft', 'weight Lbs'];
    const lines = [
      ['8 1/2" PDC Bit', 0.75, 'P1', '4-1/2" REG', '', '8-1/2"', '', 60],
      ['6 3/4" Motor', 28.25, 'M1', '4-1/2" IF', '4-1/2" IF', '6-3/4"', '2.143"', 100],
      ['5" HWDP1', 31, 'H1', '4-1/2" IF', '4-1/2" IF', '5"', '3"', 49.3],
      ['5" HWDP2', 30.5, 'H2', '4-1/2" IF', '4-1/2" IF', '5"', '3"', 49.3],
      ['5" HWDP3', 30, 'H3', '4-1/2" IF', '4-1/2" IF', '5"', '3"', 49.3],
      ['Drilling Jar', 30, 'J1', '4-1/2" IF', '4-1/2" IF', '6 1/2"', '2 3/4"', 90],
      ['5" HWDP4', 100 - 49.5, 'H4', '4-1/2" IF', '4-1/2" IF', '5"', '3"', 49.3],
    ];
    let cum = 0;
    lines.forEach((l, k) => {
      const r = 6 + k; cum += l[1];
      // The name is merged across the rack, stand and item columns on the BHA lines; joint lines put a rack number first.
      if (/HWDP/.test(l[0])) { ws.getCell(`A${r}`).value = 3; ws.mergeCells(`B${r}:C${r}`); ws.getCell(`B${r}`).value = l[0]; } else { ws.mergeCells(`A${r}:C${r}`); ws.getCell(`A${r}`).value = l[0]; }
      ws.getCell(`D${r}`).value = l[1]; ws.getCell(`E${r}`).value = cum; ws.getCell(`F${r}`).value = l[2];
      ws.getCell(`G${r}`).value = l[3]; ws.getCell(`H${r}`).value = l[4] || null; ws.getCell(`I${r}`).value = l[5]; ws.getCell(`J${r}`).value = l[6] || null; ws.getCell(`K${r}`).value = l[7];
    });
    ws.mergeCells('A14:L14'); ws.getCell('A14').value = 'F/C: 1000-1002 ft';
    ws.getRow(16).values = [null, '5" HWDP9', null, 31, 31];
  });
  const { preview, bha } = await importBha(db, wellId, 'tally.xlsx', bytes);
  assert.equal(preview.summary.rejected, 0);
  const c = bha.components;
  assert.deepEqual(c.map((x) => x.component_type), ['Bit', 'Motor', 'HWDP', 'Jar', 'HWDP']);
  assert.equal(c[2].description, '5" HWDP'); assert.equal(c[2].quantity, 3); near(c[2].length_m, 30.5 * FT, 1e-9);
  near(c[1].od_mm, 6.75 * IN, 1e-9); near(c[1].id_mm, 2.143 * IN, 1e-9);
  near(c[3].id_mm, 2.75 * IN, 1e-9);
  assert.equal(c[1].connection, '4-1/2" IF');
  near(totalFt(bha), 0.75 + 28.25 + 31 + 30.5 + 30 + 30 + 50.5, 1e-9);
});

test('directional BHA sheet: gauge/body OD, bit size from its name, remarks, back-up section left out', async () => {
  const { db, wellId } = await setup();
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('Directional BHA');
    ws.getCell('C3').value = '12 1/4" DIRECTIONAL BHA';
    ws.getRow(7).values = ['No.', 'Rack No.', 'Tool', 'Length', 'Total', 'Serial Number', 'Stand No.', 'Pin', 'Box', 'O.D.', 'I.D.', 'Total.WT', null];
    ws.getRow(8).values = [1, 'VENDOR', '12 1/4" BIT', 1.2, 1.2, 'B9', null, '6 5/8"REG', 'NOZZLE: 6*14', null, null, 0.2];
    ws.getRow(9).values = [2, 'VENDOR', '8" MOTOR', 30, 31.2, 'M9', 'Float valve fitted', '6-5/8 REG', '6-5/8 REG', '12/8', 5.5, 3.1];
    ws.getRow(10).values = [3, 'VENDOR', '12" Stabilizer', 6, 37.2, 'S9', null, '6-5/8 REG', '6-5/8 REG', '12/8', 3, 3.8];
    ws.getRow(11).values = [4, 'RIG', '6 5/8" HWDP', 31, 68.2, 'H-1', 1, '6-5/8 FH', '6-5/8 FH', 6.625, 4.5, 5, 'F/C TOP@60'];
    ws.getRow(12).values = [5, 'RIG', '6 5/8" HWDP', 30, 98.2, 'H-2', 1, '6-5/8 FH', '6-5/8 FH', 6.625, 4.5, 6.2];
    ws.mergeCells('B20:L20'); ws.getCell('B20').value = 'BACK UP 5" HWDP';
    ws.getRow(21).values = [null, 12, '5" HWDP', 30, 30, 4, '4 1/2 IF', '4 1/2 IF', 5, 3, 'X-1'];
  });
  const { preview, bha } = await importBha(db, wellId, 'dir.xlsx', bytes);
  assert.equal(preview.summary.rejected, 0);
  const c = bha.components;
  assert.equal(c.length, 4);
  near(c[0].od_mm, 12.25 * IN, 1e-9); assert.match(c[0].notes, /Nozzles 6\*14/);
  near(c[1].od_mm, 8 * IN, 1e-9); assert.match(c[1].notes, /Gauge 12 in/); assert.match(c[1].notes, /Float valve fitted/);
  assert.ok(!/VENDOR/.test(c[1].notes));
  assert.equal(c[3].quantity, 2); assert.match(c[3].notes, /F\/C TOP@60/);
  near(totalFt(bha), 98.2, 1e-9);
});

test('design-software export: clean table on a hidden sheet, units row, top-down, count, max OD as tool joint', async () => {
  const { db, wellId } = await setup();
  const bytes = await book((wb) => {
    const vis = wb.addWorksheet('BHA Design');
    vis.getCell('A1').value = 'BHA Design'; vis.getCell('B5').value = 'Component'; vis.getCell('F5').value = 'Gauge OD';
    const ws = wb.addWorksheet('BHADesignDrillstring', { state: 'hidden' });
    ws.getRow(1).values = ['Order', 'Name', 'Count', 'TopConnection', 'BottomConnection', 'OuterDiameter', 'InnerDiameter', 'Length', 'TotalLength', 'TotalAccumLength', 'NominalWeight', 'TotalWeight', 'MaxOD'];
    ws.getRow(2).values = [null, null, null, null, null, 'in', 'in', 'ft', 'ft', 'ft', 'lb/ft', 'lbm', 'in'];
    const rows = [
      [4, 'Drill Pipe', 1, 'NC50', 'NC50', 5, 4.276, 31, 31, null, 19.5, null, 6.625],
      [3, 'Heavy Weight Drill Pipe', 10, 'NC50', 'NC50', 5, 3, 31, 310, null, 49.3, null, 6.5],
      [2, 'Rotary-Steerable System', 1, 'NC50', '4-1/2 REG', 6.75, 2.5, 25, 25, null, 110, null, 8.4],
      [1, 'PDC Bit', 1, '4-1/2 REG', '-', 8.5, 1.5, 1, 1, null, 80, null, 8.5],
    ];
    let cum = 0;
    for (let k = rows.length - 1; k >= 0; k--) { cum += rows[k][8]; rows[k][9] = cum; }
    rows.forEach((r, k) => { ws.getRow(3 + k).values = r; });
  });
  const { preview, bha } = await importBha(db, wellId, 'design.xlsx', bytes);
  assert.equal(preview.summary.rejected, 0);
  assert.ok(preview.general.some((g) => /top down/.test(g.message)));
  const c = bha.components;
  assert.deepEqual(c.map((x) => x.component_type), ['Bit', 'RSS', 'HWDP', 'Drill pipe']);
  assert.equal(c[2].quantity, 10); near(c[2].length_m, 31 * FT, 1e-9); near(c[2].tj_od_mm, 6.5 * IN, 1e-9);
  assert.match(c[1].notes, /Max OD 8.4/);
  near(totalFt(bha), 367, 1e-9);
});

test('work string PDF report: numbered rows with connections, item and total lengths, top-down', async () => {
  const { db, wellId } = await setup();
  const x = [30, 50, 200, 230, 280, 330, 370, 400, 430, 460, 490, 520, 550];
  const line = (y, cells) => cells.map((t, i) => ({ x: x[i], y, text: String(t), size: 7 })).filter((t) => t.text !== '');
  const pdf = makePdf([[
    { x: 30, y: 30, text: "Work String: 12 1/4'' Motor BHA", size: 10 },
    ...line(60, ['#', 'ItemDescription', 'Qty', '', '', 'OD', 'ID', 'OD', 'Item', 'Total', 'Total Accum.']),
    ...line(70, ['', '', '', 'Bottom', 'Top', 'in', 'in', 'in', 'ft', 'ft', 'ft', 'lb/ft', 'lbm']),
    ...line(84, ['4', 'Drill Pipe', '100', 'NC50', 'NC50', '5.000', '4.276', '6.625', '31.00', '3100.00', '3236.00', '19.50', '60450.00']),
    ...line(96, ['3', 'Drill Collar', '3', '6-5/8 REG', '6-5/8 REG', '8.000', '2.813', '8.000', '30.00', '90.00', '136.00', '147.00', '13230.00']),
    ...line(108, ['2', 'Drilling Motor', '1', '6-5/8 REG', '6-5/8 REG', '8.000', '2.500', '12.000', '45.00', '45.00', '46.00', '120.00', '5400.00']),
    ...line(120, ['1', 'PDC Bit', '1', '-', '6-5/8 REG', '12.250', '3.000', '12.250', '1.00', '1.00', '1.00', '200.00', '200.00']),
  ]]);
  const { preview, bha } = await importBha(db, wellId, 'ws.pdf', pdf);
  assert.equal(preview.summary.rejected, 0);
  const c = bha.components;
  assert.deepEqual(c.map((x) => x.component_type), ['Bit', 'Motor', 'Drill collar', 'Drill pipe']);
  assert.equal(c[3].quantity, 100); near(c[3].tj_od_mm, 6.625 * IN, 1e-9);
  assert.match(c[1].notes, /Max OD 12/);
  near(totalFt(bha), 3236, 1e-9);
  assert.equal(bha.source, 'pdf');
});

test('picture: the ruled grid of a table is found (cells located from the lines)', () => {
  // A white picture with a 3-column, 4-row grid of black lines.
  const { PNG } = require('pngjs');
  const W = 300; const H = 130;
  const png = new PNG({ width: W, height: H });
  png.data.fill(255);
  const dark = (x, y) => { const k = (y * W + x) * 4; png.data[k] = 0; png.data[k + 1] = 0; png.data[k + 2] = 0; };
  for (const y of [10, 40, 70, 100, 120]) for (let x = 10; x <= 290; x++) dark(x, y);
  for (const x of [10, 100, 200, 290]) for (let y = 10; y <= 120; y++) dark(x, y);
  const img = OCR.decode('grid.png', PNG.sync.write(png));
  const grids = OCR.findGrids(img);
  assert.equal(grids.length, 1);
  assert.equal(grids[0].v.length, 4);
  assert.equal(grids[0].strips.length, 4);
});

test('a picture without a ruled table is refused with a clear message, and other imports refuse pictures', async () => {
  const { db, wellId } = await setup();
  const { PNG } = require('pngjs');
  const png = new PNG({ width: 50, height: 50 }); png.data.fill(255);
  await assert.rejects(db.importStart('bha', wellId, { name: 'blank.png', bytes: PNG.sync.write(png) }), /No ruled table/);
  await assert.rejects(db.importStart('casing', null, { name: 'blank.png', bytes: PNG.sync.write(png) }), /cannot be imported from a picture/);
});
