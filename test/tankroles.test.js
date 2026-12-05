'use strict';
// 14.0 receipts distributed over tanks, tank status (Active or Reserve) changed on a report, and 10.0 non-weighted
// mud, salt of a water based mud and additional mud properties. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const M = require('../src/services/mudcalc');

const LB = 0.45359237;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-T', well_number: '7', rig_name: 'Rig T', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  db.setWellProducts(wellId, [bar]);
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: v });
  const A = String(pit('P1', 'Active 1', 'Active', 20));
  const R1 = String(pit('P2', 'Reserve 1', 'Reserve', 10));
  const R2 = String(pit('P3', 'Reserve 2', 'Reserve', 0));
  const rep = (n, date) => db.saveReport({ well_id: wellId, report_no: n, report_date: date });
  return { db, wellId, bar, A, R1, R2, rep };
}
const loc = (db, rid, k) => db.getReportFluids(rid).check.locations.find((l) => l.key === k);

test('a receipt is distributed over several tanks and reads back as one receipt', async () => {
  const { db, wellId, R1, R2, rep } = await setup();
  const r1 = rep(1, '2027-01-05');
  const receipt = { tx_type: 'receipt', sub_type: 'Water', volume_m3: 12, dist: [{ to_loc: R1, volume_m3: 8 }, { to_loc: R2, volume_m3: 4 }] };
  // The tanks must take the whole volume received.
  const bad = db.validateReportFluids(r1, { tx: [{ ...receipt, dist: [{ to_loc: R1, volume_m3: 8 }, { to_loc: R2, volume_m3: 3 }] }] });
  assert.ok(bad.errors.some((e) => /11 m³ of the 12 m³ received.*1 m³ still to distribute/.test(e.message)), JSON.stringify(bad.errors));
  assert.throws(() => db.saveReportFluids(r1, { tx: [{ ...receipt, dist: [{ to_loc: R1, volume_m3: 13 }] }] }, { strict: true }), /1 m³ too much/);
  const res = db.saveReportFluids(r1, { tx: [receipt] });
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
  // Saved as one line per tank, read back as one receipt with its distribution.
  assert.equal(db._scalar('SELECT COUNT(*) FROM report_fluid_tx WHERE report_id = ?', [r1]), 2);
  const back = db.getReportFluids(r1);
  assert.equal(back.tx.length, 1);
  assert.equal(back.tx[0].volume_m3, 12);
  assert.deepEqual(back.tx[0].dist.map((d) => [d.to_loc, d.volume_m3]), [[R1, 8], [R2, 4]]);
  near(back.check.totals.received_m3, 12);
  near(loc(db, r1, R1).closing_m3, 18); near(loc(db, r1, R2).closing_m3, 4);
  // Saving it again as read keeps the same lines.
  db.saveReportFluids(r1, { tx: back.tx, measured: back.measured });
  assert.equal(db.getReportFluids(r1).tx[0].dist.length, 2);
  // Undo of one tank line: the receipt is smaller by that volume; restore puts it back.
  const line = db.transactionHistory(wellId, { kind: 'fluid' }).rows.find((x) => x.to === 'Reserve 2');
  const u = db.undoTransaction('fluid', line.id);
  assert.equal(u.errors.length, 0, JSON.stringify(u.errors));
  const after = db.getReportFluids(r1).tx;
  assert.equal(after.length, 1); assert.equal(after[0].volume_m3, 8); assert.equal(after[0].dist.length, 1);
  const r = db.restoreTransaction(db.transactionHistory(wellId).undone[0].log_id);
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const again = db.getReportFluids(r1).tx;
  assert.equal(again.length, 1); assert.equal(again[0].volume_m3, 12); assert.deepEqual(again[0].dist.map((d) => d.volume_m3), [8, 4]);
});

test('a tank put into the Active system on a report stays Active from then on, and mixes into the active mud', async () => {
  const { db, bar, A, R1, R2, rep } = await setup();
  const mass = 10 * 100 * LB; const vB = mass / 4200;
  // Report 1: barite into Reserve 1 only.
  const r1 = rep(1, '2027-01-05');
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 50 }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 10, pit_id: Number(R1) }]);
  db.saveReportFluids(r1, { tx: [] });
  let c = db.concentrationReport(r1);
  let p = c.products.find((x) => x.product_id === bar);
  near(p.retained_kgm3 || 0, 0); near(p.reserve_close_kg, mass, 1e-9);
  // Report 2: water received into Reserve 1, which is put into the Active system on the receipt.
  const r2 = rep(2, '2027-01-06');
  const res = db.saveReportFluids(r2, { tx: [{ tx_type: 'receipt', sub_type: 'Water', volume_m3: 2, dist: [{ to_loc: R1, volume_m3: 2 }] }], roles: { [R1]: 'active' } });
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
  const f2 = db.getReportFluids(r2);
  assert.deepEqual(f2.roles, { [R1]: 'active' });
  assert.equal(f2.base_roles[R1], 'reserve');
  const l2 = f2.check.locations.find((l) => l.key === R1);
  assert.equal(l2.system, 'active'); assert.equal(l2.system_before, 'reserve');
  near(f2.check.totals.active_m3, 20 + 10 + vB + 2, 1e-9);
  c = db.concentrationReport(r2);
  p = c.products.find((x) => x.product_id === bar);
  const C = mass / (32 + vB);
  near(p.retained_kgm3, C, 1e-9); near(p.reserve_close_kg, 0, 1e-9);
  assert.equal(c.errors.length, 0, JSON.stringify(c.errors));
  assert.ok(c.sources.some((s) => /tank role: Reserve → Active/.test(s.kind)));
  // Report 3: no change, Reserve 1 is still Active; Reserve 2 keeps its pit type role.
  const r3 = rep(3, '2027-01-07');
  db.saveReportFluids(r3, { tx: [] });
  const f3 = db.getReportFluids(r3);
  assert.deepEqual(f3.roles, {});
  assert.equal(f3.check.locations.find((l) => l.key === R1).system, 'active');
  assert.equal(f3.check.locations.find((l) => l.key === R2).system, 'reserve');
  // Report 4: Active 1 put into Reserve keeps the active mud at its concentration; the active system keeps C.
  const r4 = rep(4, '2027-01-08');
  db.saveReportFluids(r4, { tx: [], roles: { [A]: 'reserve' } });
  c = db.concentrationReport(r4);
  p = c.products.find((x) => x.product_id === bar);
  near(p.retained_kgm3, C, 1e-9);
  near(p.reserve_close_kg, C * 20, 1e-9);
  near(c.locations.find((l) => l.key === A).mass[bar], C * 20, 1e-9);
  assert.equal(c.locations.find((l) => l.key === A).system, 'reserve');
  assert.equal(c.errors.length, 0, JSON.stringify(c.errors));
  // A role typed on screen for report 4 (not saved) is used live.
  const live = db.concentrationReport(r4, { fluidData: { tx: [], roles: {} } });
  near(live.products.find((x) => x.product_id === bar).reserve_close_kg, 0, 1e-9);
});

test('10.0: non-weighted mud puts every solid in LGS; a water based mud is NaCl; extra properties are kept', async () => {
  const check = { mw: 1100, water: 92, oil: 0, cl: 0 };
  const w = M.calcCheck(check, { fluid: 'WBM', salt: 'NaCl', base_sg: 1, lgs_sg: 2.6, hgs_sg: 4.2, weighted: true });
  const u = M.calcCheck(check, { fluid: 'WBM', salt: 'NaCl', base_sg: 1, lgs_sg: 2.6, hgs_sg: 4.2, weighted: false });
  const cs = u.calc.corrected_solids;
  assert.ok(cs > 0);
  near(u.calc.lgs_vol, cs); near(u.calc.hgs_vol, 0); near(u.calc.lgs_kgm3, 10 * 2.6 * cs); near(u.calc.hgs_kgm3, 0);
  assert.ok(w.warnings.some((x) => /outside the LGS to HGS range/.test(x)), 'weighted: solids SG below LGS is flagged');
  const { db, rep } = await setup();
  const r1 = rep(1, '2027-01-05');
  const res = db.saveReportMud(r1, { fluid_type: 'WBM', salt_type: 'CaCl2', weighting: 'unweighted', base_sg: 1, lgs_sg: 2.6, hgs_sg: 2.0,
    checks: [{ mw: 1100, water: 92, oil: 0 }, {}], extra: [{ name: 'Glycol', unit: '%vol', values: ['3.5', '4'] }, { name: '', unit: 'x', values: ['1'] }] });
  assert.equal(res.saved, true);
  assert.ok(!res.errors.some((e) => /HGS SG must be more/.test(e.message)), 'HGS is not needed for a non-weighted mud');
  const back = db.getReportMud(r1);
  assert.equal(back.salt_type, 'NaCl'); assert.equal(back.weighting, 'unweighted');
  // The second check has only the extra property: it is kept with it.
  assert.equal(back.checks.length, 2);
  assert.deepEqual(back.extra, [{ name: 'Glycol', unit: '%vol', values: [3.5, 4] }]);
  // The next report carries the weighting and the extra property names, without values.
  const next = db.getReportMud(rep(2, '2027-01-06'));
  assert.equal(next.weighting, 'unweighted');
  assert.deepEqual(next.extra, [{ name: 'Glycol', unit: '%vol', values: [] }]);
});
