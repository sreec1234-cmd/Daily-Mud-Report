'use strict';
// Casing Master Database: casing sizes and weights with their ID, wall, drift and grade.
// The Cased Hole section of a daily report picks casing from this list.
const { isBlank, num, str } = require('../stage1/core');
const { API_CASING } = require('./schema');

const IN = 25.4;
const STATUSES = ['Active', 'Inactive'];
const FIELDS = [
  { key: 'description', label: 'Description', required: true, synonyms: ['description', 'casing', 'casing description', 'size', 'casing size', 'name'] },
  { key: 'od_mm', label: 'OD', type: 'number', quantity: 'length', unit: 'mm', required: true, min: 50, max: 1300, synonyms: ['od', 'outside diameter', 'outer diameter', 'nominal od', 'size od'] },
  { key: 'weight_kgm', label: 'Weight', type: 'number', quantity: 'linear_weight', unit: 'kg/m', min: 1, max: 1500, synonyms: ['weight', 'nominal weight', 'wt', 'lb/ft', 'ppf', 'linear weight'] },
  { key: 'id_mm', label: 'ID', type: 'number', quantity: 'length', unit: 'mm', min: 30, max: 1300, synonyms: ['id', 'inside diameter', 'inner diameter', 'nominal id'] },
  { key: 'wall_mm', label: 'Wall Thickness', type: 'number', quantity: 'length', unit: 'mm', min: 1, max: 100, synonyms: ['wall', 'wall thickness', 'wt thickness', 'thickness'] },
  { key: 'drift_mm', label: 'Drift', type: 'number', quantity: 'length', unit: 'mm', min: 30, max: 1300, synonyms: ['drift', 'drift diameter', 'drift id'] },
  { key: 'grade', label: 'Grade', synonyms: ['grade', 'steel grade', 'material'] },
  { key: 'connection', label: 'Connection', synonyms: ['connection', 'thread', 'coupling'] },
  { key: 'status', label: 'Status', type: 'enum', options: STATUSES, synonyms: ['status', 'active'] },
];
const COLS = ['description', 'od_mm', 'weight_kgm', 'id_mm', 'wall_mm', 'drift_mm', 'grade', 'connection', 'source', 'status'];

// ID from OD and wall when the list gives only the wall; wall from OD and ID otherwise.
function completeDims(c) {
  const od = num(c.od_mm); let id = num(c.id_mm); let wall = num(c.wall_mm);
  if (od !== null && id === null && wall !== null) id = od - 2 * wall;
  if (od !== null && id !== null && wall === null) wall = (od - id) / 2;
  return { ...c, od_mm: od, id_mm: id, wall_mm: wall };
}
function checkDims(c) {
  if (isBlank(c.description)) throw new Error('Casing description is required.');
  if (num(c.od_mm) === null) throw new Error('Casing OD is required.');
  if (num(c.id_mm) !== null && num(c.id_mm) >= num(c.od_mm)) throw new Error('Casing ID must be smaller than its OD.');
  if (num(c.drift_mm) !== null && num(c.id_mm) !== null && num(c.drift_mm) > num(c.id_mm)) throw new Error('Drift must not be larger than the ID.');
}

const methods = {
  listCasingMaster({ search = '', includeInactive = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this._all(`SELECT c.*, (SELECT COUNT(*) FROM report_casing rc WHERE rc.casing_master_id = c.id) AS used
      FROM casing_master c WHERE (c.description LIKE ?1 OR COALESCE(c.grade,'') LIKE ?1 OR COALESCE(c.connection,'') LIKE ?1
        OR printf('%.3f', c.od_mm / 25.4) LIKE ?1 OR printf('%.1f', c.weight_kgm / 1.4881639435695537) LIKE ?1)
      ${includeInactive ? '' : "AND c.status = 'Active'"} ORDER BY c.od_mm DESC, c.weight_kgm`, [q]);
  },
  saveCasingMaster(c) {
    const v = completeDims(c);
    checkDims(v);
    return this._tx(() => {
      const clash = this._get("SELECT id FROM casing_master WHERE description = ? AND COALESCE(grade,'') = ? AND id IS NOT ?", [String(v.description).trim(), str(v.grade) || '', v.id || null]);
      if (clash) throw new Error(`${v.description}${v.grade ? ` ${v.grade}` : ''} is already in the Casing Master.`);
      if (v.id) this._checkVersion('casing_master', v.id, v.row_version);
      const kept = v.id ? this._scalar('SELECT source FROM casing_master WHERE id = ?', [v.id]) : null;
      return this._writeCasing(v.id || null, { ...v, source: v.source || kept || 'manual' }, null).id;
    });
  },
  setCasingStatus(id, status) {
    if (!STATUSES.includes(status)) throw new Error('Unknown status.');
    return this._tx(() => {
      this._run("UPDATE casing_master SET status = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?", [status, this._user(), id]);
      this._audit({ module: 'casing', action: `casing-${status.toLowerCase()}`, entity: 'casing_master', entity_id: id });
      return true;
    });
  },
  // Adds the API 5CT sizes that are not in the list yet. Returns how many were added.
  addApiCasingSizes() {
    return this._tx(() => {
      let added = 0;
      for (const [label, odIn, weights] of API_CASING) {
        for (const [ppf, wallIn] of weights) {
          const description = `${label} ${ppf} lb/ft`;
          if (this._get("SELECT id FROM casing_master WHERE description = ? AND COALESCE(grade,'') = ''", [description])) continue;
          const idIn = odIn - 2 * wallIn;
          const driftIn = idIn - (odIn <= 9.625 ? 1 / 8 : odIn <= 13.375 ? 5 / 32 : 3 / 16);
          this._writeCasing(null, { description, od_mm: odIn * IN, weight_kgm: ppf * 0.45359237 / 0.3048, id_mm: idIn * IN, wall_mm: wallIn * IN, drift_mm: driftIn * IN, source: 'API 5CT', status: 'Active' }, null);
          added++;
        }
      }
      this._audit({ module: 'casing', action: 'add-api-sizes', entity: 'casing_master', details: { added } });
      return added;
    });
  },
  _writeCasing(id, c, batchId) {
    const vals = Object.fromEntries(COLS.map((k) => [k, ['od_mm', 'weight_kgm', 'id_mm', 'wall_mm', 'drift_mm'].includes(k) ? num(c[k]) : str(c[k])]));
    vals.description = String(c.description).trim();
    vals.status = vals.status || 'Active';
    if (id) {
      const before = this._get('SELECT * FROM casing_master WHERE id = ?', [id]);
      const keep = batchId ? Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v === null ? before[k] : v])) : vals;
      this._run(`UPDATE casing_master SET ${COLS.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
        [...COLS.map((k) => keep[k]), this._user(), id]);
      this._audit({ module: 'casing', action: 'update', entity: 'casing_master', entity_id: id, details: { description: vals.description, batch: batchId } });
      return { id, created: false, before };
    }
    const newId = this._run(`INSERT INTO casing_master(${COLS.join(', ')}, import_batch_id, created_by, updated_by) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?, ?)`,
      [...COLS.map((k) => vals[k]), batchId, this._user(), this._user()]);
    this._audit({ module: 'casing', action: 'create', entity: 'casing_master', entity_id: newId, details: { description: vals.description, batch: batchId } });
    return { id: newId, created: true };
  },
};

const importSpecs = {
  casing: {
    title: 'Casing Master',
    sheetName: 'Casing',
    fields: FIELDS,
    keyFields: ['description', 'grade'],
    recordLabel: 'Casing',
    wellScoped: false,
    pdf: false,
    examples: [
      { description: '9-5/8" 47 lb/ft', od_mm: 244.475, weight_kgm: 69.94, id_mm: 220.497, grade: 'L-80', connection: 'BTC', status: 'Active' },
      { description: '7" 29 lb/ft', od_mm: 177.8, weight_kgm: 43.16, id_mm: 157.074, grade: 'P-110', connection: 'VAM TOP', status: 'Active' },
    ],
    validate(records) {
      for (const r of records) {
        const v = completeDims(r);
        r.id_mm = v.id_mm; r.wall_mm = v.wall_mm;
        if (num(r.od_mm) !== null && num(r.id_mm) !== null && r.id_mm >= r.od_mm) r._errors.push({ type: 'validation', message: 'ID is not smaller than OD' });
        if (num(r.id_mm) === null) r._warnings.push({ type: 'missing', message: 'No ID or wall thickness' });
        if (num(r.drift_mm) !== null && num(r.id_mm) !== null && r.drift_mm > r.id_mm) r._errors.push({ type: 'validation', message: 'Drift is larger than the ID' });
      }
      return [];
    },
    commit(rows, ctx) {
      let imported = 0; let updated = 0;
      const undo = { inserted: [], updated: [] };
      for (const r of rows) {
        const ex = this._get("SELECT id FROM casing_master WHERE description = ? AND COALESCE(grade,'') = ?", [String(r.description).trim(), str(r.grade) || '']);
        const res = this._writeCasing(ex ? ex.id : null, { ...r, source: 'imported' }, ctx.batchId);
        if (res.created) { imported++; undo.inserted.push(res.id); } else { updated++; undo.updated.push(res.before); }
      }
      return { imported, updated, target_table: 'casing_master', undo };
    },
    undo(u) {
      for (const id of u.inserted || []) {
        if (this._scalar('SELECT COUNT(*) FROM report_casing WHERE casing_master_id = ?', [id])) this._run("UPDATE casing_master SET status = 'Inactive' WHERE id = ?", [id]);
        else this._run('DELETE FROM casing_master WHERE id = ?', [id]);
      }
      for (const b of u.updated || []) this._run(`UPDATE casing_master SET ${COLS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...COLS.map((k) => b[k]), b.id]);
    },
  },
};

const perms = { listCasingMaster: 'read', saveCasingMaster: 'edit', setCasingStatus: 'edit', addApiCasingSizes: 'edit' };
module.exports = { methods, perms, importSpecs, FIELDS, completeDims };
