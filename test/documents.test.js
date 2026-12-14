'use strict';
// Programme documents (PDF and Excel laid out as issued): tables found by their headers, wrapped cells,
// tables continued on the next page, hole sizes matched to casings, and the whole import through to a revision.
const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const Units = require('../src/services/units');
const X = require('../src/services/extract');
const engine = require('../src/services/importer');
const { makePdf, row } = require('./pdfmaker');

async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}
const WELL = {
  name: 'KW-0201', well_number: '201', rig_name: 'Rig 9', client_name: 'Kuwait Oil Company', contractor_name: 'Drill Co',
  field: 'Burgan', location: 'Block 3', country: 'Kuwait', contract_ref: 'C-1', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-01-15', planned_td_m: Units.toCanonical(8034, 'depth', 'ft'), status: 'Planned', engineer_name: 'Sree',
};
const optsOf = (s) => ({ sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, edits: {} });

// A PDDP laid out like the issued PDF: logs table without depths, casing programme with a three-line header
// and wrapped type names, formation tops with wrapped mud types and names, continued on page 2.
function pddpPdf() {
  const p1 = [
    { x: 40, y: 30, text: 'Pre-Drilling Data Package', size: 14 },
    ...row(60, [[40, 'Open'], [90, 'Wireline']], 6), ...row(66, [[40, 'Hole'], [90, 'Logging'], [200, 'MWD/LWD Logging Tools']], 6), ...row(72, [[40, 'Size'], [90, 'Tools']], 6),
    ...row(84, [[40, '16"'], [90, 'NIL'], [200, 'MWD/Gyro']], 6),
    ...row(96, [[38, '12-1/4"'], [90, 'NIL'], [200, 'MWD/Gyro,GR at Bit']], 6),
    ...row(108, [[40, '8-1/2"'], [90, 'NIL'], [200, 'CAL,RES,GR']], 6),
    { x: 40, y: 140, text: '5. Casing', size: 10 },
    ...row(155, [[120, 'SET AT IN']], 6), ...row(161, [[125, 'FT']], 6),
    ...row(167, [[40, 'SIZES'], [80, 'TYPE'], [190, 'FORMATION'], [260, 'GRADE'], [300, 'WEIGHT(PPF)']], 6),
    ...row(173, [[118, 'MD'], [140, 'TVD']], 6),
    // 18-5/8" surface casing: type on two lines around the depth line.
    ...row(186, [[80, 'Surface'], [260, 'K-55'], [300, '87.5']], 6),
    ...row(192, [[40, '18-5/8"'], [118, '1072'], [140, '1072'], [190, 'DAMMAM']], 6),
    ...row(198, [[80, 'Casing']], 6),
    ...row(214, [[80, 'Intermediate'], [260, 'K-55'], [300, '68']], 6),
    ...row(220, [[40, '13-3/8"'], [118, '5885'], [140, '5825'], [190, 'MUTRIBA']], 6),
    ...row(226, [[80, 'Casing']], 6),
    ...row(242, [[80, 'Production'], [260, 'L-80'], [300, '43.5']], 6),
    ...row(248, [[40, '9-5/8"'], [118, '7184'], [140, '6964'], [190, 'TUBA']], 6),
    ...row(254, [[80, 'Casing']], 6),
    ...row(270, [[40, '7"'], [80, 'Liner'], [118, '8034'], [140, '7361'], [190, 'Landing Point'], [260, 'L-80'], [300, '26']], 6),
    { x: 40, y: 300, text: 'General Remarks', size: 6 },
    { x: 40, y: 330, text: '6. Seismic Horizons & Formation Tops', size: 10 },
    ...row(345, [[40, 'Formation'], [100, 'Drilling'], [150, 'TVD'], [220, 'Mud'], [280, 'Mud Type']], 6),
    ...row(351, [[40, 'Top'], [100, 'Depth(ft)'], [150, 'Depth(ft)'], [220, 'Weight(ppg))']], 6),
    ...row(366, [[40, 'DAMMAM'], [100, '1042'], [150, '1042'], [220, '9.5-9.6'], [280, 'Spud Mud']], 6),
    ...row(380, [[280, 'Gel']], 6), ...row(386, [[40, 'RUS'], [100, '1735'], [150, '1735'], [220, '8.7-9.2']], 6), ...row(392, [[280, 'Polymer']], 6),
    ...row(406, [[280, 'Gel']], 6), ...row(412, [[40, 'MUTRIBA'], [100, '5854.05'], [150, '5795'], [220, '8.7-9.2']], 6), ...row(418, [[280, 'Polymer']], 6),
  ];
  const p2 = [
    { x: 40, y: 30, text: 'Pre-Drilling Data Package', size: 14 },
    ...row(60, [[40, 'Formation'], [100, 'Drilling'], [150, 'TVD'], [220, 'Mud'], [280, 'Mud Type']], 6),
    ...row(66, [[40, 'Top'], [100, 'Depth(ft)'], [150, 'Depth(ft)'], [220, 'Weight(ppg))']], 6),
    ...row(80, [[280, 'OBM (70:30)']], 6), ...row(86, [[40, 'MISHRIF'], [100, '6335.59'], [150, '6250'], [220, '11.5-12.5']], 6), ...row(92, [[280, 'BARITE']], 6),
    ...row(106, [[280, 'OBM (70:30)']], 6), ...row(112, [[40, 'WARA'], [100, '7543.81'], [150, '7207'], [220, '12.5-12.9']], 6), ...row(118, [[280, 'BARITE']], 6),
    ...row(132, [[40, 'Landing'], [280, 'OBM (70:30)']], 6), ...row(138, [[100, '8034'], [150, '7361'], [220, '9.05-9.55']], 6), ...row(144, [[40, 'Point'], [280, 'BARITE']], 6),
    { x: 40, y: 170, text: 'Gas Hazards', size: 6 },
  ];
  return makePdf([p1, p2]);
}

// A mud programme laid out per hole interval, with a units line and values wrapped over three lines.
function mudProgrammePdf() {
  const interval = (size, system, from, to, casing, props) => [
    { x: 40, y: 30, text: `${size} Hole Interval - ${system}`, size: 12 },
    ...row(50, [[40, 'From'], [100, 'To (MD)'], [160, 'TVD'], [220, 'Casing Size']], 7),
    ...row(60, [[40, from], [100, to], [160, to], [220, casing]], 7),
    { x: 40, y: 80, text: 'Lithology (Top) (As per 2PP)', size: 7 },
    { x: 150, y: 100, text: 'Interval Drilling Fluids Properties', size: 9 },
    ...props,
    { x: 40, y: 200, text: 'Products Concentrations', size: 9 },
  ];
  const wbm = [
    ...row(112, [[40, 'MW:'], [80, 'PV :'], [120, 'YP:'], [160, 'Gels:'], [200, 'API FL:'], [240, 'pH:']], 6),
    ...row(120, [[40, 'ppg'], [80, 'cp'], [120, 'lb/100ft2'], [160, 'lb/100ft2'], [200, 'ml'], [240, 'RPM']], 6),
    ...row(132, [[160, '7/10']], 6),
    ...row(136, [[40, '8.9-9.5'], [80, 'ALAP'], [120, '28-35'], [200, '<20 cc'], [240, '9.5-10.5']], 6),
    ...row(140, [[160, '10/15']], 6),
  ];
  const obm = [
    ...row(108, [[200, 'Oil/Water']], 6),
    ...row(112, [[40, 'MW:'], [80, 'PV :'], [120, 'YP:'], [160, 'Gels:'], [200, 'HTHP FL:'], [240, 'ES:']], 6),
    ...row(116, [[200, 'Ratio']], 6),
    ...row(124, [[40, 'ppg'], [80, 'cp'], [120, 'lb/100ft2'], [160, 'lb/100ft2'], [200, 'ml'], [240, 'volts']], 6),
    ...row(134, [[40, '10.5-'], [160, '8-20']], 6),
    ...row(138, [[80, '15-50'], [120, '12-20'], [200, '3.0-1.8'], [240, '>=800']], 6),
    ...row(142, [[40, '17.0'], [160, '12-30']], 6),
  ];
  return makePdf([interval('28"', 'Gel Polymer Mud', '1,456 ft', '7,124 ft', '24"', wbm), interval('16"', 'OBM 80/20', '7,124 ft', '10,851 ft', '13-5/8"', obm)]);
}

// A PDDP workbook as issued: titles, merged cells, a hole-size table with depths, casing programme, formation tops.
async function pddpWorkbook() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['Pre-Drilling Data Package']);
  ws.mergeCells('A1:F1');
  ws.addRow(['Well Type', 'Development', null, 'Drilling Rig', 'SP-9']);
  ws.addRow([]);
  ws.addRow(['WL Logs:', 'Hole size', 'Wireline Logs', null, null, 'From', 'To']);
  ws.mergeCells('C4:E4');
  ws.addRow([null, '36"', 'No Open Hole Logging', null, null, 0, 583]);
  ws.mergeCells('C5:E5');
  ws.addRow([null, '16"', 'SGR-RES', null, null, 583, 8301]);
  ws.mergeCells('C6:E6');
  ws.addRow([null, '12-1/4"', 'No Open Hole Logging', null, null, 8301, 11729]);
  ws.mergeCells('C7:E7');
  ws.addRow([]);
  ws.addRow(['4. Formation Tops']);
  ws.addRow(['Formation Top', 'MD-KB', 'TVD-SS', 'TVD-KB', 'Uncertainty+/-', 'Est. Pore Press. ppg', 'Mud Weight ppg']);
  ws.addRow(['Dammam', 553, 67, 552.8, 50, 8.6, 9.6]);
  ws.addRow(['Zubair', 8101, -7481, 8100.8, 70, '8.7-8.9', '10.5-12']);
  ws.addRow(['Hith', 11699, -11079, 11698.8, 70, '15.4-17.5', '18.5-19.2']);
  ws.addRow([]);
  ws.addRow(['MUD TYPE', 'FROM', 'TO']);
  ws.addRow(['Mud Type:', 'Water Based', 'Surface', 'Zubair']);
  ws.addRow([null, 'Oil Based', 'Zubair', 11729]);
  ws.addRow([]);
  ws.addRow(['Casing Program', 'OD Size, (in)', 'Weight, (ppf)', 'Setting Depth, (ft)', 'Formation']);
  ws.addRow([null, 30, 196.1, 583, '30ft into Dammam']);
  ws.addRow([null, 13.625, 88.2, 8301, '200ft into Zubair']);
  ws.addRow([null, 10.75, 73.2, 11729, '30ft into Hith']);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

test('PDDP PDF: casing programme, inferred hole sizes, formation tops over two pages', async () => {
  const doc = (await engine.readDocument('a.pdf', pddpPdf())).doc;
  const [x] = X.extractPddp(doc);
  assert.strictEqual(x.unit, 'ft');
  assert.deepStrictEqual(x.sections.map((s) => [s.start, s.td, s.casing_size, s.hole_size]),
    [[0, 1072, 18.625, null], [1072, 5885, 13.375, 16], [5885, 7184, 9.625, 12.25], [7184, 8034, 7, 8.5]]);
  assert.match(x.sections[1].remarks, /Hole size 16" matched to the 13-3\/8" casing/);
  assert.match(x.sections[0].hole_section, /Surface Casing/);
  // Wrapped mud types ("Gel" / "Polymer") and names ("Landing" / "Point"); the table continues on page 2.
  assert.deepStrictEqual(x.formations.map((f) => f.name), ['DAMMAM', 'RUS', 'MUTRIBA', 'MISHRIF', 'WARA']);
  assert.strictEqual(x.formations[1].mud_type, 'Gel Polymer');
  assert.strictEqual(x.formations[3].mud_type, 'OBM (70:30) BARITE');
  assert.deepStrictEqual([x.sections[1].mud_system, x.sections[1].mud_weight], ['Gel Polymer', 9.2]);
  assert.deepStrictEqual([x.sections[3].mud_weight, x.sections[3].formations], [12.9, 'WARA']);
  assert.strictEqual(x.sections[2].formations, 'MISHRIF');
});

test('PDDP PDF imports into a draft revision and gives the formation tops to "Extract from PDDP"', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const s = await db.importStart('pddp', wellId, { name: 'BH-PDDP.pdf', bytes: pddpPdf() });
  assert.strictEqual(s.kind, 'pdf');
  assert.match(s.sheet, /^Read from document: hole sections/);
  assert.ok(s.sheets.some((x) => x.name === 'Page 1'), 'the original pages stay available for manual mapping');
  assert.ok(s.extraction.notes.some((n) => /Casing programme: 4 strings/.test(n)));
  assert.deepStrictEqual([s.units.start_md_m, s.units.hole_size_mm, s.units.mud_weight_kgm3], ['ft', 'in', 'ppg']);
  const pv = db.importPreview(s.token, optsOf(s));
  assert.deepStrictEqual([pv.summary.total, pv.summary.valid], [4, 4]);
  const res = await db.importCommit(s.token, { ...optsOf(s), mode: 'valid' });
  const prog = db.getProgramme(res.target_id);
  assert.strictEqual(prog.status, 'Draft');
  assert.strictEqual(prog.rows.length, 4);
  assert.ok(Math.abs(prog.rows[1].td_md_m - Units.toCanonical(5885, 'depth', 'ft')) < 1e-6);
  assert.ok(Math.abs(prog.rows[1].hole_size_mm - 16 * 25.4) < 1e-6);
  assert.ok(Math.abs(prog.rows[3].mud_weight_kgm3 - Units.toCanonical(12.9, 'mud_weight', 'ppg')) < 1e-6);
  assert.ok(prog.issues.some((i) => i.severity === 'error' && /hole size is missing/.test(i.message)), 'the surface hole size is left for the engineer');
  const ex = db.extractFormationsFromPddp(wellId);
  assert.match(ex.source, /Formation tops table in the PDDP/);
  assert.strictEqual(ex.approximate, false);
  assert.deepStrictEqual(ex.rows.map((r) => r.name), ['DAMMAM', 'RUS', 'MUTRIBA', 'MISHRIF', 'WARA']);
  assert.ok(Math.abs(ex.rows[0].top_md_m - 1042 * 0.3048) < 1e-3);
  assert.strictEqual(ex.rows[3].expected_mud_system, 'OBM (70:30) BARITE');
  // The original PDF is stored with the import.
  const hist = db.listImportHistory({ wellId, module: 'pddp' });
  assert.strictEqual(hist[0].original_name, 'BH-PDDP.pdf');
});

test('mud programme PDF: one row per hole interval, wrapped values, units line, gels and decreasing limits', async () => {
  const doc = (await engine.readDocument('m.pdf', mudProgrammePdf())).doc;
  const x = X.extractMudProgramme(doc);
  assert.strictEqual(x.intervals.length, 2);
  const [a, b] = x.intervals;
  assert.deepStrictEqual([a.hole_section, a.mud_system, a.start, a.end, a.mw_min, a.mw_max], ['28" hole', 'Gel Polymer Mud', 1456, 7124, 8.9, 9.5]);
  assert.deepStrictEqual([a.pv, a.yp, a.gel10s, a.gel10m, a.api_fl], ['N/C', '28-35', '7-10', '10-15', '<20']);
  assert.strictEqual(a.ph, '9.5-10.5', 'pH has its own column');
  assert.deepStrictEqual([b.mw_min, b.mw_max, b.pv, b.gel10s, b.gel10m, b.owr, b.es], [10.5, 17, '15-50', '8-20', '12-30', null, '>=800']);
  assert.strictEqual(b.hthp_fl, '<3.0');
  assert.match(b.guidelines, /HTHP fluid loss 3\.0 reducing to 1\.8/);

  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const s = await db.importStart('mudprog', wellId, { name: 'MudProgram.pdf', bytes: mudProgrammePdf() });
  assert.match(s.sheet, /mud programme intervals/);
  const pv = db.importPreview(s.token, optsOf(s));
  assert.deepStrictEqual([pv.summary.total, pv.summary.valid, pv.summary.rejected], [2, 2, 0]);
  const res = await db.importCommit(s.token, { ...optsOf(s), mode: 'valid' });
  const mp = db.getMudProgramme(res.target_id);
  assert.strictEqual(mp.rows.length, 2);
  assert.ok(Math.abs(mp.rows[1].mw_max_kgm3 - Units.toCanonical(17, 'mud_weight', 'ppg')) < 1e-6);
  assert.ok(Math.abs(mp.rows[0].yp_max_pa - Units.toCanonical(35, 'stress', 'lb/100ft2')) < 1e-6);
});

test('PDDP workbook laid out as a document: hole sizes with depths, merged cells, mud types by formation', async () => {
  const doc = (await engine.readDocument('w.xlsx', await pddpWorkbook())).doc;
  const [x] = X.extractPddp(doc);
  assert.deepStrictEqual(x.sections.map((s) => [s.hole_size, s.start, s.td, s.casing_size]), [[36, 0, 583, 30], [16, 583, 8301, 13.625], [12.25, 8301, 11729, 10.75]]);
  assert.deepStrictEqual(x.sections.map((s) => s.mud_system), ['Water Based', 'Water Based', 'Oil Based']);
  assert.deepStrictEqual(x.sections.map((s) => s.mud_weight), [9.6, 12, 19.2]);
  assert.match(x.sections[1].remarks, /200ft into Zubair/);
  // The same workbook imported for the formation database.
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const s = await db.importStart('formations', wellId, { name: 'PDDP.xlsx', bytes: await pddpWorkbook() });
  assert.match(s.sheet, /formation tops/);
  const pv = db.importPreview(s.token, optsOf(s));
  assert.deepStrictEqual([pv.summary.total, pv.summary.valid], [3, 3]);
});

test('scanned PDFs and modules without document import are refused with a message', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const blank = makePdf([[]]);
  await assert.rejects(db.importStart('pddp', wellId, { name: 'scan.pdf', bytes: blank }), /no readable text: it looks like a scanned image/);
  await assert.rejects(db.importStart('inventory', wellId, { name: 'list.pdf', bytes: pddpPdf() }), /can be imported from Excel only/);
  const notProgramme = makePdf([[{ x: 40, y: 40, text: 'Daily report summary with no programme tables in it at all.', size: 10 }]]);
  await assert.rejects(db.importStart('mudprog', wellId, { name: 'x.pdf', bytes: notProgramme }), /No approved mud programme tables were found/);
  const specs = db.importSpecsList();
  assert.deepStrictEqual(specs.filter((x) => x.pdf).map((x) => x.module).sort(), ['bha', 'formations', 'mudprog', 'pddp']);
});
