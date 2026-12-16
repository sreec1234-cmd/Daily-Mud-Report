'use strict';
// Build 85: the approved drilling programme and mud programme can be edited in place (Edit), keeping row ids,
// recording every change in the audit log and reopening the well setup for validation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { PERMS } = require('../src/stage1');

const IN = 25.4;
async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SA-0337 ST2', well_number: '337', rig_name: 'NDSC-18', client_name: 'KOC', contractor_name: 'DC', field: 'F', location: 'L', country: 'Kuwait', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3800, status: 'Planned', engineer_name: 'Eng' });
  return { db, wellId };
}
const idOf = (x) => (typeof x === 'object' ? x.id : x);

test('approved drilling programme: missing hole size, mud system and weight are filled in place', async () => {
  const { db, wellId } = await setup();
  const pid = idOf(db.createProgrammeRevision(wellId));
  db.saveProgrammeSections(pid, [
    { source: 'imported', phase_no: 1, hole_section: 'Section 1, Surface Casing', start_md_m: 0, td_md_m: 376, casing_size_mm: 18.625 * IN },
    { source: 'imported', phase_no: 2, hole_section: 'Section 2, Intermediate Casing', start_md_m: 376, td_md_m: 1756, casing_size_mm: 13.375 * IN },
    { source: 'imported', phase_no: 3, hole_section: '8-1/2" hole, 7" Liner', hole_size_mm: 8.5 * IN, start_md_m: 1756, td_md_m: 2976, casing_size_mm: 7 * IN, mud_system: 'OBM (70:30) BARITE', mud_weight_kgm3: 1580 },
  ]);
  db.approveProgramme(pid);
  // The report hole sections were copied from the programme before the correction.
  db.reportHoleSections(wellId);
  const before = db.getProgramme(pid);
  assert.equal(before.status, 'Approved');
  assert.throws(() => db.saveProgrammeSections(pid, before.rows), /cannot be edited/);

  const rows = before.rows.map((r) => ({ ...r }));
  rows[0] = { ...rows[0], hole_size_mm: 26 * IN, mud_system: 'Spud mud', mud_weight_kgm3: 1080 };
  rows[1] = { ...rows[1], hole_size_mm: 17.5 * IN, mud_system: 'KCl polymer', mud_weight_kgm3: 1200 };
  const res = db.editApprovedProgramme(pid, rows);
  assert.equal(res.changes, 2);

  const after = db.getProgramme(pid);
  assert.equal(after.status, 'Approved', 'stays approved');
  assert.equal(after.revision_no, before.revision_no, 'no new revision');
  assert.deepEqual(after.rows.map((r) => r.id), before.rows.map((r) => r.id), 'row ids kept');
  assert.equal(after.rows[0].mud_system, 'Spud mud');
  assert.equal(after.rows[1].hole_size_mm, 17.5 * IN);
  assert.equal(after.rows[0].source, 'edited');
  assert.equal(after.rows[2].source, 'imported', 'untouched row keeps its source');
  assert.ok(!after.issues.some((i) => /hole size is missing/.test(i.message)), 'hole size check now passes');

  const log = db.auditLog({ wellId, module: 'pddp' }).find((a) => a.action === 'edit-approved');
  assert.ok(log, 'audited');
  const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
  const c0 = d.changes.find((c) => c.row === 'Section 1, Surface Casing');
  assert.deepEqual(c0.changed.mud_system, [null, 'Spud mud']);

  // The report hole section copied earlier picks up the filled mud system.
  const secs = db.listSections(wellId);
  assert.equal(secs.find((s) => s.hole_size === 'Section 1, Surface Casing').mud_system, 'Spud mud');
  assert.equal(secs.find((s) => s.hole_size === '8-1/2" hole, 7" Liner').mud_system, 'OBM (70:30) BARITE');

  // Depth checks still apply (overlaps are refused).
  rows[1] = { ...rows[1], start_md_m: 300 };
  assert.throws(() => db.editApprovedProgramme(pid, rows), /overlaps/);
  // No change → nothing written.
  assert.equal(db.editApprovedProgramme(pid, after.rows).changes, 0);
});

test('a report hole section typed on the report is not overwritten', async () => {
  const { db, wellId } = await setup();
  const pid = idOf(db.createProgrammeRevision(wellId));
  db.saveProgrammeSections(pid, [{ source: 'manual', hole_section: '12-1/4"', hole_size_mm: 12.25 * IN, start_md_m: 0, td_md_m: 1000, mud_system: 'WBM' }]);
  db.approveProgramme(pid);
  db.reportHoleSections(wellId);
  const s = db.listSections(wellId)[0];
  db._run('UPDATE sections SET mud_system = ? WHERE id = ?', ['KCl/Glycol', s.id]);
  const rows = db.getProgramme(pid).rows.map((r) => ({ ...r, mud_system: 'OBM' }));
  db.editApprovedProgramme(pid, rows);
  assert.equal(db.listSections(wellId)[0].mud_system, 'KCl/Glycol');
});

test('approved mud programme: edit keeps interval ids and treatments, rows can be added and removed', async () => {
  const { db, wellId } = await setup();
  const mid = idOf(db.createMudProgrammeRevision(wellId));
  db.saveMudProgrammeIntervals(mid, [
    { source: 'manual', hole_section: '8-1/2" hole', mud_system: 'OBM 70/30', start_md_m: 1827, end_md_m: 2976, mw_min_kgm3: 1378, mw_max_kgm3: 1582, recommended_treatments: 'Lime; Emulsifier' },
    { source: 'manual', hole_section: '6-1/8" hole', mud_system: 'KCl/NaCl Polymer', start_md_m: 2976, end_md_m: 3729, mw_min_kgm3: 1054, mw_max_kgm3: 1102 },
  ]);
  db.approveMudProgramme(mid);
  const before = db.getMudProgramme(mid);
  const rows = before.rows.map((r) => ({ ...r }));
  rows[0].pv_min_mpas = 18; rows[0].pv_max_mpas = 26; rows[0].recommended_treatments = 'Lime; Emulsifier; Wetting agent';
  rows.splice(1, 1);
  rows.push({ hole_section: '6-1/8" hole (new)', mud_system: 'KCl/NaCl Polymer', start_md_m: 2976, end_md_m: 3729, mw_min_kgm3: 1054, mw_max_kgm3: 1120 });
  const res = db.editApprovedMudProgramme(mid, rows);
  assert.equal(res.changes, 3);
  const after = db.getMudProgramme(mid);
  assert.equal(after.status, 'Approved');
  assert.equal(after.rows[0].id, before.rows[0].id, 'interval id kept for reports');
  assert.equal(after.rows[0].pv_max_mpas, 26);
  assert.equal(after.rows[0].treatments.filter((t) => t.kind === 'Recommended').length, 3);
  assert.equal(after.rows.length, 2);
  assert.equal(after.rows[1].source, 'manual');
  rows[0].mw_min_kgm3 = 2000;
  assert.throws(() => db.editApprovedMudProgramme(mid, rows), /minimum is above maximum/);
  assert.throws(() => db.editApprovedMudProgramme(mid, []), /cannot be left empty/);
});

test('only an approved revision is edited this way; engineers may edit, viewers may not', async () => {
  const { db, wellId } = await setup();
  const mid = idOf(db.createMudProgrammeRevision(wellId));
  db.saveMudProgrammeIntervals(mid, [{ source: 'manual', hole_section: 'A', mud_system: 'WBM', start_md_m: 0, end_md_m: 100 }]);
  assert.throws(() => db.editApprovedMudProgramme(mid, [{ source: 'manual', hole_section: 'B' }]), /Only the approved revision/);
  assert.equal(PERMS.editApprovedMudProgramme, 'edit');
  assert.equal(PERMS.editApprovedProgramme, 'edit');
});

test('editing an approved programme sends an approved well setup back to validation', async () => {
  const { db, wellId } = await setup();
  const pid = idOf(db.createProgrammeRevision(wellId));
  db.saveProgrammeSections(pid, [{ source: 'manual', hole_section: '12-1/4"', hole_size_mm: 12.25 * IN, start_md_m: 0, td_md_m: 1000 }]);
  db.approveProgramme(pid);
  db._run("UPDATE wells SET setup_status = 'Approved' WHERE id = ?", [wellId]);
  db.editApprovedProgramme(pid, db.getProgramme(pid).rows.map((r) => ({ ...r, mud_weight_kgm3: 1200 })));
  assert.equal(db._get('SELECT setup_status FROM wells WHERE id = ?', [wellId]).setup_status, 'Validation Required');
});
