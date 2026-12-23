'use strict';
const { sectionName } = require('./sections');
// Daily report section 2.10: mud properties. Up to six checks per report, the fluid type (OBM, SBM, WBM), the salt
// of the water phase and the solids densities. A report can have a second fluid (fluid2: for example WBM beside OBM)
// with its own type, settings and checks (report_mud.fluid2_json). Values are canonical; calculations come from
// services/mudcalc.js.
const { isBlank, num, str } = require('../stage1/core');
const Units = require('../services/units');
const MudCalc = require('../services/mudcalc');

const TEXT_KEYS = ['time', 'source'];
const NUM_KEYS = ['depth', 'flowline_temp', 'mw', 'mw_temp', 'fv', 'rheo_temp', 'r600', 'r300', 'r200', 'r100', 'r6', 'r3',
  'gel10s', 'gel10m', 'gel30m', 'api_fl', 'api_cake', 'hthp_fl', 'hthp_temp', 'hthp_cake', 'ph', 'oil', 'water', 'sand',
  'pom', 'es', 'cl', 'salt_wt', 'brine_sg', 'pm', 'pf', 'mf', 'ca', 'hardness', 'mbt', 'kcl', 'caco3',
  // Build 90: the corrected LGS typed for a check (CaCO3 correction), in %vol or in kg/m3.
  'lgs_corr_in', 'lgs_corr_kgm3_in'];
const CHECK_KEYS = [...TEXT_KEYS, ...NUM_KEYS];

// The old daily report kept its checks in the units of the general settings (mud weight and depth) and in the
// oilfield units of its column headings (°F, lb/100ft², 1/32 in, lb/bbl).
function fromLegacy(c, settings) {
  const mwU = Units.resolveUnit('mud_weight', settings.mw_unit || 'pcf') || 'pcf';
  const dU = Units.resolveUnit('depth', settings.depth_unit || 'ft') || 'ft';
  const st = (v) => (num(v) === null ? null : v * MudCalc.LB100FT2);
  const t = (v) => Units.toCanonical(num(v), 'temperature', 'degF');
  return {
    time: c.time, source: c.source, depth: Units.toCanonical(num(c.depth), 'depth', dU), flowline_temp: t(c.flowline_temp),
    mw: Units.toCanonical(num(c.mw), 'mud_weight', mwU), fv: num(c.fv),
    r600: num(c.r600), r300: num(c.r300), r200: num(c.r200), r100: num(c.r100), r6: num(c.r6), r3: num(c.r3),
    gel10s: st(c.gel10s), gel10m: st(c.gel10m), gel30m: st(c.gel30m),
    api_fl: num(c.api_fl), hthp_fl: num(c.hthp_fl), hthp_temp: t(c.hthp_temp), api_cake: Units.toCanonical(num(c.cake), 'cake_thickness', '1/32in'),
    ph: num(c.ph), pm: num(c.pm), pf: num(c.pf), mf: num(c.mf), cl: num(c.cl), ca: num(c.ca), hardness: num(c.hardness),
    mbt: Units.toCanonical(num(c.mbt), 'concentration', 'ppb'), sand: num(c.sand), oil: num(c.oil), water: num(c.water), es: num(c.es),
  };
}

// The settings of a fluid without its checks (carried to the next report).
const SETTINGS = ['fluid_type', 'salt_type', 'weighting', 'base_sg', 'lgs_sg', 'hgs_sg', 'rheo_model', 'caco3_on', 'caco3_sg', 'caco3_mode', 'spec_edits', 'interval_id'];
const settingsOf = (m) => Object.fromEntries(SETTINGS.map((k) => [k, m[k]]));

// Schema v28: the second fluid of a report.
const V28_SQL = 'ALTER TABLE report_mud ADD COLUMN fluid2_json TEXT;';
// Schema v36: the optional LGS correction for calcium carbonate (on / off and the CaCO3 SG; the CaCO3 concentration
// of each check is in checks_json).
const V36_SQL = 'ALTER TABLE report_mud ADD COLUMN caco3_on INTEGER NOT NULL DEFAULT 0; ALTER TABLE report_mud ADD COLUMN caco3_sg REAL;';
// Schema v39 (Build 90): what the CaCO3 correction corrects: the LGS percentage ('pct') or the LGS value ('mass').
const V39_SQL = 'ALTER TABLE report_mud ADD COLUMN caco3_mode TEXT;';
const CACO3_MODES = ['pct', 'mass'];

// A second fluid is kept when it has a check with a value.
function clean2(f) {
  if (!f || typeof f !== 'object') return null;
  const v = cleanOne(f);
  // Build 82: the mud programme interval the second fluid is checked against (blank: the interval of its fluid type).
  v.interval_id = num(f.interval_id) || null;
  return v.checks.length ? v : null;
}
function clean(m) {
  return { ...cleanOne(m), fluid2: clean2(m.fluid2) };
}
function cleanOne(m) {
  const fluid = MudCalc.FLUIDS[m.fluid_type] ? m.fluid_type : 'OBM';
  const salt = MudCalc.SALTS[m.salt_type] ? m.salt_type : 'CaCl2';
  const model = MudCalc.MODELS[m.rheo_model] ? m.rheo_model : 'bingham';
  // Additional properties typed by the user: a name, a unit and a value per check (number or text).
  const extraIn = (m.extra || []).filter((x) => x && !isBlank(x.name));
  const val = (v) => (isBlank(v) ? null : num(v) !== null ? num(v) : str(v));
  const all = (m.checks || []).map((c) => Object.fromEntries(CHECK_KEYS.map((k) => [k, TEXT_KEYS.includes(k) ? str(c[k]) : num(c[k])])));
  const keep = all.map((c, i) => CHECK_KEYS.some((k) => !isBlank(c[k])) || extraIn.some((x) => !isBlank((x.values || [])[i])));
  const checks = all.filter((_, i) => keep[i]);
  const extra = extraIn.map((x) => ({ name: str(x.name), unit: str(x.unit), values: all.map((_, i) => val((x.values || [])[i])).filter((_, i) => keep[i]) }));
  // Water based mud: chlorides are taken as sodium chloride (no salt choice).
  return { fluid_type: fluid, salt_type: fluid === 'WBM' ? 'NaCl' : salt, weighting: m.weighting === 'unweighted' ? 'unweighted' : 'weighted', rheo_model: model,
    base_sg: num(m.base_sg), lgs_sg: num(m.lgs_sg), hgs_sg: num(m.hgs_sg), checks, extra,
    caco3_on: !!m.caco3_on && m.caco3_on !== '0', caco3_sg: num(m.caco3_sg) ?? MudCalc.DEFAULTS.caco3_sg, caco3_mode: CACO3_MODES.includes(m.caco3_mode) ? m.caco3_mode : 'pct',
    // Build 91: the specification typed over the one of the mud programme, per interval.
    spec_edits: MudCalc.cleanSpecEdits(m.spec_edits) };
}

const FT = 0.3048;
const specJson = (s) => { try { return MudCalc.cleanSpecEdits(JSON.parse(s || 'null')); } catch (e) { return {}; } };
// A mud system text that names its fluid type (OBM, WBM, SBM, oil, water, synthetic…), so fluidOf() is not a guess.
const fluidNamed = (t) => /obm|wbm|sbm|oil|water|synthetic|invert|diesel|brine|polymer|kcl|spud|bentonite|gel|lignosulfonate|glycol|nabf|nadf|esters?/i.test(String(t || ''));
const methods = {
  // Specification for the report from the well's mud programme (the approved revision, else the latest draft):
  // the interval chosen in 2.1 (or intervalId), else the interval holding the report MD.
  // edits: the specification typed on screen (left out: the one saved with the report). They win over the programme.
  _mudSpec(report, intervalId, mdM, edits) {
    let e = edits;
    if (e === undefined) e = specJson(this._scalar('SELECT spec_json FROM report_mud WHERE report_id = ?', [report.id]));
    return MudCalc.withSpecEdits(this._programmeSpec(report, intervalId, mdM), e);
  },
  _programmeSpec(report, intervalId, mdM) {
    const prog = this.currentMudProgramme ? this.currentMudProgramme(report.well_id) : null;
    if (!prog || !prog.rows.length) return null;
    const s2 = this._get('SELECT interval_id, md_m FROM report_s2 WHERE report_id = ?', [report.id]) || {};
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const md = num(mdM) ?? num(s2.md_m) ?? (num(report.md) === null ? null : legacyFt ? report.md * FT : report.md);
    const want = intervalId !== undefined && intervalId !== null && intervalId !== '' ? Number(intervalId) : s2.interval_id;
    let row = want ? prog.rows.find((r) => r.id === Number(want)) : null;
    let how = row ? 'interval' : null;
    if (!row && md !== null) { row = prog.rows.find((r) => num(r.start_md_m) !== null && num(r.end_md_m) !== null && md >= r.start_md_m - 0.01 && md <= r.end_md_m + 0.01); how = row ? 'depth' : null; }
    const pick = (r) => ({ id: r.id, hole_section: r.hole_section, mud_system: r.mud_system, start_md_m: r.start_md_m, end_md_m: r.end_md_m });
    return {
      programme: { id: prog.id, revision_no: prog.revision_no, status: prog.status },
      intervals: prog.rows.map(pick), interval: row ? { ...pick(row), owr: row.owr } : null, how, md_m: md,
      limits: row ? MudCalc.specLimits(row) : null,
    };
  },

  // Build 82: the specification of the second fluid of 10.0, from the same mud programme: the interval chosen for it
  // (f2.interval_id), else the interval whose mud system is of its fluid type (the one holding the report MD first).
  _mudSpec2(report, f2, mdM) {
    return f2 ? MudCalc.withSpecEdits(this._programmeSpec2(report, f2, mdM), MudCalc.cleanSpecEdits(f2.spec_edits)) : null;
  },
  _programmeSpec2(report, f2, mdM) {
    const prog = this.currentMudProgramme ? this.currentMudProgramme(report.well_id) : null;
    if (!prog || !prog.rows.length || !f2) return null;
    const base = this._programmeSpec(report, null, mdM);
    const md = base ? base.md_m : null;
    let row = num(f2.interval_id) ? prog.rows.find((r) => r.id === Number(f2.interval_id)) : null;
    let how = row ? 'interval' : null;
    if (!row) {
      const same = prog.rows.filter((r) => MudCalc.fluidOf(r.mud_system || '') === f2.fluid_type && fluidNamed(r.mud_system));
      row = (md !== null ? same.find((r) => num(r.start_md_m) !== null && num(r.end_md_m) !== null && md >= r.start_md_m - 0.01 && md <= r.end_md_m + 0.01) : null)
        || same.slice().sort((a, b) => Math.abs((num(a.start_md_m) ?? 0) - (md ?? 0)) - Math.abs((num(b.start_md_m) ?? 0) - (md ?? 0)))[0] || null;
      how = row ? 'fluid' : null;
    }
    const pick = (r) => ({ id: r.id, hole_section: r.hole_section, mud_system: r.mud_system, start_md_m: r.start_md_m, end_md_m: r.end_md_m });
    return {
      programme: { id: prog.id, revision_no: prog.revision_no, status: prog.status },
      intervals: prog.rows.map(pick), interval: row ? { ...pick(row), owr: row.owr } : null, how, md_m: md,
      limits: row ? MudCalc.specLimits(row) : null,
    };
  },

  getReportMud(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const row = this._get('SELECT * FROM report_mud WHERE report_id = ?', [reportId]);
    let m; let carried = false; let legacy = false;
    if (row) {
      m = { ...row, checks: JSON.parse(row.checks_json || '[]'), extra: JSON.parse(row.extra_json || '[]'), fluid2: row.fluid2_json ? JSON.parse(row.fluid2_json) : null, spec_edits: specJson(row.spec_json) };
    } else {
      const prev = this._get(`SELECT m.* FROM report_mud m JOIN reports r ON r.id = m.report_id WHERE r.well_id = ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?))
        ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`, [report.well_id, report.report_date, report.report_date, report.report_no]);
      const fluid = prev ? prev.fluid_type : MudCalc.fluidOf(report.mud_type);
      // The additional properties of the previous report are carried forward without their values.
      m = prev ? { fluid_type: prev.fluid_type, salt_type: prev.salt_type, weighting: prev.weighting, base_sg: prev.base_sg, lgs_sg: prev.lgs_sg, hgs_sg: prev.hgs_sg, rheo_model: prev.rheo_model,
        caco3_on: prev.caco3_on, caco3_sg: prev.caco3_sg, caco3_mode: prev.caco3_mode, spec_edits: specJson(prev.spec_json),
        extra: JSON.parse(prev.extra_json || '[]').map((x) => ({ name: x.name, unit: x.unit, values: [] })) }
        : { fluid_type: fluid, salt_type: fluid === 'WBM' ? 'NaCl' : 'CaCl2', base_sg: MudCalc.DEFAULTS.base_sg[fluid], lgs_sg: MudCalc.DEFAULTS.lgs_sg, hgs_sg: MudCalc.DEFAULTS.hgs_sg, rheo_model: 'bingham' };
      carried = !!prev;
      // A second fluid of the previous report is offered again (its settings, no checks).
      const pf2 = prev && prev.fluid2_json ? JSON.parse(prev.fluid2_json) : null;
      if (pf2) m.fluid2_settings = settingsOf(pf2);
      const old = this._all('SELECT * FROM mud_checks WHERE report_id = ? ORDER BY seq', [reportId]);
      legacy = old.length > 0;
      const settings = this.getSettings();
      m.checks = old.slice(0, MudCalc.MAX_CHECKS).map((c) => fromLegacy(c, settings));
    }
    const out = clean(m);
    // A second fluid carried from the previous report: its settings, waiting for checks.
    if (!out.fluid2 && m.fluid2_settings) out.fluid2 = { ...cleanOne({ ...m.fluid2_settings, checks: [], extra: [] }), interval_id: num(m.fluid2_settings.interval_id) || null, carried: true };
    const spec = this._mudSpec(report, undefined, undefined, out.spec_edits);
    const spec2 = out.fluid2 ? this._mudSpec2(report, out.fluid2) : null;
    return { ...out, spec, spec2, saved: !!row, carried, legacy, updated_at: row ? row.updated_at : null, updated_by: row ? row.updated_by : null, check: MudCalc.evaluateAll(out, spec && spec.limits, spec2 && spec2.limits) };
  },

  // The mud properties of the report before this one (both fluids, with their checks), to copy into this report.
  previousReportMud(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const prev = this._get(`SELECT m.*, r.report_no, r.report_date FROM report_mud m JOIN reports r ON r.id = m.report_id WHERE r.well_id = ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?))
      ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`, [report.well_id, report.report_date, report.report_date, report.report_no]);
    if (!prev) return null;
    const out = clean({ ...prev, checks: JSON.parse(prev.checks_json || '[]'), extra: JSON.parse(prev.extra_json || '[]'), fluid2: prev.fluid2_json ? JSON.parse(prev.fluid2_json) : null });
    return { ...out, report_no: prev.report_no, report_date: prev.report_date };
  },

  // m.interval_id: the mud programme interval chosen on screen (not saved yet).
  validateReportMud(reportId, m) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const v = clean(m);
    const spec = this._mudSpec(report, m.interval_id, m.md_m, v.spec_edits);
    const spec2 = v.fluid2 ? this._mudSpec2(report, v.fluid2, m.md_m) : null;
    return { ...MudCalc.evaluateAll(v, spec && spec.limits, spec2 && spec2.limits), spec, spec2 };
  },
  // The specification of the second fluid (f2: its fluid type and the interval chosen for it).
  getMudSpec2(reportId, f2, mdM) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    return this._mudSpec2(report, f2 || {}, mdM);
  },
  getMudSpec(reportId, intervalId, mdM) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    return this._mudSpec(report, intervalId, mdM);
  },

  // strict: refuse when the checks find errors (Validate & save).
  saveReportMud(reportId, m, { strict = false } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    if ((m.checks || []).length > MudCalc.MAX_CHECKS) throw new Error(`At most ${MudCalc.MAX_CHECKS} mud checks per report.`);
    const v = clean(m);
    const spec = this._mudSpec(report, m.interval_id, m.md_m, v.spec_edits);
    const spec2 = v.fluid2 ? this._mudSpec2(report, v.fluid2, m.md_m) : null;
    const res = MudCalc.evaluateAll(v, spec && spec.limits, spec2 && spec2.limits);
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run(`INSERT INTO report_mud(report_id, fluid_type, salt_type, weighting, base_sg, lgs_sg, hgs_sg, rheo_model, checks_json, extra_json, fluid2_json, caco3_on, caco3_sg, caco3_mode, spec_json, updated_at, updated_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET fluid_type = excluded.fluid_type, salt_type = excluded.salt_type, weighting = excluded.weighting, base_sg = excluded.base_sg, lgs_sg = excluded.lgs_sg,
          hgs_sg = excluded.hgs_sg, rheo_model = excluded.rheo_model, checks_json = excluded.checks_json, extra_json = excluded.extra_json, fluid2_json = excluded.fluid2_json, caco3_on = excluded.caco3_on, caco3_sg = excluded.caco3_sg, caco3_mode = excluded.caco3_mode, spec_json = excluded.spec_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, v.fluid_type, v.salt_type, v.weighting, v.base_sg, v.lgs_sg, v.hgs_sg, v.rheo_model, JSON.stringify(v.checks), JSON.stringify(v.extra), v.fluid2 ? JSON.stringify(v.fluid2) : null, v.caco3_on ? 1 : 0, v.caco3_sg, v.caco3_mode, Object.keys(v.spec_edits).length ? JSON.stringify(v.spec_edits) : null, this._user()]);
      // The report list and the dashboard read the old check table, in the units of the general settings: keep it in step.
      const settings = this.getSettings();
      const mwU = Units.resolveUnit('mud_weight', settings.mw_unit || 'pcf') || 'pcf';
      const dU = Units.resolveUnit('depth', settings.depth_unit || 'ft') || 'ft';
      const lb = (pa) => (pa === null || pa === undefined ? null : pa / MudCalc.LB100FT2);
      const f = (c) => (c === null ? null : c * 9 / 5 + 32);
      this._run('DELETE FROM mud_checks WHERE report_id = ?', [reportId]);
      v.checks.forEach((c, i) => {
        const x = res.calc[i];
        const row = {
          time: c.time, source: c.source, depth: Units.fromCanonical(c.depth, 'depth', dU), flowline_temp: f(c.flowline_temp),
          mw: Units.fromCanonical(c.mw, 'mud_weight', mwU), fv: c.fv, r600: c.r600, r300: c.r300, r200: c.r200, r100: c.r100, r6: c.r6, r3: c.r3,
          pv: x.pv, yp: lb(x.yp), gel10s: lb(c.gel10s), gel10m: lb(c.gel10m), gel30m: lb(c.gel30m),
          api_fl: c.api_fl, hthp_fl: c.hthp_fl, hthp_temp: f(c.hthp_temp), cake: Units.fromCanonical(v.fluid_type === 'WBM' ? c.api_cake : c.hthp_cake, 'cake_thickness', '1/32in'),
          ph: c.ph, pm: c.pm, pf: c.pf, mf: c.mf, cl: c.cl, ca: c.ca, hardness: c.hardness, mbt: Units.fromCanonical(c.mbt, 'concentration', 'ppb'), sand: c.sand,
          solids: x.total_solids, oil: c.oil, water: c.water, es: c.es, owr: x.ratio, lgs: MudCalc.lgsOf(x).vol, hgs: x.hgs_vol,
        };
        const keys = Object.keys(row);
        this._run(`INSERT INTO mud_checks(report_id, seq, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')})`,
          [reportId, i + 1, ...keys.map((k) => (row[k] === undefined ? null : row[k]))]);
      });
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-mud' : 'save-mud', entity: 'reports', entity_id: reportId, details: { fluid: v.fluid_type, salt: v.salt_type, checks: v.checks.length, fluid2: v.fluid2 ? v.fluid2.fluid_type : null, checks2: v.fluid2 ? v.fluid2.checks.length : 0, errors: res.errors.length } });
      return { saved: true, ...res };
    });
  },
};

const perms = { getReportMud: 'read', validateReportMud: 'read', getMudSpec: 'read', getMudSpec2: 'read', previousReportMud: 'read', saveReportMud: 'edit' };
module.exports = { methods, perms, CHECK_KEYS, V28_SQL, V36_SQL, V39_SQL };
