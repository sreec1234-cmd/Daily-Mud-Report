'use strict';
// OBM formulation master: formulations with revisions; imported values are never changed in place.
const { isBlank, num, str } = require('./core');

const REV_COLS = ['mud_system', 'base_oil', 'owr', 'emulsifier', 'wetting_agent', 'lime', 'organophilic_clay', 'rheology_modifier',
  'fluid_loss_additive', 'brine_type', 'weighting_material', 'mud_weight_kgm3', 'reference_formulation', 'temp_min_c', 'temp_max_c', 'remarks',
  'fluid_class', 'contract_type', 'unit_size', 'unit_price', 'currency'];
const NUM_COLS = ['mud_weight_kgm3', 'temp_min_c', 'temp_max_c', 'unit_price'];

const FIELDS = [
  { key: 'formulation_code', label: 'Formulation ID', required: true, synonyms: ['formulation id', 'formulation code', 'id', 'code', 'recipe id'] },
  { key: 'name', label: 'Formulation Name', required: true, synonyms: ['formulation', 'formulation name', 'name', 'recipe'] },
  { key: 'mud_system', label: 'Mud System', synonyms: ['mud system', 'system', 'mud type'] },
  { key: 'base_oil', label: 'Base Oil', synonyms: ['base oil', 'base fluid', 'oil'] },
  { key: 'owr', label: 'Oil/Water Ratio', synonyms: ['owr', 'o/w', 'oil water ratio'] },
  { key: 'emulsifier', label: 'Emulsifier', synonyms: ['emulsifier', 'primary emulsifier'] },
  { key: 'wetting_agent', label: 'Wetting Agent', synonyms: ['wetting agent', 'secondary emulsifier', 'wetter'] },
  { key: 'lime', label: 'Lime', synonyms: ['lime', 'excess lime'] },
  { key: 'organophilic_clay', label: 'Organophilic Clay', synonyms: ['organophilic clay', 'organoclay', 'clay', 'viscosifier'] },
  { key: 'rheology_modifier', label: 'Rheology Modifier', synonyms: ['rheology modifier', 'rm'] },
  { key: 'fluid_loss_additive', label: 'Fluid Loss Additive', synonyms: ['fluid loss additive', 'fla', 'filtration control'] },
  { key: 'brine_type', label: 'Brine Type', synonyms: ['brine', 'brine type', 'internal phase', 'salt'] },
  { key: 'weighting_material', label: 'Weighting Material', synonyms: ['weighting material', 'weighting agent', 'weight material'] },
  { key: 'product', label: 'Product', synonyms: ['product', 'product name', 'additive', 'component'] },
  { key: 'concentration', label: 'Product Concentration', type: 'number', quantity: 'concentration', min: 0, synonyms: ['concentration', 'conc', 'amount', 'dosage', 'product concentration'] },
  { key: 'mud_weight_kgm3', label: 'Mud Weight', type: 'number', quantity: 'mud_weight', synonyms: ['mud weight', 'mw', 'density'] },
  { key: 'reference_formulation', label: 'Reference Formulation', synonyms: ['reference', 'reference formulation', 'based on'] },
  { key: 'temp_min_c', label: 'Temperature Range Minimum', type: 'number', quantity: 'temperature', synonyms: ['temp min', 'min temperature', 'temperature min'] },
  { key: 'temp_max_c', label: 'Temperature Range Maximum', type: 'number', quantity: 'temperature', synonyms: ['temp max', 'max temperature', 'temperature max', 'temperature range', 'bht'] },
  { key: 'remarks', label: 'Remarks', synonyms: ['remarks', 'notes', 'comments'] },
  { key: 'fluid_class', label: 'Fluid Class', synonyms: ['fluid class', 'mud class', 'whole mud'] },
  { key: 'contract_type', label: 'Contract Type', synonyms: ['contract', 'contract type'] },
  { key: 'unit_size', label: 'Unit Size', synonyms: ['unit size', 'price unit', 'per'] },
  { key: 'unit_price', label: 'Unit Price', type: 'number', min: 0, synonyms: ['unit price', 'price', 'cost', 'rate'] },
  { key: 'currency', label: 'Currency', synonyms: ['currency', 'curr', 'ccy'] },
];

const same = (a, b) => (isBlank(a) && isBlank(b)) || (num(a) !== null && num(b) !== null ? Math.abs(num(a) - num(b)) < 1e-6 : String(a ?? '').trim() === String(b ?? '').trim());

const methods = {
  listObmFormulations({ search = '' } = {}) {
    const q = `%${String(search).trim()}%`;
    return this._all(`SELECT f.*, r.id AS latest_revision_id, r.revision_no AS latest_revision, r.status AS latest_status, r.mud_weight_kgm3, r.owr, r.base_oil,
        r.fluid_class, r.contract_type, r.unit_size, r.unit_price, r.currency,
        (SELECT COUNT(*) FROM obm_formulation_revisions WHERE formulation_id = f.id) AS revisions,
        (SELECT id FROM obm_formulation_revisions WHERE formulation_id = f.id AND status = 'Approved') AS approved_revision_id
      FROM obm_formulations f
      JOIN obm_formulation_revisions r ON r.id = (SELECT id FROM obm_formulation_revisions WHERE formulation_id = f.id ORDER BY revision_no DESC LIMIT 1)
      WHERE f.deleted_at IS NULL AND (f.formulation_code LIKE ?1 OR f.name LIKE ?1 OR COALESCE(f.mud_system,'') LIKE ?1 OR COALESCE(r.base_oil,'') LIKE ?1 OR COALESCE(r.contract_type,'') LIKE ?1)
      ORDER BY f.formulation_code`, [q]);
  },
  getObmRevision(id) {
    const r = this._get(`SELECT r.*, f.formulation_code, f.name FROM obm_formulation_revisions r JOIN obm_formulations f ON f.id = r.formulation_id WHERE r.id = ?`, [id]);
    if (!r) return null;
    r.components = this._all('SELECT * FROM obm_formulation_components WHERE revision_id = ? ORDER BY sort', [id]);
    return r;
  },
  getObmFormulation(id) {
    const f = this._get('SELECT * FROM obm_formulations WHERE id = ?', [id]);
    if (!f) return null;
    f.revisions = this._all('SELECT id FROM obm_formulation_revisions WHERE formulation_id = ? ORDER BY revision_no DESC', [id]).map((r) => this.getObmRevision(r.id));
    return f;
  },
  // Saves a NEW revision (manual edit). Earlier revisions are kept unchanged.
  saveObmFormulation(f) {
    if (isBlank(f.formulation_code) || isBlank(f.name)) throw new Error('Formulation ID and name are required.');
    return this._tx(() => this._writeObm(f, 'manual', null));
  },
  _writeObm(f, source, batchId) {
    const code = String(f.formulation_code).trim();
    let form = this._get('SELECT * FROM obm_formulations WHERE formulation_code = ?', [code]);
    if (!form) {
      const id = this._run('INSERT INTO obm_formulations(formulation_code, name, mud_system, created_by, updated_by) VALUES (?,?,?,?,?)', [code, String(f.name).trim(), str(f.mud_system), this._user(), this._user()]);
      form = { id };
    } else {
      this._run("UPDATE obm_formulations SET name = ?, mud_system = COALESCE(?, mud_system), updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", [String(f.name).trim(), str(f.mud_system), this._user(), form.id]);
    }
    const latest = this._get('SELECT * FROM obm_formulation_revisions WHERE formulation_id = ? ORDER BY revision_no DESC LIMIT 1', [form.id]);
    const comps = (f.components || []).filter((c) => !isBlank(c.product_name));
    if (latest) {
      const oldComps = this._all('SELECT product_name, concentration_kgm3 FROM obm_formulation_components WHERE revision_id = ? ORDER BY sort', [latest.id]);
      const unchanged = REV_COLS.every((c) => same(latest[c], f[c])) && oldComps.length === comps.length
        && oldComps.every((o, i) => same(o.product_name, comps[i].product_name) && same(o.concentration_kgm3, comps[i].concentration_kgm3));
      if (unchanged) return { formulation_id: form.id, revision_id: latest.id, created: false };
    }
    const no = (latest ? latest.revision_no : 0) + 1;
    const vals = REV_COLS.map((c) => (NUM_COLS.includes(c) ? num(f[c]) : c === 'currency' && str(f[c]) ? String(f[c]).trim().toUpperCase() : str(f[c])));
    const revId = this._run(`INSERT INTO obm_formulation_revisions(formulation_id, revision_no, status, source, import_batch_id, ${REV_COLS.join(',')}, created_by, updated_by)
      VALUES (?,?,?,?,?, ${REV_COLS.map(() => '?').join(',')}, ?, ?)`, [form.id, no, 'Draft', source, batchId, ...vals, this._user(), this._user()]);
    const productIds = Object.fromEntries(this._all('SELECT id, lower(name) AS n, lower(code) AS c FROM products').flatMap((p) => [[p.n, p.id], [p.c, p.id]]));
    comps.forEach((c, i) => {
      this._run('INSERT INTO obm_formulation_components(revision_id, product_id, product_name, function, concentration_kgm3, orig_value, orig_unit, sort) VALUES (?,?,?,?,?,?,?,?)',
        [revId, productIds[String(c.product_name).trim().toLowerCase()] || null, String(c.product_name).trim(), str(c.function), num(c.concentration_kgm3), num(c.orig_value), str(c.orig_unit), i]);
    });
    this._audit({ module: 'obm', action: 'new-revision', entity: 'obm_formulation_revisions', entity_id: revId, details: { code, revision_no: no, source } });
    return { formulation_id: form.id, revision_id: revId, created: true, revision_no: no };
  },
  approveObmRevision(id) {
    return this._tx(() => {
      const r = this._get('SELECT * FROM obm_formulation_revisions WHERE id = ?', [id]);
      if (!r) throw new Error('Revision not found.');
      if (r.status !== 'Draft') throw new Error(`Revision ${r.revision_no} is already ${r.status.toLowerCase()}.`);
      this._run("UPDATE obm_formulation_revisions SET status = 'Superseded' WHERE formulation_id = ? AND status = 'Approved'", [r.formulation_id]);
      this._run("UPDATE obm_formulation_revisions SET status = 'Approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?", [this._user(), id]);
      this._audit({ module: 'obm', action: 'approve', entity: 'obm_formulation_revisions', entity_id: id, details: { revision_no: r.revision_no } });
      // Wells that use this formulation move to the newly approved revision.
      const wells = this._all('SELECT DISTINCT wf.well_id FROM well_formulations wf JOIN obm_formulation_revisions x ON x.id = wf.revision_id WHERE x.formulation_id = ?', [r.formulation_id]);
      for (const w of wells) {
        this._run('DELETE FROM well_formulations WHERE well_id = ? AND revision_id IN (SELECT id FROM obm_formulation_revisions WHERE formulation_id = ?)', [w.well_id, r.formulation_id]);
        this._run('INSERT INTO well_formulations(well_id, revision_id) VALUES (?,?)', [w.well_id, id]);
        this._touchModule(w.well_id, 'obm');
      }
      return true;
    });
  },
  // Side-by-side comparison of any revisions (same or different formulations).
  compareObmRevisions(ids) {
    const revs = ids.map((id) => this.getObmRevision(id)).filter(Boolean);
    const products = [...new Set(revs.flatMap((r) => r.components.map((c) => c.product_name)))];
    return {
      revisions: revs.map((r) => ({ id: r.id, code: r.formulation_code, name: r.name, revision_no: r.revision_no, status: r.status })),
      fields: REV_COLS.map((c) => ({ key: c, values: revs.map((r) => r[c]), differs: revs.some((r) => !same(r[c], revs[0][c])) })),
      components: products.map((p) => {
        const values = revs.map((r) => { const c = r.components.find((x) => x.product_name === p); return c ? c.concentration_kgm3 : null; });
        return { product_name: p, values, differs: values.some((v) => !same(v, values[0])) };
      }),
    };
  },
  listWellFormulations(wellId) {
    return this._all(`SELECT r.id AS revision_id, r.revision_no, r.status, f.formulation_code, f.name, r.mud_weight_kgm3, r.owr,
      r.contract_type, r.unit_size, r.unit_price, r.currency
      FROM well_formulations wf JOIN obm_formulation_revisions r ON r.id = wf.revision_id JOIN obm_formulations f ON f.id = r.formulation_id
      WHERE wf.well_id = ? ORDER BY f.formulation_code`, [wellId]);
  },
  // Adds formulations (by revision) to the well's OBM inventory, replacing another revision of the same formulation;
  // with approve, draft revisions are approved in the same step (needs the approve permission).
  addWellFormulations(wellId, revisionIds, { approve = false } = {}) {
    if (approve && !this._can('approve')) throw new Error('You do not have permission to approve formulations.');
    return this._tx(() => {
      this._wellOrThrow(wellId);
      let added = 0; let approved = 0;
      for (const id of new Set(revisionIds.map(Number))) {
        const r = this._get('SELECT * FROM obm_formulation_revisions WHERE id = ?', [id]);
        if (!r) throw new Error('Formulation revision not found.');
        if (approve && r.status === 'Draft') { this.approveObmRevision(id); approved++; }
        const had = this._get(`SELECT wf.revision_id FROM well_formulations wf JOIN obm_formulation_revisions x ON x.id = wf.revision_id
          WHERE wf.well_id = ? AND x.formulation_id = ?`, [wellId, r.formulation_id]);
        if (had && had.revision_id === id) continue;
        if (had) this._run('DELETE FROM well_formulations WHERE well_id = ? AND revision_id = ?', [wellId, had.revision_id]);
        this._run('INSERT INTO well_formulations(well_id, revision_id) VALUES (?,?)', [wellId, id]);
        added++;
      }
      this._audit({ well_id: wellId, module: 'obm', action: 'add-formulations', details: { revisions: revisionIds, approve, added, approved } });
      this._touchModule(wellId, 'obm');
      const step = this._validateModule(wellId, 'obm');
      return { added, approved, list: this.listWellFormulations(wellId), step };
    });
  },
  // One step for the well's whole OBM inventory: drafts are approved, superseded revisions move to the approved one.
  approveWellFormulations(wellId) {
    return this._tx(() => {
      this._wellOrThrow(wellId);
      let approved = 0; let moved = 0;
      for (const w of this.listWellFormulations(wellId)) {
        if (w.status === 'Approved') continue;
        const r = this._get('SELECT * FROM obm_formulation_revisions WHERE id = ?', [w.revision_id]);
        const current = this._get("SELECT id FROM obm_formulation_revisions WHERE formulation_id = ? AND status = 'Approved'", [r.formulation_id]);
        if (r.status === 'Draft') { this.approveObmRevision(r.id); approved++; } else if (current) {
          this._run('DELETE FROM well_formulations WHERE well_id = ? AND revision_id = ?', [wellId, r.id]);
          this._run('INSERT OR IGNORE INTO well_formulations(well_id, revision_id) VALUES (?,?)', [wellId, current.id]);
          moved++;
        }
      }
      this._touchModule(wellId, 'obm');
      this._audit({ well_id: wellId, module: 'obm', action: 'approve-well-formulations', details: { approved, moved } });
      const step = this._validateModule(wellId, 'obm');
      return { approved, moved, list: this.listWellFormulations(wellId), step };
    });
  },
  removeWellFormulation(wellId, revisionId) {
    return this._tx(() => {
      this._wellOrThrow(wellId);
      this._run('DELETE FROM well_formulations WHERE well_id = ? AND revision_id = ?', [wellId, revisionId]);
      this._audit({ well_id: wellId, module: 'obm', action: 'remove-formulation', entity: 'obm_formulation_revisions', entity_id: revisionId });
      this._touchModule(wellId, 'obm');
      this._validateModule(wellId, 'obm');
      return this.listWellFormulations(wellId);
    });
  },
  setWellFormulations(wellId, revisionIds) {
    return this._tx(() => {
      this._wellOrThrow(wellId);
      this._run('DELETE FROM well_formulations WHERE well_id = ?', [wellId]);
      for (const id of new Set(revisionIds)) this._run('INSERT INTO well_formulations(well_id, revision_id) VALUES (?,?)', [wellId, id]);
      this._audit({ well_id: wellId, module: 'obm', action: 'select-formulations', details: { revisions: revisionIds } });
      this._touchModule(wellId, 'obm');
      return this.listWellFormulations(wellId);
    });
  },
};

// Excel rows: one row per product line; formulation columns repeat (or are filled on the first row only).
function groupRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    const code = String(r.formulation_code).trim();
    if (!groups.has(code)) groups.set(code, { ...r, components: [] });
    const g = groups.get(code);
    for (const c of REV_COLS.concat(['name'])) if (isBlank(g[c]) && !isBlank(r[c])) g[c] = r[c];
    if (!isBlank(r.product)) g.components.push({ product_name: r.product, concentration_kgm3: r.concentration, orig_value: r._orig.concentration ? r._orig.concentration.value : null, orig_unit: r._orig.concentration ? r._orig.concentration.unit : null });
  }
  return [...groups.values()];
}

const importSpecs = {
  obm: {
    title: 'OBM Master',
    sheetName: 'OBM Formulations',
    // Whole-mud price lists ("OBM 80/20, MW-11.2 | Whole Mud | 1 bbl | price | contract") are read into
    // one formulation per mud type and weight, with its price.
    extract: (doc, sheets) => require('../services/masters').obmForImport(sheets),
    pdf: false,
    fields: FIELDS,
    keyFields: ['formulation_code', 'product'],
    recordLabel: 'Formulation product line',
    wellScoped: false,
    statusModule: 'obm',
    examples: [
      { formulation_code: 'OBM-80-11.5', name: 'OBM 80/20 11.5 ppg', mud_system: 'Invert emulsion', base_oil: 'LTMO', owr: '80/20', emulsifier: 'Primary emulsifier', wetting_agent: 'Wetting agent', lime: 'Lime', organophilic_clay: 'Organoclay', fluid_loss_additive: 'Gilsonite', brine_type: 'CaCl2 25%', weighting_material: 'Barite', product: 'Organoclay', concentration: 6, mud_weight_kgm3: 11.5, temp_min_c: 70, temp_max_c: 300 },
      { formulation_code: 'OBM-80-11.5', name: 'OBM 80/20 11.5 ppg', product: 'Primary emulsifier', concentration: 8 },
      { formulation_code: 'OBM-80-11.5', name: 'OBM 80/20 11.5 ppg', product: 'Lime', concentration: 6 },
    ],
    validate(records) {
      const names = new Map();
      for (const r of records) {
        const code = String(r.formulation_code || '').trim();
        if (code && r.name) {
          if (names.has(code) && names.get(code) !== String(r.name).trim()) r._errors.push({ type: 'value', message: `Formulation ${code} has two different names in this file` });
          else names.set(code, String(r.name).trim());
        }
        if (!isBlank(r.concentration) && isBlank(r.product)) r._errors.push({ type: 'missing', message: 'Concentration given without a product' });
      }
      return [];
    },
    commit(rows, ctx) {
      let imported = 0; let unchanged = 0; const created = [];
      for (const g of groupRows(rows)) {
        const res = this._writeObm(g, 'imported', ctx.batchId);
        if (res.created) { imported++; created.push(res.revision_id); } else unchanged++;
        // A price list holds every mud type and weight; it is not linked to the well as a whole.
        if (ctx.wellId && ctx.options.linkToWell === true && !(ctx.sheet && ctx.sheet.extracted)) this._run('INSERT OR IGNORE INTO well_formulations(well_id, revision_id) VALUES (?,?)', [ctx.wellId, res.revision_id]);
      }
      return { imported, updated: 0, unchanged, target_table: 'obm_formulation_revisions', undo: { revisions: created } };
    },
    undo(u) {
      for (const id of u.revisions || []) {
        const r = this._get('SELECT * FROM obm_formulation_revisions WHERE id = ?', [id]);
        if (!r) continue;
        if (r.status !== 'Draft') throw new Error('A formulation from this import has been approved, so the import cannot be undone.');
        this._run('DELETE FROM well_formulations WHERE revision_id = ?', [id]);
        this._run('DELETE FROM obm_formulation_revisions WHERE id = ?', [id]);
        if (!this._scalar('SELECT COUNT(*) FROM obm_formulation_revisions WHERE formulation_id = ?', [r.formulation_id])) this._run('DELETE FROM obm_formulations WHERE id = ?', [r.formulation_id]);
      }
    },
  },
};

const perms = {
  listObmFormulations: 'read', getObmRevision: 'read', getObmFormulation: 'read', saveObmFormulation: 'edit', approveObmRevision: 'approve',
  compareObmRevisions: 'read', listWellFormulations: 'read', setWellFormulations: 'edit', addWellFormulations: 'edit', removeWellFormulation: 'edit', approveWellFormulations: 'approve',
};

module.exports = { methods, perms, importSpecs, REV_COLS };
