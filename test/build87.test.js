'use strict';
// Build 87: a mud conversion with the hole calculated and filled from the Active system, no tank volumes typed for the
// fill: the new fluid for the hole is put into the active pits and taken from them into the hole, the hole made
// before the conversion takes old mud from the pits, the old mud emptied is what is left of it, and the active pits close
// at the new fluid put into them. More of the new fluid received later in the day comes after the conversion.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const IN = 25.4;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-87', well_number: '87', rig_name: 'Rig 87', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const A1 = pit('P1', 'Active 1', 'Active', 30); const A2 = pit('P2', 'Active 2', 'Active', 10); const R1 = pit('P3', 'Reserve 1', 'Reserve', 8);
  const soda = db.saveProductMaster({ code: 'SYN-SODA87', name: 'Soda Ash', category: 'Alkalinity', unit: 'sack', sg: 2.5, packaging: '25 kg sack', unit_price: 5 });
  db.setWellProducts(wellId, [soda]);
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-87', name: 'OBM 75/25', owr: '75/25', mud_weight_kgm3: 1400, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 30, components: [] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const geo = (md) => ({ md_m: md, casing: [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: md } });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', mud_type: 'WBM' });
  db.saveReportS2(r1, geo(1200));
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: soda, qty: 40 }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: soda, qty: 20, pit_id: A1 }]);
  db.saveReportFluids(r1, { tx: [], fill_loc: String(A1) });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06', mud_type: 'WBM' });
  db.saveReportS2(r2, geo(1300));
  return { db, f, soda, A1, A2, R1, r1, r2 };
}
const L = (res, k) => res.locations.find((l) => l.key === String(k));

test('conversion with the hole filled from the Active system, nothing typed: the pits close at the new fluid put into them', async () => {
  const { db, f, A1, A2, R1, r2 } = await setup();
  const base = db.validateReportFluids(r2, { tx: [], fill_loc: 'sys:active' });
  const hole0 = L(base, 'hole').opening_m3; const holeEnd = base.totals.hole_m3; const grow = holeEnd - hole0;
  const act0 = L(base, A1).opening_m3 + L(base, A2).opening_m3;
  assert.ok(grow > 0.1);
  // "Empty everything" as typed from the opening volumes: the active pits hold less once the hole made today is filled.
  const conv = { from: 'WBM', to: 'OBM', time: '22:00', fluid_id: f.revision_id,
    empty: [{ loc: 'hole', volume_m3: holeEnd, action: 'dump' }, { loc: 'active', volume_m3: act0, action: 'dump' }, { loc: 'reserve', volume_m3: 8, action: 'dump' }],
    fill: [{ loc: 'hole', volume_m3: holeEnd }, { loc: 'active', volume_m3: act0 }, { loc: 'reserve', volume_m3: 8 }] };
  const v = db.validateReportFluids(r2, { tx: [], fill_loc: 'sys:active', conv });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  // No hole fill left to type; the hole and the pits close at the new fluid.
  near(v.totals.hole_untaken_m3 || 0, 0);
  near(L(v, 'hole').closing_m3, holeEnd); near(L(v, A1).closing_m3 + L(v, A2).closing_m3, act0); near(L(v, R1).closing_m3, 8);
  // The old mud emptied: what the pits hold after the hole made today (no more), with a warning for the volume typed.
  const c = v.conv;
  near(c.systems.active.dumped_m3, act0 - grow); near(c.totals.residual_m3, 0); near(c.systems.active.new_m3, act0); near(c.systems.active.after_m3, act0);
  assert.ok(v.warnings.some((w) => /typed but only/.test(w.message)), JSON.stringify(v.warnings));
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((x) => !x.ok)));
  // Saved: the stock of the new fluid all used; the DMR balance closes, the old mud dumped.
  db.saveReportFluids(r2, { tx: [], fill_loc: 'sys:active', conv }, { strict: true });
  const st = db.getReportFluids(r2).check.stock[0];
  near(st.received, holeEnd + act0 + 8); near(st.used, st.received); near(st.closing, 0);
  const vol = db._dmrVolumes(r2);
  near(vol.losses, holeEnd + act0 - grow); near(vol.received, 0);
  near(vol.start + vol.additions - vol.out - vol.losses, vol.final);
  // The soda ash of the old mud leaves with it.
  const p = db.concentrationReport(r2).products[0];
  near(p.retained_kgm3, 0, 1e-9);
});

test('more of the new fluid received later in the day comes after the conversion', async () => {
  const { db, f, A1, A2, r2 } = await setup();
  const base = db.validateReportFluids(r2, { tx: [], fill_loc: 'sys:active' });
  const holeEnd = base.totals.hole_m3; const act0 = L(base, A1).opening_m3 + L(base, A2).opening_m3;
  const conv = { from: 'WBM', to: 'OBM', fluid_id: f.revision_id, empty: [{ loc: 'hole', volume_m3: holeEnd, action: 'dump' }, { loc: 'active', volume_m3: act0, action: 'dump' }],
    fill: [{ loc: 'hole', volume_m3: holeEnd }, { loc: 'active', volume_m3: act0 }] };
  const more = { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, volume_m3: 5, system: 'active', dist: [{ to_loc: '', volume_m3: 5 }] };
  const v = db.validateReportFluids(r2, { tx: [more], fill_loc: 'sys:active', conv });
  assert.equal(v.errors.length, 0, JSON.stringify(v.errors));
  // Not old mud: nothing of it is dumped, no WBM is left in the hole or the active pits (the reserve is not converted
  // here), and the pits close at the new fluid plus the 5 m³.
  near(v.conv.systems.active.residual_m3, 0); near(v.conv.systems.hole.residual_m3, 0); near(v.conv.systems.active.later_m3, 5);
  near(L(v, A1).closing_m3 + L(v, A2).closing_m3, act0 + 5);
  near(v.stock[0].used, v.stock[0].received); near(v.stock[0].closing, 0);
  db.saveReportFluids(r2, { tx: [more], fill_loc: 'sys:active', conv }, { strict: true });
  near(db.concentrationReport(r2).products[0].retained_kgm3, 0, 1e-9);
});
