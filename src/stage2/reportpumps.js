'use strict';
const { sectionName } = require('./sections');
// Daily report section: mud pumps. The pumps and their specifications come from the well configuration (Well
// management → Mud pumps); the report only records the speed of each pump (SPM). Each saved report keeps a copy
// of the specifications it was calculated with, so a later change to the configuration does not change old reports.
const { num } = require('../stage1/core');
const { pumpPerformance, PUMP_TYPES } = require('../services/calc');

const SECTION = '2.11';
const SPEC_KEYS = ['pump_code', 'name', 'manufacturer', 'model', 'pump_type', 'status', 'cylinders', 'acting', 'liner_id_mm', 'rod_diameter_mm',
  'stroke_length_mm', 'max_spm', 'vol_efficiency', 'mech_efficiency', 'max_pressure_kpa', 'max_flow_m3min', 'mfr_displacement_m3stk'];

const V8_SQL = `
CREATE TABLE report_pumps (
  report_id  INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  pumps_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT
);
`;

const pick = (p) => Object.fromEntries(SPEC_KEYS.map((k) => [k, p[k] === undefined ? null : p[k]]));

// Flow of each pump at its SPM and the totals; errors and warnings for the report checks.
// Displacement per stroke at 100 % (from liner, stroke and cylinders, or the manufacturer's figure), displacement
// at the volumetric efficiency, and flow rate = SPM × displacement × volumetric efficiency.
function evaluatePumps(pumps) {
  const errors = []; const warnings = [];
  const rows = pumps.map((p) => {
    const spm = num(p.spm);
    const perf = pumpPerformance(p, spm !== null && spm > 0 ? spm : null);
    const ve = num(p.vol_efficiency) ?? 1;
    const label = p.name || p.pump_code || 'Pump';
    if (spm !== null && spm < 0) errors.push({ section: SECTION, message: `${label}: SPM cannot be negative.` });
    if (spm !== null && num(p.max_spm) !== null && spm > p.max_spm) errors.push({ section: SECTION, message: `${label}: ${spm} SPM is above the pump's maximum of ${p.max_spm} SPM.` });
    if (spm > 0 && p.status && p.status !== 'Available') warnings.push({ section: SECTION, message: `${label} is "${p.status}" in the well configuration but has ${spm} SPM on this report.` });
    if (spm > 0 && perf.displacement_m3stk === null) errors.push({ section: SECTION, message: `${label}: the well configuration has no displacement for this pump (liner, stroke or rod diameter missing).` });
    return {
      ...p,
      spm,
      running: spm !== null && spm > 0,
      displacement_100_m3stk: perf.displacement_m3stk,
      displacement_source: perf.displacement_source,
      displacement_eff_m3stk: perf.displacement_m3stk === null ? null : perf.displacement_m3stk * ve,
      flow_m3min: spm !== null && spm > 0 ? perf.effective_flow_m3min : spm === 0 ? 0 : null,
      theoretical_flow_m3min: perf.theoretical_flow_m3min,
      max_flow_m3min: perf.max_flow_m3min,
      spm_utilization: spm !== null && num(p.max_spm) ? spm / p.max_spm : null,
    };
  });
  const running = rows.filter((r) => r.running);
  const total = running.reduce((a, r) => a + (r.flow_m3min || 0), 0);
  const ratings = running.map((r) => num(r.max_pressure_kpa)).filter((x) => x !== null);
  return {
    rows,
    totals: {
      pumps: rows.length,
      running: running.length,
      total_spm: running.reduce((a, r) => a + r.spm, 0),
      flow_m3min: running.length ? total : null,
      theoretical_flow_m3min: running.length ? running.reduce((a, r) => a + (r.theoretical_flow_m3min || 0), 0) : null,
      // The running pumps share one discharge line: the lowest rating limits the circulating pressure.
      max_pressure_kpa: ratings.length ? Math.min(...ratings) : null,
    },
    errors,
    warnings,
  };
}

const methods = {
  _configPumps(wellId) {
    return this._all(`SELECT p.id AS pump_id, p.pump_code, p.name, p.manufacturer, p.model, p.pump_type, p.status, s.cylinders, s.acting, s.liner_id_mm,
        s.rod_diameter_mm, s.stroke_length_mm, s.max_spm, s.vol_efficiency, s.mech_efficiency, s.max_pressure_kpa, s.max_flow_m3min, s.mfr_displacement_m3stk
      FROM mud_pumps p LEFT JOIN pump_specifications s ON s.pump_id = p.id WHERE p.well_id = ? AND p.deleted_at IS NULL ORDER BY p.sort, p.id`, [wellId])
      .map((p) => ({ pump_id: p.pump_id, ...pick(p), acting: p.acting || (PUMP_TYPES[p.pump_type] || {}).acting || 'single' }));
  },

  // Saved pumps of the report, or the pumps of the well configuration with no SPM yet. prev_spm: the SPM of each
  // pump on the previous report, offered on screen as a starting point.
  // fromConfig: the pumps of the well configuration now, even when the report was saved (Use the current configuration).
  getReportPumps(reportId, { fromConfig = false } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const row = this._get('SELECT * FROM report_pumps WHERE report_id = ?', [reportId]);
    const config = this._configPumps(report.well_id);
    const pumps = row && !fromConfig ? JSON.parse(row.pumps_json || '[]') : config.map((p) => ({ ...p, spm: null }));
    const prevRow = this._get(`SELECT r.report_no, p.pumps_json FROM report_pumps p JOIN reports r ON r.id = p.report_id WHERE r.well_id = ? AND r.id <> ?
        AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?)) ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`,
    [report.well_id, reportId, report.report_date, report.report_date, report.report_no]);
    const prev = prevRow ? { report_no: prevRow.report_no, spm: Object.fromEntries(JSON.parse(prevRow.pumps_json || '[]').map((p) => [p.pump_id, p.spm])) } : null;
    // A saved report whose copy differs from the configuration now (pump added, removed or changed).
    const same = (a, b) => SPEC_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null) || (typeof a[k] === 'number' && typeof b[k] === 'number' && Math.abs(a[k] - b[k]) < 1e-9));
    const changed = !!row && !fromConfig && (config.length !== pumps.length || config.some((c) => { const s = pumps.find((p) => p.pump_id === c.pump_id); return !s || !same(s, c); }));
    return { pumps, saved: !!row, config_changed: changed, configured: config.length, prev, updated_at: row ? row.updated_at : null, updated_by: row ? row.updated_by : null, check: evaluatePumps(pumps) };
  },

  validateReportPumps(reportId, list, { fromConfig = false } = {}) {
    return evaluatePumps(this._buildReportPumps(reportId, list, fromConfig).pumps);
  },

  // list: [{ pump_id, spm }]. refresh: take the specifications from the well configuration again.
  _buildReportPumps(reportId, list, refresh = false) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const row = this._get('SELECT pumps_json FROM report_pumps WHERE report_id = ?', [reportId]);
    const saved = row && !refresh ? JSON.parse(row.pumps_json || '[]') : null;
    const base = saved || this._configPumps(report.well_id);
    const spm = new Map((list || []).map((x) => [Number(x.pump_id), num(x.spm)]));
    return { report, pumps: base.map((p) => ({ ...p, spm: spm.has(p.pump_id) ? spm.get(p.pump_id) : (num(p.spm) ?? null) })) };
  },

  saveReportPumps(reportId, list, { strict = false, refresh = false } = {}) {
    const { report, pumps } = this._buildReportPumps(reportId, list, refresh);
    const res = evaluatePumps(pumps);
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run(`INSERT INTO report_pumps(report_id, pumps_json, updated_at, updated_by) VALUES (?, ?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET pumps_json = excluded.pumps_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, JSON.stringify(pumps.map((p) => ({ pump_id: p.pump_id, ...pick(p), spm: p.spm }))), this._user()]);
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-pumps' : 'save-pumps', entity: 'reports', entity_id: reportId,
        details: { pumps: pumps.map((p) => ({ pump: p.pump_code, spm: p.spm })), refresh, errors: res.errors.length } });
      return { saved: true, ...res };
    });
  },
};

const perms = { getReportPumps: 'read', validateReportPumps: 'read', saveReportPumps: 'edit' };
module.exports = { methods, perms, V8_SQL, evaluatePumps, SECTION };
