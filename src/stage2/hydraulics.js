'use strict';
// Daily report 16.0 Hydraulics: pressure losses, velocities, ECD / ESD, bit hydraulics and circulation times of a
// report (src/services/hydraulics.js), from what the other sections hold: the well geometry and drill string
// (1.0 to 5.0), the bit nozzles (4.0), ROP (9.0), the mud check (10.0), the pumps (11.0), the active pit volume (14.0)
// and the survey of the well (actual survey, else the planned survey). Entered here: which mud check, the motor and
// downhole tool pressure losses and the cuttings density. The results are kept with the report when it is saved.
const { num } = require('../stage1/core');
const H = require('../services/hydraulics');

const V16_SQL = `
CREATE TABLE report_hydraulics (
  report_id     INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  check_no      INTEGER,
  motor_kpa     REAL,
  tools_kpa     REAL,
  cuttings_kgm3 REAL,
  results_json  TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by    TEXT
);
`;
const V31_SQL = 'ALTER TABLE report_hydraulics ADD COLUMN surface_case INTEGER;';
// Units of the new quantities in the built-in SI profile (the oilfield profile is the default of every quantity).
const SI_UNITS_V16 = [['velocity', 'm/min'], ['jet_velocity', 'm/s'], ['power', 'kW'], ['power_density', 'kW/cm2']];
const SECTION = '2.16';
const DEFAULT_CUTTINGS = 2600; // kg/m3 (SG 2.6)

const methods = {
  // Everything the calculation needs. live (from the window, as typed): { geometry, mudChecks, pumps: { flow_m3min,
  // total_spm }, rop_mh, tfa_mm2, active_m3 }; without it, the saved report.
  _hydInputs(report, live = {}) {
    const g = live.geometry || (() => { const d = this.getReportS2(report.id); return { md_m: d.s2.md_m, bit_depth_m: d.s2.bit_depth_m, string_out: d.s2.string_out, bha_id: d.s2.bha_id, casing: d.casing, openhole: d.openhole, bit_size_mm: (d.bit || {}).size_mm, tfa_mm2: (d.bit || {}).tfa_mm2, rop_mh: d.check && d.check.calc ? d.check.calc.avg_rop_mh : null }; })();
    const hole = this._fluidGeometry(report, g);
    const checks = Array.isArray(live.mudChecks) ? live.mudChecks : (this.getReportMud(report.id).checks || []);
    let pumps = live.pumps;
    if (!pumps) { const p = this.getReportPumps(report.id).check; pumps = p && p.totals ? p.totals : {}; }
    let tfa = live.tfa_mm2 !== undefined ? num(live.tfa_mm2) : num(g.tfa_mm2);
    if (tfa === null) { const b = this._get('SELECT tfa_mm2 FROM report_bit WHERE report_id = ?', [report.id]); tfa = b ? num(b.tfa_mm2) : null; }
    const rop = live.rop_mh !== undefined ? num(live.rop_mh) : num(g.rop_mh);
    const shoes = (g.casing || []).map((c) => num(c.shoe_md_m)).filter((x) => x !== null && x > 0);
    let active = live.active_m3 !== undefined ? num(live.active_m3) : null;
    if (active === null && live.active_m3 === undefined) { try { active = this.getReportFluids(report.id).check.totals.active_m3; } catch (e) { active = null; } }
    const act = this._actualStations ? this._actualStations(report.well_id) : [];
    let survey = act.map((s) => ({ md_m: s.md_m, tvd_m: s.tvd_calc_m }));
    let surveySource = survey.length ? 'actual survey' : null;
    if (!survey.length && this.currentSurvey) {
      const plan = this.currentSurvey(report.well_id);
      survey = plan ? plan.rows.filter((r) => num(r.tvd_calc_m) !== null).map((r) => ({ md_m: r.md_m, tvd_m: r.tvd_calc_m })) : [];
      if (survey.length) surveySource = 'planned survey';
    }
    let pumpP = live.pump_pressure_kpa !== undefined ? num(live.pump_pressure_kpa) : null;
    if (live.pump_pressure_kpa === undefined) { const r = this._get('SELECT pump_pressure_kpa FROM report_dmr WHERE report_id = ?', [report.id]); pumpP = r ? num(r.pump_pressure_kpa) : null; }
    return { pump_pressure_kpa: pumpP, hole, checks, pumps, tfa, rop, bit_size_mm: num(g.bit_size_mm), shoe_md_m: shoes.length ? Math.max(...shoes) : null, active, survey, surveySource };
  },

  // A mud check with a mud weight and the 600 / 300 rpm readings: the one chosen, else the last one of the report.
  _hydCheck(checks, no) {
    const ok = (c) => c && num(c.mw) > 0 && num(c.r600) > 0 && num(c.r300) > 0;
    if (no && ok(checks[no - 1])) return { no, check: checks[no - 1] };
    for (let i = checks.length - 1; i >= 0; i--) if (ok(checks[i])) return { no: i + 1, check: checks[i] };
    return { no: null, check: null };
  },

  _hydSaved(reportId) {
    const r = this._get('SELECT * FROM report_hydraulics WHERE report_id = ?', [reportId]);
    return { check_no: r ? r.check_no : null, surface_case: r ? r.surface_case : null, motor_kpa: r ? r.motor_kpa : null, tools_kpa: r ? r.tools_kpa : null, cuttings_kgm3: r ? r.cuttings_kgm3 : null, saved: !!r, updated_at: r ? r.updated_at : null, updated_by: r ? r.updated_by : null };
  },

  _hydCalc(report, data, live) {
    const inp = this._hydInputs(report, live);
    const pick = this._hydCheck(inp.checks, num(data.check_no));
    const res = H.calculate({
      hole: inp.hole, mud: pick.check ? { mw_kgm3: pick.check.mw, r600: pick.check.r600, r300: pick.check.r300, r100: pick.check.r100, r3: pick.check.r3 } : {},
      flow_m3min: inp.pumps.flow_m3min, spm: inp.pumps.total_spm, tfa_mm2: inp.tfa, bit_size_mm: inp.bit_size_mm, rop_mh: inp.rop,
      cuttings_kgm3: num(data.cuttings_kgm3) || DEFAULT_CUTTINGS, motor_kpa: data.motor_kpa, tools_kpa: data.tools_kpa, surface_case: data.surface_case, pump_pressure_kpa: inp.pump_pressure_kpa, shoe_md_m: inp.shoe_md_m,
      survey: inp.survey, pits_m3: inp.active,
    });
    if (res.ok && inp.surveySource) res.warnings = res.warnings.filter((w) => !/^No survey/.test(w));
    const checks = inp.checks.map((c, i) => ({ no: i + 1, time: c.time || null, mw_kgm3: num(c.mw), usable: !!(c && num(c.mw) > 0 && num(c.r600) > 0 && num(c.r300) > 0) }));
    return { ...res, check_no: pick.no, checks, survey_source: inp.surveySource, rop_mh: inp.rop, shoe_md_m: inp.shoe_md_m, active_m3: inp.active, string_name: inp.hole && inp.hole.string_name };
  },

  // 16.0 of a report. data: { check_no, motor_kpa, tools_kpa, cuttings_kgm3 } as on screen (else as saved).
  hydraulicsReport(reportId, { data = null, live = {} } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const saved = this._hydSaved(reportId);
    const d = data ? clean(data) : saved;
    return { report_no: report.report_no, settings: d, saved: saved.saved, updated_at: saved.updated_at, updated_by: saved.updated_by,
      cuttings_default_kgm3: DEFAULT_CUTTINGS, result: this._hydCalc(report, d, live) };
  },

  // Checks for the report (section 2.16): only errors of the calculation; missing data is shown on the screen.
  validateReportHydraulics(reportId, data, live = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const r = this._hydCalc(report, clean(data || this._hydSaved(reportId)), live);
    return { errors: (r.errors || []).map((m) => ({ section: SECTION, message: m })), warnings: [] };
  },

  saveReportHydraulics(reportId, dataIn, live = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const d = clean(dataIn);
    if (d.motor_kpa !== null && d.motor_kpa < 0) throw new Error('16.0 Hydraulics: the motor pressure loss cannot be negative.');
    if (d.tools_kpa !== null && d.tools_kpa < 0) throw new Error('16.0 Hydraulics: the downhole tools pressure loss cannot be negative.');
    if (d.cuttings_kgm3 !== null && (d.cuttings_kgm3 < 1000 || d.cuttings_kgm3 > 6000)) throw new Error('16.0 Hydraulics: the cuttings density should be between SG 1.0 and 6.0.');
    const res = this._hydCalc(report, d, live);
    return this._tx(() => {
      this._run(`INSERT INTO report_hydraulics(report_id, check_no, motor_kpa, tools_kpa, cuttings_kgm3, surface_case, results_json, updated_at, updated_by) VALUES (?,?,?,?,?,?,?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET check_no = excluded.check_no, motor_kpa = excluded.motor_kpa, tools_kpa = excluded.tools_kpa, cuttings_kgm3 = excluded.cuttings_kgm3, surface_case = excluded.surface_case,
          results_json = excluded.results_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, d.check_no, d.motor_kpa, d.tools_kpa, d.cuttings_kgm3, d.surface_case, res.ok ? JSON.stringify({ pump: res.pump, losses: res.losses, bit: res.bit, shoe: res.shoe, td: res.td, circulation: res.circulation, sections: res.sections, check_no: res.check_no }) : null, this._user()]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: 'save-hydraulics', entity: 'reports', entity_id: reportId,
        details: { ok: res.ok, total_kpa: res.ok ? +res.losses.total_kpa.toFixed(1) : null, ecd_td_kgm3: res.ok && res.td ? +res.td.ecd_kgm3.toFixed(2) : null } });
      return { saved: true, result: res, errors: (res.errors || []).map((m) => ({ section: SECTION, message: m })), warnings: [] };
    });
  },
};

function clean(d) {
  const x = d || {};
  const sc = num(x.surface_case);
  return { check_no: num(x.check_no) || null, surface_case: sc !== null && sc >= 0 && sc <= 4 ? Math.round(sc) : null, motor_kpa: num(x.motor_kpa), tools_kpa: num(x.tools_kpa), cuttings_kgm3: num(x.cuttings_kgm3) };
}

const perms = { hydraulicsReport: 'read', validateReportHydraulics: 'read', saveReportHydraulics: 'edit' };
module.exports = { methods, perms, V31_SQL, V16_SQL, SI_UNITS_V16, SECTION };
