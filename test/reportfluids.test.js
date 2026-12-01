'use strict';
// Daily report 14.0 fluid inventory: opening volume per pit and the hole, receipts, internal transfers, losses,
// transfers out, adjustments, treatment products from 13.0, measured volumes, and the closing volume carried to the
// next report. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { evaluateFluids } = require('../src/stage2/reportfluids');

const LB = 0.45359237; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-F', well_number: '6', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  db.setWellProducts(wellId, [bar]);
  // 6 × 2.5 × 2.4 m = 36 m3 each.
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, bar, active, reserve, r1 };
}
const DAY1 = (active, reserve) => [
  { tx_type: 'receipt', sub_type: 'Built (fresh mix)', to_loc: String(reserve), volume_m3: 15 },
  { tx_type: 'transfer', from_loc: String(reserve), to_loc: String(active), volume_m3: 12 },
  { tx_type: 'transfer', from_loc: String(active), to_loc: 'hole', volume_m3: 25 },
  { tx_type: 'loss', sub_type: 'Downhole', from_loc: 'hole', volume_m3: 3 },
  { tx_type: 'loss', sub_type: 'Solids control', from_loc: String(active), volume_m3: 1.5 },
  { tx_type: 'transfer_out', sub_type: 'Disposal', from_loc: String(reserve), volume_m3: 2 },
  { tx_type: 'adjustment', sub_type: 'Correction', to_loc: String(active), volume_m3: -0.5 },
];

test('closing = opening + receipts ± transfers − losses − transfers out ± adjustments + treatment; next report opens at it', async () => {
  const { db, bar, active, reserve, r1 } = await setup();
  const g = db.getReportFluids(r1);
  assert.deepEqual(g.check.locations.map((l) => [l.name, l.opening_m3]), [['Active 1', 20], ['Reserve 1', 10], ['Hole', 0]], 'opening = initial volume of the pit; the hole starts empty');
  near(g.check.locations[0].capacity_m3, 36, 1e-9);
  // 20 sacks of 100 lb barite (SG 4.2) as a treatment of the active pit add 20 × 45.359 kg ÷ 4200 kg/m3.
  db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 20, pit_id: active },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 30, pit_id: reserve },
  ]);
  const tr = 20 * 100 * LB / 4200;
  const res = db.saveReportFluids(r1, { tx: DAY1(active, reserve) });
  const loc = (k) => res.locations.find((l) => l.key === String(k));
  near(loc(active).closing_m3, 20 + 12 - 25 - 1.5 - 0.5 + tr);
  near(loc(reserve).closing_m3, 10 + 15 - 12 - 2, 1e-12);
  near(loc('hole').closing_m3, 25 - 3);
  near(loc(active).treatment, tr); assert.equal(loc(reserve).treatment, 0, 'a fresh mix is in the built volume already');
  const t = res.totals;
  near(t.circulating_m3, loc(active).closing_m3 + 22); near(t.reserve_m3, 11); near(t.closing_m3, t.balance_m3, 1e-9);
  near(t.closing_m3, 30 + 15 + tr - 4.5 - 2 - 0.5);
  near(t.losses.Downhole, 3); near(t.losses['Solids control'], 1.5); near(t.built_m3, 15); near(t.sent_out_m3, 2);
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
  // Day figures for the dashboard, in the settings volume unit (bbl by default).
  const v = db._get('SELECT * FROM volumes WHERE report_id = ?', [r1]);
  near(v.active, loc(active).closing_m3 / BBL, 1e-3); near(v.hole, 22 / BBL, 1e-3); near(v.reserve, 11 / BBL, 1e-3);
  near(v.built, 15 / BBL, 1e-3); near(v.loss_downhole, 3 / BBL, 1e-3); near(v.loss_sce, 1.5 / BBL, 1e-3);
  // Saving the report header again keeps them (the window no longer sends volumes).
  db.saveReport({ ...db.getReport(r1), id: r1, volumes: undefined });
  near(db._get('SELECT hole FROM volumes WHERE report_id = ?', [r1]).hole, 22 / BBL, 1e-3);
  // Report 2 opens at report 1's closing.
  const r2 = db.saveReport({ well_id: db.getReport(r1).well_id, report_no: 2, report_date: '2027-01-06' });
  const g2 = db.getReportFluids(r2);
  near(g2.check.locations.find((l) => l.key === String(active)).opening_m3, 20 + 12 - 25 - 1.5 - 0.5 + tr);
  near(g2.check.locations.find((l) => l.key === 'hole').opening_m3, 22);
  assert.equal(g2.prev_report_no, 1);
  // Editing report 1 carries forward.
  db.saveReportFluids(r1, { tx: [...DAY1(active, reserve), { tx_type: 'loss', sub_type: 'Downhole', from_loc: 'hole', volume_m3: 2 }] });
  near(db.getReportFluids(r2).check.locations.find((l) => l.key === 'hole').opening_m3, 20);
});

test('checks: negative closing, same pit both ends, missing locations, over capacity, measured difference', async () => {
  const { db, active, reserve, r1 } = await setup();
  const v = db.validateReportFluids(r1, { tx: [
    { tx_type: 'loss', sub_type: 'Dumped', from_loc: String(reserve), volume_m3: 12 },
    { tx_type: 'transfer', from_loc: String(active), to_loc: String(active), volume_m3: 1 },
    { tx_type: 'receipt', sub_type: 'From mud plant', volume_m3: 5 },
    { tx_type: 'receipt', sub_type: 'From mud plant', to_loc: String(active), volume_m3: 20 },
  ], measured: { [String(reserve)]: 0 } });
  const msg = v.errors.map((e) => e.message).join(' | ');
  assert.match(msg, /Reserve 1: closing volume would be -2/);
  assert.match(msg, /from and to are the same/);
  assert.match(msg, /choose where the fluid goes/);
  const w = v.warnings.map((e) => e.message).join(' | ');
  assert.match(w, /Active 1: closing volume 40 m³ is more than its capacity of 36 m³/);
  assert.match(w, /Reserve 1: measured 0 m³ differs from the calculated -2 m³/);
  // A plain save keeps the complete lines; Validate & save refuses errors.
  assert.throws(() => db.saveReportFluids(r1, { tx: [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: String(reserve), volume_m3: 12 }] }, { strict: true }), /closing volume would be/);
  const s = db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(reserve), volume_m3: 4 }, { tx_type: 'loss', sub_type: 'Downhole', volume_m3: 1 }], measured: { [String(reserve)]: 13.5 } });
  assert.equal(s.skipped, 1);
  const g = db.getReportFluids(r1);
  assert.equal(g.tx.length, 1); assert.equal(g.measured[String(reserve)], 13.5);
  near(g.check.locations.find((l) => l.key === String(reserve)).diff_m3, -0.5);
  // A gain is always into the location; a correction keeps its sign.
  const e = evaluateFluids([{ key: 'a', name: 'A', kind: 'pit', system: 'active', capacity_m3: null, opening_m3: 5 }], [
    { tx_type: 'adjustment', sub_type: 'Gain (influx)', to_loc: 'a', volume_m3: -2 }, { tx_type: 'adjustment', sub_type: 'Correction', to_loc: 'a', volume_m3: -1 }]);
  near(e.locations[0].closing_m3, 6);
});

test('treatment volume can be left out of a report, and is then left out of the later openings too', async () => {
  const { db, bar, active, r1 } = await setup();
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 42, pit_id: active }]);
  const tr = 42 * 100 * LB / 4200;
  near(db.validateReportFluids(r1, { tx: [] }).locations[0].closing_m3, 20 + tr);
  // The window passes the 13.0 lines as typed, before they are saved.
  near(db.validateReportFluids(r1, { tx: [] }, { inventoryTx: [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 21, pit_id: active }] }).locations[0].treatment, tr / 2);
  db.saveReportFluids(r1, { tx: [], include_treatment: false });
  const r2 = db.saveReport({ well_id: db.getReport(r1).well_id, report_no: 2, report_date: '2027-01-06' });
  near(db.getReportFluids(r2).check.locations[0].opening_m3, 20);
  db.saveReportFluids(r1, { tx: [], include_treatment: true });
  near(db.getReportFluids(r2).check.locations[0].opening_m3, 20 + tr);
});
