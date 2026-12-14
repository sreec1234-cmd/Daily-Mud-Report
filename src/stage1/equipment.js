'use strict';
// Shared helpers for well equipment tables (pits, pumps, shakers, other solids control).
const { isBlank } = require('./core');

// Insert or update one equipment row with audit, soft delete and optimistic locking.
function saveRow(db, { table, module, wellId, row, cols, codeCol, label }) {
  const w = db._wellOrThrow(wellId);
  if (w.archived_at) throw new Error('This well is archived.');
  if (isBlank(row[codeCol])) throw new Error(`${label} ID is required.`);
  if (isBlank(row.name)) throw new Error(`${label} name is required.`);
  const clash = db._get(`SELECT id FROM ${table} WHERE well_id = ? AND ${codeCol} = ? AND deleted_at IS NULL AND id IS NOT ?`, [wellId, String(row[codeCol]).trim(), row.id || null]);
  if (clash) throw new Error(`${label} ID ${row[codeCol]} is already used on this well.`);
  const vals = cols.map((c) => (row[c] === '' || row[c] === undefined ? null : typeof row[c] === 'string' ? row[c].trim() : row[c]));
  let id = row.id;
  if (id) {
    db._checkVersion(table, id, row.row_version);
    const before = db._get(`SELECT * FROM ${table} WHERE id = ? AND well_id = ?`, [id, wellId]);
    if (!before) throw new Error(`${label} not found.`);
    db._run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`, [...vals, db._user(), id]);
    const changed = Object.fromEntries(cols.filter((c, i) => String(before[c] ?? '') !== String(vals[i] ?? '')).map((c) => [c, { from: before[c], to: row[c] }]));
    db._audit({ well_id: wellId, module, action: 'update', entity: table, entity_id: id, details: { code: row[codeCol], changed } });
  } else {
    const sort = (db._scalar(`SELECT MAX(sort) FROM ${table} WHERE well_id = ?`, [wellId]) ?? -1) + 1;
    id = db._run(`INSERT INTO ${table}(well_id, ${cols.join(', ')}, sort, created_by, updated_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`, [wellId, ...vals, sort, db._user(), db._user()]);
    db._audit({ well_id: wellId, module, action: 'create', entity: table, entity_id: id, details: { code: row[codeCol] } });
  }
  db._touchModule(wellId, module);
  return id;
}

function softDelete(db, { table, module, id, label }) {
  const r = db._get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!r) throw new Error(`${label} not found.`);
  db._run(`UPDATE ${table} SET deleted_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`, [db._user(), id]);
  db._audit({ well_id: r.well_id, module, action: 'remove', entity: table, entity_id: id, details: { name: r.name } });
  db._touchModule(r.well_id, module);
  return r.well_id;
}

function reorder(db, { table, module, wellId, ids }) {
  ids.forEach((id, i) => db._run(`UPDATE ${table} SET sort = ? WHERE id = ? AND well_id = ?`, [i, id, wellId]));
  db._audit({ well_id: wellId, module, action: 'reorder', entity: table, details: { ids } });
  db._touchModule(wellId, module);
}

// Next free code such as PIT-03.
function nextCode(db, table, codeCol, wellId, prefix) {
  const codes = db._all(`SELECT ${codeCol} AS c FROM ${table} WHERE well_id = ? AND deleted_at IS NULL`, [wellId]).map((r) => r.c);
  for (let i = 1; i < 1000; i++) { const c = `${prefix}-${String(i).padStart(2, '0')}`; if (!codes.includes(c)) return c; }
  return `${prefix}-${Date.now()}`;
}

module.exports = { saveRow, softDelete, reorder, nextCode };
