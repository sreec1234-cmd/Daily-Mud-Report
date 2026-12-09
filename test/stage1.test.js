'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const Units = require('../src/services/units');
const calc = require('../src/services/calc');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mudreport-s1-'));
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function xlsx(sheets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    rows.forEach((r) => ws.addRow(r));
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function adminDb(file = null) {
  const db = await MudDatabase.open(file);
  if (db.authStatus().needsSetup) db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  else db.login({ username: 'admin', password: 'secret1' });
  return db;
}

const WELL = {
  name: 'KW-0101', well_number: '101', rig_name: 'Rig 7', client_name: 'Kuwait Oil Company', contractor_name: 'Drill Co',
  field: 'Burgan', location: 'Block 3', country: 'Kuwait', contract_ref: 'C-2026-14', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-01-15', planned_td_m: Units.toCanonical(9800, 'depth', 'ft'), status: 'Planned', engineer_name: 'Sree',
};

// Runs one import end to end with automatic mapping and the given commit options.
async function importFile(db, module, wellId, name, bytes, extra = {}) {
  const s = await db.importStart(module, wellId, { name, bytes });
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: { ...s.units, ...(extra.units || {}) }, options: extra.options || {} };
  const preview = db.importPreview(s.token, opts);
  if (extra.previewOnly) return { s, preview, opts };
  const res = await db.importCommit(s.token, { ...opts, mode: extra.mode || 'valid' });
  return { s, preview, res };
}

// ---------------- units and calculations ----------------
test('unit service converts to canonical and back without drift', () => {
  near(Units.convert(10, 'mud_weight', 'ppg', 'sg'), 1.19826427, 1e-8);
  near(Units.convert(75, 'mud_weight', 'pcf', 'ppg'), 10.02604, 1e-4);
  near(Units.convert(212, 'temperature', 'degF', 'degC'), 100);
  near(Units.convert(500, 'flow_rate', 'gpm', 'm3/hr'), 113.562, 1e-3);
  near(Units.convert(3, 'dogleg', 'deg/100ft', 'deg/30m'), 2.95276, 1e-5);
  near(Units.convert(Units.convert(12.25, 'hole_size', 'in', 'mm'), 'hole_size', 'mm', 'in'), 12.25);
  assert.equal(Units.resolveUnit('mud_weight', 'lb/gal'), 'ppg');
  assert.equal(Units.unitFromHeader('Planned Section TD (ft)'), 'ft');
  assert.throws(() => Units.toCanonical(1, 'depth', 'ppg'), /not valid/);
});

test('pit capacities use the correct geometry', () => {
  near(calc.pitCapacity({ shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2 }), 30);
  near(calc.pitCapacity({ shape: 'Vertical Cylindrical', diameter_m: 2, height_m: 3 }), Math.PI * 3);
  near(calc.pitCapacity({ shape: 'Horizontal Cylindrical', diameter_m: 2, length_m: 5 }), Math.PI * 5);
  // Half-full horizontal cylinder holds half its capacity.
  near(calc.pitVolumeAtLevel({ shape: 'Horizontal Cylindrical', diameter_m: 2, length_m: 5 }, 1), Math.PI * 2.5, 1e-9);
});

test('pump displacement depends on pump design', () => {
  const tri = calc.pumpDisplacement({ cylinders: 3, acting: 'single', liner_id_mm: 6 * 25.4, stroke_length_mm: 12 * 25.4 });
  near(Units.fromCanonical(tri, 'volume', 'bbl'), 0.000243 * 36 * 12, 2e-4); // field rule of thumb 0.000243·D²·L
  const dup = calc.pumpDisplacement({ cylinders: 2, acting: 'double', liner_id_mm: 6.5 * 25.4, rod_diameter_mm: 2.5 * 25.4, stroke_length_mm: 16 * 25.4 });
  near(Units.fromCanonical(dup, 'volume', 'bbl'), 0.000162 * 16 * (2 * 6.5 ** 2 - 2.5 ** 2), 2e-4);
  const quint = calc.pumpDisplacement({ cylinders: 5, acting: 'single', liner_id_mm: 5 * 25.4, stroke_length_mm: 11 * 25.4 });
  near(quint / calc.pumpDisplacement({ cylinders: 3, acting: 'single', liner_id_mm: 5 * 25.4, stroke_length_mm: 11 * 25.4 }), 5 / 3);
  const perf = calc.pumpPerformance({ cylinders: 3, acting: 'single', liner_id_mm: 152.4, stroke_length_mm: 304.8, vol_efficiency: 0.95, mech_efficiency: 0.9, mfr_displacement_m3stk: 0.0165, max_spm: 120 }, 100);
  assert.equal(perf.displacement_source, 'manufacturer');
  near(perf.effective_flow_m3min, 0.0165 * 100 * 0.95);
});

test('minimum curvature reproduces a known build section', () => {
  const r = calc.minimumCurvature([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 1000, inc_deg: 0, azi_deg: 0 }, { md_m: 1300, inc_deg: 30, azi_deg: 90 }]);
  const R = 300 / (Math.PI / 6);
  near(r.stations[2].tvd_calc_m, 1000 + R * Math.sin(Math.PI / 6), 1e-6);
  near(r.stations[2].easting_calc_m, R * (1 - Math.cos(Math.PI / 6)), 1e-6);
  near(r.stations[2].dls_calc_deg30m, 3, 1e-9);
});

// ---------------- migration and users ----------------
test('a version 1 database upgrades in place, keeps its reports and makes a backup', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'mudreport.db');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'v1.db'), file);
  const db = await adminDb(file);
  assert.equal(db._scalar('PRAGMA user_version'), 32);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('mudreport.db.v1-backup-')));
  const w = db.listWells()[0];
  assert.match(w.well_code, /^WL-\d{4}-0001$/);
  assert.equal(w.setup_status, 'Legacy');
  assert.equal(JSON.parse(w.legacy_units).mud_weight, 'pcf');
  const rep = db.getReport(db.listReports(w.id)[0].id);
  assert.equal(rep.checks[0].mw, 72); // never converted
  assert.equal(db.getWellMaster(w.id).client_name, 'KOC');
  assert.equal(db.listProducts().find((p) => p.code === 'BAR').status, 'Active');
  db.close();
  // Re-opening does not migrate or back up again.
  const before = fs.readdirSync(dir).length;
  const db2 = await adminDb(file);
  assert.equal(fs.readdirSync(dir).length, before);
  db2.close();
});

test('roles: viewer reads only, engineer edits, approver approves', async () => {
  const { PERMS } = require('../src/stage1');
  const db = await adminDb();
  db.saveUser({ username: 'eng', full_name: 'Eng', password: 'secret1', roles: ['engineer'] });
  db.saveUser({ username: 'view', full_name: 'View', password: 'secret1', roles: ['viewer'] });
  assert.throws(() => db.login({ username: 'eng', password: 'nope' }), /Wrong username/);
  db.login({ username: 'view', password: 'secret1' });
  assert.equal(db._can(PERMS.listWellMasters), true);
  assert.equal(db._can(PERMS.saveWellMaster), false);
  db.login({ username: 'eng', password: 'secret1' });
  assert.equal(db._can(PERMS.saveWellMaster), true);
  assert.equal(db._can(PERMS.approveWellSetup), false);
  assert.equal(db._can(PERMS.saveUser), false);
  assert.ok(db.auditLog({}).some((a) => a.action === 'login' && a.username === 'eng'));
});

test('password reset works only when started with the Reset password shortcut, once, for an administrator', async () => {
  const db = await adminDb();
  db.saveUser({ username: 'eng', full_name: 'Eng', password: 'secret1', roles: ['engineer'] });
  db.logout();
  assert.equal(db.authStatus().recovery, false);
  assert.throws(() => db.recoverPassword({ username: 'admin', password: 'newpass1' }), /Reset password shortcut/);
  assert.throws(() => db.recoveryAdmins(), /not active/);
  db._recovery = true; // what main.js does for --reset-password
  assert.equal(db.authStatus().recovery, true);
  assert.deepEqual(db.recoveryAdmins().map((a) => a.username), ['admin']);
  assert.throws(() => db.recoverPassword({ username: 'eng', password: 'newpass1' }), /No administrator/);
  assert.throws(() => db.recoverPassword({ username: 'admin', password: '123' }), /at least 6/);
  db.recoverPassword({ username: 'admin', password: 'newpass1' });
  assert.equal(db.authStatus().recovery, false);
  assert.throws(() => db.recoverPassword({ username: 'admin', password: 'other12' }), /Reset password shortcut/);
  assert.throws(() => db.login({ username: 'admin', password: 'secret1' }), /Wrong username/);
  db.login({ username: 'admin', password: 'newpass1' });
  assert.ok(db.auditLog({}).some((a) => a.action === 'password-reset' && a.username === 'recovery'));
  db.login({ username: 'eng', password: 'secret1' });
});

// ---------------- well master ----------------
test('wells get unique IDs, duplicates are refused, archive and duplicate work', async () => {
  const db = await adminDb();
  const a = db.saveWellMaster(WELL);
  const b = db.saveWellMaster({ ...WELL, name: 'KW-0102' });
  const wa = db.getWellMaster(a); const wb = db.getWellMaster(b);
  assert.notEqual(wa.well_code, wb.well_code);
  assert.throws(() => db.saveWellMaster({ ...WELL }), /already exists/);
  assert.throws(() => db._run('UPDATE wells SET well_code = ? WHERE id = ?', [wa.well_code, b]), /UNIQUE/);
  // Stale copy is refused.
  db.saveWellMaster({ ...wa, field: 'Magwa' });
  assert.throws(() => db.saveWellMaster({ ...wa, field: 'Ahmadi' }), /changed by someone else/);
  db.savePit(a, { pit_code: 'PIT-01', name: 'Active 1', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2, working_capacity_m3: 27, dead_volume_m3: 2 });
  const c = db.duplicateWell(a, { name: 'KW-0103' });
  assert.equal(db.listPits(c).pits.length, 1);
  assert.equal(db.getWellMaster(c).duplicated_from, a);
  db.archiveWell(b, 'completed');
  assert.ok(!db.listWellMasters().some((w) => w.id === b));
  assert.ok(db.listWellMasters({ includeArchived: true }).some((w) => w.id === b));
  assert.throws(() => db.saveWellMaster({ ...db.getWellMaster(b), field: 'x' }), /archived/);
  assert.equal(db.listWellMasters({ search: 'Rig 7' }).length, 2);
  assert.ok(db.wellHistory(a).audit.length >= 2);
});

// ---------------- imports ----------------
test('product import: mapping, validation, duplicates, update, error report and undo', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const bytes = await xlsx({
    Notes: [['Product list exported 2026']],
    Products: [
      ['Rig product list'],
      ['Item Code', 'Product', 'Category', 'UOM', 'S.G.', 'Unit Price', 'Currency', 'Status'],
      ['BAR', 'Barite 4.2', 'Weighting agent', 'sack', 4.2, 14, 'USD', 'Active'],
      ['EMUL', 'Emulsifier', 'Emulsifier', 'drum', 0.93, 'abc', 'USD', 'Active'],
      ['', 'No code', 'Misc', 'pail', 1, 2, 'USD', 'Active'],
      ['LIME2', 'Lime hydrated', 'Alkalinity', 'sack', 2.2, 9, 'USD', 'Active'],
      ['LIME2', 'Lime again', 'Alkalinity', 'sack', 2.2, 9, 'USD', 'Active'],
      ['GIL', 'Gilsonite', 'Fluid loss', 'sack', 1.05, 30, 'XXX', 'Active'],
    ],
  });
  const s = await db.importStart('inventory', wellId, { name: 'products.xlsx', bytes });
  assert.equal(s.sheet, 'Products');
  assert.equal(s.headerRow, 1);
  assert.equal(s.mapping.code, 0);
  assert.equal(s.mapping.unit_price, 5);
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units };
  const p = db.importPreview(s.token, opts);
  assert.deepEqual([p.summary.total, p.summary.valid, p.summary.rejected, p.summary.duplicates, p.summary.missing_mandatory], [6, 2, 4, 1, 1]);
  // Correct a cell before importing.
  const emul = p.rows.find((r) => r.raw.code === 'EMUL');
  const fixed = { ...opts, edits: { [emul.index]: { unit_price: 650 } } };
  assert.equal(db.importPreview(s.token, fixed).summary.valid, 3);
  const report = await db.importPreviewErrorReport(s.token, fixed);
  assert.ok(report.length > 1000);
  const res = await db.importCommit(s.token, { ...fixed, mode: 'valid' });
  assert.equal(res.summary.updated, 1); // BAR existed in the starter list
  assert.equal(res.summary.imported, 2);
  assert.equal(db.listProducts().find((x) => x.code === 'BAR').unit_price, 14);
  assert.equal(db.listWellProducts(wellId).length, 3);
  const hist = db.listImportHistory({ module: 'inventory' })[0];
  assert.equal(hist.rejected_records, 3);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await db.importErrorReport(hist.id)));
  assert.equal(wb.getWorksheet('Rejected rows').rowCount, 4);
  // Undo restores the old price and removes new products.
  db.undoImport(hist.id);
  assert.equal(db.listProducts().find((x) => x.code === 'BAR').unit_price, 0);
  assert.equal(db.listProducts().find((x) => x.code === 'EMUL'), undefined);
  // All-or-nothing mode refuses a file with errors.
  const s2 = await db.importStart('inventory', null, { name: 'p.xlsx', bytes });
  await assert.rejects(db.importCommit(s2.token, { sheet: s2.sheet, headerRow: s2.headerRow, mapping: s2.mapping, units: s2.units, mode: 'all' }), /rows have problems/);
  await assert.rejects(db.importStart('inventory', null, { name: 'old.xls', bytes }), /save it as \.xlsx/);
});

test('templates are generated for every import', async () => {
  const db = await adminDb();
  for (const spec of db.importSpecsList()) {
    const bytes = await db.importTemplate(spec.module);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes));
    assert.equal(wb.worksheets[0].getRow(1).cellCount, spec.fields.length, spec.module);
  }
});

// ---------------- full acceptance workflow ----------------
test('Stage 1 acceptance workflow: create, import, configure, validate, approve, restart', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'mudreport.db');
  let db = await adminDb(file);

  // 1. Create well
  const wellId = db.saveWellMaster(WELL);
  const code = db.getWellMaster(wellId).well_code;

  // 2. Master inventory
  await importFile(db, 'inventory', wellId, 'inventory.xlsx', await xlsx({ Products: [
    ['Product Code', 'Product Name', 'Product Category', 'Unit of Measurement', 'Specific Gravity', 'Product Cost', 'Currency'],
    ['BAR', 'Barite', 'Weighting agent', 'sack', 4.2, 14, 'USD'],
    ['EMUL', 'Primary emulsifier', 'Emulsifier', 'drum', 0.93, 650, 'USD'],
    ['OCLAY', 'Organoclay', 'Viscosifier', 'sack', 1.6, 80, 'USD'],
  ] }));

  // 3. OBM master
  const obm = await importFile(db, 'obm', wellId, 'obm.xlsx', await xlsx({ OBM: [
    ['Formulation ID', 'Formulation Name', 'Base Oil', 'OWR', 'Product', 'Concentration (ppb)', 'Mud Weight (ppg)'],
    ['OBM-1', 'OBM 80/20', 'LTMO', '80/20', 'Organoclay', 6, 11.5],
    ['OBM-1', 'OBM 80/20', 'LTMO', '80/20', 'Primary emulsifier', 8, 11.5],
  ] }));
  assert.equal(obm.res.summary.imported, 1);
  // Uploading the master does not add formulations to the well; the user selects them.
  assert.equal(db.listWellFormulations(wellId).length, 0);
  const rev1 = db.listObmFormulations()[0].latest_revision_id;
  assert.equal(db.addWellFormulations(wellId, [rev1]).added, 1);
  near(db.getObmRevision(rev1).components[0].concentration_kgm3, 6 * 2.853010174, 1e-6);
  // Re-importing changed values creates revision 2; revision 1 stays as imported.
  await importFile(db, 'obm', null, 'obm2.xlsx', await xlsx({ OBM: [
    ['Formulation ID', 'Formulation Name', 'Base Oil', 'OWR', 'Product', 'Concentration (ppb)', 'Mud Weight (ppg)'],
    ['OBM-1', 'OBM 80/20', 'LTMO', '85/15', 'Organoclay', 5, 11.5],
  ] }));
  const f = db.listObmFormulations()[0];
  assert.equal(f.latest_revision, 2);
  assert.equal(db.getObmRevision(rev1).owr, '80/20');
  const cmp = db.compareObmRevisions([rev1, f.latest_revision_id]);
  assert.ok(cmp.fields.find((x) => x.key === 'owr').differs);
  db.approveObmRevision(rev1);

  // 4. PDDP (with a formation tops sheet)
  const pddp = await importFile(db, 'pddp', wellId, 'pddp.xlsx', await xlsx({
    Programme: [
      ['Phase', 'Hole Section', 'Section Start (ft)', 'Section TD (ft)', 'Casing Size (in)', 'Mud System', 'Mud Weight (ppg)', 'Flow Rate (gpm)'],
      [1, '17-1/2" Surface', 0, 1500, 13.375, 'WBM', 9.2, 900],
      [2, '12-1/4" Intermediate', 1500, 6200, 9.625, 'OBM', 11.5, 750],
      [2, '8-1/2" Production', 6200, 9800, 7, 'OBM', 12.8, 450],
    ],
    'Formation Tops': [['Formation', 'Top (ft)', 'Base (ft)', 'Lithology'], ['Dibdibba', 0, 1500, 'Sandstone'], ['Dammam', 1500, 6200, 'Limestone'], ['Burgan', 6200, 9800, 'Sandstone']],
  }));
  assert.equal(pddp.preview.summary.valid, 3);
  assert.ok(pddp.preview.rows[0].warnings.some((w) => /taken from the hole section/.test(w.message)));
  const prog = db.currentProgramme(wellId);
  near(prog.rows[1].hole_size_mm, 12.25 * 25.4, 1e-9);
  near(prog.rows[2].td_md_m, 9800 * 0.3048, 1e-9);
  assert.throws(() => db.saveProgrammeSections(prog.id, prog.rows.map((r, i) => (i === 1 ? { ...r, start_md_m: 100 } : r))), /overlaps/);
  db.approveProgramme(prog.id);
  assert.throws(() => db.saveProgrammeSections(prog.id, prog.rows), /approved and cannot be edited/);
  assert.equal(db.programmeSchematic(wellId).sections.length, 3);

  // 5. Approved mud programme
  await importFile(db, 'mudprog', wellId, 'mudprog.xlsx', await xlsx({ MP: [
    ['Hole Section', 'Mud System', 'From (ft)', 'To (ft)', 'MW Min (ppg)', 'MW Max (ppg)', 'PV (cP)', 'YP (lb/100ft2)', 'HTHP (mL)', 'ES (V)', 'Recommended Treatments'],
    ['17-1/2"', 'WBM', 0, 1500, 8.8, 9.4, '8-15', '15-25', '', '', 'Bentonite 25 ppb; Lime'],
    ['12-1/4"', 'OBM', 1500, 6200, 11.0, 11.8, '18-28', '12-20', '<4', '>500', 'Lime 3-5 ppb'],
    ['8-1/2"', 'OBM', 6200, 9800, 12.5, 13.2, '20-30', '12-22', '<4', '>600', ''],
  ] }));
  const mp = db.currentMudProgramme(wellId);
  near(mp.rows[1].yp_min_pa, 12 * 0.4788026, 1e-9);
  assert.equal(mp.rows[1].hthp_fl_max_ml, 4);
  assert.equal(mp.rows[1].es_min_v, 500);
  assert.equal(mp.rows[0].treatments.length, 2);
  db.approveMudProgramme(mp.id);
  const comp = db.compareProgrammes(wellId);
  assert.equal(comp.rows.length, 3);
  assert.deepEqual(comp.rows[1].flags, []);
  assert.equal(db.currentProgramme(wellId).rows[1].mud_weight_kgm3 !== null, true); // PDDP untouched

  // 6. Planned survey (in feet; TVD only on the first stations)
  await importFile(db, 'survey', wellId, 'survey.xlsx', await xlsx({ Survey: [
    ['MD (ft)', 'Inc', 'Azi', 'TVD (ft)'],
    [0, 0, 0, 0], [3000, 0, 0, 3000], [4000, 20, 45, null], [6000, 35, 45, null], [9800, 35, 45, null],
  ] }));
  const sv = db.currentSurvey(wellId);
  assert.equal(sv.rows.length, 5);
  assert.equal(sv.rows[2].tvd_m, null); // not invented
  assert.ok(sv.rows[2].tvd_calc_m > 0 && sv.rows[2].tvd_calc_m < sv.rows[2].md_m);
  db.approveSurvey(sv.id);

  // 7–9. Pits, pumps, solids
  db.savePit(wellId, { pit_code: 'PIT-01', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2, working_capacity_m3: 27, dead_volume_m3: 2, initial_volume_m3: 20 });
  db.savePit(wellId, { pit_code: 'PIT-02', name: 'Trip tank', pit_type: 'Trip tank', shape: 'Vertical Cylindrical', diameter_m: 1.5, height_m: 3, rated_capacity_m3: 5, working_capacity_m3: 4.5 });
  assert.throws(() => db.savePit(wellId, { pit_code: 'PIT-03', name: 'Bad', shape: 'Rectangular', length_m: 1, width_m: 1, height_m: 1, working_capacity_m3: 3 }), /working capacity is larger/);
  const pits = db.listPits(wellId);
  near(pits.totals.system_capacity_m3, 35);
  near(pits.totals.available_volume_m3, 31.5 - 20);
  const pumpId = db.savePump(wellId, { pump_code: 'MP-01', name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: 152.4, stroke_length_mm: 304.8, vol_efficiency: 95, mech_efficiency: 90, max_spm: 120, spm: 100 });
  assert.throws(() => db.savePump(wellId, { pump_code: 'MP-02', name: 'Duplex', pump_type: 'Duplex', liner_id_mm: 165, stroke_length_mm: 406 }), /rod diameter/);
  db.savePump(wellId, { pump_code: 'MP-02', name: 'Pump 2', pump_type: 'Duplex', liner_id_mm: 165.1, rod_diameter_mm: 63.5, stroke_length_mm: 406.4, max_spm: 65, spm: 60 });
  const pumps = db.listPumps(wellId);
  near(pumps.pumps.find((p) => p.id === pumpId).vol_efficiency, 0.95);
  assert.equal(pumps.totals.active, 2);
  db.setPumpOperation(wellId, [{ id: pumpId, in_service: false, spm: 0 }]);
  assert.equal(db.listPumps(wellId).totals.active, 1);
  for (let i = 1; i <= 10; i++) db.saveShaker(wellId, { shaker_code: `SHK-${i}`, name: `Shaker ${i}`, screens: [{ mesh: '170', api_number: 'API 170' }], number_of_screens: 4 });
  assert.throws(() => db.saveShaker(wellId, { shaker_code: 'SHK-11', name: 'Eleventh' }), /at most 10/);
  assert.throws(() => db.saveShaker(wellId, { id: db.listSolids(wellId).shakers[0].id, shaker_code: 'SHK-1', name: 'Shaker 1', number_of_screens: 3170 }), /0 to 12/);
  assert.throws(() => db._run("INSERT INTO shale_shakers(well_id, shaker_code, name) VALUES (?, 'X', 'X')", [wellId]), /at most 10/);
  assert.equal(db.listSolids(wellId).shakers[0].screens.length, 4);
  db.saveSolidsEquipment(wellId, { category: 'Centrifuge', name: 'HS centrifuge', units: 2, rated_capacity_m3min: 0.3 });

  // 10. Formations: extract from PDDP
  const ex = db.extractFormationsFromPddp(wellId);
  assert.equal(ex.approximate, false);
  assert.equal(ex.rows.length, 3);
  const fsId = db.createFormationRevision(wellId, { source: 'extracted', title: 'From PDDP' });
  db.saveFormations(fsId, ex.rows);
  const fset = db.currentFormationSet(wellId);
  assert.equal(fset.rows[1].pattern, 'brick'); // Limestone
  near(fset.rows[1].thickness_m, (6200 - 1500) * 0.3048, 1e-9);
  db.approveFormations(fsId);

  // 11–12. Units and currency
  const si = db.listUnitProfiles().find((p) => p.kind === 'si');
  db.setWellUnitProfile(wellId, si.id);
  db.saveWellCurrency(wellId, { default_currency: 'USD', reporting_currency: 'KWD', currencies: ['USD', 'KWD'] });
  let st = db.runWellValidation(wellId);
  assert.equal(st.modules.find((m) => m.code === 'currency').status, 'In Progress');
  db.saveExchangeRate({ base_code: 'USD', quote_code: 'KWD', rate: 0.307, effective_date: '2026-01-01' });
  db.saveExchangeRate({ base_code: 'USD', quote_code: 'KWD', rate: 0.305, effective_date: '2026-06-01' });
  assert.equal(db.findRate('USD', 'KWD', '2026-03-01').rate, 0.307);
  near(db.findRate('KWD', 'USD', '2026-07-01').rate, 1 / 0.305);
  assert.equal(db.listExchangeRates({ base: 'USD' }).length, 2);

  // Validation and approval
  st = db.runWellValidation(wellId);
  const blocking = st.modules.filter((m) => m.errors);
  assert.deepEqual(blocking.map((m) => m.code), [], JSON.stringify(blocking.map((m) => m.issues)));
  assert.equal(st.completion, 100);
  const done = db.approveWellSetup(wellId, 'Ready to spud');
  assert.equal(done.message, 'WELL SETUP COMPLETED SUCCESSFULLY');
  assert.ok(done.modules.every((m) => m.status === 'Approved'));
  // Editing after approval sends the setup back for validation.
  db.savePit(wellId, { ...db.listPits(wellId).pits[0], initial_volume_m3: 18 });
  st = db.wellSetupStatus(wellId);
  assert.equal(st.setup_status, 'Validation Required');
  assert.equal(st.modules.find((m) => m.code === 'pits').status, 'Validation Required');
  db.close();

  // Restart: everything is still there and retrievable by Well ID.
  db = await adminDb(file);
  const id2 = db._scalar('SELECT id FROM wells WHERE well_code = ?', [code]);
  const master = db.wellMaster(id2);
  assert.equal(master.drilling_programme.rows.length, 3);
  assert.equal(master.survey.rows.length, 5);
  assert.equal(master.pits.pits.length, 2);
  assert.equal(master.solids_control.shakers.length, 10);
  assert.equal(master.formations.rows.length, 3);
  assert.equal(master.display_units.profile.kind, 'si');
  assert.equal(db.wellHistory(id2).revisions.length, 1);
  assert.equal(db.getConfigRevision(db.wellHistory(id2).revisions[0].id).snapshot.well.well_code, code);
  assert.equal(db.wellGeometry(id2).trajectory[2].tvd_source, 'calculated');
  assert.equal(db.pumpSpecifications(id2).length, 2);
  // Original files are kept on disk with their hash.
  const files = db._all('SELECT stored_path, sha256 FROM import_files WHERE well_id = ?', [id2]);
  assert.ok(files.length >= 5 && files.every((x) => fs.existsSync(x.stored_path) && x.sha256.length === 64));
  db.close();
});

test('approval is refused while mandatory checks fail; OBM can be marked not applicable', async () => {
  const db = await adminDb();
  const id = db.saveWellMaster({ name: 'Incomplete' });
  assert.throws(() => db.approveWellSetup(id), /cannot be approved/);
  assert.throws(() => db.setModuleNotApplicable(id, 'pits', { notApplicable: true, reason: 'x' }), /Only the OBM/);
  assert.throws(() => db.setModuleNotApplicable(id, 'obm', { notApplicable: true }), /reason/);
  const st = db.setModuleNotApplicable(id, 'obm', { notApplicable: true, reason: 'Water-based well' });
  assert.equal(st.modules.find((m) => m.code === 'obm').not_applicable, true);
  const well = st.modules.find((m) => m.code === 'well');
  assert.ok(well.issues.some((i) => /Rig name/.test(i.message)));
});
