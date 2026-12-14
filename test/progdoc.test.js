'use strict';
// "Read a programme document": one PDDP read for everything — well details from the label / value grid,
// hole sections of a sidetrack (existing casing, window, open hole with a completion size), formation tops,
// a mud programme made from the mud weights when there is none, and every chapter kept with the well.
const test = require('node:test');
const assert = require('node:assert');
const { MudDatabase } = require('../src/db');
const D = require('../src/services/document');
const X = require('../src/services/extract');
const PD = require('../src/services/progdoc');
const { makePdf, row } = require('./pdfmaker');

async function adminDb() {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}

// A sidetrack PDDP laid out like the issued ones: well data grid, directional grid, logs table giving the hole
// sizes, casing table with a remark column (existing strings, window) whose last row is printed far below a tall
// remark, formation tops with a TD row on a different mud system.
function sidetrackPdf() {
  const kv = (y, a, b, c, d) => row(y, [[60, a], [200, b], [330, c], [480, d]], 7);
  const p1 = [
    { x: 200, y: 20, text: 'Pre-Drilling Data Package', size: 12 },
    { x: 40, y: 50, text: '1. Well Objectives', size: 11 },
    ...kv(70, 'Field', 'ZF', 'Area', '-'),
    ...kv(84, 'AFE Well Name', 'XY-0101ST1', 'Rig Name', 'RIG-7'),
    ...kv(98, 'Well Type', 'SP', 'Slot No.', '-'),
    ...kv(112, 'Well Extension', 'ST1', 'Surface UTM (WGS84) E.', '700100'),
    ...kv(126, 'Primary Target Formation', 'MB', 'Surface UTM (WGS84) N.', '3200200'),
    ...kv(140, 'Total Drilling Depth (TVD) (FT)', '7600', 'Total Drilling Depth (MD) (FT)', '11000'),
    { x: 40, y: 170, text: '2. Directional & Completion Data', size: 11 },
    ...row(190, [[60, 'Survey Instrument'], [200, 'Gyro/MWD'], [330, 'Survey Interval'], [480, '90']], 7),
    ...row(204, [[60, 'Directional Drilling Vendor'], [200, 'Acme DD']], 7),
    { x: 40, y: 240, text: '3. Logs', size: 11 },
    ...row(260, [[40, 'Open'], [90, 'Wireline']], 6), ...row(266, [[40, 'Hole'], [90, 'Logging'], [200, 'MWD/LWD Logging Tools']], 6), ...row(272, [[40, 'Size'], [90, 'Tools']], 6),
    ...row(286, [[40, '8-1/2"'], [90, '-'], [200, 'GR,RES']], 6),
    ...row(298, [[40, '6-1/8"'], [90, '-'], [200, 'GR,RES,DEN']], 6),
    { x: 520, y: 830, text: '1 of 3', size: 6 },
  ];
  const p2 = [
    { x: 200, y: 20, text: 'Pre-Drilling Data Package', size: 12 },
    { x: 40, y: 50, text: '5. Casing', size: 11 },
    ...row(70, [[110, 'SET AT IN']], 6), ...row(76, [[115, 'FT']], 6),
    ...row(82, [[30, 'SIZES'], [70, 'TYPE'], [160, 'FORMATION'], [230, 'GRADE'], [270, 'WEIGHT(PPF)'], [450, 'Remark']], 6),
    ...row(88, [[110, 'MD'], [132, 'TVD']], 6),
    ...row(104, [[30, '18-5/8"'], [70, 'Surface'], [110, '1200'], [132, '-'], [230, 'K-55'], [270, '87.5'], [450, 'Existing Old Casing.']], 6),
    ...row(124, [[30, '13-3/8"'], [70, 'Intermed.'], [110, '5500'], [132, '-'], [230, 'K-55'], [270, '68'], [450, 'Existing Old Casing']], 6),
    ...row(144, [[30, '9-5/8"'], [70, 'Production'], [110, '5500'], [132, '-'], [230, 'L-80'], [270, '43.5'], [450, 'Existing Old 9-5/8" casing.']], 6),
    ...row(164, [[30, '7"'], [70, 'Liner'], [110, '9500'], [132, '7590'], [160, 'MB'], [230, 'L-80'], [270, '26'], [450, 'Window at 5500 ft MD.']], 6),
    ...[176, 186, 196, 206, 216, 226, 236].map((y) => ({ x: 450, y, text: 'Window shoe may need strengthening', size: 6 })),
    ...row(296, [[30, '4-1/2"'], [70, 'Open Hole'], [110, '11000'], [132, '7600'], [160, 'MB'], [450, '6-1/8" open hole, 4-1/2" screens']], 6),
    { x: 40, y: 330, text: 'General Remarks', size: 6 },
    { x: 40, y: 360, text: '6. Seismic Horizons & Formation Tops', size: 11 },
    ...row(380, [[40, 'Formation'], [100, 'Drilling'], [150, 'TVD'], [220, 'Mud'], [280, 'Mud Type']], 6),
    ...row(386, [[40, 'Top'], [100, 'Depth(ft)'], [150, 'Depth(ft)'], [220, 'Weight(ppg))']], 6),
    ...row(400, [[40, 'ALPHA'], [100, '6000'], [150, '5990'], [220, '11.5-13.0'], [280, 'OBM (70:30) BARITE']], 6),
    ...row(414, [[40, 'BETA'], [100, '7400'], [150, '6950'], [220, '11.5-13.0'], [280, 'OBM (70:30) BARITE']], 6),
    ...row(428, [[40, 'MB'], [100, '9400'], [150, '7580'], [220, '11.5-13.0'], [280, 'OBM (70:30) BARITE']], 6),
    ...row(438, [[280, 'KCL Polymer (non-']], 6), ...row(442, [[40, 'TD'], [100, '10999'], [150, '7599'], [220, '8.8-9.2']], 6), ...row(446, [[280, 'damaging)']], 6),
    { x: 40, y: 470, text: 'Gas Hazards', size: 6 }, { x: 160, y: 470, text: '-', size: 6 },
    { x: 520, y: 830, text: '2 of 3', size: 6 },
  ];
  const p3 = [
    { x: 200, y: 20, text: 'Pre-Drilling Data Package', size: 12 },
    { x: 40, y: 50, text: '8. Completion Details', size: 11 },
    ...row(70, [[100, 'Completion type'], [400, 'ESP']], 7),
    ...row(90, [[100, 'Tubing Size'], [400, '3-1/2"']], 7),
    { x: 100, y: 120, text: '1. ESP completion with 3-1/2" tubing', size: 7 },
    { x: 100, y: 132, text: '2. X-mas tree to be provided by the client', size: 7 },
    { x: 520, y: 830, text: '3 of 3', size: 6 },
  ];
  return makePdf([p1, p2, p3]);
}

test('a sidetrack PDDP: existing casing, the window, the open hole and its completion size', async () => {
  const doc = await D.readPdf(sidetrackPdf());
  const [x] = X.extractPddp(doc);
  // The strings already in the well are not hole sections: the first drilled section names them.
  assert.deepEqual(x.sections.map((s) => [s.hole_size, s.start, s.td, s.casing_size]), [[8.5, 5500, 9500, 7], [6.125, 9500, 11000, null]]);
  assert.match(x.sections[0].remarks, /Drilled from 5500 ft\. Existing casing in the well: 18-5\/8" Surface 87\.5 ppf K-55 at 1200 ft; 13-3\/8" Intermed\. 68 ppf K-55 at 5500 ft; 9-5\/8" Production 43\.5 ppf L-80 at 5500 ft/);
  assert.ok(x.notes.some((n) => /3 existing casing strings/.test(n)));
  // The last casing line, printed well below the tall remark above it, is still read; 4-1/2" is the completion.
  assert.match(x.sections[1].remarks, /Completion 4-1\/2"/);
  assert.equal(x.sections[1].mud_system, 'KCL Polymer (non-damaging)');
  assert.deepEqual([x.sections[0].mud_weight_min, x.sections[0].mud_weight, x.sections[1].mud_weight_min, x.sections[1].mud_weight], [11.5, 13, 8.8, 9.2]);
  assert.ok(!/TD/.test(x.sections[1].formations || ''));
  // No mud programme tables: the intervals come from the mud weights per section.
  const mp = X.mudprogForImport(doc);
  assert.equal(mp.sheets.length, 1);
  assert.deepEqual(mp.sheets[0].rows.slice(1).map((r) => [r[1], r[2], r[3], r[4], r[5], r[13]]), [['OBM (70:30) BARITE', 5500, 9500, 11.5, 13, '70:30'], ['KCL Polymer (non-damaging)', 9500, 11000, 8.8, 9.2, null]]);
  assert.match(mp.notes[0], /No mud programme tables/);
});

test('well details and chapters: label / value grids, page furniture left out, list items are not chapters', async () => {
  const doc = await D.readPdf(sidetrackPdf());
  const r = PD.readProgrammeDocument(doc, 'ft');
  assert.deepEqual(r.chapters.map((c) => c.no), ['1', '2', '3', '5', '6', '8']);
  const well = Object.fromEntries(r.well.map((f) => [f.key, f.value]));
  assert.equal(well.name, 'XY-0101ST1');
  assert.equal(well.rig_name, 'RIG-7');
  assert.equal(well.field, 'ZF');
  assert.equal(well.well_type, 'Sidetrack');
  assert.equal(Math.round(well.planned_td_m * 1000) / 1000, Math.round(11000 * 0.3048 * 1000) / 1000);
  assert.equal(well.location, 'Surface UTM (WGS84) E 700100, N 3200200');
  const pairs = (no) => Object.fromEntries(r.chapters.find((c) => c.no === no).pairs.map((p) => [p.label, p.value]));
  assert.equal(pairs('2')['Survey Instrument'], 'Gyro/MWD');
  assert.equal(pairs('2')['Directional Drilling Vendor'], 'Acme DD');
  assert.equal(pairs('8')['Tubing Size'], '3-1/2"');
  assert.equal(pairs('1').Area, '');
  // Table lines (casing, formation tops) give no pairs; their text is kept in the chapter.
  assert.deepEqual(Object.keys(pairs('5')).filter((k) => k !== 'General Remarks'), []);
  assert.match(r.chapters.find((c) => c.no === '5').text, /Window shoe may need strengthening/);
  assert.ok(!r.chapters.some((c) => /Pre-Drilling Data Package|\d of 3/.test(c.text)));
});

test('read once, import everything: a new well with its programme, formations, mud programme and information', async () => {
  const db = await adminDb();
  const r = await db.programmeDocRead(null, { name: 'XY-0101ST1 PDDP.pdf', bytes: sidetrackPdf() });
  const found = Object.fromEntries(r.parts.map((p) => [p.module, p.found ? p.summary.valid : 0]));
  assert.deepEqual(found, { pddp: 2, formations: 3, mudprog: 2, bha: 0 });
  assert.ok(r.well.every((f) => f.apply));
  assert.throws(() => db.programmeDocApply(r.token, { well: { rig_name: 'RIG-7' } }), /needs a name/);
  const vals = Object.fromEntries(r.well.map((f) => [f.key, f.value]));
  const a = db.programmeDocApply(r.token, { well: vals });
  for (const p of r.parts.filter((x) => x.found)) await db.importCommit(p.token, { ...p.setup, mode: 'valid' });
  const w = db.getWellMaster(a.wellId);
  assert.deepEqual([w.name, w.rig_name, w.field, w.well_type], ['XY-0101ST1', 'RIG-7', 'ZF', 'Sidetrack']);
  const prog = db.currentProgramme(a.wellId);
  assert.equal(prog.status, 'Draft');
  assert.deepEqual(prog.rows.map((s) => Math.round((s.hole_size_mm / 25.4) * 1000) / 1000), [8.5, 6.125]);
  assert.equal(db.currentMudProgramme(a.wellId).rows.length, 2);
  assert.equal(db.currentFormationSet(a.wellId).rows.length, 3);
  const docs = db.listProgrammeDocs(a.wellId);
  assert.equal(docs.length, 1);
  const d = db.getProgrammeDoc(docs[0].id);
  assert.ok(d.data.chapters.some((c) => c.title === 'Completion Details'));
  assert.ok(db.listImportHistory({ wellId: a.wellId }).length >= 3);

  // Read again for the same well: the values already in the well are not ticked; the same ones say so.
  const again = await db.programmeDocRead(a.wellId, { name: 'XY-0101ST1 PDDP.pdf', bytes: sidetrackPdf() });
  assert.ok(again.well.every((f) => !f.apply && f.same));
  db.deleteProgrammeDoc(docs[0].id);
  assert.equal(db.listProgrammeDocs(a.wellId).length, 0);
});
