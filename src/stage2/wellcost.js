'use strict';
// Build 91: the monthly engineering charge of a well and the planned costs.
//
// Monthly engineering charge (Well configuration): an amount per month and the date it applies from. Once validated,
// the mud engineer service rate of a report is the amount ÷ the days of the month of the report date (28, 29, 30 or
// 31), and the mud engineer lines of 18.0 take it. A rate typed on a report or on a line stays as typed.
//
// Planned costs (top of the daily report): of the whole well and of each hole section, compared with the actual cost
// to date = products and whole mud (13.0, 14.0) + mud engineer service and daily services (18.0).
const { num, str } = require('../stage1/core');

// The validated charge is kept beside the one being edited: reports use only the validated one.
const V40_SQL = {
  wells: [['eng_charge_json', 'TEXT'], ['planned_cost', 'REAL']],
  sections: [['planned_cost', 'REAL']],
  report_dmr: [['me_rate_manual', 'INTEGER NOT NULL DEFAULT 0']],
  report_mud: [['spec_json', 'TEXT']],
};
function migrateV40(mdb) {
  const has = (t, c) => mdb._all(`PRAGMA table_info(${t})`).some((x) => x.name === c);
  for (const [t, cols] of Object.entries(V40_SQL)) {
    for (const [c, type] of cols) {
      if (has(t, c)) continue;
      mdb.db.run(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
      // The ME rates saved so far were typed on the reports.
      if (c === 'me_rate_manual') mdb.db.run('UPDATE report_dmr SET me_rate_manual = 1 WHERE me_rate IS NOT NULL');
    }
  }
}

const DEFAULT_LINE = 'Mud Engineer';
const MAX_ENG = 5;

function isDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
  if (!m) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}
// Days of the month of a date (yyyy-mm-dd).
function daysInMonth(date) {
  const [y, m] = String(date).split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function cleanCharge(c) {
  const amount = num(c && c.amount);
  const from = str(c && c.from_date);
  if (amount !== null && amount < 0) throw new Error('The monthly engineering charge cannot be negative.');
  if (from !== null && !isDate(from)) throw new Error('"Applies from" must be a date.');
  return { amount, from_date: from };
}
const planned = (v, what) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${what}: the planned cost must be a number, 0 or more.`);
  return n;
};
const lineSum = (ls) => ls.reduce((a, l) => a + (l.qty !== null && l.rate !== null ? l.qty * l.rate : 0), 0);

const methods = {
  // ---------- monthly engineering charge ----------
  _engCharge(wellId) {
    let c = null;
    try { c = JSON.parse(this._scalar('SELECT eng_charge_json FROM wells WHERE id = ?', [wellId]) || 'null'); } catch (e) { c = null; }
    return c || {};
  },
  // The validated charge on a date: { amount, days, rate, month } or null.
  _engChargeOn(wellId, date) {
    const v = this._engCharge(wellId).valid;
    if (!v || num(v.amount) === null || !isDate(date) || (v.from_date && date < v.from_date)) return null;
    const days = daysInMonth(date);
    return { amount: v.amount, days, rate: v.amount / days, month: date.slice(0, 7) };
  },
  getEngineeringCharge(wellId) {
    this._wellOrThrow(wellId);
    const c = this._engCharge(wellId);
    const span = this._get('SELECT MIN(report_date) AS first, MAX(report_date) AS last, COUNT(*) AS n FROM reports WHERE well_id = ?', [wellId]);
    return { amount: num(c.amount), from_date: c.from_date || null, valid: c.valid || null, first_report: span.first, last_report: span.last, reports: span.n, currency: this._recapCurrency(wellId) };
  },
  // Keeps the charge typed without using it: the reports go on with the validated one.
  saveEngineeringCharge(wellId, charge) {
    this._wellOrThrow(wellId);
    const c = cleanCharge(charge);
    return this._tx(() => {
      const cur = this._engCharge(wellId);
      this._run('UPDATE wells SET eng_charge_json = ? WHERE id = ?', [c.amount === null && !cur.valid ? null : JSON.stringify({ ...c, valid: cur.valid || null }), wellId]);
      this._audit({ well_id: wellId, module: 'well', action: 'save-engineering-charge', entity: 'wells', entity_id: wellId, details: c });
      return this.getEngineeringCharge(wellId);
    });
  },
  // What validating a charge would do to the reports there already are.
  previewEngineeringCharge(wellId, charge) {
    const c = cleanCharge(charge);
    const out = { reports: 0, typed: 0, without_line: 0 };
    for (const r of this._all('SELECT id, report_date FROM reports WHERE well_id = ? AND report_date >= ?', [wellId, c.from_date || ''])) {
      out.reports++;
      const d = this._dmrRow(r.id);
      if (!d || !d.engineering.length) out.without_line++;
      if (d && (d.me_rate_manual || (num(d.me_rate) === null && d.engineering.some((l) => l.rate !== null && !l.rate_manual)))) out.typed++;
    }
    return out;
  },
  // Validates the charge and brings the reports from its date in line. replace_typed: also the rates typed on them;
  // add_lines: a mud engineer line of 1 day on the reports that have none.
  validateEngineeringCharge(wellId, charge, { replace_typed: replace = false, add_lines: add = false } = {}) {
    const w = this._wellOrThrow(wellId);
    if (w.archived_at) throw new Error('This well is archived.');
    const c = cleanCharge(charge);
    if (c.amount === null || c.amount <= 0) throw new Error('Type the monthly engineering charge, more than 0.');
    return this._tx(() => {
      const valid = { ...c, at: this._scalar("SELECT datetime('now','localtime')"), by: this._user() };
      this._run('UPDATE wells SET eng_charge_json = ? WHERE id = ?', [JSON.stringify({ ...c, valid }), wellId]);
      let updated = 0;
      for (const r of this._all('SELECT * FROM reports WHERE well_id = ? ORDER BY report_date, report_no', [wellId])) if (this._applyEngCharge(r, { replace, add })) updated++;
      this._audit({ well_id: wellId, module: 'well', action: 'validate-engineering-charge', entity: 'wells', entity_id: wellId, details: { ...c, replace_typed: !!replace, add_lines: !!add, reports: updated } });
      return { ...this.getEngineeringCharge(wellId), updated };
    });
  },
  // No charge any more: the reports keep the rates they have.
  removeEngineeringCharge(wellId) {
    this._wellOrThrow(wellId);
    return this._tx(() => {
      this._run('UPDATE wells SET eng_charge_json = NULL WHERE id = ?', [wellId]);
      this._audit({ well_id: wellId, module: 'well', action: 'remove-engineering-charge', entity: 'wells', entity_id: wellId, details: {} });
      return this.getEngineeringCharge(wellId);
    });
  },
  // Gives a report the rate of the charge. True when the report changed.
  _applyEngCharge(report, { replace = false, add = false } = {}) {
    const c = this._engChargeOn(report.well_id, report.report_date);
    if (!c) return false;
    const row = this._dmrRow(report.id);
    if (!row) {
      if (!add) return false;
      // As the 18.0 lines would be carried from the previous report; the section follows the report.
      const g = this.getDmr(report.id);
      const eng = g.engineering.length ? g.engineering : [{ description: DEFAULT_LINE, qty: 1, rate: null }];
      this.saveDmr(report.id, { engineering: eng.map((l) => ({ ...l, section_id: null })), services: g.services.map((l) => ({ ...l, section_id: null })) });
      return true;
    }
    if (row.me_rate_manual && !replace) return false;
    // Rates typed on the lines before there was an ME rate: the report is marked as typed and keeps them (the lines are
    // not, so the next report takes the charge).
    if (!replace && num(row.me_rate) === null && row.engineering.some((l) => l.rate !== null && !l.rate_manual)) {
      this._run('UPDATE report_dmr SET me_rate_manual = 1 WHERE report_id = ?', [report.id]);
      return false;
    }
    const eng = row.engineering.map((l) => (l.rate_manual ? l : { ...l, rate: c.rate }));
    if (!eng.length && add) eng.push({ description: DEFAULT_LINE, section_id: null, qty: 1, rate: c.rate });
    const json = JSON.stringify(eng.slice(0, MAX_ENG));
    if (json === JSON.stringify(row.engineering) && row.me_rate === c.rate && !row.me_rate_manual) return false;
    this._run('UPDATE report_dmr SET engineering_json = ?, me_rate = ?, me_rate_manual = 0 WHERE report_id = ?', [json, c.rate, report.id]);
    return true;
  },

  // ---------- planned and actual costs ----------
  // Planned costs of the well and its sections. programme: the products cost of the mud programme interval of the same
  // hole size, offered as a starting figure.
  getPlannedCosts(wellId) {
    const w = this._wellOrThrow(wellId);
    const prog = this.currentMudProgramme ? this.currentMudProgramme(wellId) : null;
    const { sizeFromLabel } = require('../stage1/programme');
    const progCost = (label) => {
      const s = sizeFromLabel(label);
      const same = s === null || !prog ? [] : prog.rows.filter((r) => sizeFromLabel(r.hole_section) === s);
      return same.length === 1 ? num(same[0].products && same[0].products.total_cost) : null;
    };
    const sections = this._all('SELECT id, hole_size, planned_cost FROM sections WHERE well_id = ? ORDER BY sort, id', [wellId])
      .map((s) => ({ id: s.id, label: s.hole_size, planned: num(s.planned_cost), programme: progCost(s.hole_size) }));
    const set = sections.filter((s) => s.planned !== null);
    return { well: num(w.planned_cost), sections, sections_total: set.length ? set.reduce((a, s) => a + s.planned, 0) : null, sections_all: set.length === sections.length && sections.length > 0, currency: this._recapCurrency(wellId) };
  },
  savePlannedCosts(wellId, p = {}) {
    this._wellOrThrow(wellId);
    const well = planned(p.well, 'Well');
    const secs = this._all('SELECT id, hole_size FROM sections WHERE well_id = ?', [wellId]);
    return this._tx(() => {
      this._run('UPDATE wells SET planned_cost = ? WHERE id = ?', [well, wellId]);
      for (const [id, v] of Object.entries(p.sections || {})) {
        const s = secs.find((x) => x.id === Number(id));
        if (!s) throw new Error('Hole section not found on this well.');
        this._run('UPDATE sections SET planned_cost = ? WHERE id = ?', [planned(v, s.hole_size), s.id]);
      }
      this._audit({ well_id: wellId, module: 'well', action: 'save-planned-costs', entity: 'wells', entity_id: wellId, details: { well, sections: p.sections || {} } });
      return this.getPlannedCosts(wellId);
    });
  },

  // Actual costs to a report beside the planned ones. sectionId: the hole section chosen on screen (not saved yet).
  // before / today are apart, so the screen can follow what is typed today. mud = products + whole mud received,
  // services = 18.0 (mud engineer service and daily services).
  reportCosts(reportId, sectionId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const saved = report.section_id ? Number(report.section_id) : null;
    const sec = sectionId === undefined ? saved : num(sectionId);
    const key = (id) => (id ? String(id) : 'none');
    const upTo = this._all('SELECT * FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no <= ?)) ORDER BY report_date, report_no',
      [report.well_id, report.report_date, report.report_date, report.report_no]);
    const prev = upTo.length > 1 ? upTo[upTo.length - 2] : null;
    const mudTo = (id) => {
      const t = this.recapIntervalUsage(report.well_id, { toReportId: id }).totals;
      const by = { ...t.cost_by };
      for (const [k, v] of Object.entries(t.fluid_cost_by)) by[k] = (by[k] || 0) + v;
      return { total: t.cost + t.fluid_cost, by };
    };
    const zero = { total: 0, by: {} };
    const all = mudTo(report.id); const before = prev ? mudTo(prev.id) : zero;
    const svcOf = (r, rows, own) => {
      const out = { total: 0, by: {} };
      for (const l of rows) { const c = lineSum([l]); const k = key(l.section_id ?? own); out.total += c; out.by[k] = (out.by[k] || 0) + c; }
      return out;
    };
    const svcBefore = { total: 0, by: {} };
    for (const r of upTo.slice(0, -1)) {
      const d = this._dmrRow(r.id); if (!d) continue;
      const s = svcOf(r, [...d.engineering, ...d.services], r.section_id);
      svcBefore.total += s.total; for (const [k, v] of Object.entries(s.by)) svcBefore.by[k] = (svcBefore.by[k] || 0) + v;
    }
    const cur = this.getDmr(report.id);
    const today = svcOf(report, [...cur.engineering, ...cur.services], sec);
    const k = key(sec);
    // Today's lines of the saved section move with the section chosen on screen.
    const diff = (x) => (all.by[x] || 0) - (before.by[x] || 0);
    const mudToday = diff(key(saved)) + (k === key(saved) ? 0 : diff(k));
    const plan = this.getPlannedCosts(report.well_id);
    const ps = plan.sections.find((s) => s.id === sec) || null;
    return {
      currency: plan.currency,
      section: { id: sec, label: ps ? ps.label : null, planned: ps ? ps.planned : null, before: { mud: before.by[k] || 0, services: svcBefore.by[k] || 0 }, today: { mud: mudToday, services: today.by[k] || 0 } },
      // Without a planned well cost, the planned sections added up, once every section has one.
      well: { planned: plan.well ?? (plan.sections_all ? plan.sections_total : null), from_sections: plan.well === null && plan.sections_all, before: { mud: before.total, services: svcBefore.total }, today: { mud: all.total - before.total, services: today.total } },
    };
  },
};

const perms = {
  getEngineeringCharge: 'read', saveEngineeringCharge: 'edit', previewEngineeringCharge: 'read', validateEngineeringCharge: 'edit', removeEngineeringCharge: 'edit',
  getPlannedCosts: 'read', savePlannedCosts: 'edit', reportCosts: 'read',
};
module.exports = { methods, perms, migrateV40, daysInMonth };
