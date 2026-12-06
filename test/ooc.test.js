'use strict';
// Oil on cuttings from a retort test (EPA 40 CFR 435 Appendix 7 / API RP 13B-2) and in 12.0 Solids control.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const OOC = require('../src/services/ooc');
const { MudDatabase } = require('../src/db');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test('retort by weight: wet and dry basis, water, solids and the mass balance', () => {
  // 50.00 g wet cuttings; 6.20 g oil (receiver 120.00 → 135.40 g with 9.2 mL water); 34.30 g dry solids.
  const r = OOC.calc({ a_g: 400, b_g: 450, e_g: 434.3, c_g: 120, d_g: 135.4, water_ml: 9.2 });
  assert.ok(r.ok, JSON.stringify(r.errors));
  near(r.wet_g, 50); near(r.dry_g, 34.3, 1e-9); near(r.oil_g, 6.2, 1e-9); near(r.water_g, 9.2);
  near(r.oil_wet_pct, 12.4, 1e-9); near(r.oil_wet_gkg, 124, 1e-9);
  near(r.oil_dry_gkg, 6.2 / 34.3 * 1000, 1e-9); near(r.oil_dry_pct, 6.2 / 34.3 * 100, 1e-9);
  near(r.water_pct, 18.4, 1e-9); near(r.solids_pct, 68.6, 1e-9);
  near(r.balance, (34.3 + 6.2 + 9.2) / 50, 1e-12);
  assert.equal(r.warnings.length, 0);
});

test('retort by oil volume × base fluid SG, checks and a mass balance outside 0.95 to 1.05', () => {
  const r = OOC.calc({ method: 'volume', a_g: 400, b_g: 450, e_g: 434.3, oil_ml: 7.5, oil_sg: 0.82, water_ml: 9.2 });
  assert.ok(r.ok);
  near(r.oil_g, 6.15, 1e-12); near(r.oil_wet_pct, 12.3, 1e-9);
  const bad = OOC.calc({ a_g: 400, b_g: 450, e_g: 420, c_g: 120, d_g: 125, water_ml: 2 });
  assert.ok(bad.ok); assert.match(bad.warnings.join(), /mass balance .* 0\.500, outside 0\.95 to 1\.05/);
  assert.match(OOC.calc({ a_g: 400, b_g: 390, e_g: 395, c_g: 1, d_g: 2, water_ml: 0 }).errors.join(), /B must be more than A/);
  assert.match(OOC.calc({ a_g: 400, b_g: 450, e_g: 420, c_g: 120, d_g: 121, water_ml: 5 }).errors.join(), /oil comes out negative/);
  assert.match(OOC.calc({ a_g: 400 }).errors.join(), /the retort weight with wet cuttings/);
  assert.equal(OOC.calc(null).ok, false);
});

test('12.0: the retort gives the oil on cuttings of a shaker, and is kept with the report', async () => {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-O', well_number: '9', rig_name: 'Rig O', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const sh = db.saveShaker(wellId, { shaker_code: 'SHK-1', name: 'Shaker 1', number_of_screens: 4, rated_capacity_m3min: 2 });
  const rid = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const retort = { a_g: 400, b_g: 450, e_g: 434.3, c_g: 120, d_g: 135.4, water_ml: 9.2 };
  const d = { shakers: [{ shaker_id: sh, hours: 24, ooc_pct: 3, retort }], equipment: [] };
  const v = db.validateReportSolids(rid, d);
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  near(v.shakers[0].retort.oil_wet_pct, 12.4, 1e-9);
  near(v.totals.ooc_avg_pct, 12.4, 1e-6);
  db.saveReportSolids(rid, d, { strict: true });
  const back = db.getReportSolids(rid);
  near(back.shakers[0].ooc_pct, 12.4, 1e-6);
  assert.deepEqual(back.shakers[0].retort.b_g, 450);
  // An incomplete retort is an error for a validated save; the typed value is kept.
  const inc = db.validateReportSolids(rid, { shakers: [{ shaker_id: sh, hours: 24, ooc_pct: 3, retort: { a_g: 400 } }], equipment: [] });
  assert.ok(inc.errors.some((e) => /retort: enter the retort weight with wet cuttings/.test(e.message)));
});
