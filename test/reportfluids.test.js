'use strict';
// Daily report 14.0 fluid inventory: opening volume per pit and the hole, receipts (whole mud from the fluid master,
// base fluid, water), internal transfers, losses, transfers out, adjustments, product volume from 13.0, the hole volume
// from the well geometry, fluid stock and cost, measured volumes. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { evaluateFluids, priceUnitM3 } = require('../src/stage2/reportfluids');
const { holeVolume } = require('../src/services/holevolume');

const LB = 0.45359237; const BBL = 0.158987294928; const IN = 25.4; const FT = 0.3048;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const A = (dIn) => Math.PI / 4 * (dIn * 0.0254) ** 2; // m2

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-F', well_number: '6', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  db.setWellProducts(wellId, [bar, emu]);
  // 6 × 2.5 × 2.4 m = 36 m3 each.
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, bar, emu, active, reserve, r1 };
}
// Fluid master: an OBM formulation at 13.89 per bbl, assigned to the well.
function fluidMaster(db, wellId, price = 13.89, unit = '1 /bbl') {
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-11', name: 'OBM 80/20 MW-11.0', owr: '80/20', mud_weight_kgm3: 11 * 119.826427, fluid_class: 'Whole Mud', unit_size: unit, unit_price: price });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  return f.revision_id;
}

test('hole volume = hole capacity − pipe displacement, as D²/1029.4 bbl/ft per interval', () => {
  // 9-5/8" casing (ID 8.835") to 5,000 ft, 8-1/2" open hole to 6,000 ft, 5" drill pipe (ID 4.276") to bottom.
  const g = { md_m: 6000 * FT, bit_depth_m: 6000 * FT, casing: [{ id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 5000 * FT }], openhole: { hole_size_mm: 8.5 * IN },
    string: [{ description: 'DP', od_mm: 5 * IN, id_mm: 4.276 * IN, top_md_m: 0, bottom_md_m: 6000 * FT }] };
  const h = holeVolume(g);
  const K = 4 * 231 * 42 / (Math.PI * 12); // 1029.42: in² × ft → bbl
  near(h.capacity_m3 / BBL, 8.835 ** 2 / K * 5000 + 8.5 ** 2 / K * 1000, 1e-6);
  near(h.displacement_m3 / BBL, (5 ** 2 - 4.276 ** 2) / K * 6000, 1e-6);
  near(h.pipe_capacity_m3 / BBL, 4.276 ** 2 / K * 6000, 1e-6);
  near(h.hole_m3, h.capacity_m3 - h.displacement_m3, 1e-12);
  near(h.hole_m3, h.annular_m3 + h.pipe_capacity_m3 + h.below_bit_m3, 1e-9);
  // Bit 1,000 ft off bottom, 10 % washout in the open hole.
  const h2 = holeVolume({ ...g, bit_depth_m: 5000 * FT, openhole: { hole_size_mm: 8.5 * IN, washout_pct: 10 }, string: [{ ...g.string[0], bottom_md_m: 5000 * FT }] });
  near(h2.below_bit_m3, A(8.5) * 1000 * FT * 1.1, 1e-9);
  near(h2.hole_m3, A(8.835) * 5000 * FT + A(8.5) * 1000 * FT * 1.1 - (A(5) - A(4.276)) * 5000 * FT, 1e-9);
  // A liner inside the casing: the smallest ID covering a depth wins.
  const h3 = holeVolume({ md_m: 1500, casing: [{ id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 1200 }, { id_mm: 8.535 * IN, top_md_m: 1000, shoe_md_m: 1400 }], openhole: { hole_size_mm: 8.5 * IN } });
  near(h3.capacity_m3, A(12.415) * 1000 + A(8.535) * 400 + A(8.5) * 100, 1e-9);
  assert.equal(holeVolume({ md_m: 1000, casing: [], openhole: {} }).ok, false);
  near(priceUnitM3('1 /bbl'), BBL); near(priceUnitM3('1 bbl'), BBL); near(priceUnitM3('m3'), 1); near(priceUnitM3('1000 L'), 1); assert.equal(priceUnitM3('Each'), null);
});

test('pit volumes: opening + mixed (base fluid, water, products) + whole mud ± transfers − losses − sent out ± adjustments; carried to the next report', async () => {
  const { db, wellId, bar, emu, active, reserve, r1 } = await setup();
  const obm = fluidMaster(db, wellId);
  const g = db.getReportFluids(r1);
  assert.deepEqual(g.check.locations.map((l) => [l.name, l.opening_m3]), [['Active 1', 20], ['Reserve 1', 10], ['Hole', 0]], 'opening = initial volume of the pit');
  assert.deepEqual(g.fluids.map((f) => [f.code, f.unit_price]), [['SYN-OBM-11', 13.89]], 'fluid master of the well');
  assert.equal(g.check.totals.hole_auto, false, 'no geometry yet: the hole is kept from its own movements');
  // 13.0: 30 sacks of barite as a fresh mix into the reserve pit, 2 drums of emulsifier as a treatment of the active pit.
  db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 30, pit_id: reserve },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: emu, qty: 2, pit_id: active },
  ]);
  const wm = 30 * 100 * LB / 4200; const pr = 2 * 55 * 0.003785411784;
  const res = db.saveReportFluids(r1, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: obm, to_loc: String(reserve), volume_m3: 100 * BBL },
    { tx_type: 'receipt', sub_type: 'Base fluid', to_loc: String(reserve), volume_m3: 3 },
    { tx_type: 'receipt', sub_type: 'Water', to_loc: String(reserve), volume_m3: 1 },
    { tx_type: 'transfer', fluid_id: obm, from_loc: String(reserve), to_loc: String(active), volume_m3: 60 * BBL },
    { tx_type: 'transfer', from_loc: String(active), to_loc: 'hole', volume_m3: 25 },
    { tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 3 },
    { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(active), volume_m3: 1.5 },
    { tx_type: 'transfer_out', sub_type: 'Backload to mud plant', fluid_id: obm, from_loc: String(reserve), volume_m3: 10 * BBL },
    { tx_type: 'adjustment', sub_type: 'Correction', to_loc: String(active), volume_m3: -0.5 },
  ] });
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
  const loc = (k) => res.locations.find((l) => l.key === String(k));
  near(loc(reserve).closing_m3, 10 + 100 * BBL + 3 + 1 + wm - 60 * BBL - 10 * BBL, 1e-9);
  near(loc(reserve).weight, wm); near(loc(reserve).mixed, 3 + 1 + wm, 1e-12);
  near(loc(active).closing_m3, 20 + 60 * BBL + pr - 25 - 1.5 - 0.5, 1e-9);
  near(loc('hole').closing_m3, 22);
  const t = res.totals;
  near(t.closing_m3, t.balance_m3, 1e-9);
  near(t.loss_groups.downhole, 3); near(t.loss_groups.sce, 1.5); near(t.mixed_m3, 4 + wm + pr, 1e-12);
  // Fluid stock: received 100 bbl, 60 bbl used (to the active pit), 10 bbl backloaded → 30 bbl; cost 100 × 13.89.
  const s = res.stock[0];
  near(s.received / BBL, 100, 1e-9); near(s.used / BBL, 60, 1e-9); near(s.backload / BBL, 10, 1e-9); near(s.closing / BBL, 30, 1e-9);
  near(t.fluid_cost, 1389, 1e-9); near(s.cost, 1389, 1e-9);
  // Daily and cumulative cost include whole mud received.
  near(db.wellCostToDate(wellId, r1), 30 * 12.5 + 2 * 640 + 1389, 1e-6);
  const v = db._get('SELECT * FROM volumes WHERE report_id = ?', [r1]);
  near(v.received, 100, 1e-3); near(v.loss_downhole, 3 / BBL, 1e-3); near(v.loss_sce, 1.5 / BBL, 1e-3); near(v.hole, 22 / BBL, 1e-3);
  // Report 2 opens at report 1's closing; fluid stock carries too.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const g2 = db.getReportFluids(r2);
  near(g2.check.locations.find((l) => l.key === String(active)).opening_m3, loc(active).closing_m3, 1e-9);
  near(g2.check.locations.find((l) => l.key === String(reserve)).opening_m3, loc(reserve).closing_m3, 1e-9);
  near(g2.cost_before, 1389, 1e-9);
  const v2 = db.validateReportFluids(r2, { tx: [{ tx_type: 'transfer', fluid_id: obm, from_loc: String(reserve), to_loc: String(active), volume_m3: 40 * BBL }] });
  near(v2.stock[0].opening / BBL, 30, 1e-9);
  assert.match(v2.warnings.map((w) => w.message).join(' | '), /fluid stock would be/, 'more used than in stock');
});

test('hole volume from the geometry: the change and the hole losses come out of the pit that fills the hole', async () => {
  const { db, wellId, active, reserve, r1 } = await setup();
  const geo = (md) => ({ md_m: md, bit_depth_m: md, casing: [{ description: '9-5/8"', id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: md } });
  const H = (md) => A(8.835) * 1000 + A(8.5) * (md - 1000);
  // First report with fluids: the hole is full already; a 2 m3 formation loss is made up from Active 1.
  const v = db.validateReportFluids(r1, { tx: [{ tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 2 }] }, { geometry: geo(1200) });
  assert.equal(v.totals.hole_auto, true);
  const hole = v.locations.find((l) => l.key === 'hole');
  near(hole.opening_m3, H(1200), 1e-9); near(hole.closing_m3, H(1200), 1e-9);
  near(v.locations.find((l) => l.key === String(active)).closing_m3, 20 - 2, 1e-9);
  near(v.totals.closing_m3, v.totals.balance_m3, 1e-9);
  // A transfer into a calculated hole is refused.
  assert.match(db.validateReportFluids(r1, { tx: [{ tx_type: 'transfer', from_loc: String(active), to_loc: 'hole', volume_m3: 1 }] }, { geometry: geo(1200) }).errors[0].message, /calculated from the well geometry/);
  // Saved with the report's geometry (1.0, 2.0, 3.0), then report 2 drills 100 m more, filled from the reserve pit.
  db.saveReportS2(r1, { md_m: 1200, casing: [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 } });
  const s1 = db.saveReportFluids(r1, { tx: [{ tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 2 }] });
  near(s1.totals.hole_m3, H(1200), 1e-9); near(s1.totals.hole_fill_m3, 2, 1e-9);
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const v2 = db.validateReportFluids(r2, { tx: [], fill_loc: String(reserve) }, { geometry: geo(1300) });
  near(v2.locations.find((l) => l.key === 'hole').opening_m3, H(1200), 1e-9);
  near(v2.totals.hole_fill_m3, A(8.5) * 100, 1e-9);
  near(v2.locations.find((l) => l.key === String(reserve)).closing_m3, 10 - A(8.5) * 100, 1e-9);
  near(v2.locations.find((l) => l.key === String(active)).opening_m3, 18, 1e-9);
});

test('hole fill from the Active or the Reserve system: taken from its tanks as the user types, never split automatically; carried to the next report', async () => {
  const { db, wellId, active, reserve, r1 } = await setup();
  const active2 = db.savePit(wellId, { pit_code: 'P3', name: 'Active 2', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 30 });
  const geo = (md) => ({ md_m: md, bit_depth_m: md, casing: [{ description: '9-5/8"', id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: md } });
  db.saveReportS2(r1, { md_m: 1200, casing: [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 } });
  const L = (res, k) => res.locations.find((l) => l.key === String(k));
  const loss = { tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 5 };
  // Nothing chosen: the first Active pit fills the hole, as before.
  const v0 = db.validateReportFluids(r1, { tx: [loss] });
  assert.equal(v0.fill_loc, String(active)); near(L(v0, active).closing_m3, 15, 1e-9);
  // The Active system with nothing typed: nothing is taken from any tank, the user is told what is still to type,
  // and the balance shows the 5 m³ as not yet taken from a tank.
  const v = db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:active' });
  assert.equal(v.fill_loc, 'sys:active');
  near(L(v, active).closing_m3, 20, 1e-9); near(L(v, active2).closing_m3, 30, 1e-9);
  assert.match(v.errors.map((e) => e.message).join(' | '), /Hole fill from the Active system: 0 of the 5 m³ is typed; 5 m³ still to take from the tanks/);
  near(v.totals.hole_untaken_m3, 5, 1e-9); near(v.totals.closing_m3, v.totals.balance_m3, 1e-9);
  assert.deepEqual(v.totals.fill_tanks.map((x) => [x.key, x.before_m3]), [[String(active), 20], [String(active2), 30]]);
  assert.ok(!v.balance.ok);
  // Typed: 2 from Active 1 and 3 from Active 2.
  const v2 = db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:active', fill_dist: [{ loc: String(active), volume_m3: 2 }, { loc: String(active2), volume_m3: 3 }] });
  near(L(v2, active).closing_m3, 18, 1e-9); near(L(v2, active2).closing_m3, 27, 1e-9); near(v2.totals.hole_untaken_m3, 0, 1e-9);
  assert.equal(v2.errors.length, 0, JSON.stringify(v2.errors)); assert.ok(v2.balance.ok, JSON.stringify(v2.balance.checks.filter((c) => !c.ok)));
  // Typed to what the screen shows (bbl to 1 decimal: half a digit is 0.05 bbl): a match, booked so the tanks give exactly
  // what the hole takes; a bigger difference is still an error.
  const vr = db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:active', fill_dist: [{ loc: String(active), volume_m3: 2 }, { loc: String(active2), volume_m3: 3.005 }] });
  assert.equal(vr.errors.length, 0, JSON.stringify(vr.errors)); near(vr.totals.hole_untaken_m3, 0, 1e-9); assert.ok(vr.balance.ok);
  near(L(vr, active).closing_m3 + L(vr, active2).closing_m3, 45, 1e-9);
  assert.match(db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:active', fill_dist: [{ loc: String(active), volume_m3: 2 }, { loc: String(active2), volume_m3: 3.02 }] }).errors.map((e) => e.message).join(' | '), /too much/);
  // Part typed: the rest is still to type, nothing is filled in for the user.
  const v3 = db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:active', fill_dist: [{ loc: String(active), volume_m3: 4 }] });
  near(L(v3, active).closing_m3, 16, 1e-9); near(L(v3, active2).closing_m3, 30, 1e-9);
  assert.match(v3.errors.map((e) => e.message).join(' | '), /4 of the 5 m³ is typed; 1 m³ still to take/);
  // More typed than the hole takes, or more than a tank holds: errors, and Validate & save refuses them.
  const bad = { tx: [loss], fill_loc: 'sys:active', fill_dist: [{ loc: String(active), volume_m3: 4 }, { loc: String(active2), volume_m3: 2 }] };
  assert.match(db.validateReportFluids(r1, bad).errors.map((e) => e.message).join(' | '), /6 m³ is typed but the hole takes only 5 m³ today \(1 m³ too much\)/);
  assert.throws(() => db.saveReportFluids(r1, bad, { strict: true }), /too much/);
  assert.match(db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:reserve', fill_dist: [{ loc: String(reserve), volume_m3: 5 }] }).locations.find((l) => l.key === String(reserve)).closing_m3 === 5 ? '' : 'x', /^$/);
  assert.match(db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:reserve', fill_dist: [{ loc: String(reserve), volume_m3: 12 }] }).errors.map((e) => e.message).join(' | '), /Reserve 1: closing volume would be -2/);
  // Saved from the Reserve system: the tank volume carries to the next report, the ledger shows the share, the typed
  // split is read back and kept when the report is opened without it (concentrations, undo).
  const s1 = db.saveReportFluids(r1, { tx: [loss], fill_loc: 'sys:reserve', fill_dist: [{ loc: String(reserve), volume_m3: 5 }] });
  near(L(s1, reserve).closing_m3, 5, 1e-9);
  const g = db.getReportFluids(r1);
  assert.equal(g.fill_loc, 'sys:reserve'); assert.deepEqual(g.fill_dist, [{ loc: String(reserve), volume_m3: 5 }]);
  near(L(db.validateReportFluids(r1, { tx: [loss], fill_loc: 'sys:reserve' }), reserve).closing_m3, 5, 1e-9);
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const n2 = db.validateReportFluids(r2, { tx: [] }, { geometry: geo(1200) });
  near(L(n2, reserve).opening_m3, 5, 1e-9); near(L(n2, active).opening_m3, 20, 1e-9); near(L(n2, active2).opening_m3, 30, 1e-9);
  const led = db.fluidTankLedger(wellId, String(reserve));
  near(led.closing_m3, 5, 1e-9);
  assert.match(led.rows.map((x) => x.description).join(' | '), /share of the Reserve system/);
  // A report saved before build 53 (split automatically, no typed volumes): its booked tank volumes become the typed ones.
  db._run("UPDATE report_fluid SET fill_json = ? WHERE report_id = ?", [JSON.stringify({ dist: null, parts: [{ key: String(reserve), volume_m3: 5 }] }), r1]);
  assert.deepEqual(db.getReportFluids(r1).fill_dist, [{ loc: String(reserve), volume_m3: 5 }]);
  near(L(db.getReportFluids(r1).check, reserve).closing_m3, 5, 1e-9);
  // One pit, as before.
  db.saveReportFluids(r1, { tx: [loss], fill_loc: String(active2) });
  near(L(db.validateReportFluids(r2, { tx: [] }, { geometry: geo(1200) }), active2).opening_m3, 25, 1e-9);
});

test('tank to tank transfers: Active to Active, Active to Reserve, Reserve to Active, Reserve to Reserve; balance exact, capacity checked', async () => {
  const { db, wellId, active, reserve, r1 } = await setup();
  const active2 = db.savePit(wellId, { pit_code: 'P3', name: 'Active 2', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 5 });
  const reserve2 = db.savePit(wellId, { pit_code: 'P4', name: 'Reserve 2', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 0 });
  const T = (f, to, v) => ({ tx_type: 'transfer', from_loc: String(f), to_loc: String(to), volume_m3: v });
  // Active 1 20, Active 2 5, Reserve 1 10, Reserve 2 0.
  const tx = [T(active, active2, 3), T(active, reserve, 4), T(reserve, active2, 2), T(reserve, reserve2, 6)];
  const v = db.validateReportFluids(r1, { tx });
  const L = (k) => v.locations.find((l) => l.key === String(k)).closing_m3;
  near(L(active), 13); near(L(active2), 10); near(L(reserve), 6); near(L(reserve2), 6);
  assert.deepEqual(v.totals.transfer_dir, { active_active: 3, active_reserve: 4, reserve_active: 2, reserve_reserve: 6 });
  near(v.totals.transfer_m3, 15); near(v.totals.closing_m3, 35); near(v.totals.closing_m3, v.totals.opening_m3);
  near(v.totals.active_m3, 23); near(v.totals.reserve_m3, 12);
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((c) => !c.ok)));
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  // More than the tank holds: the tank would go below empty; more than the receiving tank's capacity (36 m3): refused.
  assert.match(db.validateReportFluids(r1, { tx: [T(active2, reserve2, 8)] }).errors.map((e) => e.message).join(' | '), /Active 2: closing volume would be -3/);
  assert.match(db.validateReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(active), volume_m3: 30 }, T(active, reserve2, 40)] }).errors.map((e) => e.message).join(' | '), /Reserve 2: closing volume 40 m³ is more than its capacity of 36 m³/);
  // Only the closing counts: 40 m3 passes through Reserve 2 (36 m3) the same day and 20 m3 is left: no check.
  const through = db.validateReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(active), volume_m3: 30 }, T(active, reserve2, 40), T(reserve2, active, 20)] });
  near(through.locations.find((l) => l.key === String(reserve2)).closing_m3, 20);
  assert.deepEqual(through.errors, []); assert.ok(through.balance.ok);
  // The same for one receipt larger than the tank.
  assert.deepEqual(db.validateReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(reserve2), volume_m3: 40 }, T(reserve2, active, 10)] }).errors, []);
  // A tank set to the Reserve system on this report counts as Reserve.
  const v2 = db.validateReportFluids(r1, { tx: [T(active, active2, 1)], roles: { [String(active2)]: 'reserve' } });
  assert.deepEqual(v2.totals.transfer_dir, { active_active: 0, active_reserve: 1, reserve_active: 0, reserve_reserve: 0 });
  // Saved and carried to the next report.
  db.saveReportFluids(r1, { tx }, { strict: true });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const n = db.validateReportFluids(r2, { tx: [] });
  near(n.locations.find((l) => l.key === String(reserve2)).opening_m3, 6); near(n.locations.find((l) => l.key === String(active)).opening_m3, 13);
  // Each line keeps the date, time and user it was entered with when the report is saved again; a new line gets now.
  const q = () => db._all('SELECT entered_at, entered_by FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [r1]);
  const e1 = q(); assert.equal(e1.length, 4); assert.ok(e1.every((x) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x.entered_at) && x.entered_by === 'admin'), JSON.stringify(e1));
  db._run("UPDATE report_fluid_tx SET entered_at = '2027-01-05 06:30:00' WHERE report_id = ?", [r1]);
  const g = db.getReportFluids(r1);
  db.saveReportFluids(r1, { tx: [...g.tx, T(active2, active, 1)] });
  const e2 = q(); assert.equal(e2.filter((x) => x.entered_at === '2027-01-05 06:30:00').length, 4); assert.ok(e2[4].entered_at !== '2027-01-05 06:30:00' && e2[4].entered_by === 'admin');
});

test('checks: negative closing, same pit both ends, missing locations, over capacity, measured difference; product volume can be left out', async () => {
  const { db, bar, active, reserve, r1 } = await setup();
  const v = db.validateReportFluids(r1, { tx: [
    { tx_type: 'loss', sub_type: 'Dumped', from_loc: String(reserve), volume_m3: 12 },
    { tx_type: 'transfer', from_loc: String(active), to_loc: String(active), volume_m3: 1 },
    { tx_type: 'receipt', sub_type: 'Water', volume_m3: 5 },
    { tx_type: 'receipt', sub_type: 'Water', to_loc: String(active), volume_m3: 20 },
  ], measured: { [String(reserve)]: 0 } });
  const msg = v.errors.map((e) => e.message).join(' | ');
  assert.match(msg, /Reserve 1: closing volume would be -2/);
  assert.match(msg, /from and to are the same/);
  assert.match(msg, /choose where the fluid goes/);
  const w = v.warnings.map((e) => e.message).join(' | ');
  assert.match(msg, /Active 1: closing volume 40 m³ is more than its capacity of 36 m³/);
  assert.match(w, /Reserve 1: measured 0 m³ differs from the calculated -2 m³/);
  assert.throws(() => db.saveReportFluids(r1, { tx: [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: String(reserve), volume_m3: 12 }] }, { strict: true }), /closing volume would be/);
  const s = db.saveReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Water', to_loc: String(reserve), volume_m3: 4 }, { tx_type: 'loss', sub_type: 'Tripping', volume_m3: 1 }], measured: { [String(reserve)]: 13.5 } });
  assert.equal(s.skipped, 1);
  near(db.getReportFluids(r1).check.locations.find((l) => l.key === String(reserve)).diff_m3, -0.5);
  const e = evaluateFluids([{ key: 'a', name: 'A', kind: 'pit', system: 'active', capacity_m3: null, opening_m3: 5 }], [
    { tx_type: 'adjustment', sub_type: 'Gain (influx)', to_loc: 'a', volume_m3: -2 }, { tx_type: 'adjustment', sub_type: 'Correction', to_loc: 'a', volume_m3: -1 }]);
  near(e.locations[0].closing_m3, 6);
  // Product volume: typed 13.0 lines count before they are saved; it can be turned off, and then stays off later too.
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 42, pit_id: active }]);
  const tr = 42 * 100 * LB / 4200;
  near(db.validateReportFluids(r1, { tx: [] }).locations[0].weight, tr);
  near(db.validateReportFluids(r1, { tx: [] }, { inventoryTx: [{ tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 21, pit_id: active }] }).locations[0].weight, tr / 2);
  db.saveReportFluids(r1, { tx: [], include_treatment: false });
  const r2 = db.saveReport({ well_id: db.getReport(r1).well_id, report_no: 2, report_date: '2027-01-06' });
  near(db.getReportFluids(r2).check.locations[0].opening_m3, 20);
  db.saveReportFluids(r1, { tx: [], include_treatment: true });
  near(db.getReportFluids(r2).check.locations[0].opening_m3, 20 + tr);
});

test('receipt into Active or Reserve inventory: only tanks of that inventory, in service; tank history with running balance', async () => {
  const { db, wellId, active, reserve, r1 } = await setup();
  const obm = fluidMaster(db, wellId);
  const suction = db.savePit(wellId, { pit_code: 'P3', name: 'Suction 1', pit_type: 'Suction', shape: 'Rectangular', length_m: 3, width_m: 2, height_m: 2, initial_volume_m3: 5 });
  const trip = db.savePit(wellId, { pit_code: 'P4', name: 'Trip 1', pit_type: 'Trip tank', shape: 'Rectangular', length_m: 2, width_m: 2, height_m: 2, initial_volume_m3: 0, status: 'Out of service' });
  const sys = Object.fromEntries(db.getReportFluids(r1).check.locations.map((l) => [l.name, l.system]));
  assert.deepEqual(sys, { 'Active 1': 'active', 'Suction 1': 'active', 'Reserve 1': 'reserve', 'Trip 1': 'reserve', Hole: 'hole' });
  const rec = (inv_cat, to, v = 10) => ({ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: obm, inv_cat, to_loc: String(to), volume_m3: v });
  const msgs = (tx) => db.validateReportFluids(r1, { tx }).errors.map((e) => e.message).join(' | ');
  assert.equal(msgs([rec('reserve', reserve), rec('active', active), rec('active', suction, 5)]), '', 'tanks of the chosen inventory');
  assert.match(msgs([rec('active', reserve)]), /Reserve 1 is a Reserve tank, not Active inventory/);
  assert.match(msgs([rec('reserve', active)]), /Active 1 is an Active tank, not Reserve inventory/);
  assert.match(msgs([rec('reserve', trip)]), /Trip 1 is out of service and cannot receive fluid/);
  // Saved lines without a category (earlier versions) still load and count.
  const res = db.saveReportFluids(r1, { tx: [rec('reserve', reserve, 15), rec('active', active, 4), { tx_type: 'transfer', from_loc: String(reserve), to_loc: String(active), volume_m3: 6, reference: 'T1' }] });
  const L = Object.fromEntries(res.locations.map((l) => [l.name, l.closing_m3]));
  near(L['Reserve 1'], 10 + 15 - 6); near(L['Active 1'], 20 + 4 + 6); near(L['Suction 1'], 5);
  // Report 2: 2 m3 lost from the reserve.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  db.saveReportFluids(r2, { tx: [{ tx_type: 'loss', sub_type: 'Evaporation', from_loc: String(reserve), volume_m3: 2 }, rec('active', active, 1)] });
  const lg = db.fluidTankLedger(wellId, reserve);
  assert.equal(lg.tank.system, 'reserve');
  near(lg.tank.capacity_m3, 36, 1e-9);
  assert.deepEqual(lg.rows.map((r) => [r.kind, r.report_no, r.in_m3, r.out_m3, r.balance_m3]), [
    ['Initial volume', null, null, null, 10], ['Receipt', 1, 15, null, 25], ['Internal transfer', 1, null, 6, 19], ['Loss', 2, null, 2, 17]]);
  assert.match(lg.rows[2].description, /to Active 1/);
  near(lg.closing_m3, db.getReportFluids(db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-01-07' })).check.locations.find((l) => l.name === 'Reserve 1').opening_m3);
  near(db.fluidTankLedger(wellId, active).closing_m3, 20 + 4 + 6 + 1);
  assert.throws(() => db.fluidTankLedger(wellId, 999999), /Tank not found/);
});

test('a tank emptied with the volume shown (rounded in bbl) is not below empty; the DMR shows no zeros', async () => {
  const { db, active, reserve, r1 } = await setup();
  const BBL = 0.158987294928;
  const L = (res, k) => res.locations.find((l) => l.key === String(k));
  // Reserve 1 holds 10 m3 = 62.898 bbl; the user types 62.9 bbl (a few litres more, from rounding): not an error.
  const t = (v) => ({ tx_type: 'transfer', from_loc: String(reserve), to_loc: String(active), volume_m3: v });
  const ok = db.validateReportFluids(r1, { tx: [t(62.9 * BBL)] });
  assert.ok(!ok.errors.some((e) => /below|more fluid leaves/.test(e.message)), JSON.stringify(ok.errors));
  assert.ok(L(ok, reserve).closing_m3 > -1e-3);
  // A real overdraw (1 bbl more than it holds) is still an error.
  const bad = db.validateReportFluids(r1, { tx: [t(63.9 * BBL)] });
  assert.ok(bad.errors.some((e) => /Reserve 1: closing volume would be/.test(e.message)));
  const { noZero } = require('../src/stage2/dmr');
  assert.deepEqual(['0', '0.00', '0/0.0', '1264.00/0.00', '0.00 - 0.00', '12.50', '3/2/2027', 'Rig 0'].map(noZero), ['', '', '', '1264.00/-', '', '12.50', '3/2/2027', 'Rig 0']);
});

test('volume balance: the checks carry their items for the screen (tank out of range, strapped volume)', async () => {
  const { db, active, reserve, r1 } = await setup();
  const v = db.validateReportFluids(r1, { tx: [{ tx_type: 'transfer', from_loc: String(reserve), to_loc: String(active), volume_m3: 12 }], measured: { [active]: 30 } });
  const lim = v.balance.checks.find((c) => c.key === 'limits');
  assert.equal(lim.ok, false);
  assert.deepEqual(lim.items.map((i) => [i.key, i.kind]), [[String(reserve), 'below']]);
  const meas = v.balance.checks.find((c) => c.key === 'measured');
  assert.equal(meas.items.length, 1);
  assert.equal(meas.items[0].key, String(active));
});

test('5.0 BHA pulled out of the hole: no pipe in the hole, the tanks fill the steel; run in again gives it back; carried to the next report', async () => {
  const { db, wellId, active, r1 } = await setup();
  const bhaId = db.saveBha({ well_id: wellId, name: 'BHA 1', hole_size_mm: 8.5 * IN, components: [
    { description: '8 1/2" bit', component_type: 'Bit', od_mm: 8.5 * IN, length_m: 0.3 },
    { description: '5" drill pipe', component_type: 'Drill pipe', od_mm: 5 * IN, id_mm: 4.276 * IN, length_m: 9.45, fill_to_surface: true },
  ] });
  const cas = [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }];
  const oh = { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 };
  const H = A(8.835) * 1000 + A(8.5) * 200;
  db.saveReportS2(r1, { md_m: 1200, bha_id: bhaId, casing: cas, openhole: oh });
  const f1 = db.saveReportFluids(r1, { tx: [], fill_loc: String(active) });
  const steel = (A(5) - A(4.276)) * (1200 - 0.3) + (A(8.5) - 0) * 0.3;
  near(f1.totals.hole_m3, H - steel, 1e-6);
  // Report 2: pulled out of the hole. Nothing in the hole: no displacement or pipe capacity; the active tank fills the steel.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  db.saveReportS2(r2, { md_m: 1200, bha_id: bhaId, bit_depth_m: 1200, string_out: true, casing: cas, openhole: oh });
  const s2 = db.getReportS2(r2);
  assert.equal(s2.s2.string_out, true); assert.equal(s2.s2.bit_depth_m, 0); assert.equal(s2.s2.bha_id, bhaId, 'the BHA is kept for running in again');
  assert.ok(!s2.check.warnings.some((w) => /add up to/.test(w.message)), 'no string length warning out of the hole');
  const f2 = db.saveReportFluids(r2, { tx: [], fill_loc: String(active) });
  const h2 = f2.hole || db.getReportFluids(r2).check.hole;
  near(h2.displacement_m3, 0, 1e-12); near(h2.pipe_capacity_m3, 0, 1e-12); near(h2.annular_m3, 0, 1e-12);
  near(h2.hole_m3, H, 1e-9); near(h2.below_bit_m3, H, 1e-9); assert.equal(h2.string_out, true);
  near(f2.totals.hole_fill_m3, steel, 1e-6);
  near(f2.locations.find((l) => l.key === String(active)).closing_m3, f1.locations.find((l) => l.key === String(active)).closing_m3 - steel, 1e-6);
  // Hydraulics: nothing to circulate through.
  const hy = db.hydraulicsReport(r2).result;
  assert.equal(hy.ok, false); assert.match(hy.reason, /no string in the hole/);
  // DMR: no drill string rows.
  // A bit depth of 0 typed means out of the hole too.
  assert.equal(db.validateReportS2(r2, { md_m: 1200, bha_id: bhaId, bit_depth_m: 0, casing: cas, openhole: oh }).calc.string.out, true);
  // Report 3 starts out of the hole (carried), then runs in again: the steel goes back to the tank.
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-01-07' });
  assert.equal(db.getReportS2(r3).s2.string_out, true, 'carried from the previous report');
  db.saveReportS2(r3, { md_m: 1200, bha_id: bhaId, string_out: false, bit_depth_m: null, casing: cas, openhole: oh });
  const f3 = db.saveReportFluids(r3, { tx: [], fill_loc: String(active) });
  near(f3.totals.hole_fill_m3, -steel, 1e-6);
  near(f3.totals.hole_m3, H - steel, 1e-6);
});
