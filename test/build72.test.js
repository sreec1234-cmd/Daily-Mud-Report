'use strict';
// Build 72: volumes hidden by the decimals shown, the order of a day's fluid lines for the product masses, torque.
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateFluids } = require('../src/stage2/reportfluids');
const Conc = require('../src/services/concentration');
const Units = require('../src/services/units');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const BBL = 0.158987294928;

test('a tank short by less than the decimals shown is emptied; the last line out of it is cut, the tank it went to gets less', () => {
  const locs = [
    { key: 'r11', name: 'Res #11', kind: 'pit', system: 'reserve', capacity_m3: 250 * BBL, opening_m3: 249.56 * BBL },
    { key: 's1', name: 'Suct #1', kind: 'pit', system: 'active', capacity_m3: 500 * BBL, opening_m3: 0 },
    { key: 's2', name: 'Suct #2', kind: 'pit', system: 'active', capacity_m3: 500 * BBL, opening_m3: 0 },
  ];
  // The well shows volumes with no decimals: 249.56 bbl shows as 250, and 100 + 150 bbl are moved out.
  const tx = [{ tx_type: 'transfer', from_loc: 'r11', to_loc: 's1', volume_m3: 100 * BBL }, { tx_type: 'transfer', from_loc: 'r11', to_loc: 's2', volume_m3: 150 * BBL }];
  const half = 0.5 * BBL;
  const e = evaluateFluids(locs, tx, { round_m3: half });
  const L = (k) => e.locations.find((l) => l.key === k);
  near(L('r11').closing_m3, 0);
  near(L('s1').closing_m3, 100 * BBL);
  near(L('s2').closing_m3, 149.56 * BBL);
  assert.equal(e.errors.length, 0);
  near(e.totals.transfer_m3, 249.56 * BBL);
  assert.equal(e.trims.length, 1); near(e.trims[0].volume_m3, 0.44 * BBL); assert.equal(e.trims[0].ix, 1);
  near(e.rows[1].trim_m3, 0.44 * BBL);
  // A shortfall the screen can show (0.6 bbl with no decimals) stays a check.
  const e2 = evaluateFluids(locs, [tx[0], { ...tx[1], volume_m3: 150.16 * BBL }], { round_m3: half });
  assert.match(e2.errors.map((x) => x.message).join(' '), /Res #11: closing volume would be -0\.0[0-9]+ m³/);
  // Without the decimals option (2 decimals or more), nothing is cut.
  assert.match(evaluateFluids(locs, tx).errors.map((x) => x.message).join(' '), /Res #11: closing volume would be/);
  // A loss is cut the same way.
  const e3 = evaluateFluids(locs, [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: 'r11', volume_m3: 250 * BBL }], { round_m3: half });
  near(e3.locations.find((l) => l.key === 'r11').closing_m3, 0); near(e3.totals.loss_m3, 249.56 * BBL);
});

test('15.0: fluid comes into a tank before it leaves it, whatever the order of the lines; no check of a tank short at a moment of the day', () => {
  const ctx = {
    locs: [{ key: 'a', name: 'Active 1', system: 'active', initial_m3: 100 }, { key: 'r1', name: 'Res 1', system: 'reserve', initial_m3: 0 }, { key: 'r2', name: 'Res 2', system: 'reserve', initial_m3: 0 }],
    products: new Map([[1, { id: 1, name: 'Product X', mass: (q) => q * 25, volume: () => 0 }]]),
    formulations: new Map(),
  };
  // 13.0: 4 sacks (100 kg) into Res 1; 14.0: the transfer out of Res 1 typed before the water that filled it.
  const day = { id: 1, report_no: 1, lines: [{ seq: 1, product_id: 1, qty: 4, pit_id: 'r1' }], include_treatment: true, roles: {},
    tx: [{ seq: 1, tx_type: 'transfer', from_loc: 'r1', to_loc: 'r2', volume_m3: 50 }, { seq: 2, tx_type: 'receipt', sub_type: 'Water', to_loc: 'r1', volume_m3: 100 }] };
  const [d] = Conc.run([day], ctx);
  const loc = (k) => d.locations.find((l) => l.key === k);
  near(loc('r1').volume_m3, 50); near(loc('r2').volume_m3, 50);
  near(loc('r1').mass[1], 50); near(loc('r2').mass[1], 50);
  assert.equal(d.warnings.filter((w) => /taken out of|leaves than is in it/.test(w)).length, 0);
});

test('torque: ft·lbf, kft·lbf, N·m and kN·m', () => {
  near(Units.toCanonical(1, 'torque', 'ft.lbf'), 1.3558179483314004e-3, 1e-15);
  near(Units.convert(10, 'torque', 'kft.lbf', 'kN.m'), 13.558179483314004, 1e-12);
  near(Units.convert(20, 'torque', 'kN.m', 'ft.lbf'), 20000 / 1.3558179483314004, 1e-9);
  assert.equal(Units.PROFILES.oilfield.torque, 'ft.lbf'); assert.equal(Units.PROFILES.si.torque, 'kN.m');
});

test('9.0: the torques are saved, carried to the next report and checked', async () => {
  const { MudDatabase } = require('../src/db');
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-T', well_number: '1', rig_name: 'R', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const cur = db.getReportS2(r1).s2;
  db.saveReportS2(r1, { ...cur, md_m: 500, tvd_m: 500, torque_on_knm: 20, torque_off_knm: 25 });
  const s = db.getReportS2(r1);
  near(s.s2.torque_on_knm, 20); near(s.s2.torque_off_knm, 25);
  assert.match(s.check.warnings.map((w) => w.message).join(' '), /Off-bottom torque is more than the drilling torque/);
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  near(db.getReportS2(r2).s2.torque_on_knm, 20);
  assert.throws(() => db.saveReportS2(r1, { ...cur, md_m: 500, tvd_m: 500, torque_on_knm: -1 }, { strict: true }), /Drilling torque cannot be negative/);
});
