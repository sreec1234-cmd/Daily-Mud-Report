'use strict';
// 14.0 losses from the Active or the Reserve system (split over its tanks by their volume), and the fluid type of a
// line without a fluid of the fluid master. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-L', well_number: '9', rig_name: 'Rig L', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const A1 = pit('P1', 'Active 1', 'Active', 30);
  const A2 = pit('P2', 'Active 2', 'Active', 10);
  const R1 = pit('P3', 'Reserve 1', 'Reserve', 50);
  const R2 = pit('P4', 'Reserve 2', 'Reserve', 0);
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, A1, A2, R1, R2, r1 };
}
const loc = (chk, id) => chk.locations.find((l) => l.key === String(id));

test('a loss from the Active system is taken from its tanks in proportion to their volume', async () => {
  const { db, A1, A2, R1, r1 } = await setup();
  const tx = [{ tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: 'sys:active', volume_m3: 8, fluid_label: 'OBM' }];
  const v = db.validateReportFluids(r1, { tx });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  near(loc(v, A1).closing_m3, 30 - 6); near(loc(v, A2).closing_m3, 10 - 2); near(loc(v, R1).closing_m3, 50);
  near(v.totals.loss_m3, 8);
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((c) => !c.ok)));
  const g = Object.values(v.sys_losses);
  assert.equal(g.length, 1); assert.equal(g[0].ui_ix, 0); near(g[0].parts.reduce((a, p) => a + p.volume_m3, 0), 8);
  // Saved as one line per tank, shown again as one line from the Active system, with its fluid type.
  const s = db.saveReportFluids(r1, { tx }, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  const saved = db._all('SELECT from_loc, volume_m3, grp, fluid_label FROM report_fluid_tx WHERE report_id = ?', [r1]);
  assert.deepEqual(saved.map((x) => x.from_loc).sort(), [String(A1), String(A2)].sort());
  assert.ok(saved.every((x) => x.fluid_label === 'OBM' && /^sysloss:active:/.test(x.grp)));
  const back = db.getReportFluids(r1);
  assert.equal(back.tx.length, 1);
  assert.equal(back.tx[0].from_loc, 'sys:active'); near(back.tx[0].volume_m3, 8); assert.equal(back.tx[0].fluid_label, 'OBM');
  near(loc(back.check, A1).closing_m3, 24); near(loc(back.check, A2).closing_m3, 8);
  // Saved again as it came back: the same tank volumes.
  const again = db.saveReportFluids(r1, { tx: back.tx, measured: back.measured }, { strict: true });
  assert.equal(again.errors.length, 0);
  near(loc(db.getReportFluids(r1).check, A1).closing_m3, 24);
  // The next report starts from these volumes.
  const r2 = db.saveReport({ well_id: back.check.well_id || db._get('SELECT well_id FROM reports WHERE id = ?', [r1]).well_id, report_no: 2, report_date: '2027-01-06' });
  near(loc(db.getReportFluids(r2).check, A1).opening_m3, 24);
});

test('a loss from the Reserve system: only the Reserve tanks with volume; the user corrects a tank by strapping', async () => {
  const { db, A1, R1, R2, r1 } = await setup();
  const tx = [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: 'sys:reserve', volume_m3: 5 }];
  const v = db.validateReportFluids(r1, { tx });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  near(loc(v, R1).closing_m3, 45); near(loc(v, R2).closing_m3, 0); near(loc(v, A1).closing_m3, 30);
  // Only a loss can come from a system.
  const bad = db.validateReportFluids(r1, { tx: [{ tx_type: 'transfer', from_loc: 'sys:active', to_loc: String(R1), volume_m3: 1 }] });
  assert.ok(bad.errors.some((e) => /only a loss/.test(e.message)), JSON.stringify(bad.errors));
});

test('a loss from the Active system taken from the tanks the user chooses', async () => {
  const { db, A1, A2, R1, r1 } = await setup();
  const tx = [{ tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: 'sys:active', volume_m3: 7, fluid_label: 'OBM', dist: [{ from_loc: String(A2), volume_m3: 7 }] }];
  const v = db.validateReportFluids(r1, { tx });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  // All of it from Active 2; Active 1 keeps its volume.
  near(loc(v, A1).closing_m3, 30); near(loc(v, A2).closing_m3, 3); near(v.totals.loss_m3, 7);
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((c) => !c.ok)));
  // Saved per tank, back as one line with the tanks it is taken from.
  const s = db.saveReportFluids(r1, { tx }, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  const back = db.getReportFluids(r1);
  assert.equal(back.tx.length, 1); assert.equal(back.tx[0].from_loc, 'sys:active'); near(back.tx[0].volume_m3, 7);
  assert.deepEqual(back.tx[0].dist.map((d) => [d.from_loc, d.volume_m3]), [[String(A2), 7]]);
  near(loc(back.check, A2).closing_m3, 3); near(loc(back.check, A1).closing_m3, 30);
  // Two tanks; the whole loss must be taken, from tanks of that system, each tank once.
  const two = db.validateReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: String(A1), volume_m3: 4 }, { from_loc: String(A2), volume_m3: 3 }] }] });
  assert.equal(two.errors.length, 0); near(loc(two, A1).closing_m3, 26); near(loc(two, A2).closing_m3, 7);
  const short = db.validateReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: String(A1), volume_m3: 4 }] }] });
  assert.ok(short.errors.some((e) => /3 m³ still to take from a tank of the Active system/.test(e.message)), JSON.stringify(short.errors));
  const none = db.validateReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: null, volume_m3: 7 }] }] });
  assert.ok(none.errors.some((e) => /choose the tank/.test(e.message)), JSON.stringify(none.errors));
  const wrong = db.validateReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: String(R1), volume_m3: 7 }] }] });
  assert.ok(wrong.errors.some((e) => /Reserve 1 is not in the Active system/.test(e.message)), JSON.stringify(wrong.errors));
  const twice = db.validateReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: String(A1), volume_m3: 3 }, { from_loc: String(A1), volume_m3: 4 }] }] });
  assert.ok(twice.errors.some((e) => /listed twice/.test(e.message)), JSON.stringify(twice.errors));
  // Not saved strictly while the loss is not all taken from tanks.
  assert.throws(() => db.saveReportFluids(r1, { tx: [{ ...tx[0], dist: [{ from_loc: String(A1), volume_m3: 4 }] }] }, { strict: true }), /still to take from a tank/);
});

test('a line without a fluid of the fluid master keeps its fluid type', async () => {
  const { db, A1, R1, r1 } = await setup();
  const tx = [{ tx_type: 'transfer', from_loc: String(R1), to_loc: String(A1), volume_m3: 3, fluid_label: 'Spud mud' }];
  const s = db.saveReportFluids(r1, { tx }, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  assert.equal(db.getReportFluids(r1).tx[0].fluid_label, 'Spud mud');
});
