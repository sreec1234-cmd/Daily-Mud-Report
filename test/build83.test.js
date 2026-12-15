'use strict';
// Build 83: a mud conversion WBM → OBM uses all the OBM received (the fluid stock ends at 0); the old products leave
// with the old mud, and whole mud brings only the concentrations typed on its receipt; two DMRs of one day are 7A
// (WBM) and 7B (OBM). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MudDatabase } = require('../src/db');
const { Workbook } = require('../src/services/xlsxfill');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-83', well_number: '83', rig_name: 'Rig 83', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01' });
  const pit = (code, name, type, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, shape: 'Rectangular', length_m: 12, width_m: 5, height_m: 6, initial_volume_m3: v });
  const A1 = pit('P1', 'Active 1', 'Active', 30);
  const R1 = pit('P3', 'Reserve 1', 'Reserve', 10);
  const soda = db.saveProductMaster({ code: 'SYN-SODA', name: 'Soda Ash', category: 'Alkalinity', unit: 'sack', sg: 2.5, packaging: '25 kg sack', unit_price: 5 });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12 });
  db.setWellProducts(wellId, [soda, bar]);
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-83', name: 'OBM 70/30', owr: '70/30', mud_weight_kgm3: 1400, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 30,
    components: [{ product_name: 'Barite', concentration_kgm3: 300 }] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const r1 = db.saveReport({ well_id: wellId, report_no: 7, report_date: '2027-01-05', mud_type: 'WBM' });
  // WBM treated with soda ash (20 sacks add 0.2 m3, so Active 1 holds 30.2 m3), then converted to OBM the same day: all
  // the old mud dumped, new OBM into both systems.
  db.saveReportInventory(r1, [{ tx_type: 'receipt', sub_type: 'Purchase', product_id: soda, qty: 40 }, { tx_type: 'consumption', sub_type: 'Treatment', product_id: soda, qty: 20, pit_id: A1 }]);
  const conv = { from: 'WBM', to: 'OBM', time: '23:00', fluid_id: f.revision_id,
    empty: [{ loc: 'active', volume_m3: 30.2, action: 'dump' }, { loc: 'reserve', volume_m3: 10, action: 'dump' }],
    fill: [{ loc: 'active', volume_m3: 30 }, { loc: 'reserve', volume_m3: 10 }] };
  const s = db.saveReportFluids(r1, { tx: [], conv }, { strict: true });
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
  return { db, wellId, r1, f, soda, bar, A1, R1 };
}

test('a mud conversion uses all the whole mud received: the fluid stock of the new OBM ends at 0', async () => {
  const { db, r1 } = await setup();
  const st = db.getReportFluids(r1).check.stock;
  assert.equal(st.length, 1);
  near(st[0].received, 40, 1e-9); near(st[0].used, 40, 1e-9); near(st[0].closing, 0, 1e-9);
  // The DMR inventory page: received = used, final 0.
  const out = db.generateDmr(r1, { format: 'WBM' });
  const wb = new Workbook(Buffer.from(out.bytes)); const I = (r) => wb.sheet('Inventory').text(r, wb.sst) ?? '';
  assert.match(I('A14'), /OBM 70\/30/);
  assert.equal(I('M14'), I('U14')); assert.equal(I('O14'), I('W14')); assert.equal(I('Y14'), '');
});

test('the old products leave with the old mud; the OBM brings only the concentrations typed on its receipt', async () => {
  const { db, r1, soda, bar } = await setup();
  const c = db.concentrationReport(r1);
  const p = c.products.find((x) => x.product_id === soda);
  assert.ok(p.added_kg > 0);
  near(p.retained_kgm3, 0, 1e-9); near(p.balance_kg, 0, 1e-9);
  assert.ok(!(c.products.find((x) => x.product_id === bar) || {}).retained_kgm3, 'the formulation is not taken');
});

test('two DMRs on one day: 7A for the WBM, 7B for the OBM', async () => {
  const { db, r1 } = await setup();
  db.saveReportMud(r1, { fluid_type: 'WBM', checks: [{ mw: 1150, r600: 40, r300: 25 }], fluid2: { fluid_type: 'OBM', salt_type: 'CaCl2', checks: [{ mw: 1400, r600: 60, r300: 36 }] } });
  const out = db.generateDmr(r1);
  assert.equal(out.fluid2.no1, '7A'); assert.equal(out.fluid2.no2, '7B'); assert.equal(out.fluid2.first, false);
  const wb = new Workbook(Buffer.from(out.bytes)); const T = (sh, r) => wb.sheet(sh).text(r, wb.sst) ?? '';
  assert.equal(T('DMR', 'BB2'), '7A'); assert.equal(T('DMR Fluid 2', 'BB2'), '7B'); assert.equal(T('DMR Fluid 2', 'BL7'), '7B');
  const wbXml = wb.entries.find((e) => e.name === 'xl/workbook.xml').data.toString('utf8');
  assert.deepEqual([...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((x) => x[1]).slice(0, 3), ['DMR', 'DMR Fluid 2', 'Inventory']);
  assert.deepEqual(db.previewDmr(r1).pages.map((p) => p.name), ['DMR 7A · Fluid 1 (WBM)', 'DMR 7B · Fluid 2 (OBM)', 'Inventory']);
  // One DMR (Fluid 2 not on a page of its own): the plain number.
  assert.equal(new Workbook(Buffer.from(db.generateDmr(r1, { fluid2: 'columns' }).bytes)).sheet('DMR').text('BB2'), '7');
});

test('Build 84: the DMR books the conversion as all the whole mud received, the old mud dumped, and lists it under Product Usage', async () => {
  const { db, r1 } = await setup();
  const out = db.generateDmr(r1, { format: 'OBM' });
  const wb = new Workbook(Buffer.from(out.bytes)); const D = (r) => wb.sheet('DMR').text(r, wb.sst) ?? '';
  const b = (m3) => (m3 / 0.158987294928).toFixed(2);
  // Whole Fluid Addition: the 30 m3 of the active pits and the 10 m3 put into the reserve (built, then to the reserve).
  assert.equal(D('M30'), b(40)); assert.equal(D('M32'), b(10));
  // The old mud of the active system is dumped (30.2 m3), not sent to the reserve; the balance closes.
  assert.equal(D('AB28'), b(30.2)); assert.equal(D('AB34'), b(30));
  assert.ok(!out.warnings.some((w) => /balance is out/.test(w)), out.warnings.join('; '));
  // Product Usage: the products, then the whole mud used today, with its cost.
  const rows = [37, 38, 39].map((r) => [D(`AJ${r}`), D(`AY${r}`), D(`BC${r}`), D(`BN${r}`)]);
  assert.equal(rows[0][0], 'Soda Ash');
  assert.match(rows[1][0], /OBM 70\/30/); assert.equal(rows[1][1], b(40)); assert.equal(rows[1][2], b(40));
  assert.ok(Math.abs(Number(rows[1][3].replace(/,/g, '')) - 40 / 0.158987294928 * 30) < 0.01, rows[1][3]);
});
