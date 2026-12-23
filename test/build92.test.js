'use strict';
// Build 92: the mud the well takes is shared over the tanks of the Active or the Reserve system by the program; the
// part of a mix put into the hole (+ Hole) is used first, also on a day with no volume to mix. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { shareFill } = require('../src/stage2/reportfluids');
const MIX = require('../src/stage2/mixing');

const IN = 25.4;
const near = (a, b, tol = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const by = (r) => Object.fromEntries(r.parts.map((p) => [p.key, p.volume_m3]));
const at = (v) => (l) => v[l.key];
const L = (res, k) => res.locations.find((l) => l.key === String(k)).closing_m3;

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-92', planned_td_m: 3000, status: 'Planned' });
  const pit = (code, type, v) => db.savePit(wellId, { pit_code: code, name: code, pit_type: type, shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: v });
  const a1 = pit('A1', 'Active', 10); const a2 = pit('A2', 'Active', 30); const r1 = pit('R1', 'Reserve', 25);
  const id = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const casing = [{ description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.835 * IN, top_md_m: 0, shoe_md_m: 1000 }];
  db.saveReportS2(id, { md_m: 1200, casing, openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 } });
  const lost = (v) => ({ tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: v });
  db.saveReportFluids(id, { tx: [], fill_loc: 'sys:active' });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  db.saveReportS2(r2, { md_m: 1200, casing, openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1000, end_md_m: 1200 } });
  return { db, wellId, a1, a2, r1, id: r2, lost };
}
const mix = (x) => ({ id: 'm1', name: 'Active mix', system: 'active', target_m3: null, water_m3: null, base_m3: null, transfers: [], ...x });
const hole = (v) => ({ to: 'hole', volume_m3: v, auto: true, via: 'active' });

test('sharing: by what each tank holds, the mix first, never more than there is, back into the room left', () => {
  const P = [{ key: 'a', capacity_m3: 40 }, { key: 'b', capacity_m3: 40 }];
  assert.deepEqual(by(shareFill(8, P, at({ a: 10, b: 30 }))), { a: 2, b: 6 });
  assert.deepEqual(by(shareFill(8, P, at({ a: 14, b: 30 }), new Map([['a', 4]]))), { a: 5, b: 3 });
  assert.deepEqual(by(shareFill(3, P, at({ a: 14, b: 30 }), new Map([['a', 4]]))), { a: 3 });
  const s = shareFill(50, P, at({ a: 10, b: 30 })); assert.deepEqual(by(s), { a: 10, b: 30 }); near(s.short_m3, 10);
  assert.deepEqual(by(shareFill(-20, P, at({ a: 10, b: 30 }))), { a: -15, b: -5 });
  assert.deepEqual(by(shareFill(-60, P, at({ a: 10, b: 30 }))), { a: -15, b: -45 }, 'does not fit: by volume, the capacity check tells');
  assert.deepEqual(shareFill(0, P, at({ a: 10, b: 30 })), { parts: [], short_m3: 0 });
});

test('the well takes mud: nothing to type, the balance closes, saved as shared by the program and shared again when the day changes', async () => {
  const { db, a1, a2, r1, id, lost } = await setup();
  const v = db.validateReportFluids(id, { tx: [lost(8)], fill_dist: [] });
  assert.equal(v.fill_loc, 'sys:active'); assert.equal(v.errors.length, 0, JSON.stringify(v.errors)); assert.ok(v.balance.ok);
  near(L(v, a1), 8); near(L(v, a2), 24); near(L(v, r1), 25);
  db.saveReportFluids(id, { tx: [lost(8)], fill_loc: 'sys:active', fill_dist: [] }, { strict: true });
  assert.deepEqual(db.getReportFluids(id).fill_dist, []);
  const w = db.validateReportFluids(id, { ...db.getReportFluids(id), tx: [lost(4)] });
  near(L(w, a1), 9); near(L(w, a2), 27); assert.equal(w.errors.length, 0);
  // The other system, and more than a system holds: one clear message, no tank below empty.
  const r = db.validateReportFluids(id, { tx: [lost(8)], fill_loc: 'sys:reserve', fill_dist: [] }); near(L(r, r1), 17); near(L(r, a1), 10);
  const s = db.validateReportFluids(id, { tx: [lost(30)], fill_loc: 'sys:reserve', fill_dist: [] });
  near(L(s, r1), 0); near(s.totals.fill_short_m3, 5); assert.equal(s.errors.length, 1); assert.match(s.errors[0].message, /takes 30 m³ today, but the tanks hold 5 m³ less/);
});

test('losses of the system and equalized tanks: the share for the hole does not move, the tanks still level', async () => {
  const { db, a1, a2, id, lost } = await setup();
  const sys = { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: 'sys:active', volume_m3: 4 };
  const v = db.validateReportFluids(id, { tx: [lost(8), sys], fill_loc: 'sys:active', fill_dist: [] });
  near(L(v, a1), 7); near(L(v, a2), 21); assert.equal(v.errors.length, 0);
  const e = db.validateReportFluids(id, { tx: [lost(8)], fill_loc: 'sys:active', fill_dist: [], equal: { add: [{ id: 'e1', name: 'A1/A2', pits: [a1, a2] }], remove: [] } });
  near(L(e, a1), 16); near(L(e, a2), 16); assert.ok(e.balance.ok);
});

test('+ Hole with no volume to mix: accepted, the whole hole volume comes from the tanks', async () => {
  const { db, a1, a2, id, lost } = await setup();
  const mixes = [mix({ transfers: [hole(8)] })];
  const iv = db.validateReportInventory(id, [], { mixes, fillLoc: 'sys:active' });
  assert.equal(iv.errors.length, 0, JSON.stringify(iv.errors));
  assert.deepEqual([iv.mixes[0].hole_row_m3, iv.mixes[0].to_hole_m3, iv.mixes[0].hole_from_tanks_m3], [8, 0, 8]);
  const v = db.validateReportFluids(id, { tx: [lost(8)], mixes, fill_loc: 'sys:active', fill_dist: [] }, { inventoryTx: [] });
  near(L(v, a1), 8); near(L(v, a2), 24); assert.ok(v.balance.ok);
});

test('+ Hole with less mixed than the hole takes: tanks get what is typed, the mix is used first, the rest from the tanks', async () => {
  const { db, a1, a2, id, lost } = await setup();
  const mixes = [mix({ target_m3: 5, water_m3: 5, transfers: [{ to: a2, volume_m3: 2 }, hole(8)] })];
  const iv = db.validateReportInventory(id, [], { mixes, fillLoc: 'sys:active' });
  assert.equal(iv.errors.length, 0, JSON.stringify(iv.errors)); assert.equal(iv.mixes[0].balanced, true);
  near(iv.mixes[0].to_hole_m3, 3); near(iv.mixes[0].to_tanks_m3, 2); near(iv.mixes[0].hole_from_tanks_m3, 5);
  const v = db.validateReportFluids(id, { tx: [lost(8)], mixes, fill_loc: 'sys:active', fill_dist: [] }, { inventoryTx: [] });
  // 3 of the mix, then 5 from A1 (10) and A2 (30 + 2).
  near(L(v, a1), 10 - 5 * 10 / 42); near(L(v, a2), 32 - 5 * 32 / 42);
  assert.equal(v.errors.length, 0); assert.ok(v.balance.ok); near(v.totals.closing_m3, v.totals.opening_m3 + 5 - 8);
  // Tanks given more than was mixed is still an error.
  const bad = db.validateReportInventory(id, [], { mixes: [mix({ target_m3: 5, water_m3: 5, transfers: [{ to: a2, volume_m3: 7 }] })], fillLoc: 'sys:active' });
  assert.match(bad.errors.map((e) => e.message).join(), /2 m³ more than the 5 m³ mixed/);
});

test('a hole row rounded to a whole unit is not mud from the tanks', () => {
  const m = MIX.cleanMixes([mix({ mixed_m3: 10, transfers: [{ to: 5, volume_m3: 4 }, { ...hole(6.05), via: 5 }] })])[0];
  assert.deepEqual(MIX.mixHoleSplit(m), { row: 6.05, from_mix: 6.05, from_tanks: 0 });
});

test('a report saved with the volume of each tank keeps it', async () => {
  const { db, a1, a2, id, lost } = await setup();
  const d = [{ loc: String(a1), volume_m3: 7 }, { loc: String(a2), volume_m3: 1 }];
  db.saveReportFluids(id, { tx: [lost(8)], fill_loc: 'sys:active', fill_dist: d });
  const g = db.getReportFluids(id); assert.deepEqual(g.fill_dist, d); near(L(g.check, a1), 3); near(L(g.check, a2), 29); assert.equal(g.check.totals.fill_auto, false);
});
