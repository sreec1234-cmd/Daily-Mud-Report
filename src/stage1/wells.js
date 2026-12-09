'use strict';
// New Well and Well Master.
const { isBlank, num, str } = require('./core');

const WELL_STATUSES = ['Planned', 'Drilling', 'Suspended', 'Completed', 'Abandoned', 'Archived'];
const WELL_TYPES = ['Exploration', 'Appraisal', 'Development', 'Injector', 'Workover', 'Re-entry', 'Sidetrack'];
const ENVIRONMENTS = ['Onshore', 'Offshore'];

const methods = {
  _lookupId(table, name, extra = {}) {
    if (isBlank(name)) return null;
    const n = String(name).trim();
    const row = this._get(`SELECT id FROM ${table} WHERE name = ?`, [n]);
    if (row) return row.id;
    const cols = ['name', ...Object.keys(extra)];
    return this._run(`INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, [n, ...Object.values(extra)]);
  },
  _personId(name) {
    if (isBlank(name)) return null;
    const n = String(name).trim();
    const row = this._get('SELECT id FROM personnel WHERE full_name = ?', [n]);
    return row ? row.id : this._run('INSERT INTO personnel(full_name, position, created_by) VALUES (?,?,?)', [n, 'Drilling Fluids Engineer', this._user()]);
  },
  _newWellCode() {
    const year = new Date().getFullYear();
    const prefix = `WL-${year}-`;
    const last = this._scalar("SELECT MAX(CAST(substr(well_code, 9) AS INTEGER)) FROM wells WHERE well_code LIKE ?", [`${prefix}%`]) || 0;
    return `${prefix}${String(last + 1).padStart(4, '0')}`;
  },
  _assignWellCode(id) {
    if (!this._scalar('SELECT well_code FROM wells WHERE id = ?', [id])) {
      const oilfield = this._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'");
      this._run('UPDATE wells SET well_code = ?, unit_profile_id = COALESCE(unit_profile_id, ?) WHERE id = ?', [this._newWellCode(), oilfield, id]);
    }
  },

  wellLookups() {
    return {
      rigs: this._all('SELECT id, name FROM rigs ORDER BY name'),
      clients: this._all('SELECT id, name FROM clients WHERE deleted_at IS NULL ORDER BY name'),
      contractors: this._all('SELECT id, name FROM contractors WHERE deleted_at IS NULL ORDER BY name'),
      personnel: this._all('SELECT id, full_name, employee_id, position FROM personnel WHERE active = 1 ORDER BY full_name'),
      unitProfiles: this._all('SELECT id, name, kind FROM unit_profiles ORDER BY builtin DESC, name'),
      statuses: WELL_STATUSES, types: WELL_TYPES, environments: ENVIRONMENTS,
    };
  },

  listWellMasters({ search = '', includeArchived = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    const rows = this._all(`
      SELECT w.id, w.well_code, w.name, w.well_number, w.field, w.location, w.country, w.status, w.setup_status, w.environment,
             w.well_type, w.planned_spud_date, w.planned_td_m, w.archived_at, w.updated_at, w.created_at,
             r.name AS rig_name, c.name AS client_name, p.full_name AS engineer_name,
             (SELECT COUNT(*) FROM reports WHERE well_id = w.id) AS report_count
      FROM wells w
      LEFT JOIN rigs r ON r.id = w.rig_id
      LEFT JOIN clients c ON c.id = w.client_id
      LEFT JOIN personnel p ON p.id = w.engineer_id
      WHERE (?2 OR w.archived_at IS NULL)
        AND (w.name LIKE ?1 OR w.well_code LIKE ?1 OR COALESCE(r.name,'') LIKE ?1 OR COALESCE(c.name,'') LIKE ?1 OR COALESCE(w.field,'') LIKE ?1 OR COALESCE(w.well_number,'') LIKE ?1)
      ORDER BY w.archived_at IS NOT NULL, COALESCE(w.updated_at, w.created_at) DESC`, [q, includeArchived ? 1 : 0]);
    return rows.map((w) => ({ ...w, completion: this.wellSetupStatus(w.id).completion }));
  },

  getWellMaster(id) {
    const w = this._get(`
      SELECT w.*, r.name AS rig_name, c.name AS client_name, k.name AS contractor_name, p.full_name AS engineer_name,
             up.name AS unit_profile_name
      FROM wells w
      LEFT JOIN rigs r ON r.id = w.rig_id
      LEFT JOIN clients c ON c.id = w.client_id
      LEFT JOIN contractors k ON k.id = w.contractor_id
      LEFT JOIN personnel p ON p.id = w.engineer_id
      LEFT JOIN unit_profiles up ON up.id = w.unit_profile_id
      WHERE w.id = ?`, [id]);
    if (!w) return null;
    w.legacy_units = w.legacy_units ? JSON.parse(w.legacy_units) : null;
    return w;
  },

  saveWellMaster(w) {
    if (isBlank(w.name)) throw new Error('Well name is required.');
    if (!isBlank(w.environment) && !ENVIRONMENTS.includes(w.environment)) throw new Error('Onshore / Offshore must be Onshore or Offshore.');
    if (!isBlank(w.status) && !WELL_STATUSES.includes(w.status)) throw new Error(`Well status must be one of: ${WELL_STATUSES.join(', ')}.`);
    const td = num(w.planned_td_m);
    if (td !== null && td <= 0) throw new Error('Planned total depth must be greater than zero.');
    return this._tx(() => {
      const name = String(w.name).trim();
      const clash = this._get('SELECT id, well_code FROM wells WHERE name = ? AND id IS NOT ?', [name, w.id || null]);
      if (clash) throw new Error(`A well named "${name}" already exists (${clash.well_code}).`);
      if (w.id) {
        this._checkVersion('wells', w.id, w.row_version);
        const cur = this._wellOrThrow(w.id);
        if (cur.archived_at) throw new Error('This well is archived. Restore it before editing.');
      }
      const vals = {
        name,
        well_number: str(w.well_number),
        rig_id: this._lookupId('rigs', w.rig_name),
        client_id: this._lookupId('clients', w.client_name),
        operator: str(w.client_name),
        contractor_id: this._lookupId('contractors', w.contractor_name),
        field: str(w.field),
        location: str(w.location),
        country: str(w.country),
        contract_ref: str(w.contract_ref),
        well_type: str(w.well_type),
        environment: str(w.environment),
        planned_spud_date: str(w.planned_spud_date),
        planned_td_m: td,
        status: str(w.status) || 'Planned',
        engineer_id: this._personId(w.engineer_name),
        engineers: str(w.engineer_name) || null,
        unit_profile_id: num(w.unit_profile_id) || this._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'"),
        notes: str(w.notes),
      };
      const cols = Object.keys(vals);
      let id = w.id;
      if (id) {
        const before = this.getWellMaster(id);
        this._run(`UPDATE wells SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
          [...Object.values(vals), this._user(), id]);
        const changed = cols.filter((c) => String(before[c] ?? '') !== String(vals[c] ?? ''));
        if (changed.length) {
          this._audit({ well_id: id, module: 'well', action: 'update', entity: 'wells', entity_id: id, details: { changed: Object.fromEntries(changed.map((c) => [c, { from: before[c], to: vals[c] }])) } });
          this._touchModule(id, 'well');
        }
      } else {
        const code = this._newWellCode();
        id = this._run(`INSERT INTO wells(${cols.join(', ')}, well_code, setup_status, created_by, updated_at, updated_by) VALUES (${cols.map(() => '?').join(', ')}, ?, 'Draft', ?, datetime('now','localtime'), ?)`,
          [...Object.values(vals), code, this._user(), this._user()]);
        this._initWellDefaults(id);
        this._audit({ well_id: id, module: 'well', action: 'create', entity: 'wells', entity_id: id, details: { well_code: code, name } });
        this._touchModule(id, 'well');
      }
      return id;
    });
  },

  // Every new well starts with the default currency so the currency step has a sensible base.
  _initWellDefaults(id) {
    const cur = (this.getSettings().currency || 'USD').toUpperCase();
    const code = this._scalar('SELECT code FROM currencies WHERE code = ?', [cur]) || 'USD';
    this._run('INSERT OR IGNORE INTO well_currency_config(well_id, default_currency, reporting_currency, created_by) VALUES (?,?,?,?)', [id, code, code, this._user()]);
    this._run('INSERT OR IGNORE INTO well_currencies(well_id, code) VALUES (?,?)', [id, code]);
  },

  archiveWell(id, reason = '') {
    return this._tx(() => {
      const w = this._wellOrThrow(id);
      if (w.archived_at) return true;
      this._run("UPDATE wells SET archived_at = datetime('now','localtime'), status = 'Archived', updated_by = ?, row_version = row_version + 1 WHERE id = ?", [this._user(), id]);
      this._audit({ well_id: id, module: 'well', action: 'archive', entity: 'wells', entity_id: id, details: { reason, previous_status: w.status } });
      return true;
    });
  },
  restoreWell(id) {
    return this._tx(() => {
      const w = this._wellOrThrow(id);
      const prev = this._get("SELECT details FROM audit_log WHERE well_id = ? AND action = 'archive' ORDER BY id DESC LIMIT 1", [id]);
      const status = prev ? (JSON.parse(prev.details || '{}').previous_status || 'Completed') : 'Completed';
      this._run('UPDATE wells SET archived_at = NULL, status = ?, updated_by = ?, row_version = row_version + 1 WHERE id = ?', [status, this._user(), id]);
      this._audit({ well_id: id, module: 'well', action: 'restore', entity: 'wells', entity_id: id });
      return w.id;
    });
  },

  // Copies the configuration of a well into a new well. Well-specific programmes, surveys and
  // formations are copied only when asked, as new draft revisions (never as approved).
  duplicateWell(sourceId, { name, include = {} } = {}) {
    const src = this.getWellMaster(sourceId);
    if (!src) throw new Error('Well not found.');
    if (isBlank(name)) throw new Error('Name for the new well is required.');
    return this._tx(() => {
      const id = this.saveWellMaster({ ...src, id: null, row_version: null, name, status: 'Planned', planned_spud_date: null, well_number: null });
      this._run('UPDATE wells SET duplicated_from = ? WHERE id = ?', [sourceId, id]);
      const copyRows = (table, keyCol, extraChildren) => {
        for (const row of this._all(`SELECT * FROM ${table} WHERE well_id = ? AND deleted_at IS NULL ORDER BY sort, id`, [sourceId])) {
          const { id: oldId, well_id, created_at, updated_at, row_version, ...rest } = row;
          const cols = Object.keys(rest);
          const newId = this._run(`INSERT INTO ${table}(well_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, [id, ...Object.values({ ...rest, created_by: this._user(), updated_by: this._user() })]);
          if (extraChildren) extraChildren(oldId, newId);
        }
      };
      copyRows('mud_pits');
      copyRows('mud_pumps', null, (o, n) => {
        const s = this._get('SELECT * FROM pump_specifications WHERE pump_id = ?', [o]);
        if (s) { const { pump_id, ...r } = s; this._run(`INSERT INTO pump_specifications(pump_id, ${Object.keys(r).join(',')}) VALUES (?, ${Object.keys(r).map(() => '?').join(',')})`, [n, ...Object.values(r)]); }
      });
      copyRows('shale_shakers', null, (o, n) => {
        for (const sc of this._all('SELECT * FROM shaker_screens WHERE shaker_id = ?', [o])) {
          const { id: _i, shaker_id, ...r } = sc;
          this._run(`INSERT INTO shaker_screens(shaker_id, ${Object.keys(r).join(',')}) VALUES (?, ${Object.keys(r).map(() => '?').join(',')})`, [n, ...Object.values(r)]);
        }
      });
      copyRows('solids_control_equipment');
      for (const wp of this._all('SELECT product_id, unit_price, currency, min_stock, status FROM well_products WHERE well_id = ?', [sourceId])) {
        this._run('INSERT OR IGNORE INTO well_products(well_id, product_id, unit_price, currency, min_stock, status, created_by) VALUES (?,?,?,?,?,?,?)', [id, wp.product_id, wp.unit_price, wp.currency, wp.min_stock, wp.status, this._user()]);
      }
      for (const f of this._all('SELECT revision_id FROM well_formulations WHERE well_id = ?', [sourceId])) this._run('INSERT OR IGNORE INTO well_formulations VALUES (?,?)', [id, f.revision_id]);
      const cc = this._get('SELECT * FROM well_currency_config WHERE well_id = ?', [sourceId]);
      if (cc) {
        this._run('UPDATE well_currency_config SET default_currency = ?, reporting_currency = ? WHERE well_id = ?', [cc.default_currency, cc.reporting_currency, id]);
        this._run('DELETE FROM well_currencies WHERE well_id = ?', [id]);
        for (const c of this._all('SELECT code FROM well_currencies WHERE well_id = ?', [sourceId])) this._run('INSERT INTO well_currencies VALUES (?,?)', [id, c.code]);
      }
      if (include.programmes) {
        this._copyRevision('drilling_programmes', 'drilling_programme_sections', 'programme_id', sourceId, id);
        this._copyRevision('mud_programmes', 'mud_programme_intervals', 'programme_id', sourceId, id);
      }
      if (include.survey) this._copyRevision('directional_surveys', 'survey_stations', 'survey_id', sourceId, id);
      if (include.formations) this._copyRevision('formation_sets', 'formations', 'set_id', sourceId, id);
      for (const m of ['pits', 'pumps', 'solids', 'inventory', 'currency', 'units', 'obm']) this._touchModule(id, m);
      this._audit({ well_id: id, module: 'well', action: 'duplicate', entity: 'wells', entity_id: id, details: { from: src.well_code, include } });
      return id;
    });
  },
  _copyRevision(table, childTable, fk, fromWell, toWell) {
    const cur = this._currentRevision(table, fromWell);
    if (!cur) return null;
    const { id: oldId, well_id, revision_no, status, approved_by, approved_at, superseded_at, created_at, updated_at, row_version, import_batch_id, file_id, ...rest } = cur;
    const cols = Object.keys(rest).filter((c) => c !== 'source');
    const newId = this._run(`INSERT INTO ${table}(well_id, revision_no, status, source, ${cols.join(',')}) VALUES (?, 1, 'Draft', 'copied', ${cols.map(() => '?').join(',')})`,
      [toWell, ...cols.map((c) => (c === 'created_by' || c === 'updated_by' ? this._user() : rest[c]))]);
    for (const ch of this._all(`SELECT * FROM ${childTable} WHERE ${fk} = ?`, [oldId])) {
      const { id: _i, [fk]: _f, ...r } = ch;
      this._run(`INSERT INTO ${childTable}(${fk}, ${Object.keys(r).join(',')}) VALUES (?, ${Object.keys(r).map(() => '?').join(',')})`, [newId, ...Object.values(r)]);
    }
    return newId;
  },

  wellHistory(id) {
    return {
      audit: this.auditLog({ wellId: id, limit: 500 }),
      revisions: this._all('SELECT id, revision_no, kind, note, created_at, created_by FROM config_revisions WHERE well_id = ? ORDER BY revision_no DESC', [id]),
      imports: this._all(`SELECT b.*, f.original_name FROM import_batches b LEFT JOIN import_files f ON f.id = b.file_id
        WHERE b.well_id = ? ORDER BY b.id DESC`, [id]),
    };
  },
  getConfigRevision(id) {
    const r = this._get('SELECT * FROM config_revisions WHERE id = ?', [id]);
    if (r) r.snapshot = JSON.parse(r.snapshot);
    return r;
  },
};

const perms = {
  wellLookups: 'read', listWellMasters: 'read', getWellMaster: 'read', saveWellMaster: 'edit',
  archiveWell: 'approve', restoreWell: 'approve', duplicateWell: 'edit', wellHistory: 'read', getConfigRevision: 'read',
};

module.exports = { methods, perms, WELL_STATUSES, WELL_TYPES, ENVIRONMENTS };
