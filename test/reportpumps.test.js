'use strict';
// Daily report mud pumps: pumps from the well configuration, SPM entered on the report, flow rate calculated.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const IN = 25.4;
const BBL = 0.158987294928; // m3
const GAL = 0.003785411784; // m3
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-P', well_number: '3', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const p1 = db.savePump(wellId, { pump_code: 'MP-01', name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: 6.5 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * 6.894757293 });
  const p2 = db.savePump(wellId, { pump_code: 'MP-02', name: 'Pump 2', pump_type: 'Duplex', liner_id_mm: 6.5 * IN, rod_diameter_mm: 2.5 * IN, stroke_length_mm: 16 * IN, vol_efficiency: 90, mech_efficiency: 90, max_spm: 65, max_pressure_kpa: 4000 * 6.894757293 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, p1, p2, r1 };
}

test('pumps come from the well configuration; flow = SPM × displacement × volumetric efficiency', async () => {
  const { db, p1, p2, r1 } = await setup();
  const g = db.getReportPumps(r1);
  assert.equal(g.saved, false);
  assert.deepEqual(g.pumps.map((p) => [p.pump_code, p.spm]), [['MP-01', null], ['MP-02', null]]);
  assert.equal(g.check.totals.flow_m3min, null, 'no pump running');

  const res = db.saveReportPumps(r1, [{ pump_id: p1, spm: 100 }, { pump_id: p2, spm: 0 }]);
  // Triplex 6-1/2" × 12": 3 × π/4 × 6.5² × 12 in³ = 0.12313 bbl/stk; at 96 % 0.11820 bbl/stk.
  const disp = 3 * Math.PI / 4 * 6.5 ** 2 * 12 * (IN / 1000) ** 3;
  const a = res.rows[0];
  near(a.displacement_100_m3stk, disp, 1e-12);
  near(a.displacement_eff_m3stk / BBL, 0.118203, 1e-5);
  near(a.flow_m3min, disp * 0.96 * 100, 1e-12);
  near(a.flow_m3min / GAL, 496.45, 0.01);
  // Duplex 6-1/2" × 16", 2-1/2" rod: 2 × π/4 × 16 × (2 × 6.5² − 2.5²) in³.
  near(res.rows[1].displacement_100_m3stk, 2 * Math.PI / 4 * 16 * (2 * 6.5 ** 2 - 2.5 ** 2) * (IN / 1000) ** 3, 1e-12);
  assert.equal(res.rows[1].running, false); assert.equal(res.rows[1].flow_m3min, 0);
  assert.equal(res.totals.running, 1);
  near(res.totals.flow_m3min, a.flow_m3min, 1e-12);
  near(res.totals.max_pressure_kpa, 5000 * 6.894757293, 1e-6);

  // Both running: totals add up; the lowest pressure rating applies.
  const both = db.validateReportPumps(r1, [{ pump_id: p1, spm: 100 }, { pump_id: p2, spm: 60 }]);
  near(both.totals.flow_m3min, both.rows[0].flow_m3min + both.rows[1].flow_m3min, 1e-12);
  assert.equal(both.totals.total_spm, 160);
  near(both.totals.max_pressure_kpa, 4000 * 6.894757293, 1e-6);
});

test('SPM above the maximum is refused on Validate & save; negative SPM is an error', async () => {
  const { db, p1, r1 } = await setup();
  const v = db.validateReportPumps(r1, [{ pump_id: p1, spm: 130 }]);
  assert.ok(v.errors.some((e) => /above the pump's maximum/.test(e.message)));
  assert.ok(db.validateReportPumps(r1, [{ pump_id: p1, spm: -5 }]).errors.some((e) => /negative/.test(e.message)));
  assert.throws(() => db.saveReportPumps(r1, [{ pump_id: p1, spm: 130 }], { strict: true }), /Correct these/);
  assert.equal(db.getReportPumps(r1).saved, false);
});

test('a saved report keeps its pump data when the configuration changes; refresh takes the new data', async () => {
  const { db, wellId, p1, p2, r1 } = await setup();
  db.saveReportPumps(r1, [{ pump_id: p1, spm: 100 }, { pump_id: p2, spm: 50 }]);
  const before = db.getReportPumps(r1).check.rows[0].flow_m3min;
  db.savePump(wellId, { id: p1, pump_code: 'MP-01', name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: 6 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, row_version: 1 });
  let g = db.getReportPumps(r1);
  assert.equal(g.config_changed, true);
  near(g.check.rows[0].flow_m3min, before, 1e-12);
  db.saveReportPumps(r1, [{ pump_id: p1, spm: 100 }, { pump_id: p2, spm: 50 }], { refresh: true });
  g = db.getReportPumps(r1);
  assert.equal(g.config_changed, false);
  near(g.check.rows[0].liner_id_mm, 6 * IN, 1e-9);
  assert.ok(g.check.rows[0].flow_m3min < before);
  assert.equal(g.check.rows[1].spm, 50, 'SPM kept on refresh');
});

test('the next report offers the SPM of the previous one; a pump out of service gives a warning', async () => {
  const { db, wellId, p1, p2, r1 } = await setup();
  db.saveReportPumps(r1, [{ pump_id: p1, spm: 95 }, { pump_id: p2, spm: 40 }]);
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const g = db.getReportPumps(r2);
  assert.equal(g.prev.report_no, 1);
  assert.equal(g.prev.spm[p1], 95);
  assert.ok(g.pumps.every((p) => p.spm === null), 'not filled in without the user');
  db._run("UPDATE mud_pumps SET status = 'Under maintenance' WHERE id = ?", [p2]);
  assert.ok(db.validateReportPumps(r2, [{ pump_id: p2, spm: 40 }]).warnings.some((w) => /Under maintenance/.test(w.message)));
});
