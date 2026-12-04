'use strict';
// 14.0 equalized tanks: two pits handled as one tank under a new name (volumes and capacity added up, the pits mixed
// and levelled at the end of each day), then unequalized back to their own names; the capacity of a tank on a receipt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDmrWell } = require('./dmr-fixture');

const near = (a, b, tol = 1e-9, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg || ''} ${a} vs ${b}`);
const LIME_KG = 25; const LIME_M3 = 25 / 2200;

async function setup() {
  const w = await buildDmrWell({ fluid: 'OBM' });
  const { db, wellId } = w;
  // Reserve 2: 4 × 2 × 2 m, empty.
  const R2 = db.savePit(wellId, { pit_code: 'P4', name: 'Reserve 2', pit_type: 'Reserve', shape: 'Rectangular', length_m: 4, width_m: 2, height_m: 2, initial_volume_m3: 0 });
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-03-03', section_id: w.sec, mud_type: 'OBM' });
  return { ...w, R2, r3 };
}

test('equalized tanks are one tank with the volumes and capacity of both, mixed and levelled; unequalized they keep their share and names', async () => {
  const { db, r2, r3, R1, R2, lime, A1 } = await setup();
  const cap = (id) => db.listPits(db._get('SELECT well_id FROM mud_pits WHERE id = ?', [id]).well_id).pits.find((p) => p.id === id).capacity_m3;
  const c1 = cap(R1); const c2 = cap(R2);
  assert.ok(c1 > 0 && c2 > 0);
  // 20 sacks of lime into Reserve 2 on report 2, before the tanks are equalized.
  const inv = db.getReportInventory(r2).tx;
  db.saveReportInventory(r2, [...inv, { tx_type: 'consumption', sub_type: 'Treatment', product_id: lime, qty: 20, system: 'reserve', dist: [{ pit_id: R2, qty: 20 }] }]);
  const plain = db.validateReportFluids(r2, db.getReportFluids(r2));
  const v1 = plain.locations.find((l) => l.key === String(R1)).closing_m3;
  const v2 = plain.locations.find((l) => l.key === String(R2)).closing_m3;
  near(v2, 20 * LIME_M3);

  // Equalize Reserve 1 and Reserve 2 as "Reserve 1/2".
  const equal = { add: [{ id: 'e1', name: 'Reserve 1/2', pits: [R1, R2] }], remove: [] };
  const d = { ...db.getReportFluids(r2), equal };
  const chk = db.validateReportFluids(r2, d);
  assert.deepEqual(chk.errors, []);
  const g = chk.tanks.find((t) => t.equalized);
  assert.equal(g.name, 'Reserve 1/2'); assert.equal(g.key, String(R1));
  assert.deepEqual(g.members.map((m) => m.name), ['Reserve 1', 'Reserve 2']);
  near(g.capacity_m3, c1 + c2); near(g.closing_m3, v1 + v2);
  const P = (k) => plain.locations.filter((l) => l.key === String(R1) || l.key === String(R2)).reduce((a, l) => a + l[k], 0);
  near(g.transfer_in, P('transfer_in')); near(g.transfer_out_int, P('transfer_out_int')); // the levelling moves are not shown as transfers
  assert.ok(!chk.tanks.some((t) => t.key === String(R2)), 'Reserve 2 is shown inside the equalized tank');
  // Each pit holds its share by capacity (same level), the total is unchanged.
  near(chk.locations.find((l) => l.key === String(R1)).closing_m3, (v1 + v2) * c1 / (c1 + c2));
  near(chk.locations.find((l) => l.key === String(R2)).closing_m3, (v1 + v2) * c2 / (c1 + c2));
  near(chk.totals.closing_m3, plain.totals.closing_m3);
  near(chk.totals.transfer_m3, plain.totals.transfer_m3);
  assert.ok(chk.balance.ok, JSON.stringify(chk.balance.checks.filter((x) => !x.ok)));

  const c0 = db.concentrationReport(r2);
  const lime0 = c0.locations.filter((l) => l.key === String(R1) || l.key === String(R2)).reduce((a, l) => a + (l.mass[lime] || 0), 0);
  assert.ok(lime0 >= 20 * LIME_KG - 1e-9);
  db.saveReportFluids(r2, d, { strict: true });
  // The change is kept with the report; the levelling lines are stored but not shown as lines of the day.
  const back = db.getReportFluids(r2);
  assert.deepEqual(back.equal.add.map((x) => x.name), ['Reserve 1/2']);
  assert.ok(!back.tx.some((t) => String(t.grp || '').startsWith('eq:')));
  assert.equal(db._scalar("SELECT COUNT(*) FROM report_fluid_tx WHERE report_id = ? AND grp = 'eq:e1'", [r2]), 2);
  assert.ok(!db.transactionHistory(db._get('SELECT well_id FROM reports WHERE id = ?', [r2]).well_id, { kind: 'fluid' }).rows.some((x) => /Equalization/.test(x.remarks || '')));

  // 15.0: the lime is mixed into both pits at the same concentration; mass balance closes; 14.0 and 15.0 agree.
  const c = db.concentrationReport(r2);
  const m1 = c.locations.find((l) => l.key === String(R1)); const m2 = c.locations.find((l) => l.key === String(R2));
  near(m1.mass[lime] + m2.mass[lime], lime0);
  near(m1.mass[lime] / m1.volume_m3, m2.mass[lime] / m2.volume_m3, 1e-9, 'same lime concentration');
  near(m1.mass[lime] / m1.volume_m3, lime0 / (v1 + v2), 1e-9);
  for (const p of c.products) near(p.balance_kg, 0, 1e-9, `mass balance ${p.name}`);
  assert.ok(!c.warnings.some((w) => /in the concentration balance against/.test(w)), c.warnings.join(' | '));

  // Report 3: still equalized (opening = the two pits), a receipt into the equalized tank goes to its first pit and
  // is shared at the end of the day.
  const d3 = db.getReportFluids(r3);
  const t3 = db.validateReportFluids(r3, { ...d3, tx: [{ tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: 5.2, dist: [{ to_loc: String(R1), volume_m3: 5.2 }] }] });
  const g3 = t3.tanks.find((t) => t.equalized);
  assert.ok(g3, 'still equalized on the next report');
  near(g3.opening_m3, v1 + v2); near(g3.closing_m3, v1 + v2 + 5.2);
  near(t3.locations.find((l) => l.key === String(R2)).closing_m3, (v1 + v2 + 5.2) * c2 / (c1 + c2));
  db.saveReportFluids(r3, { ...d3, tx: [{ tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: 5.2, dist: [{ to_loc: String(R1), volume_m3: 5.2 }] }] });

  // A 4th report unequalizes: the pits come back under their own names with their share, nothing moves.
  const r4 = db.saveReport({ well_id: db._get('SELECT well_id FROM reports WHERE id = ?', [r2]).well_id, report_no: 4, report_date: '2027-03-04', mud_type: 'OBM' });
  const d4 = { ...db.getReportFluids(r4), equal: { add: [], remove: ['e1'] } };
  const t4 = db.validateReportFluids(r4, d4);
  assert.deepEqual(t4.errors, []);
  assert.ok(!t4.tanks.some((t) => t.equalized));
  const L = (k) => t4.tanks.find((t) => t.key === String(k));
  assert.equal(L(R1).name, 'Reserve 1'); assert.equal(L(R2).name, 'Reserve 2');
  near(L(R1).opening_m3, (v1 + v2 + 5.2) * c1 / (c1 + c2)); near(L(R2).opening_m3, (v1 + v2 + 5.2) * c2 / (c1 + c2));
  near(L(R1).closing_m3, L(R1).opening_m3);
  db.saveReportFluids(r4, d4);
  assert.ok(!db.getReportFluids(r4).check.tanks.some((t) => t.equalized));
  // Report 3 is still equalized (the change holds from report 4 on).
  assert.ok(db.getReportFluids(r3).check.tanks.some((t) => t.equalized));
  // Active pits are not touched.
  near(t4.locations.find((l) => l.key === String(A1)).opening_m3, db.validateReportFluids(r3, db.getReportFluids(r3)).locations.find((l) => l.key === String(A1)).closing_m3);
});

test('equalizing needs two tanks of one system that are not already equalized; a receipt cannot be more than the tank capacity', async () => {
  const { db, r2, R1, R2, A1 } = await setup();
  const d = db.getReportFluids(r2);
  const err = (equal) => db.validateReportFluids(r2, { ...d, equal }).errors.map((e) => e.message).join(' ');
  assert.match(err({ add: [{ id: 'a', name: 'X', pits: [R1] }] }), /choose at least two tanks/);
  assert.match(err({ add: [{ id: 'a', name: 'X', pits: [R1, A1] }] }), /same system/);
  assert.match(err({ add: [{ id: 'a', name: '', pits: [R1, R2] }] }), /give the equalized tank a name/);
  assert.match(err({ add: [{ id: 'a', name: 'X', pits: [R1, R2] }, { id: 'b', name: 'Y', pits: [R2, A1] }] }), /already in the equalized tank X/);
  assert.throws(() => db.saveReportFluids(r2, { ...d, equal: { add: [{ id: 'a', name: 'X', pits: [R1] }] } }, { strict: true }), /at least two tanks/);

  const cap2 = db.validateReportFluids(r2, d).tanks.find((t) => t.key === String(R2)).capacity_m3;
  const rc = (to, v, equal) => db.validateReportFluids(r2, { ...d, equal, tx: [...d.tx, { tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: v, dist: [{ to_loc: String(to), volume_m3: v }] }] }).errors.map((e) => e.message).join(' ');
  assert.match(rc(R2, cap2 + 1), /into Reserve 2 is more than the total capacity of the tank/);
  assert.doesNotMatch(rc(R2, cap2 - 1), /total capacity/);
  // Equalized, the tank takes up to the capacity of both pits.
  assert.doesNotMatch(rc(R1, cap2 + 1, { add: [{ id: 'a', name: 'R1+R2', pits: [R1, R2] }] }), /total capacity/);
});
