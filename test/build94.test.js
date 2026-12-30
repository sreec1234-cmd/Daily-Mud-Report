'use strict';
// Build 94: the volume balance leaves no difference from one report to the next. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { shareFill } = require('../src/stage2/reportfluids');

const BBL = 0.158987294928; const IN = 25.4;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
const close = (c, k) => c.locations.find((l) => l.key === String(k)).closing_m3;
const opens = (c, k) => c.locations.find((l) => l.key === String(k)).opening_m3;
const check = (c, k) => c.balance.checks.find((x) => x.key === k);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-94', well_number: '94', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore' });
  const pit = (code, type, v) => db.savePit(wellId, { pit_code: code, name: code, pit_type: type, shape: 'Rectangular', length_m: 8, width_m: 2.5, height_m: 2.5, initial_volume_m3: v });
  const a = pit('A1', 'Active', 249.56 * BBL); const b = pit('R1', 'Reserve', 5);
  const rep = (n) => db.saveReport({ well_id: wellId, report_no: n, report_date: `2027-02-0${n}` });
  return { db, wellId, a, b, rep };
}

test('a tank emptied to 0 on screen opens at 0 on every later report, and the check of its movements passes', async () => {
  const { db, wellId, a, b, rep } = await setup();
  db.saveWellDecimals(wellId, { volume: 0 });
  const r1 = rep(1); const r2 = rep(2); const r3 = rep(3);
  const tol = db._volumeTol(wellId); assert.ok(tol > 0.07, `tolerance ${tol}: 0 decimals in bbl`);
  const s = db.saveReportFluids(r1, { tx: [{ tx_type: 'transfer', from_loc: String(a), to_loc: String(b), volume_m3: 250 * BBL }] });
  near(close(s, a), 0); near(close(s, b), 5 + 249.56 * BBL);
  const c1 = db.getReportFluids(r1).check; assert.equal(check(c1, 'locations').ok, true); assert.equal(c1.balance.ok, true);
  for (const r of [r2, r3]) {
    const c = db.getReportFluids(r).check;
    near(opens(c, a), 0); near(opens(c, b), 5 + 249.56 * BBL);
    assert.equal(check(c, 'opening').ok, true);
    db.saveReportFluids(r, { tx: [] });
  }
  const L = db.fluidTankLedger(wellId, a); near(L.closing_m3, 0);
  near(db.fluidTankLedger(wellId, b).closing_m3, 5 + 249.56 * BBL);
});

test('a report changed after it was saved: the next one says so, and updating it makes start = end of the day before', async () => {
  const { db, a, rep } = await setup();
  const geo = (md) => ({ md_m: md, casing: [{ description: '13-3/8"', od_mm: 13.375 * IN, id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 50 }], openhole: { hole_size_mm: 12.25 * IN, start_md_m: 50, end_md_m: md } });
  const r1 = rep(1); const r2 = rep(2); const r3 = rep(3);
  db.saveReportS2(r1, geo(100)); db.saveReportFluids(r1, { tx: [], fill_loc: String(a) });
  db.saveReportS2(r2, geo(150)); db.saveReportFluids(r2, { tx: [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: String(a), volume_m3: 1 }], fill_loc: String(a) });
  assert.equal(check(db.getReportFluids(r3).check, 'opening').ok, true);
  db.saveReportS2(r2, geo(170));
  const c = db.getReportFluids(r3).check; const o = check(c, 'opening');
  assert.equal(o.ok, false); assert.equal(c.balance.ok, false); assert.equal(o.report_no, 2);
  assert.deepEqual(o.items.map((i) => i.key).sort(), [String(a), 'hole'].sort());
  assert.equal(db.fluidCarryCheck(r3).length, 1);
  const before = db._all('SELECT tx_type, from_loc, volume_m3, entered_at, entered_by FROM report_fluid_tx WHERE report_id = ?', [r2]);
  assert.deepEqual(db.fluidCarryUpdate(r3).map((d) => d.report_no), [2]);
  assert.deepEqual(db._all('SELECT tx_type, from_loc, volume_m3, entered_at, entered_by FROM report_fluid_tx WHERE report_id = ?', [r2]), before);
  const d = db.getReportFluids(r3).check; const p = db.getReportFluids(r2).check;
  assert.equal(check(d, 'opening').ok, true); assert.equal(db.fluidCarryCheck(r3).length, 0);
  near(opens(d, a), close(p, a)); near(opens(d, 'hole'), close(p, 'hole'));
});

test('mud for the hole: never more from the tank of the mix than it still holds; the rest by what the others hold', () => {
  const pits = ['1', '2', '3'].map((key) => ({ key, capacity_m3: 40 })); const v = { 1: 4, 2: 30, 3: 10 };
  const s = shareFill(24, pits, (l) => v[l.key], new Map([['1', 90]]));
  const got = Object.fromEntries(s.parts.map((p) => [p.key, p.volume_m3]));
  near(got[1], 4); near(got[2], 15); near(got[3], 5); near(s.short_m3, 0);
});

test('equalized tanks strapped as one tank are part of the balance', async () => {
  const { db, wellId, a, rep } = await setup();
  const a2 = db.savePit(wellId, { pit_code: 'A2', name: 'A2', pit_type: 'Active', shape: 'Rectangular', length_m: 8, width_m: 2.5, height_m: 2.5, initial_volume_m3: 10 });
  const r = rep(1);
  const c = db.validateReportFluids(r, { tx: [], equal: { add: [{ id: 'e1', name: 'A1/A2', pits: [a, a2] }], remove: [] }, measured: { [a]: 40 } });
  const m = check(c, 'measured'); assert.equal(m.ok, false); near(m.items[0].diff_m3, 40 - 10 - 249.56 * BBL);
});

test('mud for the hole shared again when a loss of the system leaves the tank of the mix short', async () => {
  const { db, wellId, a, rep } = await setup();
  const a2 = db.savePit(wellId, { pit_code: 'A2', name: 'A2', pit_type: 'Active', shape: 'Rectangular', length_m: 8, width_m: 2.5, height_m: 2.5, initial_volume_m3: 40 });
  const geo = (md) => ({ md_m: md, casing: [{ description: '13-3/8"', id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 50 }], openhole: { hole_size_mm: 12.25 * IN, start_md_m: 50, end_md_m: md } });
  const r1 = rep(1); const r2 = rep(2);
  db.saveReportS2(r1, geo(100)); db.saveReportFluids(r1, { tx: [] });
  // 20 m³ for the hole or so; nearly all of A1 is dumped as a loss of the Active system.
  const v = 249.56 * BBL - 1;
  const c = db.validateReportFluids(r2, { tx: [{ tx_type: 'loss', sub_type: 'Dumped', from_loc: 'sys:active', volume_m3: v, dist: [{ from_loc: String(a), volume_m3: v }] }], fill_loc: 'sys:active' }, { geometry: geo(300) });
  assert.ok(c.totals.hole_fill_m3 > 10); assert.deepEqual(c.errors, []);
  assert.ok(close(c, a) >= 0 && close(c, a2) >= 0); assert.equal(c.balance.ok, true);
});
