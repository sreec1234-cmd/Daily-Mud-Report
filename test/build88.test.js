'use strict';
// Build 88: a 13.0 line with no tank but a system (a mix of the Active system with no tank chosen) counts in the
// product concentration, spread over the tanks of that system; on the day of a mud conversion, a mix of the new mud
// goes in after the conversion (it stays in the new mud). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/services/concentration');

const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const prod = (id, name) => ({ id, name, unit: 'sack', mass: (q) => 10 * (Number(q) || 0), volume: () => null, reason: null });
const ctx = () => ({
  locs: [{ key: 'A1', name: 'Active 1', system: 'active', initial_m3: 30 }, { key: 'A2', name: 'Active 2', system: 'active', initial_m3: 10 }, { key: 'R1', name: 'Reserve 1', system: 'reserve', initial_m3: 8 }],
  products: new Map([[1, prod(1, 'Old product')], [2, prod(2, 'New product')], [3, prod(3, 'Reserve product')]]), formulations: new Map(),
});
const day = (id, extra) => ({ id, report_no: id, report_date: `2027-01-0${id}`, section_id: null, roles: {}, tx: [], lines: [], include_treatment: true, fill_loc: null, fill_parts: [], hole_fill_m3: null, hole_m3: null, mud_kgm3: null, ...extra });

test('a 13.0 line with no tank goes into the tanks of its system', () => {
  const res = C.run([day(1, { lines: [{ seq: 1, product_id: 1, qty: 10, pit_id: null, system: 'active' }, { seq: 2, product_id: 3, qty: 4, pit_id: null, system: 'reserve' }] })], ctx());
  const last = res[res.length - 1];
  const p1 = last.products.find((p) => p.product_id === 1); const p3 = last.products.find((p) => p.product_id === 3);
  near(p1.added_kg, 100); near(p1.retained_kgm3, 100 / 40); near(p1.unplaced_kg || 0, 0);
  near(p3.added_kg, 40); near(p3.reserve_kgm3, 40 / 8);
  assert.ok(!last.warnings.some((w) => /has no pit/.test(w)), JSON.stringify(last.warnings));
});

test('a mix of the new mud on the day of a conversion stays in the new mud; the old products leave', () => {
  const conv = [
    { seq: 1, tx_type: 'loss', sub_type: 'Dumped', from_loc: 'A1', volume_m3: 30, grp: 'conv:e1' }, { seq: 2, tx_type: 'loss', sub_type: 'Dumped', from_loc: 'A2', volume_m3: 10, grp: 'conv:e1' },
    { seq: 3, tx_type: 'receipt', sub_type: 'Whole mud from mud plant', to_loc: 'A1', volume_m3: 30, grp: 'conv:f1', fluid_id: 9 }, { seq: 4, tx_type: 'receipt', sub_type: 'Whole mud from mud plant', to_loc: 'A2', volume_m3: 10, grp: 'conv:f1', fluid_id: 9 }];
  const res = C.run([
    day(1, { lines: [{ seq: 1, product_id: 1, qty: 10, pit_id: 'A1', system: 'active' }] }),
    day(2, { tx: conv, lines: [{ seq: 1, product_id: 2, qty: 4, pit_id: null, system: 'active', after_conv: true }, { seq: 2, product_id: 1, qty: 2, pit_id: null, system: 'active', after_conv: false }] }),
  ], ctx());
  const last = res[res.length - 1];
  const p1 = last.products.find((p) => p.product_id === 1); const p2 = last.products.find((p) => p.product_id === 2);
  near(p1.retained_kgm3, 0); near(p1.balance_kg, 0);
  near(p2.added_kg, 40); near(p2.retained_kgm3, 40 / 40); near(p2.dumped_kg || 0, 0);
});
