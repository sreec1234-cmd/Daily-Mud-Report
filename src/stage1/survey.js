'use strict';
// Planned directional survey: imported values are the source of truth; minimum-curvature results
// are stored in separate *_calc columns and always shown as calculated.
const { revisioned } = require('./core');
const { checkSurvey, isNum } = require('./rules');
const { minimumCurvature } = require('../services/calc');

const COLS = ['seq', 'md_m', 'inc_deg', 'azi_deg', 'tvd_m', 'northing_m', 'easting_m', 'vs_m', 'dls_deg30m', 'build_deg30m', 'turn_deg30m', 'source',
  'tvdss_m', 'grid_east_m', 'grid_north_m', 'latitude', 'longitude', 'toolface_deg', 'comment'];
const CALC_COLS = ['tvd_calc_m', 'northing_calc_m', 'easting_calc_m', 'vs_calc_m', 'dls_calc_deg30m', 'build_calc_deg30m', 'turn_calc_deg30m'];

const FIELDS = [
  { key: 'md_m', label: 'Measured Depth (MD)', type: 'number', quantity: 'depth', required: true, min: 0, synonyms: ['md', 'measured depth', 'depth'] },
  { key: 'inc_deg', label: 'Inclination', type: 'number', required: true, synonyms: ['inc', 'incl', 'inclination', 'angle'] },
  { key: 'azi_deg', label: 'Azimuth', type: 'number', required: true, synonyms: ['azi', 'azm', 'azimuth', 'direction', 'grid azimuth', 'true azimuth'] },
  { key: 'tvd_m', label: 'TVD', type: 'number', quantity: 'depth', synonyms: ['tvd', 'true vertical depth'] },
  { key: 'northing_m', label: 'Northing', type: 'number', quantity: 'depth', synonyms: ['north', 'northing', 'n/s', 'ns', '+n/-s', 'local n'] },
  { key: 'easting_m', label: 'Easting', type: 'number', quantity: 'depth', synonyms: ['east', 'easting', 'e/w', 'ew', '+e/-w', 'local e'] },
  { key: 'vs_m', label: 'Vertical Section', type: 'number', quantity: 'depth', synonyms: ['vs', 'v.s.', 'vertical section', 'vsec'] },
  { key: 'dls_deg30m', label: 'Dogleg Severity (DLS)', type: 'number', quantity: 'dogleg', synonyms: ['dls', 'dogleg', 'dog leg', 'dogleg severity'] },
  { key: 'build_deg30m', label: 'Build Rate', type: 'number', quantity: 'dogleg', synonyms: ['build', 'br', 'build rate'] },
  { key: 'turn_deg30m', label: 'Turn Rate', type: 'number', quantity: 'dogleg', synonyms: ['turn', 'tr', 'turn rate'] },
  { key: 'tvdss_m', label: 'TVDSS', type: 'number', quantity: 'depth', synonyms: ['tvdss', 'tvd ss', 'subsea tvd', 'tvd subsea'] },
  { key: 'grid_east_m', label: 'Grid East', type: 'number', quantity: 'depth', synonyms: ['grid east', 'map easting', 'grid e'] },
  { key: 'grid_north_m', label: 'Grid North', type: 'number', quantity: 'depth', synonyms: ['grid north', 'map northing', 'grid n'] },
  { key: 'latitude', label: 'Latitude', synonyms: ['latitude', 'lat'] },
  { key: 'longitude', label: 'Longitude', synonyms: ['longitude', 'long', 'lon'] },
  { key: 'toolface_deg', label: 'Toolface', type: 'number', synonyms: ['toolface', 'tool face', 'tf'] },
  { key: 'comment', label: 'Comments', synonyms: ['comments', 'comment', 'remarks', 'notes', 'formation', 'marker'] },
];

// Fills the calculated columns of a survey revision.
function recalc(db, surveyId) {
  const sv = db._get('SELECT vs_azimuth_deg FROM directional_surveys WHERE id = ?', [surveyId]);
  const st = db._all('SELECT * FROM survey_stations WHERE survey_id = ? ORDER BY md_m', [surveyId]);
  if (!st.length) return;
  const { stations } = minimumCurvature(st, sv ? sv.vs_azimuth_deg : null);
  st.forEach((s, i) => {
    db._run(`UPDATE survey_stations SET ${CALC_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...CALC_COLS.map((c) => stations[i][c] ?? null), s.id]);
  });
}

const rev = revisioned({
  module: 'survey', table: 'directional_surveys', childTable: 'survey_stations', fk: 'survey_id', cols: COLS, order: 'seq', label: 'survey', copyHeader: ['metadata', 'vs_azimuth_deg'],
  prepareRows(rows, h) {
    const out = rows.map((r, i) => ({ ...r, seq: i + 1, source: r.source || 'manual' }));
    const errs = checkSurvey(out, { depth: this._fmtDepth(h.well_id) }).filter((x) => x.severity === 'error');
    if (errs.length) throw new Error(errs.slice(0, 5).map((e) => e.message).join(' '));
    return out;
  },
  afterSave(id) { recalc(this, id); },
});

const methods = {
  listSurveyRevisions(wellId) { return rev.list.call(this, wellId); },
  getSurvey(id) { return this._surveyOut(rev.get.call(this, id)); },
  currentSurvey(wellId) { return this._surveyOut(rev.current.call(this, wellId)); },
  _surveyOut(s) {
    if (!s) return s;
    try { s.meta = s.metadata ? JSON.parse(s.metadata) : null; } catch (e) { s.meta = null; }
    s.issues = checkSurvey(s.rows, { depth: this._fmtDepth(s.well_id) });
    // Where the file gave TVD / coordinates, show how far the recalculation differs.
    const depth = this._fmtDepth(s.well_id);
    s.rows.forEach((r) => {
      r.tvd_diff_m = isNum(r.tvd_m) && isNum(r.tvd_calc_m) ? r.tvd_m - r.tvd_calc_m : null;
      if (r.tvd_diff_m !== null && Math.abs(r.tvd_diff_m) > 1) s.issues.push({ severity: 'warning', message: `MD ${depth(r.md_m)}: imported TVD differs from the minimum-curvature TVD by ${depth(r.tvd_diff_m)}.` });
    });
    return s;
  },
  createSurveyRevision(wellId, opts = {}) { const id = rev.create.call(this, wellId, opts); this._tx(() => recalc(this, id)); return id; },
  saveSurveyStations(id, rows, header) { return rev.saveRows.call(this, id, rows, header); },
  approveSurvey(id) { return rev.approve.call(this, id); },
  deleteSurveyDraft(id) { return rev.deleteDraft.call(this, id); },
};

const importSpecs = {
  survey: {
    title: 'Planned Directional Survey',
    sheetName: 'Survey',
    // Wellpath reports from planning software (header block, casing and target tables above the station
    // table, units on the row under the headers) are read with their report details.
    extract: (doc, sheets) => require('../services/masters').surveyForImport(sheets),
    pdf: false,
    fields: FIELDS,
    keyFields: ['md_m'],
    recordLabel: 'Station',
    wellScoped: true,
    examples: [
      { md_m: 0, inc_deg: 0, azi_deg: 0, tvd_m: 0, northing_m: 0, easting_m: 0 },
      { md_m: 3000, inc_deg: 0, azi_deg: 0, tvd_m: 3000, northing_m: 0, easting_m: 0 },
      { md_m: 3500, inc_deg: 15, azi_deg: 45 },
      { md_m: 4000, inc_deg: 30, azi_deg: 45 },
    ],
    validate(records, ctx) {
      for (const i of checkSurvey(records, { depth: this._fmtDepth(ctx && ctx.wellId) })) if (records[i.index]) (i.severity === 'error' ? records[i.index]._errors : records[i.index]._warnings).push({ type: 'survey', message: i.message });
      return [];
    },
    commit(rows, ctx) {
      const id = rev.create.call(this, ctx.wellId, { title: ctx.file, source: 'imported', importBatchId: ctx.batchId, fileId: ctx.fileId });
      // Report details (operator, datum, declination, casing sections, targets...) and the section azimuth.
      const meta = ctx.sheet && ctx.sheet.survey;
      if (meta) {
        this._run('UPDATE directional_surveys SET metadata = ?, vs_azimuth_deg = COALESCE(?, vs_azimuth_deg) WHERE id = ?',
          [JSON.stringify({ info: meta.info, tables: meta.tables, section_azimuth_deg: meta.section_azimuth_deg }), meta.section_azimuth_deg ?? null, id]);
      }
      rows.forEach((r, i) => {
        this._run(`INSERT INTO survey_stations(survey_id, ${COLS.join(',')}) VALUES (?, ${COLS.map(() => '?').join(',')})`,
          [id, ...COLS.map((c) => (c === 'seq' ? i + 1 : c === 'source' ? 'imported' : r[c] ?? null))]);
      });
      recalc(this, id);
      return { imported: rows.length, target_table: 'directional_surveys', target_id: id, undo: { survey_id: id } };
    },
    undo(u) {
      const h = this._get('SELECT status FROM directional_surveys WHERE id = ?', [u.survey_id]);
      if (h && h.status !== 'Draft') throw new Error('This survey revision has been approved, so its import cannot be undone.');
      this._run('DELETE FROM directional_surveys WHERE id = ?', [u.survey_id]);
    },
  },
};

const perms = {
  listSurveyRevisions: 'read', getSurvey: 'read', currentSurvey: 'read', createSurveyRevision: 'edit',
  saveSurveyStations: 'edit', approveSurvey: 'approve', deleteSurveyDraft: 'edit',
};

module.exports = { methods, perms, importSpecs, COLS, CALC_COLS };
