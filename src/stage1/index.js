'use strict';
// Installs the Stage 1 modules onto MudDatabase and builds the permission map used by the window bridge.
const { coreMethods, CORE_PERMS } = require('./core');

const MODULE_FILES = ['wells', 'validation', 'settings', 'products', 'imports', 'obm', 'programme', 'mudprog', 'survey', 'pits', 'pumps', 'solids', 'formations', 'engineers', 'integration', 'progimport',
  '../stage2/casing', '../stage2/drillstring', '../stage2/report2', '../stage2/mud', '../stage2/wellpath', '../stage2/reportpumps', '../stage2/reportsolids', '../stage2/reportinventory', '../stage2/reportfluids', '../stage2/recap', '../stage2/eowrecap', '../stage2/tickets', '../stage2/concentration', '../stage2/txhistory', '../stage2/hydraulics', '../stage2/tankroles', '../stage2/dmr', '../stage2/logos', '../stage2/equalize', '../stage2/tubulars', '../stage2/decimals', '../stage2/wellcost', '../stage2/wellfile'];

// Permissions for the daily-report methods that existed before Stage 1.
const LEGACY_PERMS = {
  getSettings: 'read', saveSettings: 'edit', listRigs: 'read',
  listProducts: 'read', saveProduct: 'edit', deleteProduct: 'edit',
  listWells: 'read', getWell: 'read', saveWell: 'edit', deleteWell: 'admin',
  listReports: 'read', newReportTemplate: 'read', getReport: 'read', saveReport: 'edit', deleteReport: 'edit',
  inventory: 'read', wellCostToDate: 'read', dashboard: 'read', recentReports: 'read',
};

const PERMS = { ...LEGACY_PERMS, ...CORE_PERMS };

function install(MudDatabase) {
  Object.assign(MudDatabase.prototype, coreMethods);
  for (const f of MODULE_FILES) {
    let mod;
    try { mod = require(`./${f}`); } catch (err) {
      if (err.code === 'MODULE_NOT_FOUND' && err.message.includes(`./${f}`)) continue;
      throw err;
    }
    Object.assign(MudDatabase.prototype, mod.methods);
    Object.assign(PERMS, mod.perms);
  }
}

module.exports = { install, PERMS };
