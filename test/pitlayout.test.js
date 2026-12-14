'use strict';
// Mud pit configuration: pit roles (Active, Reserve, Storage) and pit layouts imported from PDF, Word and Excel.
// Synthetic layouts only, drawn the way rig layouts are: names over or under the tanks, capacities in the boxes.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { MudDatabase } = require('../src/db');
const P = require('../src/services/pitlayout');
const { makePdf } = require('./pdfmaker');

const BBL = 0.158987294928;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const byName = (r) => Object.fromEntries(r.pits.map((p) => [p.name, p]));
const bbl = (p) => Math.round((p.rated_capacity_m3 / BBL) * 10) / 10;

async function setup() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-P', well_number: '1', rig_name: 'Rig P', client_name: 'Op', contractor_name: 'DC', field: 'F', location: 'L', country: 'X', contract_ref: 'C', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  return { db, wellId };
}

test('names and values are read from the words used on rig layouts, OCR slips included', () => {
  const one = (t) => P.parse(t).entries[0];
  assert.equal(one('RES# 12 250 BBLS').name, 'RES# 12');
  near(one('RES# 12 250 BBLS').v.cap, 250 * BBL);
  assert.equal(one('Suction-1 #B 264.5 BBLS').name, 'Suction-1 #B');
  near(one('CAP=264 BBL Reserve 4').v.cap, 264 * BBL);
  const r = one('Reserve Tank #11: LxWxH: 19.2x9.9x9.0');
  near(r.v.dims.l, 19.2 * 0.3048); near(r.v.dims.h, 9.0 * 0.3048);
  const s = one('Desander 21.15bbl/ft 1.76bbl/in 190.4BBLS');
  assert.deepEqual([s.v.per_ft, s.v.per_in], [21.15, 1.76]);
  near(s.v.cap, 190.4 * BBL);
  // OCR: "bblsfin" for bbls/in, "145hbls", "#i" for #1, "5008BLS" for 500BBLS.
  assert.equal(one('Pill 1.51 bblsfin').v.per_in, 1.51);
  near(P.values('145hbls').v.cap, 145 * BBL);
  assert.equal(one('Reserve#i').name, 'Reserve#1');
  near(one('WT-#6 5008BLS').v.cap, 500 * BBL);
  // Two names in one text box, and things that are not pits.
  assert.equal(P.parse('PREMIX TANK-1 (1 Agitator 10 HP) & PREMIX TANK-2 (1 Agitator 15 HP)').entries.length, 2);
  assert.equal(P.parse('Totco Tank 7').entries.length, 0);
  assert.equal(P.parse('Mix Pumps').entries.length, 0);
  // Roles from the kind of pit.
  assert.equal(P.kindOf('SUCT# 1').role, 'Active');
  assert.equal(P.kindOf('Inter #2').role, 'Active');
  assert.equal(P.kindOf('Premix #1').role, 'Reserve');
  assert.equal(P.kindOf('WT-#3').role, 'Storage');
});

test('a PDF drawing: names over the boxes, capacities under them, totals kept apart', async () => {
  const items = [
    { x: 40, y: 60, text: 'TANK LAYOUT RIG X-1', size: 12 },
    { x: 40, y: 100, text: 'SAND' }, { x: 40, y: 110, text: 'TRAP' }, { x: 40, y: 120, text: '70 BBLS' },
    { x: 110, y: 100, text: 'SUCT# 1' }, { x: 110, y: 110, text: '250 BBLS' },
    { x: 180, y: 100, text: 'SUCT# 2' }, { x: 180, y: 110, text: '250 BBLS' },
    { x: 250, y: 100, text: 'PREMIX# 1' }, { x: 250, y: 110, text: '200 BBLS' },
    { x: 110, y: 160, text: 'RES# 1' }, { x: 110, y: 170, text: '300 BBLS' },
    { x: 180, y: 160, text: 'RES# 2' }, { x: 180, y: 170, text: '300 BBLS' },
    { x: 40, y: 230, text: 'TRIP TANK' }, { x: 40, y: 240, text: '60 BBLS' },
    { x: 300, y: 300, text: 'MUD PIT VOLUMES' },
    { x: 300, y: 312, text: '1. ACTIVE VOLUME - 630 BBLS' },
    { x: 300, y: 324, text: '2. RESERVE VOLUME - 800 BBLS' },
  ];
  const r = await P.extractPitLayout('layout.pdf', makePdf([items]));
  const p = byName(r);
  assert.deepEqual(Object.keys(p).sort(), ['Premix #1', 'Res #1', 'Res #2', 'Sand Trap', 'Suct #1', 'Suct #2', 'Trip Tank']);
  assert.equal(bbl(p['Sand Trap']), 70);
  assert.equal(bbl(p['Res #2']), 300);
  assert.equal(p['Suct #1'].role, 'Active');
  assert.equal(p['Premix #1'].role, 'Reserve');
  near(r.stated.active / BBL, 630);
  near(r.stated.reserve / BBL, 800);
  const sum = (role) => r.pits.filter((x) => x.role === role).reduce((a, x) => a + x.rated_capacity_m3, 0) / BBL;
  near(sum('Active'), 630, 1e-3);
  near(sum('Reserve'), 800, 1e-3);
});

test('an Excel layout with merged cells: name in one row, CAP= in the row under it', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.mergeCells('E1:N2'); ws.getCell('E1').value = 'Mud Tanks Lay Out - Rig Y';
  ws.mergeCells('D8:E8'); ws.getCell('D8').value = 'Reserve 2';
  ws.mergeCells('D9:E9'); ws.getCell('D9').value = 'CAP=264 BBL';
  ws.mergeCells('F8:G8'); ws.getCell('F8').value = 'Reserve 1';
  ws.mergeCells('F9:G9'); ws.getCell('F9').value = 'CAP=264 BBL';
  ws.getCell('B8').value = 'Slug Tank'; ws.getCell('B9').value = 'CAP=100 BBL';
  ws.getCell('B15').value = 'Sunction 1'; ws.getCell('B16').value = 'CAP=212 BBL';
  ws.getCell('D15').value = 'Water Tank'; ws.getCell('D16').value = 'CAP=500 BBL';
  const r = await P.extractPitLayout('layout.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  const p = byName(r);
  assert.deepEqual(Object.keys(p).sort(), ['Reserve 1', 'Reserve 2', 'Slug Tank', 'Sunction 1', 'Water Tank']);
  assert.equal(bbl(p['Reserve 2']), 264);
  assert.equal(p['Sunction 1'].role, 'Active');
  assert.equal(p['Sunction 1'].pit_type, 'Suction');
  assert.equal(p['Water Tank'].role, 'Storage');
});

test('a Word drawing: text boxes placed on the page, labels under their tanks', async () => {
  const emu = (cm) => Math.round(cm * 360000);
  const box = (x, y, w, h, lines) => `<w:r><w:drawing><wp:anchor><wp:positionH relativeFrom="column"><wp:posOffset>${emu(x)}</wp:posOffset></wp:positionH>`
    + `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(w)}" cy="${emu(h)}"/>`
    + `<a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>${lines.map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join('')}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
  const body = `<w:p>${box(0, 2, 3, 2.5, ['Capacity- 254 BBL', '29.88 BBL/FT', '2.5 BBL/INCH'])}${box(0.2, 5, 3, 0.8, ['SUCTION TANK'])}`
    + `${box(6, 2, 3, 2.5, ['Capacity- 189 BBL', '22.26 BBL/FT'])}${box(6.2, 5, 3.5, 0.8, ['INTERMEDIATE TANK'])}`
    + `${box(12, 2, 3, 2.5, ['Capacity- 81 BBL'])}${box(12.1, 5, 2.5, 0.8, ['SLUG TANK'])}</w:p>`
    + '<w:sectPr><w:pgSz w:w="15840" w:h="12240"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>';
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`);
  const r = await P.extractPitLayout('layout.docx', await zip.generateAsync({ type: 'nodebuffer' }));
  const p = byName(r);
  assert.deepEqual(Object.keys(p).sort(), ['Intermediate Tank', 'Slug Tank', 'Suction Tank']);
  assert.equal(bbl(p['Suction Tank']), 254);
  assert.equal(p['Suction Tank'].bbl_per_ft, 29.88);
  assert.equal(bbl(p['Intermediate Tank']), 189);
  assert.equal(bbl(p['Slug Tank']), 81);
  // Height from the capacity and the bbl per foot: 254 / 29.88 = 8.5 ft.
  near(p['Suction Tank'].height_m, (254 / 29.88) * 0.3048, 1e-3);
});

test('old .doc and .xls files are refused with a way forward', async () => {
  await assert.rejects(P.extractPitLayout('x.doc', Buffer.from('x')), /save it as \.docx/);
  await assert.rejects(P.extractPitLayout('x.xls', Buffer.from('x')), /save it as \.xlsx/);
});

test('pit role: Active, Reserve or Storage; Storage pits stay out of the active system on daily reports', async () => {
  const { db, wellId } = await setup();
  const save = (code, name, type, role, v) => db.savePit(wellId, { pit_code: code, name, pit_type: type, role, shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: v });
  const a = save('P1', 'Suction 1', 'Suction', 'Active', 20);
  const s = save('P2', 'Base oil', 'Storage', 'Storage', 15);
  const r = save('P3', 'Reserve 1', 'Reserve', 'Reserve', 10);
  // Role left out: from the pit type, as before.
  const t = save('P4', 'Trip tank', 'Trip tank', undefined, 0);
  const list = db.listPits(wellId);
  const role = Object.fromEntries(list.pits.map((p) => [p.name, p.role]));
  assert.deepEqual(role, { 'Suction 1': 'Active', 'Base oil': 'Storage', 'Reserve 1': 'Reserve', 'Trip tank': 'Reserve' });
  near(list.totals.active_system_m3, 20);
  assert.equal(list.totals.by_role.Storage.pits, 1);
  assert.deepEqual(list.options.roles, ['Active', 'Reserve', 'Storage']);
  assert.throws(() => save('P5', 'X', 'Reserve', 'Circulating', 0), /role must be one of/);
  // A pit typed Reserve but given the Active role circulates.
  db.savePit(wellId, { ...db.listPits(wellId).pits.find((p) => p.id === r), role: 'Active' });
  const rid = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-01-05' });
  const locs = db.getReportFluids(rid).check.locations;
  const sys = (id) => locs.find((l) => l.key === String(id)).system;
  assert.equal(sys(a), 'active');
  assert.equal(sys(r), 'active');
  assert.equal(sys(s), 'reserve');
  assert.equal(sys(t), 'reserve');
});

test('reviewed pits are saved in one go; a pit with the same name is updated, not added twice', async () => {
  const { db, wellId } = await setup();
  db.savePit(wellId, { pit_code: 'PIT-01', name: 'Suct #1', pit_type: 'Active', shape: 'Rectangular', length_m: 5, width_m: 2, height_m: 2, initial_volume_m3: 12, status: 'Active' });
  const res = db.importPits(wellId, [
    { name: 'Suct #1', role: 'Active', pit_type: 'Suction', rated_capacity_m3: 250 * BBL, match_id: db.listPits(wellId).pits[0].id },
    { name: 'Res #1', role: 'Reserve', pit_type: 'Reserve', rated_capacity_m3: 300 * BBL, length_m: 7, width_m: 2.9, height_m: 2.6 },
    { name: 'WT-1', role: 'Storage', pit_type: 'Storage', rated_capacity_m3: 500 * BBL },
  ]);
  assert.deepEqual(res, { added: 2, updated: 1 });
  const pits = db.listPits(wellId).pits;
  assert.deepEqual(pits.map((p) => [p.pit_code, p.name, p.role]), [['PIT-01', 'Suct #1', 'Active'], ['PIT-02', 'Res #1', 'Reserve'], ['PIT-03', 'WT-1', 'Storage']]);
  // The existing pit keeps its initial volume; its capacity is the manufacturer capacity from the layout.
  near(pits[0].initial_volume_m3, 12);
  near(pits[0].capacity_m3, 250 * BBL);
  assert.equal(pits[0].capacity_basis, 'manufacturer');
  // A new pit can be filled to its layout capacity until a working capacity is set.
  near(pits[1].working_capacity_m3, 300 * BBL);
  // All or nothing: one bad row saves none.
  assert.throws(() => db.importPits(wellId, [{ name: 'Res #2', role: 'Reserve' }, { name: '', role: 'Reserve' }]), /needs a name/);
  assert.equal(db.listPits(wellId).pits.length, 3);
});

test('a version 22 database gives every pit a role from its type', async () => {
  const { db, wellId } = await setup();
  db.savePit(wellId, { pit_code: 'A', name: 'A', pit_type: 'Suction', shape: 'Rectangular' });
  db.savePit(wellId, { pit_code: 'B', name: 'B', pit_type: 'Storage', shape: 'Rectangular' });
  db.savePit(wellId, { pit_code: 'C', name: 'C', pit_type: 'Slug', shape: 'Rectangular' });
  db._run('UPDATE mud_pits SET role = NULL');
  db.db.exec(require('../src/stage1/pits').V23_SQL.replace(/ALTER TABLE[^;]*;/, ''));
  assert.deepEqual(db._all('SELECT name, role FROM mud_pits ORDER BY name').map((x) => x.role), ['Active', 'Storage', 'Reserve']);
});
