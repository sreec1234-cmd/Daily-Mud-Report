'use strict';
// Build 89: previous / next day in the Report header and on GENERATE DMR. The day list (listReports) is latest first,
// getReport gives the previous and next day, and getDmr names the well of the report. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');

test('previous and next day follow the report dates; the DMR knows its well', async () => {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-89', well_number: '89', rig_name: 'Rig 89', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  // Saved out of order: the order is by date.
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-01-02', mud_type: 'WBM' });
  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-01', mud_type: 'WBM' });
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-01-03', mud_type: 'OBM' });
  assert.deepEqual(db.listReports(wellId).map((r) => r.id), [r3, r2, r1]);
  const g = db.getReport(r2);
  assert.equal(g.prev_id, r1); assert.equal(g.next_id, r3);
  assert.equal(db.getReport(r1).prev_id, null); assert.equal(db.getReport(r3).next_id, null);
  assert.equal(db.getDmr(r3).report.well_id, wellId);
});
