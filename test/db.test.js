'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MudDatabase, calcRheology } = require('../src/db');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mud-')), 'test.db');

async function seeded() {
  const file = tmpFile();
  const db = await MudDatabase.open(file);
  const wellId = db.saveWell({
    name: 'MN-0407', field: 'Minagish', operator: 'KOC', rig_name: 'SP-9', well_type: 'Development',
    sections: [{ hole_size: '12 1/4"', casing_size: '9 5/8"', mud_system: 'KCl polymer', start_depth: 1500, end_depth: 6500 }],
  });
  return { db, file, wellId };
}

test('first run creates the file, settings and starter products', async () => {
  const file = tmpFile();
  const db = await MudDatabase.open(file);
  assert.ok(fs.existsSync(file));
  assert.equal(db.getSettings().mw_unit, 'pcf');
  assert.ok(db.listProducts().length >= 10);
  db.close();
});

test('rheology: PV and YP calculated from dial readings', () => {
  const c = calcRheology({ r600: 60, r300: 38 });
  assert.equal(c.pv, 22);
  assert.equal(c.yp, 16);
  const manual = calcRheology({ r600: 60, r300: 38, pv: 21, yp: 15 });
  assert.equal(manual.pv, 21);
});

test('well with rig and sections round-trips', async () => {
  const { db, wellId } = await seeded();
  const w = db.getWell(wellId);
  assert.equal(w.rig_name, 'SP-9');
  assert.equal(w.sections.length, 1);
  db.saveWell({ ...w, sections: [...w.sections, { hole_size: '8 1/2"', mud_system: 'KCl polymer' }] });
  assert.equal(db.getWell(wellId).sections.length, 2);
  assert.equal(db.listRigs().length, 1);
});

test('create, reopen from disk, edit and navigate daily reports', async () => {
  const { db, file, wellId } = await seeded();
  const bar = db.listProducts().find((p) => p.code === 'BAR');
  db.saveProduct({ ...bar, unit_price: 10 });

  const t1 = db.newReportTemplate(wellId);
  assert.equal(t1.report_no, 1);
  const r1 = db.saveReport({
    ...t1, report_date: '2026-11-01', md: 2000, activity: 'Drilling 12 1/4" hole',
    section_id: db.getWell(wellId).sections[0].id,
    checks: [{ time: '06:00', mw: 72, fv: 48, r600: 50, r300: 32, ph: 9.5 }, {}],
    volumes: { active: 600, reserve: 400 },
    usage: [{ product_id: bar.id, received: 500, used: 120 }],
  });

  const t2 = db.newReportTemplate(wellId);
  assert.equal(t2.report_no, 2);
  assert.equal(t2.report_date, '2026-11-02');
  assert.equal(t2.md, 2000, 'depth carries forward');
  const r2 = db.saveReport({ ...t2, md: 2600, usage: [{ product_id: bar.id, used: 80 }] });
  db.close();

  // Reopen from disk: data must be persisted.
  const db2 = await MudDatabase.open(file);
  const rep1 = db2.getReport(r1);
  assert.equal(rep1.checks.length, 1, 'empty check rows are dropped');
  assert.equal(rep1.checks[0].pv, 18);
  assert.equal(rep1.checks[0].yp, 14);
  assert.equal(rep1.volumes.active, 600);
  assert.equal(rep1.next_id, r2);
  assert.equal(db2.getReport(r2).prev_id, r1);

  // Stock carries forward between days.
  const inv2 = db2.inventory(wellId, r2).find((x) => x.code === 'BAR');
  assert.equal(inv2.opening, 380);
  assert.equal(inv2.cum_cost, 2000);
  assert.equal(db2.wellCostToDate(wellId, r1), 1200);

  // Edit a previous report: change usage on day 1 and the stock for day 2 follows.
  db2.saveReport({ ...rep1, usage: [{ product_id: bar.id, received: 500, used: 100 }] });
  assert.equal(db2.inventory(wellId, r2).find((x) => x.code === 'BAR').opening, 400);
  assert.equal(db2.listReports(wellId).length, 2);
  assert.equal(db2.listReports(wellId)[0].id, r2, 'newest first');
  db2.close();
});

test('duplicate report date or number on a well is rejected', async () => {
  const { db, wellId } = await seeded();
  db.saveReport({ ...db.newReportTemplate(wellId), report_date: '2026-11-01' });
  assert.throws(() => db.saveReport({ well_id: wellId, report_no: 5, report_date: '2026-11-01' }), /already has report/);
  assert.throws(() => db.saveReport({ well_id: wellId, report_no: 1, report_date: '2026-11-09' }), /already has report/);
});

test('used products are deactivated, not deleted', async () => {
  const { db, wellId } = await seeded();
  const bar = db.listProducts().find((p) => p.code === 'BAR');
  db.saveReport({ ...db.newReportTemplate(wellId), usage: [{ product_id: bar.id, used: 1 }] });
  assert.deepEqual(db.deleteProduct(bar.id), { deleted: false, deactivated: true });
  const unused = db.listProducts().find((p) => p.code === 'DEF');
  assert.deepEqual(db.deleteProduct(unused.id), { deleted: true, deactivated: false });
});

test('stock is kept separate per well', async () => {
  const { db, wellId } = await seeded();
  const other = db.saveWell({ name: 'MN-0410', rig_name: 'SP-9' });
  const bar = db.listProducts().find((p) => p.code === 'BAR');
  db.saveReport({ ...db.newReportTemplate(wellId), usage: [{ product_id: bar.id, received: 100 }] });
  const r = db.saveReport({ ...db.newReportTemplate(other), usage: [{ product_id: bar.id, received: 5 }] });
  assert.equal(db.inventory(other, r).find((x) => x.code === 'BAR').opening, 0);
  assert.equal(db.inventory(other).find((x) => x.code === 'BAR').opening, 5);
});

test('deleting a well removes its reports', async () => {
  const { db, wellId } = await seeded();
  db.saveReport(db.newReportTemplate(wellId));
  db.deleteWell(wellId);
  assert.equal(db.listWells().length, 0);
  assert.equal(db._scalar('SELECT COUNT(*) FROM reports'), 0);
});

test('dashboard series, cumulative cost and closing stock', async () => {
  const { db, wellId } = await seeded();
  const bar = db.listProducts().find((p) => p.code === 'BAR');
  db.saveProduct({ ...bar, unit_price: 10 });
  db.saveReport({ ...db.newReportTemplate(wellId), report_date: '2026-11-01', md: 1000,
    checks: [{ mw: 70, r600: 40, r300: 25 }, { mw: 72 }], volumes: { active: 500, loss_downhole: 20 },
    usage: [{ product_id: bar.id, received: 100, used: 10 }] });
  db.saveReport({ ...db.newReportTemplate(wellId), md: 1500, volumes: { loss_surface: 5 },
    usage: [{ product_id: bar.id, used: 30 }] });
  const d = db.dashboard(wellId);
  assert.equal(d.series.length, 2);
  assert.equal(d.series[0].mw, 72, 'latest check of the day');
  assert.equal(d.series[1].cum_cost, 400);
  assert.equal(d.series[1].cum_losses, 25);
  assert.equal(d.latest.md, 1500);
  const s = d.stock.find((x) => x.code === 'BAR');
  assert.equal(s.closing, 60);
  assert.equal(s.used_today, 30);
  assert.equal(db.recentReports().length, 2);
});
