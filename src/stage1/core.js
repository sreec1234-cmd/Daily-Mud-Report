'use strict';
// Stage 1 core: migration v2, users and roles, audit log, revision and status helpers.
const crypto = require('crypto');
const { V2_SQL, V3_SQL, V4_SQL, FLUID_TYPES, ROLES, CURRENCIES, LITHOLOGIES, MODULES } = require('./schema');
const Units = require('../services/units');

const isBlank = (v) => v === undefined || v === null || v === '';
const num = (v) => (isBlank(v) || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v) => (isBlank(v) ? null : String(v).trim());
// Local time with milliseconds, strictly increasing within this process, so "changed after validated"
// comparisons are exact even for edits made in the same second.
let lastStamp = 0;
const nowIso = () => {
  let t = Date.now();
  if (t <= lastStamp) t = lastStamp + 1;
  lastStamp = t;
  const d = new Date(t);
  const p = (x, n = 2) => String(x).padStart(n, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

// Role → what it may do. Higher roles include the lower ones.
const ROLE_RANK = { viewer: 1, engineer: 2, approver: 3, admin: 4 };
const PERM_RANK = { read: 1, edit: 2, approve: 3, admin: 4 };

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

function migrateV3(mdb) {
  const db = mdb.db;
  db.exec(V3_SQL);
  FLUID_TYPES.forEach(([name, code, color], i) => db.run('INSERT INTO fluid_types(name, code, color, sort, builtin) VALUES (?,?,?,?,1)', [name, code, color, i]));
}

function migrateV5(mdb) {
  const { V5_SQL, SI_UNITS } = require('../stage2/schema');
  mdb.db.exec(V5_SQL);
  const si = mdb._scalar("SELECT id FROM unit_profiles WHERE kind = 'si' AND builtin = 1");
  if (si) for (const [q, u] of SI_UNITS) mdb.db.run('INSERT OR IGNORE INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [si, q, u]);
}

function migrateV6(mdb) {
  const { V6_SQL, SI_UNITS_V6 } = require('../stage2/schema');
  mdb.db.exec(V6_SQL);
  const si = mdb._scalar("SELECT id FROM unit_profiles WHERE kind = 'si' AND builtin = 1");
  if (si) for (const [q, u] of SI_UNITS_V6) mdb.db.run('INSERT OR IGNORE INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [si, q, u]);
}

function migrateV7(mdb) {
  mdb.db.exec(require('../stage2/wellpath').V7_SQL);
}

function migrateV8(mdb) {
  mdb.db.exec(require('../stage2/reportpumps').V8_SQL);
}

function migrateV9(mdb) {
  mdb.db.exec(require('../stage2/reportsolids').V9_SQL);
}

function migrateV10(mdb) {
  mdb.db.exec(require('../stage2/reportinventory').V10_SQL);
}

function migrateV11(mdb) {
  mdb.db.exec(require('../stage2/reportfluids').V11_SQL);
}

function migrateV12(mdb) {
  mdb.db.exec(require('../stage2/reportfluids').V12_SQL);
}

function migrateV13(mdb) {
  mdb.db.exec(require('../stage2/recap').V13_SQL);
}

function migrateV14(mdb) {
  mdb.db.exec(require('../stage2/concentration').V14_SQL);
}

function migrateV15(mdb) {
  mdb.db.exec(require('../stage2/txhistory').V15_SQL);
}

function migrateV17(mdb) {
  mdb.db.exec(require('../stage2/tankroles').V17_SQL);
}

// Version 24: product mixing on the report (13.0 → 14.0), oil on cuttings by retort, and the stabilizer, crossover,
// drilling jar and sub databases of the Drill String Master.
function migrateV26(mdb) {
  mdb.db.exec(require('../stage2/decimals').V26_SQL);
}
// Version 27: the 17.0 remarks with their formatting.
function migrateV27(mdb) {
  mdb.db.exec(require('../stage2/dmr').V27_SQL);
}
// 16.0 Hydraulics: the surface equipment case (pressure loss of standpipe, hose, swivel and kelly / top drive).
function migrateV31(mdb) {
  mdb.db.exec(require('../stage2/hydraulics').V31_SQL);
}
// The second fluid of 10.0 Mud properties.
function migrateV30(mdb) {
  mdb.db.exec(require('../stage2/reportfluids').V30_SQL);
}
function migrateV29(mdb) {
  mdb.db.exec(require('../stage2/reportfluids').V29_SQL);
}
function migrateV28(mdb) {
  mdb.db.exec(require('../stage2/mud').V28_SQL);
}
function migrateV25(mdb) {
  require('../stage2/tubulars').migrateV25(mdb);
}
function migrateV24(mdb) {
  mdb.db.exec(require('../stage2/mixing').V24_SQL);
  require('../stage2/tubulars').migrateV24(mdb);
}
function migrateV23(mdb) {
  mdb.db.exec(require('./pits').V23_SQL);
}
function migrateV22(mdb) {
  require('../stage2/tubulars').migrateV22(mdb);
}
function migrateV21(mdb) {
  mdb.db.exec(require('../stage2/equalize').V21_SQL);
}
function migrateV20(mdb) {
  mdb.db.exec(require('../stage2/reportinventory').V20_SQL);
  mdb.db.exec(require('../stage2/logos').V20_SQL);
}

function migrateV19(mdb) {
  mdb.db.exec(require('../stage2/dmr').V19_SQL);
}

function migrateV18(mdb) {
  mdb.db.exec(require('../stage2/wellprofile').V18_SQL);
}

function migrateV16(mdb) {
  const { V16_SQL, SI_UNITS_V16 } = require('../stage2/hydraulics');
  mdb.db.exec(V16_SQL);
  const si = mdb._scalar("SELECT id FROM unit_profiles WHERE kind = 'si' AND builtin = 1");
  if (si) for (const [q, u] of SI_UNITS_V16) mdb.db.run('INSERT OR IGNORE INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [si, q, u]);
}

function migrateV4(mdb) {
  mdb.db.exec(V4_SQL);
}

function migrateV2(mdb) {
  const db = mdb.db;
  db.exec(V2_SQL);
  for (const [code, name, description] of ROLES) db.run('INSERT INTO roles(code, name, description) VALUES (?,?,?)', [code, name, description]);
  for (const [code, name, symbol, decimals] of CURRENCIES) db.run('INSERT INTO currencies(code, name, symbol, decimals) VALUES (?,?,?,?)', [code, name, symbol, decimals]);
  for (const [name, color, pattern] of LITHOLOGIES) db.run('INSERT INTO lithologies(name, color, pattern) VALUES (?,?,?)', [name, color, pattern]);
  for (const [kind, name] of [['oilfield', 'Oilfield'], ['si', 'SI']]) {
    db.run('INSERT INTO unit_profiles(name, kind, builtin) VALUES (?,?,1)', [name, kind]);
    const pid = mdb._scalar('SELECT last_insert_rowid()');
    for (const [q, u] of Object.entries(Units.PROFILES[kind])) db.run('INSERT INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [pid, q, u]);
  }
  const oilfieldId = mdb._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'");

  // Products: categories become rows, status mirrors the existing active flag.
  const settings = Object.fromEntries(mdb._all('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
  for (const r of mdb._all("SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND category <> ''")) {
    db.run('INSERT OR IGNORE INTO product_categories(name) VALUES (?)', [r.category]);
  }
  db.run(`UPDATE products SET category_id = (SELECT id FROM product_categories c WHERE c.name = products.category),
          status = CASE WHEN active = 1 THEN 'Active' ELSE 'Inactive' END,
          currency = ?, created_at = datetime('now','localtime'), updated_at = datetime('now','localtime'),
          density_kgm3 = CASE WHEN sg IS NOT NULL THEN sg * 1000 END`, [settings.currency || 'USD']);

  // Existing wells: give each a Well ID, keep their units on record (values are NOT converted),
  // and mark the setup as Legacy so daily reporting carries on unchanged.
  const legacy = JSON.stringify({ mud_weight: settings.mw_unit || 'pcf', depth: settings.depth_unit || 'ft', volume: settings.volume_unit || 'bbl', currency: settings.currency || 'USD', note: 'Daily report values entered before v2 are stored in these units.' });
  const wells = mdb._all('SELECT id, created_at, operator FROM wells ORDER BY id');
  const counters = {};
  for (const w of wells) {
    const year = String(w.created_at || '').slice(0, 4) || String(new Date().getFullYear());
    counters[year] = (counters[year] || 0) + 1;
    let clientId = null;
    if (!isBlank(w.operator)) {
      db.run('INSERT OR IGNORE INTO clients(name) VALUES (?)', [String(w.operator).trim()]);
      clientId = mdb._scalar('SELECT id FROM clients WHERE name = ?', [String(w.operator).trim()]);
    }
    const hasReports = mdb._scalar('SELECT COUNT(*) FROM reports WHERE well_id = ?', [w.id]) > 0;
    db.run(`UPDATE wells SET well_code = ?, legacy_units = ?, setup_status = 'Legacy', status = ?, client_id = ?,
            unit_profile_id = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
    [`WL-${year}-${String(counters[year]).padStart(4, '0')}`, legacy, hasReports ? 'Drilling' : 'Planned', clientId, oilfieldId, w.id]);
  }
}

const coreMethods = {
  // ---------- session ----------
  _user() { return this.session ? this.session.username : 'system'; },
  _can(perm) {
    if (!this.session) return false;
    const rank = Math.max(0, ...this.session.roles.map((r) => ROLE_RANK[r] || 0));
    return rank >= (PERM_RANK[perm] || 99);
  },
  _require(perm) {
    if (!this._can(perm)) throw new Error(`Your role does not allow this (${perm} permission needed).`);
  },

  authStatus() {
    return { needsSetup: this._scalar('SELECT COUNT(*) FROM users') === 0, user: this.session || null, recovery: !!this._recovery };
  },
  // Password recovery: only when the program was started on this computer with --reset-password
  // (the "Reset password" shortcut). The window cannot switch it on. One reset, then it switches off.
  recoverPassword({ username, password }) {
    if (!this._recovery) throw new Error('Password reset is only possible when the program is started with the Reset password shortcut.');
    const u = this._get(`SELECT x.* FROM users x JOIN user_roles ur ON ur.user_id = x.id JOIN roles r ON r.id = ur.role_id
      WHERE r.code = 'admin' AND x.username = ?`, [String(username || '').trim()]);
    if (!u) throw new Error('No administrator has that username.');
    this._checkPassword(password);
    const h = hashPassword(password);
    this._tx(() => {
      this._run("UPDATE users SET password_hash = ?, password_salt = ?, active = 1, updated_at = datetime('now','localtime'), updated_by = 'recovery', row_version = row_version + 1 WHERE id = ?",
        [h.hash, h.salt, u.id]);
      this._run('INSERT INTO audit_log(user_id, username, module, action, entity, entity_id, details) VALUES (?,?,?,?,?,?,?)',
        [u.id, 'recovery', 'users', 'password-reset', 'users', u.id, JSON.stringify({ username: u.username, method: 'reset-password start' })]);
    });
    this._recovery = false;
    return true;
  },
  recoveryAdmins() {
    if (!this._recovery) throw new Error('Password reset is not active.');
    return this._all(`SELECT DISTINCT x.username, x.full_name, x.active FROM users x JOIN user_roles ur ON ur.user_id = x.id JOIN roles r ON r.id = ur.role_id
      WHERE r.code = 'admin' ORDER BY x.username`);
  },
  createFirstAdmin({ username, full_name, password }) {
    if (this._scalar('SELECT COUNT(*) FROM users') > 0) throw new Error('An administrator already exists. Sign in instead.');
    this._checkPassword(password);
    const id = this._tx(() => this._insertUser({ username, full_name, password, roles: ['admin'] }));
    return this.login({ username, password, _id: id });
  },
  _checkPassword(pw) {
    if (!pw || String(pw).length < 6) throw new Error('Password must be at least 6 characters.');
  },
  _insertUser({ username, full_name, password, roles }) {
    if (isBlank(username) || isBlank(full_name)) throw new Error('Username and full name are required.');
    const { hash, salt } = hashPassword(password);
    const id = this._run('INSERT INTO users(username, full_name, password_hash, password_salt, created_by, updated_by) VALUES (?,?,?,?,?,?)',
      [String(username).trim(), String(full_name).trim(), hash, salt, this._user(), this._user()]);
    this._setRoles(id, roles);
    this._audit({ module: 'users', action: 'create', entity: 'users', entity_id: id, details: { username, roles } });
    return id;
  },
  _setRoles(userId, roles) {
    const list = (roles || []).filter((r) => r in ROLE_RANK);
    if (!list.length) throw new Error('A user needs at least one role.');
    this._run('DELETE FROM user_roles WHERE user_id = ?', [userId]);
    for (const r of list) this._run('INSERT INTO user_roles(user_id, role_id) SELECT ?, id FROM roles WHERE code = ?', [userId, r]);
  },
  login({ username, password }) {
    const u = this._get('SELECT * FROM users WHERE username = ? AND active = 1', [String(username || '').trim()]);
    const fail = new Error('Wrong username or password.');
    if (!u) throw fail;
    const { hash } = hashPassword(password, u.password_salt);
    if (!crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(u.password_hash, 'hex'))) throw fail;
    const roles = this._all('SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', [u.id]).map((r) => r.code);
    this.session = { id: u.id, username: u.username, full_name: u.full_name, roles };
    this._tx(() => {
      this._run("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?", [u.id]);
      this._audit({ module: 'users', action: 'login', entity: 'users', entity_id: u.id });
    });
    return this.session;
  },
  logout() {
    if (this.session) this._tx(() => this._audit({ module: 'users', action: 'logout', entity: 'users', entity_id: this.session.id }));
    this.session = null;
    return true;
  },
  listUsers() {
    return this._all(`SELECT u.id, u.username, u.full_name, u.active, u.last_login_at, u.created_at,
      (SELECT GROUP_CONCAT(r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS roles
      FROM users u ORDER BY u.username`).map((u) => ({ ...u, roles: u.roles ? u.roles.split(',') : [] }));
  },
  listRoles() { return this._all('SELECT code, name, description FROM roles ORDER BY id'); },
  saveUser(u) {
    return this._tx(() => {
      if (!u.id) {
        this._checkPassword(u.password);
        return this._insertUser(u);
      }
      if (u.id === this.session.id && u.active === false) throw new Error('You cannot deactivate your own account.');
      this._run("UPDATE users SET full_name = ?, active = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?",
        [String(u.full_name).trim(), u.active === false ? 0 : 1, this._user(), u.id]);
      if (u.roles) {
        const adminsLeft = this._scalar(`SELECT COUNT(*) FROM users x JOIN user_roles ur ON ur.user_id = x.id JOIN roles r ON r.id = ur.role_id
          WHERE r.code = 'admin' AND x.active = 1 AND x.id <> ?`, [u.id]);
        if (!u.roles.includes('admin') && adminsLeft === 0) throw new Error('At least one active administrator is needed.');
        this._setRoles(u.id, u.roles);
      }
      if (u.password) {
        this._checkPassword(u.password);
        const { hash, salt } = hashPassword(u.password);
        this._run('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?', [hash, salt, u.id]);
      }
      this._audit({ module: 'users', action: 'update', entity: 'users', entity_id: u.id, details: { roles: u.roles, active: u.active, password_changed: !!u.password } });
      return u.id;
    });
  },
  changeOwnPassword({ current, next }) {
    const u = this._get('SELECT * FROM users WHERE id = ?', [this.session.id]);
    const { hash } = hashPassword(current, u.password_salt);
    if (hash !== u.password_hash) throw new Error('Current password is wrong.');
    this._checkPassword(next);
    const h = hashPassword(next);
    return this._tx(() => {
      this._run('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?', [h.hash, h.salt, u.id]);
      this._audit({ module: 'users', action: 'password', entity: 'users', entity_id: u.id });
      return true;
    });
  },

  // ---------- audit ----------
  _audit({ well_id = null, module = null, action, entity = null, entity_id = null, details = null }) {
    this._run('INSERT INTO audit_log(user_id, username, well_id, module, action, entity, entity_id, details) VALUES (?,?,?,?,?,?,?,?)',
      [this.session ? this.session.id : null, this._user(), well_id, module, action, entity, entity_id, details ? JSON.stringify(details) : null]);
  },
  auditLog({ wellId = null, module = null, limit = 200 } = {}) {
    const where = []; const params = [];
    if (wellId) { where.push('well_id = ?'); params.push(wellId); }
    if (module) { where.push('module = ?'); params.push(module); }
    return this._all(`SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`, [...params, limit])
      .map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null }));
  },

  // Called by every write to a well's configuration: marks the module as changed and,
  // if the setup was approved, sends it back for validation (approved data is never silently changed).
  _touchModule(wellId, module) {
    if (!wellId) return;
    this._run(`INSERT INTO well_config_status(well_id, module, data_changed_at, updated_by) VALUES (?,?,?,?)
      ON CONFLICT(well_id, module) DO UPDATE SET data_changed_at = excluded.data_changed_at, updated_by = excluded.updated_by`,
    [wellId, module, nowIso(), this._user()]);
    const w = this._get('SELECT setup_status FROM wells WHERE id = ?', [wellId]);
    if (w && w.setup_status === 'Approved') {
      this._run("UPDATE wells SET setup_status = 'Validation Required' WHERE id = ?", [wellId]);
      this._audit({ well_id: wellId, module, action: 'setup-reopened', details: { reason: `${module} changed after approval` } });
    }
  },
  // Formats a depth (stored in m) in the well's display unit, for messages.
  _fmtDepth(wellId) {
    const Units = require('../services/units');
    const u = this.wellUnits(wellId || null).units.depth;
    return (v) => `${Units.format(v, 'depth', u, 2)} ${Units.label(u)}`;
  },
  _wellOrThrow(wellId) {
    const w = this._get('SELECT * FROM wells WHERE id = ?', [wellId]);
    if (!w) throw new Error('Well not found.');
    return w;
  },
  // Optimistic concurrency: refuse a save based on an out-of-date copy.
  _checkVersion(table, id, rowVersion) {
    if (isBlank(rowVersion)) return;
    const cur = this._scalar(`SELECT row_version FROM ${table} WHERE id = ?`, [id]);
    if (cur !== null && Number(cur) !== Number(rowVersion)) {
      throw new Error('This record was changed by someone else since you opened it. Reload and try again.');
    }
  },

  // ---------- revisions ----------
  // Generic helpers for revisioned datasets (header tables with well_id, revision_no, status).
  _nextRevisionNo(table, wellId) {
    return (this._scalar(`SELECT MAX(revision_no) FROM ${table} WHERE well_id = ?`, [wellId]) || 0) + 1;
  },
  _revisionOrThrow(table, id) {
    const r = this._get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!r) throw new Error('Revision not found.');
    return r;
  },
  _assertDraft(table, id) {
    const r = this._revisionOrThrow(table, id);
    if (r.status !== 'Draft') throw new Error(`Revision ${r.revision_no} is ${r.status.toLowerCase()} and cannot be edited. Create a new revision instead.`);
    return r;
  },
  _approveRevision(table, id, module) {
    const r = this._assertDraft(table, id);
    this._run(`UPDATE ${table} SET status = 'Superseded', superseded_at = datetime('now','localtime') WHERE well_id = ? AND status = 'Approved'`, [r.well_id]);
    this._run(`UPDATE ${table} SET status = 'Approved', approved_by = ?, approved_at = datetime('now','localtime'), updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
      [this._user(), this._user(), id]);
    this._audit({ well_id: r.well_id, module, action: 'approve', entity: table, entity_id: id, details: { revision_no: r.revision_no } });
    this._touchModule(r.well_id, module);
  },
  // The revision that counts for a well: the approved one, else the newest draft.
  _currentRevision(table, wellId) {
    return this._get(`SELECT * FROM ${table} WHERE well_id = ? AND status <> 'Superseded'
      ORDER BY CASE status WHEN 'Approved' THEN 0 ELSE 1 END, revision_no DESC LIMIT 1`, [wellId]);
  },
};

// Builds the standard methods for a revisioned, well-scoped dataset (drilling programme, mud programme,
// survey, formations): list, get, create draft, save rows (draft only), approve, delete draft.
function revisioned({ module, table, childTable, fk, cols, order = 'sort, id', prepareRows, afterSave, afterEditApproved, label, copyHeader = [] }) {
  return {
    list(wellId) {
      return this._all(`SELECT h.*, (SELECT COUNT(*) FROM ${childTable} WHERE ${fk} = h.id) AS rows, f.original_name AS file_name
        FROM ${table} h LEFT JOIN import_files f ON f.id = h.file_id WHERE h.well_id = ? ORDER BY h.revision_no DESC`, [wellId]);
    },
    get(id) {
      const h = this._get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
      if (!h) return null;
      h.rows = this._all(`SELECT * FROM ${childTable} WHERE ${fk} = ? ORDER BY ${order}`, [id]);
      return h;
    },
    current(wellId) {
      const h = this._currentRevision(table, wellId);
      if (!h) return null;
      h.rows = this._all(`SELECT * FROM ${childTable} WHERE ${fk} = ? ORDER BY ${order}`, [h.id]);
      return h;
    },
    // New draft revision; copies rows from an existing revision when fromId is given.
    create(wellId, { fromId = null, title = null, source = 'manual', importBatchId = null, fileId = null, extra = {} } = {}) {
      return this._tx(() => {
        const w = this._wellOrThrow(wellId);
        if (w.archived_at) throw new Error('This well is archived.');
        const draft = this._get(`SELECT revision_no FROM ${table} WHERE well_id = ? AND status = 'Draft'`, [wellId]);
        if (draft && source === 'manual') throw new Error(`Revision ${draft.revision_no} is still a draft. Edit or delete it before starting another.`);
        const no = this._nextRevisionNo(table, wellId);
        const hcols = ['well_id', 'revision_no', 'status', 'title', 'source', 'import_batch_id', 'file_id', 'created_by', 'updated_by', ...Object.keys(extra)];
        const hvals = [wellId, no, 'Draft', title, source, importBatchId, fileId, this._user(), this._user(), ...Object.values(extra)];
        const id = this._run(`INSERT INTO ${table}(${hcols.join(',')}) VALUES (${hcols.map(() => '?').join(',')})`, hvals);
        if (fromId) {
          // Header values that belong with the rows (for example a survey's report details) go with them.
          if (copyHeader.length) this._run(`UPDATE ${table} SET ${copyHeader.map((c) => `${c} = (SELECT ${c} FROM ${table} WHERE id = ?)`).join(', ')} WHERE id = ?`, [...copyHeader.map(() => fromId), id]);
          for (const r of this._all(`SELECT * FROM ${childTable} WHERE ${fk} = ?`, [fromId])) {
            const vals = cols.map((c) => r[c] ?? null);
            this._run(`INSERT INTO ${childTable}(${fk}, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, [id, ...vals]);
          }
        }
        this._audit({ well_id: wellId, module, action: 'create-revision', entity: table, entity_id: id, details: { revision_no: no, from: fromId, source } });
        this._touchModule(wellId, module);
        return id;
      });
    },
    // Replaces the rows of a DRAFT revision. Approved revisions are never edited.
    saveRows(id, rows, header = {}) {
      return this._tx(() => {
        const h = this._assertDraft(table, id);
        const prepared = prepareRows ? prepareRows.call(this, rows, h) : rows;
        this._run(`DELETE FROM ${childTable} WHERE ${fk} = ?`, [id]);
        prepared.forEach((r, i) => {
          const vals = cols.map((c) => (c === 'sort' ? i : r[c] === '' || r[c] === undefined ? null : r[c]));
          this._run(`INSERT INTO ${childTable}(${fk}, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, [id, ...vals]);
        });
        const hset = Object.entries(header).filter(([k]) => ['title', 'notes', 'vs_azimuth_deg'].includes(k));
        this._run(`UPDATE ${table} SET ${hset.map(([k]) => `${k} = ?,`).join(' ')} updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
          [...hset.map(([, v]) => (v === '' ? null : v)), this._user(), id]);
        if (afterSave) afterSave.call(this, id);
        this._audit({ well_id: h.well_id, module, action: 'save-revision', entity: table, entity_id: id, details: { revision_no: h.revision_no, rows: prepared.length } });
        this._touchModule(h.well_id, module);
        return id;
      });
    },
    // Edits the APPROVED revision in place (corrections such as a missing hole size or mud weight). Rows keep their
    // ids, so daily reports that point at an interval keep pointing at it; rows sent without an id are added and rows
    // left out are removed. Every change is written to the audit log with its old and new values, and the well's setup
    // goes back to "Validation Required" like any other change after approval.
    editApproved(id, rows, header = {}) {
      return this._tx(() => {
        const h = this._revisionOrThrow(table, id);
        if (h.status !== 'Approved') throw new Error(`Revision ${h.revision_no} is ${h.status.toLowerCase()}. Only the approved revision is edited this way; save a draft with Save draft.`);
        const w = this._wellOrThrow(h.well_id);
        if (w.archived_at) throw new Error('This well is archived.');
        const prepared = prepareRows ? prepareRows.call(this, rows.map((r) => ({ ...r })), h) : rows;
        if (!prepared.length) throw new Error(`An approved ${label} cannot be left empty.`);
        const before = this._all(`SELECT * FROM ${childTable} WHERE ${fk} = ?`, [id]);
        const byId = new Map(before.map((r) => [r.id, r]));
        const val = (r, c, i) => (c === 'sort' ? i : r[c] === '' || r[c] === undefined ? null : r[c]);
        const same = (a, b) => (a === null || a === undefined ? null : a) === (b === null || b === undefined ? null : b)
          || (a !== null && b !== null && a !== undefined && b !== undefined && a !== '' && b !== '' && !Number.isNaN(Number(a)) && !Number.isNaN(Number(b))
            && Math.abs(Number(a) - Number(b)) <= 1e-7 * Math.max(1, Math.abs(Number(a))));
        const name = (r) => r.hole_section || r.name || (r.md_m !== undefined && r.md_m !== null ? `MD ${r.md_m}` : 'row');
        const changes = [];
        const kept = new Set();
        const editCols = cols.filter((c) => !['sort', 'source', 'seq'].includes(c));
        prepared.forEach((r, i) => {
          const old = r.id ? byId.get(Number(r.id)) : null;
          if (old) {
            kept.add(old.id);
            const diff = {};
            for (const c of editCols) if (c in r && !same(old[c], val(r, c, i))) diff[c] = [old[c] ?? null, val(r, c, i)];
            const src = Object.keys(diff).length && old.source && old.source !== 'manual' ? 'edited' : old.source;
            this._run(`UPDATE ${childTable} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
              [...cols.map((c) => (c === 'source' ? src : c in r || c === 'sort' ? val(r, c, i) : old[c] ?? null)), old.id]);
            if (Object.keys(diff).length) changes.push({ row: name(old), changed: diff });
          } else {
            const nr = { ...r, source: r.source || 'manual' };
            this._run(`INSERT INTO ${childTable}(${fk}, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, [id, ...cols.map((c) => val(nr, c, i))]);
            changes.push({ row: name(nr), added: true });
          }
        });
        for (const old of before) {
          if (kept.has(old.id)) continue;
          this._run(`DELETE FROM ${childTable} WHERE id = ?`, [old.id]);
          changes.push({ row: name(old), removed: true });
        }
        const hset = Object.entries(header).filter(([k]) => ['title', 'notes', 'vs_azimuth_deg'].includes(k) && !same(h[k], header[k] === '' ? null : header[k]));
        for (const [k, v] of hset) changes.push({ header: k, changed: [h[k] ?? null, v === '' ? null : v] });
        if (!changes.length) return { id, changes: 0 };
        this._run(`UPDATE ${table} SET ${hset.map(([k]) => `${k} = ?,`).join(' ')} updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
          [...hset.map(([, v]) => (v === '' ? null : v)), this._user(), id]);
        if (afterSave) afterSave.call(this, id);
        if (afterEditApproved) afterEditApproved.call(this, h, before, id);
        this._audit({ well_id: h.well_id, module, action: 'edit-approved', entity: table, entity_id: id, details: { revision_no: h.revision_no, changes } });
        this._touchModule(h.well_id, module);
        return { id, changes: changes.length };
      });
    },
    approve(id) {
      return this._tx(() => {
        const h = this._revisionOrThrow(table, id);
        const n = this._scalar(`SELECT COUNT(*) FROM ${childTable} WHERE ${fk} = ?`, [id]);
        if (!n) throw new Error(`Cannot approve an empty ${label}.`);
        this._approveRevision(table, id, module);
        return h.well_id;
      });
    },
    deleteDraft(id) {
      return this._tx(() => {
        const h = this._assertDraft(table, id);
        this._run(`DELETE FROM ${table} WHERE id = ?`, [id]);
        this._audit({ well_id: h.well_id, module, action: 'delete-draft', entity: table, entity_id: id, details: { revision_no: h.revision_no } });
        this._touchModule(h.well_id, module);
        return true;
      });
    },
  };
}

const CORE_PERMS = {
  authStatus: 'public', createFirstAdmin: 'public', recoverPassword: 'public', recoveryAdmins: 'public', login: 'public', logout: 'public',
  listUsers: 'admin', listRoles: 'read', saveUser: 'admin', changeOwnPassword: 'read', auditLog: 'read',
};

module.exports = { revisioned, migrateV2, migrateV3, migrateV4, migrateV5, migrateV6, migrateV7, migrateV8, migrateV9, migrateV10, migrateV11, migrateV12, migrateV13, migrateV14, migrateV15, migrateV16, migrateV17, migrateV18, migrateV19, migrateV20, migrateV21, migrateV22, migrateV23, migrateV24, migrateV25, migrateV26, migrateV27, migrateV28, migrateV29, migrateV30, migrateV31, coreMethods, CORE_PERMS, hashPassword, isBlank, num, str, nowIso, MODULES, ROLE_RANK, PERM_RANK };
