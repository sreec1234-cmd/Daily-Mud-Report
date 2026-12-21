'use strict';
// Build 90: monthly fluid transactions show only the whole mud received (with the monthly and cumulative volumes), the
// LGS correction for CaCO3 corrects the LGS percentage or the LGS value and goes into the DMR, and the daily ME service
// rate of the Report header gives the rate of the 18.0 mud engineer service lines. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const M = require('../src/services/mudcalc');

const BBL = 0.158987294928; const PPG = 119.826427;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-90', well_number: '90', rig_name: 'Rig 90', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C-90', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 10, width_m: 4, height_m: 3, initial_volume_m3: 10 });
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-90', name: 'OBM MW-10.5', owr: '80/20', mud_weight_kgm3: 10.5 * PPG, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 10 });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  return { db, wellId, reserve, active, obm: f.revision_id };
}

test('monthly fluid transactions: whole mud received only, cumulative in the period and for the well, monthly summary', async () => {
  const { db, wellId, reserve, active, obm } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2026-11-28', mud_type: 'OBM' });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2026-12-02', mud_type: 'OBM' });
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2026-12-05', mud_type: 'OBM' });
  db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: obm, to_loc: String(reserve), volume_m3: 200 * BBL, reference: 'DN-1' }] });
  db.saveReportFluids(r2, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: obm, to_loc: String(reserve), volume_m3: 100 * BBL, reference: 'DN-2' },
    { tx_type: 'receipt', sub_type: 'Base fluid', to_loc: String(reserve), volume_m3: 3 },
    { tx_type: 'receipt', sub_type: 'Water', to_loc: String(reserve), volume_m3: 1 },
    { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(active), volume_m3: 1 },
  ] });
  db.saveReportFluids(r3, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from other rig / well', to_loc: String(reserve), volume_m3: 50 * BBL, reference: 'DN-3' },
    { tx_type: 'transfer_out', sub_type: 'Backload to mud plant', fluid_id: obm, unit_price: 9, from_loc: String(reserve), volume_m3: 40 * BBL, reference: 'BL-1' },
  ] });
  const dec = db.recapMonthlyFluids(wellId, { month: '2026-12' });
  assert.deepEqual(dec.received.map((x) => x.reference), ['DN-2', 'DN-3'], 'base fluid, water, losses and backload are left out');
  assert.equal(dec.backload, undefined);
  near(dec.received[0].cum_period_m3, 100 * BBL); near(dec.received[1].cum_period_m3, 150 * BBL);
  near(dec.received[0].cum_well_m3, 300 * BBL); near(dec.received[1].cum_well_m3, 350 * BBL);
  near(dec.received[0].cost, 1000, 1e-6); assert.equal(dec.received[1].cost, null, 'no price on the line');
  near(dec.totals.received_m3, 150 * BBL); near(dec.totals.before_m3, 200 * BBL); near(dec.totals.cum_m3, 350 * BBL);
  near(dec.totals.received_cost, 1000, 1e-6); near(dec.totals.cum_cost, 3000, 1e-6); assert.equal(dec.totals.unpriced, 1);
  assert.deepEqual(dec.monthly.map((m) => [m.month, m.lines, m.in_period]), [['2026-11', 1, false], ['2026-12', 2, true]]);
  near(dec.monthly[0].cum_m3, 200 * BBL); near(dec.monthly[1].volume_m3, 150 * BBL); near(dec.monthly[1].cum_m3, 350 * BBL);
  // Date filter: from / to inside the month.
  const part = db.recapMonthlyFluids(wellId, { from: '2026-12-03', to: '2026-12-31' });
  assert.deepEqual(part.received.map((x) => x.reference), ['DN-3']);
  near(part.totals.before_m3, 300 * BBL); near(part.received[0].cum_well_m3, 350 * BBL);
  // The period ends before a later receipt: it is not counted.
  const nov = db.recapMonthlyFluids(wellId, { month: '2026-11' });
  assert.equal(nov.received.length, 1); near(nov.totals.cum_m3, 200 * BBL); assert.equal(nov.monthly.length, 1);
});

// A non-weighted mud with LGS 11 %vol (fresh water, no oil) and 30 ppb CaCO3 at SG 2.7: CaCO3 3.175 %vol.
const UNW = { fluid: 'WBM', salt: 'NaCl', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, weighted: false, caco3: true, caco3_sg: 2.7 };
const CHK = { mw: 9.2 * PPG, oil: 0, water: 89, cl: 0, caco3: 30 * M.PPB };

test('LGS correction: calculated, the percentage typed, or the value typed; the other follows with the LGS SG', () => {
  const calc = M.calcCheck(CHK, UNW).calc;
  assert.equal(calc.lgs_corr_vol.toFixed(2), '7.83'); assert.equal(calc.lgs_corr_src, 'calc');
  near(calc.lgs_corr_kgm3, 10 * 2.6 * calc.lgs_corr_vol);
  assert.deepEqual(M.lgsOf(calc), { vol: calc.lgs_corr_vol, kgm3: calc.lgs_corr_kgm3, corrected: true });
  // The percentage typed (mode pct): 7.5 %vol → 195 kg/m3.
  const pct = M.calcCheck({ ...CHK, lgs_corr_in: 7.5 }, { ...UNW, caco3_mode: 'pct' }).calc;
  near(pct.lgs_corr_vol, 7.5); near(pct.lgs_corr_kgm3, 195); assert.equal(pct.lgs_corr_src, 'typed');
  // The value typed (mode mass): 20 lb/bbl → %vol = kg/m3 ÷ (10 × 2.6).
  const mass = M.calcCheck({ ...CHK, lgs_corr_kgm3_in: 20 * M.PPB }, { ...UNW, caco3_mode: 'mass' }).calc;
  near(mass.lgs_corr_kgm3, 20 * M.PPB); near(mass.lgs_corr_vol, 20 * M.PPB / 26);
  // A value typed for the other mode is not used.
  const other = M.calcCheck({ ...CHK, lgs_corr_kgm3_in: 20 * M.PPB }, { ...UNW, caco3_mode: 'pct' }).calc;
  assert.equal(other.lgs_corr_src, 'calc');
  // Off: no correction, the LGS as it is.
  const off = M.calcCheck({ ...CHK, lgs_corr_in: 7.5 }, { ...UNW, caco3: false }).calc;
  assert.equal(off.lgs_corr_vol, null); assert.deepEqual(M.lgsOf(off), { vol: off.lgs_vol, kgm3: off.lgs_kgm3, corrected: false });
  // Out of range.
  assert.ok(M.calcCheck({ ...CHK, lgs_corr_in: -1 }, { ...UNW, caco3_mode: 'pct' }).errors.some((e) => /Corrected LGS/.test(e)));
  assert.ok(M.calcCheck({ ...CHK, lgs_corr_in: 12 }, { ...UNW, caco3_mode: 'pct' }).warnings.some((w) => /more than the LGS before/.test(w)));
  // The specification judges the corrected LGS: max 8 %vol → in spec corrected (7.83), out of spec without.
  const lim = { lgs_vol: { min: null, max: 8 } };
  assert.equal(M.specStatus(CHK, calc, lim).lgs_vol.status, 'ok');
  assert.equal(M.specStatus(CHK, M.calcCheck(CHK, { ...UNW, caco3: false }).calc, lim).lgs_vol.status, 'high');
});

test('10.0 saves what is corrected, carries it to the next report; the DMR prints the corrected LGS % and lb/bbl', async () => {
  const { db, wellId } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'WBM' });
  const mud = { fluid_type: 'WBM', weighting: 'unweighted', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, rheo_model: 'bingham', caco3_on: true, caco3_sg: 2.7 };
  db.saveReportMud(r1, { ...mud, caco3_mode: 'mass', checks: [{ time: '06:00', ...CHK, lgs_corr_kgm3_in: 20 * M.PPB }] });
  const back = db.getReportMud(r1);
  assert.equal(back.caco3_mode, 'mass'); near(back.checks[0].lgs_corr_kgm3_in, 20 * M.PPB);
  let D = db._dmrData(r1).cells.DMR;
  assert.equal(String(D.P77), '20.00', 'LGS lb/bbl as typed');
  assert.equal(String(D.P76), (20 * M.PPB / 26).toFixed(1), 'LGS %vol from the value');
  assert.equal(String(D.P81), '11.0', 'the LGS before the correction');
  // The percentage corrected.
  db.saveReportMud(r1, { ...mud, caco3_mode: 'pct', checks: [{ time: '06:00', ...CHK, lgs_corr_in: 7.5 }] });
  D = db._dmrData(r1).cells.DMR;
  assert.equal(String(D.P76), '7.5'); assert.equal(String(D.P77), (195 / M.PPB).toFixed(2));
  // Carried to the next report; an unknown mode is the percentage.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'WBM' });
  assert.equal(db.getReportMud(r2).caco3_mode, 'pct');
  db.saveReportMud(r1, { ...mud, caco3_mode: 'xx', checks: [CHK] });
  assert.equal(db.getReportMud(r1).caco3_mode, 'pct');
  // Not ticked: the LGS stays as it is.
  db.saveReportMud(r1, { ...mud, caco3_on: false, checks: [{ ...CHK, lgs_corr_in: 7.5 }] });
  D = db._dmrData(r1).cells.DMR;
  assert.equal(String(D.P76), '11.0'); assert.equal(D.A81, undefined);
});

test('ME service rate: the mud engineer lines take it, a line with its own rate keeps it, carried to the next day, in the DMR cost', async () => {
  const { db, wellId } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'WBM' });
  assert.equal(db.getDmr(r1).me_rate, null);
  db.saveDmr(r1, { me_rate: 900, engineering: [
    { description: 'Mud Engineer', qty: 1, rate: null },
    { description: 'Mud Supervisor', qty: 1, rate: 1200, rate_manual: true },
  ], services: [{ description: 'Solids control package', qty: 1, rate: 300 }] });
  let g = db.getDmr(r1);
  assert.equal(g.me_rate, 900);
  assert.deepEqual(g.engineering.map((l) => [l.description, l.rate, !!l.rate_manual]), [['Mud Engineer', 900, false], ['Mud Supervisor', 1200, true]]);
  assert.equal(g.services[0].rate, 300, 'the daily services keep their own rate');
  // The DMR daily engineering cost: 900 + 1200.
  const d1 = db._dmrData(r1);
  assert.ok(Object.values(d1.cells.DMR).includes('2100.00') || Object.values(d1.cells.DMR).includes('2,100.00'), 'engineering cost of the day in the DMR');
  // Next day: the rate is carried; changed to 950, the lines that follow it change.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'WBM' });
  g = db.getDmr(r2);
  assert.equal(g.me_rate, 900); assert.equal(g.carried, true);
  db.saveDmr(r2, { me_rate: 950, engineering: g.engineering });
  g = db.getDmr(r2);
  assert.deepEqual(g.engineering.map((l) => l.rate), [950, 1200]);
  assert.equal(db.getDmr(r1).me_rate, 900, 'each day keeps its own rate');
  // Cumulative engineering cost to day 2: 2100 + 950 + 1200.
  const d2 = db._dmrData(r2);
  assert.ok(Object.values(d2.cells.DMR).some((v) => /^4,?250\.00$/.test(String(v))), 'cumulative engineering cost in the DMR');
  assert.throws(() => db.saveDmr(r2, { me_rate: -1 }), /cannot be negative/);
  // Blank ME rate: the lines keep their rates.
  db.saveDmr(r2, { me_rate: null, engineering: [{ description: 'Mud Engineer', qty: 1, rate: 800 }] });
  assert.equal(db.getDmr(r2).engineering[0].rate, 800);
});
