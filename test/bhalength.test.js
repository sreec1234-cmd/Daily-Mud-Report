'use strict';
// 5.0 BHA: the component marked To surface takes the string to surface; only the components below it count, the
// ones listed above it are not in the hole. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const BHA = require('../src/services/bha');
const { evaluate } = require('../src/stage2/report2');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const comps = () => [
  { component_type: 'Bit', description: 'Bit', length_m: 0.3, quantity: 1, weight_kgm: 100 },
  { component_type: 'Drill collar', description: 'DC', length_m: 90, weight_kgm: 200 },
  { component_type: 'HWDP', description: 'HWDP', length_m: 90, weight_kgm: 70 },
  { component_type: 'Drill pipe', description: 'DP 5', length_m: 900, weight_kgm: 30, fill_to_surface: true },
  { component_type: 'Drill pipe', description: 'DP 5 spare', length_m: 900, weight_kgm: 30 },
];

test('only the components below To surface count; the ones above are not in the hole', () => {
  const s = BHA.stringDepths(comps(), 500);
  near(s.total_length_m, 500); near(s.below_fill_m, 180.3); near(s.fill_length_m, 500 - 180.3);
  near(s.bha_length_m, 180.3); assert.equal(s.bha_count, 3); assert.equal(s.above_count, 1);
  const top = s.rows[4];
  assert.equal(top.above_surface, true); assert.equal(top.total_length_m, 0); near(top.top_md_m, 0);
  near(s.top_md_m, 0);
  near(s.air_weight_kg, 0.3 * 100 + 90 * 200 + 90 * 70 + (500 - 180.3) * 30);
});

test('the 5.0 check: in the well depth unit, with what to do', () => {
  const p = { md_m: 551.688, bit_depth_m: 551.688, casing: [], openhole: {}, bit: {}, time: [] };
  // Nothing marked To surface: the whole tally is longer than the bit depth.
  const c0 = comps().map((c) => ({ ...c, fill_to_surface: false }));
  const r0 = evaluate(p, { bha: { components: c0, status: 'Approved', name: 'B', check: { issues: [] } }, depthFt: true });
  const w0 = r0.warnings.find((w) => /add up to/.test(w.message));
  assert.ok(w0 && /Tick "To surface"/.test(w0.message) && / ft/.test(w0.message), JSON.stringify(r0.warnings));
  // Marked: no warning while the components below it fit.
  const r1 = evaluate(p, { bha: { components: comps(), status: 'Approved', name: 'B', check: { issues: [] } } });
  assert.ok(!r1.warnings.some((w) => /add up to/.test(w.message)), JSON.stringify(r1.warnings));
  // Marked, but the components below it are longer than the bit depth.
  const r2 = evaluate({ ...p, bit_depth_m: 100 }, { bha: { components: comps(), status: 'Approved', name: 'B', check: { issues: [] } } });
  assert.ok(r2.warnings.some((w) => /components below "DP 5" \(marked To surface\) add up to 180\.3 m, more than the bit depth of 100\.0 m/.test(w.message)), JSON.stringify(r2.warnings));
});

test('build 71: no quantity; a saved quantity becomes part of the length of the row', async () => {
  const { MudDatabase } = require('../src/db');
  const { V34_SQL } = require('../src/stage2/drillstring');
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-Q', well_number: '1', rig_name: 'R', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  // A tally import with joints: the joints × joint length is the row.
  const id = db.saveBha({ well_id: wellId, name: 'B', components: [{ description: 'Bit', component_type: 'Bit', od_mm: 311, length_m: 0.3 }, { description: '8" drill collar', component_type: 'Drill collar', od_mm: 203, length_m: 9.4, quantity: 6 }] });
  const b = db.getBha(id);
  near(b.components[1].length_m, 56.4, 1e-9); assert.equal(b.components[1].quantity, 1);
  // Rows saved before build 71: a joint length × joints is multiplied out; a total length typed with a quantity is kept.
  db._run('UPDATE bha_components SET quantity = 15, length_m = ? WHERE bha_id = ? AND seq = 2', [98 * 0.3048, id]);
  db._run("INSERT INTO bha_components(bha_id, seq, component_type, description, od_mm, length_m, quantity) VALUES (?, 3, 'HWDP', 'HWDP', 127, 9.45, 10)", [id]);
  db.db.exec(V34_SQL);
  const c = db._all('SELECT length_m, quantity FROM bha_components WHERE bha_id = ? ORDER BY seq', [id]);
  near(c[1].length_m, 98 * 0.3048, 1e-9); near(c[2].length_m, 94.5, 1e-9);
  assert.ok(c.every((x) => x.quantity === 1));
});
