'use strict';
// Build 86: whole mud received into a system with its tank left on "Tank… (all tanks)" goes into every tank in service
// of that system, by what each holds at the start of the day; into the Active system it is used. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-86', well_number: '86', rig_name: 'Rig 86', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const A1 = pit('P1', 'Active 1', 'Active', 30); const A2 = pit('P2', 'Active 2', 'Active', 10); const R1 = pit('P3', 'Reserve 1', 'Reserve', 0);
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-86', name: 'OBM 80/20', owr: '80/20', mud_weight_kgm3: 1400, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 30, components: [] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'OBM' });
  return { db, r1, f, A1, A2, R1 };
}
const receipt = (f, system, v) => ({ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, volume_m3: v, system, dist: [{ to_loc: '', volume_m3: v }] });

test('received into the Active system on "all tanks": put into the active tanks by the room left in them, and all of it used', async () => {
  const { db, r1, f, A1, A2 } = await setup();
  const data = { tx: [receipt(f, 'active', 20)] };
  // The check on screen and the save agree.
  const v = db.validateReportFluids(r1, data);
  near(v.stock[0].used, 20); near(v.stock[0].closing, 0);
  const s = db.saveReportFluids(r1, data, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  const fl = db.getReportFluids(r1);
  const st = fl.check.stock[0];
  near(st.received, 20); near(st.used, 20); near(st.closing, 0);
  const loc = (k) => fl.check.locations.find((l) => String(l.key) === String(k));
  // 360 m3 tanks holding 30 and 10 m3: room 330 and 350 m3.
  const cap = loc(A1).capacity_m3; assert.ok(cap > 0);
  near(loc(A1).closing_m3, 30 + 20 * (cap - 30) / (2 * cap - 40)); near(loc(A2).closing_m3, 10 + 20 * (cap - 10) / (2 * cap - 40));
  // Saved as one receipt over the two tanks.
  const r = fl.tx.filter((t) => t.tx_type === 'receipt');
  assert.equal(r.length, 1); assert.deepEqual(r[0].dist.map((d) => String(d.to_loc)).sort(), [String(A1), String(A2)].sort());
});

test('received into the Reserve system on "all tanks": into the reserve tanks (evenly when empty), still in stock', async () => {
  const { db, r1, f, R1 } = await setup();
  db.saveReportFluids(r1, { tx: [receipt(f, 'reserve', 12)] }, { strict: true });
  const fl = db.getReportFluids(r1);
  near(fl.check.stock[0].used, 0); near(fl.check.stock[0].closing, 12);
  near(fl.check.locations.find((l) => String(l.key) === String(R1)).closing_m3, 12);
});
