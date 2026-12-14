'use strict';
// Daily report section 12.0: solids control equipment. The shakers and the other equipment (mud cleaners, desanders,
// desilters, degassers, centrifuges, mud coolers) come from the well configuration (Well management → Solids control
// equipment). On the report the user records the screens installed today (shakers and mud cleaners), hours run, oil
// on cuttings and, for hydrocyclones and centrifuges, the underflow and overflow densities. Each saved report keeps a
// copy of the equipment it was entered with, like the mud pumps.
const { num, isBlank } = require('../stage1/core');
const { sectionName } = require('./sections');
const OOC = require('../services/ooc');

const SECTION = '2.12';
const SCREENED = ['Mud Cleaner'];
// Equipment whose underflow / overflow densities are measured.
const DENSITY = ['Mud Cleaner', 'Desander', 'Desilter', 'Centrifuge'];

const V9_SQL = `
ALTER TABLE solids_control_equipment ADD COLUMN number_of_screens INTEGER;
ALTER TABLE solids_control_equipment ADD COLUMN screen_type TEXT;
CREATE TABLE equipment_screens (
  id         INTEGER PRIMARY KEY,
  equip_id   INTEGER NOT NULL REFERENCES solids_control_equipment(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  mesh       TEXT,
  api_number TEXT,
  opening_um REAL,
  screen_type TEXT,
  UNIQUE (equip_id, position)
);
CREATE TABLE report_solids (
  report_id  INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  data_json  TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT
);
`;

const INFO = ['code', 'name', 'category', 'equipment_type', 'manufacturer', 'model', 'units', 'rated_capacity_m3min', 'status', 'number_of_screens', 'screen_type'];
const INPUT = ['hours', 'ooc_pct', 'uf_kgm3', 'of_kgm3'];
const scr = (list) => (list || []).map((x, i) => ({ position: x.position || i + 1, mesh: isBlank(x.mesh) ? null : String(x.mesh).trim(), api_number: isBlank(x.api_number) ? null : String(x.api_number).trim() }));

// Daily figures and checks. flowM3min: the circulating rate of 11.0 Mud pumps, compared with the running shakers.
function evaluateSolids(d, { flowM3min = null } = {}) {
  const errors = []; const warnings = [];
  const all = [...(d.shakers || []), ...(d.equipment || [])];
  for (const u of all) {
    const label = `${u.code ? `${u.code} ` : ''}${u.name || ''}`.trim() || 'Equipment';
    const h = num(u.hours);
    if (h !== null && (h < 0 || h > 24)) errors.push({ section: SECTION, message: `${label}: hours run must be 0 to 24.` });
    const o = num(u.ooc_pct);
    if (o !== null && (o < 0 || o > 100)) errors.push({ section: SECTION, message: `${label}: oil on cuttings must be 0 to 100 %.` });
    // Oil on cuttings worked out from the retort test.
    if (u.retort) {
      const r = OOC.calc(u.retort);
      for (const m of r.errors) errors.push({ section: SECTION, message: `${label}, oil on cuttings retort: ${m}.` });
      for (const m of r.warnings) warnings.push({ section: SECTION, message: `${label}, oil on cuttings retort: ${m}.` });
    }
    if (h > 0 && u.status && u.status !== 'Active') warnings.push({ section: SECTION, message: `${label} is "${u.status}" in the well configuration but ran ${h} h on this report.` });
    if (u.number_of_screens !== null && u.number_of_screens !== undefined && (u.screens || []).filter((x) => x.mesh || x.api_number).length > u.number_of_screens) {
      errors.push({ section: SECTION, message: `${label}: more screens than its ${u.number_of_screens} screen decks.` });
    }
    const uf = num(u.uf_kgm3); const of = num(u.of_kgm3);
    if ((uf !== null && uf <= 0) || (of !== null && of <= 0)) errors.push({ section: SECTION, message: `${label}: densities must be greater than 0.` });
    if (uf !== null && of !== null && uf > 0 && of > 0 && uf < of) warnings.push({ section: SECTION, message: `${label}: underflow is lighter than the overflow; check the readings.` });
  }
  const running = (list) => (list || []).filter((u) => num(u.hours) > 0);
  const runShakers = running(d.shakers);
  const shakerCap = runShakers.reduce((a, u) => a + (num(u.rated_capacity_m3min) || 0), 0);
  const capKnown = runShakers.length && runShakers.every((u) => num(u.rated_capacity_m3min) > 0);
  if (flowM3min > 0 && capKnown && flowM3min > shakerCap + 1e-9) {
    warnings.push({ section: SECTION, message: `The circulating rate (11.0 Mud pumps) is above the rated capacity of the shakers running (${(flowM3min / shakerCap * 100).toFixed(0)} %).` });
  }
  const retort = (u) => (u.retort ? OOC.calc(u.retort) : null);
  const rows = (d.equipment || []).map((u) => {
    const uf = num(u.uf_kgm3); const of = num(u.of_kgm3);
    return { delta_kgm3: uf !== null && of !== null ? uf - of : null, retort: retort(u) };
  });
  const shakerRows = (d.shakers || []).map((u) => ({ retort: retort(u) }));
  // Average oil on cuttings of the units with a value (wet basis), and on dry cuttings where a retort gives it.
  const oocs = all.map((u) => num(u.ooc_pct)).filter((v) => v !== null);
  const drys = [...rows, ...shakerRows].map((x) => (x.retort && x.retort.ok ? x.retort.oil_dry_gkg : null)).filter((v) => v !== null);
  return {
    equipment: rows,
    shakers: shakerRows,
    totals: {
      ooc_avg_pct: oocs.length ? oocs.reduce((a, v) => a + v, 0) / oocs.length : null,
      ooc_dry_avg_gkg: drys.length ? drys.reduce((a, v) => a + v, 0) / drys.length : null,
      ooc_units: oocs.length,
      shakers: (d.shakers || []).length,
      shakers_running: runShakers.length,
      shaker_hours: runShakers.reduce((a, u) => a + num(u.hours), 0),
      shaker_capacity_m3min: runShakers.length ? shakerCap : null,
      capacity_known: !!capKnown,
      flow_m3min: flowM3min,
      load: flowM3min > 0 && capKnown && shakerCap > 0 ? flowM3min / shakerCap : null,
      equipment: (d.equipment || []).length,
      equipment_running: running(d.equipment).length,
    },
    errors,
    warnings,
  };
}

const methods = {
  _configSolids(wellId) {
    const list = this.listSolids(wellId);
    const info = (x, extra) => ({ ...Object.fromEntries(INFO.map((k) => [k, x[k] === undefined ? null : x[k]])), ...extra });
    return {
      shakers: list.shakers.map((s) => info({ ...s, code: s.shaker_code, category: 'Shale Shaker', units: 1 }, { shaker_id: s.id, screens: scr(s.screens) })),
      equipment: list.equipment.map((e) => info({ ...e, code: e.equip_code }, { equip_id: e.id, screens: SCREENED.includes(e.category) ? scr(e.screens) : [] })),
    };
  },

  // The report's saved equipment, or the well configuration with the screens of the previous report.
  getReportSolids(reportId, { fromConfig = false } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const row = this._get('SELECT * FROM report_solids WHERE report_id = ?', [reportId]);
    const config = this._configSolids(report.well_id);
    const prevRow = this._get(`SELECT r.report_no, s.data_json FROM report_solids s JOIN reports r ON r.id = s.report_id WHERE r.well_id = ? AND r.id <> ?
        AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?)) ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`,
    [report.well_id, reportId, report.report_date, report.report_date, report.report_no]);
    const prev = prevRow ? JSON.parse(prevRow.data_json || '{}') : null;
    let d;
    if (row && !fromConfig) d = JSON.parse(row.data_json || '{}');
    else {
      // Screens carry over from the previous report (they stay on the shaker until changed); the rest starts blank.
      const prevScreens = (list, key, id) => { const p = prev && (prev[list] || []).find((x) => x[key] === id); return p && p.screens && p.screens.length ? p.screens : null; };
      d = {
        shakers: config.shakers.map((s) => ({ ...s, screens: prevScreens('shakers', 'shaker_id', s.shaker_id) || s.screens, hours: null, ooc_pct: null })),
        equipment: config.equipment.map((e) => ({ ...e, screens: SCREENED.includes(e.category) ? (prevScreens('equipment', 'equip_id', e.equip_id) || e.screens) : [], hours: null, ooc_pct: null, uf_kgm3: null, of_kgm3: null })),
      };
    }
    d.shakers = d.shakers || []; d.equipment = d.equipment || [];
    const key = (x) => [x.code, x.name, x.status, x.manufacturer, x.model, x.rated_capacity_m3min, x.number_of_screens, x.units].join('|');
    const same = (a, b, id) => a.length === b.length && a.every((x) => { const y = b.find((z) => z[id] === x[id]); return y && key(x) === key(y); });
    const changed = !!row && !fromConfig && !(same(config.shakers, d.shakers, 'shaker_id') && same(config.equipment, d.equipment, 'equip_id'));
    const pumps = this._get('SELECT pumps_json FROM report_pumps WHERE report_id = ?', [reportId]);
    let flow = null;
    if (pumps) flow = this.validateReportPumps(reportId, JSON.parse(pumps.pumps_json).map((p) => ({ pump_id: p.pump_id, spm: p.spm }))).totals.flow_m3min;
    return { ...d, saved: !!row, config_changed: changed, configured: config.shakers.length + config.equipment.length, prev_report_no: prevRow ? prevRow.report_no : null,
      options: { screened: SCREENED, density: DENSITY }, updated_at: row ? row.updated_at : null, updated_by: row ? row.updated_by : null, check: evaluateSolids(d, { flowM3min: flow }) };
  },

  validateReportSolids(reportId, d, { flowM3min = null } = {}) {
    return evaluateSolids(this._buildReportSolids(reportId, d), { flowM3min: num(flowM3min) });
  },

  // d: { shakers: [{ shaker_id, screens, hours, ooc_pct }], equipment: [{ equip_id, screens, hours, ooc_pct, uf_kgm3, of_kgm3 }], fromConfig }.
  // The equipment information is taken from the saved copy (or the configuration), never from the window.
  _buildReportSolids(reportId, d) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const row = this._get('SELECT data_json FROM report_solids WHERE report_id = ?', [reportId]);
    const base = row && !d.fromConfig ? JSON.parse(row.data_json || '{}') : this._configSolids(report.well_id);
    const merge = (list, inputs, id, screened) => (list || []).map((u) => {
      const x = (inputs || []).find((y) => Number(y[id]) === u[id]) || {};
      const out = { ...u };
      for (const k of INPUT) out[k] = num(x[k]);
      // A retort test gives the oil on cuttings (wet basis); a typed value is kept when there is no complete test.
      out.retort = OOC.clean(x.retort);
      if (out.retort) { const r = OOC.calc(out.retort); if (r.ok) out.ooc_pct = +r.oil_wet_pct.toFixed(6); }
      if (screened(u)) out.screens = scr(x.screens || u.screens);
      if (!DENSITY.includes(u.category)) { out.uf_kgm3 = null; out.of_kgm3 = null; }
      return out;
    });
    return {
      shakers: merge(base.shakers, d.shakers, 'shaker_id', () => true),
      equipment: merge(base.equipment, d.equipment, 'equip_id', (u) => SCREENED.includes(u.category)),
    };
  },

  saveReportSolids(reportId, d, { strict = false, flowM3min = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const v = this._buildReportSolids(reportId, d);
    const res = evaluateSolids(v, { flowM3min: num(flowM3min) });
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run(`INSERT INTO report_solids(report_id, data_json, updated_at, updated_by) VALUES (?, ?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, JSON.stringify(v), this._user()]);
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-solids' : 'save-solids', entity: 'reports', entity_id: reportId,
        details: { shakers: v.shakers.length, equipment: v.equipment.length, errors: res.errors.length } });
      return { saved: true, ...res };
    });
  },
};

const perms = { getReportSolids: 'read', validateReportSolids: 'read', saveReportSolids: 'edit' };
module.exports = { methods, perms, V9_SQL, evaluateSolids, SECTION };
