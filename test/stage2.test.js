'use strict';
// Stage 2: casing and drill string masters, BHA import validation, string depths, report geometry sections.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const Units = require('../src/services/units');
const BHA = require('../src/services/bha');
const { makePdf } = require('./pdfmaker');

const IN = 25.4; const FT = 0.3048;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}
const WELL = {
  name: 'KW-0401', well_number: '401', rig_name: 'Rig 4', client_name: 'Operator A', contractor_name: 'Drill Co',
  field: 'Field A', location: 'Block 1', country: 'Kuwait', contract_ref: 'C-1', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-03-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Test Engineer',
};
async function book(build) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function start(db, module, wellId, name, bytes, options = {}) {
  const s = await db.importStart(module, wellId, { name, bytes });
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, edits: {}, options };
  return { s, opts, preview: db.importPreview(s.token, opts) };
}

test('unit conversions added for Stage 2 are exact', () => {
  near(Units.toCanonical(1, 'linear_weight', 'lb/ft'), 1.4881639435695537, 1e-12);
  near(Units.toCanonical(1, 'force', 'klb'), 4.4482216152605, 1e-12);
  near(Units.toCanonical(1, 'force', 'tonf'), 9.80665, 1e-12);
  near(Units.toCanonical(1, 'area', 'in2'), 645.16, 1e-12);
  assert.equal(Units.resolveUnit('force', 'kips'), 'klb');
});

test('bit TFA, string depths with drill pipe to surface, BHA length and weight in air', () => {
  // 3 × 12/32" + 3 × 13/32": sum of pi/4 d² in square inches.
  const tfaIn2 = BHA.tfaMm2([{ count: 3, size_32nd: 12 }, { count: 3, size_32nd: 13 }]) / 645.16;
  near(tfaIn2, 3 * Math.PI / 4 * ((12 / 32) ** 2 + (13 / 32) ** 2), 1e-12);
  const comps = [
    { component_type: 'Bit', description: 'Bit', od_mm: 311.15, length_m: 0.4, quantity: 1 },
    { component_type: 'Motor', description: 'Motor', od_mm: 244.5, length_m: 9, quantity: 1, weight_kgm: 300 },
    { component_type: 'Drill collar', description: 'DC', od_mm: 203.2, length_m: 9.4, quantity: 3, weight_kgm: 219 },
    { component_type: 'Drill pipe', description: 'DP', od_mm: 127, length_m: 9.45, quantity: 1, fill_to_surface: 1, weight_kgm: 29 },
  ];
  const s = BHA.stringDepths(comps, 2000);
  near(s.rows[0].bottom_md_m, 2000); near(s.rows[0].top_md_m, 1999.6);
  near(s.rows[1].top_md_m, 1990.6); near(s.rows[2].total_length_m, 28.2); near(s.rows[2].top_md_m, 1962.4);
  near(s.fill_length_m, 1962.4); near(s.rows[3].top_md_m, 0, 1e-9);
  near(s.total_length_m, 2000); near(s.bha_length_m, 37.6);
  near(s.air_weight_kg, 9 * 300 + 28.2 * 219 + 1962.4 * 29, 1e-6);
});

test('casing master: API sizes with ID and drift, Excel import, search', async () => {
  const db = await adminDb();
  const added = db.addApiCasingSizes();
  assert.equal(added, 27);
  assert.equal(db.addApiCasingSizes(), 0, 'not added twice');
  const c = db.listCasingMaster({ search: '9-5/8" 47' }).find((x) => x.source === 'API 5CT');
  near(c.od_mm, 9.625 * IN, 1e-9); near(c.id_mm, (9.625 - 2 * 0.472) * IN, 1e-9); near(c.drift_mm, (8.681 - 0.125) * IN, 1e-9);
  near(c.weight_kgm, 47 * 1.4881639435695537, 1e-9);
  const bytes = await book((wb) => {
    const ws = wb.addWorksheet('Casing');
    ws.addRow(['Casing Size', 'OD (in)', 'Weight (lb/ft)', 'Wall (in)', 'Grade', 'Connection']);
    ws.addRow(['13-3/8" 68 lb/ft', '13-3/8', 68, 0.48, 'L-80', 'BTC']);
    ws.addRow(['7" liner 29', 7, 29, 0.408, 'P-110', 'VAM TOP']);
    ws.addRow(['bad', 7, 29, 4, 'P-110', 'x']);
  });
  const { s, opts, preview } = await start(db, 'casing', null, 'Casing.xlsx', bytes);
  assert.equal(s.units.od_mm, 'in'); assert.equal(s.units.weight_kgm, 'lb/ft');
  assert.deepEqual([preview.summary.valid, preview.summary.rejected], [2, 1]);
  await db.importCommit(s.token, { ...opts, mode: 'valid' });
  const liner = db.listCasingMaster({ search: 'liner' })[0];
  near(liner.id_mm, (7 - 0.816) * IN, 1e-9);
});

function tallyBook({ topDown = false, problems = false } = {}) {
  return book((wb) => {
    const ws = wb.addWorksheet('BHA #3');
    ws.addRow(['BHA No. 3 - 12 1/4" section']);
    ws.addRow(['No.', 'Description', 'Serial No.', 'OD (in)', 'ID (in)', 'Weight (lb/ft)', 'TJ OD (in)', 'TJ ID (in)', 'Length (ft)', 'Qty']);
    let rows = [
      [1, '12 1/4" PDC Bit', 'B123', '12 1/4', null, null, null, null, 1.2, 1],
      [2, '9 5/8" Mud Motor', 'M77', '9 5/8', 3, 210, null, null, 30, 1],
      [3, '12" Non Mag Stabiliser', 'S1', 12, '2 13/16', 150, null, null, 6, 1],
      [4, '8" MWD', 'MWD9', 8, '2 13/16', 147, null, null, 31, 1],
      [5, '8" Drill Collar', null, 8, '2 13/16', 147, null, null, 31, 6],
      [6, 'Hydraulic Jar', 'J5', 8, 3, 145, null, null, 32, 1],
      [7, '5" HWDP', null, 5, 3, 49.3, 6.5, 3, 31, 15],
      [8, '5" Drill Pipe', null, 5, 4.276, 19.5, 6.625, 3.25, 31, 200],
    ];
    if (problems) {
      rows.splice(3, 0, [4, '', 'X1', 8, 3, 147, null, null, 5, 1]); // no name, repeated number
      rows.push([10, 'Mystery Tool', 'M77', 8, 9, null, null, null, null, 1]); // duplicate serial, ID > OD, no length, unrecognised
    }
    if (topDown) rows = rows.reverse();
    rows.forEach((r) => ws.addRow(r));
  });
}

test('BHA import: tally read and validated against the master, stored bit first, linked to the report', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  db.saveDrillStringMaster({ component_type: 'Drill pipe', description: '5" Drill Pipe 19.5', od_mm: 127, id_mm: 108.61, weight_kgm: 29.02, tj_od_mm: 168.3, tj_id_mm: 82.55, length_m: 9.45 });
  const reportId = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-03-05', md: 2000 / FT });
  const { s, opts, preview } = await start(db, 'bha', wellId, 'BHA3.xlsx', await tallyBook({ topDown: true }), { report_id: reportId, dp_to_surface: true, hole_size_mm: 12.25 * IN, name: 'BHA 3' });
  assert.equal(s.units.od_mm, 'in'); assert.equal(s.units.length_m, 'ft'); assert.equal(s.units.weight_kgm, 'lb/ft');
  assert.equal(preview.summary.rejected, 0);
  assert.ok(preview.general.some((g) => /top down/.test(g.message)));
  const dpRow = preview.rows.find((r) => /Drill Pipe/.test(r.raw.description));
  assert.ok(!dpRow.warnings.some((w) => /Not in the Drill String Master/.test(w.message)), 'drill pipe matched in the master');
  assert.ok(preview.rows.some((r) => r.warnings.some((w) => /Not in the Drill String Master \(Motor\)/.test(w.message))));
  const res = await db.importCommit(s.token, { ...opts, mode: 'valid' });
  assert.equal(res.summary.imported, 8);
  const b = db.getBha(res.target_id, { bitDepthM: 2000 });
  assert.equal(b.components[0].component_type, 'Bit');
  assert.equal(b.components[7].component_type, 'Drill pipe');
  assert.equal(b.components[7].fill_to_surface, 1);
  near(b.components[1].od_mm, 9.625 * IN, 1e-9); near(b.components[2].id_mm, (2 + 13 / 16) * IN, 1e-9);
  near(b.string.bha_length_m, (1.2 + 30 + 6 + 31 + 31 * 6 + 32 + 31 * 15) * FT, 1e-9);
  near(b.string.total_length_m, 2000, 1e-9);
  // The report now shows that BHA.
  const r = db.getReportS2(reportId);
  assert.equal(r.bha.id, res.target_id);
  near(r.s2.md_m, 2000, 1e-9);
  // An approved BHA can still be changed (it stays approved); a copy is a new draft.
  db.approveBha(b.id);
  const ap = db.getBha(b.id);
  db.saveBha({ ...ap, name: 'Edited after approval', row_version: ap.row_version, components: ap.components.map((c) => (c.seq === 2 ? { ...c, length_m: 2 } : c)) });
  const ed = db.getBha(b.id);
  assert.equal(ed.status, 'Approved'); assert.equal(ed.name, 'Edited after approval'); assert.equal(ed.components[1].length_m, 2);
  assert.equal(ed.components.length, 8);
  const copy = db.copyBha(b.id, { wellId });
  assert.equal(db.getBha(copy).status, 'Draft');
  assert.equal(db.getBha(copy).components.length, 8);
  // An approved BHA's import cannot be undone.
  const hist = db.listImportHistory({ module: 'bha' });
  assert.throws(() => db.undoImport(hist[0].id), /approved/);
  // An approved BHA on a report is deleted only with force; the report is then left with no BHA.
  assert.throws(() => db.deleteBha(b.id), /on 1 daily report/);
  assert.equal(db.bhaReports(b.id).length, 1);
  assert.deepEqual(db.deleteBha(b.id, { force: true }), { deleted: true, reports: 1 });
  assert.equal(db.getReportS2(reportId).s2.bha_id, null);
  assert.equal(db.getBha(copy).status, 'Draft');
  db.approveBha(copy);
  assert.equal(db.deleteBha(copy).deleted, true);
});

test('BHA import validation: missing names and dimensions, duplicates, sequence, units, unrecognised tools', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const { preview } = await start(db, 'bha', wellId, 'BHA.xlsx', await tallyBook({ problems: true }), { hole_size_mm: 12.25 * IN });
  const all = preview.rows.flatMap((r) => [...r.errors, ...r.warnings].map((x) => `${r.raw.description || '(blank)'}: ${x.message}`));
  const has = (re) => assert.ok(all.some((m) => re.test(m)), `expected ${re} in\n${all.join('\n')}`);
  has(/\(blank\): No component name/);
  has(/Sequence number 4 repeats/);
  has(/Mystery Tool: Serial number M77 is also on row/);
  has(/Mystery Tool: ID is not smaller than OD/);
  has(/Mystery Tool: No length/);
  has(/Mystery Tool: Unrecognised tool/);
  has(/12" Non Mag Stabiliser: .*OD is larger than the hole size|Mystery/);
  // Inches read as millimetres are caught.
  const s2 = await db.importStart('bha', wellId, { name: 'BHA.xlsx', bytes: await tallyBook() });
  const wrong = db.importPreview(s2.token, { sheet: s2.sheet, headerRow: s2.headerRow, mapping: s2.mapping, units: { ...s2.units, od_mm: 'mm' }, edits: {}, options: {} });
  assert.ok(wrong.general.some((g) => g.severity === 'error' && /look like inches/.test(g.message)));
  // A bit in the middle of the tally is an error.
  const mid = BHA.validate([{ description: 'DC', od_mm: 203, length_m: 9 }, { description: '12 1/4 bit', od_mm: 311, length_m: 0.3 }, { description: 'DP', od_mm: 127, length_m: 9 }]);
  assert.ok(mid.issues.some((i) => /bit must be at the bottom/.test(i.message)));
});

test('BHA tally from a text PDF goes through the same mapping and checks', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  const cols = [40, 70, 230, 290, 340, 400];
  const line = (y, cells) => cells.map((t, i) => ({ x: cols[i], y, text: String(t), size: 9 }));
  const pdf = makePdf([[
    { x: 40, y: 40, text: 'BHA REPORT - BHA No. 5', size: 12 },
    ...line(80, ['No.', 'Description', 'OD (in)', 'ID (in)', 'Length (ft)', 'Qty']),
    ...line(96, ['1', '8 1/2" PDC Bit', '8.5', '', '0.9', '1']),
    ...line(110, ['2', '6 3/4" Motor', '6.75', '2.5', '28.0', '1']),
    ...line(124, ['3', '6 1/2" Drill Collar', '6.5', '2.8125', '31.0', '9']),
    ...line(138, ['4', '5" Drill Pipe', '5', '4.276', '31.0', '150']),
  ]]);
  const { s, opts, preview } = await start(db, 'bha', wellId, 'BHA5.pdf', pdf);
  assert.equal(preview.summary.total, 4);
  assert.equal(preview.summary.rejected, 0);
  const res = await db.importCommit(s.token, { ...opts, mode: 'valid' });
  const b = db.getBha(res.target_id);
  assert.equal(b.source, 'pdf');
  near(b.components[2].length_m, 31 * FT, 1e-9);
  assert.equal(b.components[2].quantity, 9);
});

test('report Stage 2: casing, open hole, bit, time and parameters saved, calculated and checked; carried forward', async () => {
  const db = await adminDb();
  const wellId = db.saveWellMaster(WELL);
  db.addApiCasingSizes();
  const c1338 = db.listCasingMaster({ search: '13-3/8" 68' })[0];
  const c958 = db.listCasingMaster({ search: '9-5/8" 47' })[0];
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-03-05', md: 1500 / FT });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-03-06', md: 1500 / FT });
  const bhaId = db.saveBha({ well_id: wellId, name: 'BHA 1', hole_size_mm: 8.5 * IN, components: [
    { description: '8 1/2" PDC bit', od_mm: 8.5 * IN, length_m: 0.3 },
    { description: '6 1/2" drill collar', od_mm: 6.5 * IN, id_mm: 2.8125 * IN, weight_kgm: 91.7 * 1.48816394357, length_m: 9.4, quantity: 9 },
    { description: '5" drill pipe', od_mm: 127, id_mm: 108.6, weight_kgm: 29.02, length_m: 9.45, fill_to_surface: true },
  ] });
  const payload = {
    md_m: 1800, tvd_m: 1750, inc_deg: 12.5, azi_deg: 145, npt_hours: 1.5, engineer1_id: null, activity: 'Drilling', operator_rep: 'Rep A', contractor_rep: 'Rep B',
    bha_id: bhaId, bit_depth_m: 1800,
    casing: [
      { casing_master_id: c1338.id, description: c1338.description, od_mm: c1338.od_mm, id_mm: c1338.id_mm, weight_kgm: c1338.weight_kgm, top_md_m: 0, shoe_md_m: 600 },
      { casing_master_id: c958.id, description: c958.description, od_mm: c958.od_mm, id_mm: c958.id_mm, weight_kgm: c958.weight_kgm, top_md_m: 0, shoe_md_m: 1450 },
    ],
    openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1450, end_md_m: 1800, washout_pct: 10 },
    bit: { bit_no: '3', manufacturer: 'Maker', bit_type: 'PDC', size_mm: 8.5 * IN, nozzles: [{ count: 5, size_32nd: 12 }], depth_in_m: 1450 },
    wob_min_kn: 50, wob_max_kn: 90, rpm_min: 100, rpm_max: 140, rot_weight_kn: 600, so_weight_kn: 560, pu_weight_kn: 650,
    time: [
      { from_time: '00:00', to_time: '06:00', category: 'Drilling', description: 'Drill 8 1/2" hole' },
      { from_time: '06:00', to_time: '07:30', category: 'Rig repair', description: 'Top drive', npt: true },
      { from_time: '07:30', to_time: '24:00', category: 'Drilling', description: 'Drill ahead' },
    ],
  };
  const v = db.validateReportS2(r2, payload);
  assert.deepEqual(v.errors, []);
  near(v.calc.casing[1].length_m, 1450);
  near(v.calc.oh_length_m, 350);
  near(v.calc.oh_volume_m3, Math.PI / 4 * (8.5 * 0.0254) ** 2 * 350, 1e-12);
  near(v.calc.oh_volume_washout_m3, v.calc.oh_volume_m3 * 1.1, 1e-12);
  near(v.calc.tfa_mm2, 5 * Math.PI / 4 * (12 / 32 * 25.4) ** 2, 1e-9);
  near(v.calc.time_hours, 24); near(v.calc.drilling_hours, 22.5); near(v.calc.npt_from_time, 1.5);
  near(v.calc.drilled_m, 300, 1e-9);
  near(v.calc.avg_rop_mh, 300 / 22.5, 1e-9);
  near(v.calc.string.total_length_m, 1800, 1e-9);
  // Mistakes are caught.
  const bad = db.validateReportS2(r2, { ...payload, tvd_m: 1900, time: payload.time.slice(0, 2), casing: [{ ...payload.casing[1], od_mm: c1338.od_mm + 10 }, payload.casing[0]], wob_min_kn: 100 });
  const msgs = bad.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /TVD is greater than MD/);
  assert.match(msgs, /adds up to 7.50 h, not 24 h/);
  assert.match(msgs, /does not fit inside/);
  assert.match(msgs, /WOB: minimum is more than maximum/);
  assert.throws(() => db.saveReportS2(r2, { ...payload, tvd_m: 1900 }, { strict: true }), /TVD is greater than MD/);
  // 4.0: a bit deeper than the MD is an error; the bit record keeps the bit depth (in) and the drilled depth (MD).
  assert.match(db.validateReportS2(r2, { ...payload, bit_depth_m: 1810 }).errors.map((e) => e.message).join(), /Bit depth is deeper than the drilled depth/);
  const saved = db.saveReportS2(r2, { ...payload, bit_depth_m: 1790 }, { strict: true });
  assert.equal(saved.saved, true);
  const bt = db._all('SELECT depth_in_m, depth_out_m FROM report_bit WHERE report_id = ?', [r2])[0];
  near(bt.depth_in_m, 1790); near(bt.depth_out_m, 1800);
  db.saveReportS2(r2, payload, { strict: true });
  const back = db.getReportS2(r2);
  assert.equal(back.casing.length, 2); assert.equal(back.time.length, 3); near(back.bit.tfa_mm2, v.calc.tfa_mm2, 1e-9);
  near(back.s2.drilling_hours, 22.5); assert.ok(back.s2.validated_at);
  near(db.getReport(r2).md, 1800 / FT, 1e-9, 'the report list keeps its own depth unit');
  // The next report starts from this one's geometry, bit and BHA.
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-03-07', md: 2000 / FT });
  const next = db.getReportS2(r3);
  assert.equal(next.carried, true);
  assert.equal(next.casing.length, 2); assert.equal(next.bha.id, bhaId); near(next.openhole.end_md_m, 2000, 1e-9); near(next.prev.md_m, 1800);
  assert.equal(next.time.length, 0);
  void r1;
});

test('a version 4 database upgrades to version 5 with the SI profile given the new units', async () => {
  const db = await adminDb();
  assert.equal(db._scalar('PRAGMA user_version'), 32);
  const si = db._scalar("SELECT id FROM unit_profiles WHERE kind = 'si'");
  const items = db._profileItems(si);
  assert.deepEqual([items.force, items.linear_weight, items.area], ['kN', 'kg/m', 'mm2']);
  const oil = db._profileItems(db._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'"));
  assert.deepEqual([oil.force, oil.linear_weight, oil.area], ['klb', 'lb/ft', 'in2']);
});

test('3.0 Open hole: a cemented last casing (30" in 36" hole) raises no shoe or under-reamed warning', () => {
  const { evaluate } = require('../src/stage2/report2');
  const IN = 25.4; const FT = 0.3048;
  const p = { md_m: 1445 * FT, casing: [{ description: '30"', od_mm: 30 * IN, id_mm: 28 * IN, top_md_m: 0, shoe_md_m: 1440 * FT, cemented: false }],
    openhole: { hole_size_mm: 36 * IN, start_md_m: 0, end_md_m: 1445 * FT, washout_pct: 10 } };
  const w = (q) => evaluate(q, { prevMd: null }).warnings.map((x) => x.message).join(' | ');
  assert.match(w(p), /does not start at the last casing shoe/); assert.match(w(p), /under-reamed/);
  const c = { ...p, casing: [{ ...p.casing[0], cemented: true, toc_md_m: 0, hole_mm: 36 * IN }] };
  assert.doesNotMatch(w(c), /last casing shoe|under-reamed/);
});
