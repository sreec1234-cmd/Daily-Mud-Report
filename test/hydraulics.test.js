'use strict';
// 16.0 Hydraulics: API RP 13D power law in pipe and annulus, bit, ECD / ESD, circulation. Synthetic data only;
// the expected values were worked out separately, step by step in oilfield units.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/services/hydraulics');
const { MudDatabase } = require('../src/db');

const IN = 25.4; const FT = 0.3048; const GAL = 0.003785411784; const PPG = 119.826427; const PSI = 6.894757293; const BBL = 0.158987294928;
// Surface equipment, case 4 (the default): 0.00001 × 4 × 10 ppg × (PV 20 / 10)^0.14 × 400^1.86 psi.
const SURF4 = 0.00001 * 4 * 10 * (20 / 10) ** 0.14 * 400 ** 1.86;
// Bit: 10 × 400² / (12031 × 0.95² × TFA²), TFA = 3 × 12/32".
const BIT = 10 * 400 ** 2 / (12031 * 0.95 ** 2 * (3 * Math.PI / 4 * (12 / 32) ** 2) ** 2);
const near = (a, b, tol) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

// 10,000 ft of 5" drill pipe (ID 4.276") in 8.5" hole; 10 ppg, 600/300/100/3 = 50/30/20/4; 400 gpm; 3 × 12/32".
const L = 10000 * FT;
const hole = { ok: true, md_m: L, bit_depth_m: L, pipe_capacity_m3: 100 * BBL, annular_m3: 400 * BBL,
  intervals: [{ from_m: 0, to_m: L, kind: 'open', hole_mm: 8.5 * IN, washout: 1, pipe: '5" DP', od_mm: 5 * IN, id_mm: 4.276 * IN }] };
const base = { hole, mud: { mw_kgm3: 10 * PPG, r600: 50, r300: 30, r100: 20, r3: 4 }, flow_m3min: 400 * GAL, spm: 100,
  tfa_mm2: 3 * Math.PI / 4 * (12 / 32 * IN) ** 2, bit_size_mm: 8.5 * IN, shoe_md_m: 5000 * FT, pits_m3: 500 * BBL };

test('power law, velocities, pressure losses and bit as worked by hand', () => {
  const r = H.calculate(base);
  assert.equal(r.ok, true);
  near(r.rheology.n_pipe, 0.736538, 1e-6); near(r.rheology.k_pipe, 1.551731, 1e-6);
  near(r.rheology.n_ann, 0.459223, 1e-6); near(r.rheology.k_ann, 9.659225, 1e-5);
  const s = r.sections[0];
  near(s.ds_vel_mmin / FT, 536.201, 1e-3); assert.equal(s.ds_regime, 'turbulent');
  near(s.ann_vel_mmin / FT, 207.492, 1e-3); assert.equal(s.ann_regime, 'laminar');
  near(s.ds_loss_kpa / PSI, 479.478, 1e-2); near(s.ann_loss_kpa / PSI, 145.247 * 1.5, 1e-2);
  near(r.bit.dp_kpa / PSI, BIT, 1e-2); near(r.bit.jet_ms / FT, 387.276, 1e-2);
  near(BIT, 1342.22, 1e-2); near(r.bit.hhp_kw / 0.745699872, 282.696 / 0.95 ** 2, 1e-2); near(r.bit.hsi, 4.9819 / 0.95 ** 2, 1e-3);
  near(SURF4, 30.48, 1e-2); near(r.losses.surface_kpa / PSI, SURF4, 1e-9); assert.equal(r.losses.surface_case, 4);
  near(r.losses.total_kpa / PSI, SURF4 + 479.478 + 145.247 * 1.5 + BIT, 3e-2);
  near(H.calculate({ ...base, surface_case: 0 }).losses.total_kpa / PSI, 479.478 + 145.247 * 1.5 + BIT, 3e-2);
  near(H.calculate({ ...base, surface_case: 1 }).losses.surface_kpa / PSI, SURF4 * 22 / 4, 1e-6);
  near(r.losses.pct.surface + r.losses.pct.bit + r.losses.pct.ds + r.losses.pct.ann, 100, 1e-9);
  // Pump pressure against the total: within 20 % no warning, more is flagged.
  const tot = r.losses.total_kpa;
  const ok = H.calculate({ ...base, pump_pressure_kpa: tot * 1.1 }); near(ok.pump.diff_pct, 10, 1e-6); assert.ok(!ok.warnings.some((w) => /Pump pressure/.test(w)));
  const lo = H.calculate({ ...base, pump_pressure_kpa: tot * 1.5 }); assert.ok(lo.warnings.some((w) => /Pump pressure \(9\.0\) is 50 % more/.test(w)));
  assert.equal(r.pump, null);
  // ECD at TD (vertical: TVD = MD) = 10 + 145.247 / (0.052 × 10000); at the 5,000 ft shoe, half the annular loss.
  near(r.td.ecd_kgm3 / PPG, 10 + 145.2474 * 1.5 / (0.052 * 10000), 1e-5); near(r.shoe.ecd_kgm3 / PPG, 10 + 145.2474 * 1.5 / 2 / (0.052 * 5000), 1e-5);
  near(r.td.esd_kgm3 / PPG, 10, 1e-12);
  // The critical velocity is where the Reynolds number reaches 3470 − 1370 n.
  const n = r.rheology.n_ann; const K = r.rheology.k_ann;
  const atVc = H.flow(n, K, 3.5, 'ann', s.crit_vel_mmin / FT, 10, 1);
  near(atVc.re, 3470 - 1370 * n, 1e-6);
  // Circulation: 100 bbl at 400 gpm / 100 spm = 0.0952 bbl/stk → 1050 strokes, 10.5 min.
  near(r.circulation.surf_bit.strokes, 100 * BBL / (400 * GAL / 100), 1e-9); near(r.circulation.surf_bit.minutes, 100 * 42 / 400, 1e-9);
  near(r.circulation.surf_surf.minutes, 500 * 42 / 400, 1e-9); near(r.circulation.pits.minutes, 500 * 42 / 400, 1e-9);
});

test('motor and tools, cuttings, survey TVD, and what is missing', () => {
  const r = H.calculate({ ...base, motor_kpa: 300 * PSI, tools_kpa: 100 * PSI, rop_mh: 60 * FT, survey: [{ md_m: 0, tvd_m: 0 }, { md_m: L, tvd_m: 8000 * FT }] });
  near(r.losses.motor_kpa / PSI, 300, 1e-9); near(r.losses.tools_kpa / PSI, 100, 1e-9);
  near(r.losses.total_kpa / PSI, SURF4 + 479.478 + 145.247 * 1.5 + BIT + 400, 3e-2);
  // Cuttings: 60 ft/hr in 8.5" = 0.3940 ft³/min against 53.47 ft³/min of mud → Ca = 0.7316 %.
  const qc = 1 * Math.PI / 4 * (8.5 / 12) ** 2; const qm = 400 / 7.48051948;
  const ca = qc / (qc + qm);
  near(r.cuttings_fraction, ca, 1e-9);
  near(r.td.esd_cut_kgm3 / PPG, 10 * (1 - ca) + 2.6 * 8.345404 * ca, 1e-3);
  near(r.td.ecd_kgm3 / PPG, 10 + 145.2474 * 1.5 / (0.052 * 8000), 1e-4, 'TVD from the survey');
  near(r.td.ecd_cut_kgm3 - r.td.ecd_kgm3, r.td.esd_cut_kgm3 - r.td.esd_kgm3, 1e-9);
  assert.equal(H.calculate({ ...base, flow_m3min: null }).ok, false);
  assert.match(H.calculate({ ...base, mud: { mw_kgm3: 1200 } }).reason, /600 and 300/);
  const noAnn = H.calculate({ ...base, mud: { mw_kgm3: 1200, r600: 50, r300: 30 } });
  assert.ok(noAnn.warnings.some((w) => /600\/300 power law/.test(w)));
  assert.ok(H.calculate({ ...base, tfa_mm2: null }).warnings.some((w) => /No nozzles/.test(w)));
});

test('16.0 of a daily report: geometry, BHA, bit, mud check, pumps; saved with the report', async () => {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-HY', well_number: '1', rig_name: 'Rig Y', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-03-05' });
  const bhaId = db.saveBha({ well_id: wellId, name: 'BHA 1', hole_size_mm: 8.5 * IN, components: [
    { description: '8 1/2" PDC bit', od_mm: 8.5 * IN, length_m: 0.3 },
    { description: '6 1/2" drill collar', od_mm: 6.5 * IN, id_mm: 2.8125 * IN, length_m: 9.4, quantity: 9 },
    { description: '5" drill pipe', od_mm: 127, id_mm: 108.6, length_m: 9.45, fill_to_surface: true },
  ] });
  db.saveReportS2(r1, { md_m: 1800, bit_depth_m: 1800, bha_id: bhaId,
    casing: [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.681 * IN, top_md_m: 0, shoe_md_m: 1450 }],
    openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1450, end_md_m: 1800 },
    bit: { bit_no: '1', size_mm: 8.5 * IN, nozzles: [{ count: 5, size_32nd: 12 }] } });
  db.saveReportMud(r1, { fluid_type: 'OBM', checks: [{ mw: 1200, r600: 60, r300: 36, r100: 24, r6: 8, r3: 7 }, { mw: 1210, r600: 62, r300: 37, r100: 25, r6: 8, r3: 7 }] });
  const p1 = db.savePump(wellId, { pump_code: 'MP-01', name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: 6.5 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * PSI });
  db.saveReportPumps(r1, [{ pump_id: p1, spm: 100 }]);
  const flow = db.getReportPumps(r1).check.totals.flow_m3min;
  const d = db.hydraulicsReport(r1);
  const r = d.result;
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.check_no, 2, 'the last mud check');
  near(r.mw_kgm3, 1210, 1e-9); near(r.flow_m3min, flow, 1e-12);
  // Sections from surface to the bit: casing × DP, open hole × DP, open hole × DC (the full-gauge bit is left out).
  assert.equal(r.sections.length, 3);
  assert.deepEqual(r.sections.map((s) => s.kind), ['cased', 'open', 'open']);
  near(r.sections.reduce((a, s) => a + s.length_m, 0), 1800 - 0.3, 1e-6);
  near(r.sections[2].length_m, 9.4 * 9, 1e-6);
  // Bit: 5 × 12/32".
  const A = 5 * Math.PI / 4 * (12 / 32) ** 2; const q = flow / GAL; const rho = 1210 / PPG;
  near(r.bit.dp_kpa / PSI, rho * q * q / (12031 * 0.95 ** 2 * A * A), 1e-3);
  near(r.shoe.md_m, 1450, 1e-9);
  assert.ok(r.td.ecd_kgm3 > 1210 && r.shoe.ecd_kgm3 > 1210, 'annular friction adds to the mud weight');
  assert.deepEqual(r.errors, []);
  near(r.circulation.surf_bit.strokes, r.circulation.surf_bit.volume_m3 / (flow / 100), 1e-9);
  // Choose check 1 and enter the motor loss; saved with the report.
  const s = db.saveReportHydraulics(r1, { check_no: 1, motor_kpa: 2000, tools_kpa: null, cuttings_kgm3: null });
  assert.equal(s.result.check_no, 1); near(s.result.mw_kgm3, 1200, 1e-9); near(s.result.losses.motor_kpa, 2000, 1e-9);
  const again = db.hydraulicsReport(r1);
  assert.equal(again.saved, true); assert.equal(again.settings.check_no, 1); assert.equal(again.settings.motor_kpa, 2000);
  assert.ok(JSON.parse(db._scalar('SELECT results_json FROM report_hydraulics WHERE report_id = ?', [r1])).losses.total_kpa > 2000);
  assert.throws(() => db.saveReportHydraulics(r1, { motor_kpa: -1 }), /cannot be negative/);
  // Surface equipment case kept with the report; pump pressure typed in 9.0 is the DMR value and is compared in 16.0.
  const sc = db.saveReportHydraulics(r1, { check_no: 1, motor_kpa: 2000, surface_case: 2 });
  assert.equal(db.hydraulicsReport(r1).settings.surface_case, 2); assert.equal(sc.result.losses.surface_case, 2);
  near(sc.result.losses.surface_kpa / PSI, 0.00001 * 8 * (1200 / PPG) * (24 / (1200 / PPG)) ** 0.14 * (flow / GAL) ** 1.86, 1e-6);
  assert.equal(db.getReportS2(r1).s2.pump_pressure_kpa, null);
  const s2 = db.getReportS2(r1);
  db.saveReportS2(r1, { ...s2.s2, casing: s2.casing, openhole: s2.openhole, bit: s2.bit, pump_pressure_kpa: 2500 * PSI });
  near(db.getReportS2(r1).s2.pump_pressure_kpa, 2500 * PSI, 1e-9); near(db.getDmr(r1).pump_pressure_kpa, 2500 * PSI, 1e-9);
  const withPump = db.hydraulicsReport(r1).result;
  near(withPump.pump.measured_kpa, 2500 * PSI, 1e-9); near(withPump.pump.calc_kpa, withPump.losses.total_kpa, 1e-9);
  near(db.hydraulicsReport(r1, { live: { pump_pressure_kpa: 1000 * PSI } }).result.pump.measured_kpa, 1000 * PSI, 1e-9);
  assert.match(db.validateReportS2(r1, { ...s2.s2, pump_pressure_kpa: -5 }).errors.map((e) => e.message).join(), /Pump pressure cannot be negative/);
  // The lines on screen: another flow rate gives other losses, nothing saved.
  const live = db.hydraulicsReport(r1, { data: { check_no: 1, motor_kpa: 2000 }, live: { pumps: { flow_m3min: flow / 2, total_spm: 50 } } });
  assert.ok(live.result.losses.ds_kpa < s.result.losses.ds_kpa);
  assert.equal(db.hydraulicsReport(r1).result.flow_m3min, flow);
  // Without pumps: a clear reason.
  db.saveReportPumps(r1, [{ pump_id: p1, spm: 0 }]);
  assert.match(db.hydraulicsReport(r1).result.reason, /no flow rate/);
});

test('build 75: nozzle coefficient 0.95 in the bit loss; nearly equal 600 and 300 rpm readings are flagged', () => {
  // 9.0 ppg, 800 gpm, TFA 0.3728 in²: 3446 psi without a nozzle coefficient, ÷ 0.95² with it (10858 in place of 12031).
  const r = H.calculate({ ...base, mud: { ...base.mud, mw_kgm3: 9 * PPG }, flow_m3min: 800 * GAL, tfa_mm2: 0.3728 * IN ** 2 });
  near(r.bit.dp_kpa / PSI, 800 ** 2 * 9 / (10858 * 0.3728 ** 2), 1); near(r.bit.dp_kpa / PSI * 0.95 ** 2, 3446, 2);
  const low = H.calculate({ ...base, mud: { mw_kgm3: 9 * PPG, r600: 34, r300: 31, r100: 21, r3: 8 } });
  assert.ok(low.warnings.some((w) => /600 and 300 rpm readings are nearly the same/.test(w)));
  assert.ok(!H.calculate(base).warnings.some((w) => /nearly the same/.test(w)));
});
