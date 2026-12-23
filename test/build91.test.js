'use strict';
// Build 91: the monthly engineering charge of Well configuration gives the ME service rate per day by the days of the
// month, the specification of 10.0 comes from the mud programme and can be typed over, and the planned costs of the
// well and its sections are compared with the actual costs. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const M = require('../src/services/mudcalc');
const { daysInMonth } = require('../src/stage2/wellcost');

const PPG = 119.826427; const LB = M.LB100FT2; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-6) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWell({ name: 'SYN-91', sections: [{ hole_size: '12-1/4"', start_depth: 0, end_depth: 5000 }, { hole_size: '8-1/2"', start_depth: 5000, end_depth: 9000 }] });
  const [s1, s2] = db.listSections(wellId).map((s) => s.id);
  return { db, wellId, s1, s2 };
}
const rep = (db, wellId, no, date, section_id, x = {}) => db.saveReport({ well_id: wellId, report_no: no, report_date: date, section_id, mud_type: 'OBM', ...x });
const engOf = (db, id) => db.getDmr(id).engineering.map((l) => [l.description, l.qty, l.rate]);

test('days of the month: 31, 30, 28 and 29', () => {
  assert.deepEqual(['2026-12-05', '2027-04-30', '2027-02-01', '2028-02-29', '2100-02-01'].map(daysInMonth), [31, 30, 28, 29, 28]);
});

test('monthly charge: used only once validated; new reports take the rate per day of their month', async () => {
  const { db, wellId, s1 } = await setup();
  db.saveEngineeringCharge(wellId, { amount: 8400 });
  const r1 = rep(db, wellId, 1, '2027-01-31', s1);
  assert.equal(db.getDmr(r1).me_rate, null, 'not validated: not used');
  const v = db.validateEngineeringCharge(wellId, { amount: 8400 }, { add_lines: true });
  assert.equal(v.updated, 1); assert.equal(v.valid.amount, 8400);
  near(db.getDmr(r1).me_rate, 8400 / 31);
  assert.deepEqual(engOf(db, r1), [['Mud Engineer', 1, 8400 / 31]]);
  const r2 = rep(db, wellId, 2, '2027-02-01', s1);
  assert.deepEqual(engOf(db, r2), [['Mud Engineer', 1, 300]], '28 days');
  assert.equal(db.getDmr(r2).saved, true, 'counted without opening 18.0');
  const r3 = rep(db, wellId, 3, '2027-04-10', s1);
  assert.equal(db.getDmr(r3).me_rate, 280);
  assert.equal(db.getDmr(r3).me_charge.days, 30);
  // The date of a report moved to another month.
  rep(db, wellId, 3, '2027-02-10', s1, { id: r3 });
  assert.equal(db._dmrRow(r3).me_rate, 300); assert.equal(db._dmrRow(r3).engineering[0].rate, 300);
  // A new amount waits for its validation, and applies from its date.
  db.saveEngineeringCharge(wellId, { amount: 9240, from_date: '2027-02-05' });
  assert.equal(db.getDmr(r3).me_rate, 300);
  db.validateEngineeringCharge(wellId, { amount: 9240, from_date: '2027-02-05' });
  assert.equal(db.getDmr(r3).me_rate, 330); assert.equal(db.getDmr(r2).me_rate, 300, 'before the date: as it was');
  // Removed: the reports keep their rates.
  db.removeEngineeringCharge(wellId);
  assert.equal(db.getDmr(r3).me_rate, 330);
  assert.throws(() => db.validateEngineeringCharge(wellId, { amount: 0 }), /more than 0/);
  assert.throws(() => db.saveEngineeringCharge(wellId, { amount: -5 }), /negative/);
  assert.throws(() => db.saveEngineeringCharge(wellId, { amount: 5, from_date: '2027-02-30' }), /must be a date/);
});

test('a rate typed on a report or a line stays, unless replaced; the next report is back on the monthly charge', async () => {
  const { db, wellId, s1 } = await setup();
  const r1 = rep(db, wellId, 1, '2027-02-01', s1); const r2 = rep(db, wellId, 2, '2027-02-02', s1); const r3 = rep(db, wellId, 3, '2027-02-03', s1);
  db.saveDmr(r1, { me_rate: 500, engineering: [{ description: 'Mud Engineer', qty: 1 }, { description: 'Mud Supervisor', qty: 1, rate: 700, rate_manual: true }] });
  // Lines priced before there was an ME rate.
  db.saveDmr(r2, { me_rate: null, engineering: [{ description: 'Mud Engineer', qty: 1, rate: 450 }] });
  const c = { amount: 8400, from_date: null };
  assert.deepEqual(db.previewEngineeringCharge(wellId, c), { reports: 3, typed: 2, without_line: 1 });
  db.validateEngineeringCharge(wellId, c);
  assert.equal(db.getDmr(r1).me_rate, 500); assert.deepEqual(engOf(db, r2), [['Mud Engineer', 1, 450]]);
  assert.equal(db._dmrRow(r3), null, 'no line added unless asked');
  db.saveDmr(r2, { comments: 'x' });
  assert.deepEqual(engOf(db, r2), [['Mud Engineer', 1, 450]], 'kept when the report is saved again');
  const r4 = rep(db, wellId, 4, '2027-02-04', s1);
  assert.equal(db.getDmr(r4).me_rate, 300); assert.deepEqual(engOf(db, r4), [['Mud Engineer', 1, 300]], 'the typed 450 is not carried');
  assert.equal(db.previewEngineeringCharge(wellId, c).typed, 2);
  db.validateEngineeringCharge(wellId, c, { replace_typed: true, add_lines: true });
  assert.deepEqual(engOf(db, r1), [['Mud Engineer', 1, 300], ['Mud Supervisor', 1, 700]]);
  assert.deepEqual(engOf(db, r2), [['Mud Engineer', 1, 300]]); assert.deepEqual(engOf(db, r3), [['Mud Engineer', 1, 300]]);
  // Typed on the report over the charge, then back.
  db.saveDmr(r4, { me_rate: 310, me_rate_manual: true });
  assert.equal(db.getDmr(r4).me_rate, 310); assert.equal(db.getDmr(r4).me_rate_manual, true);
  rep(db, wellId, 4, '2027-02-05', s1, { id: r4 });
  assert.equal(db.getDmr(r4).me_rate, 310);
  db.saveDmr(r4, { me_rate: null, me_rate_manual: false });
  assert.equal(db.getDmr(r4).me_rate, 300);
});

test('specification typed as text', () => {
  const p = (t, k) => M.parseSpec(t, k);
  assert.deepEqual(p('11.5 – 13.2', 'mw'), { min: 11.5, max: 13.2 }); assert.deepEqual(p('12-18', 'yp'), { min: 12, max: 18 });
  assert.deepEqual(p('≤ 5', 'hthp_fl'), { min: null, max: 5 }); assert.deepEqual(p('max 5', 'yp'), { min: null, max: 5 });
  assert.deepEqual(p('5', 'hthp_fl'), { min: null, max: 5 }); assert.deepEqual(p('400', 'es'), { min: 400, max: null });
  assert.deepEqual(p('>= 1,200', 'es'), { min: 1200, max: null }); assert.deepEqual(p('9.5', 'ph'), { min: 9.5, max: 9.5 });
  assert.equal(p('', 'yp'), null); assert.ok(p('18-12', 'yp').error); assert.ok(p('abc', 'yp').error);
});

test('10.0 specification: from the mud programme, typed over per interval, carried to the next report, in the DMR', async () => {
  const { db, wellId, s1 } = await setup();
  const pid = db.createMudProgrammeRevision(wellId, {});
  db.saveMudProgrammeIntervals(pid, [
    { hole_section: '12-1/4"', mud_system: 'OBM', start_md_m: 0, end_md_m: 1500, mw_min_kgm3: 11.5 * PPG, mw_max_kgm3: 13.2 * PPG, yp_min_pa: 12 * LB, yp_max_pa: 18 * LB, hthp_fl_max_ml: 5, source: 'manual' },
    { hole_section: '8-1/2"', mud_system: 'OBM', start_md_m: 1500, end_md_m: 3000, mw_min_kgm3: 9 * PPG, mw_max_kgm3: 10 * PPG, yp_min_pa: 10 * LB, yp_max_pa: 15 * LB, source: 'manual' }]);
  db.approveMudProgramme(pid);
  const mud = { fluid_type: 'OBM', rheo_model: 'bingham', base_sg: 0.8, lgs_sg: 2.6, hgs_sg: 4.2, md_m: 1000, checks: [{ mw: 11.9 * PPG, r600: 96, r300: 58, gel30m: 21 * LB }] };
  const r1 = rep(db, wellId, 1, '2027-01-05', s1, { md: 1000 / 0.3048 });
  let g = db.saveReportMud(r1, mud);
  assert.equal(g.calc[0].spec.yp.status, 'high', 'YP 20 over 12 - 18 of the programme');
  const it = db.getReportMud(r1).spec.interval; const ik = M.specKey(it);
  g = db.saveReportMud(r1, { ...mud, spec_edits: { [ik]: { yp: { min: 12 * LB, max: 22 * LB }, hthp_fl: { min: null, max: null }, gel30m: { min: null, max: 20 * LB }, bogus: { min: 1, max: 2 } } } });
  assert.equal(g.calc[0].spec.yp.status, 'ok'); assert.equal(g.calc[0].spec.gel30m.status, 'high', 'a property the programme does not have');
  let b = db.getReportMud(r1);
  near(b.spec.limits.yp.max, 22 * LB); near(b.spec.programme_limits.yp.max, 18 * LB); assert.equal(b.spec.limits.hthp_fl, undefined);
  assert.equal(b.spec_edits[ik].bogus, undefined);
  assert.equal(b.check.calc[0].spec.mw.status, 'ok', 'the rest stays from the programme');
  assert.match(String(db._dmrData(r1).cells.DMR.AE45), /22/, 'the plan column of the DMR');
  // Carried to the next report in the same interval; another interval has its own programme values.
  const r2 = rep(db, wellId, 2, '2027-01-06', s1, { md: 1100 / 0.3048 });
  near(db.getReportMud(r2).spec.limits.yp.max, 22 * LB);
  const r3 = rep(db, wellId, 3, '2027-01-07', s1, { md: 2000 / 0.3048 });
  near(db.getReportMud(r3).spec.limits.yp.max, 15 * LB);
  // Back to the programme.
  db.saveReportMud(r1, { ...mud, spec_edits: {} });
  b = db.getReportMud(r1);
  near(b.spec.limits.yp.max, 18 * LB); assert.equal(b.spec.limits.hthp_fl.max, 5);
});

test('without a mud programme the specification can still be typed', async () => {
  const { db, wellId, s1 } = await setup();
  const r1 = rep(db, wellId, 1, '2027-01-05', s1);
  assert.equal(db.getReportMud(r1).spec, null);
  const g = db.saveReportMud(r1, { fluid_type: 'OBM', checks: [{ mw: 12 * PPG }], spec_edits: { '': { mw: { min: 10 * PPG, max: 11 * PPG } } } });
  assert.equal(g.calc[0].spec.mw.status, 'high');
  assert.equal(db.getReportMud(r1).spec.programme, null);
  db._dmrData(r1);
});

test('planned and actual cost of the section and the well', async () => {
  const { db, wellId, s1, s2 } = await setup();
  const pit = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 10, width_m: 5, height_m: 4, initial_volume_m3: 20 });
  const pr = db.listProducts()[0].id;
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-91', name: 'OBM', owr: '80/20', mud_weight_kgm3: 10 * PPG, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 10 });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  db.validateEngineeringCharge(wellId, { amount: 2800 });
  const use = (q) => [{ tx_type: 'receipt', product_id: pr, qty: 100 }, { tx_type: 'consumption', product_id: pr, qty: q, unit_price: 20, pit_id: pit }];
  const r1 = rep(db, wellId, 1, '2027-02-01', s1); db.saveReportInventory(r1, use(10)); // 200 + 100 engineering
  const r2 = rep(db, wellId, 2, '2027-02-02', s1); db.saveReportInventory(r2, use(5)); // 100 + 100
  db.saveReportFluids(r2, { tx: [{ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, to_loc: String(pit), volume_m3: 30 * BBL }] }); // 300
  const r3 = rep(db, wellId, 3, '2027-02-03', s2); db.saveReportInventory(r3, use(1)); // 20 + 100
  db.saveDmr(r3, { services: [{ description: 'Centrifuge', qty: 2, rate: 25 }] }); // 50
  const total = (x) => x.before.mud + x.before.services + x.today.mud + x.today.services;
  let c = db.reportCosts(r2);
  near(total(c.section), 800); near(total(c.well), 800); near(c.section.today.mud, 400); near(c.section.today.services, 100);
  assert.equal(c.section.planned, null); assert.equal(c.well.planned, null);
  c = db.reportCosts(r3);
  near(total(c.section), 170); near(total(c.well), 970); near(c.well.before.mud + c.well.today.mud, db.wellCostToDate(wellId, r3), 0.01);
  // The section chosen on screen, not saved yet.
  c = db.reportCosts(r3, s1);
  near(total(c.section), 970, 1e-6);
  // Planned: the sections added up stand for the well until it has its own figure.
  db.savePlannedCosts(wellId, { well: null, sections: { [s1]: 700 } });
  assert.equal(db.reportCosts(r2).section.planned, 700); assert.equal(db.reportCosts(r2).well.planned, null, 'not every section planned');
  db.savePlannedCosts(wellId, { well: '', sections: { [s1]: 700, [s2]: 500 } });
  assert.equal(db.reportCosts(r2).well.planned, 1200); assert.equal(db.reportCosts(r2).well.from_sections, true);
  db.savePlannedCosts(wellId, { well: 5000 });
  assert.equal(db.reportCosts(r2).well.planned, 5000); assert.equal(db.reportCosts(r2).section.planned, 700, 'sections not sent are kept');
  // Kept when the well screen saves its sections, and in the well file.
  const w = db.getWell(wellId); db.saveWell(w);
  assert.equal(db.getPlannedCosts(wellId).sections[0].planned, 700);
  const w2 = await db.importWellFile(db.exportWellFile(wellId).bytes, { name: 'SYN-91 copy' });
  const id2 = w2.well_id || w2.id || w2;
  assert.equal(db.getPlannedCosts(id2).well, 5000); assert.equal(db.getEngineeringCharge(id2).valid.amount, 2800);
  assert.throws(() => db.savePlannedCosts(wellId, { well: -1 }), /0 or more/);
});
