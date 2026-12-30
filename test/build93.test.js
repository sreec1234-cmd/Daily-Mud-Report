'use strict';
// Build 93: product and fluid inventory are one section on screen, 13.0 Daily transaction; the tank schematic is 14.0.
// The checks keep their own keys. The hole fill as shared by the program can be kept as volumes per tank (used when tanks
// of the system are emptied), so the volumes confirmed do not change. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sectionName } = require('../src/stage2/sections');
const { evaluateFluids } = require('../src/stage2/reportfluids');

test('sections: products and fluids are both named 13.0 Daily transaction', () => {
  assert.equal(sectionName('2.13'), '13.0 Daily transaction');
  assert.equal(sectionName('2.14'), '13.0 Daily transaction');
  assert.equal(sectionName('tk'), '14.0 Tank schematic');
});

test('emptying some tanks of the system that fills the hole: the share worked out before is kept', () => {
  const locs = [['1', 50], ['2', 30], ['3', 20]].map(([key, v]) => ({ key, name: `T${key}`, kind: 'pit', system: 'active', status: 'Active', opening_m3: v, capacity_m3: 60 }));
  locs.push({ key: 'hole', name: 'Hole', kind: 'hole', system: 'active', opening_m3: 100, capacity_m3: null });
  const run = (tx, dist) => evaluateFluids(locs, tx, { products: new Map(), measured: {}, fluids: [], hole: { calc: { ok: true, hole_m3: 140 }, fill_loc: 'sys:active', fill_dist: dist } });
  const close = (r, k) => r.locations.find((l) => l.key === k).closing_m3;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
  const r0 = run([], null);
  near(close(r0, '1'), 30); near(close(r0, '2'), 18); near(close(r0, '3'), 12);
  const out = ['1', '2'].map((k) => ({ tx_type: 'transfer_out', sub_type: 'Disposal', from_loc: k, volume_m3: close(r0, k) }));
  assert.ok(Math.abs(close(run(out, null), '1')) > 0.1, 'shared again, the tank would not close empty');
  const r1 = run(out, r0.totals.fill_parts.map((p) => ({ loc: p.key, volume_m3: p.volume_m3 })));
  near(close(r1, '1'), 0); near(close(r1, '2'), 0); near(close(r1, '3'), 12); near(close(r1, 'hole'), 140);
  assert.deepEqual(r1.errors, []);
});
