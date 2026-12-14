'use strict';
// Download of the master product list: the file has the import template's columns and imports back unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');

async function adminDb() {
  const db = await MudDatabase.open(null);
  if (db.authStatus().needsSetup) db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  else db.login({ username: 'admin', password: 'secret1' });
  return db;
}
async function sheetRows(bytes, name) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes));
  const ws = wb.getWorksheet(name);
  const rows = [];
  ws.eachRow((r) => rows.push(r.values.slice(1)));
  return { wb, rows };
}

test('master product list downloads with the import template columns and re-imports unchanged', async () => {
  const db = await adminDb();
  db.saveProductMaster({ code: 'EXP-1', name: 'Export test product', category: 'Viscosifier', unit: 'sack', sg: 2.6, density_kgm3: 1200, packaging: '25 kg sack', pack_size: 25, pack_unit: 'kg', supplier: 'Supplier Z', unit_price: 17.25, currency: 'USD', status: 'Active' });
  const all = db.listProductMaster({});
  const bytes = await db.exportProductMaster({});
  const { wb, rows } = await sheetRows(bytes, 'Products');
  const tpl = await sheetRows(await db.importTemplate('inventory', null), 'Products');
  assert.deepEqual(rows[0], tpl.rows[0], 'same headings as the import template');
  assert.equal(rows.length - 1, all.length);
  const h = rows[0];
  const mine = rows.find((r) => r[0] === 'EXP-1');
  assert.equal(mine[h.indexOf('Product Cost')], 17.25);
  assert.equal(mine[h.indexOf('Specific Gravity')], 2.6);
  assert.equal(mine[h.indexOf('Supplier')], 'Supplier Z');
  assert.ok(wb.getWorksheet('About'));

  // Filtered download: only matching products, and the filter is noted.
  const f = await db.exportProductMaster({ search: 'Export test' });
  const fr = await sheetRows(f, 'Products');
  assert.equal(fr.rows.length, 2);
  assert.ok(fr.rows[1][0] === 'EXP-1');
  assert.ok((await sheetRows(f, 'About')).rows.some((r) => r[0] === 'Search'));

  // Re-import the downloaded file: every row is an update and nothing changes.
  const before = JSON.stringify(db.listProductMaster({}).map(({ code, name, unit, sg, unit_price, currency, supplier, density_kgm3 }) => ({ code, name, unit, sg, unit_price, currency, supplier, density_kgm3 })));
  const s = await db.importStart('inventory', null, { name: 'master.xlsx', bytes });
  assert.equal(s.sheet, 'Products');
  const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, options: {} };
  const p = db.importPreview(s.token, opts);
  assert.equal(p.summary.rejected, 0);
  assert.equal(p.summary.valid, all.length);
  const res = await db.importCommit(s.token, { ...opts, mode: 'valid' });
  assert.equal(res.summary.imported, 0);
  assert.equal(res.summary.updated, all.length);
  const after = JSON.stringify(db.listProductMaster({}).map(({ code, name, unit, sg, unit_price, currency, supplier, density_kgm3 }) => ({ code, name, unit, sg, unit_price, currency, supplier, density_kgm3 })));
  assert.equal(after, before);
});
