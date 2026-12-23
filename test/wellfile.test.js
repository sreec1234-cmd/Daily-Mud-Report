'use strict';
// Build 74: a well downloaded as one file and imported as a well, here or on another computer. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { MudDatabase } = require('../src/db');
const { PERMS } = require('../src/stage1');
const { WELL_TABLES, MASTER_TABLES, MASTER_CHILDREN, LEFT_OUT } = require('../src/stage2/wellfile');
const { buildDmrWell } = require('./dmr-fixture');

const reportIds = (db, w) => db._all('SELECT id FROM reports WHERE well_id = ? ORDER BY report_no', [w]).map((r) => r.id);
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} is not ${b}`);
async function otherComputer() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'boss', full_name: 'Boss', password: 'secret1' });
  // A well of its own, so that no id of the file can stay the same by chance.
  const w = db.saveWellMaster({ name: 'LOCAL-1' });
  for (let i = 0; i < 5; i++) db.savePit(w, { pit_code: `L${i}`, name: `Local ${i}`, pit_type: 'Reserve', shape: 'Rectangular', length_m: 2, width_m: 2, height_m: 2 });
  db.addHoleSection(w, { name: '26"' });
  return { db, w };
}
// The printed reports: every figure of the DMR comes from the tables and ids that were carried over.
const pages = (db, id) => JSON.stringify(db.previewDmr(id, {}));
function figures(db, id) {
  const fl = db.getReportFluids(id).check; const c = db.concentrationReport(id, {});
  return {
    cost: db.getReportInventory(id).check.totals, day: db.listReports(db._scalar('SELECT well_id FROM reports WHERE id = ?', [id])).map((r) => [r.report_no, r.md, r.tvd, r.daily_cost]),
    tanks: fl.locations.map((l) => [l.name, l.opening_m3, l.closing_m3]), totals: { ...fl.totals, fill_loc: null, fill_parts: (fl.totals.fill_parts || []).map((p) => p.volume_m3), fill_tanks: (fl.totals.fill_tanks || []).map((p) => p.before_m3) }, errors: fl.errors,
    conc: c.products.map((p) => [p.name, p.balance_kg]), hyd: db.hydraulicsReport(id, {}).results,
  };
}

test('every table of the database is either part of a well file or left out on purpose', async () => {
  const db = await MudDatabase.open(null);
  const listed = new Set(['wells', ...WELL_TABLES.map((x) => x[0]), ...MASTER_TABLES, ...MASTER_CHILDREN, ...LEFT_OUT]);
  const all = db._all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  assert.deepEqual(all.filter((t) => !listed.has(t)), []);
  assert.deepEqual([PERMS.exportWellFile, PERMS.wellFileInfo, PERMS.importWellFile], ['read', 'read', 'edit']);
});

test('a well file holds its well only: no other well, no accounts, no audit log', async () => {
  const { db, wellId } = await buildDmrWell();
  const secret = db.saveWellMaster({ name: 'SECRET-OTHER-WELL', field: 'SECRET-FIELD' });
  db.saveEngineer({ full_name: 'Secret Engineer', email: 'secret@example.com' });
  db.saveProductMaster({ code: 'SECRET-PROD', name: 'Secret product', unit: 'sack' });
  const f = db.exportWellFile(wellId);
  assert.match(f.name, /^SYN-DMR-1-\d{4}-\d\d-\d\d\.dmrwell$/);
  assert.equal(f.reports, 2);
  const text = zlib.gunzipSync(Buffer.from(f.bytes)).toString('latin1');
  assert.ok(text.includes('SYN-DMR-1'));
  const hash = db._scalar('SELECT password_hash FROM users');
  for (const s of ['SECRET-OTHER-WELL', 'SECRET-FIELD', 'Secret Engineer', 'secret@example.com', 'SECRET-PROD', hash]) assert.ok(!text.includes(s), `${String(s).slice(0, 20)} is in the file`);
  assert.ok(db.getWellMaster(secret));
});

test('imported on another computer: the same reports and figures; the well there is not touched', async () => {
  const { db, wellId } = await buildDmrWell();
  const ids = reportIds(db, wellId);
  const f = db.exportWellFile(wellId);
  const { db: d2, w: local } = await otherComputer();
  const before = JSON.stringify([d2.getWellMaster(local), d2.listPits(local)]);
  const info = d2.wellFileInfo(f.bytes);
  assert.deepEqual([info.name, info.reports, info.exists, info.suggested_name], ['SYN-DMR-1', 2, false, 'SYN-DMR-1']);
  const r = d2.importWellFile(f.bytes);
  assert.deepEqual([r.name, r.reports, r.notes], ['SYN-DMR-1', 2, []]);
  const ids2 = reportIds(d2, r.id);
  ids.forEach((id, i) => { assert.deepEqual(figures(d2, ids2[i]), figures(db, id)); assert.equal(pages(d2, ids2[i]), pages(db, id)); });
  assert.equal(JSON.stringify([d2.getWellMaster(local), d2.listPits(local)]), before);
  assert.deepEqual(d2._all('PRAGMA foreign_key_check'), []);
  // The lines point to the tanks of the imported well, not to a tank of another well.
  const pits = new Set(d2.listPits(r.id).rows ? d2.listPits(r.id).rows.map((p) => String(p.id)) : d2._all('SELECT id FROM mud_pits WHERE well_id = ?', [r.id]).map((p) => String(p.id)));
  for (const t of d2._all('SELECT from_loc, to_loc FROM report_fluid_tx')) for (const l of [t.from_loc, t.to_loc]) if (/^\d+$/.test(l || '')) assert.ok(pits.has(l), `tank ${l}`);
});

test('imported beside the original: a separate well; deleting it leaves the original as it was', async () => {
  const { db, wellId } = await buildDmrWell();
  const ids = reportIds(db, wellId);
  const was = ids.map((id) => figures(db, id));
  const f = db.exportWellFile(wellId);
  const count = (t) => db._scalar(`SELECT COUNT(*) FROM ${t}`);
  const lists = () => ['products', 'obm_formulations', 'personnel', 'rigs', 'clients', 'unit_profiles'].map(count);
  const n = lists(); const perTable = () => WELL_TABLES.map(([t]) => count(t)); const rows = perTable();
  assert.throws(() => db.importWellFile(f.bytes), /already there/);
  const info = db.wellFileInfo(f.bytes);
  assert.deepEqual([info.exists, info.suggested_name], [true, 'SYN-DMR-1 (imported)']);
  const r = db.importWellFile(f.bytes, { name: info.suggested_name });
  assert.deepEqual(lists(), n); // the products, fluids, engineers… already there are used
  assert.notEqual(db.getWellMaster(r.id).well_code, db.getWellMaster(wellId).well_code);
  reportIds(db, r.id).forEach((id, i) => assert.deepEqual(figures(db, id), was[i]));
  db.deleteWell(r.id);
  assert.deepEqual(perTable(), rows);
  ids.forEach((id, i) => assert.deepEqual(figures(db, id), was[i]));
});

test('a product, price, fluid or unit that differs on the other computer does not change the reports', async () => {
  const { db, wellId } = await buildDmrWell();
  const ids = reportIds(db, wellId);
  const f = db.exportWellFile(wellId);
  const { db: d2, w } = await otherComputer();
  const bar = d2.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 3.9, packaging: '100 lb sack', unit_price: 99 });
  const lime = d2.saveProductMaster({ code: 'SYN-LIME', name: 'Lime', category: 'Alkalinity', unit: 'sack', sg: 2.2, packaging: '25 kg sack', unit_price: 55 });
  d2.setWellProducts(w, [bar, lime]);
  d2.saveObmFormulation({ formulation_code: 'SYN-OBM-11', name: 'OBM MW-11.0', owr: '70/30', mud_weight_kgm3: 1500, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 9, components: [] });
  d2.saveSettings({ depth_unit: 'm', mw_unit: 'ppg', volume_unit: 'bbl' });
  const r = d2.importWellFile(f.bytes);
  assert.equal(r.notes.length, 2); // barite has another density; the fluid has other details
  assert.match(r.notes[0], /Barite/);
  assert.equal(d2._scalar('SELECT sg FROM products WHERE id = ?', [bar]), 3.9);
  assert.equal(d2._scalar("SELECT sg FROM products WHERE code = 'SYN-BAR (SYN-DMR-1)'"), 4.2);
  assert.equal(d2._scalar('SELECT COUNT(*) FROM products WHERE name = ?', ['Lime']), 2); // the starter product and this one: used as it is
  const ids2 = reportIds(d2, r.id);
  ids.forEach((id, i) => {
    const a = figures(db, id); const b = figures(d2, ids2[i]);
    assert.deepEqual([b.cost, b.tanks, b.totals, b.errors, b.conc], [a.cost, a.tanks, a.totals, a.errors, a.conc]);
    // The report header is kept in the depth unit of Settings: ft in the file, m here.
    const md = [db, d2].map((d, k) => d._get('SELECT md, tvd FROM reports WHERE id = ?', [k ? ids2[i] : id]));
    if (md[0].md !== null) near(md[1].md, md[0].md * 0.3048);
  });
  // Imported again: what was added the first time is used, nothing is added twice.
  const n = d2._scalar('SELECT COUNT(*) FROM products'); const m = d2._scalar('SELECT COUNT(*) FROM obm_formulations');
  const again = d2.importWellFile(f.bytes, { name: 'Second copy' });
  assert.deepEqual([d2._scalar('SELECT COUNT(*) FROM products'), d2._scalar('SELECT COUNT(*) FROM obm_formulations'), again.notes], [n, m, []]);
});

test('ids kept inside texts (equalized tanks, system, mixes, conversion, undone lines) point to the new tanks and products', async () => {
  const { db, wellId, r2, A1, S1, R1, bar, sec, formulation } = await buildDmrWell();
  db._run(`UPDATE report_fluid SET roles_json = ?, equal_json = ?, fill_json = ?, conv_json = ?, measured = ?, fill_loc = ? WHERE report_id = ?`, [JSON.stringify({ [R1]: 'active' }),
    JSON.stringify({ add: [{ id: 'g1', name: 'Pair', pits: [A1, S1] }], remove: [] }), JSON.stringify({ dist: [{ loc: String(A1), volume_m3: 1 }], parts: [{ key: 'hole', volume_m3: 1 }] }),
    JSON.stringify({ from: 'WBM', to: 'OBM', fluid_id: formulation, empty: [{ loc: String(S1), volume_m3: 2, action: 'dump' }], fill: [{ loc: 'active', volume_m3: 2 }] }), JSON.stringify({ [A1]: 3, hole: 4 }), 'sys:active', r2]);
  db._run('UPDATE report_inventory SET mixes_json = ? WHERE report_id = ?', [JSON.stringify([{ id: 'm1', name: 'Mix', system: 'active', tank: R1, transfers: [{ to: S1, volume_m3: 1 }, { to: 'hole', via: 'active', volume_m3: 1 }] }]), r2]);
  db._run("INSERT INTO tx_undo_log(well_id, report_id, kind, seq, payload) VALUES (?,?,'product',1,?)", [wellId, r2, JSON.stringify({ product_id: bar, pit_id: A1, section_id: sec, qty: 1 })]);
  const { db: d2 } = await otherComputer();
  const r = d2.importWellFile(db.exportWellFile(wellId).bytes);
  const pit = (c) => d2._scalar('SELECT id FROM mud_pits WHERE well_id = ? AND pit_code = ?', [r.id, c]);
  const [a, s, v] = ['P1', 'P2', 'P3'].map(pit);
  const id2 = reportIds(d2, r.id)[1];
  const fl = d2._get('SELECT * FROM report_fluid WHERE report_id = ?', [id2]);
  assert.deepEqual(JSON.parse(fl.roles_json), { [v]: 'active' });
  assert.deepEqual(JSON.parse(fl.equal_json).add[0].pits, [a, s]);
  assert.deepEqual(JSON.parse(fl.fill_json), { dist: [{ loc: String(a), volume_m3: 1 }], parts: [{ key: 'hole', volume_m3: 1 }] });
  const cv = JSON.parse(fl.conv_json);
  assert.deepEqual([cv.empty[0].loc, cv.fill[0].loc], [String(s), 'active']);
  assert.equal(d2._scalar('SELECT o.formulation_code FROM obm_formulation_revisions r JOIN obm_formulations o ON o.id = r.formulation_id WHERE r.id = ?', [cv.fluid_id]), 'SYN-OBM-11');
  assert.deepEqual(JSON.parse(fl.measured), { [a]: 3, hole: 4 });
  assert.equal(fl.fill_loc, 'sys:active');
  const mx = JSON.parse(d2._scalar('SELECT mixes_json FROM report_inventory WHERE report_id = ?', [id2]))[0];
  assert.deepEqual([mx.tank, mx.transfers[0].to, mx.transfers[1].to, mx.transfers[1].via], [v, s, 'hole', 'active']);
  const u = JSON.parse(d2._scalar('SELECT payload FROM tx_undo_log'));
  assert.equal(d2._scalar('SELECT code FROM products WHERE id = ?', [u.product_id]), 'SYN-BAR');
  assert.equal(u.pit_id, a);
  assert.equal(d2._scalar('SELECT well_id FROM sections WHERE id = ?', [u.section_id]), r.id);
});

test('a wrong, damaged or newer file is refused with a clear message and nothing is added', async () => {
  const { db, wellId } = await buildDmrWell();
  const f = db.exportWellFile(wellId);
  const { db: d2 } = await otherComputer();
  const n = d2._scalar('SELECT COUNT(*) FROM wells');
  assert.throws(() => d2.importWellFile(Buffer.from('hello')), /not a well file/);
  assert.throws(() => d2.importWellFile(zlib.gzipSync(Buffer.from('hello'))), /not a well file/);
  assert.throws(() => d2.importWellFile(Buffer.from(db.db.export())), /full database/);
  assert.throws(() => d2.importWellFile(f.bytes.slice(0, f.bytes.length - 2000)), /damaged/);
  const x = new d2.SQL.Database(zlib.gunzipSync(Buffer.from(f.bytes)));
  x.run('PRAGMA user_version = 9999');
  assert.throws(() => d2.importWellFile(zlib.gzipSync(Buffer.from(x.export()))), /newer version/);
  assert.throws(() => d2.importWellFile(f.bytes, { name: '  ' }), /Name/);
  assert.equal(d2._scalar('SELECT COUNT(*) FROM wells'), n);
});
