'use strict';
// 13.0 consumption and 14.0 whole mud receipts into the Active or Reserve system, split over its tanks; company and
// customer logos in the DMR header.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { buildDmrWell, BBL } = require('./dmr-fixture');
const { Workbook, readZip } = require('../src/services/xlsxfill');
const { crc32 } = require('../src/services/xlsxfill');

const near = (a, b, tol = 1e-9, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg || ''} ${a} vs ${b}`);
const LIME_KG = 25; const LIME_M3 = 25 / 2200; // 25 kg sack, SG 2.2

test('a consumption into the Reserve system is split over its tanks: stock, cost, tank volumes and concentrations follow', async () => {
  const { db, wellId, r2, lime, bar, A1, S1, R1 } = await buildDmrWell({ fluid: 'OBM' });
  const R2 = db.savePit(wellId, { pit_code: 'P4', name: 'Reserve 2', pit_type: 'Reserve', shape: 'Rectangular', length_m: 4, width_m: 2, height_m: 2, initial_volume_m3: 0 });
  const before = db.getReportInventory(r2);
  const barLine = before.tx.find((t) => t.tx_type === 'consumption' && t.product_id === bar);
  // Saved single-pit lines come back as a consumption with its split.
  assert.deepEqual(barLine.dist, [{ pit_id: A1, qty: 60 }]);
  // 20 sacks of lime into the Reserve system: 0.5 of the volume into Reserve 1, the rest into Reserve 2.
  const tx = [
    { ...barLine, system: 'active', dist: [{ pit_id: A1, qty: 45 }, { pit_id: S1, qty: 15 }] },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: lime, qty: 20, system: 'reserve', dist: [{ pit_id: R1, qty: 8 }, { pit_id: R2, qty: 12 }] },
    { tx_type: 'transfer_out', sub_type: 'Warehouse', product_id: before.tx.find((t) => t.tx_type === 'transfer_out').product_id, qty: 1 },
  ];
  const chk = db.validateReportInventory(r2, tx);
  assert.deepEqual(chk.errors, []);
  const stLime = chk.stock.find((s) => s.product_id === lime);
  near(stLime.consumption, 20); near(stLime.cost, 20 * 4);
  // Volume added per tank in proportion to the quantity put into it.
  const byPit = Object.fromEntries(chk.pits.map((g) => [g.pit_id, g]));
  near(byPit[R1].volume_m3, 8 * LIME_M3); near(byPit[R2].volume_m3, 12 * LIME_M3); near(byPit[R2].mass_kg, 12 * LIME_KG);
  near(byPit[A1].mass_kg + byPit[S1].mass_kg, 60 * 100 * 0.45359237);

  db.saveReportInventory(r2, tx);
  // One line per tank in the database, one consumption back on screen.
  const rows = db._all("SELECT pit_id, qty, grp, system FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND product_id = ? ORDER BY seq", [r2, lime]);
  assert.deepEqual(rows.map((r) => [r.pit_id, r.qty, r.system]), [[R1, 8, 'reserve'], [R2, 12, 'reserve']]);
  assert.equal(rows[0].grp, rows[1].grp);
  const back = db.getReportInventory(r2).tx.filter((t) => t.tx_type === 'consumption');
  assert.equal(back.length, 2);
  const lb = back.find((t) => t.product_id === lime);
  assert.equal(lb.qty, 20); assert.equal(lb.system, 'reserve'); assert.deepEqual(lb.dist, [{ pit_id: R1, qty: 8 }, { pit_id: R2, qty: 12 }]);
  // Product usage of the day: one line per product.
  const pu = db._all('SELECT product_id, used FROM product_usage WHERE report_id = ?', [r2]);
  near(pu.find((u) => u.product_id === lime).used, 20);

  // 14.0: Reserve 2 holds just the lime volume; 15.0: its lime is the 12 sacks.
  const fl = db.validateReportFluids(r2, { ...db.getReportFluids(r2) });
  near(fl.locations.find((l) => l.key === String(R2)).closing_m3, 12 * LIME_M3);
  const c = db.concentrationReport(r2);
  const r2loc = c.locations.find((l) => l.key === String(R2));
  near(r2loc.mass[lime], 12 * LIME_KG, 1e-9, 'lime mass in Reserve 2');
  for (const p of c.products) near(p.balance_kg, 0, 1e-9, `mass balance ${p.name}`);

  // Saving what is on screen again changes nothing.
  db.saveReportInventory(r2, db.getReportInventory(r2).tx);
  near(db.concentrationReport(r2).locations.find((l) => l.key === String(R2)).mass[lime], 12 * LIME_KG);

  // The treatment text names the system and its tanks.
  assert.match(db.getDmr(r2).suggest.treatment, /Added 20 sack Lime to the reserve system \(Reserve 1, Reserve 2\)/);
});

test('a split that does not add up, or no system, is an error; what is not put into a tank stays in the stock', async () => {
  const { db, r2, lime, R1 } = await buildDmrWell({ fluid: 'OBM' });
  const base = { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: lime, qty: 10 };
  const e1 = db.validateReportInventory(r2, [{ ...base, system: 'reserve', dist: [{ pit_id: R1, qty: 6 }] }]).errors.map((e) => e.message).join(' ');
  assert.match(e1, /6 of the 10 sack used is put into tanks; 4 sack still to put into a tank/);
  const e2 = db.validateReportInventory(r2, [{ ...base, system: 'reserve', dist: [{ pit_id: R1, qty: 12 }] }]).errors.map((e) => e.message).join(' ');
  assert.match(e2, /2 sack too much/);
  const e3 = db.validateReportInventory(r2, [{ ...base, system: null, dist: [{ pit_id: R1, qty: 10 }] }]).errors.map((e) => e.message).join(' ');
  assert.match(e3, /choose the Active or the Reserve system/);
  assert.throws(() => db.saveReportInventory(r2, [{ ...base, system: 'reserve', dist: [{ pit_id: R1, qty: 6 }] }], { strict: true }), /still to put into a tank/);
  // A plain save keeps all 10 sacks: 6 into Reserve 1, 4 without a tank.
  db.saveReportInventory(r2, [{ ...base, system: 'reserve', dist: [{ pit_id: R1, qty: 6 }] }]);
  const rows = db._all("SELECT pit_id, qty FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption'", [r2]);
  assert.deepEqual(rows.map((r) => [r.pit_id, r.qty]), [[R1, 6], [null, 4]]);
  assert.equal(db.getReportInventory(r2).tx.find((t) => t.tx_type === 'consumption').qty, 10);
});

test('undo of one tank part of a split consumption takes only that part off', async () => {
  const { db, wellId, r2, lime, R1, S1 } = await buildDmrWell({ fluid: 'OBM' });
  db.saveReportInventory(r2, [{ tx_type: 'consumption', sub_type: 'Fresh mix', product_id: lime, qty: 10, system: 'reserve', dist: [{ pit_id: R1, qty: 7 }, { pit_id: S1, qty: 3 }] }]);
  const h = db.transactionHistory(wellId, { kind: 'product', reportId: r2 });
  const part = h.rows.find((r) => r.qty === 3);
  db.undoTransaction('product', part.id);
  const t = db.getReportInventory(r2).tx.find((x) => x.tx_type === 'consumption');
  assert.equal(t.qty, 7); assert.deepEqual(t.dist, [{ pit_id: R1, qty: 7 }]);
  const log = db.transactionHistory(wellId, { kind: 'product', reportId: r2 }).undone[0];
  db.restoreTransaction(log.log_id);
  const t2 = db.getReportInventory(r2).tx.find((x) => x.tx_type === 'consumption');
  assert.equal(t2.qty, 10); assert.equal(t2.dist.length, 2);
});

test('a whole mud receipt into the Reserve system, split over two tanks, carries its products into both', async () => {
  const { db, wellId, r2, R1, formulation, bar: barId } = await buildDmrWell({ fluid: 'OBM' });
  const R2 = db.savePit(wellId, { pit_code: 'P4', name: 'Reserve 2', pit_type: 'Reserve', shape: 'Rectangular', length_m: 4, width_m: 2, height_m: 2, initial_volume_m3: 0 });
  const d = db.getReportFluids(r2);
  const tx = d.tx.map((t) => (t.tx_type === 'receipt' ? { ...t, system: 'reserve', volume_m3: 30 * BBL, dist: [{ to_loc: String(R1), volume_m3: 10 * BBL }, { to_loc: String(R2), volume_m3: 20 * BBL }], conc: [{ product_id: barId, kgm3: 200 }] } : t));
  db.saveReportFluids(r2, { ...d, tx });
  const fl = db.getReportFluids(r2);
  near(fl.check.locations.find((l) => l.key === String(R2)).closing_m3, 20 * BBL);
  const rc = fl.tx.find((t) => t.tx_type === 'receipt');
  assert.equal(rc.dist.length, 2); near(rc.volume_m3, 30 * BBL);
  // Barite typed on the receipt (200 kg/m3) into Reserve 2 with its 20 bbl.
  const c = db.concentrationReport(r2);
  const bar = c.products.find((p) => p.name === 'Barite');
  near(c.locations.find((l) => l.key === String(R2)).mass[bar.product_id], 200 * 20 * BBL, 1e-9);
  for (const p of c.products) near(p.balance_kg, 0, 1e-9);
  void formulation;
});

// A small PNG (w × h, one colour).
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x40);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('company and customer logos of the well go into the DMR header of both sheets', async () => {
  const { db, wellId, r2 } = await buildDmrWell({ fluid: 'WBM' });
  assert.throws(() => db.saveWellLogo(wellId, 'company', { bytes: Buffer.from('not a picture at all'), name: 'x.gif' }), /PNG or JPEG/);
  assert.throws(() => db.saveWellLogo(wellId, 'other', { bytes: png(4, 2) }), /company or the customer/);
  // Without logos: the template keeps its own picture on the right only.
  const plain = readZip(Buffer.from(db.generateDmr(r2).bytes));
  assert.equal(plain.filter((e) => /^xl\/media\//.test(e.name)).length, 1);
  db.saveWellLogo(wellId, 'company', { bytes: png(300, 100), name: 'company.png' });
  db.saveWellLogo(wellId, 'customer', { bytes: png(120, 120), name: 'customer.png' });
  const L = db.getWellLogos(wellId);
  assert.equal(L.company.width, 300); assert.equal(L.customer.height, 120); assert.equal(L.company.bytes.length > 0, true);
  const out = Buffer.from(db.generateDmr(r2).bytes);
  const z = readZip(out);
  const media = z.filter((e) => /^xl\/media\//.test(e.name)).map((e) => e.name).sort();
  assert.equal(media.length, 4, 'two logos on each sheet, the template picture replaced');
  const wb = new Workbook(out);
  void wb;
  const d1 = z.find((e) => e.name === 'xl/drawings/drawing1.xml').data.toString();
  const anchors = [...d1.matchAll(/<xdr:from><xdr:col>(\d+)<\/xdr:col>/g)].map((m) => Number(m[1]));
  assert.equal(anchors.length, 2);
  assert.ok(anchors.some((c) => c <= 12), 'company logo in A1:M6'); assert.ok(anchors.some((c) => c >= 58), 'customer logo in BG1:BS6');
  // Kept in proportion: 300 × 100 → width = 3 × height.
  const ext = [...d1.matchAll(/<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(ext.some(([cx, cy]) => Math.abs(cx / cy - 3) < 0.01));
  db.deleteWellLogo(wellId, 'company');
  assert.equal(db.getWellLogos(wellId).company, null);
});
