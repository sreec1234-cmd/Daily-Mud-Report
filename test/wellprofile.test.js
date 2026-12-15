'use strict';
// 2.0 cemented casing (cement behind casing), 3.1 Well profile (fluids other than mud over depth intervals), the 14.0
// volume balance check and the product concentrations typed on a whole mud receipt (15.0). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { holeVolume, cementBehindCasing } = require('../src/services/holevolume');

const IN = 25.4; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const A = (dIn) => Math.PI / 4 * (dIn * 0.0254) ** 2; // m2

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-W', well_number: '7', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  db.setWellProducts(wellId, [bar, emu]);
  const active = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const reserve = db.savePit(wellId, { pit_code: 'P2', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, bar, emu, active, reserve, r1 };
}
const CSG = { description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 };
const geo = (extra = {}) => ({ md_m: 1200, bit_depth_m: 1200, casing: [CSG], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 }, ...extra });

test('a fluid over a depth interval fills the hole there and is taken off the mud in the hole', () => {
  // Cement plug 1,100 to 1,200 m in the 8-1/2" open hole, no string: plug = A(8.5) × 100.
  const h = holeVolume({ ...geo(), fluids: [{ fluid: 'Cement plug', top_md_m: 1100, bottom_md_m: 1200 }] });
  near(h.fluids[0].volume_m3, A(8.5) * 100);
  near(h.other_m3, A(8.5) * 100);
  near(h.hole_m3, A(8.835) * 1000 + A(8.5) * 200 - A(8.5) * 100);
  near(h.well_m3, h.hole_m3 + h.other_m3);
  // Across the shoe (950 to 1,050 m) with 5" pipe through it: hole capacity − steel there.
  const s = [{ od_mm: 5 * IN, id_mm: 4.276 * IN, top_md_m: 0, bottom_md_m: 1200 }];
  const h2 = holeVolume({ ...geo(), string: s, fluids: [{ fluid: 'Spacer', top_md_m: 950, bottom_md_m: 1050 }] });
  near(h2.fluids[0].volume_m3, (A(8.835) * 50 + A(8.5) * 50) - (A(5) - A(4.276)) * 100);
  // Below the MD only the part in the hole counts.
  near(holeVolume({ ...geo(), fluids: [{ fluid: 'Pill', top_md_m: 1150, bottom_md_m: 1400 }] }).fluids[0].volume_m3, A(8.5) * 50);
});

test('cement behind casing: open-hole annulus and the annulus inside the casing outside it, from the top of cement', () => {
  const c13 = { description: '13-3/8"', od_mm: 13.375 * IN, id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 500, cemented: true, hole_mm: 17.5 * IN };
  const c9 = { ...CSG, cemented: true, toc_md_m: 400, hole_mm: 12.25 * IN };
  const r = cementBehindCasing([c13, c9]);
  near(r.rows[0].volume_m3, (A(17.5) - A(13.375)) * 500);
  // 9-5/8": 400 to 500 m inside the 13-3/8" (cased annulus), 500 to 1,000 m in the 12-1/4" hole.
  near(r.rows[1].cased_m3, (A(12.415) - A(9.625)) * 100);
  near(r.rows[1].open_m3, (A(12.25) - A(9.625)) * 500);
  near(r.volume_m3, r.rows[0].volume_m3 + r.rows[1].volume_m3);
  // Not cemented: nothing; no hole size: told.
  assert.equal(cementBehindCasing([{ ...c9, cemented: false }]).rows.length, 0);
  assert.match(cementBehindCasing([{ ...c9, hole_mm: null }]).issues[0], /no hole size/);
});

test('2.0 cemented and 3.1 fluids are saved, carried to the next report and shown in 14.0', async () => {
  const { db, wellId, r1 } = await setup();
  const p = { md_m: 1200, casing: [{ ...CSG, cemented: true, toc_md_m: 600, hole_mm: 12.25 * IN }], openhole: geo().openhole,
    well_fluids: [{ fluid: 'Cement plug', top_md_m: 1150, bottom_md_m: 1200 }] };
  const s = db.saveReportS2(r1, p, { strict: true });
  assert.equal(s.errors.length, 0);
  const d = db.getReportS2(r1);
  assert.equal(d.casing[0].cemented, true); near(d.casing[0].toc_md_m, 600); near(d.casing[0].hole_mm, 12.25 * IN);
  assert.deepEqual(d.well_fluids.map((f) => [f.fluid, f.top_md_m, f.bottom_md_m]), [['Cement plug', 1150, 1200]]);
  const f = db.saveReportFluids(r1, { tx: [] });
  near(f.other.fluids_m3, A(8.5) * 50); near(f.other.cement_m3, (A(12.25) - A(9.625)) * 400);
  near(f.totals.hole_m3, A(8.835) * 1000 + A(8.5) * 150, 1e-9);
  near(f.totals.in_well_m3, f.totals.hole_m3 + f.other.fluids_m3 + f.other.cement_m3);
  // The next report starts from them.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const d2 = db.getReportS2(r2);
  assert.equal(d2.casing[0].cemented, true);
  assert.equal(d2.well_fluids.length, 1);
  // Checks: overlapping intervals, bottom above top, TOC below the shoe, hole smaller than the casing.
  const bad = db.validateReportS2(r1, { ...p, casing: [{ ...CSG, cemented: true, toc_md_m: 1100, hole_mm: 9 * IN }], well_fluids: [{ fluid: 'A', top_md_m: 100, bottom_md_m: 300 }, { fluid: 'B', top_md_m: 200, bottom_md_m: 250 }, { fluid: 'C', top_md_m: 500, bottom_md_m: 400 }] });
  const msgs = bad.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /overlap/); assert.match(msgs, /bottom must be deeper/); assert.match(msgs, /top of cement must be above the shoe/); assert.match(msgs, /hole size must be larger/);
  // A cement plug set on report 2 sends its volume of mud back to the fill pit.
  const v2 = db.validateReportFluids(r2, { tx: [] }, { geometry: { ...geo(), well_fluids: [{ fluid: 'Cement plug', top_md_m: 1100, bottom_md_m: 1200 }] } });
  near(v2.totals.hole_fill_m3, -A(8.5) * 50, 1e-9);
});

test('volume balance check: all checks pass on a balanced day, a measured difference and an undistributed receipt are found', async () => {
  const { db, active, reserve, r1 } = await setup();
  const ok = db.validateReportFluids(r1, { tx: [
    { tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: 5, dist: [{ to_loc: String(reserve), volume_m3: 3 }, { to_loc: String(active), volume_m3: 2 }] },
    { tx_type: 'transfer', from_loc: String(reserve), to_loc: String(active), volume_m3: 4 },
    { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(active), volume_m3: 1 },
  ], measured: { [String(active)]: 25 } });
  assert.equal(ok.balance.ok, true, JSON.stringify(ok.balance.checks.filter((c) => !c.ok)));
  assert.equal(ok.balance.discrepancies, 0);
  const bad = db.validateReportFluids(r1, { tx: [
    { tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: 5, dist: [{ to_loc: String(reserve), volume_m3: 3 }] },
  ], measured: { [String(active)]: 19 } });
  assert.equal(bad.balance.ok, false);
  const off = bad.balance.checks.filter((c) => !c.ok).map((c) => c.key);
  assert.ok(off.includes('receipts')); assert.ok(off.includes('measured')); assert.ok(off.includes('lines'));
});

test('whole mud received with product concentrations typed on the receipt: 15.0 uses them; none typed brings no product (Build 83)', async () => {
  const { db, wellId, bar, reserve, r1 } = await setup();
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM', name: 'OBM', owr: '80/20', mud_weight_kgm3: 1300, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 10,
    components: [{ product_name: 'Barite', concentration_kgm3: 300 }] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const g = db.getReportFluids(r1);
  assert.deepEqual(g.formulations[f.revision_id].map((x) => [x.product_id, x.kgm3]), [[bar, 300]], 'formulation offered to start from');
  const rc = { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, volume_m3: 10, dist: [{ to_loc: String(reserve), volume_m3: 10 }] };
  // None typed: no product (the formulation is only offered to start from).
  const c0 = db.concentrationReport(r1, { inventoryTx: [], fluidData: { tx: [rc] } });
  assert.ok(!(c0.products.find((p) => p.product_id === bar) || {}).received_kg);
  // Typed: 250 kg/m3 of barite.
  db.saveReportFluids(r1, { tx: [{ ...rc, conc: [{ product_id: bar, kgm3: 250 }] }] });
  const back = db.getReportFluids(r1);
  assert.deepEqual(back.tx[0].conc, [{ product_id: bar, kgm3: 250 }], 'kept with the receipt');
  const c1 = db.concentrationReport(r1);
  near(c1.products.find((p) => p.product_id === bar).received_kg, 2500, 1e-6);
  assert.ok(c1.sources.some((s) => /typed on the receipt/.test(s.note || '')));
  // Base fluid takes no concentrations.
  const b = db.validateReportFluids(r1, { tx: [{ tx_type: 'receipt', sub_type: 'Base fluid', volume_m3: 1, dist: [{ to_loc: String(reserve), volume_m3: 1 }], conc: [{ product_id: bar, kgm3: 5 }] }] });
  assert.equal(b.errors.length, 0);
  void BBL;
});

test('9.0: an activity typed that is not in the list is kept and offered on the next reports of the well', async () => {
  const { db, wellId, r1 } = await setup();
  db.saveReportS2(r1, { md_m: 1200, time: [{ hours: 20, category: 'Drilling' }, { hours: 4, category: 'Wiper trip' }] });
  assert.deepEqual(db.getReportS2(r1).time.map((t) => t.category), ['Drilling', 'Wiper trip']);
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const L = db.getReportS2(r2).lookups;
  assert.ok(L.timeCategories.includes('Wiper trip'));
  assert.equal(L.timeCategories.filter((x) => x === 'Drilling').length, 1);
});
