'use strict';
// PDDP / two-phase drilling programme: revisioned hole sections, import, depth checks, schematic data.
const { revisioned, isBlank } = require('./core');
const { checkIntervals, isNum } = require('./rules');
const engine = require('../services/importer');
const Units = require('../services/units');
const extract = require('../services/extract');

const COLS = ['phase_no', 'hole_section', 'hole_size_mm', 'start_md_m', 'td_md_m', 'casing_size_mm', 'mud_system', 'mud_weight_kgm3',
  'flow_rate_m3min', 'rop_mh', 'rheology', 'operational_params', 'formations', 'remarks', 'source', 'sort'];

const FIELDS = [
  { key: 'phase_no', label: 'Phase Number', type: 'integer', synonyms: ['phase', 'phase no', 'phase #', 'section no'] },
  { key: 'hole_section', label: 'Hole Section', required: true, synonyms: ['section', 'hole section', 'section name', 'interval'] },
  { key: 'hole_size_mm', label: 'Hole Size', type: 'number', quantity: 'hole_size', synonyms: ['hole size', 'bit size', 'hole dia', 'hole diameter'] },
  { key: 'start_md_m', label: 'Planned Section Start Depth', type: 'number', quantity: 'depth', required: true, min: 0, synonyms: ['start depth', 'from', 'top', 'section start', 'from depth', 'start md'] },
  { key: 'td_md_m', label: 'Planned Section TD', type: 'number', quantity: 'depth', required: true, min: 0, synonyms: ['section td', 'td', 'to', 'bottom', 'to depth', 'end depth', 'casing point', 'end md'] },
  { key: 'casing_size_mm', label: 'Planned Casing Size', type: 'number', quantity: 'hole_size', synonyms: ['casing', 'casing size', 'csg size', 'casing od'] },
  { key: 'mud_system', label: 'Planned Mud System', synonyms: ['mud system', 'mud type', 'fluid system', 'drilling fluid'] },
  { key: 'mud_weight_kgm3', label: 'Planned Mud Weight', type: 'number', quantity: 'mud_weight', synonyms: ['mud weight', 'mw', 'density', 'planned mw'] },
  { key: 'flow_rate_m3min', label: 'Planned Flow Rate', type: 'number', quantity: 'flow_rate', synonyms: ['flow rate', 'flow', 'pump rate', 'gpm'] },
  { key: 'rop_mh', label: 'Planned ROP', type: 'number', quantity: 'rop', synonyms: ['rop', 'rate of penetration'] },
  { key: 'rheology', label: 'Planned Rheology', synonyms: ['rheology', 'pv yp', 'rheological properties'] },
  { key: 'operational_params', label: 'Planned Operational Parameters', synonyms: ['operational parameters', 'parameters', 'wob rpm', 'drilling parameters'] },
  { key: 'formations', label: 'Formations', synonyms: ['formation', 'formations', 'geology', 'lithology'] },
  { key: 'remarks', label: 'Planned Remarks', synonyms: ['remarks', 'comments', 'notes'] },
];

// Fields recognised on a formation-tops sheet inside the PDDP workbook (for "extract from PDDP").
const FORMATION_FIELDS = [
  { key: 'name', label: 'Formation', required: true, synonyms: ['formation', 'formation name', 'name'] },
  { key: 'top_md_m', label: 'Top', type: 'number', quantity: 'depth', required: true, synonyms: ['top', 'formation top', 'top md', 'top depth'] },
  { key: 'base_md_m', label: 'Base', type: 'number', quantity: 'depth', synonyms: ['base', 'bottom', 'base md', 'formation base'] },
  { key: 'lithology_text', label: 'Lithology', synonyms: ['lithology', 'litho', 'rock type'] },
];

// Hole size from a section label such as 12-1/4" or 8½".
function sizeFromLabel(label) {
  const t = String(label || '');
  const m = t.match(/(\d+(?:[\s-]+\d+\/\d+)?|\d+[½¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?)\s*(?:"|”|in\b|inch)/i);
  return m ? engine.parseNumber(m[1]) : null;
}

const rev = revisioned({
  module: 'pddp', table: 'drilling_programmes', childTable: 'drilling_programme_sections', fk: 'programme_id', cols: COLS,
  order: 'sort, start_md_m', label: 'drilling programme',
  prepareRows(rows, h) {
    const out = rows.map((r) => ({ ...r }));
    const issues = checkIntervals(out, { top: 'start_md_m', base: 'td_md_m', label: 'Section', name: (r, i) => r.hole_section || `row ${i + 1}`, depth: this._fmtDepth(h.well_id) });
    const errs = issues.filter((x) => x.severity === 'error');
    if (errs.length) throw new Error(errs.map((e) => e.message).join(' '));
    out.forEach((r) => { if (isBlank(r.hole_section)) throw new Error('Every section needs a hole section name.'); });
    return out.sort((a, b) => Number(a.start_md_m) - Number(b.start_md_m));
  },
  // A correction to the approved programme also reaches the hole sections the daily reports use (copied from the
  // programme the first time): a value there that was blank, or still the programme's old value, takes the new one.
  // Values typed on the reports themselves are kept.
  afterEditApproved(h, before, id) {
    const { inchLabel } = require('../stage2/wellpath');
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const toLegacy = (m) => (m === null || m === undefined || m === '' ? null : legacyFt ? Number(m) / 0.3048 : Number(m));
    const after = new Map(this._all('SELECT * FROM drilling_programme_sections WHERE programme_id = ?', [id]).map((r) => [r.id, r]));
    const blankOr = (cur, old) => cur === null || cur === undefined || String(cur).trim() === ''
      || (old !== null && old !== undefined && (String(cur).trim().toLowerCase() === String(old).trim().toLowerCase()
        || (!Number.isNaN(Number(cur)) && !Number.isNaN(Number(old)) && Math.abs(Number(cur) - Number(old)) < 1e-6 * Math.max(1, Math.abs(Number(old))))));
    for (const old of before) {
      const nw = after.get(old.id);
      if (!nw) continue;
      const oldName = String(old.hole_section || inchLabel(old.hole_size_mm) || '').trim();
      const newName = String(nw.hole_section || inchLabel(nw.hole_size_mm) || '').trim();
      const sec = oldName && this._get('SELECT * FROM sections WHERE well_id = ? AND lower(trim(hole_size)) = lower(?)', [h.well_id, oldName]);
      if (!sec) continue;
      const set = {};
      if (newName && newName !== oldName && !this._scalar('SELECT COUNT(*) FROM sections WHERE well_id = ? AND id <> ? AND lower(trim(hole_size)) = lower(?)', [h.well_id, sec.id, newName])) set.hole_size = newName;
      if (blankOr(sec.casing_size, inchLabel(old.casing_size_mm)) && inchLabel(nw.casing_size_mm)) set.casing_size = inchLabel(nw.casing_size_mm);
      if (blankOr(sec.mud_system, old.mud_system) && nw.mud_system) set.mud_system = nw.mud_system;
      if (blankOr(sec.start_depth, toLegacy(old.start_md_m)) && toLegacy(nw.start_md_m) !== null) set.start_depth = toLegacy(nw.start_md_m);
      if (blankOr(sec.end_depth, toLegacy(old.td_md_m)) && toLegacy(nw.td_md_m) !== null) set.end_depth = toLegacy(nw.td_md_m);
      const ks = Object.keys(set).filter((k) => String(set[k]) !== String(sec[k] ?? ''));
      if (ks.length) this._run(`UPDATE sections SET ${ks.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...ks.map((k) => set[k]), sec.id]);
    }
  },
});

const methods = {
  listProgrammeRevisions(wellId) { return rev.list.call(this, wellId); },
  getProgramme(id) { const p = rev.get.call(this, id); if (p) p.issues = this._programmeIssues(p.rows, p.well_id); return p; },
  currentProgramme(wellId) { const p = rev.current.call(this, wellId); if (p) p.issues = this._programmeIssues(p.rows, wellId); return p; },
  createProgrammeRevision(wellId, opts = {}) { return rev.create.call(this, wellId, opts); },
  saveProgrammeSections(id, rows, header) { return rev.saveRows.call(this, id, rows, header); },
  editApprovedProgramme(id, rows, header) { return rev.editApproved.call(this, id, rows, header); },
  approveProgramme(id) { return rev.approve.call(this, id); },
  deleteProgrammeDraft(id) { return rev.deleteDraft.call(this, id); },
  _programmeIssues(rows, wellId) {
    const issues = checkIntervals(rows, { top: 'start_md_m', base: 'td_md_m', label: 'Section', name: (r, i) => r.hole_section || `row ${i + 1}`, depth: this._fmtDepth(wellId) });
    rows.forEach((r) => {
      if (!isNum(r.hole_size_mm)) issues.push({ severity: 'error', message: `${r.hole_section}: hole size is missing.` });
      if (isNum(r.casing_size_mm) && isNum(r.hole_size_mm) && Number(r.casing_size_mm) >= Number(r.hole_size_mm)) {
        issues.push({ severity: 'warning', message: `${r.hole_section}: casing size is not smaller than the hole size.` });
      }
    });
    return issues;
  },
  // Data for the programme schematic: sections, casing points, mud systems and formations (where available).
  programmeSchematic(wellId, programmeId = null) {
    const p = programmeId ? rev.get.call(this, programmeId) : rev.current.call(this, wellId);
    if (!p) return null;
    const fs = this._currentRevision('formation_sets', wellId);
    const formations = fs ? this._all('SELECT f.name, f.top_md_m, f.base_md_m, l.color, l.pattern, COALESCE(l.name, f.lithology_text) AS lithology FROM formations f LEFT JOIN lithologies l ON l.id = f.lithology_id WHERE f.set_id = ? ORDER BY f.top_md_m', [fs.id]) : [];
    return { programme: { id: p.id, revision_no: p.revision_no, status: p.status }, sections: p.rows, formations, planned_td_m: this._scalar('SELECT planned_td_m FROM wells WHERE id = ?', [wellId]) };
  },
};

const importSpecs = {
  pddp: {
    title: 'PDDP / Two-Phase Drilling Programme',
    sheetName: 'Drilling Programme',
    fields: FIELDS,
    // PDF or Excel PDDP documents: hole sections from the casing programme / hole-size table and formation tops.
    extract: (doc) => extract.pddpForImport(doc),
    keyFields: ['hole_section', 'start_md_m'],
    recordLabel: 'Section',
    wellScoped: true,
    examples: [
      { phase_no: 1, hole_section: '17-1/2" Surface', hole_size_mm: 17.5, start_md_m: 0, td_md_m: 1500, casing_size_mm: 13.375, mud_system: 'Spud mud / WBM', mud_weight_kgm3: 9.2, flow_rate_m3min: 900, rop_mh: 80, formations: 'Dibdibba; Lower Fars' },
      { phase_no: 2, hole_section: '12-1/4" Intermediate', hole_size_mm: 12.25, start_md_m: 1500, td_md_m: 6200, casing_size_mm: 9.625, mud_system: 'OBM', mud_weight_kgm3: 11.5, flow_rate_m3min: 750, rop_mh: 45, formations: 'Ghar; Dammam; Rus; Radhuma' },
      { phase_no: 2, hole_section: '8-1/2" Production', hole_size_mm: 8.5, start_md_m: 6200, td_md_m: 9800, casing_size_mm: 7, mud_system: 'OBM', mud_weight_kgm3: 12.8, flow_rate_m3min: 450, rop_mh: 25, formations: 'Mauddud; Burgan' },
    ],
    validate(records, ctx) {
      for (const r of records) {
        if (r.hole_size_mm === null && r.hole_section) {
          const s = sizeFromLabel(r.hole_section);
          // The size in the name is the casing's ("existing 18-5/8\" casing"), not the hole's.
          const isCasing = s && r.casing_size_mm !== null && r.casing_size_mm !== undefined && Math.abs(Units.toCanonical(s, 'hole_size', 'in') - r.casing_size_mm) < 0.01;
          if (s && !isCasing) { r.hole_size_mm = Units.toCanonical(s, 'hole_size', 'in'); r._warnings.push({ message: `Hole size ${s}" taken from the hole section name` }); }
        }
      }
      const ok = records.filter((r) => !r._errors.length);
      for (const i of checkIntervals(ok, { top: 'start_md_m', base: 'td_md_m', label: 'Section', name: (r) => `${r.hole_section} (row ${r._row})`, depth: this._fmtDepth(ctx && ctx.wellId) })) {
        const target = ok[i.index];
        if (!target) continue;
        if (i.severity === 'error') target._errors.push({ type: 'depth', message: i.message });
        else target._warnings.push({ message: i.message });
      }
      return [];
    },
    commit(rows, ctx) {
      const extracted = (ctx.sheet && ctx.sheet.formations) || (ctx.sheets ? findFormationSheet(ctx.sheets.filter((x) => !x.extracted), this.wellUnits(ctx.wellId).units) : null);
      const id = rev.create.call(this, ctx.wellId, { title: ctx.file, source: 'imported', importBatchId: ctx.batchId, fileId: ctx.fileId, extra: { extracted_formations: extracted ? JSON.stringify(extracted) : null } });
      const prepared = rows.map((r) => ({ ...r, source: 'imported' })).sort((a, b) => a.start_md_m - b.start_md_m);
      prepared.forEach((r, i) => {
        this._run(`INSERT INTO drilling_programme_sections(programme_id, ${COLS.join(',')}) VALUES (?, ${COLS.map(() => '?').join(',')})`, [id, ...COLS.map((c) => (c === 'sort' ? i : r[c] ?? null))]);
      });
      return { imported: rows.length, target_table: 'drilling_programmes', target_id: id, undo: { programme_id: id } };
    },
    undo(u) {
      const h = this._get('SELECT status FROM drilling_programmes WHERE id = ?', [u.programme_id]);
      if (h && h.status !== 'Draft') throw new Error('This programme revision has been approved, so its import cannot be undone. Create a new revision instead.');
      this._run('DELETE FROM drilling_programmes WHERE id = ?', [u.programme_id]);
    },
  },
};

// Looks through the other sheets of a PDDP workbook for a formation tops table.
function findFormationSheet(sheets, displayUnits) {
  for (const sh of sheets) {
    const hr = engine.detectHeaderRow(sh.rows, FORMATION_FIELDS);
    const headers = (sh.rows[hr] || []).map((h) => (h === null ? '' : String(h)));
    const mapping = engine.autoMap(headers, FORMATION_FIELDS);
    if (mapping.name === null || mapping.top_md_m === null) continue;
    // A drilling-programme table also has a "top" column; require the name column to be called formation.
    if (!/formation/i.test(headers[mapping.name])) continue;
    const units = engine.autoUnits(headers, mapping, FORMATION_FIELDS, displayUnits);
    const recs = engine.buildRecords({ rows: sh.rows, headerRow: hr, mapping, units, fields: FORMATION_FIELDS }).filter((r) => !r._errors.length);
    if (recs.length) return { sheet: sh.name, rows: recs.map((r) => ({ name: r.name, top_md_m: r.top_md_m, base_md_m: r.base_md_m, lithology_text: r.lithology_text })) };
  }
  return null;
}

const perms = {
  listProgrammeRevisions: 'read', getProgramme: 'read', currentProgramme: 'read', createProgrammeRevision: 'edit',
  saveProgrammeSections: 'edit', editApprovedProgramme: 'edit', approveProgramme: 'approve', deleteProgrammeDraft: 'edit', programmeSchematic: 'read',
};

module.exports = { methods, perms, importSpecs, sizeFromLabel, COLS };
