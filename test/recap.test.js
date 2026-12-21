'use strict';
// RECAP: product consumption and fluid lines linked to a hole section; interval cumulative usage, monthly product
// usage and monthly fluid transactions (whole mud received). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { period, daysBetween } = require('../src/stage2/recap');

const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-R', well_number: '7', rig_name: 'Rig R', client_name: 'Op', contractor_name: 'DC', field: 'Field R', location: 'Loc', country: 'X', contract_ref: 'CN-1', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const lime = db.saveProductMaster({ code: 'SYN-LIME', name: 'Lime', category: 'Alkalinity', unit: 'sack', sg: 2.2, packaging: '25 kg sack', unit_price: 4 });
  db.setWellProducts(wellId, [bar, lime]);
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  const s16 = db.addHoleSection(wellId, { name: '16"', mud_system: 'WBM' });
  const s12 = db.addHoleSection(wellId, { name: '12-1/4"', mud_system: 'OBM' });
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-11', name: 'OBM MW-11.0', owr: '80/20', mud_weight_kgm3: 11 * 119.826427, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 13.89 });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  return { db, wellId, bar, lime, active, reserve, s16, s12, obm: f.revision_id };
}

test('period: a month gives its first and last day; from / to as given; at most 62 days', () => {
  assert.deepEqual(period({ month: '2026-11' }), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(period({ month: '2028-02' }), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(period({ from: '2026-11-15', to: '2026-12-14' }), { from: '2026-11-15', to: '2026-12-14' });
  assert.equal(daysBetween('2026-11-01', '2026-11-30').length, 30);
  assert.throws(() => period({ from: '2026-12-01', to: '2026-11-01' }), /starts after/);
  assert.throws(() => period({ from: '2026-01-01', to: '2026-06-01' }), /at most/);
  assert.throws(() => period({}), /Choose the period/);
});

test('consumption and fluid lines keep their interval / section; the RECAP adds them up per section, per day and per line', async () => {
  const { db, wellId, bar, lime, active, reserve, s16, s12, obm } = await setup();
  // Report 1 (16" section): 40 barite (no link → the report's section), 10 lime linked to 12-1/4".
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2026-11-01', section_id: s16 });
  db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 200 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: lime, qty: 50 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 40, pit_id: reserve },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: lime, qty: 10, pit_id: active, section_id: s12 },
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: lime, qty: 5, section_id: s12 },
  ]);
  const inv = db.getReportInventory(r1);
  assert.deepEqual(inv.sections.map((s) => s.label), ['16"', '12-1/4"']);
  assert.equal(inv.report_section_id, s16);
  assert.deepEqual(inv.tx.map((t) => t.section_id), [null, null, null, s12, null], 'only a consumption carries a section');
  // Report 2 (12-1/4"): 25 barite at a new price of 13.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2026-11-02', section_id: s12 });
  db.saveReportInventory(r2, [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 25, pit_id: active, unit_price: 13 }]);
  // Fluids: 500 bbl delivered at 13.89 / bbl (16"), 100 bbl backloaded at 23.22 / bbl linked to 12-1/4", losses.
  db.saveReportFluids(r1, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: obm, to_loc: String(reserve), volume_m3: 500 * BBL, reference: 'DN-001' },
    { tx_type: 'receipt', sub_type: 'Base fluid', to_loc: String(reserve), volume_m3: 2 },
    { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(active), volume_m3: 1.5 },
  ] });
  db.saveReportFluids(r2, { tx: [
    { tx_type: 'transfer_out', sub_type: 'Backload to mud plant', fluid_id: obm, unit_price: 23.22, from_loc: String(reserve), volume_m3: 100 * BBL, reference: 'BL-007', section_id: s12 },
    { tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: String(active), volume_m3: 3, section_id: 999999 },
  ] });
  const fl2 = db.getReportFluids(r2);
  assert.equal(fl2.tx[0].section_id, s12);
  assert.equal(fl2.tx[1].section_id, null, 'a section of another well is not kept');
  near(fl2.tx[0].unit_price, 23.22);
  near(fl2.check.rows[0].value, 100 * 23.22, 1e-9);
  near(fl2.check.totals.fluid_cost, 0, 1e-12, 'a backload does not credit the daily cost');
  near(db.getReportFluids(r1).check.totals.fluid_cost, 500 * 13.89, 1e-9);

  // Interval cumulative usage.
  const iu = db.recapIntervalUsage(wellId);
  assert.deepEqual(iu.columns.map((c) => c.label), ['16"', '12-1/4"']);
  const b = iu.products.find((p) => p.name === 'Barite'); const l = iu.products.find((p) => p.name === 'Lime');
  assert.deepEqual(b.qty, { [s16]: 40, [s12]: 25 });
  assert.deepEqual(l.qty, { [s12]: 10 });
  assert.equal(b.total_qty, 65); assert.equal(b.unit_size, '100 lb sack'); assert.equal(b.price, 12.5);
  near(b.cost, 40 * 12.5 + 25 * 13); near(l.cost, 40);
  near(iu.totals.cost_by[s16], 500); near(iu.totals.cost_by[s12], 325 + 40); near(iu.totals.cost, 865);
  const wm = iu.fluids.find((x) => x.key === 'whole_mud');
  near(wm.by[s16], 500 * BBL); near(iu.fluids.find((x) => x.key === 'sent_out').by[s12], 100 * BBL);
  near(iu.fluids.find((x) => x.key === 'loss_sce').by[s16], 1.5); near(iu.fluids.find((x) => x.key === 'loss_downhole').by[s12], 3);
  near(iu.totals.fluid_cost_by[s16], 6945, 1e-9);
  assert.equal(iu.header.well_name, 'SYN-R'); assert.equal(iu.header.report_no, 2); assert.equal(iu.header.section, '12-1/4"'); assert.equal(iu.header.rig_name, 'Rig R');
  // Up to report 1 only.
  const iu1 = db.recapIntervalUsage(wellId, { toReportId: r1 });
  assert.equal(iu1.products.find((p) => p.name === 'Barite').total_qty, 40);
  assert.equal(iu1.header.report_no, 1);

  // Monthly product usage.
  const mp = db.recapMonthlyProducts(wellId, { month: '2026-11' });
  assert.equal(mp.days.length, 30);
  const mb = mp.products.find((p) => p.name === 'Barite');
  assert.deepEqual(mb.by_day, { '2026-11-01': 40, '2026-11-02': 25 });
  near(mp.totals.cost_by_day['2026-11-01'], 540); near(mp.totals.cost_by_day['2026-11-02'], 325); near(mp.totals.cost, 865);
  assert.equal(mp.header.contract_ref, 'CN-1');
  assert.equal(db.recapMonthlyProducts(wellId, { month: '2026-12' }).products.length, 0);

  // Monthly fluid transactions (Build 90): only the whole mud received (500 × 13.89 = 6,945); the base fluid, the
  // losses and the backload are left out.
  const mf = db.recapMonthlyFluids(wellId, { month: '2026-11' });
  assert.equal(mf.received.length, 1); assert.equal(mf.backload, undefined);
  const d = mf.received[0];
  assert.equal(d.reference, 'DN-001'); assert.equal(d.fluid, 'SYN-OBM-11 · OBM MW-11.0'); near(d.mw_kgm3, 11 * 119.826427, 1e-9);
  near(d.rate_m3 * BBL, 13.89, 1e-9); near(d.volume_m3, 500 * BBL); near(d.cost, 6945, 1e-9);
  near(d.cum_period_m3, 500 * BBL); near(d.cum_well_m3, 500 * BBL);
  near(mf.totals.received_cost, 6945, 1e-9); near(mf.totals.received_m3, 500 * BBL); near(mf.totals.cum_m3, 500 * BBL); near(mf.totals.before_m3, 0);
  assert.deepEqual(mf.monthly.map((m) => [m.month, m.lines]), [['2026-11', 1]]);

  // Excel export.
  const bytes = await db.recapWorkbook({ title: 'T', sheet: 'S', header: [['Well', 'SYN-R']], tables: [{ title: 'P', columns: ['A', 'B'], rows: [['x', 1.5]], foot: ['Total', 1.5] }] });
  assert.ok(bytes.length > 1000);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
});

test('reports saved before 13.0 count for their hole section', async () => {
  const { db, wellId, bar, s16 } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2026-11-03', section_id: s16 });
  db._run('INSERT INTO product_usage(report_id, product_id, received, used, returned, unit_price) VALUES (?,?,?,?,?,?)', [r1, bar, 0, 12, 0, 10]);
  const iu = db.recapIntervalUsage(wellId);
  assert.deepEqual(iu.products[0].qty, { [s16]: 12 }); near(iu.products[0].cost, 120);
  const mp = db.recapMonthlyProducts(wellId, { from: '2026-11-01', to: '2026-11-05' });
  assert.deepEqual(mp.products[0].by_day, { '2026-11-03': 12 });
});
