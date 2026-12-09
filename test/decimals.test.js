'use strict';
// Well configuration → Decimal: cost and volume decimals of a well, kept with the well, sent with its units and used
// by GENERATE DMR. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDmrWell } = require('./dmr-fixture');
const { Workbook } = require('../src/services/xlsxfill');

const open = (bytes) => {
  const wb = new Workbook(Buffer.from(bytes));
  const get = (sheet, ref) => wb.sheet(sheet).text(ref, wb.sst) ?? '';
  return { D: (r) => get('DMR', r), I: (r) => get('Inventory', r) };
};
const decs = (s) => { const m = /\.(\d+)$/.exec(String(s)); return m ? m[1].length : 0; };

test('decimals of a well: saved, checked, sent with the units', async () => {
  const { db, wellId } = await buildDmrWell({ fluid: 'OBM' });
  assert.deepEqual(db.getWellDecimals(wellId), { cost: null, volume: null });
  assert.deepEqual(db.wellUnits(wellId).decimals, { cost: null, volume: null });
  assert.deepEqual(db.saveWellDecimals(wellId, { cost: 3, volume: 0 }), { cost: 3, volume: 0 });
  assert.deepEqual(db.getWellDecimals(wellId), { cost: 3, volume: 0 });
  assert.deepEqual(db.wellUnits(wellId).decimals, { cost: 3, volume: 0 });
  assert.throws(() => db.saveWellDecimals(wellId, { cost: 5 }), /0 to 4/);
  assert.throws(() => db.saveWellDecimals(wellId, { volume: 1.5 }), /0 to 4/);
  // Back to the usual decimals.
  db.saveWellDecimals(wellId, { cost: '', volume: null });
  assert.deepEqual(db.getWellDecimals(wellId), { cost: null, volume: null });
  assert.equal(db._scalar('SELECT decimals_json FROM wells WHERE id = ?', [wellId]), null);
});

test('GENERATE DMR shows costs with the decimals of the well; volumes with 2 decimals as the MUDPRO format', async () => {
  const { db, wellId, r2 } = await buildDmrWell({ fluid: 'OBM' });
  db.saveDmr(r2, { ...db.getDmr(r2), engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 300 }] });
  const before = open(db.generateDmr(r2).bytes);
  assert.equal(decs(before.D('M24')), 2); assert.equal(decs(before.D('P108')), 2);
  db.saveWellDecimals(wellId, { cost: 3, volume: 0 });
  const after = open(db.generateDmr(r2).bytes);
  // Volumes (active volume balance, volume summary) keep 2 decimals; costs with 3.
  for (const r of ['M24', 'AB34', 'AU23', 'AU34']) { assert.equal(decs(after.D(r)), 2, r); assert.equal(after.D(r), before.D(r), r); }
  for (const r of ['P108', 'P109', 'P114', 'P115', 'BN37']) assert.equal(decs(after.D(r)), 3, r);
  assert.equal(Number(after.D('P115')), Number(before.D('P115')));
});
