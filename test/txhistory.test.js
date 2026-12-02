'use strict';
// Transaction history with undo and restore, for 13.0 product lines and 14.0 fluid lines. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const LB = 0.45359237;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-H', well_number: '9', rig_name: 'Rig H', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  db.setWellProducts(wellId, [bar]);
  const A = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const R = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 10, pit_id: A }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 4, pit_id: A }]);
  db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(R), volume_m3: 3 }, { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(A), volume_m3: 2 }] });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  db.saveReportFluids(r2, { tx: [{ tx_type: 'transfer', from_loc: String(R), to_loc: String(A), volume_m3: 5 }] });
  return { db, wellId, bar, A, R, r1, r2 };
}

test('history lists the saved 13.0 and 14.0 lines of every report, oldest first', async () => {
  const { db, wellId, r1 } = await setup();
  const h = db.transactionHistory(wellId);
  assert.equal(h.rows.filter((x) => x.kind === 'product').length, 3);
  assert.equal(h.rows.filter((x) => x.kind === 'fluid').length, 3);
  assert.deepEqual(h.rows.map((x) => x.report_no), [1, 1, 1, 1, 1, 2]);
  const loss = h.rows.find((x) => x.tx_type === 'loss');
  assert.equal(loss.from, 'Active 1'); assert.equal(loss.qty, 2); assert.equal(loss.type_label, 'Loss');
  const c = h.rows.find((x) => x.kind === 'product' && x.qty === 10);
  assert.match(c.item, /Barite/); assert.equal(c.unit, 'sack'); assert.match(c.to, /Active 1/);
  assert.equal(db.transactionHistory(wellId, { kind: 'product', reportId: r1 }).rows.length, 3);
  assert.deepEqual(h.undone, []);
});

test('undo takes a line out of its report and the figures follow; restore puts it back at its place', async () => {
  const { db, wellId, bar, r1, r2 } = await setup();
  const before = db.concentrationReport(r2).products.find((p) => p.product_id === bar);
  const stockBefore = db.getReportInventory(r1).check;
  const h = db.transactionHistory(wellId, { kind: 'product' });
  const line = h.rows.find((x) => x.qty === 4);
  const u = db.undoTransaction('product', line.id, { reason: 'Typed twice' });
  assert.equal(u.undone, true); assert.equal(u.report_no, 1);
  // The report keeps the other lines, in order; the daily usage and the concentration follow.
  const left = db.getReportInventory(r1).tx;
  assert.deepEqual(left.map((t) => t.qty), [100, 10]);
  assert.equal(db._scalar('SELECT used FROM product_usage WHERE report_id = ? AND product_id = ?', [r1, bar]), 10);
  const after = db.concentrationReport(r2).products.find((p) => p.product_id === bar);
  near(after.cum_added_kg, 10 * 100 * LB, 1e-9);
  near(before.cum_added_kg, 14 * 100 * LB, 1e-9);
  // Undone line: in the log, not in the history; undoing it again is refused.
  const h2 = db.transactionHistory(wellId, { kind: 'product' });
  assert.equal(h2.rows.length, 2);
  assert.equal(h2.undone.length, 1); assert.equal(h2.undone[0].reason, 'Typed twice'); assert.equal(h2.undone[0].qty, 4); assert.equal(h2.undone[0].undone_by, 'admin');
  assert.throws(() => db.undoTransaction('product', line.id), /no longer on its report/);
  // Restore: back as line 3 of report 1, figures as before; a second restore is refused.
  db.restoreTransaction(h2.undone[0].log_id);
  assert.deepEqual(db.getReportInventory(r1).tx.map((t) => t.qty), [100, 10, 4]);
  near(db.concentrationReport(r2).products.find((p) => p.product_id === bar).cum_added_kg, before.cum_added_kg, 1e-9);
  assert.equal(db.getReportInventory(r1).check.totals.daily_cost, stockBefore.totals.daily_cost);
  assert.throws(() => db.restoreTransaction(h2.undone[0].log_id), /already restored/);
  assert.equal(db.transactionHistory(wellId).undone.length, 0);
  const audit = db._all("SELECT action FROM audit_log WHERE action IN ('undo-transaction','restore-transaction') ORDER BY id").map((x) => x.action);
  assert.deepEqual(audit, ['undo-transaction', 'restore-transaction']);
});

test('undo of a fluid line: the pit volumes of this and the later reports follow', async () => {
  const { db, wellId, A, r1, r2 } = await setup();
  const closeA = (rid) => db.getReportFluids(rid).check.locations.find((l) => l.key === String(A)).closing_m3;
  const vB = 14 * 100 * LB / 4200; // barite of 13.0 counted in the pit volume
  near(closeA(r2), 20 + vB - 2 + 5);
  const loss = db.transactionHistory(wellId, { kind: 'fluid' }).rows.find((x) => x.tx_type === 'loss');
  db.undoTransaction('fluid', loss.id);
  near(closeA(r1), 20 + vB); near(closeA(r2), 25 + vB);
  assert.deepEqual(db.getReportFluids(r1).tx.map((t) => t.tx_type), ['receipt']);
  const u = db.transactionHistory(wellId, { kind: 'fluid' }).undone[0];
  assert.equal(u.from, 'Active 1'); assert.equal(u.qty, 2);
  db.restoreTransaction(u.log_id);
  assert.deepEqual(db.getReportFluids(r1).tx.map((t) => t.tx_type), ['receipt', 'loss']);
  near(closeA(r2), 23 + vB);
  assert.throws(() => db.undoTransaction('gas', 1), /Choose product or fluid/);
});
