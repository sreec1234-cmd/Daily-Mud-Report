'use strict';
// 14.0 Mud conversion: WBM → OBM / SBM on the same day, in 7 steps (conversion, opening volumes, old mud dumped or
// returned to storage, residual, new fluid in, mud properties, DMR). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const CONV = require('../src/stage2/conversion');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-C', well_number: '3', rig_name: 'Rig C', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const A1 = pit('P1', 'Active 1', 'Active', 30);
  const A2 = pit('P2', 'Active 2', 'Active', 10);
  const R1 = pit('P3', 'Reserve 1', 'Reserve', 50);
  const R2 = pit('P4', 'Reserve 2', 'Reserve', 0);
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, A1, A2, R1, R2, r1 };
}
const loc = (chk, id) => chk.locations.find((l) => l.key === String(id));

test('WBM → OBM: old mud out of the Active and Reserve pits, new OBM in, reconciled and saved', async () => {
  const { db, wellId, A1, A2, R1, R2, r1 } = await setup();
  // The day also had a WBM loss before the conversion: the volumes before the conversion follow it.
  const tx = [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: String(A1), volume_m3: 2, fluid_label: 'WBM' }];
  const conv = { from: 'WBM', to: 'OBM', time: '14:00',
    empty: [{ loc: 'active', volume_m3: 38, action: 'storage' }, { loc: 'reserve', volume_m3: 50, action: 'dump' }],
    fill: [{ loc: 'active', volume_m3: 38 }, { loc: 'reserve', volume_m3: 20 }] };
  const v = db.validateReportFluids(r1, { tx, conv, mud_fluid: 'WBM' });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  const c = v.conv;
  // Step 2: opening and before the conversion.
  near(c.systems.active.opening_m3, 40); near(c.systems.active.before_m3, 38); near(c.systems.reserve.before_m3, 50);
  // Step 3 and 4: emptied by the volume of each tank; nothing left.
  near(c.rows.find((r) => r.key === String(A1)).stored_m3, 28); near(c.rows.find((r) => r.key === String(A2)).stored_m3, 10);
  near(c.totals.dumped_m3, 50); near(c.totals.stored_m3, 38); near(c.totals.residual_m3, 0);
  // Step 5: the new OBM back into each tank in proportion to what came out of it.
  near(loc(v, A1).closing_m3, 28); near(loc(v, A2).closing_m3, 10); near(loc(v, R1).closing_m3, 20); near(loc(v, R2).closing_m3, 0);
  near(c.systems.active.new_m3, 38); near(c.totals.new_m3, 58);
  near(v.totals.losses.Dumped, 52); near(v.totals.backload_m3, 38); near(v.totals.whole_mud_m3, 58);
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((x) => !x.ok)));
  // Step 6: the mud properties are still WBM.
  assert.equal(c.steps[6], false);
  assert.ok(v.warnings.some((w) => /still for WBM/.test(w.message)), JSON.stringify(v.warnings));
  // Saved: the conversion with the report, its lines booked apart from the lines typed.
  const s = db.saveReportFluids(r1, { tx, conv }, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  assert.ok(db._all('SELECT grp FROM report_fluid_tx WHERE report_id = ?', [r1]).filter((x) => CONV.isConv(x)).length >= 6);
  const back = db.getReportFluids(r1);
  assert.equal(back.tx.length, 1);
  assert.equal(back.conv.to, 'OBM'); assert.equal(back.conv.empty.length, 2);
  near(loc(back.check, A1).closing_m3, 28); near(loc(back.check, R1).closing_m3, 20);
  // Saved again as it came back: the same volumes (the lines are worked out from the conversion, not added twice).
  db.saveReportFluids(r1, { tx: back.tx, measured: back.measured, conv: back.conv }, { strict: true });
  near(loc(db.getReportFluids(r1).check, A1).closing_m3, 28);
  // Step 6: the mud properties switched to OBM (the WBM checks kept as the second fluid).
  db.saveReportMud(r1, { fluid_type: 'OBM', salt_type: 'CaCl2', checks: [{ mw: 1200 }], fluid2: { fluid_type: 'WBM', salt_type: 'NaCl', checks: [{ mw: 1150 }] } });
  const after = db.getReportFluids(r1).check.conv;
  assert.equal(after.steps[6], true); assert.equal(after.mud_on, 'OBM');
  // Step 7: the DMR of the day (OBM format) has the whole conversion at the top of the comments.
  db.saveDmr(r1, { comments: 'Drilled ahead.' });
  const d = db._dmrData(r1);
  assert.equal(d.format, 'OBM');
  assert.match(d.cells.DMR.AJ73, /^MUD SYSTEM CONVERSION WBM → OBM at 14:00/);
  assert.match(d.cells.DMR.AJ73, /active pits 239\.0 bbl returned to storage/);
  assert.match(d.cells.DMR.AJ73, /New OBM introduced: active pits 239\.0 bbl, reserve pits 125\.8 bbl/);
  assert.match(d.cells.DMR.AJ73, /Drilled ahead\.$/);
  assert.equal(d.rich.DMR.AJ73[0].b, true);
  // The next report starts from the converted volumes.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  near(loc(db.getReportFluids(r2).check, A1).opening_m3, 28);
  assert.equal(db.getReportFluids(r2).conv, null);
});

test('same-day conversion: WBM left in a tank, too much taken out, the hole, and removing the conversion', async () => {
  const { db, A1, R1, r1 } = await setup();
  // Some WBM left in Active 1: a warning; more taken out of Reserve 1 than it holds: what it holds is taken out.
  const v = db.validateReportFluids(r1, { tx: [], conv: { from: 'WBM', to: 'SBM', empty: [{ loc: String(A1), volume_m3: 25, action: 'dump' }, { loc: String(R1), volume_m3: 60, action: 'storage' }], fill: [] } });
  const c = v.conv;
  near(c.rows.find((r) => r.key === String(A1)).residual_m3, 5);
  assert.ok(v.warnings.some((w) => /of WBM is left/.test(w.message)), JSON.stringify(v.warnings));
  // Build 87: no more than it holds is taken out (a warning names it), so the tank is not booked below zero.
  assert.ok(v.warnings.some((w) => /60 m³ typed but only 50 m³ of WBM is in it/.test(w.message)), JSON.stringify(v.warnings));
  near(c.rows.find((r) => r.key === String(R1)).stored_m3, 50); near(c.rows.find((r) => r.key === String(R1)).residual_m3, 0);
  // A line without a place or a volume.
  const b = db.validateReportFluids(r1, { tx: [], conv: { from: 'WBM', to: 'OBM', empty: [{ loc: null, volume_m3: 3 }], fill: [{ loc: 'active', volume_m3: null }] } });
  assert.ok(b.errors.some((e) => /step 3 line 1: choose/.test(e.message)));
  assert.ok(b.errors.some((e) => /step 5 line 1 \(Active pits\): enter the volume/.test(e.message)));
  // The hole (no geometry: a ledger of its own) takes the new fluid straight in.
  const h = db.validateReportFluids(r1, { tx: [], conv: { from: 'WBM', to: 'OBM', empty: [], fill: [{ loc: 'hole', volume_m3: 12 }] } });
  near(h.locations.find((l) => l.key === 'hole').closing_m3, 12); near(h.conv.systems.hole.new_m3, 12);
  // Saved, then removed: the lines go with it.
  db.saveReportFluids(r1, { tx: [], conv: { from: 'WBM', to: 'OBM', empty: [{ loc: String(A1), volume_m3: 30, action: 'dump' }], fill: [] } });
  near(loc(db.getReportFluids(r1).check, A1).closing_m3, 0);
  db.saveReportFluids(r1, { tx: [], conv: null });
  near(loc(db.getReportFluids(r1).check, A1).closing_m3, 30);
  assert.equal(db.getReportFluids(r1).conv, null);
  assert.equal(db._scalar("SELECT COUNT(*) FROM report_fluid_tx WHERE grp LIKE 'conv:%'"), 0);
});

test('the conversion text and splitting', () => {
  const parts = CONV.split(10, [{ key: 'a' }, { key: 'b' }, { key: 'c' }], (x) => ({ a: 1, b: 1, c: 2 })[x.key]);
  assert.deepEqual(parts.map((p) => p.volume_m3), [2.5, 2.5, 5]);
  assert.equal(CONV.cleanConv({ from: 'WBM', to: 'WBM' }).to, 'OBM');
  assert.equal(CONV.convText(null, String), '');
});
