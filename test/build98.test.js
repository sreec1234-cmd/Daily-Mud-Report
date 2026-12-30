'use strict';
// Build 98: RECAP → Monthly tickets. The three Excel tickets of a month from the daily reports. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { MudDatabase } = require('../src/db');
const { PERMS } = require('../src/stage1');
const { readZip } = require('../src/services/xlsxfill');
const { kocProduct } = require('../src/stage2/ticket-koc');

const BBL = 0.158987294928; const PPG = 119.826427;
const near = (a, b, tol = 1e-6) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} is not ${b}`);
const day = (m, d) => `${m}-${String(d).padStart(2, '0')}`;

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const w = db.saveWellMaster({ name: 'SYN-T', well_number: '9', rig_name: 'Rig T', client_name: 'Op', contractor_name: 'DC', field: 'Field T', location: 'Loc', country: 'X', contract_ref: 'Deep', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const prod = (code, name, packaging, unit_price) => db.saveProductMaster({ code, name, category: 'Chemical', unit: 'sack', sg: 2, packaging, unit_price });
  const lime = prod('S1', 'Lime', '25 KG', 2.5); const own = prod('S2', 'SYN SPECIAL', '10 KG', 7); const barite = prod('S3', 'Barite API 4.2 Bulk', 'Bulk', 80);
  const pit = db.savePit(w, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 30, width_m: 10, height_m: 5, initial_volume_m3: 20 });
  const obm = db.saveObmFormulation({ formulation_code: 'DEEP-OBM-80/20-MW11.0', name: 'OBM MW-11.0', owr: '80/20', mud_weight_kgm3: 11 * PPG, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 20 });
  db.addWellFormulations(w, [obm.revision_id], { approve: true });
  const p1 = db.saveEngineer({ full_name: 'Engineer One', position: 'Mud Engineer' }); const p2 = db.saveEngineer({ full_name: 'Engineer Two', position: 'Mud Supervisor' });
  return { db, w, lime, own, barite, pit, obm: obm.revision_id, p1: p1.id || p1, p2: p2.id || p2 };
}
let no = 0;
function report(c, date, { use = [], fluids = [], engineers = [], lines = null, rep = null } = {}) {
  const id = c.db.saveReport({ well_id: c.w, report_no: ++no, report_date: date });
  for (const [product, qty, price] of use) c.db._run("INSERT INTO report_inventory_tx(report_id, seq, tx_type, sub_type, product_id, qty, unit_price) VALUES (?,1,'consumption','Fresh mix',?,?,?)", [id, product, qty, price]);
  for (const f of fluids) c.db._run('INSERT INTO report_fluid_tx(report_id, seq, tx_type, sub_type, fluid_id, volume_m3, unit_price, price_unit_m3, reference) VALUES (?,1,?,?,?,?,?,?,?)', [id, f.type || 'receipt', f.sub || 'Whole mud from mud plant', f.fluid === undefined ? c.obm : f.fluid, f.bbl * BBL, f.price ?? null, f.price ? BBL : null, f.ref ?? null]);
  c.db._run('INSERT OR REPLACE INTO report_s2(report_id, engineer1_id, engineer2_id, operator_rep) VALUES (?,?,?,?)', [id, engineers[0] || null, engineers[1] || null, rep]);
  if (lines) c.db._run('INSERT OR REPLACE INTO report_dmr(report_id, engineering_json, me_rate) VALUES (?,?,?)', [id, JSON.stringify(lines), 100]);
  return id;
}
const book = async (bytes) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(bytes)); return wb; };
const val = (ws, ref) => { const v = ws.getCell(ref).value; return v && typeof v === 'object' && 'result' in v ? v.result : v && v.formula ? null : v; };

test('service ticket: quantities per day, KOC names, the price kept with the usage, and live formulas with their values', async () => {
  const c = await setup();
  report(c, day('2026-04', 1), { use: [[c.lime, 10, 2.5], [c.barite, 5, 90]] });
  report(c, day('2026-04', 30), { use: [[c.lime, 12.5, 2.5], [c.barite, 2, 80], [c.own, 34.333, 7], [c.own, 34.333, 7], [c.own, 34.333, 7]] });
  report(c, day('2026-05', 1), { use: [[c.lime, 99, 2.5]] });
  const d = c.db.getMonthlyTickets(c.w, '2026-04');
  assert.deepEqual(d.products.map((p) => [p.name, p.pack, p.price, p.qty]), [['Barite API 4.2 in Bulk', '1.0 MT', 90, 5], ['Barite API 4.2 in Bulk', '1.0 MT', 80, 2], ['Lime', '25 KG', 2.5, 22.5], ['SYN SPECIAL', '10 KG', 7, 103]]);
  near(d.totals.products, 450 + 160 + 56.25 + 721);
  assert.ok(d.checks.some((x) => /2 prices/.test(x.text)));
  assert.ok(d.checks.some((x) => x.level === 'missing' && /KOC description of SYN SPECIAL/.test(x.text)));
  const out = c.db.generateMonthlyTicket(c.w, '2026-04', 'service');
  assert.equal(out.filename, 'Service Ticket Well SYN-T Rig T April-2026.xlsx');
  const wb = await book(out.bytes); const m = wb.getWorksheet('MONTHLY CONSUMPTION'); const t = wb.getWorksheet('SERVICE TICKET');
  assert.equal(val(m, 'B15'), 'Barite API 4.2 in Bulk'); assert.equal(val(m, 'E15'), 5); assert.equal(val(m, 'AH17'), 12.5);
  assert.equal(m.getCell('AJ17').formula, 'SUM(E17:AI17)'); assert.equal(val(m, 'AJ17'), 22.5); near(val(m, 'AK75'), d.totals.products); near(val(t, 'I72'), d.totals.products);
  assert.equal(m.getColumn(35).hidden, true, 'April has no 31st'); assert.ok(!m.getColumn(34).hidden);
  assert.equal(val(t, 'C15'), null, 'no guess for the KOC description');
  assert.equal(val(m, 'P9'), null, 'a contract type is not a contract number');
});

test('31-day and 28-day months, and more products than the sample has rows', async () => {
  const c = await setup();
  const many = Array.from({ length: 45 }, (_, i) => c.db.saveProductMaster({ code: `M${i}`, name: `SYN P${String(i).padStart(2, '0')}`, category: 'Chemical', unit: 'sack', sg: 1, packaging: '1 KG', unit_price: 1 }));
  report(c, day('2026-01', 31), { use: many.map((id) => [id, 2, 1]) });
  report(c, day('2026-02', 28), { use: many.concat(Array.from({ length: 16 }, (_, i) => c.db.saveProductMaster({ code: `N${i}`, name: `SYN Q${i}`, category: 'Chemical', unit: 'sack', sg: 1, packaging: '1 KG', unit_price: 1 }))).map((id) => [id, 1, 1]) });
  const wb = await book(c.db.generateMonthlyTicket(c.w, '2026-01', 'service').bytes);
  const m = wb.getWorksheet('MONTHLY CONSUMPTION'); const t = wb.getWorksheet('SERVICE TICKET');
  assert.ok(!m.getColumn(35).hidden); near(val(t, 'I72'), 90);
  let seen = 0; for (let r = 12; r <= 71; r++) if (val(t, `A${r}`)) { seen++; assert.ok(!t.getRow(r).hidden, `row ${r} is shown`); }
  assert.equal(seen, 45);
  assert.throws(() => c.db.generateMonthlyTicket(c.w, '2026-02', 'service'), /room for 60 products/);
  const e = (await book(c.db.generateMonthlyTicket(c.w, '2026-02', 'engineering').bytes)).getWorksheet('MONTHLY ENG WITH COST');
  assert.deepEqual([32, 33, 34, 35].map((n) => !!e.getColumn(n).hidden), [false, true, true, true]);
});

test('engineering ticket: one day per engineer of the report, days changed and people added on the page', async () => {
  const c = await setup();
  const L = (qty, rate = 100) => [{ description: 'Mud Engineer', qty, rate }];
  report(c, day('2026-03', 1), { engineers: [c.p1], lines: L(1) });
  report(c, day('2026-03', 2), { engineers: [c.p1, c.p2], lines: L(2) });
  report(c, day('2026-03', 3), { engineers: [c.p2], lines: L(4) });
  report(c, day('2026-03', 5), { engineers: [c.p2], lines: L(null) });
  let d = c.db.getMonthlyTickets(c.w, '2026-03');
  assert.deepEqual(d.engineers.map((e) => [e.name, e.position, e.rate, e.total]), [['Engineer One', 'Mud Engineer', 100, 2], ['Engineer Two', 'Mud Supervisor', 100, 3]]);
  const texts = d.checks.filter((x) => x.kind === 'engineering' || x.kind === 'all').map((x) => x.text).join('\n');
  assert.match(texts, /3 Mar 2026: 18.0 charges 4 days for 1 engineer/); assert.match(texts, /5 Mar 2026: 18.0 has no quantity/); assert.match(texts, /No daily report on 4 Mar 2026/);
  const key = d.engineers[0].key;
  d = c.db.saveMonthlyTicket(c.w, '2026-03', { header: { sof_eng: '77' }, engineers: { days: { [key]: { '2026-03-01': 0, '2026-03-10': 1, '2026-03-11': 1 } }, extra: [{ name: 'Extra', position: 'Lead', rate: 50, days: { '2026-03-31': 1 } }] } });
  assert.deepEqual(d.engineers.map((e) => e.total), [3, 3, 1]); near(d.totals.engineering, 650);
  const wb = await book(c.db.generateMonthlyTicket(c.w, '2026-03', 'engineering').bytes);
  const e = wb.getWorksheet('MONTHLY ENG WITH COST'); const g = wb.getWorksheet('MONTHLY ENGINEERING');
  near(val(e, 'AJ37'), 650); assert.equal(e.getCell('AJ37').formula, 'SUM(AK17:AK36)');
  assert.equal(val(e, 'AI19'), 1, 'the 31st'); assert.equal(val(g, 'AH19'), 1); assert.equal(val(g, 'AI17'), 3);
  assert.match(val(e, 'B39'), /SYN-T from 01-March-2026 to 31-March-2026 \(SOF NO : 77\)/);
});

test('OBM tracking: receipts of a day added up, backload at the list price, notes and lines typed', async () => {
  const c = await setup();
  report(c, day('2026-03', 1), { rep: 'Company Man', fluids: [{ bbl: 100, price: 20, ref: 'DN-1' }, { bbl: 50.5, price: 20, ref: 'DN-1' }, { bbl: 10, price: 20, ref: 'Mud conversion' }, { bbl: 5, sub: 'Water', fluid: null }] });
  report(c, day('2026-03', 9), { fluids: [{ type: 'transfer_out', sub: 'Backload to mud plant', bbl: 30 }, { type: 'transfer_out', sub: 'Disposal', bbl: 7 }, { type: 'transfer_out', sub: 'Backload to mud plant', bbl: 8, fluid: null }] });
  let d = c.db.getMonthlyTickets(c.w, '2026-03');
  assert.deepEqual(d.obm.in.map((l) => [l.note, l.type, l.mw, l.rate, l.volume]), [['DN-1', '11.0 ppg OBM , OWR 80/20 with BARITE 4.2 SG (NEW)', 11, 20, 150.5], [null, '11.0 ppg OBM , OWR 80/20 with BARITE 4.2 SG (NEW)', 11, 20, 10]]);
  assert.deepEqual(d.obm.out.map((l) => [l.volume, l.rate, l.include]), [[30, 20, true], [8, null, false]]);
  near(d.totals.obm_in, 3210); near(d.totals.obm_out, 600); assert.equal(d.header.company_man, 'Company Man');
  d = c.db.saveMonthlyTicket(c.w, '2026-03', { obm: { note: { [d.obm.in[1].key]: 'DN-2' }, extra: [{ side: 'in', date: '2026-03-20', note: 'DN-3', type: 'Another mud', mw: 9, rate: 10, volume: 12 }] } });
  assert.equal(d.checks.filter((x) => /Delivery note/.test(x.text)).length, 0); assert.equal(d.checks.filter((x) => /Loading note/.test(x.text)).length, 1);
  const t = (await book(c.db.generateMonthlyTicket(c.w, '2026-03', 'obm').bytes)).getWorksheet('OBM Tracking sheet');
  assert.match(t.getCell('E12').formula, /OBM_Price/); assert.equal(val(t, 'E12'), 20); assert.equal(val(t, 'E14'), 10); assert.ok(!t.getCell('E14').formula, 'a mud not on the list keeps its typed rate');
  near(val(t, 'G73'), 3330); near(val(t, 'N73'), 600); assert.equal(val(t, 'F80'), 'Company Man');
});

test('typed fields: contract and signers go on to the next month, numbers of the month are only suggested; well file and rights', async () => {
  const c = await setup();
  report(c, day('2026-03', 1)); report(c, day('2026-04', 1));
  c.db.saveMonthlyTicket(c.w, '2026-03', { from: '2026-03-05', header: { contract: '555', superintendent: 'Sup', job_no: 'J1', sof_service: '9' }, crane: 40 });
  assert.equal(c.db.getMonthlyTickets(c.w, '2026-03').from, '2026-03-05');
  const n = c.db.getMonthlyTickets(c.w, '2026-04');
  assert.deepEqual([n.header.contract, n.header.superintendent, n.header.job_no, n.header.sof_service, n.crane, n.suggest.job_no], ['555', 'Sup', null, null, null, 'J1']);
  assert.throws(() => c.db.getMonthlyTickets(c.w, '2026-13'), /Choose the month/);
  assert.throws(() => c.db.generateMonthlyTicket(c.w, '2026-04', 'x'), /Choose the service/);
  assert.deepEqual(['getMonthlyTickets', 'saveMonthlyTicket', 'generateMonthlyTicket', 'previewMonthlyTicket'].map((k) => PERMS[k]), ['read', 'edit', 'read', 'read']);
  const d2 = await MudDatabase.open(null); d2.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  d2.importWellFile(c.db.exportWellFile(c.w).bytes);
  const w2 = d2._scalar("SELECT id FROM wells WHERE name = 'SYN-T'");
  assert.equal(d2.getMonthlyTickets(w2, '2026-03').header.contract, '555');
  const p = c.db.previewMonthlyTicket(c.w, '2026-03', 'service');
  assert.deepEqual(p.pages.map((x) => x.name), ['SERVICE TICKET', 'MONTHLY CONSUMPTION']); assert.match(p.pages[1].html, /5-Mar-26/);
});

test('the templates hold no figures, numbers or names of the sample files', () => {
  const dir = path.join(__dirname, '..', 'src', 'stage2', 'ticket-templates');
  for (const f of fs.readdirSync(dir)) for (const e of readZip(fs.readFileSync(path.join(dir, f)))) {
    if (!/worksheets\/sheet\d+\.xml$/.test(e.name)) continue;
    const x = e.data.toString('utf8');
    assert.ok(!/<f\b/.test(x), `${f} ${e.name} has a formula`);
    assert.ok(!/<c\b[^>]*>\s*<v>/.test(x.replace(/<c\b[^>]*t="s"[^>]*>\s*<v>/g, '')), `${f} ${e.name} has a number`);
  }
  assert.equal(kocProduct('Mica F').name, 'Mica Fine'); assert.equal(kocProduct('Unknown'), null);
});
