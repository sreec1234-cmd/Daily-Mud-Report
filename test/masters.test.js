'use strict';
// Pit fluid colours and master lists kept in their own layout: engineers roster, product list, OBM price
// list, planned wellpath report and a mud programme laid out one interval per page. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const Units = require('../src/services/units');
const X = require('../src/services/extract');
const engine = require('../src/services/importer');
const { makePdf, row } = require('./pdfmaker');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}
const WELL = {
  name: 'KW-0301', well_number: '301', rig_name: 'Rig 3', client_name: 'Operator A', contractor_name: 'Drill Co',
  field: 'Field A', location: 'Block 1', country: 'Kuwait', contract_ref: 'C-1', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-03-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Test Engineer',
};
async function book(build) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function run(db, module, wellId, name, bytes) {
  const s = await db.importStart(module, wellId, { name, bytes });
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, edits: {}, options: {} };
  const preview = db.importPreview(s.token, opts);
  const res = await db.importCommit(s.token, { ...opts, mode: 'valid' });
  return { s, preview, res };
}

// ---------------- pit colours ----------------
test('pit colours follow the fluid type, can be changed, and a pit can keep its own colour', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const types = db.listFluidTypes();
  const by = Object.fromEntries(types.map((t) => [t.code, t]));
  assert.deepEqual(['OBM', 'SBM', 'WBM', 'CF'].map((c) => by[c].color), ['#5c3a1e', '#c49a6c', '#fff3a3', '#add8e6']);
  db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2, working_capacity_m3: 27, fluid_type_id: by.OBM.id });
  db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2, working_capacity_m3: 27, fluid_type_id: by.CF.id, color: '#123456' });
  let pits = db.listPits(wellId).pits;
  assert.deepEqual(pits.map((p) => [p.fluid_type, p.display_color]), [['Oil Based Mud', '#5c3a1e'], ['Completion Fluid', '#123456']]);
  // Changing the fluid colour recolours its pits (not the one with its own colour).
  db.saveFluidType({ ...by.OBM, color: '#402010' });
  db.saveFluidType({ ...by.CF, color: '#99ccee' });
  pits = db.listPits(wellId).pits;
  assert.deepEqual(pits.map((p) => p.display_color), ['#402010', '#123456']);
  assert.throws(() => db.saveFluidType({ name: 'Brine', color: 'blue' }), /colour code/);
  assert.throws(() => db.savePit(wellId, { pit_code: 'P3', name: 'X', shape: 'Rectangular', length_m: 1, width_m: 1, height_m: 1, working_capacity_m3: 1, color: 'red' }), /colour/i);
  const brine = db.saveFluidType({ name: 'Brine', code: 'BR', color: '#cfe8ff' });
  assert.ok(db.listFluidTypes().some((t) => t.id === brine && t.color === '#cfe8ff'));
});

// ---------------- engineers ----------------
function rosterBook() {
  return book((wb) => {
    const month = wb.addWorksheet('November');
    month.addRow(['Field Engineers Roster']);
    month.addRow(['S/N', 'Name', 'Position', '1', '2', '3']);
    month.addRow([1, 'Engineer One', 'Mud Supervisor', 'R', 'R', 'R']);
    month.addRow([2, 'Engineer Four', 'Mud Engineer', 'R', 'O', 'O']);
    month.addRow([]);
    month.addRow([null, 'Prepared by', 'Operations Manager']);
    const db = wb.addWorksheet('Employee database');
    db.state = 'hidden';
    db.addRow(['Emp. ID', 'Employee Name', 'Position', 'Work Location', 'E-mail', 'Mobile', 'Nationality']);
    db.addRow([101, 'Engineer  One ', 'Mud Supervisor', 'Rig', 'one@example.com', '+000 1', 'Country A']);
    db.addRow([102, 'Engineer Two', 'Mud Engineer', 'Rig', null, null, 'Country B']);
    db.addRow(['', 'Engineer Three', 'Operations Coordinator', 'Office', null, null, null]);
  });
}
test('engineers: roster workbook read from its hidden employee sheet, updated by ID, listed and undone', async () => {
  const db = await adminDb();
  const bytes = await rosterBook();
  const { s, preview, res } = await run(db, 'engineers', null, 'Engineers.xlsm', bytes);
  assert.match(s.sheet, /engineers \(Employee database\)/);
  assert.ok(s.extraction.notes.some((n) => /Engineer Four/.test(n) && /only on the monthly sheets/.test(n)), 'people only on a roster sheet are added and named');
  assert.deepEqual([preview.summary.total, preview.summary.valid], [4, 4]);
  assert.equal(res.summary.imported, 4);
  const list = db.listEngineers();
  assert.deepEqual(list.map((e) => [e.employee_id, e.full_name, e.position]), [[null, 'Engineer Four', 'Mud Engineer'], ['101', 'Engineer One', 'Mud Supervisor'], [null, 'Engineer Three', 'Operations Coordinator'], ['102', 'Engineer Two', 'Mud Engineer']]);
  assert.equal(list.find((e) => e.employee_id === '101').email, 'one@example.com');
  // The well form offers them with their ID.
  assert.ok(db.wellLookups().personnel.some((p) => p.employee_id === '102'));
  // Same ID twice is refused; a second import updates instead of adding.
  assert.throws(() => db.saveEngineer({ employee_id: '101', full_name: 'Someone Else' }), /already used by Engineer One/);
  const again = await run(db, 'engineers', null, 'Engineers.xlsm', bytes);
  assert.deepEqual([again.res.summary.imported, again.res.summary.updated], [0, 4]);
  const two = list.find((e) => e.employee_id === '102');
  db.setEngineerActive(two.id, false);
  assert.equal(db.listEngineers().length, 3);
  assert.equal(db.listEngineers({ includeInactive: true }).length, 4);
  db.undoImport(again.res.batchId || db.listImportHistory({ module: 'engineers' })[0].id);
  db.undoImport(db.listImportHistory({ module: 'engineers' }).find((b) => b.status === 'committed').id);
  assert.equal(db.listEngineers({ includeInactive: true }).length, 0);
});

// Monthly rota sheets: title rows with month, year and the day-code legend, one column per day, totals and remarks.
function rotaBook() {
  return book((wb) => {
    const db = wb.addWorksheet('Employee database');
    db.state = 'hidden';
    db.addRow(['S/No', 'Name ', 'Employee ID', 'Position', 'Work Location']);
    db.addRow([1, 'Engineer Alpha Long', 701, 'Mud Supervisor', 'Rig']);
    db.addRow([2, 'Engineer Bravo', 702, 'Operations Coordinator', 'Rig']);
    const month = (name, monthText, year, people, withStb) => {
      const ws = wb.addWorksheet(name); ws.state = 'hidden';
      ws.addRow(['Department', 'Operations', 'MONTHLY CONSOLIDATION', 'KJ', 'Kuwait Job/Rig days']);
      ws.addRow(['Month', monthText, null, 'KO', 'Kuwait Office/Training']);
      ws.addRow(['Year', year, null, 'D', 'Days off']);
      if (withStb) ws.addRow([null, null, null, 'STB', 'Kuwait Standby']);
      const codes = withStb ? ['KJ', 'KO', 'STB', 'D'] : ['KJ', 'KO', 'D'];
      // The name column is headed with a person's name, as in a copied sheet.
      ws.addRow(['Sr.No.', 'Engineer Bravo', 'Work Location', 'ID', 'Position', ...Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(1900, 0, i + 1))), ...codes, 'Total Days']);
      people.forEach(([name, id, pos, days, remark], i) => {
        const tot = codes.map((c) => days.filter((d) => d === c).length);
        ws.addRow([i + 1, name, 'Rig', id, pos, ...days, ...tot, days.filter(Boolean).length, remark]);
      });
      ws.addRow([]);
      ws.addRow([null, 'OPERATIONS MANAGER SIGNATURE', null, 'HR /ADMIN']);
    };
    const jan = [...Array(20).fill('KJ'), ...Array(11).fill('D')];
    const feb = [...Array(10).fill('D'), ...Array(18).fill('KJ'), null, null, null];
    month('Jan-24', 'January', 2024, [['Engineer Alpha Long', 701, 'Mud Supervisor', jan, 'Office support'], ['Engineer Charlie', 704, 'Mud Supervisor', jan]]);
    // Copied sheet: title says January, the sheet name says February; a name typed another way.
    month('February 2024', 'January', 2024, [['Engineer Alpha Lnog', null, 'Mud Supervisor', feb], ['Engineer Bravo', 702, 'Operations Coordinator', [...feb.slice(0, 27), 'STB']]], true);
    const sum = wb.addWorksheet('Total Working Days'); sum.state = 'hidden';
    sum.addRow(['Sr.No.', 'Engineer Name', null, 'KJ', 'KO', 'D', 'Total Days']);
    sum.addRow([1, 'Engineer Alpha Long', null, 38, 0, 21, 59]);
    const now = wb.addWorksheet('October-26');
    now.addRow(['Sr.No.', 'Engineer Name', 'Work Location', 'ID', 'Position']);
    now.addRow([1, 'Engineer Bravo', 'Rig', 702, 'Operations Coordinator']);
    now.addRow([2, 'Engineer Delta', 'Rig', 'Mud Supervisor', null]);
  });
}

test('engineers workbook: everyone on every sheet, and the rota of each month with day codes, totals and remarks', async () => {
  const db = await adminDb();
  const bytes = await rotaBook();
  const { s, preview, res } = await run(db, 'engineers', null, 'Engineers.xlsm', bytes);
  const notes = s.extraction.notes.join('\n');
  assert.match(notes, /2 more people found only on the monthly sheets and added: Engineer Charlie \(704\), Engineer Delta \(no ID\)/);
  assert.match(notes, /"Engineer Alpha Lnog" \(sheet February 2024\) taken as Engineer Alpha Long \(701\)/);
  assert.match(notes, /Monthly rota read from 2 sheets, January 2024 to February 2024/);
  assert.match(notes, /"February 2024" says January 2024 inside; taken as February 2024/);
  assert.match(notes, /names only \(no daily rota\): October-26/);
  assert.deepEqual([preview.summary.total, res.summary.imported], [4, 4]);
  const eng = db.listEngineers();
  const delta = eng.find((e) => e.full_name === 'Engineer Delta');
  assert.deepEqual([delta.employee_id, delta.position], [null, 'Mud Supervisor'], 'a position typed in the ID column is the position');
  const alpha = eng.find((e) => e.employee_id === '701');
  assert.equal(alpha.rota_months, 2);
  const rota = db.listEngineerRota(alpha.id);
  assert.deepEqual(rota.map((r) => [r.year, r.month]), [[2024, 2], [2024, 1]]);
  assert.equal(rota[1].days.length, 31);
  assert.equal(rota[0].days.length, 29, 'February 2024 has 29 days');
  assert.deepEqual(rota[1].totals, { KJ: 20, KO: 0, D: 11 });
  assert.deepEqual([rota[1].total_days, rota[1].remarks, rota[1].sheet_name], [31, 'Office support', 'Jan-24']);
  assert.deepEqual(rota[0].legend, { KJ: 'Kuwait Job/Rig days', KO: 'Kuwait Office/Training', D: 'Days off', STB: 'Kuwait Standby' });
  const bravoFeb = db.listRotaMonth(2024, 2).find((r) => r.employee_id === '702');
  assert.deepEqual([bravoFeb.days[27], bravoFeb.totals.STB], ['STB', 1]);
  assert.deepEqual(db.listRotaMonths().map((m) => [m.year, m.month, m.engineers]), [[2024, 2, 2], [2024, 1, 2]]);
  // Importing again replaces each month; undoing that brings the first import's months back.
  const again = await run(db, 'engineers', null, 'Engineers.xlsm', bytes);
  assert.equal(again.res.summary.updated, 4);
  assert.equal(db._scalar('SELECT COUNT(*) FROM engineer_rota'), 4);
  const hist = db.listImportHistory({ module: 'engineers' });
  db.undoImport(hist[0].id);
  assert.equal(db._scalar('SELECT COUNT(*) FROM engineer_rota WHERE import_batch_id = ?', [hist[1].id]), 4);
  db.undoImport(hist[1].id);
  assert.equal(db._scalar('SELECT COUNT(*) FROM engineer_rota'), 0);
  assert.equal(db.listEngineers({ includeInactive: true }).length, 0);
  // A line can be deleted from the import history; the audit trail keeps it.
  db.deleteImportHistory(hist[1].id);
  assert.deepEqual(db.listImportHistory({ module: 'engineers' }).map((b) => b.id), [hist[0].id]);
  assert.ok(db._scalar("SELECT COUNT(*) FROM audit_log WHERE action = 'delete-import-history'") >= 1);
  assert.throws(() => db.deleteImportHistory(hist[1].id), /not found/);
});

// ---------------- product list ----------------
test('product list without codes, pack size over two merged columns and the price column named with its currency', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('Main List');
    ws.addRow(['Product Master List']);
    ws.addRow(['S/N', 'Brand Name', 'Function', 'Unit', null, 'Size', null, 'SG', 'Price KWD']);
    ws.mergeCells('D2:E2'); ws.mergeCells('F2:G2');
    ws.addRow([1, 'WEIGHT A', 'Weighting agent', 'MT', 'B/Bag', 1.5, 'MT', 4.1, 327]);
    ws.addRow([2, 'EMUL B', 'Emulsifier', '55 Gal', 'Drum', 55, 'Gal', 0.93, 142]);
    ws.addRow([3, 'FIBER C', 'LCM', '25 KG', 'Sack', 25, 'KG', '--', 15]);
  });
  const { s, preview, res } = await run(db, 'inventory', wellId, 'Products.xlsx', bytes);
  assert.match(s.sheet, /products \(Main List\)/);
  assert.equal(preview.summary.valid, 3);
  assert.equal(res.summary.imported, 3);
  const m = db.listProductMaster({ search: 'EMUL' })[0];
  assert.deepEqual([m.code, m.unit, m.packaging, m.unit_price, m.currency], ['EMUL-B', 'Drum', '55 Gal', 142, 'KWD']);
  assert.ok(s.extraction.notes.some((n) => /No specific gravity for FIBER C/.test(n)));
  // Imported again: matched by name, updated, not added twice.
  const again = await run(db, 'inventory', wellId, 'Products.xlsx', bytes);
  assert.deepEqual([again.res.summary.imported, again.res.summary.updated], [0, 3]);
});

// ---------------- OBM price list ----------------
test('whole-mud price list: one formulation per mud type and weight, with price, contract and unit size', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('OBM price');
    ws.addRow(['S/N', 'OBM Type', 'Unit Size', null, 'Unit Price', 'Contract', 'Remarks']);
    ws.mergeCells('C1:D1');
    ws.addRow([1, 'OBM 80/20 CaCO3, MW-7.4', 'Whole Mud', '1 bbl', 20.5, 'Dev Wells', null]);
    ws.addRow([2, 'OBM 70/30, MW-12.2', 'Whole Mud', '1 bbl', 29.751, 'Dev Wells', null]);
    ws.addRow([3, 'OBM 95/5, MW-18.5', 'Whole Mud', '1 bbl', 61, 'Deep Wells', 'Hematite blend']);
  });
  const { s, res } = await run(db, 'obm', wellId, 'OBM.xlsx', bytes);
  assert.match(s.sheet, /mud price list/);
  assert.equal(res.summary.imported, 3);
  const f = db.listObmFormulations().find((x) => /^DEV-OBM-80\/20-CACO3-MW7\.4$/.test(x.formulation_code));
  assert.ok(f, 'formulation id made from contract, type and mud weight');
  const r = db.getObmFormulation(f.id).revisions[0];
  near(r.mud_weight_kgm3, Units.toCanonical(7.4, 'mud_weight', 'ppg'));
  assert.deepEqual([r.owr, r.weighting_material, r.fluid_class, r.unit_size, r.unit_price, r.contract_type], ['80/20', 'CaCO3', 'Whole Mud', '1 bbl', 20.5, 'Dev Wells']);
  // The price reaches the lists the screens show (master list and the well's selection).
  assert.deepEqual([f.unit_price, f.unit_size, f.contract_type], [20.5, '1 bbl', 'Dev Wells']);
  // Uploading the master adds nothing to the well; the user selects, adds and approves in one step.
  assert.equal(db.listWellFormulations(wellId).length, 0);
  const all = db.listObmFormulations().sort((a, b) => (a.id === f.id ? -1 : b.id === f.id ? 1 : 0));
  const res2 = db.addWellFormulations(wellId, all.slice(0, 2).map((x) => x.latest_revision_id), { approve: true });
  assert.deepEqual([res2.added, res2.approved], [2, 2]);
  assert.ok(res2.list.every((x) => x.status === 'Approved'));
  assert.equal(db.addWellFormulations(wellId, [all[0].latest_revision_id], { approve: true }).added, 0, 'adding again changes nothing');
  const w = db.listWellFormulations(wellId).find((x) => x.formulation_code === f.formulation_code);
  assert.deepEqual([w.unit_price, w.unit_size, w.contract_type], [20.5, '1 bbl', 'Dev Wells']);
  // Add without approving keeps the draft; removing takes it out of the well, not the master.
  const third = all[2].latest_revision_id;
  db.addWellFormulations(wellId, [third]);
  assert.equal(db.listWellFormulations(wellId).find((x) => x.revision_id === third).status, 'Draft');
  db.removeWellFormulation(wellId, third);
  assert.equal(db.listWellFormulations(wellId).length, 2);
  assert.equal(db.listObmFormulations().length, 3);
});

test('adding and approving OBM needs the approve permission', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const id = db.saveObmFormulation({ formulation_code: 'OBM-X', name: 'OBM X', owr: '80/20', components: [] });
  const rev = db.listObmFormulations()[0].latest_revision_id;
  db._can = (p) => p !== 'approve';
  assert.throws(() => db.addWellFormulations(wellId, [rev], { approve: true }), /permission/);
  assert.equal(db.addWellFormulations(wellId, [rev]).added, 1);
  void id;
});

// ---------------- wellpath report ----------------
test('planned wellpath report: header values, tables above the stations, units row, joined duplicate stations', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('WP');
    ws.addRow(['Planned Wellpath Report']);
    ws.addRow(['Operator', 'Operator A', null, 'Section Azimuth', '120.5°']);
    ws.addRow(['Field', 'Field A', null, 'Magnetic Model', 'Model X']);
    ws.addRow([]);
    ws.addRow(['Targets']);
    ws.addRow(['Name', 'MD', 'TVD', 'North', 'East', 'Shape']);
    ws.addRow([null, '[ft]', '[ft]', '[ft]', '[ft]']);
    ws.addRow(['T1', 5000, 4800, 900, -500, 'circle']);
    ws.addRow([]);
    ws.addRow(['MD', 'Inc', 'Azi', 'TVD', 'TVDSS', 'North', 'East', 'DLS', 'Comments']);
    ws.addRow(['[ft]', '[°]', '[°]', '[ft]', '[ft]', '[ft]', '[ft]', '[°/100ft]', null]);
    ws.addRow([0, 0, 0, 0, -100, 0, 0, 0, 'Tie-in']);
    ws.addRow([1000, 0, 0, 1000, 900, 0, 0, 0, 'KOP']);
    ws.addRow([1000, 0, 0, 1000, 900, 0, 0, 0, '13 3/8" casing']);
    ws.addRow([2000, 20, 120.5, 1979.73, 1879.73, -87.6, 148.6, 2, null]);
  });
  const { s, res } = await run(db, 'survey', wellId, 'Wellpath.xlsx', bytes);
  assert.match(s.sheet, /survey stations \(WP\)/);
  assert.equal(res.summary.imported, 3);
  const sv = db.currentSurvey(wellId);
  assert.equal(sv.vs_azimuth_deg, 120.5);
  assert.ok(sv.meta.info.some(([k, v]) => k === 'Magnetic Model' && v === 'Model X'));
  assert.equal(sv.meta.tables.Targets[0].Name, 'T1');
  assert.equal(sv.rows[1].comment, 'KOP; 13 3/8" casing');
  near(sv.rows[0].tvdss_m, Units.toCanonical(-100, 'depth', 'ft'));
  // A new draft from it keeps the report details.
  db.approveSurvey(sv.id);
  const id2 = db.createSurveyRevision(wellId, { fromId: sv.id });
  assert.equal(db.getSurvey(id2).meta.tables.Targets.length, 1);
});

// ---------------- mud programme, one interval per page ----------------
function intervalPdf() {
  const p = [
    { x: 200, y: 40, text: '12¼" Hole Interval - OBM 70/30', size: 11 },
    { x: 260, y: 55, text: 'Interval Summary', size: 9 },
    ...row(65, [[60, 'From'], [150, 'To (MD)'], [250, 'TVD'], [330, 'Footage'], [400, 'Max. Inclination'], [500, 'Casing Size']], 7),
    ...row(75, [[58, '6,000 ft'], [152, '7,000 ft'], [250, '6,900'], [332, '1,000 ft'], [420, '30.5 °'], [510, '9-5/8"']], 7),
    ...row(90, [[50, 'Lithology (Top) (As per 2PP)'], [180, 'MD, ft'], [215, 'TVD, ft'], [290, 'Potential Risk / Hazard'], [455, 'Recommended Mitigations']], 6),
    ...row(98, [[60, 'FORM-A'], [135, 'Limestone'], [181, '6100.5'], [216, '6050.0'], [252, 'High torque.'], [428, 'Ensure good hole cleaning. Control the']], 6),
    ...row(104, [[60, 'FORM-B'], [140, 'Shale'], [181, '###'], [216, '6500.0'], [252, 'Hole instability in'], [428, 'drilling rate.']], 6),
    ...row(110, [[252, 'shale formations.']], 6),
    { x: 240, y: 125, text: 'Interval Drilling Fluids Properties', size: 8 },
    ...row(131, [[287, 'Oil/Water']], 6),
    ...row(135, [[42, 'MW:'], [72, 'PV :'], [103, 'YP:'], [131, 'WPS:'], [163, 'Gels:'], [192, 'Ex.'], [223, 'HTHP FL:'], [265, 'ES:'], [327, 'LGS%:']], 6),
    ...row(139, [[192, 'Lime:'], [293, 'Ratio']], 6),
    ...row(147, [[42, 'ppg'], [75, 'cp'], [95, 'lb/100ft2'], [132, 'ppm'], [157, 'lb/100ft2'], [197, 'ppb'], [234, 'ml'], [263, 'volts'], [330, '%v/v']], 6),
    ...row(157, [[130, '220K-'], [158, '6-15/']], 6),
    ...row(161, [[35, '11.2-12.2'], [70, 'ALAP'], [100, '12-18'], [199, '> 5'], [234, '<5'], [263, '>500'], [293, '70/30'], [332, '< 7']], 6),
    ...row(165, [[131, '240K'], [158, '7-25']], 6),
    ...row(180, [[177, 'Products Concentrations'], [468, 'Volume Summary']], 7),
    ...row(187, [[167, 'Conc.'], [259, 'Unit'], [352, 'Total'], [386, 'Total Cost']], 6),
    ...row(191, [[72, 'Product'], [290, 'Unit Price KWD'], [437, 'Solids Control Efficiency']], 6),
    ...row(195, [[149, 'New Mud'], [207, 'Maint.'], [258, 'Size'], [352, 'Units'], [393, 'KWD']], 6),
    ...row(203, [[34, 'WEIGHT A'], [225, '65.00'], [256, '1.5'], [266, 'MT/B/Bag'], [313, '327.000'], [371, '45'], [388, '14,715.000'], [482, 'Max Allowed LGS %'], [579, '7']], 6),
    ...row(210, [[34, 'VISC B'], [150, '3.00'], [229, '2.00'], [257, '25'], [266, 'KG/Sack'], [316, '19.000'], [371, '82'], [391, '1,558.000'], [471, 'Wash Out %'], [576, '10']], 6),
    ...row(220, [[471, 'Volume Account bbl']], 6),
    ...row(227, [[494, 'Surface Volume'], [573, '800']], 6),
    ...row(234, [[34, 'Total Products Cost'], [388, '16,273.000'], [486, 'Total Req. Volume'], [568, '2,246']], 6),
    ...row(242, [[58, 'Interval Fluids Transfer In/Out'], [193, 'Vol Status'], [257, 'Unit'], [286, 'Unit Price , Kwd'], [345, 'Qty, bbls'], [384, 'Cost, kwd'], [462, 'Shale Shakers Screens']], 6),
    ...row(249, [[68, 'OBM 70/30, MW-11.2 (New)'], [189, 'Vol Transfer in'], [253, '1'], [271, 'bbl'], [316, '24.541'], [363, '2,246'], [388, '55,119.086'], [437, 'Shaker-1'], [495, '80X4'], [548, '170X4']], 6),
    ...row(256, [[253, '1'], [271, 'bbl'], [432, 'Mud Cleaner'], [494, '200X4'], [548, '200X4']], 6),
    ...row(263, [[34, 'Total In/Out Mud Cost'], [391, '55,119.086']], 6),
    { x: 273, y: 280, text: 'Contingency Chemicals', size: 7 },
    ...row(288, [[34, 'Product'], [147, 'Conc. ppb'], [203, 'Unit Size'], [278, 'Function'], [338, 'Product'], [425, 'Conc. ppb'], [466, 'Unit Size'], [530, 'Function']], 6),
    ...row(295, [[34, 'LUBE C'], [157, '3.5'], [200, '55'], [222, 'Gal/Drum'], [279, 'Lubricant'], [338, 'LCM D'], [436, '50'], [465, '25'], [479, 'KG/Sack'], [536, 'LCM']], 6),
    { x: 255, y: 320, text: 'Recommended Fluid Treatment Plan', size: 8 },
    ...row(332, [[43, '-'], [49, 'Maintain WPS above 220K while drilling.']], 6),
    ...row(340, [[43, '-'], [49, 'Mud weight will be maintained as per the mud weight schedule; any increase will require']], 6),
    ...row(346, [[49, 'approval from the operations team.']], 6),
    ...row(354, [[43, '-'], [53, 'CaCO3-Fine: 7.0 ppb']], 6),
    ...row(380, [[62, 'Products Cost'], [163, 'Fluid In/Out Cost'], [277, 'Kill Mud'], [362, 'Cost per ft'], [439, 'Cost per bbl'], [513, 'Total Section Cost']], 6),
    ...row(388, [[58, '16,273.000 KWD'], [165, '55,119.086 KWD'], [288, '--'], [359, '71.392 KWD'], [439, '31.786 KWD'], [516, '71,392.086 KWD']], 6),
  ];
  return makePdf([p]);
}
test('mud programme laid out one interval per page: every table read and kept with the interval', async () => {
  const doc = (await engine.readDocument('m.pdf', intervalPdf())).doc;
  const x = X.extractMudProgramme(doc);
  assert.equal(x.intervals.length, 1);
  const r = x.intervals[0];
  assert.deepEqual([r.hole_section, r.mud_system, r.start, r.end, r.tvd, r.max_inc, r.casing_size], ['12-1/4" hole', 'OBM 70/30', 6000, 7000, 6900, 30.5, '9-5/8"']);
  assert.deepEqual([r.mw_min, r.mw_max, r.pv, r.yp, r.gel10s, r.gel10m, r.hthp_fl, r.es, r.owr, r.lgs, r.wps, r.excess_lime],
    [11.2, 12.2, 'N/C', '12-18', '6-15', '7-25', '<5', '>500', '70/30', '<7', '220000-240000', '>5']);
  const d = r.details;
  assert.deepEqual(d.lithology.tops.map((t) => [t.name, t.lithology, t.md]), [['FORM-A', 'Limestone', 6100.5], ['FORM-B', 'Shale', null]]);
  assert.deepEqual(r.risks.split('\n'), ['High torque.', 'Hole instability in shale formations.']);
  assert.deepEqual(r.mitigations.split('\n'), ['Ensure good hole cleaning.', 'Control the drilling rate.']);
  assert.deepEqual(r.products.items.map((p) => [p.product, p.new_mud_ppb, p.maint_ppb, p.unit_size, p.unit_price, p.units, p.cost]),
    [['WEIGHT A', null, 65, '1.5 MT/B/Bag', 327, 45, 14715], ['VISC B', 3, 2, '25 KG/Sack', 19, 82, 1558]]);
  assert.equal(r.products.currency, 'KWD');
  assert.equal(r.products.total_cost, 16273);
  assert.deepEqual([d.volume_bbl['Surface Volume'], d.volume_bbl['Total Req. Volume'], d.solids_control['Wash Out %']], [800, 2246, 10]);
  assert.deepEqual(d.screens.map((s) => [s.equipment, ...s.screens]), [['Shaker-1', '80X4', '170X4'], ['Mud Cleaner', '200X4', '200X4']]);
  assert.deepEqual(d.transfers.map((t) => [t.fluid, t.qty, t.cost]), [['OBM 70/30, MW-11.2 (New)', 2246, 55119.086]]);
  assert.deepEqual(d.contingency.map((c) => [c.product, c.conc_ppb, c.unit_size, c.function]), [['LUBE C', '3.5', '55 Gal/Drum', 'Lubricant'], ['LCM D', '50', '25 KG/Sack', 'LCM']]);
  assert.equal(d.costs['Total Section Cost'], 71392.086);
  assert.deepEqual(r.recommended.split('\n'), ['Maintain WPS above 220K while drilling.',
    'Mud weight will be maintained as per the mud weight schedule; any increase will require approval from the operations team.', 'CaCO3-Fine: 7.0 ppb']);

  // Imported: the new properties are stored in canonical units and the tables are kept with the interval.
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const { res } = await run(db, 'mudprog', wellId, 'Programme.pdf', intervalPdf());
  const mp = db.getMudProgramme(res.target_id);
  const iv = mp.rows[0];
  near(iv.tvd_m, Units.toCanonical(6900, 'depth', 'ft'));
  assert.deepEqual([iv.wps_min_mgl, iv.wps_max_mgl, iv.lgs_max_pct, iv.max_inc_deg, iv.casing_size], [220000, 240000, 7, 30.5, '9-5/8"']);
  near(iv.excess_lime_min_kgm3, Units.toCanonical(5, 'concentration', 'ppb'));
  assert.equal(iv.products.items.length, 2);
  assert.equal(iv.details.screens.length, 2);
  // One treatment row per instruction (the semicolon inside an instruction does not split it).
  assert.equal(iv.treatments.filter((t) => t.kind === 'Recommended').length, 3);
  assert.equal(iv.treatments.filter((t) => t.kind === 'Contingency').length, 2);
});

test('OBM step completes: add & approve marks it Completed; a newer approved revision and "Approve all" fix unapproved ones', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  db.saveObmFormulation({ formulation_code: 'OBM-A', name: 'OBM A', owr: '80/20', components: [] });
  db.saveObmFormulation({ formulation_code: 'OBM-B', name: 'OBM B', owr: '70/30', components: [] });
  const [a, b] = db.listObmFormulations();
  const res = db.addWellFormulations(wellId, [a.latest_revision_id, b.latest_revision_id], { approve: true });
  assert.equal(res.step.status, 'Completed');
  assert.equal(res.step.errors, 0);
  // A new revision of A is approved elsewhere: the well follows it and stays complete.
  db.saveObmFormulation({ formulation_code: 'OBM-A', name: 'OBM A', owr: '85/15', components: [] });
  const a2 = db.listObmFormulations().find((x) => x.formulation_code === 'OBM-A').latest_revision_id;
  db.approveObmRevision(a2);
  assert.ok(db.listWellFormulations(wellId).some((x) => x.revision_id === a2 && x.status === 'Approved'));
  // Older data: the well points at a superseded revision and a draft one.
  db._run('DELETE FROM well_formulations WHERE well_id = ?', [wellId]);
  db._run('INSERT INTO well_formulations VALUES (?,?)', [wellId, a.latest_revision_id]);
  db.saveObmFormulation({ formulation_code: 'OBM-C', name: 'OBM C', owr: '90/10', components: [] });
  const c = db.listObmFormulations().find((x) => x.formulation_code === 'OBM-C').latest_revision_id;
  db._run('INSERT INTO well_formulations VALUES (?,?)', [wellId, c]);
  const before = db.wellSetupStatus(wellId).modules.find((m) => m.code === 'obm');
  assert.ok(before.issues.some((i) => /2 OBM formulations in this well not approved .*Approve all/.test(i.message)), JSON.stringify(before.issues));
  const fix = db.approveWellFormulations(wellId);
  assert.deepEqual([fix.approved, fix.moved], [1, 1]);
  assert.equal(fix.step.status, 'Completed');
  assert.ok(fix.list.every((x) => x.status === 'Approved'));
});
