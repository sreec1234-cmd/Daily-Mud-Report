'use strict';
// Opens every screen once and saves screenshots: node test/ui/explore.js <outDir> [theme]
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');
const { start } = require('./harness');

(async () => {
  const out = process.argv[2] || path.join(os.tmpdir(), 'mud-ui');
  fs.mkdirSync(out, { recursive: true });
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mudui-')), 'ui.db');
  const h = await start(dbFile);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  if (process.argv[3]) await page.addInitScript((t) => localStorage.setItem('theme', t), process.argv[3]);
  await page.goto(h.url);
  await page.fill('input[name=full_name]', 'Site Admin');
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', 'secret1');
  await page.fill('input[name=password2]', 'secret1');
  await page.click('form.login button');
  await page.waitForSelector('#userbox b');
  const views = ['s1-master', 's1-new', 's1-config', 's1-inventory', 's1-obm', 's1-pddp', 's1-mudprog', 's1-survey', 's1-pits', 's1-pumps', 's1-solids', 's1-formations', 's1-units', 's1-currency', 's1-validate', 's1-users', 's1-audit', 'dashboard'];
  for (const v of views) {
    await page.evaluate((x) => go(x), v);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `${v}.png`), fullPage: false });
  }
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
  h.server.close();
})();
