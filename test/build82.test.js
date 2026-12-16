'use strict';
// Build 82: the second fluid of 10.0 with a mud programme specification of its own and printed on the DMR (a page of
// its own, or the free check columns); the whole mud received shown in the active volume balance and the inventory
// page; activities of the user in 1.0 Current activity.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { buildDmrWell, PPG } = require('./dmr-fixture');
const { Workbook } = require('../src/services/xlsxfill');
const { sheetHtml } = require('../src/services/xlsxhtml');

const PROG = {
  id: 9, revision_no: 1, status: 'Approved',
  rows: [
    { id: 11, hole_section: '12-1/4"', mud_system: 'KCl polymer WBM', start_md_m: 600, end_md_m: 1450, mw_min_kgm3: 9 * PPG, mw_max_kgm3: 9.4 * PPG, ph_min: 9, ph_max: 10 },
    { id: 12, hole_section: '8-1/2"', mud_system: 'OBM 80/20', start_md_m: 1450, end_md_m: 2000, mw_min_kgm3: 11 * PPG, mw_max_kgm3: 11.5 * PPG, owr: '75/25-85/15' },
  ],
};
async function well() {
  const w = await buildDmrWell({ fluid: 'OBM' });
  w.db.currentMudProgramme = () => PROG;
  // Fluid 2: the WBM still in the reserve, 2 checks (one out of its programme range).
  const m = w.db.getReportMud(w.r2);
  w.db.saveReportMud(w.r2, { ...m, fluid2: { fluid_type: 'WBM', base_sg: 1, lgs_sg: 2.6, hgs_sg: 4.2,
    checks: [{ time: '07:00', source: 'Reserve 1', mw: 9.2 * PPG, fv: 45, r600: 40, r300: 25, ph: 9.5, cl: 30000 }, { time: '19:00', mw: 9.8 * PPG, r600: 42, r300: 26, ph: 10.5 }] } });
  return w;
}
const open = (bytes) => { const wb = new Workbook(Buffer.from(bytes)); return { wb, T: (sheet, ref) => wb.sheet(sheet).text(ref, wb.sst) ?? '' }; };

test('Fluid 2 is checked against the programme interval of its fluid type, or the interval chosen for it', async () => {
  const { db, r2 } = await well();
  const m = db.getReportMud(r2);
  assert.equal(m.spec2.how, 'fluid'); assert.equal(m.spec2.interval.id, 11);
  const st = m.check.fluid2.calc.map((x) => x.spec);
  assert.equal(st[0].mw.status, 'ok'); assert.equal(st[1].mw.status, 'high'); assert.equal(st[1].ph.status, 'high');
  assert.ok(m.check.warnings.some((w) => w.fluid === 2 && /Fluid 2 \(.*\), check 2: out of the mud programme specification: Mud weight above maximum, pH above maximum/.test(w.message)), JSON.stringify(m.check.warnings));
  // The interval chosen for Fluid 2 is saved with it and carried to the next report.
  db.saveReportMud(r2, { ...m, fluid2: { ...m.fluid2, interval_id: 12 } });
  const m2 = db.getReportMud(r2);
  assert.equal(m2.fluid2.interval_id, 12); assert.equal(m2.spec2.how, 'interval'); assert.equal(m2.spec2.interval.id, 12);
  assert.equal(m2.check.fluid2.calc[0].spec.mw.status, 'low');
  const v = db.validateReportMud(r2, { ...m2, fluid2: { ...m2.fluid2, interval_id: null } });
  assert.equal(v.spec2.interval.id, 11);
  assert.equal(db.getMudSpec2(r2, { fluid_type: 'WBM', interval_id: null }).interval.id, 11);
  const r3 = db.saveReport({ well_id: db.getReport(r2).well_id, report_no: 3, report_date: '2027-03-03', mud_type: 'OBM' });
  assert.equal(db.getReportMud(r3).fluid2.interval_id, 12);
});

test('both fluids in one DMR: Fluid 2 on a page of its own in the layout of its fluid type', async () => {
  const { db, r2 } = await well();
  const out = db.generateDmr(r2);
  assert.equal(out.fluid2.page, true); assert.equal(out.fluid2.format, 'WBM');
  assert.ok(!out.warnings.some((w) => /is not printed/.test(w)));
  const { wb, T } = open(out.bytes);
  const wbXml = wb.entries.find((e) => e.name === 'xl/workbook.xml').data.toString('utf8');
  // Build 83: DMR 2A is the WBM one (Fluid 2 here) and comes first, DMR 2B the OBM one.
  assert.deepEqual([...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((x) => x[1]), ['DMR Fluid 2', 'DMR', 'Inventory', 'Info', 'Version History']);
  assert.match(wbXml, /<definedName name="_xlnm.Print_Area" localSheetId="0">'DMR Fluid 2'!\$A\$1:\$BS\$118<\/definedName>/);
  assert.match(wbXml, /localSheetId="1">DMR!/); assert.match(wbXml, /localSheetId="2">Inventory!/);
  assert.equal(T('DMR Fluid 2', 'BB2'), '2A'); assert.equal(T('DMR Fluid 2', 'BL7'), '2A'); assert.equal(T('DMR', 'BB2'), '2B'); assert.equal(T('DMR', 'BL7'), '2B');
  const sel = (sheet) => /tabSelected="1"/.test(wb.entries.find((e) => e.name === wb.sheetFiles[sheet]).data.toString('utf8'));
  assert.equal(sel('DMR Fluid 2'), true); assert.equal(sel('DMR'), false, 'one selected sheet');
  // Page 1: the OBM checks; page 2: the WBM checks in the WBM rows (pH on row 60), the plan of its interval, red out of spec.
  assert.equal(T('DMR', 'P41'), '11.20');
  assert.equal(T('DMR Fluid 2', 'P41'), '9.20'); assert.equal(T('DMR Fluid 2', 'U41'), '9.80'); assert.equal(T('DMR Fluid 2', 'P60'), '9.50');
  assert.equal(T('DMR Fluid 2', 'P36'), 'KCl polymer WBM'); assert.equal(T('DMR Fluid 2', 'AE41'), '9.00 - 9.40'); assert.equal(T('DMR Fluid 2', 'AB11'), 'KCl polymer WBM');
  assert.match(T('DMR Fluid 2', 'A35'), /Fluid 2 \(WBM\)/);
  assert.equal(T('DMR Fluid 2', 'H8'), T('DMR', 'H8'), 'same report header');
  const styles = wb.entries.find((e) => e.name === 'xl/styles.xml').data.toString('utf8');
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g);
  const fonts = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)[1].match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g);
  const font = (ref) => fonts[Number(xfs[Number(wb.sheet('DMR Fluid 2').style(ref))].match(/fontId="(\d+)"/)[1])];
  assert.match(font('U41'), /FFC00000/); assert.doesNotMatch(font('P41'), /FFC00000/);
  // A normal workbook: Excel's reader opens it; the preview shows three pages.
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(out.bytes));
  assert.equal(x.getWorksheet('DMR Fluid 2').getCell('P41').value, '9.20');
  const p = db.previewDmr(r2);
  assert.deepEqual(p.pages.map((pg) => pg.name), ['DMR 2A · Fluid 2 (WBM)', 'DMR 2B · Fluid 1 (OBM)', 'Inventory']);
  assert.match(p.pages[0].html, /9\.80/);
  assert.ok(sheetHtml(Buffer.from(out.bytes), 'DMR Fluid 2').width > 100);
});

test('both fluids in one DMR: Fluid 2 in the free check columns, or not printed', async () => {
  const { db, r2 } = await well();
  // Fluid 1 has 2 checks: one column left for Fluid 2.
  const c = db.generateDmr(r2, { fluid2: 'columns' });
  const { wb, T } = open(c.bytes);
  assert.ok(!wb.sheetFiles['DMR Fluid 2']);
  assert.equal(T('DMR', 'Z35'), 'Fluid 2'); assert.equal(T('DMR', 'Z41'), '9.20'); assert.match(T('DMR', 'Z36'), /KCl polymer WBM \(Fluid 2\)/);
  assert.ok(c.warnings.some((w) => /2 checks; 1 fit/.test(w)));
  assert.ok(c.warnings.some((w) => /printed in the OBM rows/.test(w)));
  const none = db.generateDmr(r2, { fluid2: 'none' });
  assert.ok(none.warnings.some((w) => /is not printed/.test(w)));
  assert.equal(open(none.bytes).T('DMR', 'Z41'), '');
});

test('1.0 Current activity: activities typed by the user are offered on the next reports', async () => {
  const { db, r2, wellId } = await well();
  const s = db.getReportS2(r2);
  assert.ok(!s.lookups.activities.includes('Displacing to OBM'));
  db.saveReportS2(r2, { ...s.s2, activity: 'Displacing to OBM' });
  assert.equal(db.getReportS2(r2).s2.activity, 'Displacing to OBM');
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-03-03', mud_type: 'OBM' });
  const L = db.getReportS2(r3).lookups.activities;
  assert.ok(L.includes('Displacing to OBM')); assert.equal(L[0], 'Drilling');
  assert.equal(L.filter((a) => a.toLowerCase() === 'drilling').length, 1);
});
