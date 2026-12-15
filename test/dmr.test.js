'use strict';
// GENERATE DMR: the WBM / OBM workbook filled from a daily report, checked cell by cell against hand calculations.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { buildDmrWell, BBL, PSI } = require('./dmr-fixture');
const { Workbook } = require('../src/services/xlsxfill');

const open = (bytes) => {
  const wb = new Workbook(Buffer.from(bytes));
  const get = (sheet, ref) => wb.sheet(sheet).text(ref, wb.sst) ?? '';
  return { wb, D: (r) => get('DMR', r), I: (r) => get('Inventory', r) };
};
const n = (s) => Number(String(s).replace(/,/g, ''));

test('OBM report: header, volume balance, mud checks, products and costs', async () => {
  const { db, r1, r2 } = await buildDmrWell({ fluid: 'OBM' });
  db.saveDmr(r1, { project_id: 'PRJ-9', engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 300 }] });
  // Carried to the next report: project ID and the engineering line.
  const g = db.getDmr(r2);
  assert.equal(g.format, 'OBM'); assert.equal(g.carried, true); assert.equal(g.project_id, 'PRJ-9');
  assert.deepEqual(g.engineering, [{ description: 'Mud Supervisor-1', section_id: g.section_id, qty: 1, rate: 300 }]);
  // 18.0: earlier days of the service (cumulative = these + today) and the sections of the well to charge.
  assert.equal(g.prior.engineering['mud supervisor-1'].qty, 1);
  assert.ok(g.sections.some((x) => x.id === g.section_id));
  db.saveDmr(r2, { ...g, pump_pressure_kpa: 3200 * PSI, bhct_c: 80, treatment: 'Added barite.', comments: 'Drilled ahead.',
    engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 300 }, { description: 'Mud Engineer-2', qty: 1, rate: 200 }],
    services: [{ description: 'SCE package', qty: 1, rate: 150 }] });

  const out = db.generateDmr(r2);
  assert.equal(out.format, 'OBM');
  assert.equal(out.filename, 'SYN-DMR-1_Rig D_2027-03-02.xlsx');
  const { D, I } = open(out.bytes);
  // Header.
  assert.equal(D('N2'), 'OBM Daily Drilling Fluids Report');
  assert.equal(D('AB7'), 'PRJ-9'); assert.equal(D('AT7'), '3/2/2027'); assert.equal(D('BL7'), '2');
  assert.equal(D('H8'), 'SYN-DMR-1'); assert.equal(D('AB8'), 'Rig D'); assert.equal(D('H9'), 'Syn Operator');
  assert.equal(D('BL9'), (1800 / 0.3048).toFixed(1)); assert.equal(D('BL10'), (1790 / 0.3048).toFixed(1)); assert.equal(D('AT10'), '12.50/145.25');
  assert.equal(I('D8'), 'SYN-DMR-1'); assert.equal(I('L7'), 'PRJ-9');
  // Drill string from surface, casing, bit.
  assert.equal(D('A14'), '5" drill pipe'); assert.equal(D('Q14'), '5.000'); assert.equal(D('A16'), '6 1/2" drill collar'); assert.equal(D('AC16'), (84.6 / 0.3048).toFixed(1));
  assert.equal(D('AJ14'), '13-3/8" CSG'); assert.equal(D('AY15'), (1450 / 0.3048).toFixed(1)); assert.equal(D('AJ16'), '8.5" Hole');
  assert.equal(D('BL15'), '8.500'); assert.equal(D('BE18'), '5'); assert.equal(D('BL18'), '12');
  // TFA: 5 × 12/32 in + 1 × 14/32 in nozzles.
  const tfa = 5 * Math.PI / 4 * (12 / 32) ** 2 + Math.PI / 4 * (14 / 32) ** 2;
  assert.equal(D('BL21'), tfa.toFixed(3));

  // Active volume balance (bbl). Daily: 40 whole mud in, 5 to reserve, losses 3 + 2 + 1.5 from active pits.
  assert.equal(D('M30'), '40.00'); assert.equal(D('M32'), '5.00'); assert.equal(D('M25'), '', 'zero shown blank');
  assert.equal(D('AB25'), '3.00'); assert.equal(D('AB31'), '2.00'); assert.equal(D('AB26'), '1.50'); assert.equal(D('AB33'), '6.50');
  // Products: 5 sacks of 25 kg lime at SG 2.2; weight material: 60 sacks of 100 lb barite at SG 4.2.
  assert.equal(D('M26'), (5 * 25 / 2200 / BBL).toFixed(2)); assert.equal(D('M27'), (60 * 100 * 0.45359237 / 4200 / BBL).toFixed(2));
  const start = n(D('M24')); const adds = n(D('M31')); const outs = n(D('M34')); const loss = n(D('AB33')); const fin = n(D('AB34'));
  assert.ok(Math.abs(start + adds - outs - loss - fin) <= 0.011, 'balance closes');
  assert.equal(D('AB34'), D('AU27'), 'final active volume = total circulating volume');
  // Interval: report 1 took 30 bbl of the OBM received into the reserve that day (Build 82: booked as whole mud, so
  // 40 + 30 bbl of whole mud and nothing from reserve), 10 base oil, 5 water; 4 + 5 to reserve; 3 backloaded; reserve losses left out.
  assert.equal(D('P25'), ''); assert.equal(D('P30'), '70.00'); assert.equal(D('P28'), '10.00'); assert.equal(D('P29'), '5.00'); assert.equal(D('P32'), '9.00'); assert.equal(D('P33'), '3.00');
  assert.equal(D('AF24'), '6.00'); assert.equal(D('AF29'), '8.00'); assert.equal(D('AF27'), '1.00'); assert.equal(D('AF28'), '', 'zero shown blank'); assert.equal(D('AF33'), '21.50');
  assert.equal(D('AU31'), '6.50/1.00');
  assert.equal(n(D('AU34')).toFixed(2), (n(D('AU27')) + n(D('AU29'))).toFixed(2));

  // Mud check 1: 11.2 ppg, PV 24, YP 12, gels 8/15/19, POM 2.2 → excess lime 1.295 × 2.2 lb/bbl.
  assert.equal(D('P41'), '11.20'); assert.equal(D('U41'), (11.2 + 6 / 119.826427).toFixed(2));
  assert.equal(D('P44'), '24.0'); assert.equal(D('P45'), '12.0'); assert.equal(D('P46'), '60/36'); assert.equal(D('P49'), '8.0/15.0/19.0');
  assert.equal(D('P56'), '80/20'); assert.equal(D('P57'), '2.20'); assert.equal(D('P58'), (1.295 * 2.2).toFixed(2));
  assert.equal(D('P59'), '38000'); assert.equal(D('P67'), '650'); assert.equal(D('P68'), '0.70'); assert.equal(D('P69'), '4.00');
  // CaCl2 brine: salt mg/L = 1.565 × Cl; the labels name the salt.
  assert.equal(D('P64'), String(Math.round(1.565 * 38000))); assert.match(D('A63'), /^CaCl2 Wt\./); assert.match(D('A64'), /^CaCl2/);
  assert.equal(D('P80'), '0.81'); assert.equal(D('P81'), '2.60');

  // Product usage: barite, lime, then the whole mud used (40 bbl at 50; Build 84: used to date 30 + 40 bbl, as on the
  // inventory page).
  const pu = [37, 38, 39].map((r) => [D(`AJ${r}`), D(`AY${r}`), D(`BC${r}`), D(`BH${r}`), D(`BN${r}`)]);
  assert.deepEqual(pu[0], ['Barite', '60.00', '160.00', '12.50', '750.00']);
  assert.deepEqual(pu[1], ['Lime', '5.00', '15.00', '4.00', '20.00']);
  assert.deepEqual(pu[2].slice(1), ['40.00', '70.00', '50.00', '2000.00']);
  assert.equal(D('BH36'), 'Unit Cost (USD)');
  assert.equal(D('AJ53'), 'Added barite.'); assert.equal(D('AJ73'), 'Drilled ahead.');

  // Costs: today 750 + 20 + 2000; to date report 1 (1250 + 1280 + 40 + 5000) + today; engineering 300 + 200 per day.
  assert.equal(D('P107'), 'USD');
  assert.equal(D('P108'), '2770.00'); assert.equal(D('P109'), '10340.00'); assert.equal(D('P112'), '10340.00');
  assert.equal(D('P110'), '500.00'); assert.equal(D('P111'), '800.00'); assert.equal(D('P113'), '800.00');
  assert.equal(D('P114'), (2770 + 500 + 150).toFixed(2)); assert.equal(D('P115'), (10340 + 800 + 150).toFixed(2));
  assert.equal(I('G94'), '2770.00'); assert.equal(I('G101'), D('P115'));
  // Engineers, pumps, hydraulics.
  assert.equal(D('AD107'), 'Syn Engineer One'); assert.equal(D('AD109'), 'one@example.com'); assert.equal(D('AD110'), 'Syn Engineer Two');
  assert.equal(D('L101'), '6.500'); assert.equal(D('L102'), '12.000'); assert.equal(D('A102'), 'Stroke Length (in)'); assert.equal(D('L103'), '96.0'); assert.equal(D('L104'), '110');
  assert.equal(D('AR96'), '3200'); assert.equal(D('AT94'), (80 * 9 / 5 + 32).toFixed(1));
  assert.ok(n(D('AR97')) > 0); assert.ok(n(D('L91')) > 0); assert.match(D('L92'), /^\d+\/\d+\.\d$/); assert.match(D('AC92'), /^\d+\.\d\d\/\d+\.\d\d$/);
  assert.equal(D('AT91'), '100.0 - 140.0'); assert.equal(D('BM91'), String(Math.round(600 * 224.808943)));
  // 9.0: rotating weight, and the drilling / off-bottom torque in ft-lb (1 ft·lbf = 1.3558179483314004 N·m).
  assert.equal(D('AZ93'), 'Rotating Weight (lbf)'); assert.equal(D('BM93'), String(Math.round(550 * 224.808943)));
  assert.equal(D('AZ94'), 'Torque Drilling/Off-Btm (ft-lb)'); assert.equal(D('BM94'), `${Math.round(20000 / 1.3558179483314004)}/${Math.round(14000 / 1.3558179483314004)}`);
  assert.equal(D('AY97'), 'Shaker 1'); assert.equal(D('BF97'), '120/120/140/140'); assert.equal(D('AY105'), 'HS centrifuge'); assert.equal(D('BK105'), (1920 / 119.826427).toFixed(2));
  // Cuttings: 100 m drilled with an 8 1/2 in bit.
  assert.equal(D('AT104'), (100 / 0.3048).toFixed(1));
  assert.equal(D('AT105'), (Math.PI / 4 * (8.5 * 0.0254) ** 2 * 100 / BBL).toFixed(2));

  // Inventory page.
  const rows = Object.fromEntries([14, 15, 16, 17].map((r) => [I(`A${r}`), r]));
  const bar = rows.Barite; const emu = rows.Emulsifier;
  assert.equal(I(`K${bar}`), '300.00'); assert.equal(I(`O${bar}`), '400.00'); assert.equal(I(`U${bar}`), '60.00'); assert.equal(I(`W${bar}`), '160.00'); assert.equal(I(`Y${bar}`), '240.00'); assert.equal(I(`AA${bar}`), '750.00');
  assert.equal(I(`Q${emu}`), '1.00'); assert.equal(I(`S${emu}`), '1.00'); assert.equal(I(`Y${emu}`), '7.00');
  assert.equal(I('G67'), '40.00'); assert.equal(I('J67'), '70.00'); assert.equal(I('J72'), ''); assert.equal(I('X67'), '5.00'); assert.equal(I('AA72'), '8.00'); assert.equal(I('AA73'), '21.50');
  assert.equal(I('A76'), 'SCE package'); assert.equal(I('A87'), 'Mud Supervisor-1'); assert.equal(I('I87'), '2.00'); assert.equal(I('K87'), '300.00');
  assert.equal(I('M77'), 'Active 1'); assert.equal(I('M91'), 'Reserve 1');
  assert.equal(I('AA75'), 'Drilling'); assert.equal(I('AE75'), '18.00');

  // The file opens as a normal workbook with the four sheets.
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(out.bytes));
  assert.deepEqual(x.worksheets.map((w) => w.name), ['DMR', 'Inventory', 'Info', 'Version History']);
  assert.equal(String(x.getWorksheet('DMR').getCell('H8').value), 'SYN-DMR-1');
});

test('WBM report uses the WBM layout and water-based properties', async () => {
  const { db, r2 } = await buildDmrWell({ fluid: 'WBM' });
  const out = db.generateDmr(r2);
  assert.equal(out.format, 'WBM');
  const { D } = open(out.bytes);
  assert.equal(D('N2'), 'WBM Daily Drilling Fluids Report');
  assert.equal(D('P50'), '4.8'); assert.equal(D('P60'), '9.80'); assert.equal(D('P61'), '0.60');
  // Excess lime = 0.26 (Pm − Fw Pf), Fw = 0.88.
  assert.equal(D('P67'), (0.26 * (0.6 - 0.88 * 0.3)).toFixed(2));
  assert.equal(D('P65'), '32000'); assert.equal(D('P71'), '4.00');
  assert.equal(D('P59'), (15 / 2.853010174).toFixed(2));
  // The OBM layout can be chosen instead.
  assert.equal(db.generateDmr(r2, { format: 'OBM' }).format, 'OBM');
});

test('templates hold no data of the sample reports', async () => {
  const fs = require('fs'); const path = require('path');
  for (const f of ['dmr-wbm.xlsx', 'dmr-obm.xlsx']) {
    const wb = new Workbook(fs.readFileSync(path.join(__dirname, '..', 'src', 'stage2', 'dmr-templates', f)));
    const text = wb.entries.filter((e) => /\.xml$/.test(e.name)).map((e) => e.data.toString('utf8')).join('\n');
    for (const s of ['BH-0365', 'MN-0407', 'NDSC', 'SINOPEC', 'BURGAN', 'MARRAT', 'Asad', 'Popa', 'ROUABHI', 'uqdfkt', 'Sreerup', 'shaogj', 'Mud Supervisor-Deep']) assert.ok(!text.includes(s), `${f} contains ${s}`);
    assert.equal(wb.sst.length, 0);
  }
});

test('DMR details are checked before they are saved', async () => {
  const { db, r2 } = await buildDmrWell({ fluid: 'OBM' });
  assert.throws(() => db.saveDmr(r2, { pump_pressure_kpa: -1 }), /negative/);
  assert.throws(() => db.saveDmr(r2, { engineering: [{ qty: 1, rate: 2 }] }), /description/);
  assert.throws(() => db.saveDmr(r2, { engineering: Array.from({ length: 6 }, (_, i) => ({ description: `E${i}`, qty: 1, rate: 1 })) }), /5 engineering/);
  db.saveDmr(r2, { project_id: ' P-1 ', comments: 'x' });
  const g = db.getDmr(r2);
  assert.equal(g.saved, true); assert.equal(g.project_id, 'P-1'); assert.equal(g.comments, 'x');
  assert.match(g.suggest.comments, /18\.0 h Drilling: Drilled 8-1\/2" hole/);
  assert.match(g.suggest.treatment, /Added 60 sack Barite to Active 1/);
  assert.match(g.suggest.treatment, /Received 40\.00 bbl SYN-OBM-11/);
});

test('mud values outside the mud programme are red and bold; the sheets are not locked and have a print footer', async () => {
  const { db, r2 } = await buildDmrWell({ fluid: 'OBM' });
  // Mud programme limits for the report: MW 10.5 to 11.0 ppg (check 1 is 11.2), PV at most 30 cP (check 1 is 24).
  const orig = db._mudSpec.bind(db);
  db._mudSpec = (...a) => ({ ...(orig(...a) || {}), limits: { mw: { min: 10.5 * 119.826427, max: 11 * 119.826427 }, pv: { min: null, max: 30 } } });
  const out = db.generateDmr(r2);
  assert.ok(out.warnings.some((w) => /outside the mud programme/.test(w)));
  const { wb, D } = open(out.bytes);
  assert.equal(D('AE41'), '10.50 - 11.00'); assert.equal(D('AE44'), '- 30.0');
  const styles = wb.entries.find((e) => e.name === 'xl/styles.xml').data.toString('utf8');
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g);
  const fonts = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)[1].match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g);
  const fontOf = (ref) => fonts[Number(xfs[Number(wb.sheet('DMR').style(ref))].match(/fontId="(\d+)"/)[1])];
  assert.match(fontOf('P41'), /<b\/>/); assert.match(fontOf('P41'), /FFC00000/);
  assert.doesNotMatch(fontOf('P44'), /FFC00000/);
  assert.equal(Number(/<cellXfs count="(\d+)"/.exec(styles)[1]), xfs.length);
  assert.equal(Number(/<fonts count="(\d+)"/.exec(styles)[1]), fonts.length);
  const sheet = wb.entries.find((e) => e.name === wb.sheetFiles.DMR).data.toString('utf8');
  assert.doesNotMatch(sheet, /<sheetProtection/); assert.match(sheet, /<oddFooter>.*Page &amp;P of &amp;N/);
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(Buffer.from(out.bytes));
  assert.equal(x.getWorksheet('DMR').getCell('P41').font.color.argb, 'FFC00000');
});

test('the inventory page lists the products used first, then the rest of the well; only pits with stock or movements; each section saves only its own DMR fields', async () => {
  const { db, wellId, r2 } = await buildDmrWell({ fluid: 'OBM' });
  // A product assigned to the well that has never been received, and a pit that never held mud.
  const idle = db.saveProductMaster({ code: 'SYN-IDLE', name: 'Idle product', category: 'Other', unit: 'sack', sg: 2, packaging: '25 kg sack', unit_price: 3 });
  db.setWellProducts(wellId, [idle]);
  db.savePit(wellId, { pit_code: 'P9', name: 'Empty reserve', pit_type: 'Reserve', shape: 'Rectangular', length_m: 2, width_m: 2, height_m: 2 });
  const { I, D } = open(db.generateDmr(r2).bytes);
  // Build 82: the whole mud of the fluid master first, as received and used (100 + 40 bbl received, 30 + 40 bbl used).
  assert.equal(I('A14'), 'SYN-OBM-11 · OBM MW-11.0'); assert.equal(I('F14'), '1.00 bbl');
  assert.equal(I('M14'), '40.00'); assert.equal(I('O14'), '140.00'); assert.equal(I('U14'), '40.00'); assert.equal(I('W14'), '70.00');
  assert.equal(I('K14'), '70.00'); assert.equal(I('Y14'), '70.00', 'nothing left in stock today: opening = closing');
  const names = Array.from({ length: 49 }, (_, i) => I(`A${15 + i}`)).filter(Boolean);
  // Products used today first, then the other products of the well (an idle product too, with no cost), by name.
  const used = names.filter((n) => n !== 'Idle product');
  assert.deepEqual(names.slice(0, used.length), used); assert.deepEqual([...used].sort(), ['Barite', 'Emulsifier', 'Lime']);
  assert.equal(names[names.length - 1], 'Idle product'); assert.equal(I(`AA${14 + names.length - 1}`), '');
  const pits = [...Array.from({ length: 12 }, (_, i) => I(`M${77 + i}`)), ...Array.from({ length: 11 }, (_, i) => I(`M${91 + i}`)), ...Array.from({ length: 12 }, (_, i) => D(`BA${23 + i}`))];
  assert.ok(!pits.includes('Empty reserve'));

  // 17.0 User remarks, 18.0 Daily service charges and the GENERATE DMR page each save their own fields.
  db.saveDmr(r2, { project_id: 'P-7', pump_pressure_kpa: 1000 });
  db.saveDmr(r2, { treatment: 'Treated with barite.', comments: 'Drilled to 1800 m.' });
  // Formatted remarks: clean HTML kept (scripts and other tags dropped), plain text beside it, rich text in the DMR.
  db.saveDmr(r2, { treatment_html: '<div>Mixed <span style="font-weight:bold;color:rgb(192, 0, 0);font-size:12pt;font-family:Verdana">barite</span><script>x()</script></div><div><i>next</i></div>' });
  const fm = db.getDmr(r2);
  assert.equal(fm.treatment, 'Mixed barite\nnext'); assert.ok(!/script/.test(fm.treatment_html)); assert.match(fm.treatment_html, /font-weight:bold;font-family:'Verdana';font-size:12pt;color:#C00000/);
  const rx = open(db.generateDmr(r2).bytes);
  const cell = rx.wb.sheet('DMR').cell('AJ53').body;
  assert.match(cell, /<r><rPr><rFont val="Verdana"\/><b\/><color rgb="FFC00000"\/><sz val="12"\/><\/rPr><t xml:space="preserve">barite<\/t><\/r>/);
  assert.match(cell, /<i\/>.*next/);
  const pv = db.previewDmr(r2);
  assert.equal(pv.pages.length, 2); assert.ok(pv.pages[0].html.includes('font-weight:bold') && pv.pages[0].html.includes('>barite<'));
  // Lists, indent, alignment, strikethrough and sub / superscript: kept in the HTML, "• " / "1. " and spaces in Excel,
  // one alignment for the cell, strike and vertAlign in the runs.
  db.saveDmr(r2, { comments_html: '<div style="text-align: justify;">Mud H<sub>2</sub>O, <s>old</s> 10<sup>3</sup></div><ul style="text-align: justify;"><li>Pump</li><li>Shaker<ul><li>Screens</li></ul></li></ul><ol style="text-align: justify;"><li>Trip</li></ol><blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;"><div style="text-align: justify;">Plan</div></blockquote>' });
  const lm = db.getDmr(r2);
  assert.equal(lm.comments, 'Mud H2O, old 103\n• Pump\n• Shaker\n    • Screens\n1. Trip\n    Plan');
  assert.match(lm.comments_html, /<ul style="text-align:justify"><li>Pump<\/li>/); assert.match(lm.comments_html, /<sub>2<\/sub>/);
  const lx = open(db.generateDmr(r2).bytes);
  const lc = lx.wb.sheet('DMR').cell('AJ73');
  assert.match(lc.body, /<strike\/>[\s\S]*>old</); assert.match(lc.body, /<vertAlign val="subscript"\/>[\s\S]*>2</); assert.match(lc.body, /<vertAlign val="superscript"\/>/);
  assert.match(lc.body, /• Shaker\n {4}• Screens/);
  const xfs = lx.wb.entries.find((e) => e.name === 'xl/styles.xml').data.toString('utf8').match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g);
  assert.match(xfs[Number(lx.wb.sheet('DMR').style('AJ73'))], /<alignment\b[^>]*horizontal="justify"/);
  const lp = db.previewDmr(r2).pages[0].html;
  assert.ok(lp.includes('text-align:justify') && lp.includes('line-through') && lp.includes('vertical-align:sub'));
  // Only a list (no font styles) is still formatting worth keeping.
  db.saveDmr(r2, { comments_html: '<ul><li>a</li></ul>' });
  assert.equal(db.getDmr(r2).comments_html, '<ul><li>a</li></ul>');
  db.saveDmr(r2, { comments: 'Drilled to 1800 m.' });
  db.saveDmr(r2, { treatment: 'Treated with barite.' });
  assert.equal(db.getDmr(r2).treatment_html, null);
  db.saveDmr(r2, { engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 300 }], services: [{ description: 'SCE package', qty: 1, rate: 20 }] });
  const g = db.getDmr(r2);
  assert.equal(g.project_id, 'P-7'); assert.equal(g.pump_pressure_kpa, 1000);
  assert.equal(g.treatment, 'Treated with barite.'); assert.equal(g.comments, 'Drilled to 1800 m.');
  assert.equal(g.engineering.length, 1); assert.equal(g.services.length, 1);
});

test('18.0: cumulative days by service, the section each line is charged to, and the interval cost of the DMR', async () => {
  const { db, wellId, r1, r2, sec } = await buildDmrWell({ fluid: 'OBM' });
  const sec2 = db._run('INSERT INTO sections(well_id, hole_size, sort) VALUES (?,?,?)', [wellId, '6" hole', 9]);
  db.saveDmr(r1, { engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 300 }, { description: 'Mud Engineer-2', qty: 0.5, rate: 200, section_id: sec2 }] });
  const g = db.getDmr(r2);
  assert.deepEqual(g.prior.engineering['mud supervisor-1'], { qty: 1, by: { [sec]: 1 }, name: 'Mud Supervisor-1' }, 'blank section = section of the report');
  assert.deepEqual(g.prior.engineering['mud engineer-2'], { qty: 0.5, by: { [sec2]: 0.5 }, name: 'Mud Engineer-2' });
  assert.equal(g.engineering[1].section_id, sec, 'carried lines are charged to the section of this report');
  // Same description with other spacing and case is the same service.
  db.saveDmr(r2, { engineering: [{ description: ' mud  supervisor-1 ', qty: 1, rate: 300, section_id: sec }, { description: 'Mud Engineer-2', qty: 1, rate: 200, section_id: sec2 }] });
  const { D, I } = open(db.generateDmr(r2).bytes);
  assert.equal(D('P110'), '500.00', 'today');
  assert.equal(D('P111'), '600.00', 'interval: only the lines charged to the section of the report');
  assert.equal(D('P113'), '900.00', 'well to date');
  assert.equal(I('I87'), '2.00'); assert.equal(I('I88'), '1.50');
  assert.throws(() => db.saveDmr(r2, { engineering: [{ description: 'X', qty: 1, rate: 1, section_id: 99999 }] }), /not a section of this well/);
});
