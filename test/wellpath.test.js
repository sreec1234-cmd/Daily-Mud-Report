'use strict';
// Report header hole sections (from the drilling programme, sidetracks) and the actual survey against the plan.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const { pointAt, compare, inchLabel } = require('../src/stage2/wellpath');
const { minimumCurvature } = require('../src/services/calc');

const near = (a, b, tol = 1e-6) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const FT = 0.3048;
const plan = (rows) => { const { stations } = minimumCurvature(rows); return rows.map((r, i) => ({ ...r, ...stations[i] })); };

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-2', well_number: '2', rig_name: 'Rig S', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  return { db, wellId };
}
async function book(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Survey');
  rows.forEach((r) => ws.addRow(r));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function importFile(db, module, wellId, name, bytes) {
  const s = await db.importStart(module, wellId, { name, bytes });
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, options: {} };
  db.importPreview(s.token, opts);
  return db.importCommit(s.token, { ...opts, mode: 'valid' });
}

test('casing sizes are written in inches and eighths', () => {
  assert.equal(inchLabel(9.625 * 25.4), '9-5/8"');
  assert.equal(inchLabel(13.375 * 25.4), '13-3/8"');
  assert.equal(inchLabel(7 * 25.4), '7"');
  assert.equal(inchLabel(null), null);
});

test('a point between planned stations lies on the minimum-curvature arc', () => {
  const p = plan([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 1000, inc_deg: 0, azi_deg: 0 }, { md_m: 1600, inc_deg: 30, azi_deg: 60 }, { md_m: 2400, inc_deg: 45, azi_deg: 80 }]);
  const v = pointAt(p, 500);
  near(v.tvd_m, 500, 1e-9); near(v.n_m, 0, 1e-9);
  // At a station: the station itself.
  const s = pointAt(p, 1600);
  near(s.tvd_m, p[2].tvd_calc_m, 1e-9); near(s.inc_deg, 30, 1e-9); near(s.azi_deg, 60, 1e-9);
  // Inside a segment: adding the interpolated point as a station leaves the next station where it was.
  const m = pointAt(p, 1950);
  const again = plan([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 1000, inc_deg: 0, azi_deg: 0 }, { md_m: 1600, inc_deg: 30, azi_deg: 60 }, { md_m: 1950, inc_deg: m.inc_deg, azi_deg: m.azi_deg }, { md_m: 2400, inc_deg: 45, azi_deg: 80 }]);
  near(again[3].tvd_calc_m, m.tvd_m, 1e-6); near(again[3].northing_calc_m, m.n_m, 1e-6); near(again[3].easting_calc_m, m.e_m, 1e-6);
  near(again[4].tvd_calc_m, p[3].tvd_calc_m, 1e-6); near(again[4].easting_calc_m, p[3].easting_calc_m, 1e-6);
  assert.equal(pointAt(p, 2500), null, 'below the plan');
});

test('deviation: on plan is zero, a turn to the east is to the right of a northward plan', () => {
  const p = plan([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 500, inc_deg: 0, azi_deg: 0 }, { md_m: 1500, inc_deg: 30, azi_deg: 0 }]);
  const same = compare(p, plan([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 500, inc_deg: 0, azi_deg: 0 }, { md_m: 1000, inc_deg: pointAt(p, 1000).inc_deg, azi_deg: 0 }]), 5);
  near(same[2].d_3d_m, 0, 1e-6); assert.equal(same[2].out, false);
  const act = compare(p, plan([{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 500, inc_deg: 0, azi_deg: 0 }, { md_m: 1500, inc_deg: 30, azi_deg: 20 }]), 5);
  const r = act[2];
  assert.ok(r.d_right_m > 0, 'east of a northward plan is to the right');
  near(r.d_3d_m, Math.hypot(r.d_horiz_m, r.d_tvd_m), 1e-9);
  near(r.d_azi_deg, 20, 1e-9);
  assert.equal(r.out, r.d_3d_m > 5);
});

test('hole sections come from the drilling programme; a sidetrack can be added', async () => {
  const { db, wellId } = await setup();
  assert.deepEqual(db.reportHoleSections(wellId).sections, []);
  const pid = db.createProgrammeRevision(wellId);
  db.saveProgrammeSections(typeof pid === 'object' ? pid.id : pid, [
    { source: 'manual', hole_section: '17-1/2"', hole_size_mm: 17.5 * 25.4, start_md_m: 0, td_md_m: 500, casing_size_mm: 13.375 * 25.4, mud_system: 'WBM' },
    { source: 'manual', hole_section: '12-1/4"', hole_size_mm: 12.25 * 25.4, start_md_m: 500, td_md_m: 1800, casing_size_mm: 9.625 * 25.4, mud_system: 'OBM' },
  ]);
  const hs = db.reportHoleSections(wellId);
  assert.equal(hs.added, 2);
  assert.deepEqual(hs.sections.map((s) => [s.hole_size, s.casing_size, s.mud_system]), [['17-1/2"', '13-3/8"', 'WBM'], ['12-1/4"', '9-5/8"', 'OBM']]);
  const legacyFt = (db.getSettings().depth_unit || 'm') === 'ft';
  near(hs.sections[1].end_depth, legacyFt ? 1800 / FT : 1800, 1e-6);
  assert.equal(db.reportHoleSections(wellId).added, 0, 'added once');
  const st = db.addHoleSection(wellId, { name: '12-1/4" ST1', sidetrack: true, start_md_m: 1200, end_md_m: 1900, mud_system: 'OBM' });
  assert.ok(st);
  assert.throws(() => db.addHoleSection(wellId, { name: '12-1/4" st1' }), /already has a section/);
  assert.throws(() => db.addHoleSection(wellId, { name: 'X', start_md_m: 1000, end_md_m: 900 }), /below its start/);
  assert.equal(db.listSections(wellId).length, 3);
  const r = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05', section_id: st });
  assert.equal(db.getReport(r).section_id, st);
});

test('actual survey import, replace by MD, deviation from the planned survey and undo', async () => {
  const { db, wellId } = await setup();
  const sid = db.createSurveyRevision(wellId);
  db.saveSurveyStations(typeof sid === 'object' ? sid.id : sid, [
    { md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 1000, inc_deg: 0, azi_deg: 0 }, { md_m: 2000, inc_deg: 40, azi_deg: 90 },
  ]);
  assert.equal(db.actualSurvey(wellId).summary.stations, 0);
  const res = await importFile(db, 'survey_actual', wellId, 'mwd.xlsx', await book([
    ['MD (m)', 'Inc', 'Azi', 'Comments'], [0, 0, 0, 'tie-in'], [1000, 0, 0, null], [1500, 21, 95, 'MWD'], [1800, 32, 96, 'MWD'],
  ]));
  assert.equal(res.summary.imported, 4);
  let a = db.actualSurvey(wellId);
  assert.equal(a.summary.stations, 4); assert.equal(a.summary.compared, 4);
  near(a.rows[1].d_3d_m, 0, 1e-6);
  assert.ok(a.rows[3].d_3d_m > 0 && a.rows[3].d_right_m > 0, 'turned right of an eastward plan (to the south)');
  near(a.tolerance_m, 10); assert.equal(a.tolerance_default, true);
  db.setActualSurveyTolerance(wellId, 1);
  a = db.actualSurvey(wellId);
  assert.ok(a.summary.out >= 1 && a.issues.some((i) => /from the plan/.test(i.message)));
  // A later file with the same MD replaces that station and adds deeper ones (one below the plan).
  const res2 = await importFile(db, 'survey_actual', wellId, 'mwd2.xlsx', await book([['MD (m)', 'Inc', 'Azi'], [1800, 31, 92], [2100, 41, 90]]));
  assert.equal(res2.summary.updated, 1);
  a = db.actualSurvey(wellId);
  assert.equal(a.summary.stations, 5);
  near(a.rows.find((r) => r.md_m === 1800).inc_deg, 31);
  assert.equal(a.rows[4].plan, null); assert.equal(a.rows[4].beyond, true);
  db.undoImport(res2.batch_id);
  a = db.actualSurvey(wellId);
  assert.equal(a.summary.stations, 4); near(a.rows.find((r) => r.md_m === 1800).inc_deg, 32);
  assert.equal(db.deleteActualSurvey(wellId), 4);
});

test('importing an actual survey does not reopen an approved well setup', async () => {
  const { db, wellId } = await setup();
  db._run("UPDATE wells SET setup_status = 'Approved' WHERE id = ?", [wellId]);
  await importFile(db, 'survey_actual', wellId, 'mwd.xlsx', await book([['MD (m)', 'Inc', 'Azi'], [0, 0, 0], [500, 1, 10]]));
  assert.equal(db._scalar('SELECT setup_status FROM wells WHERE id = ?', [wellId]), 'Approved');
});
