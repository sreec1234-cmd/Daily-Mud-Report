'use strict';
// Daily report 2.10 mud properties: calculations by fluid type and salt, rheological models, storage. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const Units = require('../src/services/units');
const M = require('../src/services/mudcalc');

const near = (a, b, tol = 1e-6) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const PPG = 119.826427;
const OBM = { fluid: 'OBM', salt: 'CaCl2', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2 };

test('Bingham, LSRYP and gels from the dial readings', () => {
  const { calc } = M.calcCheck({ r600: 60, r300: 38, r6: 9, r3: 8 }, OBM);
  assert.equal(calc.pv, 22);
  near(calc.yp, 16 * M.LB100FT2, 1e-9); // 38 − 22
  near(calc.lsryp, 7 * M.LB100FT2, 1e-9); // 2 × 8 − 9
});

test('OBM with CaCl2: salt %wt, brine, corrected solids, O/W, lime and the solids split', () => {
  // 12.0 ppg, retort 66 % oil / 14 % water, 40,000 mg/L whole mud chlorides, POM 2.5 mL.
  const c = { mw: 12 * PPG, oil: 66, water: 14, cl: 40000, pom: 2.5 };
  const { calc, errors } = M.calcCheck(c, OBM);
  assert.deepEqual(errors, []);
  const cacl2 = 1.565 * 40000; // mg/L whole mud
  const w = 100 * cacl2 / (cacl2 + 1e4 * 14);
  near(calc.salt_mgl, cacl2, 1e-9);
  near(calc.salt_wt, w, 1e-9);
  const rho = 0.99707 + 0.007923 * w + 0.00004964 * w * w; // g/cm³
  const rb = rho / 0.99707; // SG: fresh water = 1
  near(calc.brine_sg, rb, 1e-12);
  const vb = 100 * 14 / (rb * (100 - w));
  near(calc.brine_vol, vb, 1e-9);
  near(calc.corrected_solids, 100 - 66 - vb, 1e-9);
  near(calc.total_solids, 20, 1e-12);
  assert.equal(calc.ratio, '83/17'); // 66/80 = 82.5 %
  near(calc.wps_ppm, 1e4 * w, 1e-6);
  near(calc.wps_mgl, 1e4 * w * rho, 1e-6);
  near(calc.lime, 1.295 * 2.5 * M.PPB, 1e-9);
  const sgMud = 12 / 8.33; // mud SG over fresh water, 8.33 ppg
  const ss = (100 * sgMud - 66 * 0.81 - rb * vb) / (100 - 66 - vb);
  near(calc.solids_sg, ss, 1e-9);
  const hgs = (ss - 2.6) / (4.2 - 2.6) * (100 - 66 - vb);
  near(calc.hgs_vol, hgs, 1e-9);
  near(calc.lgs_vol, 100 - 66 - vb - hgs, 1e-9);
  near(calc.lgs_kgm3, 10 * 2.6 * calc.lgs_vol, 1e-9);
  near(calc.hgs_kgm3, 10 * 4.2 * hgs, 1e-9);
  // In lb/bbl the solids concentration is about 3.5 × SG × %vol.
  near(Units.fromCanonical(calc.hgs_kgm3, 'concentration', 'ppb'), 3.505 * 4.2 * hgs, 0.01 * hgs);
});

test('blank or part-filled checks give no negative or made-up values', () => {
  const { calc, errors } = M.calcCheck({}, OBM);
  assert.deepEqual(errors, []);
  for (const k of ['pv', 'yp', 'lsryp', 'total_solids', 'corrected_solids', 'salt_wt', 'brine_vol', 'solids_sg', 'lgs_vol', 'hgs_vol', 'lgs_kgm3', 'hgs_kgm3', 'lime']) assert.equal(calc[k], null, k);
  assert.equal(calc.ratio, null);
  // Mud weight and retort but no chlorides: corrected solids wait for the brine.
  const p = M.calcCheck({ mw: 1500, oil: 60, water: 20 }, OBM).calc;
  assert.equal(p.corrected_solids, null); assert.equal(p.lgs_vol, null);
  // An impossible solids density is reported, not split into negative LGS / HGS.
  const bad = M.calcCheck({ mw: 900, oil: 60, water: 20, cl: 30000 }, OBM);
  assert.equal(bad.calc.lgs_vol, null); assert.equal(bad.calc.hgs_vol, null);
  assert.ok(bad.warnings.some((x) => /outside the LGS to HGS range/.test(x)));
  // Retort over 100 % is an error, and no total solids.
  const over = M.calcCheck({ oil: 80, water: 30 }, OBM);
  assert.equal(over.calc.total_solids, null);
  assert.ok(over.errors.some((x) => /more than 100/.test(x)));
});

test('NaCl uses its own chloride factor and brine table; SBM reads S/W', () => {
  const opts = { ...OBM, fluid: 'SBM', salt: 'NaCl', base_sg: 0.78 };
  const { calc } = M.calcCheck({ oil: 70, water: 15, cl: 20000 }, opts);
  const nacl = 1.648 * 20000; const w = 100 * nacl / (nacl + 1e4 * 15);
  near(calc.salt_wt, w, 1e-9);
  near(calc.brine_sg, (0.99707 + 0.006504 * w + 0.00004395 * w * w) / 0.99707, 1e-12);
  assert.equal(calc.ratio, '82/18');
  // Above saturation is flagged.
  const sat = M.calcCheck({ oil: 70, water: 5, cl: 100000 }, opts);
  assert.ok(sat.warnings.some((x) => /above saturation/.test(x)));
});

test('sodium formate takes the measured %wt and brine SG', () => {
  const opts = { ...OBM, salt: 'HCOONa' };
  const { calc } = M.calcCheck({ mw: 1400, oil: 60, water: 20, cl: 5000, salt_wt: 30, brine_sg: 1.2 }, opts);
  near(calc.salt_wt, 30); near(calc.brine_sg, 1.2);
  assert.equal(calc.salt_mgl, null, 'chlorides are not formate');
  near(calc.brine_vol, 100 * 20 / (1.2 * 70), 1e-9);
  near(calc.wps_mgl, 1e4 * 30 * 1.2, 1e-9);
  // Without the measured values, nothing is assumed.
  const none = M.calcCheck({ mw: 1400, oil: 60, water: 20 }, opts).calc;
  assert.equal(none.brine_vol, null); assert.equal(none.corrected_solids, null);
});

test('WBM: filtrate chlorides solved for %wt, no O/W ratio and no excess lime', () => {
  const opts = { fluid: 'WBM', salt: 'NaCl', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2 };
  const { calc } = M.calcCheck({ mw: 1250, oil: 0, water: 85, cl: 60000, pom: 3 }, opts);
  const w = calc.salt_wt;
  near(w, 1.648 * 60000 / (1e4 * M.brineSg('NaCl', w)), 1e-7); // W = C / (10⁴ ρ(W))
  assert.equal(calc.ratio, null); assert.equal(calc.lime, null);
  near(calc.corrected_solids, 100 - calc.brine_vol, 1e-9);
  assert.ok(calc.solids_sg > 2.6 && calc.solids_sg < 4.2);
});

test('rheological models: power law and Herschel-Bulkley (API RP 13D)', () => {
  const c = { r600: 52, r300: 31, r200: 23, r100: 15, r6: 6, r3: 5 };
  const m = M.rheology(c);
  const np = 3.32 * Math.log10(52 / 31);
  near(m.powerlaw.n_pipe, np, 1e-12);
  near(m.powerlaw.k_pipe, 0.1 * 5.11 * 52 / 1022 ** np, 1e-12);
  const na = 0.657 * Math.log10(15 / 5);
  near(m.powerlaw.n_ann, na, 1e-12);
  near(m.powerlaw.k_ann, 0.1 * 5.11 * 15 / 170.2 ** na, 1e-12);
  const ty = 2 * 5 - 6; const n = 3.32 * Math.log10((52 - ty) / (31 - ty));
  near(m.hb.tau_y_pa, ty * M.LB100FT2, 1e-12);
  near(m.hb.n, n, 1e-12);
  near(m.hb.k, (31 - ty) / 511 ** n * M.LB100FT2, 1e-12);
  // Each model goes through its own reference readings.
  near(m.bingham.predicted[600], 52, 1e-9); near(m.bingham.predicted[300], 31, 1e-9);
  near(m.hb.predicted[300], 31, 0.05); near(m.hb.predicted[600], 52, 0.1);
  assert.equal(m.best, 'hb');
  assert.equal(typeof m.bingham.dial, 'undefined', 'results are plain data');
  // No Herschel-Bulkley when the low shear yield is negative.
  assert.equal(M.rheology({ r600: 40, r300: 25, r6: 6, r3: 2 }).hb, null);
});

test('new unit quantities are exact', () => {
  near(Units.toCanonical(2, 'cake_thickness', '1/32in'), 2 * 25.4 / 32, 1e-12);
  near(Units.toCanonical(1, 'consistency', 'lb.s^n/100ft2'), 0.4788026, 1e-12);
  near(Units.toCanonical(1, 'consistency', 'dyne.s^n/cm2'), 0.1, 1e-12);
});

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-1', well_number: '1', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 2000, status: 'Planned', engineer_name: 'Eng' });
  return { db, wellId };
}

test('2.10 saves, reads back, keeps the report list in step and carries settings to the next report', async () => {
  const { db, wellId } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'OBM' });
  const fresh = db.getReportMud(r1);
  assert.equal(fresh.saved, false); assert.equal(fresh.fluid_type, 'OBM'); near(fresh.lgs_sg, 2.6); near(fresh.base_sg, 0.81);
  const checks = [
    { time: '06:00', source: 'Flowline', mw: 13 * PPG, r600: 60, r300: 38, r6: 9, r3: 8, gel10s: 9 * M.LB100FT2, oil: 66, water: 14, cl: 40000, pom: 2.5, es: 650, hthp_cake: 2 * 0.79375, junk: 'x' },
    { time: '18:00', mw: 13.1 * PPG },
    {},
  ];
  const res = db.saveReportMud(r1, { fluid_type: 'OBM', salt_type: 'CaCl2', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, rheo_model: 'hb', checks });
  assert.equal(res.saved, true);
  const back = db.getReportMud(r1);
  assert.equal(back.saved, true); assert.equal(back.checks.length, 2, 'blank checks are dropped'); assert.equal(back.rheo_model, 'hb');
  assert.equal(back.checks[0].junk, undefined);
  near(back.check.calc[0].pv, 22);
  // The report list shows the first check's mud weight in the settings' mud weight unit.
  const mwUnit = db.getSettings().mw_unit;
  near(db.listReports(wellId)[0].mw, Units.fromCanonical(13 * PPG, 'mud_weight', mwUnit), 1e-9);
  const old = db._all('SELECT * FROM mud_checks WHERE report_id = ? ORDER BY seq', [r1]);
  assert.equal(old.length, 2); near(old[0].yp, 16, 1e-9); assert.equal(old[0].owr, '83/17'); near(old[0].cake, 2, 1e-9);
  // Saving the report header keeps the checks.
  db.saveReport({ id: r1, well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'OBM' });
  assert.equal(db._scalar('SELECT COUNT(*) FROM mud_checks WHERE report_id = ?', [r1]), 2);
  // The next report starts with the same fluid, salt and densities and no checks.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'OBM' });
  const next = db.getReportMud(r2);
  assert.equal(next.carried, true); assert.equal(next.rheo_model, 'hb'); near(next.hgs_sg, 4.2); assert.equal(next.checks.length, 0);
});

test('2.10 refuses a seventh check and, when strict, any error', async () => {
  const { db, wellId } = await setup();
  const r = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  assert.throws(() => db.saveReportMud(r, { checks: Array.from({ length: 7 }, () => ({ mw: 1200 })) }), /At most 6/);
  assert.throws(() => db.saveReportMud(r, { checks: [{ r600: 20, r300: 30 }] }, { strict: true }), /600 rpm reading is lower/);
  assert.equal(db.saveReportMud(r, { checks: [{ r600: 20, r300: 30 }] }).errors.length, 1, 'a plain save keeps the work');
  assert.equal(db.validateReportMud(r, { checks: [{ r600: 40, r300: 25 }] }).errors.length, 0);
});

test('checks of the old mud properties screen are read into 2.10 in canonical units', async () => {
  const { db, wellId } = await setup();
  db.saveSettings({ mw_unit: 'ppg' });
  const r = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'KCl polymer',
    checks: [{ mw: 10, fv: 48, r600: 40, r300: 25, gel10s: 4, flowline_temp: 122, cake: 1, api_fl: 5.2, cl: 30000, mbt: 15 }] });
  const m = db.getReportMud(r);
  assert.equal(m.legacy, true); assert.equal(m.fluid_type, 'WBM');
  near(m.checks[0].mw, 10 * PPG, 1e-9); near(m.checks[0].flowline_temp, 50, 1e-9); near(m.checks[0].gel10s, 4 * M.LB100FT2, 1e-9);
  near(m.checks[0].api_cake, 0.79375, 1e-12); near(m.checks[0].mbt, 15 * M.PPB, 1e-9);
});

test('database version 6 has the mud properties table and the SI units for it', async () => {
  const { db } = await setup();
  assert.equal(db._scalar('PRAGMA user_version'), 30);
  assert.equal(db._scalar("SELECT COUNT(*) FROM sqlite_master WHERE name = 'report_mud'"), 1);
  const si = db._profileItems(db._scalar("SELECT id FROM unit_profiles WHERE kind = 'si'"));
  assert.deepEqual([si.cake_thickness, si.consistency], ['mm', 'Pa.s^n']);
  const oil = db._profileItems(db._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'"));
  assert.deepEqual([oil.cake_thickness, oil.consistency], ['1/32in', 'lb.s^n/100ft2']);
});

test('2.10 compares each check with the mud programme interval specification', async () => {
  const { db, wellId } = await setup();
  const pid = db.createMudProgrammeRevision(wellId);
  const id = typeof pid === 'object' ? pid.id : pid;
  db.saveMudProgrammeIntervals(id, [
    { source: 'manual', hole_section: '16"', mud_system: 'WBM', start_md_m: 0, end_md_m: 1000, mw_min_kgm3: 1080, mw_max_kgm3: 1150 },
    { source: 'manual', hole_section: '12-1/4"', mud_system: 'OBM', start_md_m: 1000, end_md_m: 2500, mw_min_kgm3: 1300, mw_max_kgm3: 1400, pv_min_mpas: 18, pv_max_mpas: 28,
      yp_min_pa: 12 * M.LB100FT2, yp_max_pa: 20 * M.LB100FT2, hthp_fl_max_ml: 4, es_min_v: 500, owr: '75/25 - 85/15', excess_lime_min_kgm3: 3 * M.PPB, excess_lime_max_kgm3: 5 * M.PPB },
  ]);
  db.approveMudProgramme(id);
  const r = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'OBM' });
  db.saveReportS2(r, { md_m: 1800 });
  const m = db.getReportMud(r);
  assert.equal(m.spec.how, 'depth'); assert.equal(m.spec.interval.hole_section, '12-1/4"'); assert.equal(m.spec.programme.status, 'Approved');
  const checks = [{ mw: 1450, r600: 60, r300: 38, hthp_fl: 3.2, es: 450, oil: 64, water: 16, pom: 1 }];
  const v = db.validateReportMud(r, { ...m, checks });
  const s = v.calc[0].spec;
  assert.equal(s.mw.status, 'high'); assert.equal(s.pv.status, 'ok'); assert.equal(s.yp.status, 'ok'); assert.equal(s.hthp_fl.status, 'ok');
  assert.equal(s.es.status, 'low'); assert.equal(s.ratio.status, 'ok'); assert.equal(s.lime.status, 'low');
  assert.ok(v.warnings.some((w) => w.spec && /Mud weight above maximum, Electrical stability below minimum, Excess lime below minimum/.test(w.message)));
  assert.equal(v.errors.length, 0, 'out of specification is a warning, not an error');
  // The interval chosen in 2.1 (or on screen) wins over the depth.
  const first = db.currentMudProgramme(wellId).rows[0].id;
  const w = db.validateReportMud(r, { ...m, checks: [{ mw: 1100 }], interval_id: first });
  assert.equal(w.spec.how, 'interval'); assert.equal(w.calc[0].spec.mw.status, 'ok');
  assert.ok(db.saveReportMud(r, { ...m, checks, interval_id: first }).saved);
  // Without a mud programme there is no specification.
  const other = await setup();
  const r2 = other.db.saveReport({ well_id: other.wellId, report_no: 1, report_date: '2027-01-05' });
  assert.equal(other.db.getReportMud(r2).spec, null);
});

test('10.0: a second fluid (WBM beside OBM) is saved with its own checks and copied with the previous day', async () => {
  const { db, wellId } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'OBM' });
  assert.equal(db.previousReportMud(r1), null, 'no earlier report');
  const res = db.saveReportMud(r1, {
    fluid_type: 'OBM', salt_type: 'CaCl2', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, checks: [{ mw: 13 * PPG, r600: 60, r300: 38 }],
    fluid2: { fluid_type: 'WBM', base_sg: 1, lgs_sg: 2.6, hgs_sg: 4.2, checks: [{ mw: 9.5 * PPG, r600: 40, r300: 25 }, { r600: 20, r300: 30 }] },
  });
  // The second fluid is checked on its own, its messages named "Fluid 2".
  assert.ok(res.errors.some((e) => /^Fluid 2 \(Water based mud \(WBM\)\), check 2: 600 rpm/.test(e.message)));
  const back = db.getReportMud(r1);
  assert.equal(back.fluid_type, 'OBM'); assert.equal(back.fluid2.fluid_type, 'WBM'); assert.equal(back.fluid2.salt_type, 'NaCl');
  assert.equal(back.fluid2.checks.length, 2); near(back.check.fluid2.calc[0].pv, 15); near(back.check.calc[0].pv, 22);
  // The report list keeps the checks of the first fluid.
  assert.equal(db._scalar('SELECT COUNT(*) FROM mud_checks WHERE report_id = ?', [r1]), 1);
  // Next report: the second fluid is offered again without checks; the previous day's properties can be copied.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'OBM' });
  const next = db.getReportMud(r2);
  assert.equal(next.fluid2.fluid_type, 'WBM'); assert.equal(next.fluid2.checks.length, 0);
  const prev = db.previousReportMud(r2);
  assert.equal(prev.report_no, 1); assert.equal(prev.checks.length, 1); near(prev.checks[0].mw, 13 * PPG); assert.equal(prev.fluid2.checks.length, 2);
  // A second fluid with no values is not kept.
  db.saveReportMud(r1, { fluid_type: 'OBM', checks: [{ mw: 13 * PPG }], fluid2: { fluid_type: 'WBM', checks: [{}] } });
  assert.equal(db.getReportMud(r1).fluid2, null);
});
