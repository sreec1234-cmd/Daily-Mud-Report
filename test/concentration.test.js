'use strict';
// 15.0 Product concentration: mass balance of each product in each pit and the hole, units, sources, checks.
// Synthetic data only; every expected figure is worked out by hand below.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const C = require('../src/services/concentration');

const LB = 0.45359237; const GAL = 0.003785411784; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test('units: lb/bbl, kg/m3, mg/L, ppm by weight, gal/bbl and vol %', () => {
  near(C.convert(LB / BBL, 'lb/bbl'), 1); near(C.convert(LB / BBL, 'ppb'), 1);
  near(C.convert(10, 'kg/m3'), 10); near(C.convert(10, 'mg/L'), 10000);
  near(C.convert(12, 'ppm', { mud_kgm3: 1200 }), 10000);
  assert.equal(C.convert(12, 'ppm', {}), null, 'ppm by weight needs the mud weight');
  // 940 kg/m3 liquid at 9.4 kg/m3 of mud = 1 vol % = 0.42 gal/bbl.
  near(C.convert(9.4, 'vol%', { density_kgm3: 940 }), 1); near(C.convert(9.4, 'gal/bbl', { density_kgm3: 940 }), 0.01 * BBL / GAL);
  assert.equal(C.convert(9.4, 'gal/bbl', {}), null, 'gal/bbl needs the product density');
  assert.equal(C.defaultMethod({ name: 'Lime', category: 'Alkalinity' }), 'dissolved');
  assert.equal(C.defaultMethod({ name: 'Emulsifier', pack: { kind: 'volume' } }), 'liquid');
  assert.equal(C.defaultMethod({ name: 'Barite', category: 'Weighting agent', pack: { kind: 'mass' } }), 'solid');
});

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-C', well_number: '8', rig_name: 'Rig C', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  const odd = db.saveProductMaster({ code: 'SYN-ODD', name: 'Mystery', category: 'Other', unit: 'each', unit_price: 1 });
  db.setWellProducts(wellId, [bar, emu, odd]);
  const A = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const R = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  return { db, wellId, bar, emu, odd, A, R };
}

test('retained concentration: products added, losses at the pit concentration, transfers, dilution, backload and corrections', async () => {
  const { db, wellId, bar, emu, odd, A, R } = await setup();
  const kgB = 10 * 100 * LB; const vB = kgB / 4200;
  // Report 1: 10 sacks of barite into Active 1, 2 m3 lost at the shakers.
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 },
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: odd, qty: 5 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 10, pit_id: A }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: odd, qty: 1, pit_id: A }]);
  db.saveReportFluids(r1, { tx: [{ tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(A), volume_m3: 2 }] });
  const c1 = db.concentrationReport(r1);
  const b1 = c1.products.find((p) => p.name === 'Barite');
  const vA1 = 20 + vB - 2;
  near(c1.active_m3, vA1);
  near(b1.added_kg, kgB); near(b1.daily_added_kgm3, kgB / vA1);
  near(b1.lost_kg, 2 * kgB / (20 + vB)); near(b1.retained_kgm3, kgB / (20 + vB), 1e-9);
  near(b1.balance_kg, 0, 1e-9);
  assert.equal(b1.method, 'solid'); assert.equal(b1.conc_unit, 'lb/bbl');
  assert.ok(c1.warnings.some((w) => /Mystery: no pack size/.test(w)), 'a product without a pack size is warned, not counted as 0');
  assert.ok(c1.sources.some((s) => s.source === '13.0' && s.line === 4 && s.report_no === 1 && Math.abs(s.mass_kg - kgB) < 1e-9), 'traceable to the 13.0 line');
  assert.ok(c1.sources.some((s) => s.source === '14.0' && s.line === 1 && Math.abs(s.product_masses[bar] - b1.lost_kg) < 1e-9), 'traceable to the 14.0 line');
  assert.deepEqual(c1.errors, []);

  // Report 2: 2 drums of emulsifier into the reserve; 5 m3 reserve → active; 1 m3 water into the active; 1 m3 of
  // reserve backloaded; a −0.5 m3 correction of the active pit.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  db.saveReportInventory(r2, [{ tx_type: 'consumption', sub_type: 'Fresh mix', product_id: emu, qty: 2, pit_id: R }]);
  db.saveReportFluids(r2, { tx: [
    { tx_type: 'transfer', from_loc: String(R), to_loc: String(A), volume_m3: 5 },
    { tx_type: 'receipt', sub_type: 'Water', to_loc: String(A), volume_m3: 1 },
    { tx_type: 'transfer_out', sub_type: 'Backload to mud plant', from_loc: String(R), volume_m3: 1 },
    { tx_type: 'adjustment', sub_type: 'Correction', to_loc: String(A), volume_m3: -0.5 },
  ] });
  const kgE = 2 * 55 * GAL * 940; const vE = 2 * 55 * GAL;
  const cR = kgE / (10 + vE); // reserve concentration after the emulsifier, before the transfer
  const mB1 = kgB * vA1 / (20 + vB); // barite left in Active 1 after report 1
  const vModel = vA1 + 1 + 5; const vA2 = vModel - 0.5;
  const c2 = db.concentrationReport(r2);
  const b2 = c2.products.find((p) => p.name === 'Barite'); const e2 = c2.products.find((p) => p.name === 'Emulsifier');
  near(c2.active_m3, vA2); near(c2.reserve_m3, 10 + vE - 6);
  near(b2.retained_open_kgm3, mB1 / vA1); near(b2.retained_kgm3, mB1 / vModel, 1e-9, 'water and reserve mud dilute the barite');
  near(e2.added_reserve_kg, kgE); near(e2.daily_added_kgm3, 0, 1e-12, 'nothing added to the active system');
  near(e2.to_active_kg, 5 * cR); near(e2.sent_kg, 1 * cR);
  near(e2.retained_kgm3, 5 * cR / vModel, 1e-9); near(e2.reserve_kgm3, cR, 1e-9, 'the reserve keeps its concentration');
  near(b2.neutral_kg, mB1 * (vA2 / vModel - 1), 1e-9, 'a correction keeps the concentration');
  for (const p of c2.products) near(p.balance_kg, 0, 1e-9);
  // Cumulative: all mass added ÷ all mud built (initial 30 m3 + barite volume + water + emulsifier volume).
  near(b2.cum_added_kgm3, kgB / (30 + vB + 1 + vE), 1e-9);
  // Editing and saving a report again gives the same figures: nothing is counted twice.
  db.saveReportFluids(r2, { tx: db.getReportFluids(r2).tx });
  db.saveReportInventory(r2, db.getReportInventory(r2).tx);
  const again = db.concentrationReport(r2).products.find((p) => p.name === 'Barite');
  near(again.retained_kgm3, b2.retained_kgm3, 1e-12); near(again.cum_added_kg, kgB, 1e-9);
  // Lines on screen (not saved) for the report being edited.
  const liveBar = db.concentrationReport(r2, { inventoryTx: [{ tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 5, pit_id: A }], fluidData: { tx: [] } });
  const lb = liveBar.products.find((p) => p.name === 'Barite');
  near(lb.added_kg, 5 * 100 * LB); near(lb.cum_added_kg, kgB + 5 * 100 * LB);
  // Method and unit per product of the well.
  db.saveConcConfig(wellId, emu, { method: 'liquid', unit: 'vol%' });
  const e3 = db.concentrationReport(r2).products.find((p) => p.name === 'Emulsifier');
  assert.equal(e3.method, 'liquid'); assert.equal(e3.conc_unit, 'vol%'); near(e3.density_kgm3, 940);
  assert.throws(() => db.saveConcConfig(wellId, emu, { method: 'gas', unit: 'vol%' }), /Choose solids/);

  // History (RECAP) and the rig.
  const h = db.concentrationHistory(wellId);
  assert.equal(h.rows.length, 2);
  near(h.rows[1].products[bar].retained_kgm3, b2.retained_kgm3, 1e-12);
  assert.deepEqual(h.products.map((p) => p.name).sort(), ['Barite', 'Emulsifier']);
  const rig = db.concentrationRig(wellId);
  assert.equal(rig.rig, 'Rig C');
  near(rig.rows.find((x) => x.product === 'Barite').cum_added_kg, kgB);
});

test('whole mud received carries the products typed on its receipt (Build 83: not the formulation); the hole fills from the fill pit', async () => {
  const { db, wellId, bar, A, R } = await setup();
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM', name: 'OBM', owr: '80/20', mud_weight_kgm3: 1300, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 10,
    components: [{ product_name: 'Barite', concentration_kgm3: 300 }] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  // Build 83: received with no concentrations typed, the mud brings no product, whatever its formulation.
  db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, to_loc: String(R), volume_m3: 10 }] });
  assert.ok(!(db.concentrationReport(r1).products.find((p) => p.product_id === bar) || {}).received_kg);
  db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, to_loc: String(R), volume_m3: 10, conc: [{ product_id: bar, kgm3: 300 }] },
    { tx_type: 'transfer', from_loc: String(R), to_loc: String(A), volume_m3: 4 }, { tx_type: 'transfer', from_loc: String(A), to_loc: 'hole', volume_m3: 3 }] });
  const c = db.concentrationReport(r1);
  const b = c.products.find((p) => p.product_id === bar);
  near(b.received_kg, 3000);
  const cR = 3000 / 20; const cA = 4 * cR / 24; // reserve 10 + 10 m3; active 20 + 4 m3
  near(b.reserve_kgm3, cR, 1e-9);
  near(b.retained_kgm3, 4 * cR / 24, 1e-9, 'hole and active pit at the same concentration');
  near(c.locations.find((l) => l.key === 'hole').mass[bar] / 3, cA, 1e-9);
  near(b.balance_kg, 0, 1e-9);
});
