'use strict';
// End-to-end UI run of Stage 2 in a real browser (Chromium via Playwright), synthetic data only:
// Casing Master (API sizes) → Drill String Master → BHA tally import → BHA editor → report sections 1.0 to 13.0
// → schematic views → PNG and PDF export → validate and save.
// Usage: node test/ui/stage2.js [screenshotDir]
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const ExcelJS = require('exceljs');
const { chromium } = require('playwright');
const { start } = require('./harness');

const IN = 25.4; const FT = 0.3048;

async function tally(file) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BHA #3');
  ws.addRow(['BHA No. 3 - 12 1/4" section']);
  ws.addRow(['No.', 'Description', 'Serial No.', 'OD (in)', 'ID (in)', 'Weight (lb/ft)', 'TJ OD (in)', 'TJ ID (in)', 'Length (ft)', 'Qty']);
  [
    [8, '5" Drill Pipe', null, 5, 4.276, 19.5, 6.625, 3.25, 31, 200],
    [7, '5" HWDP', null, 5, 3, 49.3, 6.5, 3, 31, 15],
    [6, 'Hydraulic Jar', 'J5', 8, 3, 145, null, null, 32, 1],
    [5, '8" Drill Collar', null, 8, '2 13/16', 147, null, null, 31, 6],
    [4, '8" MWD', 'MWD9', 8, '2 13/16', 147, null, null, 31, 1],
    [3, '12" Non Mag Stabiliser', 'S1', 12, '2 13/16', 150, null, null, 6, 1],
    [2, '9 5/8" Mud Motor', 'M77', '9 5/8', 3, 210, null, null, 30, 1],
    [1, '12 1/4" PDC Bit', 'B123', '12 1/4', null, null, null, null, 1.2, 1],
  ].forEach((r) => ws.addRow(r));
  fs.writeFileSync(file, Buffer.from(await wb.xlsx.writeBuffer()));
}

(async () => {
  const shots = process.argv[2] || null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'muds2-'));
  const tallyFile = path.join(tmp, 'BHA3.xlsx');
  await tally(tallyFile);

  const h = await start(path.join(tmp, 'ui.db'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.accept());
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const go = async (v, arg) => { await page.evaluate(([x, a]) => window.go(x, a), [v, arg]); await page.waitForTimeout(500); };
  const step = (msg) => console.log(`- ${msg}`);
  const noErrors = (where) => assert.deepEqual(errors, [], `${where}: ${errors.join('\n')}`);

  await page.goto(h.url);
  await page.fill('input[name=full_name]', 'Site Admin');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'secret1');
  await page.fill('input[name=password2]', 'secret1');
  await page.click('form.login button');
  await page.waitForSelector('#userbox b');

  // Seed a well, its programme hole sizes are not needed; reports are made through the API.
  const db = h.db;
  const wellId = db.saveWellMaster({
    name: 'KW-0401', well_number: '401', rig_name: 'Rig 4', client_name: 'Operator A', contractor_name: 'Drill Co', field: 'Field A', location: 'Block 1',
    country: 'Kuwait', contract_ref: 'C-1', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-03-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Test Engineer',
  });
  db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-03-05', md: 1500 / FT });
  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-03-06', md: 1650 / FT });

  // 0. Once a daily report is started, the drill string, BHA and casing screens open as tabs in the same window.
  const tabsShown = async () => !!(await page.$('#repTabs'));
  assert.equal(await tabsShown(), false, 'no report tabs before a daily report is started');
  await page.click('.nav[data-view="reports"]');
  await page.waitForTimeout(400);
  assert.equal(await tabsShown(), false, 'no report tabs on the report list');
  assert.equal(await page.$('.nav[data-view="s2-bha"]'), null, 'masters are not in the sidebar');
  await page.click('#newRep');
  await page.waitForTimeout(600);
  assert.equal(await tabsShown(), true, 'tabs shown once New daily report is clicked');
  for (const id of ['#vol', '#prodPanel', '#remPanel']) assert.equal(await page.$eval(id, (el) => getComputedStyle(el).display), 'none', `${id} removed from the report`);
  assert.equal(await page.$('#repTabs [data-rt="s2-report"]'), null, 'no separate well geometry tab');
  assert.match(await page.textContent('#secs'), /Save the report header first/, 'sections open once the report is saved');
  await shot('00-new-report-tabs');
  for (const v of ['s2-bha', 's2-drillstring', 's2-casing']) {
    await page.click(`#repTabs [data-rt="${v}"]`);
    await page.waitForTimeout(500);
    assert.equal(await page.$eval('#repTabs .on', (el) => el.dataset.rt), v, `${v} opens as a tab of the report`);
    assert.ok(await page.$('.page-head #backToReport'), `${v} has a Back to report button`);
  }
  await shot('00b-casing-tab');
  await page.click('#repTabs [data-rt="s2-bha"]');
  await page.waitForTimeout(500);
  await shot('00b-bha-back-button');
  await page.click('#backToReport');
  await page.waitForTimeout(500);
  assert.match(await page.textContent('main h1'), /Report #3/, 'back to the new report');
  await page.click('#save');
  await page.waitForSelector('#s2tabs [data-t="2.10"]');
  assert.equal(await page.$('#secs .notice'), null, 'saving the new report opens its sections');
  await page.click('.nav[data-view="dashboard"]');
  await page.waitForTimeout(300);
  assert.equal(await tabsShown(), false, 'tabs gone after leaving daily reporting');
  // Money is shown in the well's reporting currency.
  db.saveWellCurrency(wellId, { default_currency: 'KWD', reporting_currency: 'KWD', currencies: [] });
  // Mud pumps of the well configuration (used by 11.0 Mud pumps).
  const mp1 = db.savePump(wellId, { pump_code: 'MP-01', name: 'Pump 1', manufacturer: 'Synthetic', model: 'T-1600', pump_type: 'Triplex', liner_id_mm: 6.5 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * 6.894757293 });
  // Products and pits of the well (used by 13.0 Product inventory).
  const pBar = db.saveProductMaster({ code: 'UI-BAR', name: 'Barite (synthetic)', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const pEmu = db.saveProductMaster({ code: 'UI-EMU', name: 'Emulsifier (synthetic)', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  db.setWellProducts(wellId, [pBar, pEmu]);
  const pitA = db.savePit(wellId, { pit_code: 'PA', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  // Fluid master: a whole mud formulation of the OBM Master, assigned to the well, at 13.89 per bbl.
  const obmRev = db.saveObmFormulation({ formulation_code: 'UI-OBM-11', name: 'OBM 80/20 MW-11.0', owr: '80/20', mud_weight_kgm3: 11 * 119.826427, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 13.89 }).revision_id;
  db.addWellFormulations(wellId, [obmRev], { approve: true });
  const pitR = db.savePit(wellId, { pit_code: 'PR', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 10 });
  // Solids control equipment of the well configuration (used by 12.0).
  db.saveShaker(wellId, { shaker_code: 'SHK-1', name: 'Shaker 1', manufacturer: 'Synthetic', model: 'S-4', number_of_screens: 4, rated_capacity_m3min: 600 * 0.003785411784, screens: [{ mesh: '120' }, { mesh: '120' }, { mesh: '80' }, { mesh: '80' }] });
  db.saveShaker(wellId, { shaker_code: 'SHK-2', name: 'Shaker 2', manufacturer: 'Synthetic', model: 'S-4', number_of_screens: 4, rated_capacity_m3min: 600 * 0.003785411784, screens: [{ mesh: '140' }, { mesh: '140' }, { mesh: '120' }, { mesh: '120' }] });
  const mcId = db.saveSolidsEquipment(wellId, { category: 'Mud Cleaner', name: 'Mud cleaner 1', number_of_screens: 2, screen_type: 'Flat', screens: [{ mesh: '200' }, { mesh: '200' }] });
  db.saveSolidsEquipment(wellId, { category: 'Centrifuge', name: 'HS centrifuge', equipment_type: 'Decanting' });
  db.savePump(wellId, { pump_code: 'MP-02', name: 'Pump 2', manufacturer: 'Synthetic', model: 'T-1600', pump_type: 'Triplex', liner_id_mm: 6.5 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * 6.894757293 });
  await go('report', { id: r2 });
  assert.match(await page.textContent('#cDaily'), /KWD$/, 'daily cost in the well currency');
  await page.waitForSelector('#s2tabs');
  assert.equal(await page.$$eval('#s2tabs [data-t]', (b) => b.map((x) => x.dataset.t).join(' ')), '2.1 2.2 2.3 2.4 2.5 2.6 2.7 2.8 2.9 2.10 2.11 2.12 2.13 2.14 2.15 inv 2.16', 'sixteen sections and the active inventory under the daily report');
  assert.equal(await page.$$eval('#s2tabs [data-t] .no', (b) => b.map((x) => x.textContent).join(' ')), '1.0 2.0 3.0 4.0 5.0 6.0 7.0 8.0 9.0 10.0 11.0 12.0 13.0 14.0 15.0 ∑ 16.0', 'numbered 1.0 to 16.0');
  assert.equal(await page.$$eval('#s2tabs .secnav-group', (g) => g.length), 7, 'grouped');
  await shot('00c-report-kwd');
  step('report tabs: masters open in the report window once a daily report is started; mud properties hidden');

  // Hole section filled in from the drilling programme by the report MD; a sidetrack added from the header.
  const dpId = db.createProgrammeRevision(wellId);
  db.saveProgrammeSections(typeof dpId === 'object' ? dpId.id : dpId, [
    { source: 'manual', hole_section: '17-1/2"', hole_size_mm: 17.5 * IN, start_md_m: 0, td_md_m: 400, casing_size_mm: 13.375 * IN, mud_system: 'WBM' },
    { source: 'manual', hole_section: '12-1/4"', hole_size_mm: 12.25 * IN, start_md_m: 400, td_md_m: 1800, casing_size_mm: 9.625 * IN, mud_system: 'OBM' },
  ]);
  await go('report', { id: r2 });
  await page.waitForSelector('#s2tabs');
  assert.match(await page.$eval('#secSel', (el) => el.options[el.selectedIndex].text), /12-1\/4"/, 'hole section from the report MD (503 m)');
  assert.match(await page.textContent('#secHint'), /Filled in from the hole sections/);
  await page.click('#addHole');
  await page.waitForSelector('.modal [data-k="name"]');
  assert.equal(await page.inputValue('.modal [data-k="name"]'), '12-1/4" ST1');
  await page.fill('.modal [data-k="start_md_m"]', String(1500));
  await shot('00d-add-sidetrack');
  await page.click('.modal footer .btn.primary');
  await page.waitForTimeout(500);
  assert.equal(await page.$eval('#secSel', (el) => el.options[el.selectedIndex].text), '12-1/4" ST1 · OBM', 'sidetrack chosen on the report');
  await page.click('#save');
  await page.waitForTimeout(800);
  assert.match(db.listSections(wellId).find((x) => x.id === db.getReport(r2).section_id).hole_size, /ST1/);
  step('hole section: filled from the drilling programme by MD; sidetrack 12-1/4" ST1 added and saved');
  noErrors('hole sections');

  // 1. Casing Master with the API 5CT sizes
  await go('s2-casing');
  await page.click('#api');
  await page.waitForTimeout(500);
  const casingRows = await page.$$eval('#s2body tbody tr, main tbody tr', (r) => r.length);
  assert.ok(casingRows >= 27, `casing rows ${casingRows}`);
  await shot('01-casing-master');
  step(`Casing Master: ${casingRows} rows after adding API sizes`);

  // 2. Drill String Master: add one component through the form
  await go('s2-drillstring');
  await page.click('#newM');
  await page.waitForSelector('.modal');
  await shot('02a-drillstring-new');
  const setField = async (k, v) => {
    const sel = `.modal [data-k="${k}"]`;
    const tag = await page.$eval(sel, (el) => el.tagName);
    if (tag === 'SELECT') await page.selectOption(sel, String(v)); else await page.fill(sel, String(v));
  };
  await setField('component_type', 'Drill pipe');
  await setField('description', '5" Drill Pipe 19.5 S-135');
  await setField('od_mm', '5');
  await setField('id_mm', '4.276');
  await setField('weight_kgm', '19.5');
  await setField('tj_od_mm', '6.625');
  await setField('tj_id_mm', '3.25');
  await setField('length_m', '31');
  await page.click('.modal footer button.primary');
  await page.waitForTimeout(500);
  const ds = db.listDrillStringMaster({ search: 'S-135' })[0];
  assert.ok(ds, 'drill string component saved');
  assert.ok(Math.abs(ds.od_mm - 127) < 1e-9 && Math.abs(ds.length_m - 31 * FT) < 1e-9, `units converted ${ds.od_mm} ${ds.length_m}`);
  await shot('02-drillstring-master');
  step('Drill String Master: component saved in oilfield units, stored canonical');
  noErrors('masters');

  // 3. BHA import through the import dialog
  await go('s2-bha');
  await page.click('#impB');
  await page.setInputFiles('#fileIn', tallyFile);
  await page.click('#next2');
  await page.waitForSelector('#commit:not([disabled])');
  await shot('03a-bha-import-preview');
  await page.click('#commit');
  await page.waitForSelector('#fin');
  const summary = (await page.textContent('.summary')).replace(/\s+/g, ' ');
  await page.click('#fin');
  await page.waitForTimeout(500);
  const bhas = db.listBhas({ wellId });
  assert.equal(bhas.length, 1, 'one BHA imported');
  const bha = db.getBha(bhas[0].id);
  assert.equal(bha.components[0].component_type, 'Bit', 'stored bit first');
  await shot('03-bha-list');
  step(`BHA import: ${summary.trim()}`);

  // 4. BHA editor: grid and schematic, then approve
  await page.click(`tr[data-b="${bha.id}"]`);
  await page.waitForSelector('.modal #bGrid');
  await shot('04a-bha-editor');
  await page.click('.modal [data-bt="sch"]');
  await page.waitForSelector('.modal #schBox svg');
  await shot('04b-bha-editor-schematic');
  await page.click('.modal footer button:has-text("Approve")');
  await page.waitForTimeout(600);
  assert.equal(db.getBha(bha.id).status, 'Approved', 'BHA approved from the editor');
  if (await page.$('.modal')) await page.click('.modal [data-close]');
  step('BHA editor: grid, schematic, approved');
  noErrors('bha');

  // 4b. A picture of a BHA table (synthetic, rendered here) read by OCR through the same import dialog.
  const pic = await browser.newPage({ viewport: { width: 900, height: 330 } });
  const cells = [
    ['Item #', 'Description', 'OD (in)', 'ID (in)', 'Weight (ppf)', 'Length (ft)', 'Total (ft)'],
    ['1', '8 1/2" PDC Bit', '8.500', '', '60.00', '0.85', '0.85'],
    ['2', '6 3/4" Mud Motor', '6.750', '2.250', '98.00', '27.40', '28.25'],
    ['3', '6 1/2" Drill Collar', '6.500', '2.813', '91.80', '30.10', '58.35'],
    ['4', '6 1/2" Drilling Jar', '6.500', '2.750', '88.00', '31.20', '89.55'],
    ['5', '12 JTS X 5" HWDP', '5.000', '3.000', '49.30', '372.00', '461.55'],
  ];
  await pic.setContent(`<html><body style="margin:20px;font:15px Arial;background:#fff"><table style="border-collapse:collapse">${cells.map((r, i) => `<tr style="background:${i % 2 ? '#fff' : '#ddd'}">${r.map((c) => `<td style="border:1px solid #444;padding:4px 10px;${i ? '' : 'font-weight:bold'}">${c}</td>`).join('')}</tr>`).join('')}</table></body></html>`);
  const picFile = path.join(tmp, 'bha-picture.png');
  await pic.screenshot({ path: picFile, fullPage: true });
  await pic.close();
  await page.click('#impB');
  await page.setInputFiles('#fileIn', picFile);
  await page.waitForSelector('#next2', { timeout: 60000 });
  await page.click('#next2');
  await page.waitForSelector('#commit:not([disabled])');
  await shot('04c-bha-picture-preview');
  await page.click('#commit');
  await page.waitForSelector('#fin');
  await page.click('#fin');
  await page.waitForTimeout(500);
  const picBha = db.getBha(db.listBhas({ wellId }).find((b) => /bha-picture/.test(b.source_file || b.name)).id);
  assert.deepEqual(picBha.components.map((c) => c.component_type), ['Bit', 'Motor', 'Drill collar', 'Jar', 'HWDP'], 'picture tally read in order');
  assert.ok(Math.abs(picBha.components[2].id_mm - 2.813 * IN) < 1e-6, 'collar ID read from the picture');
  assert.equal(picBha.components[4].quantity, 12, 'joints counted from the description');
  assert.ok(Math.abs(picBha.components[4].length_m - 31 * FT) < 1e-6, 'length per joint = 372 ft / 12');
  assert.equal(picBha.source, 'picture');
  step('BHA picture (OCR): 5 components read, 12 HWDP joints at 31 ft');
  noErrors('bha picture');

  // 5. Report Stage 2 sections
  await go('report', { id: r2 });
  await page.waitForSelector('#s2tabs');
  await shot('05-s2-2.1');
  for (const [k] of [['2.2'], ['2.3'], ['2.4'], ['2.5'], ['2.6'], ['2.8'], ['2.9'], ['2.10']]) {
    await page.click(`#s2tabs [data-t="${k}"]`);
    await page.waitForTimeout(400);
    await shot(`05-s2-${k}`);
  }
  noErrors('report tabs');
  await page.click('#s2tabs [data-t="2.9"]');
  await page.waitForSelector('#tdT');
  assert.doesNotMatch(await page.textContent('#tdT thead'), /From|To\b/, 'no start and end time');
  if (await page.$$eval('#tdT tbody tr', (r) => r.length) === 1 && !(await page.$eval('#tdT [data-tk="hours"]', (e) => e.value))) {
    await page.fill('#tdT [data-tk="hours"]', '10');
    await page.click('#addT');
    await page.waitForFunction(() => document.querySelectorAll('#tdT [data-tk="hours"]').length === 2);
    assert.equal(await page.$$eval('#tdT [data-tk="hours"]', (e) => e[1].value), '14', 'a new row takes the rest of the day');
    step('time distribution: hours typed, a new row takes the hours left of the 24');
  }

  // 2.2: add a casing string from the master
  await page.click('#s2tabs [data-t="2.2"]');
  await page.click('#addCas');
  await page.waitForSelector('.modal');
  await shot('06a-add-casing');
  await page.fill('.modal input#cq', '13-3/8" 68');
  await page.waitForTimeout(400);
  await page.click('.modal tr[data-pick]');
  await page.waitForTimeout(300);
  await page.fill('#s2body [data-ck="shoe_md_m"]', String(1200 / FT));
  await page.press('#s2body [data-ck="shoe_md_m"]', 'Tab');
  await page.waitForTimeout(600);
  await shot('06-casing-added');

  // 2.5: pick the BHA, 2.7 schematic in all views
  await page.click('#s2tabs [data-t="2.5"]');
  await page.waitForTimeout(300);
  const opt = await page.$('#s2body [data-k="bha_id"]');
  if (opt) await page.selectOption('#s2body [data-k="bha_id"]', String(bha.id));
  await page.waitForTimeout(600);
  await shot('07-s2-2.5-bha');
  await page.click('#s2tabs [data-t="2.7"]');
  await page.waitForSelector('#schBox svg');
  for (const v of ['full', 'bha', 'component', 'depth', 'dimension', 'technical']) {
    await page.click(`[data-v="${v}"]`);
    await page.waitForSelector('#schBox svg');
    if (v === 'component') { await page.click('#schBox g.comp[data-i="0"]'); await page.waitForTimeout(200); }
    await shot(`08-schematic-${v}`);
  }
  const [png] = await Promise.all([page.waitForEvent('download'), page.click('#xPng')]);
  const pngFile = path.join(tmp, 'x.png'); await png.saveAs(pngFile);
  assert.deepEqual([...fs.readFileSync(pngFile).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG signature');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('#xPdf')]);
  const pdfFile = path.join(tmp, 'x.pdf'); await pdf.saveAs(pdfFile);
  assert.equal(fs.readFileSync(pdfFile).subarray(0, 5).toString(), '%PDF-', 'PDF signature');
  if (shots) { fs.copyFileSync(pngFile, path.join(shots, 'export.png')); fs.copyFileSync(pdfFile, path.join(shots, 'export.pdf')); }
  step(`schematic: 6 views drawn, PNG ${fs.statSync(pngFile).size} bytes, PDF ${fs.statSync(pdfFile).size} bytes`);
  noErrors('schematic');

  // 2.10 mud properties (oilfield units): OBM with CaCl2, then the calculated rows and the models.
  const mpId = db.createMudProgrammeRevision(wellId);
  db.saveMudProgrammeIntervals(typeof mpId === 'object' ? mpId.id : mpId, [{ source: 'manual', hole_section: '12-1/4"', mud_system: 'OBM', start_md_m: 0, end_md_m: 6000,
    mw_min_kgm3: 1300, mw_max_kgm3: 1400, pv_min_mpas: 18, pv_max_mpas: 28, es_min_v: 500, owr: '75/25-85/15' }]);
  db.approveMudProgramme(typeof mpId === 'object' ? mpId.id : mpId);
  await page.click('#s2tabs [data-t="2.10"]');
  await page.waitForSelector('#mudT');
  await page.selectOption('[data-ms="fluid_type"]', 'OBM');
  await page.waitForSelector('#mudT');
  const put = async (k, v, i = 0) => { await page.fill(`#mudT [data-mc="${i}"][data-mk="${k}"]`, String(v)); };
  const calcOf = (k, i = 0) => page.$eval(`#mudT [data-cc="${i}"][data-cr="${k}"]`, (el) => el.value);
  for (const [k, v] of [['time', '06:00'], ['mw', 12], ['r600', 52], ['r300', 31], ['r200', 23], ['r100', 15], ['r6', 6], ['r3', 5], ['oil', 66], ['water', 14], ['cl', 40000], ['pom', 2.5], ['es', 650]]) await put(k, v);
  await page.waitForTimeout(300);
  assert.equal(await calcOf('pv'), '21', 'PV = 52 − 31');
  assert.equal(await calcOf('yp'), '10', 'YP = 31 − 21 lb/100ft²');
  assert.equal(await calcOf('lsryp'), '4', 'LSRYP = 2 × 5 − 6');
  assert.equal(await calcOf('ratio'), '83/17', 'O/W ratio');
  assert.equal(await calcOf('total_solids'), '20');
  const wt = Number(await calcOf('salt_wt'));
  assert.ok(Math.abs(wt - 100 * 62600 / (62600 + 140000)) < 0.01, `CaCl2 %wt ${wt}`);
  assert.ok(Number(await calcOf('corrected_solids')) > 0 && Number(await calcOf('lgs_vol')) > 0 && Number(await calcOf('hgs_vol')) > 0, 'solids split');
  assert.match(await page.textContent('#mudModels'), /Herschel-Bulkley/);
  // Against the approved mud programme interval found from the report MD.
  assert.match(await page.textContent('#mudSpec'), /Approved/);
  assert.match(await page.textContent('#mudT tr:has([data-mk="mw"]) .spec-lim'), /10\.8\d? – 11\.6\d?/, 'MW specification in ppg');
  assert.ok(await page.$('#mudT td.spec-high [data-mk="mw"]'), '12 ppg is above the maximum');
  assert.ok(await page.$('#mudT td.spec-ok [data-cc="0"][data-cr="pv"]'), 'PV 21 within 18 to 28');
  assert.ok(await page.$('#mudT td.spec-ok [data-cc="0"][data-cr="ratio"]'), 'O/W within 75/25 to 85/15');
  assert.ok(await page.$('#mudT td.spec-high [data-mk="es"]') === null && await page.$('#mudT td.spec-ok [data-mk="es"]'), 'ES 650 above the 500 V minimum');
  assert.match(await page.textContent('[data-ss="0"]'), /1 out of spec/);
  assert.match(await page.textContent('#s2check'), /out of the mud programme specification: Mud weight above maximum/);
  await put('mw', 11.5); await page.waitForTimeout(200);
  assert.match(await page.textContent('[data-ss="0"]'), /In spec/);
  await shot('10a-mud-spec');
  await put('mw', 12);
  assert.ok(await page.$('#mudChart svg path'), 'model chart drawn');
  await shot('10-mud-obm');
  // Up to six checks.
  for (let i = 0; i < 5; i++) { await page.click('#addMc'); await page.waitForSelector('#mudT'); }
  assert.equal(await page.$$eval('#mudT thead th.num', (t) => t.length), 7, 'specification column and 6 checks');
  assert.equal(await page.$eval('#addMc', (b) => b.disabled), true, 'no seventh check');
  for (let i = 0; i < 4; i++) { await page.click('#mudT [data-rmc="5"], #mudT [data-rmc="4"], #mudT [data-rmc="3"], #mudT [data-rmc="2"]'); await page.waitForTimeout(150); }
  assert.equal(await page.$$eval('#mudT thead th.num', (t) => t.length), 3);
  await put('mw', 12.1, 1); await put('r600', 50, 1); await put('r300', 30, 1);
  // SBM reads S/W; NaCl and formate change the brine rows; WBM shows its own chemistry.
  await page.selectOption('[data-ms="fluid_type"]', 'SBM');
  await page.waitForSelector('#mudT');
  assert.match(await page.textContent('#mudT'), /S\/W ratio/);
  await page.selectOption('[data-ms="salt_type"]', 'HCOONa');
  await page.waitForSelector('#mudT');
  assert.match(await page.textContent('#mudT'), /Brine SG \(measured\)/);
  await page.selectOption('[data-ms="fluid_type"]', 'WBM');
  await page.waitForSelector('#mudT');
  assert.match(await page.textContent('#mudT'), /Filtrate alkalinity \(Pf\)/);
  assert.doesNotMatch(await page.textContent('#mudT'), /Excess lime/);
  assert.equal(await page.$('[data-ms="salt_type"]'), null, 'no salt choice for a water based mud (NaCl)');
  assert.ok(await page.$('[data-ms="hgs_sg"]'), 'HGS SG for a weighted mud');
  await page.selectOption('[data-ms="weighting"]', 'unweighted');
  await page.waitForSelector('#mudT');
  assert.equal(await page.$('[data-ms="hgs_sg"]'), null, 'no HGS for a non-weighted mud');
  assert.equal(await calcOf('hgs_vol'), '0', 'non-weighted: no high gravity solids');
  await page.click('#addMx');
  await page.waitForSelector('#mudT [data-xf="name"]');
  await page.fill('#mudT [data-xi="0"][data-xf="name"]', 'Glycol');
  await page.fill('#mudT [data-xi="0"][data-xf="unit"]', '%vol');
  await page.fill('#mudT [data-xi="0"][data-xc="0"]', '3.5');
  await shot('10b-mud-wbm');
  await page.selectOption('[data-ms="weighting"]', 'weighted');
  await page.waitForSelector('#mudT [data-ms="hgs_sg"], [data-ms="hgs_sg"]');
  await page.selectOption('[data-ms="fluid_type"]', 'OBM');
  await page.selectOption('[data-ms="salt_type"]', 'CaCl2');
  await page.selectOption('[data-ms="rheo_model"]', 'hb');
  await page.waitForSelector('#mudT');
  assert.match(await page.textContent('#mudModels tr.sel-model'), /Herschel-Bulkley/);
  noErrors('mud properties');

  // 11.0 Mud pumps: pumps from the well configuration, SPM entered, flow rate calculated.
  await page.click('#s2tabs [data-t="2.11"]');
  await page.waitForSelector('#puT');
  assert.equal(await page.$$eval('#puT tbody tr', (t) => t.length), 2, 'both configured pumps');
  assert.match(await page.textContent('#puT tbody tr'), /0\.1182/, 'displacement at 96 % in bbl/stk');
  await page.fill('#puT [data-spm="0"]', '130');
  await page.waitForTimeout(500);
  assert.ok(await page.$('#s2tabs [data-t="2.11"] .badge.bad'), 'SPM above the maximum is flagged');
  await page.fill('#puT [data-spm="0"]', '100');
  await page.fill('#puT [data-spm="1"]', '100');
  await page.waitForTimeout(500);
  assert.equal(await page.$('#s2tabs [data-t="2.11"] .badge.bad'), null);
  assert.match(await page.textContent('#puT [data-pt="flow"]'), /^992\.9$/, 'total flow of two pumps at 100 SPM');
  assert.match(await page.textContent('#puKpis'), /2\s*of 2/);
  await shot('10c-mud-pumps');
  step('mud pumps: two pumps from the well configuration, SPM entered, flow rate calculated');
  noErrors('mud pumps');

  // 12.0 Solids control equipment: equipment from the well configuration, screens, hours, densities.
  await page.click('#s2tabs [data-t="2.12"]');
  await page.waitForSelector('#soSh');
  assert.equal(await page.$$eval('#soSh tbody tr', (t) => t.length), 2, 'both shakers');
  assert.equal(await page.inputValue('#soSh [data-sg="shakers"][data-si="0"][data-sd="0"]'), '120', 'screens from the configuration');
  assert.match(await page.textContent('#soEq'), /Mud cleaner 1/);
  assert.equal(await page.inputValue('#soEq [data-sg="equipment"][data-sd="1"]'), '200', 'mud cleaner screens');
  await page.fill('#soSh [data-ui="0"][data-uk="hours"]', '24');
  await page.fill('#soSh [data-sg="shakers"][data-si="0"][data-sd="0"]', '140');
  await page.waitForTimeout(500);
  assert.match(await page.textContent('#soKpis'), /165 %/, '992.9 gpm over one 600 gpm shaker');
  assert.ok(await page.$('#s2tabs [data-t="2.12"] .dot.warn'), 'overloaded shaker warned');
  await page.fill('#soSh [data-ui="1"][data-uk="hours"]', '24');
  const cfRow = await page.$('#soEq tr:has-text("HS centrifuge")');
  await (await cfRow.$('[data-uk="hours"]')).fill('10');
  await (await cfRow.$('[data-uk="uf_kgm3"]')).fill('16.5');
  await (await cfRow.$('[data-uk="of_kgm3"]')).fill('9.5');
  await page.waitForTimeout(500);
  assert.match(await page.textContent('#soKpis'), /83 %/, 'two shakers');
  assert.match(await (await cfRow.$("[data-dd]")).textContent(), /^7(\.0+)?$/, "UF − OF in ppg");
  await shot('10d-solids-control');
  step('solids control: shakers and mud cleaner screens from the configuration, hours, load and densities');
  noErrors('solids control');

  // 13.0 Product inventory: receipt, consumption (fresh mix / treatment by pit), transfer out, adjustment.
  await page.click('#s2tabs [data-t="2.13"]');
  await page.waitForSelector('#ivSub');
  await page.click('[data-isub="receipt"]');
  await page.click('#ivAdd');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="product_id"]', String(pBar));
  await page.fill('#ivT tbody tr:last-child [data-ik="qty"]', '500');
  await page.click('#ivAdd');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="product_id"]', String(pEmu));
  await page.fill('#ivT tbody tr:last-child [data-ik="qty"]', '10');
  await page.click('[data-isub="consumption"]');
  await page.click('#ivAdd');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="product_id"]', String(pBar));
  await page.selectOption('#ivT tbody tr:last-child [data-ik="sub_type"]', 'Treatment');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="pit_id"]', String(pitA));
  await page.fill('#ivT tbody tr:last-child [data-ik="qty"]', '100');
  await page.click('#ivAdd');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="product_id"]', String(pEmu));
  await page.fill('#ivT tbody tr:last-child [data-ik="qty"]', '2');
  assert.match(await page.textContent('#ivT tbody tr:last-child [data-ik="section_id"] option:first-child'), /^Report section/, 'consumption can be linked to an interval / section');
  await page.click('[data-isub="transfer_out"]');
  await page.click('#ivAdd');
  await page.selectOption('#ivT tbody tr:last-child [data-ik="product_id"]', String(pBar));
  await page.fill('#ivT tbody tr:last-child [data-ik="qty"]', '50');
  await page.click('[data-isub="consumption"]');
  await page.waitForTimeout(600);
  // 100 sacks × 100 lb ÷ 4.2 SG = 1.0800 m3 = 6.79 bbl; 2 drums × 55 gal = 2.62 bbl; total 9.41 bbl.
  assert.match(await page.textContent('#ivT tbody tr:first-child [data-iv]'), /^6\.79$/, 'barite volume added');
  assert.match(await page.textContent('#ivKpis'), /9\.4 bbl/, 'volume added in total');
  const stockTxt = await page.textContent('#ivStock');
  assert.match(stockTxt, /Barite \(synthetic\).*\+500.*−100.*−50.*350/s, 'closing = 500 − 100 − 50');
  assert.match(await page.textContent('#ivKpis'), /2,530\.00/, 'cost: 100 × 12.50 + 2 × 640');
  assert.match(await page.textContent('#cDaily'), /2,530\.00/, 'daily cost card follows the consumption');
  await shot('10e-product-inventory');
  step('product inventory: receipts, consumption by pit with volume added, transfer out, closing stock and cost');
  noErrors('product inventory');

  // 14.0 Fluid inventory (volumes in bbl): Active 1 opens at 20 m3 (125.80 bbl), Reserve 1 at 10 m3 (62.90 bbl); the hole
  // volume is calculated from the geometry typed in 1.0 to 5.0 (first report with fluids: the hole is full already).
  await page.click('#s2tabs [data-t="2.14"]');
  await page.waitForSelector('#flSub');
  assert.match(await page.textContent('#flHole'), /Hole volume not calculated: no hole size for 450\.0 m/, 'no open hole size yet');
  // 3.0 Open hole: 12-1/4" from the shoe (1,200 ft) to the MD; the hole volume follows.
  await page.click('#s2tabs [data-t="2.3"]');
  await page.fill('#s2body [data-k="hole_size_mm"]', '12.25');
  await page.press('#s2body [data-k="hole_size_mm"]', 'Tab');
  await page.waitForTimeout(500);
  await page.click('#s2tabs [data-t="2.14"]');
  await page.waitForSelector('#flHoleV');
  const flRow = '#flT tbody tr:last-child';
  // + Add: wait until the new line is drawn (the checks run first).
  const flAdd = async () => {
    const before = await page.$$eval('#flT tbody tr[data-fx]', (t) => t.length);
    await page.click('#flAdd');
    await page.waitForFunction((b) => document.querySelectorAll('#flT tbody tr[data-fx]').length > b, before);
  };
  // Whole mud from the fluid master: 100 bbl at 13.89 per bbl into the reserve pit.
  await flAdd();
  assert.equal(await page.$eval(`#flT tr.fl-rc [data-fk="sub_type"]`, (e) => e.value), 'Whole mud from mud plant');
  assert.equal(await page.$eval(`#flT tr.fl-rc [data-fk="fluid_id"]`, (e) => e.value), String(obmRev), 'the only fluid of the master is chosen');
  // No receiving tank on the receipt: the volume received is distributed into tanks, each with its status.
  assert.doesNotMatch(await page.textContent('#flT thead'), /Receiving tank|Inventory/);
  const rc = '#flT tr.fl-rc'; const fd = '#flT tr.fl-dist';
  const tanks = async () => page.$$eval(`${fd} [data-dk="to_loc"]:first-of-type option`, (o) => o.map((x) => x.value).filter(Boolean));
  assert.ok((await tanks()).includes(String(pitR)) && (await tanks()).includes(String(pitA)), 'every tank is offered, Active and Reserve');
  assert.equal(await page.$$eval(`${fd} [data-dk="to_loc"] option[value="hole"]`, (o) => o.length), 0, 'a calculated hole takes no receipts');
  await page.selectOption(`${fd} [data-dk="to_loc"]`, String(pitR));
  await page.waitForTimeout(400);
  await page.fill(`${rc} [data-fk="volume_m3"]`, '100');
  await page.waitForTimeout(600);
  assert.equal(await page.$eval(`${fd} [data-dk="volume_m3"]`, (e) => e.value), '100', 'one tank takes the whole volume received');
  assert.match(await page.textContent(`${fd} [data-dsum]`), /all distributed/);
  // Split: 60 into the first tank, + Tank offers the 40 left.
  await page.fill(`${fd} [data-dk="volume_m3"]`, '60');
  await page.waitForTimeout(300);
  assert.match(await page.textContent(`${fd} [data-dsum]`), /Distributed 60.* of 100.*40.* still to distribute/);
  await page.click(`${fd} [data-dadd]`);
  await page.waitForFunction(() => document.querySelectorAll('#flT tr.fl-dist [data-dk="volume_m3"]').length === 2);
  assert.equal(await page.$$eval(`${fd} [data-dk="volume_m3"]`, (e) => e[1].value), '40', 'the second tank gets what is left');
  assert.match(await page.textContent(`${fd} [data-dsum]`), /all distributed/);
  await page.click(`${fd} [data-drm="${await page.$eval(rc, (e) => e.dataset.fx)}:1"]`);
  await page.waitForFunction(() => document.querySelectorAll('#flT tr.fl-dist [data-dk="volume_m3"]').length === 1);
  await page.fill(`${fd} [data-dk="volume_m3"]`, '100');
  await page.waitForTimeout(500);
  // Tank status on the receipt: Reserve 1 put into the Active system and back.
  assert.equal(await page.$eval(`${fd} [data-drole="${pitR}"]`, (e) => e.value), 'reserve');
  await page.selectOption(`${fd} [data-drole="${pitR}"]`, 'active');
  await page.waitForSelector(`${fd} [data-drole="${pitR}"].active`);
  assert.match(await page.textContent(fd), /was Reserve/);
  await shot('10e-receipt-tank-status');
  await page.selectOption(`${fd} [data-drole="${pitR}"]`, 'reserve');
  await page.waitForSelector(`${fd} [data-drole="${pitR}"].reserve`);
  assert.doesNotMatch(await page.textContent(fd), /was Reserve/);
  assert.equal(await page.textContent(`${rc} [data-fc]`), '1,389.00', 'cost = 100 bbl × 13.89');
  await page.click('[data-fsub="transfer"]');
  await flAdd();
  await page.selectOption(`${flRow} [data-fk="from_loc"]`, String(pitR));
  await page.selectOption(`${flRow} [data-fk="to_loc"]`, String(pitA));
  await page.fill(`${flRow} [data-fk="volume_m3"]`, '50');
  await page.selectOption(`${flRow} [data-fk="fluid_id"]`, String(obmRev));
  await page.click('[data-fsub="loss"]');
  await flAdd();
  await page.selectOption(`${flRow} [data-fk="sub_type"]`, 'Formation (downhole)');
  await page.waitForTimeout(400);
  assert.equal(await page.$eval(`${flRow} [data-fk="from_loc"]`, (e) => e.value), 'hole', 'a downhole loss comes out of the hole');
  await page.fill(`${flRow} [data-fk="volume_m3"]`, '10');
  await page.waitForTimeout(700);
  // Active 1 = 125.80 + 50 + 9.41 (products of 13.0) − 10 (hole loss made up from Active 1, the pit filling the hole).
  const locTxt = (k) => page.textContent(`#flLoc tr[data-lk="${k}"] [data-c="closing"]`);
  assert.match(await locTxt(String(pitA)), /^175\.21$/, 'active pit with the product volume and the hole make-up');
  assert.match(await locTxt(String(pitR)), /^112\.90?$/);
  const holeTxt = (await page.textContent('#flHoleV')).replace(/\s*bbl.*/, '');
  assert.ok(Number(holeTxt.replace(/,/g, '')) > 0, 'hole volume calculated');
  assert.equal(await page.textContent(`#flLoc tr[data-lk="${pitA}"] [data-c="transfers"]`), '+40', 'transfer in 50, hole make-up 10');
  assert.match(await page.textContent('#flStock'), /OBM 80\/20 MW-11\.0.*\+100.*−50.*50/s, 'fluid stock: received 100, used 50, closing 50');
  assert.match(await page.textContent('#cDaily'), /3,919\.00/, 'daily cost: products 2,530 + whole mud 1,389');
  // Measured volume of the reserve pit: 110 bbl, 2.90 bbl less; booked as a correction.
  await page.fill(`#flLoc [data-fm="${pitR}"]`, '110');
  await page.waitForTimeout(600);
  assert.match(await page.textContent(`#flLoc tr[data-lk="${pitR}"] [data-c="diff"]`), /^−2\.90?$/);
  await page.click(`[data-fbook="${pitR}"]`);
  await page.waitForTimeout(600);
  assert.match(await locTxt(String(pitR)), /^110(\.0+)?$/, 'correction booked');
  assert.equal(await page.$eval('#flSub .on', (b) => b.dataset.fsub), 'adjustment');
  // 14.1 Tank schematic (its own tab since build 72).
  await shot('10f-fluid-inventory');
  await page.click('#s2tabs [data-t="tk"]');
  await page.waitForFunction((a) => { const c = document.querySelector(`#flTanks [data-tank="${a}"]`); return c && /Barite \(synthetic\)/.test(c.textContent); }, String(pitA), { timeout: 8000 });
  assert.equal(await page.$$eval('#flTanks .tk-card.active, #flTanks .tk-card.hole', (c) => c.length), 2, 'Active 1 and the hole in the active system');
  assert.equal(await page.$$eval('#flTanks .tk-card.reserve', (c) => c.length), 1, 'Reserve 1');
  assert.match(await page.textContent(`#flTanks [data-tank="${pitR}"]`), /\b110\b/, 'tank volume as booked');
  assert.match(await page.textContent(`#flTanks [data-tank="${pitR}"]`), /% full/);
  await page.selectOption('#tkProd', { label: (await page.$$eval('#tkProd option', (o) => o.map((x) => x.textContent))).find((x) => /Barite/.test(x)) });
  assert.match(await page.textContent(`#flTanks [data-tank="${pitA}"] .tk-conc`), /Barite \(synthetic\)\s*[\d.]+/);
  if (shots) { const el = await page.$('#flTanks'); await el.screenshot({ path: path.join(shots, '10k-tank-schematic.png') }); }
  await page.click('#s2tabs [data-t="2.14"]');
  step(`fluid inventory: whole mud from the fluid master with cost, transfer, downhole loss made up from the active pit, hole ${holeTxt} bbl calculated, measured volume booked`);
  noErrors('fluid inventory');
  // Active inventory: products and fluids together.
  await page.click('#s2tabs [data-t="inv"]');
  await page.waitForSelector('#aiKpis');
  assert.match(await page.textContent('#aiKpis'), /Fluid on location/);
  assert.match(await page.textContent('#aiKpis'), /whole mud 694\.50/, 'whole mud stock value 50 bbl × 13.89');
  assert.match(await page.textContent('#aiProducts'), /Barite \(synthetic\).*350/s);
  assert.match(await page.textContent('#aiFluids'), /Reserve 1.*110/s);
  await shot('10g-active-inventory');
  step('active inventory: fluid by pit and hole, by system and fluid type, product stock and value');
  noErrors('active inventory');

  // 15.0 Product concentration: the lines of 13.0 and 14.0 as on screen.
  await page.click('#s2tabs [data-t="2.14"]');
  await page.waitForSelector('#flKpis');
  assert.match(await page.textContent('#flKpis'), /Active pit volume/, 'active pit volume card');
  await page.click('#s2tabs [data-t="2.15"]');
  await page.waitForSelector('#ccT');
  assert.match(await page.textContent('#ccT'), /Barite \(synthetic\)/);
  assert.equal(await page.$$eval('#ccBal .tag.bad', (t) => t.length), 0, 'mass balance closes');
  assert.ok(await page.$$eval('#ccSrc tbody tr', (t) => t.length) >= 2, 'sources listed');
  await shot('10i-product-concentration');
  step('product concentration: added and retained per product, mass balance, sources');
  noErrors('product concentration');

  // One Save button saves the header and every section.
  await page.click('#save');
  await page.waitForTimeout(900);
  const saved = db.getReportS2(r2);
  assert.equal(saved.s2.bha_id, bha.id, 'BHA linked to the report');
  const mud = db.getReportMud(r2);
  assert.equal(mud.saved, true); assert.equal(mud.checks.length, 2); assert.equal(mud.rheo_model, 'hb');
  assert.ok(Math.abs(mud.checks[0].mw - 12 * 119.826427) < 1e-6, 'mud weight stored in kg/m3');
  assert.equal(mud.check.calc[0].pv, 21);
  await page.waitForSelector('#s2tabs .on[data-t="2.15"]', { state: 'attached' });
  assert.match(await page.textContent('#cDaily'), /3,919\.00/, 'saved daily cost');
  await shot('09-saved');
  if (shots) { await page.setViewportSize({ width: 1440, height: 4200 }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, '09b-report-full.png') }); await page.setViewportSize({ width: 1440, height: 900 }); }
  const invSaved = db.getReportInventory(r2);
  assert.equal(invSaved.saved, true); assert.equal(invSaved.tx.length, 5);
  assert.equal(invSaved.check.stock.find((x) => x.product_id === pBar).closing, 350);
  const flSaved = db.getReportFluids(r2);
  assert.equal(flSaved.saved, true); assert.equal(flSaved.tx.length, 4); assert.equal(flSaved.measured[String(pitR)] !== undefined, true);
  assert.equal(flSaved.check.totals.hole_auto, true);
  const holeSaved = flSaved.check.locations.find((l) => l.key === 'hole').closing_m3;
  assert.ok(Math.abs(holeSaved / 0.158987294928 - Number(holeTxt.replace(/,/g, ''))) < 0.06, 'saved hole volume = the one shown');
  assert.ok(Math.abs(db._get('SELECT hole FROM volumes WHERE report_id = ?', [r2]).hole - holeSaved / 0.158987294928) < 1e-3, 'dashboard volumes in bbl');
  assert.ok(Math.abs(flSaved.check.totals.fluid_cost - 1389) < 1e-6);
  const solSaved = db.getReportSolids(r2);
  assert.equal(solSaved.saved, true); assert.equal(solSaved.shakers[0].screens[0].mesh, '140'); assert.equal(solSaved.shakers[0].hours, 24);
  assert.ok(Math.abs(solSaved.equipment.find((e) => e.category === 'Centrifuge').uf_kgm3 - 16.5 * 119.826427) < 1e-6, 'density stored in kg/m3');
  const pumpsSaved = db.getReportPumps(r2);
  assert.equal(pumpsSaved.saved, true); assert.equal(pumpsSaved.pumps.find((p) => p.pump_id === mp1).spm, 100);
  // Tank transaction history: the receipt into the reserve tank with its running balance.
  await page.click('#s2tabs [data-t="2.14"]');
  await page.waitForSelector('#flLgCat');
  await page.selectOption('#flLgCat', 'reserve');
  await page.waitForSelector('#flLedgerT');
  assert.match(await page.textContent('#flLedgerT'), /Initial volume.*Receipt.*Whole mud from mud plant.*100/s, 'reserve tank history shows the receipt');
  await shot('10h-tank-history');
  // 6 Transaction history: the saved lines with Undo (reason on the line) and Restore.
  assert.match(await page.textContent('#flSub'), /Transaction history/);
  await page.click('[data-fsub="history"]');
  await page.waitForSelector('#flHist [data-thlist] [data-undo]');
  assert.equal(await page.$$eval('#flHist [data-thlist] [data-undo]', (b) => b.length), 4, 'the four saved fluid lines of this report');
  const firstFl = flSaved.tx[0];
  await page.click('#flHist [data-thlist] [data-undo]');
  await page.fill('#flHist [data-ureason]', 'UI test');
  await page.click('#flHist [data-uok]');
  await page.waitForFunction(() => document.querySelectorAll('#flHist [data-restore]').length === 1);
  assert.equal(db.getReportFluids(r2).tx.length, 3, 'line taken out of the report');
  assert.match(await page.textContent('#flHist [data-thundone]'), /UI test/);
  assert.equal(await page.textContent('#flSub [data-fsub="receipt"] .cnt'), String(flSaved.tx.filter((t) => t.tx_type === 'receipt').length - (firstFl.tx_type === 'receipt' ? 1 : 0)), 'the lines on screen follow');
  await shot('10j-fluid-history-undo');
  await page.click('#flHist [data-restore]');
  await page.waitForFunction(() => document.querySelectorAll('#flHist [data-restore]').length === 0 && document.querySelectorAll('#flHist [data-undo]').length === 4);
  assert.deepEqual(db.getReportFluids(r2).tx.map((t) => [t.tx_type, t.volume_m3]), flSaved.tx.map((t) => [t.tx_type, t.volume_m3]), `restored at its place ${JSON.stringify(db.getReportFluids(r2).tx.map((t) => [t.tx_type, t.volume_m3]))} vs ${JSON.stringify(flSaved.tx.map((t) => [t.tx_type, t.volume_m3]))}`);
  // 15.0: the product lines behind the concentrations, with undo.
  await page.click('#s2tabs [data-t="2.15"]');
  await page.waitForSelector('#ccMode');
  await page.click('[data-ccm="hist"]');
  await page.waitForSelector('#ccHist [data-thlist] [data-undo]');
  assert.equal(await page.$$eval('#ccHist [data-thlist] [data-undo]', (b) => b.length), 5, 'the five saved product lines of this report');
  await page.click('#ccHist [data-thlist] [data-undo]');
  await page.click('#ccHist [data-uok]');
  await page.waitForFunction(() => document.querySelectorAll('#ccHist [data-restore]').length === 1);
  assert.equal(db.getReportInventory(r2).tx.length, 4);
  await shot('10k-concentration-history-undo');
  await page.click('#ccHist [data-restore]');
  await page.waitForFunction(() => document.querySelectorAll('#ccHist [data-restore]').length === 0 && document.querySelectorAll('#ccHist [data-undo]').length === 5);
  assert.equal(db.getReportInventory(r2).tx.length, 5);
  assert.equal(db.getReportInventory(r2).check.stock.find((x) => x.product_id === pBar).closing, 350, 'stock as before');
  await page.click('[data-ccm="conc"]');
  await page.waitForSelector('#ccT', { state: 'visible' });
  step('transaction history: undo and restore of a 14.0 and a 13.0 line');
  noErrors('transaction history');

  // 16.0 Hydraulics: the sheet of the daily mud report from the sections of this report.
  await page.click('#s2tabs [data-t="2.16"]');
  await page.waitForSelector('#hyT, #hyReason');
  assert.equal(await page.$('#hyReason'), null, await page.$eval('#hyReason', (e) => e.textContent).catch(() => ''));
  assert.match(await page.textContent('#hyT'), /Length.*Ann\. Vel\..*Crit\. Vel\..*DS Vel\..*DS P\. Loss.*Ann\. P\. Loss/s);
  assert.match(await page.textContent('#hyLoss'), /Total P\. Loss.*Bit Loss.*DS Loss.*Ann\. Loss.*DH Tools.*Motor/s);
  assert.match(await page.textContent('#hyEcd'), /ECD \/ \+ Cut at Shoe.*ECD \/ \+ Cut at TD.*ESD \/ \+ Cut at Shoe.*ESD \/ \+ Cut at TD/s);
  assert.match(await page.textContent('#hyBit'), /Bit JV.*Bit HHP \/ HSI.*PV \/ YP/s);
  assert.match(await page.textContent('#hyCirc'), /Surf\. – Bit.*Btm up.*Surf\. – Surf\..*Pits/s);
  const totalBefore = await page.textContent('#hyLoss tr.hl td');
  await page.fill('[data-hy="motor_kpa"]', '300');
  await page.waitForFunction((t) => document.querySelector('#hyLoss tr.hl td') && document.querySelector('#hyLoss tr.hl td').textContent !== t, totalBefore);
  const tot = (x) => Number(x.replace(/,/g, ''));
  assert.ok(Math.abs(tot(await page.textContent('#hyLoss tr.hl td')) - tot(totalBefore) - 300) <= 1, 'motor loss of 300 psi added to the total');
  await shot('10l-hydraulics');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#dirty') && document.querySelector('#dirty').classList.contains('hidden'));
  await page.waitForSelector('#s2tabs .on[data-t="2.16"]', { state: 'attached' });
  await page.waitForSelector('#repTabs [data-rt]');
  const hyd = db.hydraulicsReport(r2);
  assert.equal(hyd.saved, true); assert.ok(Math.abs(hyd.settings.motor_kpa - 300 * 6.894757293) < 1e-6, 'motor loss stored in kPa');
  assert.equal(hyd.result.ok, true);
  step(`hydraulics: ${hyd.result.sections.length} annular sections, total ${Math.round(hyd.result.losses.total_kpa / 6.894757293)} psi, ECD at TD ${(hyd.result.td.ecd_kgm3 / 119.826427).toFixed(2)} ppg`);
  noErrors('hydraulics');
  step(`saved: ${saved.casing.length} casing string(s), BHA ${saved.s2.bha_id}, ${mud.checks.length} mud checks`);
  noErrors('save');

  // RECAP, after the Casing Master: interval cumulative usage, monthly product usage, monthly fluid transactions.
  assert.deepEqual(await page.$$eval('#repTabs [data-rt]', (b) => b.map((x) => x.textContent)), ['Daily report', 'BHA Master & well BHAs', 'Drill String Master', 'Casing Master', 'RECAP']);
  await page.click('#repTabs [data-rt="s2-recap"]');
  await page.waitForSelector('#rcProd');
  assert.equal(await page.$eval('#repTabs .on', (el) => el.dataset.rt), 's2-recap');
  assert.match(await page.textContent('#rcProd'), /Barite \(synthetic\).*100.*Total cost/s, 'barite consumed, by section');
  assert.match(await page.textContent('#rcProd tfoot'), /2,530\.00/, 'cost: 100 × 12.50 + 2 × 640');
  assert.match(await page.textContent('#rcFl'), /Whole mud received \(bbl\).*100/s);
  await shot('13a-recap-interval');
  await page.click('[data-rk="products"]');
  await page.waitForSelector('#rcMon');
  assert.match(await page.textContent('#rcMon'), /Barite \(synthetic\).*100.*1,250\.00/s, 'monthly usage: 100 sacks, 1,250.00');
  assert.match(await page.textContent('#rcMon tfoot'), /2,530\.00/);
  await shot('13b-recap-monthly-products');
  await page.click('[data-rk="fluids"]');
  await page.waitForSelector('#rcDel');
  assert.match(await page.textContent('#rcDel'), /UI-OBM-11.*13\.89.*100.*1,389\.00/s, 'whole mud delivered: 100 bbl × 13.89');
  const xl = page.waitForEvent('download');
  await page.click('#rcXl');
  assert.match((await xl).suggestedFilename(), /^recap-fluids-.*\.xlsx$/);
  await shot('13c-recap-monthly-fluids');
  await page.click('[data-rk="conc"]');
  await page.waitForSelector('#ccTrend');
  assert.match(await page.textContent('#ccTrend'), /#2/);
  await page.selectOption('#ccView', 'sections');
  await page.waitForSelector('#ccSec');
  await page.selectOption('#ccView', 'rig');
  await page.waitForSelector('#ccRig');
  await shot('13d-recap-concentration');
  step('RECAP: interval cumulative usage, monthly product usage and monthly fluid transactions, Excel export');
  noErrors('recap');

  // Actual survey against the planned survey (Directional survey page).
  const svId = db.createSurveyRevision(wellId);
  db.saveSurveyStations(typeof svId === 'object' ? svId.id : svId, [{ md_m: 0, inc_deg: 0, azi_deg: 0 }, { md_m: 500, inc_deg: 0, azi_deg: 0 }, { md_m: 1500, inc_deg: 30, azi_deg: 45 }]);
  const wbA = new ExcelJS.Workbook(); const wsA = wbA.addWorksheet('MWD');
  [['MD (m)', 'Inc (deg)', 'Azi (deg)', 'Comments'], [0, 0, 0, 'tie-in'], [500, 0.2, 10, null], [900, 11, 52, 'MWD'], [1200, 21, 55, 'MWD']].forEach((r) => wsA.addRow(r));
  const st0 = await db.importStart('survey_actual', wellId, { name: 'mwd.xlsx', bytes: new Uint8Array(await wbA.xlsx.writeBuffer()) });
  const optA = { sheet: st0.sheet, headerRow: st0.headerRow, mapping: st0.mapping, units: st0.units, options: {} };
  db.importPreview(st0.token, optA); await db.importCommit(st0.token, { ...optA, mode: 'valid' });
  await page.evaluate((id) => { window.setWell && window.setWell(id); }, wellId);
  await go('s1-survey');
  await page.waitForSelector('#asTable');
  assert.equal(await page.$$eval('#asTable tbody tr', (t) => t.length), 4, 'four actual stations');
  assert.match(await page.textContent('#svActual'), /Largest deviation/);
  await page.fill('#svActual [data-k="tol"]', '1');
  await page.press('#svActual [data-k="tol"]', 'Tab');
  await page.waitForTimeout(600);
  assert.ok(await page.$('#asTable tr.wrn'), 'stations beyond a 1 ft tolerance are flagged');
  await page.evaluate(() => { document.querySelector('#svActual').scrollIntoView(); });
  await shot('11-actual-survey');
  step('actual survey: 4 stations compared with the plan, deviation flagged against the tolerance');
  noErrors('actual survey');

  // Mud cleaner screens in Well management → Solids control equipment.
  await go('s1-solids');
  await page.waitForSelector('[data-eeq]');
  await page.click(`[data-eeq="${mcId}"]`);
  await page.waitForSelector('.modal #mcScr');
  assert.equal(await page.$$eval('.modal #scr tbody tr', (t) => t.length), 2, 'mud cleaner screen decks');
  await page.fill('.modal #mcf [data-k="number_of_screens"]', '3');
  assert.equal(await page.$$eval('.modal #scr tbody tr', (t) => t.length), 3);
  await page.fill('.modal #scr tbody tr:nth-child(3) [data-k="mesh"]', '250');
  await shot('12-mud-cleaner-screens');
  await page.click('.modal button.primary');
  await page.waitForTimeout(600);
  assert.deepEqual(db.listSolids(wellId).equipment.find((e) => e.id === mcId).screens.map((x) => x.mesh), ['200', '200', '250']);
  await page.click('[data-eeq]:not([data-eeq="' + mcId + '"])');
  await page.waitForSelector('.modal #mcScr', { state: 'attached' });
  assert.equal(await page.$eval('.modal #mcScr', (el) => el.style.display), 'none', 'no screens for a centrifuge');
  step('mud cleaner: screens edited like a shaker; none for other equipment');
  noErrors('mud cleaner screens');

  console.log('Stage 2 UI run passed');
  await require('../../src/services/ocr').stopOcr();
  await browser.close();
  h.server.close();
})().catch((e) => { console.error(e); process.exit(1); });
