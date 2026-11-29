'use strict';
// Formation and lithology configuration: extract from the PDDP, import from Excel, or enter manually.
const { revisioned, isBlank } = require('./core');
const { checkIntervals, isNum } = require('./rules');

const COLS = ['formation_code', 'name', 'top_md_m', 'base_md_m', 'thickness_m', 'lithology_id', 'lithology_text', 'description', 'challenges', 'expected_mud_system', 'remarks', 'source', 'sort'];

const FIELDS = [
  { key: 'formation_code', label: 'Formation ID', synonyms: ['formation id', 'id', 'code'] },
  { key: 'name', label: 'Formation Name', required: true, synonyms: ['formation', 'name', 'formation name'] },
  { key: 'top_md_m', label: 'Formation Top', type: 'number', quantity: 'depth', required: true, min: 0, synonyms: ['top', 'top md', 'formation top', 'top depth'] },
  { key: 'base_md_m', label: 'Formation Base', type: 'number', quantity: 'depth', min: 0, synonyms: ['base', 'bottom', 'base md', 'formation base'] },
  { key: 'lithology_text', label: 'Lithology', synonyms: ['lithology', 'litho', 'rock type', 'rock'] },
  { key: 'description', label: 'Geological Description', synonyms: ['description', 'geology', 'geological description'] },
  { key: 'challenges', label: 'Expected Drilling Challenges', synonyms: ['challenges', 'hazards', 'drilling challenges', 'drilling hazards', 'problems'] },
  { key: 'expected_mud_system', label: 'Expected Mud System', synonyms: ['mud system', 'mud', 'fluid'] },
  { key: 'remarks', label: 'Operational Remarks', synonyms: ['remarks', 'comments', 'notes'] },
];

// Sorts by top, fills a missing base from the next top, computes thickness (MD), matches lithology names.
function normalise(db, rows) {
  const lith = db._all('SELECT id, name FROM lithologies');
  const out = rows.map((r) => ({ ...r })).sort((a, b) => Number(a.top_md_m) - Number(b.top_md_m));
  out.forEach((r, i) => {
    if (isBlank(r.name)) throw new Error('Every formation needs a name.');
    if (!isNum(r.top_md_m)) throw new Error(`${r.name}: formation top is missing.`);
    if (!isNum(r.base_md_m) && out[i + 1] && isNum(out[i + 1].top_md_m)) { r.base_md_m = Number(out[i + 1].top_md_m); r._base_from_next = true; }
    r.thickness_m = isNum(r.base_md_m) ? Number(r.base_md_m) - Number(r.top_md_m) : null;
    if (isBlank(r.lithology_id) && !isBlank(r.lithology_text)) {
      const t = String(r.lithology_text).toLowerCase();
      const hit = lith.find((l) => t.startsWith(l.name.toLowerCase())) || lith.find((l) => t.includes(l.name.toLowerCase()));
      r.lithology_id = hit ? hit.id : null;
    }
    if (!isBlank(r.lithology_id) && isBlank(r.lithology_text)) r.lithology_text = (lith.find((l) => l.id === Number(r.lithology_id)) || {}).name || null;
  });
  return out;
}

const rev = revisioned({
  module: 'formations', table: 'formation_sets', childTable: 'formations', fk: 'set_id', cols: COLS, order: 'top_md_m, sort', label: 'formation set',
  prepareRows(rows, h) {
    const out = normalise(this, rows);
    const errs = checkIntervals(out, { top: 'top_md_m', base: 'base_md_m', label: 'Formation', name: (r) => r.name, depth: this._fmtDepth(h.well_id) }).filter((x) => x.severity === 'error');
    if (errs.length) throw new Error(errs.map((e) => e.message).join(' '));
    return out;
  },
});

const methods = {
  listLithologies() { return this._all('SELECT * FROM lithologies ORDER BY name'); },
  saveLithology({ id, name, color, pattern }) {
    if (isBlank(name)) throw new Error('Lithology name is required.');
    return this._tx(() => {
      if (id) this._run('UPDATE lithologies SET name = ?, color = ?, pattern = ? WHERE id = ?', [name, color || '#cccccc', pattern || 'solid', id]);
      else id = this._run('INSERT INTO lithologies(name, color, pattern) VALUES (?,?,?)', [name, color || '#cccccc', pattern || 'solid']);
      this._audit({ module: 'formations', action: 'save-lithology', entity: 'lithologies', entity_id: id, details: { name, color, pattern } });
      return id;
    });
  },
  listFormationRevisions(wellId) { return rev.list.call(this, wellId); },
  getFormationSet(id) { return this._formationOut(rev.get.call(this, id)); },
  currentFormationSet(wellId) { return this._formationOut(rev.current.call(this, wellId)); },
  _formationOut(s) {
    if (!s) return s;
    const lith = Object.fromEntries(this.listLithologies().map((l) => [l.id, l]));
    s.rows.forEach((r) => { const l = lith[r.lithology_id]; r.color = l ? l.color : '#cccccc'; r.pattern = l ? l.pattern : 'solid'; });
    s.issues = checkIntervals(s.rows, { top: 'top_md_m', base: 'base_md_m', label: 'Formation', name: (r) => r.name, depth: this._fmtDepth(s.well_id) });
    return s;
  },
  createFormationRevision(wellId, opts = {}) { return rev.create.call(this, wellId, opts); },
  saveFormations(id, rows, header) { return rev.saveRows.call(this, id, rows, header); },
  approveFormations(id) { return rev.approve.call(this, id); },
  deleteFormationDraft(id) { return rev.deleteDraft.call(this, id); },

  // OPTION 1: candidate formations from the imported PDDP: a formation-tops sheet in the workbook when there is one,
  // otherwise the formation names listed against each hole section (depths then come from the section and are flagged).
  extractFormationsFromPddp(wellId) {
    const p = this.currentProgramme(wellId);
    if (!p) throw new Error('Import the drilling programme (PDDP) first.');
    const h = this._get('SELECT extracted_formations FROM drilling_programmes WHERE id = ?', [p.id]);
    if (h && h.extracted_formations) {
      const ex = JSON.parse(h.extracted_formations);
      return { source: ex.source || `Formation tops sheet "${ex.sheet}" in the PDDP workbook`, programme_revision: p.revision_no, approximate: false, rows: ex.rows.map((r) => ({ ...r, source: 'extracted' })) };
    }
    const rows = [];
    for (const s of p.rows) {
      const names = String(s.formations || '').split(/\r?\n|;|,|\//).map((x) => x.trim()).filter(Boolean);
      if (!names.length) continue;
      if (names.length === 1) rows.push({ name: names[0], top_md_m: s.start_md_m, base_md_m: s.td_md_m, expected_mud_system: s.mud_system, source: 'extracted', remarks: `Depths taken from section ${s.hole_section}; confirm against the geological prognosis.` });
      else {
        names.forEach((n, i) => rows.push({ name: n, top_md_m: i === 0 ? s.start_md_m : null, base_md_m: null, expected_mud_system: s.mud_system, source: 'extracted', remarks: `Listed in section ${s.hole_section}; enter its top depth.` }));
      }
    }
    if (!rows.length) throw new Error('The drilling programme does not list any formations. Import formation tops from Excel or add them manually.');
    return { source: `Formations listed per hole section in PDDP revision ${p.revision_no}`, programme_revision: p.revision_no, approximate: true, rows };
  },
};

const importSpecs = {
  formations: {
    title: 'Formation and Lithology',
    sheetName: 'Formations',
    fields: FIELDS,
    extract: (doc) => require('../services/extract').formationsForImport(doc),
    keyFields: ['name', 'top_md_m'],
    recordLabel: 'Formation',
    wellScoped: true,
    examples: [
      { formation_code: 'F01', name: 'Dibdibba', top_md_m: 0, base_md_m: 650, lithology_text: 'Sandstone', challenges: 'Unconsolidated sands, losses' },
      { formation_code: 'F02', name: 'Lower Fars', top_md_m: 650, base_md_m: 1400, lithology_text: 'Shale', challenges: 'Reactive clays' },
      { formation_code: 'F03', name: 'Rus', top_md_m: 2900, base_md_m: 3350, lithology_text: 'Anhydrite', challenges: 'Total losses possible' },
    ],
    validate(records, ctx) {
      const ok = records.filter((r) => !r._errors.length).sort((a, b) => a.top_md_m - b.top_md_m);
      for (const i of checkIntervals(ok, { top: 'top_md_m', base: 'base_md_m', label: 'Formation', name: (r) => `${r.name} (row ${r._row})`, depth: this._fmtDepth(ctx && ctx.wellId) })) {
        if (ok[i.index]) (i.severity === 'error' ? ok[i.index]._errors : ok[i.index]._warnings).push({ type: 'depth', message: i.message });
      }
      return [];
    },
    commit(rows, ctx) {
      const id = rev.create.call(this, ctx.wellId, { title: ctx.file, source: 'imported', importBatchId: ctx.batchId, fileId: ctx.fileId });
      normalise(this, rows.map((r) => ({ ...r, source: 'imported' }))).forEach((r, i) => {
        this._run(`INSERT INTO formations(set_id, ${COLS.join(',')}) VALUES (?, ${COLS.map(() => '?').join(',')})`, [id, ...COLS.map((c) => (c === 'sort' ? i : r[c] ?? null))]);
      });
      return { imported: rows.length, target_table: 'formation_sets', target_id: id, undo: { set_id: id } };
    },
    undo(u) {
      const h = this._get('SELECT status FROM formation_sets WHERE id = ?', [u.set_id]);
      if (h && h.status !== 'Draft') throw new Error('This formation revision has been approved, so its import cannot be undone.');
      this._run('DELETE FROM formation_sets WHERE id = ?', [u.set_id]);
    },
  },
};

const perms = {
  listLithologies: 'read', saveLithology: 'edit', listFormationRevisions: 'read', getFormationSet: 'read', currentFormationSet: 'read',
  createFormationRevision: 'edit', saveFormations: 'edit', approveFormations: 'approve', deleteFormationDraft: 'approve', extractFormationsFromPddp: 'read',
};

module.exports = { methods, perms, importSpecs, COLS };
