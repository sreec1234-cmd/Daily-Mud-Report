'use strict';
// Approved Mud Programme: revisioned property ranges per interval, approval status, treatments as rows,
// and a read-only comparison with the drilling programme (never overwrites either side).
const { revisioned, isBlank } = require('./core');
const { checkIntervals, isNum } = require('./rules');

const COLS = ['hole_section', 'mud_system', 'start_md_m', 'end_md_m', 'mw_min_kgm3', 'mw_max_kgm3', 'pv_min_mpas', 'pv_max_mpas',
  'yp_min_pa', 'yp_max_pa', 'gel10s_min_pa', 'gel10s_max_pa', 'gel10m_min_pa', 'gel10m_max_pa', 'api_fl_max_ml', 'hthp_fl_max_ml',
  'es_min_v', 'owr', 'calcium_min_mgl', 'calcium_max_mgl', 'chloride_min_mgl', 'chloride_max_mgl', 'total_solids_max_pct',
  'recommended_treatments', 'contingency_treatments', 'operational_guidelines', 'source', 'sort',
  'tvd_m', 'max_inc_deg', 'casing_size', 'fv_min_sqt', 'fv_max_sqt', 'mbt_min_kgm3', 'mbt_max_kgm3', 'ph_min', 'ph_max', 'lgs_max_pct',
  'wps_min_mgl', 'wps_max_mgl', 'excess_lime_min_kgm3', 'excess_lime_max_kgm3', 'kcl_min_pct', 'kcl_max_pct', 'potential_risks', 'mitigations',
  'products_json', 'details_json'];

const FIELDS = [
  { key: 'hole_section', label: 'Hole Section', required: true, synonyms: ['section', 'hole size', 'interval'] },
  { key: 'mud_system', label: 'Mud System', required: true, synonyms: ['mud type', 'fluid system', 'system'] },
  { key: 'start_md_m', label: 'From Depth', type: 'number', quantity: 'depth', synonyms: ['from', 'start depth', 'top'] },
  { key: 'end_md_m', label: 'To Depth', type: 'number', quantity: 'depth', synonyms: ['to', 'end depth', 'bottom', 'td'] },
  { key: 'mw_min', label: 'Mud Weight Minimum', type: 'number', quantity: 'mud_weight', required: true, synonyms: ['mw min', 'min mw', 'mud weight min', 'minimum mud weight'] },
  { key: 'mw_max', label: 'Mud Weight Maximum', type: 'number', quantity: 'mud_weight', required: true, synonyms: ['mw max', 'max mw', 'mud weight max', 'maximum mud weight'] },
  { key: 'pv', label: 'PV', type: 'range', quantity: 'viscosity', synonyms: ['plastic viscosity', 'pv'] },
  { key: 'yp', label: 'YP', type: 'range', quantity: 'stress', synonyms: ['yield point', 'yp'] },
  { key: 'gel10s', label: 'Gel Strength 10 s', type: 'range', quantity: 'stress', synonyms: ['gel strength', 'gels', '10 sec gel', 'gel 10s', '10s gel'] },
  { key: 'gel10m', label: 'Gel Strength 10 min', type: 'range', quantity: 'stress', synonyms: ['10 min gel', 'gel 10m', '10m gel'] },
  { key: 'api_fl', label: 'API Fluid Loss', type: 'range', single: 'max', quantity: 'fluid_loss', synonyms: ['api fl', 'api filtrate', 'fluid loss', 'api'] },
  { key: 'hthp_fl', label: 'HTHP Fluid Loss', type: 'range', single: 'max', quantity: 'fluid_loss', synonyms: ['hthp', 'hthp fl', 'hthp filtrate'] },
  { key: 'es', label: 'Electrical Stability', type: 'range', single: 'min', quantity: 'voltage', synonyms: ['es', 'electrical stability', 'emulsion stability'] },
  { key: 'owr', label: 'Oil/Water Ratio', synonyms: ['owr', 'o/w', 'oil water ratio', 'o w ratio'] },
  { key: 'calcium', label: 'Calcium', type: 'range', quantity: 'concentration_ion', synonyms: ['calcium', 'ca', 'ca++'] },
  { key: 'chloride', label: 'Chloride', type: 'range', quantity: 'concentration_ion', synonyms: ['chloride', 'chlorides', 'cl', 'cl-'] },
  { key: 'total_solids', label: 'Total Solids', type: 'range', single: 'max', quantity: 'percent', synonyms: ['solids', 'total solids', 'solids content'] },
  { key: 'recommended_treatments', label: 'Recommended Chemical Treatments', synonyms: ['treatments', 'recommended treatments', 'chemical treatment'] },
  { key: 'contingency_treatments', label: 'Contingency Treatments', synonyms: ['contingency', 'contingency treatment'] },
  { key: 'operational_guidelines', label: 'Operational Guidelines', synonyms: ['guidelines', 'operational guidelines', 'remarks', 'notes'] },
  { key: 'tvd_m', label: 'TVD', type: 'number', quantity: 'depth', synonyms: ['tvd', 'true vertical depth'] },
  { key: 'max_inc_deg', label: 'Max Inclination', type: 'number', min: 0, max: 180, synonyms: ['max inc', 'max inclination', 'maximum inclination'] },
  { key: 'casing_size', label: 'Casing Size', synonyms: ['casing', 'casing size'] },
  { key: 'fv', label: 'Funnel Viscosity', type: 'range', quantity: 'funnel_viscosity', synonyms: ['fv', 'funnel viscosity', 'marsh funnel'] },
  { key: 'mbt', label: 'MBT', type: 'range', single: 'max', quantity: 'concentration', synonyms: ['mbt', 'methylene blue'] },
  { key: 'ph', label: 'pH', type: 'range', synonyms: ['ph'] },
  { key: 'lgs', label: 'LGS', type: 'range', single: 'max', quantity: 'percent', synonyms: ['lgs', 'low gravity solids'] },
  { key: 'wps', label: 'Water Phase Salinity', type: 'range', single: 'min', quantity: 'concentration_ion', synonyms: ['wps', 'water phase salinity'] },
  { key: 'excess_lime', label: 'Excess Lime', type: 'range', single: 'min', quantity: 'concentration', synonyms: ['excess lime', 'ex lime', 'ex. lime'] },
  { key: 'kcl', label: 'KCl', type: 'range', quantity: 'percent', synonyms: ['kcl', 'kcl %', 'potassium chloride'] },
  { key: 'potential_risks', label: 'Potential Risks', synonyms: ['risks', 'hazards', 'potential risk', 'potential risks'] },
  { key: 'mitigations', label: 'Mitigations', synonyms: ['mitigations', 'recommended mitigations'] },
];

function flatten(r) {
  const g = (k) => (r[k] && typeof r[k] === 'object' ? r[k] : { min: null, max: null });
  return {
    hole_section: r.hole_section, mud_system: r.mud_system, start_md_m: r.start_md_m, end_md_m: r.end_md_m,
    mw_min_kgm3: r.mw_min, mw_max_kgm3: r.mw_max, pv_min_mpas: g('pv').min, pv_max_mpas: g('pv').max,
    yp_min_pa: g('yp').min, yp_max_pa: g('yp').max, gel10s_min_pa: g('gel10s').min, gel10s_max_pa: g('gel10s').max,
    gel10m_min_pa: g('gel10m').min, gel10m_max_pa: g('gel10m').max, api_fl_max_ml: g('api_fl').max, hthp_fl_max_ml: g('hthp_fl').max,
    es_min_v: g('es').min, owr: r.owr, calcium_min_mgl: g('calcium').min, calcium_max_mgl: g('calcium').max,
    chloride_min_mgl: g('chloride').min, chloride_max_mgl: g('chloride').max, total_solids_max_pct: g('total_solids').max,
    recommended_treatments: r.recommended_treatments, contingency_treatments: r.contingency_treatments, operational_guidelines: r.operational_guidelines,
    tvd_m: r.tvd_m, max_inc_deg: r.max_inc_deg, casing_size: r.casing_size, fv_min_sqt: g('fv').min, fv_max_sqt: g('fv').max,
    mbt_min_kgm3: g('mbt').min, mbt_max_kgm3: g('mbt').max, ph_min: g('ph').min, ph_max: g('ph').max, lgs_max_pct: g('lgs').max,
    wps_min_mgl: g('wps').min, wps_max_mgl: g('wps').max, excess_lime_min_kgm3: g('excess_lime').min, excess_lime_max_kgm3: g('excess_lime').max,
    kcl_min_pct: g('kcl').min, kcl_max_pct: g('kcl').max, potential_risks: r.potential_risks, mitigations: r.mitigations,
  };
}

// Treatments are kept as rows (one per instruction), split on new lines or semicolons.
function writeTreatments(db, programmeId) {
  for (const iv of db._all('SELECT id, recommended_treatments, contingency_treatments FROM mud_programme_intervals WHERE programme_id = ?', [programmeId])) {
    db._run('DELETE FROM mud_programme_treatments WHERE interval_id = ?', [iv.id]);
    for (const [kind, text] of [['Recommended', iv.recommended_treatments], ['Contingency', iv.contingency_treatments]]) {
      // One instruction per line; text typed on one line may separate them with semicolons.
      const t = String(text || '');
      t.split(t.includes('\n') ? /\r?\n/ : /;/).map((x) => x.trim()).filter(Boolean).forEach((d, i) => {
        db._run('INSERT INTO mud_programme_treatments(interval_id, kind, description, sort) VALUES (?,?,?,?)', [iv.id, kind, d, i]);
      });
    }
  }
}

const rev = revisioned({
  module: 'mudprog', table: 'mud_programmes', childTable: 'mud_programme_intervals', fk: 'programme_id', cols: COLS,
  order: 'sort, start_md_m', label: 'mud programme',
  prepareRows(rows) {
    rows.forEach((r) => {
      if (isBlank(r.hole_section)) throw new Error('Every interval needs a hole section.');
      if (isNum(r.mw_min_kgm3) && isNum(r.mw_max_kgm3) && Number(r.mw_min_kgm3) > Number(r.mw_max_kgm3)) throw new Error(`${r.hole_section}: mud weight minimum is above maximum.`);
    });
    return rows;
  },
  afterSave(id) { writeTreatments(this, id); },
});

const methods = {
  listMudProgrammeRevisions(wellId) { return rev.list.call(this, wellId); },
  getMudProgramme(id) { return this._withTreatments(rev.get.call(this, id)); },
  currentMudProgramme(wellId) { return this._withTreatments(rev.current.call(this, wellId)); },
  _withTreatments(p) {
    if (!p) return p;
    for (const r of p.rows) {
      for (const k of ['products_json', 'details_json']) { try { r[k.replace('_json', '')] = r[k] ? JSON.parse(r[k]) : null; } catch (e) { r[k.replace('_json', '')] = null; } }
    }
    for (const r of p.rows) r.treatments = this._all('SELECT kind, description FROM mud_programme_treatments WHERE interval_id = ? ORDER BY kind DESC, sort', [r.id]);
    return p;
  },
  createMudProgrammeRevision(wellId, opts = {}) { return rev.create.call(this, wellId, opts); },
  saveMudProgrammeIntervals(id, rows, header) { return rev.saveRows.call(this, id, rows, header); },
  editApprovedMudProgramme(id, rows, header) { return rev.editApproved.call(this, id, rows, header); },
  approveMudProgramme(id) { return rev.approve.call(this, id); },
  deleteMudProgrammeDraft(id) { return rev.deleteDraft.call(this, id); },

  // Side-by-side PDDP vs approved mud programme, matched by depth overlap (or section name).
  compareProgrammes(wellId) {
    const pd = this.currentProgramme(wellId);
    const mp = rev.current.call(this, wellId);
    if (!pd || !mp) return { available: false, pddp: pd ? pd.revision_no : null, mudprog: mp ? mp.revision_no : null, rows: [] };
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const rows = pd.rows.map((s) => {
      const match = mp.rows.find((m) => isNum(m.start_md_m) && isNum(m.end_md_m) && isNum(s.start_md_m) && isNum(s.td_md_m)
        && Number(m.start_md_m) < Number(s.td_md_m) && Number(m.end_md_m) > Number(s.start_md_m))
        || mp.rows.find((m) => norm(m.hole_section) && (norm(m.hole_section).includes(norm(s.hole_section)) || norm(s.hole_section).includes(norm(m.hole_section))));
      const flags = [];
      if (!match) flags.push('No matching interval in the approved mud programme');
      else {
        if (s.mud_system && match.mud_system && norm(s.mud_system) !== norm(match.mud_system)) flags.push('Mud system differs');
        if (isNum(s.mud_weight_kgm3) && isNum(match.mw_min_kgm3) && Number(s.mud_weight_kgm3) < Number(match.mw_min_kgm3) - 0.5) flags.push('PDDP mud weight is below the approved minimum');
        if (isNum(s.mud_weight_kgm3) && isNum(match.mw_max_kgm3) && Number(s.mud_weight_kgm3) > Number(match.mw_max_kgm3) + 0.5) flags.push('PDDP mud weight is above the approved maximum');
      }
      return { pddp: s, mudprog: match || null, flags };
    });
    return { available: true, pddp: { id: pd.id, revision_no: pd.revision_no, status: pd.status }, mudprog: { id: mp.id, revision_no: mp.revision_no, status: mp.status }, rows };
  },
};

const importSpecs = {
  mudprog: {
    title: 'Approved Mud Programme',
    sheetName: 'Mud Programme',
    // PDF or Excel mud programmes laid out per hole interval ("12¼" Hole Interval - OBM 95/5").
    extract: (doc) => require('../services/extract').mudprogForImport(doc),
    fields: FIELDS,
    keyFields: ['hole_section', 'mud_system'],
    recordLabel: 'Interval',
    wellScoped: true,
    examples: [
      { hole_section: '17-1/2"', mud_system: 'Spud mud', start_md_m: 0, end_md_m: 1500, mw_min: 8.8, mw_max: 9.4, pv: '8-15', yp: '15-25', gel10s: '5-10', api_fl: 'N/C', total_solids: '<8', recommended_treatments: 'Pre-hydrate bentonite 25 ppb; Lime for pH 9.5-10' },
      { hole_section: '12-1/4"', mud_system: 'OBM', start_md_m: 1500, end_md_m: 6200, mw_min: 11.0, mw_max: 11.8, pv: '18-28', yp: '12-20', gel10s: '6-10', gel10m: '10-18', hthp_fl: '<4', es: '>500', owr: '80/20', calcium: '', chloride: '', total_solids: '<18', recommended_treatments: 'Maintain excess lime 3-5 ppb', contingency_treatments: 'LCM pill 30-50 ppb for seepage losses', operational_guidelines: 'Run 4 shakers with API 170 screens' },
    ],
    validate(records, ctx) {
      for (const r of records) {
        if (isNum(r.mw_min) && isNum(r.mw_max) && r.mw_min > r.mw_max) r._errors.push({ type: 'range', message: 'Mud weight minimum is above maximum' });
      }
      const ok = records.filter((r) => !r._errors.length && isNum(r.start_md_m));
      for (const i of checkIntervals(ok, { top: 'start_md_m', base: 'end_md_m', label: 'Interval', name: (r) => `${r.hole_section} (row ${r._row})`, depth: this._fmtDepth(ctx && ctx.wellId) })) {
        if (ok[i.index]) (i.severity === 'error' ? ok[i.index]._errors : ok[i.index]._warnings).push({ type: 'depth', message: i.message });
      }
      return [];
    },
    commit(rows, ctx) {
      const id = rev.create.call(this, ctx.wellId, { title: ctx.file, source: 'imported', importBatchId: ctx.batchId, fileId: ctx.fileId });
      // Tables read from a programme document (products, volumes, lithology, screens, costs...) for each interval.
      const extra = (ctx.sheet && ctx.sheet.intervalDetails) || {};
      rows.forEach((rec, i) => {
        const r = flatten(rec);
        const x = extra[rec._index];
        if (x) { r.products_json = x.products ? JSON.stringify(x.products) : null; r.details_json = JSON.stringify(x.details); }
        this._run(`INSERT INTO mud_programme_intervals(programme_id, ${COLS.join(',')}) VALUES (?, ${COLS.map(() => '?').join(',')})`,
          [id, ...COLS.map((c) => (c === 'sort' ? i : c === 'source' ? 'imported' : r[c] ?? null))]);
      });
      writeTreatments(this, id);
      return { imported: rows.length, target_table: 'mud_programmes', target_id: id, undo: { programme_id: id } };
    },
    undo(u) {
      const h = this._get('SELECT status FROM mud_programmes WHERE id = ?', [u.programme_id]);
      if (h && h.status !== 'Draft') throw new Error('This mud programme has been approved, so its import cannot be undone.');
      this._run('DELETE FROM mud_programmes WHERE id = ?', [u.programme_id]);
    },
  },
};

const perms = {
  listMudProgrammeRevisions: 'read', getMudProgramme: 'read', currentMudProgramme: 'read', createMudProgrammeRevision: 'edit',
  saveMudProgrammeIntervals: 'edit', editApprovedMudProgramme: 'edit', approveMudProgramme: 'approve', deleteMudProgrammeDraft: 'edit', compareProgrammes: 'read',
};

module.exports = { methods, perms, importSpecs, COLS };
