'use strict';
// Engineers master: drilling fluids engineers and supervisors (the personnel table), kept by employee ID.
// Wells pick their responsible engineer from this list.
const { isBlank, str } = require('./core');

const STATUSES = ['Active', 'Inactive'];
const COLS = ['employee_id', 'full_name', 'position', 'work_location', 'company', 'email', 'phone', 'nationality', 'notes'];

const FIELDS = [
  { key: 'employee_id', label: 'Employee ID', synonyms: ['employee id', 'emp id', 'id', 'staff id', 'employee no', 'employee number', 'badge'] },
  { key: 'full_name', label: 'Engineer Name', required: true, synonyms: ['name', 'engineer name', 'employee name', 'full name', 'engineer'] },
  { key: 'position', label: 'Position', synonyms: ['position', 'designation', 'job title', 'title', 'role'] },
  { key: 'work_location', label: 'Work Location', synonyms: ['work location', 'location', 'base', 'site'] },
  { key: 'company', label: 'Company', synonyms: ['company', 'employer', 'contractor'] },
  { key: 'email', label: 'Email', synonyms: ['email', 'e-mail', 'mail'] },
  { key: 'phone', label: 'Phone', synonyms: ['phone', 'mobile', 'telephone', 'contact number'] },
  { key: 'nationality', label: 'Nationality', synonyms: ['nationality', 'country'] },
  { key: 'status', label: 'Status', type: 'enum', options: STATUSES, synonyms: ['status', 'active'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'remarks', 'comments'] },
];

// Names are kept as typed, without stray spaces ("Khaled  Tolba " → "Khaled Tolba").
const cleanName = (v) => (isBlank(v) ? null : String(v).replace(/\s+/g, ' ').trim());
// Employee IDs read from Excel may arrive as numbers (527) or text ("527"); they are stored as text.
const cleanId = (v) => {
  if (isBlank(v)) return null;
  const t = String(typeof v === 'number' && Number.isInteger(v) ? v : v).trim();
  return t || null;
};

const methods = {
  listEngineers({ search = '', includeInactive = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this._all(`SELECT p.*, (SELECT COUNT(*) FROM wells w WHERE w.engineer_id = p.id AND w.archived_at IS NULL) AS wells,
        (SELECT COUNT(*) FROM engineer_rota er WHERE er.personnel_id = p.id) AS rota_months
      FROM personnel p WHERE (p.full_name LIKE ?1 OR COALESCE(p.employee_id,'') LIKE ?1 OR COALESCE(p.position,'') LIKE ?1 OR COALESCE(p.work_location,'') LIKE ?1)
      ${includeInactive ? '' : 'AND p.active = 1'} ORDER BY p.active DESC, p.full_name`, [q]);
  },
  saveEngineer(e) {
    // A new engineer never takes over an existing one's record (imports match by ID on purpose; this form does not).
    if (!e.id) {
      const empId = cleanId(e.employee_id);
      const byId = empId ? this._get('SELECT full_name FROM personnel WHERE employee_id = ?', [empId]) : null;
      if (byId) throw new Error(`Employee ID ${empId} is already used by ${byId.full_name}.`);
      const byName = this._get('SELECT employee_id FROM personnel WHERE full_name = ?', [cleanName(e.full_name)]);
      if (byName) throw new Error(`${cleanName(e.full_name)} is already in the list${byName.employee_id ? ` with employee ID ${byName.employee_id}` : ''}.`);
    }
    return this._tx(() => this._writeEngineer(e, null).id);
  },
  // Monthly rota of one engineer, newest month first: the code for each day, day totals and remarks.
  listEngineerRota(personnelId) {
    return this._all('SELECT * FROM engineer_rota WHERE personnel_id = ? ORDER BY year DESC, month DESC', [personnelId]).map((r) => ({
      ...r, days: JSON.parse(r.days_json || '[]'), totals: JSON.parse(r.totals_json || '{}'), legend: JSON.parse(r.legend_json || '{}'),
    }));
  },
  // Months held in the rota, newest first, with how many engineers each has.
  listRotaMonths() {
    return this._all('SELECT year, month, COUNT(*) AS engineers FROM engineer_rota GROUP BY year, month ORDER BY year DESC, month DESC');
  },
  // Every engineer's rota for one month.
  listRotaMonth(year, month) {
    return this._all(`SELECT er.*, p.full_name, p.employee_id, p.active FROM engineer_rota er JOIN personnel p ON p.id = er.personnel_id
      WHERE er.year = ? AND er.month = ? ORDER BY p.full_name`, [year, month]).map((r) => ({
      ...r, days: JSON.parse(r.days_json || '[]'), totals: JSON.parse(r.totals_json || '{}'), legend: JSON.parse(r.legend_json || '{}'),
    }));
  },
  // A month already held for the engineer is replaced; returns the row it replaced (for undo) or null.
  _writeRota(personnelId, m, batchId) {
    const before = this._get('SELECT * FROM engineer_rota WHERE personnel_id = ? AND year = ? AND month = ?', [personnelId, m.year, m.month]);
    if (before) this._run('DELETE FROM engineer_rota WHERE id = ?', [before.id]);
    this._run(`INSERT INTO engineer_rota(personnel_id, year, month, sheet_name, work_location, position, days_json, totals_json, total_days, remarks, legend_json, import_batch_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [personnelId, m.year, m.month, str(m.sheet), str(m.location), str(m.position), JSON.stringify(m.days || []),
      JSON.stringify(m.totals || {}), m.total ?? null, str(m.remarks), JSON.stringify(m.legend || {}), batchId]);
    return before || null;
  },
  setEngineerActive(id, active) {
    return this._tx(() => {
      const p = this._get('SELECT * FROM personnel WHERE id = ?', [id]);
      if (!p) throw new Error('Engineer not found.');
      this._run("UPDATE personnel SET active = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?", [active ? 1 : 0, this._user(), id]);
      this._audit({ module: 'engineers', action: active ? 'activate' : 'deactivate', entity: 'personnel', entity_id: id, details: { name: p.full_name } });
      return true;
    });
  },
  // Insert or update by employee ID, otherwise by name. Returns { id, created, before }.
  _writeEngineer(e, batchId) {
    const name = cleanName(e.full_name);
    if (!name) throw new Error('Engineer name is required.');
    const empId = cleanId(e.employee_id);
    let existing = e.id ? this._get('SELECT * FROM personnel WHERE id = ?', [e.id]) : null;
    if (!existing && empId) existing = this._get('SELECT * FROM personnel WHERE employee_id = ?', [empId]);
    if (!existing) existing = this._get('SELECT * FROM personnel WHERE full_name = ?', [name]);
    if (empId) {
      const clash = this._get('SELECT full_name FROM personnel WHERE employee_id = ? AND id IS NOT ?', [empId, existing ? existing.id : null]);
      if (clash) throw new Error(`Employee ID ${empId} is already used by ${clash.full_name}.`);
    }
    const nameClash = this._get('SELECT employee_id FROM personnel WHERE full_name = ? AND id IS NOT ?', [name, existing ? existing.id : null]);
    if (nameClash) throw new Error(`${name} is already in the list${nameClash.employee_id ? ` with employee ID ${nameClash.employee_id}` : ''}.`);
    const row = { ...e, full_name: name, employee_id: empId };
    const active = e.status ? (String(e.status).toLowerCase() === 'inactive' ? 0 : 1) : (e.active === false || e.active === 0 ? 0 : 1);
    if (existing) {
      if (e.row_version !== undefined && e.row_version !== null && Number(e.row_version) !== existing.row_version) throw new Error('Someone else changed this engineer. Reopen it and try again.');
      // Blank cells in an import keep the values already there.
      const vals = COLS.map((c) => (batchId && isBlank(row[c]) ? existing[c] : str(row[c])));
      this._run(`UPDATE personnel SET ${COLS.map((c) => `${c} = ?`).join(', ')}, active = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
        [...vals, active, this._user(), existing.id]);
      const changed = Object.fromEntries(COLS.filter((c, i) => String(existing[c] ?? '') !== String(vals[i] ?? '')).map((c, i) => [c, { from: existing[c], to: vals[COLS.indexOf(c)] }]));
      this._audit({ module: 'engineers', action: 'update', entity: 'personnel', entity_id: existing.id, details: { name, changed, batch: batchId } });
      return { id: existing.id, created: false, before: existing };
    }
    const id = this._run(`INSERT INTO personnel(${COLS.join(', ')}, active, import_batch_id, created_by, updated_by) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?, ?, ?)`,
      [...COLS.map((c) => str(row[c])), active, batchId, this._user(), this._user()]);
    this._audit({ module: 'engineers', action: 'create', entity: 'personnel', entity_id: id, details: { name, employee_id: empId, batch: batchId } });
    return { id, created: true };
  },
};

const importSpecs = {
  engineers: {
    title: 'Engineers Master',
    sheetName: 'Engineers',
    extract: (doc, sheets) => require('../services/masters').engineersForImport(sheets),
    pdf: false,
    fields: FIELDS,
    keyFields: ['employee_id'],
    recordLabel: 'Engineer',
    wellScoped: false,
    examples: [
      { employee_id: '1001', full_name: 'A. Engineer', position: 'Mud Supervisor', work_location: 'Rig', company: 'Fluids Co', status: 'Active' },
      { employee_id: '1002', full_name: 'B. Engineer', position: 'Operations Coordinator', work_location: 'Office', company: 'Fluids Co', status: 'Active' },
    ],
    validate(records) {
      const seen = new Map();
      for (const r of records) {
        if (r.full_name) r.full_name = cleanName(r.full_name);
        if (!isBlank(r.employee_id)) r.employee_id = cleanId(r.employee_id);
        else r._warnings.push({ type: 'missing', message: 'No employee ID: matched by name' });
        const k = String(r.full_name || '').toLowerCase();
        if (k && seen.has(k) && !r._duplicate) { r._errors.push({ type: 'duplicate', message: `Engineer duplicates row ${seen.get(k)} in this file` }); r._duplicate = true; } else if (k) seen.set(k, r._row);
      }
      return [];
    },
    commit(rows, ctx) {
      let imported = 0; let updated = 0; let months = 0;
      const undo = { inserted: [], updated: [], rotaReplaced: [] };
      const rota = (ctx.sheet && ctx.sheet.rota) || {};
      for (const r of rows) {
        const res = this._writeEngineer(r, ctx.batchId);
        if (res.created) { imported++; undo.inserted.push(res.id); } else { updated++; undo.updated.push(res.before); }
        for (const m of rota[r._index] || []) {
          const before = this._writeRota(res.id, m, ctx.batchId);
          if (before) undo.rotaReplaced.push(before);
          months++;
        }
      }
      undo.rota = months > 0;
      return { imported, updated, target_table: 'personnel', undo };
    },
    undo(u, batch) {
      // Rota months this import wrote go; months it replaced come back.
      if (batch) this._run('DELETE FROM engineer_rota WHERE import_batch_id = ?', [batch.id]);
      for (const b of u.rotaReplaced || []) {
        const cols = Object.keys(b);
        this._run(`INSERT OR REPLACE INTO engineer_rota(${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => b[c]));
      }
      for (const id of u.inserted || []) {
        const used = this._scalar('SELECT COUNT(*) FROM wells WHERE engineer_id = ?', [id]);
        if (used) this._run('UPDATE personnel SET active = 0 WHERE id = ?', [id]);
        else this._run('DELETE FROM personnel WHERE id = ?', [id]);
      }
      for (const before of u.updated || []) {
        this._run(`UPDATE personnel SET ${COLS.map((c) => `${c} = ?`).join(', ')}, active = ? WHERE id = ?`, [...COLS.map((c) => before[c] ?? null), before.active, before.id]);
      }
    },
  },
};

const perms = { listRotaMonths: 'read', listRotaMonth: 'read', listEngineerRota: 'read', listEngineers: 'read', saveEngineer: 'edit', setEngineerActive: 'edit' };

module.exports = { methods, perms, importSpecs, FIELDS, cleanName, cleanId };
