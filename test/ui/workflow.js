'use strict';
// End-to-end UI run of the whole Stage 1 workflow in a real browser (Chromium via Playwright):
// first administrator → new well → five imports → pits, pumps, solids → validation → approval → daily reporting.
// Usage: node test/ui/workflow.js [screenshotDir]
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { chromium } = require('playwright');
const { start } = require('./harness');
const { MudDatabase } = require('../../src/db');

(async () => {
  const shots = process.argv[2] || null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mudwf-'));

  // Excel files to import: the module templates, which carry example rows.
  const gen = await MudDatabase.open(path.join(tmp, 'gen.db'));
  const files = {};
  for (const m of ['inventory', 'obm', 'pddp', 'mudprog', 'survey', 'formations']) {
    files[m] = path.join(tmp, `${m}.xlsx`);
    fs.writeFileSync(files[m], Buffer.from(await gen.importTemplate(m, null)));
  }
  gen.close();

  const h = await start(path.join(tmp, 'ui.db'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.accept());
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const toastText = async () => page.textContent('#toast');
  const go = async (v) => { await page.evaluate((x) => window.go(x), v); await page.waitForTimeout(300); };
  const fill = async (root, vals) => {
    for (const [k, v] of Object.entries(vals)) {
      const sel = `${root} [data-k="${k}"]`;
      const tag = await page.$eval(sel, (el) => el.tagName);
      if (tag === 'SELECT') await page.selectOption(sel, String(v)); else await page.fill(sel, String(v));
    }
  };
  const modalButton = (label) => page.click(`.modal footer button:has-text("${label}")`);
  const step = (msg) => console.log(`- ${msg}`);

  await page.goto(h.url);
  await page.fill('input[name=full_name]', 'Site Admin');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'secret1');
  await page.fill('input[name=password2]', 'secret1');
  await page.click('form.login button');
  await page.waitForSelector('#userbox b');
  step('first administrator created and signed in');

  // 1. New well
  await go('s1-new');
  await fill('#wf', {
    name: 'Burgan-101', well_number: 'BG-101', rig_name: 'Rig 7', client_name: 'KOC', contractor_name: 'SLB Drilling', field: 'Burgan', location: 'Block 4',
    country: 'Kuwait', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-15', planned_td_m: '9800', engineer_name: 'A. Engineer',
  });
  await page.click('#saveW');
  await page.waitForSelector('.modgrid');
  const code = await page.textContent('#s1well option:checked');
  assert.match(code, /Burgan-101 · WL-\d{4}-0001/);
  await shot('01-config-new');
  step(`well created: ${code}`);

  const importFile = async (module, view) => {
    await go(view);
    await page.click('#imp');
    await page.setInputFiles('#fileIn', files[module]);
    await page.click('#next2');
    await page.waitForSelector('#commit:not([disabled])');
    await shot(`imp-${module}-preview`);
    await page.click('#commit');
    await page.waitForSelector('#fin');
    const summary = await page.textContent('.summary');
    assert.match(summary.replace(/\s+/g, ''), /0Rejected/, `${module}: template rows were rejected: ${summary}`);
    await page.click('#fin');
    await page.waitForTimeout(400);
    return summary;
  };

  // 2. Master inventory
  step(`inventory import: ${(await importFile('inventory', 's1-inventory')).replace(/\s+/g, ' ').trim()}`);
  await shot('02-inventory');
  assert.ok(await page.$$eval('[data-pid]', (r) => r.length) > 0, 'products assigned to the well');

  // 3. OBM: upload the master, select formulations, add them to the well and approve in one step; remove asks first
  await importFile('obm', 's1-obm');
  assert.equal(await page.$$eval('[data-rmf]', (r) => r.length), 0, 'upload adds nothing to the well');
  await page.check('#obmHead');
  await page.click('#addAppr');
  await page.waitForTimeout(600);
  const inWell = await page.$$eval('[data-rmf]', (r) => r.length);
  assert.ok(inWell > 0, 'formulations added to the well');
  assert.ok(!(await page.$('.notice.warn')), 'added formulations are approved');
  await shot('03-obm');
  page.removeAllListeners('dialog');
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.click('[data-rmf]');
  await page.waitForTimeout(300);
  assert.match(asked, /Remove .* OBM inventory/);
  assert.equal(await page.$$eval('[data-rmf]', (r) => r.length), inWell, 'nothing removed when cancelled');
  page.on('dialog', (d) => d.accept());
  step(`OBM master uploaded, ${inWell} formulations added to the well and approved; remove asks for confirmation`);

  // 4-6, 10. Revisioned imports, then approval
  for (const [module, view] of [['pddp', 's1-pddp'], ['mudprog', 's1-mudprog'], ['survey', 's1-survey'], ['formations', 's1-formations']]) {
    await importFile(module, view);
    await page.click('#appRev');
    await page.waitForTimeout(500);
    assert.match(await page.textContent('#s1body .toolbar'), /Approved/);
    await shot(`04-${module}`);
    step(`${module} imported and approved`);
  }

  // 7. Pit
  await go('s1-pits');
  await page.click('#addPit');
  await fill('#pf', { name: 'Active 1', shape: 'Rectangular', length_m: '20', width_m: '8', height_m: '8', working_capacity_m3: '200', dead_volume_m3: '15', initial_volume_m3: '150' });
  await page.waitForTimeout(300);
  const calc = await page.textContent('[data-calc="calc"]');
  assert.match(calc, /^227\.9[78] bbl/, `20×8×8 ft = 1280 ft³ = 227.97 bbl, got ${calc}`);
  await modalButton('Save pit');
  await page.waitForSelector('.pit');
  await shot('07-pits');
  step(`pit saved, calculated capacity ${calc}`);

  // 8. Pump
  await go('s1-pumps');
  await page.click('#addPump');
  await fill('#mf', { name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: '6.5', stroke_length_mm: '12', max_spm: '120', spm: '100' });
  await page.waitForTimeout(400);
  const perf = await page.textContent('#perf');
  assert.match(perf, /0\.1231/, `triplex 6.5" × 12" = 0.12312 bbl/stk, got ${perf}`);
  await modalButton('Save pump');
  await page.waitForSelector('tr[data-pump]');
  await shot('08-pumps');
  step('pump saved, displacement 0.1231 bbl/stk');

  // 9. Solids: one shaker with screens and one centrifuge
  await go('s1-solids');
  await page.click('#addSh');
  await fill('#sf', { name: 'Shaker 1', manufacturer: 'Derrick', number_of_screens: '3' });
  await page.dispatchEvent('[data-k="number_of_screens"]', 'change');
  const screens = await page.$$('#scr tbody tr');
  assert.strictEqual(screens.length, 3);
  await page.fill('#scr tbody tr:nth-child(1) [data-k="api_number"]', '170');
  await modalButton('Save shaker');
  await page.waitForSelector('.modal-back', { state: 'detached', timeout: 5000 }).catch(async () => { await page.screenshot({ path: path.join(os.tmpdir(), 'shaker-fail.png') }); throw new Error(`shaker not saved: ${await toastText()} ${errors.join(' | ')}`); });
  await page.selectOption('#newCat', 'Centrifuge');
  await page.click('#addEq');
  await fill('#ef', { name: 'HS centrifuge', units: '1' });
  await modalButton('Save');
  await page.waitForTimeout(400);
  await shot('09-solids');
  step('shaker and centrifuge saved');

  // 11-12 defaults (Oilfield units, USD) are complete. Validation and approval:
  await go('s1-validate');
  await page.waitForSelector('#approve');
  await shot('10-validate');
  assert.ok(!(await page.$eval('#approve', (b) => b.disabled)), 'approve is enabled');
  await page.click('#approve');
  await modalButton('Approve');
  await page.waitForSelector('.success');
  const big = await page.textContent('.success .big');
  assert.strictEqual(big.trim(), 'WELL SETUP COMPLETED SUCCESSFULLY');
  await shot('11-complete');
  step(big.trim());
  await page.click('#proceed');
  await page.waitForTimeout(500);
  assert.strictEqual(await page.evaluate(() => window.state ? window.state.view : document.querySelector('.nav.active').dataset.view), 'reports');
  await shot('12-daily-reports');
  step('PROCEED TO DAILY MUD REPORTING opens daily reports for the well');

  // Configuration dashboard after approval, in the dark theme.
  await go('s1-config');
  await page.evaluate(() => document.querySelector('#themeBtn').click());
  await page.waitForTimeout(200);
  await shot('13-config-dark');
  const approvedCards = await page.$$eval('.modcard .pill', (p) => p.map((x) => x.textContent));
  assert.ok(approvedCards.every((t) => t === 'Approved'), approvedCards.join(','));
  for (const v of ['s1-master', 's1-units', 's1-currency', 's1-mudprog', 's1-inventory', 's1-obm', 's1-audit']) { await go(v); await page.waitForTimeout(300); await shot(`20-${v}`); }

  // Restart: data comes back from the file.
  await browser.close();
  h.server.close();
  h.db.close();
  const again = await MudDatabase.open(path.join(tmp, 'ui.db'));
  const st = again.wellSetupStatus(again.listWellMasters({})[0].id);
  assert.strictEqual(st.setup_status, 'Approved');
  assert.strictEqual(st.completion, 100);
  again.close();
  step('after restart the well is still Approved at 100 %');

  console.log(errors.length ? `BROWSER ERRORS:\n${errors.join('\n')}` : 'No browser errors.');
  if (errors.length) process.exitCode = 1;
})().catch((e) => { console.error(e); process.exit(1); });
