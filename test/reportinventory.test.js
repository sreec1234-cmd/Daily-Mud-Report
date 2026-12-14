'use strict';
// Daily report 13.0 product inventory: receipts, consumption (fresh mix / treatment by pit), transfers out,
// adjustments, closing stock carried to the next report, cost and the volume products add. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { parsePack, addedBy } = require('../src/stage2/reportinventory');

const LB = 0.45359237; const GAL = 0.003785411784; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-I', well_number: '5', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  const lime = db.saveProductMaster({ code: 'SYN-LIME', name: 'Lime', category: 'Alkalinity', unit: 'sack', unit_price: 8, pack_size: 25, pack_unit: 'kg' });
  db.setWellProducts(wellId, [bar, emu, lime]);
  db.updateWellProduct(wellId, bar, { unit_price: 13, min_stock: 200 });
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4 });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, bar, emu, lime, active, reserve, r1 };
}

test('pack sizes are read from the packaging text; volume added = mass ÷ density, or the liquid volume', () => {
  assert.deepEqual(parsePack('100 lb sack'), { size: 100, unit: 'lb', kind: 'mass', si: 100 * LB });
  assert.equal(parsePack('55 gal drum').kind, 'volume'); near(parsePack('55 gal drum').si, 55 * GAL, 1e-12);
  near(parsePack('1 MT big bag').si, 1000); near(parsePack('25kg').si, 25); near(parsePack('208 L').si, 0.208, 1e-12);
  assert.equal(parsePack('sack'), null);
  // 10 sacks of 100 lb barite at SG 4.2: 453.59 kg → 0.10800 m3 (0.679 bbl).
  const b = addedBy({ sg: 4.2, packaging: '100 lb sack' }, 10);
  near(b.mass_kg, 1000 * LB, 1e-9); near(b.volume_m3, 1000 * LB / 4200, 1e-12); near(b.volume_m3 / BBL, 0.6793, 1e-4);
  const e = addedBy({ sg: 0.94, packaging: '55 gal drum' }, 2);
  near(e.volume_m3, 110 * GAL, 1e-12); near(e.mass_kg, 110 * GAL * 940, 1e-9);
  assert.match(addedBy({ packaging: '25 kg sack' }, 1).reason, /no SG/);
  assert.match(addedBy({ sg: 2.6, packaging: 'sack' }, 1).reason, /no pack size/);
});

test('closing = opening + receipts − consumption − transfers out ± adjustments; the next report opens at it', async () => {
  const { db, wellId, bar, emu, lime, active, reserve, r1 } = await setup();
  const g = db.getReportInventory(r1);
  assert.deepEqual(g.catalog.map((p) => p.code).sort(), ['SYN-BAR', 'SYN-EMU', 'SYN-LIME']);
  assert.equal(g.catalog.find((p) => p.product_id === bar).price, 13, 'well price wins over the master price');
  const res = db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 500, reference: 'WB-001' },
    { tx_type: 'receipt', sub_type: 'Transfer in', product_id: emu, qty: 10 },
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: lime, qty: 40 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 100, pit_id: reserve },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 20, pit_id: active },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: emu, qty: 2, pit_id: active },
    { tx_type: 'transfer_out', sub_type: 'Warehouse', product_id: bar, qty: 30 },
    { tx_type: 'adjustment', sub_type: 'Damaged', product_id: bar, qty: -5 },
    { tx_type: 'adjustment', sub_type: 'Correction', product_id: emu, qty: 1 },
  ]);
  const st = (id) => res.stock.find((s) => s.product_id === id);
  near(st(bar).closing, 500 - 120 - 30 - 5); near(st(emu).closing, 10 - 2 + 1); near(st(lime).closing, 40);
  near(res.totals.daily_cost, 120 * 13 + 2 * 640);
  const vb = (n) => n * 100 * LB / 4200;
  near(res.totals.volume_fresh_m3, vb(100), 1e-12);
  near(res.totals.volume_treatment_m3, vb(20) + 2 * 55 * GAL, 1e-12);
  const act = res.pits.find((p) => p.pit_type === 'Active' && p.use === 'Treatment');
  near(act.volume_m3, vb(20) + 2 * 55 * GAL, 1e-12); assert.equal(act.products, 2);
  // Kept in step for the report list, dashboard and cost.
  const u = db._all('SELECT * FROM product_usage WHERE report_id = ? ORDER BY product_id', [r1]);
  const ub = u.find((x) => x.product_id === bar);
  assert.deepEqual([ub.received, ub.used, ub.returned], [500, 120, 35]);
  near(db.dashboard(wellId).series[0].daily_cost, 120 * 13 + 2 * 640, 0.01);

  // Report 2 opens at report 1's closing.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  let g2 = db.getReportInventory(r2);
  near(g2.catalog.find((p) => p.product_id === bar).opening, 345);
  near(g2.cost_before, 120 * 13 + 2 * 640, 1e-6);
  // Editing report 1 carries forward.
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 600 }]);
  g2 = db.getReportInventory(r2);
  near(g2.catalog.find((p) => p.product_id === bar).opening, 600);
  // Saved prices stay with the transaction.
  db.saveReportInventory(r2, [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 10, pit_id: active }]);
  db.updateWellProduct(wellId, bar, { unit_price: 20, min_stock: 200 });
  near(db.getReportInventory(r2).check.totals.daily_cost, 130);
});

test('checks: negative closing stock, missing quantity or use, minimum stock, unknown volume', async () => {
  const { db, bar, lime, active, r1 } = await setup();
  const v = db.validateReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 150, pit_id: active },
    { tx_type: 'consumption', product_id: lime, qty: null },
    { tx_type: 'adjustment', sub_type: 'Correction', product_id: lime, qty: 0 },
    { tx_type: 'transfer_out', sub_type: 'Rig', qty: 3 },
  ]);
  assert.ok(v.errors.some((e) => /Barite: closing stock would be -50/.test(e.message)));
  assert.ok(v.errors.some((e) => /enter the quantity/.test(e.message)));
  assert.ok(v.errors.some((e) => /cannot be 0/.test(e.message)));
  assert.ok(v.errors.some((e) => /choose a product/.test(e.message)));
  assert.throws(() => db.saveReportInventory(r1, [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 5, pit_id: active }], { strict: true }), /13\.0 Product inventory/);
  const w = db.validateReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 150 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: lime, qty: 10 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: lime, qty: 4 }]);
  assert.ok(w.warnings.some((x) => /below the minimum of 200/.test(x.message)));
  assert.ok(w.warnings.some((x) => /Lime: no SG or density/.test(x.message)), 'lime has a pack size but no SG');
  assert.ok(w.warnings.some((x) => /no pit chosen/.test(x.message)));
  assert.equal(w.errors.length, 0);
});

test('product lines of the old report screen are shown as transactions and keep their stock', async () => {
  const { db, wellId, bar } = await setup();
  const r0 = db.saveReport({ well_id: wellId, report_no: 0, report_date: '2027-01-04', usage: [{ product_id: bar, received: 50, used: 10, returned: 0, unit_price: 12 }] });
  const g = db.getReportInventory(r0);
  assert.equal(g.legacy, true);
  assert.deepEqual(g.tx.map((t) => [t.tx_type, t.qty]), [['receipt', 50], ['consumption', 10]]);
  // Saving the header without product lines keeps them.
  db.saveReport({ id: r0, well_id: wellId, report_no: 0, report_date: '2027-01-04' });
  assert.equal(db._scalar('SELECT COUNT(*) FROM product_usage WHERE report_id = ?', [r0]), 1);
});

test('adjustments follow their reason; incomplete lines are skipped by a plain save; "1,000 kg" is a thousand kg', async () => {
  const { db, bar, emu, r1 } = await setup();
  near(parsePack('1,000 kg big bag').si, 1000); near(parsePack('1,5 MT').si, 1500); near(parsePack('2,500.5 lb').si, 2500.5 * LB, 1e-9);
  const v = db.validateReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 },
    { tx_type: 'adjustment', sub_type: 'Damaged', product_id: bar, qty: 5 },
    { tx_type: 'adjustment', sub_type: 'Returned', product_id: bar, qty: -3 },
    { tx_type: 'adjustment', sub_type: 'Correction', product_id: bar, qty: -1 },
    { tx_type: 'adjustment', product_id: emu, qty: 2 },
  ]);
  near(v.stock.find((s) => s.product_id === bar).closing, 100 - 5 + 3 - 1);
  assert.ok(v.errors.some((e) => /choose damaged, returned or correction/.test(e.message)));
  const res = db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 },
    { tx_type: 'adjustment', sub_type: 'Damaged', product_id: bar, qty: 5 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: null },
    { tx_type: 'transfer_out', sub_type: 'Rig', product_id: null, qty: 4 },
  ]);
  assert.equal(res.skipped, 2);
  assert.equal(db.getReportInventory(r1).tx.length, 2);
  const u = db._get('SELECT * FROM product_usage WHERE report_id = ? AND product_id = ?', [r1, bar]);
  assert.deepEqual([u.received, u.used, u.returned], [100, 0, 5]);
  assert.throws(() => db.saveReportInventory(r1, [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: null }], { strict: true }), /enter the quantity/);
});
