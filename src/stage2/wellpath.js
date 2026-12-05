'use strict';
// Hole sections of the daily report header (filled from the drilling programme, sidetracks added by the user) and the
// actual directional survey compared with the planned survey.
const { isBlank, num, str } = require('../stage1/core');
const { checkSurvey } = require('../stage1/rules');
const { minimumCurvature } = require('../services/calc');

const FT = 0.3048;
const D2R = Math.PI / 180;
const IN = 25.4;

// 244.475 mm → 9-5/8": nearest 1/8 in.
function inchLabel(mm) {
  if (num(mm) === null) return null;
  const eighths = Math.round(mm / IN * 8);
  const whole = Math.floor(eighths / 8); let rest = eighths % 8; let den = 8;
  while (rest && rest % 2 === 0) { rest /= 2; den /= 2; }
  return rest ? `${whole ? `${whole}-` : ''}${rest}/${den}"` : `${whole}"`;
}

// Unit vector of a station: north, east, down.
const dir = (inc, azi) => [Math.sin(inc * D2R) * Math.cos(azi * D2R), Math.sin(inc * D2R) * Math.sin(azi * D2R), Math.cos(inc * D2R)];

// Position, inclination and azimuth on a minimum-curvature survey at any MD inside it. stations: md_m, inc_deg,
// azi_deg, tvd_calc_m, northing_calc_m, easting_calc_m, sorted by MD. The direction between two stations turns
// along the arc: t = (sin(β − φ) t1 + sin φ t2) / sin β, φ = β (md − md1)/(md2 − md1); the position from the first
// station follows the minimum-curvature step with ratio factor 2/φ · tan(φ/2).
function pointAt(stations, md) {
  if (!stations.length || md < stations[0].md_m - 1e-6 || md > stations[stations.length - 1].md_m + 1e-6) return null;
  let k = stations.findIndex((s) => s.md_m >= md - 1e-9);
  if (k <= 0) { const s = stations[0]; return { md_m: md, inc_deg: s.inc_deg, azi_deg: s.azi_deg, tvd_m: s.tvd_calc_m, n_m: s.northing_calc_m, e_m: s.easting_calc_m }; }
  const a = stations[k - 1]; const b = stations[k];
  const dmd = md - a.md_m;
  const t1 = dir(a.inc_deg, a.azi_deg); const t2 = dir(b.inc_deg, b.azi_deg);
  const beta = Math.acos(Math.min(1, Math.max(-1, t1[0] * t2[0] + t1[1] * t2[1] + t1[2] * t2[2])));
  let t; let rf;
  if (beta < 1e-9 || b.md_m - a.md_m <= 0) { t = t1; rf = 1; } else {
    const phi = beta * dmd / (b.md_m - a.md_m);
    t = [0, 1, 2].map((i) => (Math.sin(beta - phi) * t1[i] + Math.sin(phi) * t2[i]) / Math.sin(beta));
    rf = phi < 1e-9 ? 1 : (2 / phi) * Math.tan(phi / 2);
  }
  const n = a.northing_calc_m + dmd / 2 * (t1[0] + t[0]) * rf;
  const e = a.easting_calc_m + dmd / 2 * (t1[1] + t[1]) * rf;
  const v = a.tvd_calc_m + dmd / 2 * (t1[2] + t[2]) * rf;
  const inc = Math.acos(Math.min(1, Math.max(-1, t[2]))) / D2R;
  const azi = ((Math.atan2(t[1], t[0]) / D2R) + 360) % 360;
  return { md_m: md, inc_deg: inc, azi_deg: inc < 1e-9 ? a.azi_deg : azi, tvd_m: v, n_m: n, e_m: e };
}

const wrap180 = (d) => { let x = d % 360; if (x > 180) x -= 360; if (x < -180) x += 360; return x; };

// Each actual station against the plan at the same MD.
function compare(planned, actual, tolerance) {
  return actual.map((s) => {
    const p = pointAt(planned, s.md_m);
    if (!p) return { ...s, plan: null, beyond: planned.length ? s.md_m > planned[planned.length - 1].md_m : null };
    const dN = s.northing_calc_m - p.n_m; const dE = s.easting_calc_m - p.e_m; const dV = s.tvd_calc_m - p.tvd_m;
    const horiz = Math.hypot(dN, dE);
    // Offset to the right of the planned direction (horizontal plane), and ahead along it.
    const az = p.azi_deg * D2R;
    const right = dE * Math.cos(az) - dN * Math.sin(az);
    const dist3d = Math.hypot(horiz, dV);
    return {
      ...s, plan: p, d_tvd_m: dV, d_n_m: dN, d_e_m: dE, d_horiz_m: horiz, d_right_m: right, d_3d_m: dist3d,
      d_inc_deg: s.inc_deg - p.inc_deg, d_azi_deg: p.inc_deg < 0.5 && s.inc_deg < 0.5 ? null : wrap180(s.azi_deg - p.azi_deg),
      out: tolerance !== null && dist3d > tolerance + 1e-9,
    };
  });
}

const ACT_COLS = ['md_m', 'inc_deg', 'azi_deg', 'tvd_m', 'northing_m', 'easting_m', 'comment'];
const FIELDS = [
  { key: 'md_m', label: 'Measured Depth (MD)', type: 'number', quantity: 'depth', required: true, min: 0, synonyms: ['md', 'measured depth', 'depth', 'survey depth'] },
  { key: 'inc_deg', label: 'Inclination', type: 'number', required: true, synonyms: ['inc', 'incl', 'inclination', 'angle'] },
  { key: 'azi_deg', label: 'Azimuth', type: 'number', required: true, synonyms: ['azi', 'azm', 'azimuth', 'direction', 'grid azimuth', 'true azimuth', 'corr azimuth'] },
  { key: 'tvd_m', label: 'TVD', type: 'number', quantity: 'depth', synonyms: ['tvd', 'true vertical depth'] },
  { key: 'northing_m', label: 'Northing', type: 'number', quantity: 'depth', synonyms: ['north', 'northing', 'n/s', 'ns', '+n/-s', 'local n'] },
  { key: 'easting_m', label: 'Easting', type: 'number', quantity: 'depth', synonyms: ['east', 'easting', 'e/w', 'ew', '+e/-w', 'local e'] },
  { key: 'comment', label: 'Comments', synonyms: ['comments', 'comment', 'remarks', 'notes', 'tool', 'survey tool'] },
];

const V7_SQL = `
CREATE TABLE actual_survey_stations (
  id        INTEGER PRIMARY KEY,
  well_id   INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  md_m      REAL NOT NULL,
  inc_deg   REAL NOT NULL,
  azi_deg   REAL NOT NULL,
  tvd_m REAL, northing_m REAL, easting_m REAL,
  comment   TEXT,
  source    TEXT NOT NULL DEFAULT 'imported',
  import_batch_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_actual_survey ON actual_survey_stations(well_id, md_m);
CREATE TABLE actual_survey_settings (
  well_id     INTEGER PRIMARY KEY REFERENCES wells(id) ON DELETE CASCADE,
  tolerance_m REAL
);
`;
const DEFAULT_TOLERANCE_M = 10;

const methods = {
  // ---------- hole sections ----------
  // Sections for the report header. The first time (and when the drilling programme gains a section), the sections
  // of the current drilling programme are added, with the mud system of the mud programme interval at that depth.
  reportHoleSections(wellId) {
    const prog = this.currentProgramme ? this.currentProgramme(wellId) : null;
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const toLegacy = (m) => (num(m) === null ? null : legacyFt ? m / FT : m);
    let added = 0;
    if (prog && prog.rows.length) {
      const mud = this.currentMudProgramme ? this.currentMudProgramme(wellId) : null;
      const have = new Set(this.listSections(wellId).map((s) => String(s.hole_size).trim().toLowerCase()));
      const rows = prog.rows.filter((r) => !have.has(String(r.hole_section || inchLabel(r.hole_size_mm) || '').trim().toLowerCase()));
      if (rows.length) {
        this._tx(() => {
          let sort = this._scalar('SELECT COALESCE(MAX(sort), -1) FROM sections WHERE well_id = ?', [wellId]) + 1;
          for (const r of rows) {
            const name = r.hole_section || inchLabel(r.hole_size_mm);
            if (isBlank(name)) continue;
            const mid = num(r.start_md_m) !== null && num(r.td_md_m) !== null ? (r.start_md_m + r.td_md_m) / 2 : null;
            const mi = mud && mid !== null ? mud.rows.find((x) => num(x.start_md_m) !== null && num(x.end_md_m) !== null && mid >= x.start_md_m && mid <= x.end_md_m) : null;
            this._run('INSERT INTO sections(well_id, hole_size, casing_size, mud_system, start_depth, end_depth, sort) VALUES (?,?,?,?,?,?,?)',
              [wellId, String(name).trim(), inchLabel(r.casing_size_mm), r.mud_system || (mi && mi.mud_system) || null, toLegacy(r.start_md_m), toLegacy(r.td_md_m), sort++]);
            added++;
          }
        });
      }
    }
    return { sections: this.listSections(wellId), added, depth_unit: legacyFt ? 'ft' : 'm', from_programme: !!(prog && prog.rows.length) };
  },

  // A section added from the report header, for example a sidetrack. Depths canonical (m).
  addHoleSection(wellId, s) {
    if (isBlank(s.name)) throw new Error('Give the section a name, for example 8-1/2" ST1.');
    if (num(s.start_md_m) !== null && num(s.end_md_m) !== null && s.end_md_m <= s.start_md_m) throw new Error('The section end must be below its start.');
    const w = this._get('SELECT id FROM wells WHERE id = ?', [wellId]);
    if (!w) throw new Error('Well not found.');
    if (this._scalar('SELECT COUNT(*) FROM sections WHERE well_id = ? AND lower(trim(hole_size)) = lower(trim(?))', [wellId, s.name])) throw new Error(`This well already has a section called ${String(s.name).trim()}.`);
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const toLegacy = (m) => (num(m) === null ? null : legacyFt ? m / FT : m);
    return this._tx(() => {
      const sort = this._scalar('SELECT COALESCE(MAX(sort), -1) FROM sections WHERE well_id = ?', [wellId]) + 1;
      const id = this._run('INSERT INTO sections(well_id, hole_size, casing_size, mud_system, start_depth, end_depth, start_date, sort) VALUES (?,?,?,?,?,?,?,?)',
        [wellId, String(s.name).trim(), str(s.casing_size), str(s.mud_system), toLegacy(num(s.start_md_m)), toLegacy(num(s.end_md_m)), str(s.start_date), sort]);
      this._audit({ well_id: wellId, module: 'dmr', action: 'add-section', entity: 'sections', entity_id: id, details: { name: s.name, sidetrack: !!s.sidetrack } });
      return id;
    });
  },

  // ---------- actual survey ----------
  _actualStations(wellId) {
    const st = this._all('SELECT * FROM actual_survey_stations WHERE well_id = ? ORDER BY md_m', [wellId]);
    if (!st.length) return [];
    const { stations } = minimumCurvature(st, null);
    return st.map((s, i) => ({ ...s, ...stations[i] }));
  },
  // Actual survey with its deviation from the planned survey (the current planned revision).
  actualSurvey(wellId) {
    const plan = this.currentSurvey ? this.currentSurvey(wellId) : null;
    const set = this._get('SELECT tolerance_m FROM actual_survey_settings WHERE well_id = ?', [wellId]);
    const tolerance = set && set.tolerance_m !== null ? set.tolerance_m : DEFAULT_TOLERANCE_M;
    const planned = plan ? plan.rows.filter((r) => num(r.tvd_calc_m) !== null).map((r) => ({ md_m: r.md_m, inc_deg: r.inc_deg, azi_deg: r.azi_deg, tvd_calc_m: r.tvd_calc_m, northing_calc_m: r.northing_calc_m, easting_calc_m: r.easting_calc_m })) : [];
    const actual = this._actualStations(wellId);
    const rows = compare(planned, actual, tolerance);
    const compared = rows.filter((r) => r.plan);
    const worst = compared.reduce((a, r) => (a === null || r.d_3d_m > a.d_3d_m ? r : a), null);
    const last = compared[compared.length - 1] || null;
    const depth = this._fmtDepth(wellId);
    const issues = checkSurvey(actual, { depth });
    for (const r of rows) if (r.out) issues.push({ severity: 'warning', message: `MD ${depth(r.md_m)}: ${depth(r.d_3d_m)} from the plan (tolerance ${depth(tolerance)}).` });
    if (actual.length && !planned.length) issues.push({ severity: 'warning', message: 'No planned survey for this well: the actual survey cannot be compared.' });
    const beyond = rows.filter((r) => !r.plan && r.beyond).length;
    if (beyond) issues.push({ severity: 'warning', message: `${beyond} actual station(s) are below the planned TD and are not compared.` });
    return {
      plan: plan ? { id: plan.id, revision_no: plan.revision_no, status: plan.status, stations: planned.length, vs_azimuth_deg: plan.vs_azimuth_deg } : null,
      planned, rows, tolerance_m: tolerance, tolerance_default: !set || set.tolerance_m === null,
      summary: { stations: actual.length, compared: compared.length, out: compared.filter((r) => r.out).length, worst: worst ? { md_m: worst.md_m, d_3d_m: worst.d_3d_m } : null, last: last ? { md_m: last.md_m, d_3d_m: last.d_3d_m, d_tvd_m: last.d_tvd_m, d_right_m: last.d_right_m, d_horiz_m: last.d_horiz_m } : null },
      issues,
    };
  },
  setActualSurveyTolerance(wellId, toleranceM) {
    const t = num(toleranceM);
    if (t !== null && t <= 0) throw new Error('The tolerance must be more than zero.');
    return this._tx(() => {
      this._run('INSERT INTO actual_survey_settings(well_id, tolerance_m) VALUES (?, ?) ON CONFLICT(well_id) DO UPDATE SET tolerance_m = excluded.tolerance_m', [wellId, t]);
      return true;
    });
  },
  deleteActualSurvey(wellId) {
    return this._tx(() => {
      const n = this._scalar('SELECT COUNT(*) FROM actual_survey_stations WHERE well_id = ?', [wellId]);
      this._run('DELETE FROM actual_survey_stations WHERE well_id = ?', [wellId]);
      this._audit({ well_id: wellId, module: 'survey', action: 'delete-actual', entity: 'actual_survey_stations', details: { stations: n } });
      return n;
    });
  },
};

const importSpecs = {
  survey_actual: {
    title: 'Actual Directional Survey',
    sheetName: 'Actual survey',
    extract: (doc, sheets) => require('../services/masters').surveyForImport(sheets),
    pdf: false,
    fields: FIELDS,
    keyFields: ['md_m'],
    recordLabel: 'Station',
    wellScoped: true,
    statusModule: false, // daily data: the well setup approval stays as it is
    examples: [
      { md_m: 1500, inc_deg: 0.5, azi_deg: 120, comment: 'MWD' },
      { md_m: 1530, inc_deg: 2.1, azi_deg: 45 },
      { md_m: 1560, inc_deg: 4.8, azi_deg: 44.5 },
    ],
    validate(records, ctx) {
      for (const i of checkSurvey(records, { depth: this._fmtDepth(ctx && ctx.wellId) })) if (records[i.index]) (i.severity === 'error' ? records[i.index]._errors : records[i.index]._warnings).push({ type: 'survey', message: i.message });
      return [];
    },
    // Stations are added to the well's actual survey; a station at the same MD (within 1 cm) is replaced.
    commit(rows, ctx) {
      const replaced = []; const inserted = [];
      for (const r of rows) {
        const old = this._all('SELECT * FROM actual_survey_stations WHERE well_id = ? AND ABS(md_m - ?) < 0.01', [ctx.wellId, r.md_m]);
        for (const o of old) { replaced.push(o); this._run('DELETE FROM actual_survey_stations WHERE id = ?', [o.id]); }
        inserted.push(this._run(`INSERT INTO actual_survey_stations(well_id, ${ACT_COLS.join(',')}, source, import_batch_id) VALUES (?, ${ACT_COLS.map(() => '?').join(',')}, 'imported', ?)`,
          [ctx.wellId, ...ACT_COLS.map((c) => (c === 'comment' ? str(r[c]) : num(r[c]))), ctx.batchId]));
      }
      return { imported: inserted.length - replaced.length, updated: replaced.length, target_table: 'actual_survey_stations', undo: { inserted, replaced } };
    },
    undo(u) {
      for (const id of u.inserted || []) this._run('DELETE FROM actual_survey_stations WHERE id = ?', [id]);
      for (const o of u.replaced || []) {
        const cols = Object.keys(o);
        this._run(`INSERT INTO actual_survey_stations(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((c) => o[c]));
      }
    },
  },
};

const perms = { reportHoleSections: 'read', addHoleSection: 'edit', actualSurvey: 'read', setActualSurveyTolerance: 'edit', deleteActualSurvey: 'edit' };
module.exports = { methods, perms, importSpecs, V7_SQL, pointAt, compare, inchLabel, DEFAULT_TOLERANCE_M };
