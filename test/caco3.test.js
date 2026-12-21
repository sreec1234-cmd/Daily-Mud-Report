'use strict';
// Build 78: 10.0 Mud properties, the optional LGS correction for calcium carbonate. Synthetic data only.
//   CaCO3 (vol%) = [CaCO3 (ppb) ÷ (CaCO3 SG × 350)] × 100; corrected operational LGS = reported LGS − CaCO3 (vol%).
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const M = require('../src/services/mudcalc');

const near = (a, b, tol = 1e-6) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const PPG = 119.826427;
// A non-weighted mud: all corrected solids are LGS, so the reported LGS can be set exactly from the retort.
const UNW = { fluid: 'WBM', salt: 'NaCl', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, weighted: false };

test('worked example: LGS 11 %, CaCO3 30 ppb, SG 2.70 → CaCO3 3.175 %vol, corrected LGS 7.83 %vol', () => {
  // Fresh water filtrate (no chlorides): brine = water, so LGS = 100 − oil − water = 11 %.
  const c = { mw: 9.2 * PPG, oil: 0, water: 89, cl: 0, caco3: 30 * M.PPB };
  const { calc, errors, warnings } = M.calcCheck(c, { ...UNW, caco3: true, caco3_sg: 2.7 });
  assert.deepEqual(errors, []); assert.deepEqual(warnings.filter((w) => /CaCO3/.test(w)), []);
  near(calc.lgs_vol, 11, 1e-9);
  near(calc.caco3_vol, 30 / (2.7 * 350) * 100, 1e-12);
  assert.equal(calc.caco3_vol.toFixed(3), '3.175');
  assert.equal(calc.lgs_corr_vol.toFixed(2), '7.83');
});

test('switched off, or without a CaCO3 value, nothing changes', () => {
  const c = { mw: 9.2 * PPG, oil: 0, water: 89, cl: 0, caco3: 30 * M.PPB };
  const off = M.calcCheck(c, UNW).calc;
  assert.equal(off.caco3_vol, null); assert.equal(off.lgs_corr_vol, null); near(off.lgs_vol, 11, 1e-9);
  const blank = M.calcCheck({ ...c, caco3: null }, { ...UNW, caco3: true, caco3_sg: 2.7 }).calc;
  assert.equal(blank.caco3_vol, null); assert.equal(blank.lgs_corr_vol, null);
  // CaCO3 without a solids analysis: the CaCO3 vol% only.
  const noLgs = M.calcCheck({ caco3: 30 * M.PPB }, { ...UNW, caco3: true, caco3_sg: 2.7 }).calc;
  near(noLgs.caco3_vol, 3.1746, 1e-4); assert.equal(noLgs.lgs_corr_vol, null);
});

test('more CaCO3 than LGS is a warning, a negative value an error', () => {
  const c = { mw: 9.2 * PPG, oil: 0, water: 98, cl: 0, caco3: 30 * M.PPB }; // LGS 2 %
  const r = M.calcCheck(c, { ...UNW, caco3: true, caco3_sg: 2.7 });
  assert.equal(r.calc.lgs_corr_vol, null);
  assert.ok(r.warnings.some((w) => /more than the LGS/.test(w)));
  const neg = M.calcCheck({ ...c, caco3: -1 }, { ...UNW, caco3: true, caco3_sg: 2.7 });
  assert.ok(neg.errors.some((e) => /CaCO3/.test(e)));
});

test('10.0 saves the option and the CaCO3 of each check, carries the option to the next report, and the DMR prints it', async () => {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-1', well_number: '1', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 2000, status: 'Planned', engineer_name: 'Eng' });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'WBM' });
  const fresh = db.getReportMud(r1);
  assert.equal(fresh.caco3_on, false); near(fresh.caco3_sg, 2.7);
  const res = db.saveReportMud(r1, { fluid_type: 'WBM', weighting: 'unweighted', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, rheo_model: 'bingham', caco3_on: true, caco3_sg: 2.7,
    checks: [{ time: '06:00', mw: 9.2 * PPG, oil: 0, water: 89, cl: 0, caco3: 30 * M.PPB }] });
  assert.equal(res.saved, true);
  const back = db.getReportMud(r1);
  assert.equal(back.caco3_on, true); near(back.caco3_sg, 2.7); near(back.checks[0].caco3, 30 * M.PPB, 1e-9);
  assert.equal(back.check.calc[0].lgs_corr_vol.toFixed(2), '7.83');
  // Build 90: the DMR (WBM layout) prints the corrected LGS on the LGS rows (76 %vol, 77 lb/bbl) and the LGS before the
  // correction on row 81; nothing on row 81 when the option is off.
  const d = db._dmrData(r1);
  assert.equal(d.format, 'WBM');
  assert.equal(String(d.cells.DMR.P76), '7.8');
  assert.equal(String(d.cells.DMR.P77), (10 * 2.6 * back.check.calc[0].lgs_corr_vol / M.PPB).toFixed(2));
  assert.equal(d.cells.DMR.A81, 'LGS before CaCO3 corr.'); assert.equal(String(d.cells.DMR.P81), '11.0');
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'WBM' });
  const next = db.getReportMud(r2);
  assert.equal(next.caco3_on, true, 'the option is carried to the next report'); assert.equal(next.checks.length, 0);
  db.saveReportMud(r1, { ...back, caco3_on: false });
  const off = db._dmrData(r1).cells.DMR;
  assert.equal(off.A81, undefined); assert.equal(String(off.P76), '11.0', 'not corrected: the LGS as the solids analysis gives it');
});
