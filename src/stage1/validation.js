'use strict';
// Well Setup Validation Engine: module checks, statuses, completion, approval and completion notice.
const { MODULES, nowIso } = require('./core');
const { checkIntervals, checkSurvey, isNum } = require('./rules');
const { pumpDisplacement } = require('../services/calc');

const MANDATORY_WELL_FIELDS = [
  ['name', 'Well name'], ['well_code', 'Well ID'], ['rig_id', 'Rig name'], ['client_id', 'Client / operator'],
  ['contractor_id', 'Drilling contractor'], ['field', 'Field'], ['location', 'Location'], ['country', 'Country'],
  ['well_type', 'Well type'], ['environment', 'Onshore / offshore'], ['planned_spud_date', 'Planned spud date'],
  ['planned_td_m', 'Planned total depth'], ['status', 'Well status'], ['engineer_id', 'Responsible drilling fluids engineer'],
];
// Modules that may be marked "not applicable" (with a reason), e.g. a water-based well has no OBM formulation.
const MAY_BE_NA = ['obm', 'survey'];
// The well setup can be validated and approved once the configuration is at least this complete (%).
const APPROVAL_MIN_COMPLETION = 80;
// Steps that must be fully complete whatever the overall %: the well's identity (name, Well ID, rig, client...).
const ALWAYS_REQUIRED = ['well'];

const blank = (v) => v === undefined || v === null || v === '';

const methods = {
  // Runs all checks for one module. Returns { hasData, checks:[{ok, message, severity}] }.
  _checkModule(wellId, module) {
    const checks = [];
    const add = (ok, message, severity = 'error') => checks.push({ ok: !!ok, message, severity });
    const w = this._get('SELECT * FROM wells WHERE id = ?', [wellId]);
    switch (module) {
      case 'well': {
        for (const [k, label] of MANDATORY_WELL_FIELDS) add(!blank(w[k]), `${label} is filled in`);
        return { hasData: true, checks };
      }
      case 'inventory': {
        const masterCount = this._scalar("SELECT COUNT(*) FROM products WHERE status = 'Active'");
        const linked = this._scalar("SELECT COUNT(*) FROM well_products WHERE well_id = ? AND status = 'Active'", [wellId]);
        add(masterCount > 0, `Master product list has active products (${masterCount})`);
        add(linked > 0, `Products are assigned to this well (${linked})`);
        const noPrice = this._scalar(`SELECT COUNT(*) FROM well_products wp JOIN products p ON p.id = wp.product_id
          WHERE wp.well_id = ? AND wp.status = 'Active' AND COALESCE(wp.unit_price, p.unit_price, 0) <= 0`, [wellId]);
        add(noPrice === 0, noPrice ? `${noPrice} assigned products have no price` : 'All assigned products have a price', 'warning');
        return { hasData: linked > 0, checks };
      }
      case 'obm': {
        const sel = this._all(`SELECT r.status, f.formulation_code FROM well_formulations wf JOIN obm_formulation_revisions r ON r.id = wf.revision_id
          JOIN obm_formulations f ON f.id = r.formulation_id WHERE wf.well_id = ?`, [wellId]);
        add(sel.length > 0, 'At least one OBM formulation is added to this well');
        const notOk = sel.filter((r) => r.status !== 'Approved');
        add(sel.length > 0 && !notOk.length, notOk.length
          ? `${notOk.length} OBM formulation${notOk.length === 1 ? '' : 's'} in this well not approved (${notOk.slice(0, 3).map((r) => r.formulation_code).join(', ')}${notOk.length > 3 ? ', …' : ''}): open OBM Master and press "Approve all"`
          : 'OBM formulations in this well are approved');
        return { hasData: sel.length > 0, checks };
      }
      case 'pddp': {
        const prog = this._currentRevision('drilling_programmes', wellId);
        if (!prog) return { hasData: false, checks: [{ ok: false, message: 'A drilling programme is imported or entered', severity: 'error' }] };
        const secs = this._all('SELECT * FROM drilling_programme_sections WHERE programme_id = ? ORDER BY sort, start_md_m', [prog.id]);
        add(secs.length > 0, `Programme has hole sections (${secs.length})`);
        add(prog.status === 'Approved', `Programme revision ${prog.revision_no} is approved`);
        const missing = secs.filter((s) => !isNum(s.hole_size_mm) || !isNum(s.td_md_m));
        add(missing.length === 0, missing.length ? `${missing.length} sections are missing hole size or section TD` : 'Every section has hole size and TD');
        for (const i of checkIntervals(secs, { top: 'start_md_m', base: 'td_md_m', label: 'Section', name: (r) => r.hole_section, depth: this._fmtDepth(wellId) })) add(false, i.message, i.severity);
        const w2 = w.planned_td_m;
        if (isNum(w2) && secs.length) {
          const deepest = Math.max(...secs.map((s) => Number(s.td_md_m) || 0));
          add(Math.abs(deepest - w2) < 1, `Deepest section TD matches planned well TD`, 'warning');
        }
        return { hasData: true, checks };
      }
      case 'mudprog': {
        const prog = this._currentRevision('mud_programmes', wellId);
        if (!prog) return { hasData: false, checks: [{ ok: false, message: 'An approved mud programme is imported or entered', severity: 'error' }] };
        const ints = this._all('SELECT * FROM mud_programme_intervals WHERE programme_id = ? ORDER BY sort', [prog.id]);
        add(ints.length > 0, `Mud programme has intervals (${ints.length})`);
        add(prog.status === 'Approved', `Mud programme revision ${prog.revision_no} is approved`);
        ints.forEach((r) => {
          add(isNum(r.mw_min_kgm3) && isNum(r.mw_max_kgm3), `${r.hole_section}: mud weight range is given`);
          if (isNum(r.mw_min_kgm3) && isNum(r.mw_max_kgm3)) add(Number(r.mw_min_kgm3) <= Number(r.mw_max_kgm3), `${r.hole_section}: mud weight minimum is not above maximum`);
          add(!blank(r.mud_system), `${r.hole_section}: mud system is given`);
        });
        return { hasData: true, checks };
      }
      case 'survey': {
        const sv = this._currentRevision('directional_surveys', wellId);
        if (!sv) return { hasData: false, checks: [{ ok: false, message: 'A planned directional survey is imported or entered', severity: 'error' }] };
        const st = this._all('SELECT * FROM survey_stations WHERE survey_id = ? ORDER BY seq', [sv.id]);
        add(st.length >= 2, `Survey has at least 2 stations (${st.length})`);
        add(sv.status === 'Approved', `Survey revision ${sv.revision_no} is approved`);
        const iss = checkSurvey(st, { depth: this._fmtDepth(wellId) });
        add(iss.filter((x) => x.severity === 'error').length === 0, iss.length ? `${iss.length} station problems found` : 'Stations are in MD order with valid inclination and azimuth');
        iss.slice(0, 10).forEach((x) => add(false, x.message, x.severity));
        return { hasData: true, checks };
      }
      case 'pits': {
        const pits = this._all("SELECT * FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL", [wellId]);
        add(pits.length > 0, `Mud pits are configured (${pits.length})`);
        pits.forEach((p) => {
          const cap = isNum(p.rated_capacity_m3) ? p.rated_capacity_m3 : p.calc_capacity_m3;
          add(isNum(cap) && cap > 0, `${p.name}: capacity is known`);
          if (isNum(cap) && isNum(p.working_capacity_m3)) add(p.working_capacity_m3 <= cap + 1e-9, `${p.name}: working capacity does not exceed total capacity`);
          if (isNum(p.dead_volume_m3) && isNum(p.working_capacity_m3)) add(p.dead_volume_m3 <= p.working_capacity_m3 + 1e-9, `${p.name}: dead volume does not exceed working capacity`);
        });
        return { hasData: pits.length > 0, checks };
      }
      case 'pumps': {
        const pumps = this._all(`SELECT p.*, s.cylinders, s.acting, s.liner_id_mm, s.rod_diameter_mm, s.stroke_length_mm, s.mfr_displacement_m3stk, s.vol_efficiency
          FROM mud_pumps p LEFT JOIN pump_specifications s ON s.pump_id = p.id WHERE p.well_id = ? AND p.deleted_at IS NULL`, [wellId]);
        add(pumps.length > 0, `Mud pumps are configured (${pumps.length})`);
        pumps.forEach((p) => {
          const disp = isNum(p.mfr_displacement_m3stk) ? p.mfr_displacement_m3stk : p.cylinders ? pumpDisplacement(p) : null;
          add(isNum(disp) && disp > 0, `${p.name}: displacement per stroke is known`);
          add(isNum(p.vol_efficiency) && p.vol_efficiency > 0 && p.vol_efficiency <= 1, `${p.name}: volumetric efficiency is between 0 and 100 %`);
        });
        return { hasData: pumps.length > 0, checks };
      }
      case 'solids': {
        const sh = this._scalar('SELECT COUNT(*) FROM shale_shakers WHERE well_id = ? AND deleted_at IS NULL', [wellId]);
        const eq = this._scalar('SELECT COUNT(*) FROM solids_control_equipment WHERE well_id = ? AND deleted_at IS NULL', [wellId]);
        add(sh > 0, `Shale shakers are configured (${sh})`);
        add(sh <= 10, 'No more than 10 shale shakers');
        add(eq > 0, `Other solids control equipment is recorded (${eq})`, 'warning');
        return { hasData: sh + eq > 0, checks };
      }
      case 'formations': {
        const set = this._currentRevision('formation_sets', wellId);
        if (!set) return { hasData: false, checks: [{ ok: false, message: 'Formation tops are extracted, imported or entered', severity: 'error' }] };
        const f = this._all('SELECT * FROM formations WHERE set_id = ? ORDER BY top_md_m', [set.id]);
        add(f.length > 0, `Formations are defined (${f.length})`);
        add(set.status === 'Approved', `Formation revision ${set.revision_no} is approved`);
        for (const i of checkIntervals(f, { top: 'top_md_m', base: 'base_md_m', label: 'Formation', name: (r) => r.name, depth: this._fmtDepth(wellId) })) add(false, i.message, i.severity);
        return { hasData: true, checks };
      }
      case 'units': {
        add(!blank(w.unit_profile_id), 'A unit profile is selected for this well');
        return { hasData: !blank(w.unit_profile_id), checks };
      }
      case 'currency': {
        const cc = this._get('SELECT * FROM well_currency_config WHERE well_id = ?', [wellId]);
        add(!!cc, 'Default and reporting currency are set');
        if (cc) {
          const codes = new Set([cc.reporting_currency, ...this._all('SELECT code FROM well_currencies WHERE well_id = ?', [wellId]).map((r) => r.code)]);
          codes.delete(cc.default_currency);
          for (const c of codes) {
            const r = this.findRate(cc.default_currency, c);
            add(!!r, `Exchange rate ${cc.default_currency} → ${c} is entered`);
          }
        }
        return { hasData: !!cc, checks };
      }
      default:
        throw new Error(`Unknown module ${module}`);
    }
  },

  // Module-wise status and overall completion (does not record anything).
  wellSetupStatus(wellId) {
    const w = this._get('SELECT id, setup_status, setup_approved_at FROM wells WHERE id = ?', [wellId]);
    if (!w) throw new Error('Well not found.');
    const meta = Object.fromEntries(this._all('SELECT * FROM well_config_status WHERE well_id = ?', [wellId]).map((r) => [r.module, r]));
    const modules = MODULES.map(([code, label], idx) => {
      const m = meta[code] || {};
      if (m.not_applicable) {
        return { code, label, step: idx + 1, status: 'Completed', not_applicable: true, na_reason: m.na_reason, completion: 100, errors: 0, warnings: 0, issues: [], last_changed: m.data_changed_at };
      }
      const { hasData, checks } = this._checkModule(wellId, code);
      const failed = checks.filter((c) => !c.ok);
      const errors = failed.filter((c) => c.severity === 'error');
      const mandatory = checks.filter((c) => c.severity === 'error');
      const completion = !hasData ? 0 : Math.round(100 * mandatory.filter((c) => c.ok).length / Math.max(1, mandatory.length));
      let status;
      if (!hasData) status = 'Not Started';
      else if (errors.length) status = 'In Progress';
      else if (w.setup_status === 'Approved' && (!m.data_changed_at || m.data_changed_at <= w.setup_approved_at)) status = 'Approved';
      else if (m.last_validated_at && (!m.data_changed_at || m.data_changed_at <= m.last_validated_at)) status = 'Completed';
      else status = 'Validation Required';
      return {
        code, label, step: idx + 1, status, completion, errors: errors.length, warnings: failed.length - errors.length,
        issues: failed.map((c) => ({ severity: c.severity, message: c.message })), checks,
        may_be_na: MAY_BE_NA.includes(code), last_changed: m.data_changed_at || null, last_validated: m.last_validated_at || null,
      };
    });
    const completion = Math.round(modules.reduce((a, m) => a + m.completion, 0) / modules.length);
    const blocking = modules.reduce((a, m) => a + m.errors, 0);
    // Everything still open, step by step, so the screens can say exactly what is missing.
    const open_items = modules.filter((m) => m.errors).map((m) => ({
      code: m.code, label: m.label, step: m.step, completion: m.completion, required: ALWAYS_REQUIRED.includes(m.code),
      items: m.issues.filter((i) => i.severity === 'error').map((i) => i.message),
    }));
    const requiredOpen = open_items.filter((m) => m.required);
    const reasons = [];
    if (completion < APPROVAL_MIN_COMPLETION) reasons.push(`The configuration is ${completion}% complete; at least ${APPROVAL_MIN_COMPLETION}% is needed.`);
    for (const m of requiredOpen) reasons.push(`Step ${m.step} ${m.label} must be complete (${m.items.length} item${m.items.length === 1 ? '' : 's'} missing).`);
    return {
      well_id: wellId, setup_status: w.setup_status, approved_at: w.setup_approved_at, completion, blocking_errors: blocking,
      complete: blocking === 0, ready: reasons.length === 0, approval_min: APPROVAL_MIN_COMPLETION, blocked_reasons: reasons, open_items, modules,
    };
  },

  // Executes validation and records the result per module.
  // Validates one module straight after a change made on its own screen (OBM add / approve / remove),
  // so the step shows Completed without a separate trip to Validate and approve.
  _validateModule(wellId, code) {
    const m = this.wellSetupStatus(wellId).modules.find((x) => x.code === code);
    if (!m || m.not_applicable) return m;
    const at = nowIso();
    this._run(`INSERT INTO well_config_status(well_id, module, last_validated_at, last_result, updated_by) VALUES (?,?,?,?,?)
      ON CONFLICT(well_id, module) DO UPDATE SET last_validated_at = excluded.last_validated_at, last_result = excluded.last_result`,
    [wellId, code, m.errors ? null : at, JSON.stringify({ errors: m.errors, warnings: m.warnings }), this._user()]);
    return this.wellSetupStatus(wellId).modules.find((x) => x.code === code);
  },
  runWellValidation(wellId) {
    return this._tx(() => {
      const res = this.wellSetupStatus(wellId);
      const at = nowIso();
      for (const m of res.modules) {
        this._run(`INSERT INTO well_config_status(well_id, module, last_validated_at, last_result, updated_by) VALUES (?,?,?,?,?)
          ON CONFLICT(well_id, module) DO UPDATE SET last_validated_at = excluded.last_validated_at, last_result = excluded.last_result`,
        [wellId, m.code, m.errors ? null : at, JSON.stringify({ errors: m.errors, warnings: m.warnings }), this._user()]);
      }
      const w = this._get('SELECT setup_status FROM wells WHERE id = ?', [wellId]);
      if (w.setup_status !== 'Approved') {
        this._run('UPDATE wells SET setup_status = ? WHERE id = ?', [res.ready ? 'Validated' : 'Draft', wellId]);
      }
      this._audit({ well_id: wellId, module: 'validation', action: 'validate', details: { completion: res.completion, blocking_errors: res.blocking_errors } });
      return this.wellSetupStatus(wellId);
    });
  },

  setModuleNotApplicable(wellId, module, { notApplicable, reason }) {
    if (!MAY_BE_NA.includes(module)) throw new Error('Only the OBM and directional survey steps can be marked not applicable.');
    if (notApplicable && !String(reason || '').trim()) throw new Error('Give a reason for marking this step not applicable.');
    return this._tx(() => {
      this._run(`INSERT INTO well_config_status(well_id, module, not_applicable, na_reason, data_changed_at, updated_by) VALUES (?,?,?,?,?,?)
        ON CONFLICT(well_id, module) DO UPDATE SET not_applicable = excluded.not_applicable, na_reason = excluded.na_reason, updated_by = excluded.updated_by`,
      [wellId, module, notApplicable ? 1 : 0, notApplicable ? String(reason).trim() : null, nowIso(), this._user()]);
      this._audit({ well_id: wellId, module, action: notApplicable ? 'mark-not-applicable' : 'clear-not-applicable', details: { reason } });
      this._touchModule(wellId, module);
      return this.wellSetupStatus(wellId);
    });
  },

  // Final approval: once the configuration is at least APPROVAL_MIN_COMPLETION % complete and every
  // ALWAYS_REQUIRED step is complete. Saves a full snapshot of the well master.
  approveWellSetup(wellId, note = '') {
    return this._tx(() => {
      const res = this.runWellValidation(wellId);
      if (!res.ready) {
        const miss = res.open_items.slice(0, 6).map((m) => `Step ${m.step} ${m.label}: ${m.items.slice(0, 2).join('; ')}${m.items.length > 2 ? '; …' : ''}`);
        throw new Error(`Well setup cannot be approved yet. ${res.blocked_reasons.join(' ')}${miss.length ? ` Still missing: ${miss.join(' | ')}` : ''}`);
      }
      const snapshot = this.wellMaster(wellId);
      const rev = (this._scalar('SELECT MAX(revision_no) FROM config_revisions WHERE well_id = ?', [wellId]) || 0) + 1;
      this._run('INSERT INTO config_revisions(well_id, revision_no, snapshot, note, created_by) VALUES (?,?,?,?,?)', [wellId, rev, JSON.stringify(snapshot), note || null, this._user()]);
      const at = nowIso();
      this._run('UPDATE wells SET setup_status = ?, setup_approved_at = ?, setup_approved_by = ? WHERE id = ?', ['Approved', at, this._user(), wellId]);
      const openCount = res.open_items.reduce((a, m) => a + m.items.length, 0);
      this._audit({ well_id: wellId, module: 'validation', action: 'approve-setup', details: {
        config_revision: rev, completion: res.completion, open_items: res.open_items.map((m) => ({ step: m.step, label: m.label, items: m.items })),
      } });
      return {
        ...this.wellSetupStatus(wellId),
        config_revision: rev,
        approved_completion: res.completion,
        message: 'WELL SETUP COMPLETED SUCCESSFULLY',
        detail: openCount
          ? `The well setup was approved at ${res.completion}% configured and saved. The Well Master Database is ready for Daily Mud Reporting. ${openCount} item${openCount === 1 ? '' : 's'} in ${res.open_items.length} step${res.open_items.length === 1 ? '' : 's'} (${res.open_items.map((m) => m.label).join(', ')}) can still be completed; the setup then needs approving again.`
          : 'All mandatory well configurations have been validated and saved. The Well Master Database is now ready for Daily Mud Reporting.',
      };
    });
  },
};

const perms = { wellSetupStatus: 'read', runWellValidation: 'edit', setModuleNotApplicable: 'approve', approveWellSetup: 'approve' };

module.exports = { methods, perms, MANDATORY_WELL_FIELDS, APPROVAL_MIN_COMPLETION, ALWAYS_REQUIRED };
