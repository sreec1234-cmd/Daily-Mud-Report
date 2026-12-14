'use strict';
// Build 80: the well setup can be validated and approved from 80% configured (step 1 New well information always complete).
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { APPROVAL_MIN_COMPLETION } = require('../src/stage1/validation');
const Units = require('../src/services/units');

async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}
const WELL = {
  name: 'KW-0201', well_number: '201', rig_name: 'Rig 7', client_name: 'Kuwait Oil Company', contractor_name: 'Drill Co',
  field: 'Burgan', location: 'Block 3', country: 'Kuwait', well_type: 'Development', environment: 'Onshore',
  planned_spud_date: '2027-01-15', planned_td_m: Units.toCanonical(9800, 'depth', 'ft'), status: 'Planned', engineer_name: 'Sree',
};

// Makes every step pass its checks except the given ones, which keep `fail` of 4 mandatory checks failing.
function fake(db, failing) {
  const real = db._checkModule.bind(db);
  db._checkModule = (wellId, code) => {
    if (code === 'well') return real(wellId, code);
    const n = failing[code] || 0;
    return { hasData: true, checks: [0, 1, 2, 3].map((i) => ({ ok: i >= n, message: `${code} check ${i + 1}`, severity: 'error' })) };
  };
}

test('threshold is 80%', () => assert.equal(APPROVAL_MIN_COMPLETION, 80));

test('below 80% approval is blocked and the message says what is missing', async () => {
  const db = await adminDb();
  const id = db.saveWellMaster({ name: 'Incomplete' });
  const st = db.runWellValidation(id);
  assert.equal(st.ready, false);
  assert.ok(st.completion < 80);
  assert.ok(st.blocked_reasons.some((r) => /at least 80% is needed/.test(r)));
  assert.ok(st.blocked_reasons.some((r) => /New well information must be complete/.test(r)));
  assert.ok(st.open_items.find((m) => m.code === 'well').items.some((i) => /Rig name/.test(i)));
  assert.throws(() => db.approveWellSetup(id), /cannot be approved yet.*% complete.*Still missing: Step 1 New well information/s);
});

test('from 80% the setup can be approved with open items; later completion needs a new approval', async () => {
  const db = await adminDb();
  const id = db.saveWellMaster(WELL);
  // pits and pumps half done, solids 3 of 4: (9*100 + 50 + 50 + 75) / 12 = 89.6 -> 90%
  fake(db, { pits: 2, pumps: 2, solids: 1 });
  let st = db.runWellValidation(id);
  assert.equal(st.completion, 90);
  assert.equal(st.complete, false);
  assert.equal(st.ready, true);
  assert.equal(st.blocking_errors, 5);
  assert.deepEqual(st.open_items.map((m) => m.code), ['pits', 'pumps', 'solids']);
  const done = db.approveWellSetup(id, 'Spud first, finish rig equipment later');
  assert.equal(done.setup_status, 'Approved');
  assert.equal(done.approved_completion, 90);
  assert.match(done.detail, /approved at 90% configured.*5 items in 3 steps/);
  const audit = db._all("SELECT details FROM audit_log WHERE action = 'approve-setup' AND well_id = ?", [id]);
  assert.equal(JSON.parse(audit[0].details).completion, 90);
});

test('75% is blocked; 88% is allowed', async () => {
  const db = await adminDb();
  const id = db.saveWellMaster(WELL);
  // four steps at 25%: (8*100 + 4*25) / 12 = 75%
  fake(db, { pits: 3, pumps: 3, solids: 3, formations: 3 });
  assert.equal(db.runWellValidation(id).completion, 75);
  assert.throws(() => db.approveWellSetup(id), /75% complete; at least 80% is needed/);
  // pits 0%, pumps and solids 75%: (9*100 + 0 + 75 + 75) / 12 = 87.5 -> 88%
  fake(db, { pits: 4, pumps: 1, solids: 1 });
  assert.equal(db.runWellValidation(id).ready, true);
});

test('New well information must be complete even above 80%', async () => {
  const db = await adminDb();
  const id = db.saveWellMaster({ ...WELL, field: '', location: '' });
  fake(db, {});
  const st = db.runWellValidation(id);
  assert.ok(st.completion >= 80, String(st.completion));
  assert.equal(st.ready, false);
  assert.throws(() => db.approveWellSetup(id), /New well information must be complete.*Field is filled in/s);
});
