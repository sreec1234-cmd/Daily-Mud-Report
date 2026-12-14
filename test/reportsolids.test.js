'use strict';
// Mud cleaner screens in the well configuration and daily report 12.0 solids control equipment. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

const IN = 25.4;
const PPG = 119.826427;
const GAL = 0.003785411784;

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-S', well_number: '4', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const sh1 = db.saveShaker(wellId, { shaker_code: 'SHK-1', name: 'Shaker 1', manufacturer: 'Syn', model: 'S-4', number_of_screens: 4, rated_capacity_m3min: 500 * GAL, screens: [{ mesh: '120' }, { mesh: '120' }, { mesh: '80' }, { mesh: '80' }] });
  const sh2 = db.saveShaker(wellId, { shaker_code: 'SHK-2', name: 'Shaker 2', number_of_screens: 4, rated_capacity_m3min: 500 * GAL, screens: [{ mesh: '140' }] });
  const mc = db.saveSolidsEquipment(wellId, { category: 'Mud Cleaner', name: 'Mud cleaner 1', number_of_screens: 2, screen_type: 'Flat', screens: [{ mesh: '200', api_number: 'API 200' }, { mesh: '170' }] });
  const cf = db.saveSolidsEquipment(wellId, { category: 'Centrifuge', name: 'HS centrifuge' });
  const dg = db.saveSolidsEquipment(wellId, { category: 'Degasser', name: 'Vacuum degasser' });
  return { db, wellId, sh1, sh2, mc, cf, dg };
}

test('a mud cleaner keeps its screens like a shaker; other equipment has none', async () => {
  const { db, wellId, mc } = await setup();
  const list = db.listSolids(wellId);
  const m = list.equipment.find((e) => e.id === mc);
  assert.equal(m.number_of_screens, 2);
  assert.deepEqual(m.screens.map((s) => [s.position, s.mesh, s.api_number, s.screen_type]), [[1, '200', 'API 200', 'Flat'], [2, '170', null, 'Flat']]);
  assert.deepEqual(list.equipment.find((e) => e.category === 'Centrifuge').screens, []);
  assert.throws(() => db.saveSolidsEquipment(wellId, { category: 'Mud Cleaner', name: 'MC2', number_of_screens: 1, screens: [{ mesh: '200' }, { mesh: '170' }] }), /More screens/);
  assert.throws(() => db.saveSolidsEquipment(wellId, { category: 'Mud Cleaner', name: 'MC2', number_of_screens: 20 }), /0 to 12/);
  const copy = db.duplicateSolidsEquipment(mc);
  assert.equal(db.listSolids(wellId).equipment.find((e) => e.id === copy).screens.length, 2, 'duplicate copies the screens');
  // Screens are dropped if the category is not a mud cleaner.
  const e = db.listSolids(wellId).equipment.find((x) => x.id === copy);
  db.saveSolidsEquipment(wellId, { ...e, category: 'Desander', row_version: e.row_version });
  const d = db.listSolids(wellId).equipment.find((x) => x.id === copy);
  assert.equal(d.number_of_screens, null); assert.deepEqual(d.screens, []);
});

test('12.0 lists the configured equipment with its screens; the report keeps what was entered', async () => {
  const { db, wellId, sh1, mc, cf, dg } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const g = db.getReportSolids(r1);
  assert.equal(g.saved, false);
  assert.deepEqual(g.shakers.map((s) => s.code), ['SHK-1', 'SHK-2']);
  assert.deepEqual(g.shakers[0].screens.map((s) => s.mesh), ['120', '120', '80', '80']);
  assert.deepEqual(g.equipment.map((e) => e.category).sort(), ['Centrifuge', 'Degasser', 'Mud Cleaner']);
  assert.deepEqual(g.equipment.find((e) => e.equip_id === mc).screens.map((s) => s.mesh), ['200', '170']);

  db.saveReportSolids(r1, {
    shakers: [{ shaker_id: sh1, hours: 24, ooc_pct: 6.5, screens: [{ mesh: '140' }, { mesh: '140' }, { mesh: '120' }, { mesh: '120' }] }],
    equipment: [{ equip_id: cf, hours: 12, uf_kgm3: 15.2 * PPG, of_kgm3: 9.8 * PPG }, { equip_id: dg, hours: 2, uf_kgm3: 11, of_kgm3: 10 }],
  });
  const s = db.getReportSolids(r1);
  assert.equal(s.saved, true);
  assert.deepEqual(s.shakers[0].screens.map((x) => x.mesh), ['140', '140', '120', '120']);
  const c = s.equipment.find((e) => e.equip_id === cf);
  assert.equal(c.hours, 12);
  assert.ok(Math.abs(s.check.equipment[s.equipment.indexOf(c)].delta_kgm3 - 5.4 * PPG) < 1e-9, 'underflow − overflow');
  assert.equal(s.equipment.find((e) => e.equip_id === dg).uf_kgm3, null, 'no densities for a degasser');
  assert.equal(s.check.totals.shakers_running, 1); assert.equal(s.check.totals.shaker_hours, 24);

  // The next report starts with the screens of this one and no hours.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-06' });
  const n = db.getReportSolids(r2);
  assert.deepEqual(n.shakers[0].screens.map((x) => x.mesh), ['140', '140', '120', '120']);
  assert.equal(n.shakers[0].hours, null); assert.equal(n.prev_report_no, 1);

  // Equipment added to the configuration afterwards: the saved report says so; refreshing takes it in.
  db.saveSolidsEquipment(wellId, { category: 'Desilter', name: 'Desilter 1' });
  assert.equal(db.getReportSolids(r1).config_changed, true);
  assert.equal(db.getReportSolids(r1, { fromConfig: true }).equipment.length, 4);
  db.saveReportSolids(r1, { fromConfig: true, shakers: [{ shaker_id: sh1, hours: 24 }], equipment: [] });
  assert.equal(db.getReportSolids(r1).config_changed, false);
});

test('checks: hours, oil on cuttings, densities, status and shaker load', async () => {
  const { db, wellId, sh1, sh2, cf } = await setup();
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const v = db.validateReportSolids(r1, { shakers: [{ shaker_id: sh1, hours: 25, ooc_pct: 120 }], equipment: [{ equip_id: cf, hours: 5, uf_kgm3: 1100, of_kgm3: 1500 }] });
  assert.ok(v.errors.some((e) => /0 to 24/.test(e.message)));
  assert.ok(v.errors.some((e) => /0 to 100 %/.test(e.message)));
  assert.ok(v.warnings.some((w) => /underflow is lighter/.test(w.message)));
  assert.throws(() => db.saveReportSolids(r1, { shakers: [{ shaker_id: sh1, hours: 25 }] }, { strict: true }), /12\.0 Solids control equipment/);
  // 700 gpm over one 500 gpm shaker: warned; over two: fine (70 %).
  const one = db.validateReportSolids(r1, { shakers: [{ shaker_id: sh1, hours: 24 }] }, { flowM3min: 700 * GAL });
  assert.ok(one.warnings.some((w) => /above the rated capacity/.test(w.message)));
  const two = db.validateReportSolids(r1, { shakers: [{ shaker_id: sh1, hours: 24 }, { shaker_id: sh2, hours: 24 }] }, { flowM3min: 700 * GAL });
  assert.ok(!two.warnings.some((w) => /rated capacity/.test(w.message)));
  assert.ok(Math.abs(two.totals.load - 0.7) < 1e-9);
  db._run("UPDATE shale_shakers SET status = 'Out of service' WHERE id = ?", [sh2]);
  assert.ok(db.validateReportSolids(r1, { fromConfig: true, shakers: [{ shaker_id: sh2, hours: 3 }] }).warnings.some((w) => /Out of service/.test(w.message)));
});
