'use strict';
// Tubular database (casing ratings, drill pipe, HWDP, drill collars) and the downhole tools library in the Casing
// Master and the Drill String Master.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const T = require('../src/stage2/tubulars');
const { CASING, DRILL_PIPE, HWDP, DRILL_COLLARS } = require('../src/stage2/tubulars-data');

const IN = 25.4; const PPF = 1.4881639435695537; const BBLFT = 0.158987294928 / 0.3048; const PSI = 6.894757293;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}

test('fractions of an inch for descriptions', () => {
  assert.equal(T.frac(9.625), '9-5/8'); assert.equal(T.frac(2.8125), '2-13/16'); assert.equal(T.frac(5), '5'); assert.equal(T.frac(2.8), '2.8');
  assert.deepEqual(T.odText('2 3/8'), { label: '2-3/8', inch: 2.375 });
});

test('a new database has the tubular database and the downhole tools loaded', async () => {
  const db = await adminDb();
  const pipe = db.listDrillStringMaster({ category: 'Tubular' });
  assert.equal(pipe.length, DRILL_PIPE.length + HWDP.length + DRILL_COLLARS.length);
  const tools = db.listDrillStringMaster({ category: 'Downhole tool' });
  assert.equal(tools.length, T.toolRows().length);
  assert.ok(tools.every((t) => t.source === T.TOOLS_SOURCE && /vendor/.test(t.notes)));
  assert.equal(db.listDrillStringMaster().length, pipe.length + tools.length);

  const dp = db.listDrillStringMaster({ search: '5" Drill pipe 19.5' })[0];
  assert.equal(dp.component_type, 'Drill pipe');
  near(dp.od_mm, 5 * IN); near(dp.id_mm, 4.276 * IN); near(dp.weight_kgm, 19.5 * PPF);
  near(dp.capacity_m3m, 0.01776 * BBLFT); near(dp.displacement_m3m, 0.00652 * BBLFT);
  const dc = db.listDrillStringMaster({ search: '8" Drill collar' })[0];
  assert.equal(dc.component_type, 'Drill collar'); near(dc.weight_kgm, 149.8 * PPF);
  const hw = db.listDrillStringMaster({ search: 'HWDP 49.3' })[0];
  assert.equal(hw.component_type, 'HWDP'); near(hw.id_mm, 3 * IN);
  const motor = db.listDrillStringMaster({ search: '6-3/4" Mud motor' })[0];
  assert.equal(motor.component_type, 'Motor'); assert.equal(motor.category, 'Downhole tool');
  near(motor.weight_kgm, (Math.PI / 4) * ((6.75 * 0.0254) ** 2 - (2.8125 * 0.0254) ** 2) * 7850);

  const graded = db.listCasingMaster({ search: '9-5/8" 47' }).filter((c) => c.source === T.TUBULAR_SOURCE);
  assert.ok(graded.length >= 3);
  const n80 = graded.find((c) => c.grade === 'N-80');
  const src = CASING.find((x) => x[0] === 9.625 && x[1] === 47 && x[2] === 'N-80');
  near(n80.collapse_kpa, src[3] * PSI); near(n80.id_mm, src[8] * IN); near(n80.drift_mm, src[9] * IN);
  const joint = JSON.parse(n80.joint_json);
  assert.ok(Object.keys(joint.joint_strength_kn).length >= 1);
  near(n80.capacity_m3m, (Math.PI / 4) * (src[8] * 0.0254) ** 2);
});

test('loading again adds nothing and keeps what a row already has', async () => {
  const db = await adminDb();
  const dp = db.listDrillStringMaster({ search: '5" Drill pipe 19.5' })[0];
  db.saveDrillStringMaster({ ...dp, connection: 'NC50', tj_od_mm: 168.3, notes: 'Our string' });
  assert.deepEqual(db.loadDownholeTools(), { added: 0, filled: 0 });
  const r = db.loadTubularDatabase();
  assert.equal(r.pipe_added, 0); assert.equal(r.casing_added, 0);
  const after = db.listDrillStringMaster({ search: '5" Drill pipe 19.5' })[0];
  assert.equal(after.connection, 'NC50'); assert.equal(after.notes, 'Our string'); assert.equal(after.source, T.TUBULAR_SOURCE);
  // A tool taken out comes back with the load.
  const id = db.listDrillStringMaster({ search: '8" Shock sub' })[0].id;
  db._run('DELETE FROM drillstring_master WHERE id = ?', [id]);
  assert.equal(db.loadDownholeTools().added, 1);
  // A component typed in gets its capacity and displacement from its OD and ID, and a category from its type.
  db.saveDrillStringMaster({ description: 'Test HWDP 4"', component_type: 'HWDP', od_mm: 4 * IN, id_mm: 2.5625 * IN });
  const own = db.listDrillStringMaster({ search: 'Test HWDP' })[0];
  assert.equal(own.category, 'Tubular'); near(own.capacity_m3m, (Math.PI / 4) * (2.5625 * 0.0254) ** 2);
});
