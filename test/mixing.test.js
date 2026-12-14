'use strict';
// 13.0 Mixing: volume to mix, products and weighting material from the consumption put into the mix, water and base
// fluid, transfers of the mixed mud to Active and Reserve tanks, and the 14.0 lines that follow. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const MIX = require('../src/stage2/mixing');

const LB = 0.45359237; const BBL = 0.158987294928;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-M', well_number: '8', rig_name: 'Rig M', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.95, packaging: '55 gal drum', unit_price: 300 });
  const gel = db.saveProductMaster({ code: 'SYN-GEL', name: 'Organoclay', category: 'Viscosifier', unit: 'sack', sg: 1.6, packaging: '25 kg sack', unit_price: 40 });
  db.setWellProducts(wellId, [bar, emu, gel]);
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const MXT = pit('P1', 'Mix tank', 'Active', 0);
  const A2 = pit('P2', 'Active 2', 'Active', 20);
  const R1 = pit('P3', 'Reserve 1', 'Reserve', 5);
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  return { db, wellId, bar, emu, gel, MXT, A2, R1, r1 };
}

test('volume mixed = weighting material + products + water + base fluid, and the mix is booked in 14.0', async () => {
  const { db, bar, emu, gel, MXT, A2, R1, r1 } = await setup();
  const vBar = 200 * 100 * LB / 4200; // 200 sacks of 100 lb barite, SG 4.2
  const vEmu = 4 * 55 * 0.003785411784; // 4 drums of 55 gal
  const vGel = 20 * 25 / 1600; // 20 sacks of 25 kg, SG 1.6
  const target = 2000 * BBL;
  const solids = vBar + vEmu + vGel;
  const left = target - solids;
  const up = MIX.makeUp(target, solids, { oil: 80, water: 20 });
  near(up.base_m3 + up.water_m3, left); near(up.base_m3 / up.water_m3, 4);
  const mixes = [{ id: 'mx1', name: 'Premix 1', system: 'active', tank: MXT, target_m3: target, water_m3: up.water_m3, base_m3: up.base_m3,
    transfers: [{ to: A2, volume_m3: 100 }, { to: R1, volume_m3: 50 }] }];
  const tx = [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 500 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: gel, qty: 50 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 200, mix_id: 'mx1' },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: emu, qty: 4, mix_id: 'mx1' },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: gel, qty: 20, mix_id: 'mx1', system: 'reserve', dist: [{ pit_id: R1, qty: 20 }] },
  ];
  const chk = db.validateReportInventory(r1, tx, { mixes });
  assert.equal(chk.errors.length, 0, JSON.stringify(chk.errors));
  const m = chk.mixes[0];
  near(m.weight_m3, vBar, 1e-12); near(m.product_m3, vEmu + vGel, 1e-12); near(m.water_m3, up.water_m3); near(m.base_m3, up.base_m3);
  near(m.mixed_m3, target, 1e-9); near(m.diff_m3, 0, 1e-9); near(m.transferred_m3, 150); near(m.left_m3, target - 150, 1e-9);
  assert.equal(m.tank_name, 'Mix tank');
  assert.ok(!chk.warnings.some((w) => /volume to mix/.test(w.message)), JSON.stringify(chk.warnings));
  // Saved: consumption in the mix goes into the mix tank only (whatever split was typed), the mixes are kept.
  const s = db.saveReportInventory(r1, tx, { strict: true, mixes });
  assert.equal(s.errors.length, 0);
  assert.deepEqual(db._all("SELECT DISTINCT pit_id FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption'", [r1]).map((x) => x.pit_id), [MXT]);
  const inv = db.getReportInventory(r1);
  assert.equal(inv.mixes.length, 1); assert.equal(inv.mixes[0].id, 'mx1');
  assert.ok(inv.tx.filter((t) => t.tx_type === 'consumption').every((t) => t.mix_id === 'mx1'));
  // 14.0: water and base fluid into the mix tank, transfers out of it.
  const f = db.saveReportFluids(r1, { tx: [], mixes: inv.mixes }, { strict: true });
  assert.equal(f.errors.length, 0, JSON.stringify(f.errors));
  assert.equal(db._scalar('SELECT COUNT(*) FROM report_fluid_tx WHERE report_id = ? AND mix_id = ?', [r1, 'mx1']), 4);
  const back = db.getReportFluids(r1);
  assert.equal(back.tx.length, 0); // the mix lines are not typed lines of 14.0
  assert.equal(back.mixes.length, 1);
  const L = (k) => back.check.locations.find((l) => l.key === String(k));
  near(L(MXT).closing_m3, target - 150, 1e-9);
  near(L(A2).closing_m3, 20 + 100, 1e-9);
  near(L(R1).closing_m3, 5 + 50, 1e-9);
  near(back.check.totals.mixed_m3, target, 1e-9);
  near(back.check.totals.water_m3, up.water_m3); near(back.check.totals.base_fluid_m3, up.base_m3);
  assert.ok(back.check.balance.ok, JSON.stringify(back.check.balance.checks.filter((c) => !c.ok)));
  // Saving 14.0 again without mixes in the payload keeps the saved mix lines; with mixes they are made again.
  db.saveReportFluids(r1, { tx: back.tx, measured: back.measured });
  assert.equal(db._scalar('SELECT COUNT(*) FROM report_fluid_tx WHERE report_id = ? AND mix_id IS NOT NULL', [r1]), 0);
  db.saveReportFluids(r1, { tx: back.tx, measured: back.measured, mixes: back.mixes });
  assert.equal(db._scalar('SELECT COUNT(*) FROM report_fluid_tx WHERE report_id = ? AND mix_id IS NOT NULL', [r1]), 4);
  // 15.0: the barite of the mix goes with the mud transferred (mass balance closes, volumes as in 14.0).
  const cr = db.concentrationReport(r1);
  assert.equal(cr.errors.length, 0, JSON.stringify(cr.errors));
  assert.ok(!cr.warnings.some((w) => /concentration balance against/.test(w)), JSON.stringify(cr.warnings));
  const pb = cr.products.find((x) => x.product_id === bar);
  // The mix tank is an Active tank: one circulating volume with Active 2 (20 m³) when the 50 m³ leave for Reserve 1.
  near(pb.reserve_close_kg, 200 * 100 * LB * 50 / (20 + target), 1e-6);
  // The next report opens with the mixed volumes.
  const r2 = db.saveReport({ well_id: back.well_id, report_no: 2, report_date: '2027-01-06' });
  const n = db.getReportFluids(r2).check.locations.find((l) => l.key === String(MXT));
  near(n.opening_m3, target - 150, 1e-9);
});

test('mix checks: tank, volume to mix, transfers and removed mixes', async () => {
  const { db, bar, MXT, A2, r1 } = await setup();
  const tx = [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 100 }, { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 10, mix_id: 'gone' }];
  const c = db.validateReportInventory(r1, tx, { mixes: [
    { id: 'a', name: 'Mix A', tank: null, target_m3: 10, water_m3: 5 },
    { id: 'b', name: 'Mix B', tank: MXT, target_m3: 10, water_m3: 2, transfers: [{ to: MXT, volume_m3: 1 }, { to: A2, volume_m3: null }, { to: A2, volume_m3: 5 }] },
  ] });
  const msg = c.errors.map((e) => e.message).join(' | ');
  assert.match(msg, /its mix has been removed/);
  assert.match(msg, /Mix A": 5 m³ mixed but only 0 m³ put into the tanks and the hole; put the other 5 m³ into tanks/);
  assert.match(msg, /transfer 1: the tank is the mix tank itself/);
  assert.match(msg, /transfer 2: enter the volume/);
  const w = c.warnings.map((e) => e.message).join(' | ');
  assert.match(w, /Mix B": volume mixed 2 m³ is 8 m³ less than the volume to mix/);
  assert.match(w, /5 m³ transferred is more than the 2 m³ mixed/);
});

test('mixing: transfers to the hole, typed or the calculated hole fill', () => {
  const MIX = require('../src/stage2/mixing');
  const mixes = [{ id: 'h1', name: 'Hole mix', system: 'active', tank: 7, water_m3: 10, transfers: [{ to: 'hole', volume_m3: 4 }, { to: 8, volume_m3: 3 }] }];
  const lines = MIX.mixFluidLines(mixes);
  assert.deepEqual(lines.filter((l) => l.tx_type === 'transfer').map((l) => [l.from_loc, l.to_loc, l.volume_m3]), [['7', 'hole', 4], ['7', '8', 3]]);
  // A calculated hole: the hole fill of 14.0 is taken from the mix tank, so no transfer line is booked for it.
  const auto = [{ ...mixes[0], transfers: [{ to: 'hole', volume_m3: 4, auto: true }, { to: 8, volume_m3: 3 }] }];
  assert.deepEqual(MIX.mixFluidLines(auto).filter((l) => l.tx_type === 'transfer').map((l) => l.to_loc), ['8']);
  const ev = MIX.evaluateMixes(auto, [], new Map(), () => ({ volume_m3: null }), [{ id: 7, name: 'Mix tank' }, { id: 8, name: 'Active 2' }]);
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const r = ev.mixes[0];
  assert.equal(r.to_hole_m3, 4); assert.equal(r.to_tanks_m3, 3); assert.equal(r.transferred_m3, 7); assert.equal(r.left_m3, 3);
});

test('mix without a mix tank: the volume mixed is shared into the tanks and the hole, and must balance', async () => {
  const { db, bar, emu, A2, R1, r1 } = await setup();
  const vBar = 200 * 100 * LB / 4200; const vEmu = 4 * 55 * 0.003785411784;
  const target = 2000 * BBL; const up = MIX.makeUp(target, vBar + vEmu, { oil: 80, water: 20 });
  const toA2 = 1000 * BBL; const toR1 = 900 * BBL; const toHole = target - toA2 - toR1;
  const mixes = [{ id: 'nt', name: 'Spud mix', system: 'active', target_m3: target, water_m3: up.water_m3, base_m3: up.base_m3, mud_type: 'OBM', mw_kgm3: 1198.26,
    transfers: [{ to: A2, volume_m3: toA2, mud_type: 'OBM', mw_kgm3: 1198.26 }, { to: R1, volume_m3: toR1 }, { to: 'hole', via: A2, volume_m3: toHole }] }];
  const tx = [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 500 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 200, mix_id: 'nt' }, { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: emu, qty: 4, mix_id: 'nt' }];
  const chk = db.validateReportInventory(r1, tx, { mixes });
  assert.equal(chk.errors.length, 0, JSON.stringify(chk.errors));
  const m = chk.mixes[0];
  near(m.mixed_m3, target, 1e-9); assert.equal(m.balanced, true); near(m.left_m3, 0, 1e-9);
  near(m.to_hole_m3, toHole, 1e-12); near(m.to_tanks_m3, toA2 + toR1, 1e-12);
  // The products are split over the tanks (the hole share in its pit), in proportion: the parts add up exactly.
  db.saveReportInventory(r1, tx, { strict: true, mixes });
  const rows = db._all("SELECT pit_id, SUM(qty) q FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND product_id = ? GROUP BY pit_id", [r1, bar]);
  const q = Object.fromEntries(rows.map((x) => [x.pit_id, x.q]));
  near(q[A2], 200 * (toA2 + toHole) / target, 1e-9); near(q[R1], 200 * toR1 / target, 1e-9); near(q[A2] + q[R1], 200, 1e-12);
  // 14.0: each tank closes with what it was given, the hole with its share; the report balances.
  const f = db.saveReportFluids(r1, { tx: [], mixes: db.getReportInventory(r1).mixes }, { strict: true });
  assert.equal(f.errors.length, 0, JSON.stringify(f.errors));
  const back = db.getReportFluids(r1);
  const L = (k) => back.check.locations.find((l) => l.key === String(k));
  near(L(A2).closing_m3, 20 + toA2, 1e-9); near(L(R1).closing_m3, 5 + toR1, 1e-9); near(L('hole').closing_m3, toHole, 1e-9);
  assert.ok(back.check.balance.ok, JSON.stringify(back.check.balance.checks.filter((c) => !c.ok)));
  // As on screen (13.0 lines not yet split over the tanks): 14.0 puts the products into the tanks of the mix too.
  const live = db.validateReportFluids(r1, { tx: [], mixes }, { inventoryTx: tx.map((t) => ({ ...t, dist: [] })) });
  const LL = (k) => live.locations.find((l) => l.key === String(k));
  near(LL(A2).closing_m3, 20 + toA2, 1e-9); near(LL(R1).closing_m3, 5 + toR1, 1e-9); near(LL('hole').closing_m3, toHole, 1e-9);
  assert.ok(live.balance.ok, JSON.stringify(live.balance.checks.filter((c) => !c.ok)));
  assert.equal(db.getReportInventory(r1).mixes[0].transfers[0].mud_type, 'OBM');
  // Not balanced: 100 bbl not put anywhere is an error; a hole share without its pit too.
  const bad = db.validateReportInventory(r1, tx, { mixes: [{ ...mixes[0], transfers: [{ to: A2, volume_m3: toA2 }, { to: R1, volume_m3: toR1 }, { to: 'hole', volume_m3: toHole - 100 * BBL }] }] });
  const msg = bad.errors.map((e) => e.message).join(' | ');
  assert.match(msg, /put the other 15\.899 m³ into tanks/);
  assert.match(msg, /transfer 3: choose the pit the hole is filled from/);
});

test('first report: a mix into a calculated hole fills the whole hole; rows without a tank are not counted', async () => {
  const { db, bar, MXT, A2, R1, r1 } = await setup();
  const IN = 0.0254; const A = (d) => Math.PI / 4 * (d * IN) ** 2;
  const geometry = { md_m: 1200, bit_depth_m: 1200, casing: [{ description: '9-5/8"', id_mm: 8.835 * IN * 1000, top_md_m: 0, shoe_md_m: 1000 }], openhole: { hole_size_mm: 8.5 * IN * 1000, start_md_m: 1000, end_md_m: 1200 } };
  const H = A(8.835) * 1000 + A(8.5) * 200;
  // Without a mix into the hole, the first report starts with the hole already full.
  const full = db.validateReportFluids(r1, { tx: [], fill_loc: String(A2) }, { geometry });
  assert.equal(full.totals.hole_auto, true); near(full.locations.find((l) => l.key === 'hole').opening_m3, H, 1e-9); near(full.totals.hole_fill_m3, 0, 1e-9);
  assert.equal(full.hole_from_mix, false);
  // 400 m3 mixed: the hole takes its whole calculated volume from Active 2, the rest goes to Reserve 1.
  const mixes = [{ id: 'fh', name: 'Spud', system: 'active', target_m3: 400, water_m3: 400, transfers: [{ to: R1, volume_m3: 400 - H }, { to: 'hole', auto: true, via: A2, volume_m3: H }] }];
  const v = db.validateReportFluids(r1, { tx: [], fill_loc: String(A2), mixes }, { geometry });
  assert.equal(v.hole_from_mix, true);
  const L = (k) => v.locations.find((l) => l.key === String(k));
  near(L('hole').opening_m3, 0, 1e-9); near(v.totals.hole_fill_m3, H, 1e-9); near(L('hole').closing_m3, H, 1e-9);
  near(L(A2).closing_m3, 20, 1e-9); near(L(R1).closing_m3, 5 + 400 - H, 1e-9);
  assert.ok(v.balance.ok, JSON.stringify(v.balance.checks.filter((c) => !c.ok)));
  // A row with a volume but no tank (or a tank no longer on the well) is not counted as put in.
  const chk = db.validateReportInventory(r1, [], { mixes: [{ ...mixes[0], transfers: [{ to: null, volume_m3: 400 - H }, { to: 9999, volume_m3: 1 }, mixes[0].transfers[1]] }] });
  const m = chk.mixes[0];
  near(m.to_hole_m3, H, 1e-9); near(m.to_tanks_m3, 0, 1e-9); near(m.unplaced_m3, 401 - H, 1e-9); near(m.left_m3, 400 - H, 1e-9);
  assert.equal(m.balanced, false);
  assert.match(chk.errors.map((e) => e.message).join(' | '), /choose the tank it goes to/);
  void bar; void MXT;
});

test('each tank ends at exactly the volume typed, even before the mix balances; the hole from the Active system', async () => {
  const { db, bar, emu, MXT, A2, R1, r1 } = await setup();
  const vBar = 200 * 100 * LB / 4200; const vEmu = 4 * 55 * 0.003785411784;
  const target = 2000 * BBL; const up = MIX.makeUp(target, vBar + vEmu, { oil: 80, water: 20 });
  const toA2 = 60 * BBL; const toR1 = 900 * BBL; const toHole = 500 * BBL; // 1,460 of 2,000 bbl put in: not balanced
  const mixes = [{ id: 'ex', name: 'Exact', system: 'active', target_m3: target, water_m3: up.water_m3, base_m3: up.base_m3,
    transfers: [{ to: A2, volume_m3: toA2 }, { to: R1, volume_m3: toR1 }, { to: 'hole', via: 'active', volume_m3: toHole }] }];
  const tx = [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 500 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: bar, qty: 200, mix_id: 'ex' }, { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: emu, qty: 4, mix_id: 'ex' }];
  const chk = db.validateReportInventory(r1, tx, { mixes });
  assert.equal(chk.mixes[0].balanced, false);
  assert.ok(!chk.errors.some((e) => /hole is filled from/.test(e.message)), 'the Active system needs no pit');
  // 14.0 as on screen: Active 2 = 20 + 60 bbl, Reserve 1 = 5 + 900 bbl exactly; the hole share goes through the fill pit.
  const v = db.validateReportFluids(r1, { tx: [], mixes, fill_loc: String(MXT) }, { inventoryTx: tx });
  const L = (k) => v.locations.find((l) => l.key === String(k));
  near(L(A2).closing_m3, 20 + toA2, 1e-9); near(L(R1).closing_m3, 5 + toR1, 1e-9); near(L(MXT).closing_m3, 0, 1e-9); near(L('hole').closing_m3, toHole, 1e-9);
  // Balanced and saved: the saved report books the same exact volumes, the barite split by the same shares.
  const bal = [{ ...mixes[0], transfers: [{ to: A2, volume_m3: toA2 }, { to: R1, volume_m3: target - toA2 - toHole }, { to: 'hole', via: 'active', volume_m3: toHole }] }];
  db.saveReportInventory(r1, tx, { strict: true, mixes: bal, fillLoc: String(MXT) });
  const f = db.saveReportFluids(r1, { tx: [], mixes: db.getReportInventory(r1).mixes, fill_loc: String(MXT) }, { strict: true });
  assert.equal(f.errors.length, 0, JSON.stringify(f.errors));
  const back = db.getReportFluids(r1);
  const B = (k) => back.check.locations.find((l) => l.key === String(k));
  near(B(A2).closing_m3, 20 + toA2, 1e-9); near(B(R1).closing_m3, 5 + target - toA2 - toHole, 1e-9); near(B(MXT).closing_m3, 0, 1e-9); near(B('hole').closing_m3, toHole, 1e-9);
  assert.equal(db.getReportInventory(r1).mixes[0].transfers[2].via, 'active');
  const q = db._all("SELECT pit_id, SUM(qty) q FROM report_inventory_tx WHERE report_id = ? AND product_id = ? AND tx_type = 'consumption' GROUP BY pit_id", [r1, bar]);
  near(q.reduce((a, x) => a + x.q, 0), 200, 1e-9);
  near(q.find((x) => x.pit_id === A2).q, 200 * toA2 / target, 1e-9);
});

test('Volume to mix left empty: no message about the volume to mix or the mix balance; the products are still consumed', async () => {
  const { db, emu, gel, A2, r1 } = await setup();
  const tx = [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: gel, qty: 50 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: emu, qty: 4, mix_id: 'tr' }, { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: gel, qty: 5, mix_id: 'tr' }];
  const mixMsgs = (c) => [...c.errors, ...c.warnings].map((e) => e.message).filter((x) => /^Mixing "Active mix"/.test(x));
  for (const target of [null, 0]) {
    // Products only, nothing put in a tank; or more put into the hole than mixed (the rest is mud already in the tanks).
    for (const transfers of [[], [{ to: 'hole', via: A2, volume_m3: 61 * BBL }]]) {
      const mixes = [{ id: 'tr', name: 'Active mix', system: 'active', target_m3: target, transfers }];
      const c = db.validateReportInventory(r1, tx, { mixes });
      assert.deepEqual(mixMsgs(c), [], `target ${target}, ${transfers.length} rows`);
      assert.equal(c.mixes[0].treatment, true); assert.equal(c.mixes[0].balanced, true);
      // Added to the Active system: no tank asked, no "not put into any tank yet" check.
      assert.ok(![...c.errors, ...c.warnings].some((e) => /tank yet|choose the tank/i.test(e.message)), JSON.stringify(c.warnings));
    }
  }
  // Saved: the products are consumed in full (in the tank of the rows, the rest without a tank).
  const mixes = [{ id: 'tr', name: 'Active mix', system: 'active', target_m3: null, transfers: [] }];
  db.saveReportInventory(r1, tx, { strict: true, mixes });
  near(db._scalar("SELECT SUM(qty) FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND product_id = ?", [r1, emu]), 4, 1e-12);
  near(db._scalar("SELECT SUM(qty) FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND product_id = ?", [r1, gel]), 5, 1e-12);
  // Water typed but not put in a tank is still flagged (it would not be booked anywhere).
  const w = db.validateReportInventory(r1, tx, { mixes: [{ ...mixes[0], water_m3: 10 }] });
  assert.match(mixMsgs(w).join(' | '), /water and base fluid typed but only 0 m³ put into the tanks/);
});

test('build 75: a difference the volume decimals hide is not flagged; one they show is', () => {
  const run = (water, typed, show) => MIX.evaluateMixes([{ id: 'a', name: 'A', target_m3: 938 * BBL, water_m3: water * BBL, transfers: typed.map((v, i) => ({ to: i + 1, volume_m3: v * BBL })) }], [], new Map(), null, [{ id: 1, name: 'T1' }, { id: 2, name: 'T2' }], show);
  const bbl = (decimals) => ({ unit: 'bbl', decimals });
  // 937.9 bbl mixed, 938 bbl typed: "938 of 938" without decimals.
  const a = run(937.9, [900, 38], bbl(0));
  assert.equal(a.mixes[0].left_m3, 0); assert.equal(a.mixes[0].balanced, true); assert.deepEqual(a.errors, []);
  // Both read 938 although they are 0.8 bbl apart.
  assert.equal(run(938.4, [900, 37.6], bbl(0)).mixes[0].balanced, true);
  // With 1 or 2 decimals the 0.1 bbl shows, and is flagged; so is a whole barrel without decimals.
  for (const r of [run(937.9, [900, 38], bbl(1)), run(937.9, [900, 38], bbl(2)), run(937, [900, 38], bbl(0))]) { assert.equal(r.mixes[0].balanced, false); assert.equal(r.errors.length, 1); }
  // Nothing put in yet is never hidden.
  assert.equal(run(0.4, [], bbl(0)).mixes[0].balanced, false);
});
