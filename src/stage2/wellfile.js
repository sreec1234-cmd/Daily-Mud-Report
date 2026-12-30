'use strict';
// Well file (build 74): everything of one well in one file, to keep as a backup or to open on another computer.
//
// The file is a gzip-compressed copy of the database holding only that well: its setup, all its reports, and the
// products, fluids, engineers, rig… it uses. Nothing of the other wells, no user accounts, no audit log and no import
// files are in it. It carries the schema version, so a file of an older program is upgraded when it is opened.
//
// Importing always adds the well as a new one: no well, product, fluid or engineer already there is changed (only a
// starter product nobody has filled in or used takes the values of the file). Every id
// (tanks, products, sections, pumps…) is given anew, including the ids kept inside texts and JSON (LOOSE below).

const zlib = require('zlib');
const { num } = require('../stage1/core');
const Units = require('../services/units');
const RichText = require('../services/richtext');

const FORMAT = 'dmr-well-file';
const MAX_BYTES = 1024 * 1024 * 1024; // unpacked

// ---------- what belongs to a well ----------
// [table, column, parent]: parents first. The rows of a table belong to the well when the parent row does.
const WELL_TABLES = [
  ['sections', 'well_id', 'wells'], ['mud_pits', 'well_id', 'wells'],
  ['mud_pumps', 'well_id', 'wells'], ['pump_specifications', 'pump_id', 'mud_pumps'],
  ['shale_shakers', 'well_id', 'wells'], ['shaker_screens', 'shaker_id', 'shale_shakers'],
  ['solids_control_equipment', 'well_id', 'wells'], ['equipment_screens', 'equip_id', 'solids_control_equipment'],
  ['directional_surveys', 'well_id', 'wells'], ['survey_stations', 'survey_id', 'directional_surveys'],
  ['actual_survey_settings', 'well_id', 'wells'], ['actual_survey_stations', 'well_id', 'wells'],
  ['drilling_programmes', 'well_id', 'wells'], ['drilling_programme_sections', 'programme_id', 'drilling_programmes'],
  ['mud_programmes', 'well_id', 'wells'], ['mud_programme_intervals', 'programme_id', 'mud_programmes'],
  ['mud_programme_treatments', 'interval_id', 'mud_programme_intervals'],
  ['formation_sets', 'well_id', 'wells'], ['formations', 'set_id', 'formation_sets'],
  ['bha', 'well_id', 'wells'], ['bha_components', 'bha_id', 'bha'],
  ['config_revisions', 'well_id', 'wells'], ['well_config_status', 'well_id', 'wells'], ['well_logos', 'well_id', 'wells'], ['monthly_tickets', 'well_id', 'wells'],
  ['well_currencies', 'well_id', 'wells'], ['well_currency_config', 'well_id', 'wells'],
  ['well_products', 'well_id', 'wells'], ['well_formulations', 'well_id', 'wells'], ['product_conc_config', 'well_id', 'wells'],
  ['well_programme_docs', 'well_id', 'wells'],
  ['reports', 'well_id', 'wells'],
  ...['mud_checks', 'volumes', 'product_usage', 'report_bit', 'report_casing', 'report_dmr', 'report_fluid', 'report_fluid_tx', 'report_hydraulics',
    'report_inventory', 'report_inventory_tx', 'report_mud', 'report_openhole', 'report_pumps', 'report_s2', 'report_solids', 'report_time', 'report_well_fluids']
    .map((t) => [t, 'report_id', 'reports']),
  ['tx_undo_log', 'report_id', 'reports'],
];
// Shared lists: only the rows the well uses go into the file.
const MASTER_TABLES = ['contractors', 'rigs', 'clients', 'personnel', 'unit_profiles', 'fluid_types', 'lithologies', 'product_categories', 'products',
  'obm_formulations', 'obm_formulation_revisions', 'casing_master', 'drillstring_master', 'currencies'];
const MASTER_CHILDREN = ['obm_formulation_components', 'unit_profile_items', 'exchange_rates', 'settings'];
// Never in a well file.
const LEFT_OUT = ['users', 'roles', 'user_roles', 'audit_log', 'import_files', 'import_batches', 'import_rows_rejected', 'engineer_rota'];

// ---------- ids kept without a foreign key ----------
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
const arr = (x) => (Array.isArray(x) ? x : []);
// Changes the JSON of a column through fn; a text that is not JSON stays as it is.
const json = (row, col, fn) => { const v = parse(row[col]); if (v && typeof v === 'object') { const out = fn(v); row[col] = JSON.stringify(out === undefined ? v : out); } };
// A tank id written as text or number; 'hole', 'sys:active', 'active'… are words, not ids.
const loc = (v, M) => {
  if (v === null || v === undefined || !/^\d+$/.test(String(v))) return v;
  const n = M('mud_pits', Number(v));
  if (n === null) return typeof v === 'number' ? null : `gone:${v}`;
  return typeof v === 'number' ? n : String(n);
};
const byLoc = (o, M) => Object.fromEntries(Object.entries(o).map(([k, v]) => [loc(k, M), v]));
const concIds = (x, M) => { for (const c of arr(x)) if (c && num(c.product_id)) c.product_id = M('products', num(c.product_id)); };
const fluidTx = (t, M) => {
  t.from_loc = loc(t.from_loc, M); t.to_loc = loc(t.to_loc, M);
  if (num(t.fluid_id)) t.fluid_id = M('obm_formulation_revisions', num(t.fluid_id));
  json(t, 'conc_json', (v) => concIds(v, M));
};
const LOOSE = {
  report_s2: (r, M) => { if (num(r.interval_id)) r.interval_id = M('mud_programme_intervals', num(r.interval_id)); },
  report_fluid_tx: fluidTx,
  report_fluid: (r, M) => {
    r.fill_loc = loc(r.fill_loc, M);
    json(r, 'measured', (v) => byLoc(v, M));
    json(r, 'roles_json', (v) => byLoc(v, M));
    json(r, 'equal_json', (v) => { for (const g of arr(v.add)) if (g && Array.isArray(g.pits)) g.pits = g.pits.map((p) => loc(p, M)).filter((p) => p !== null); });
    json(r, 'fill_json', (v) => { for (const d of arr(v.dist)) d.loc = loc(d.loc, M); for (const d of arr(v.parts)) d.key = loc(d.key, M); });
    json(r, 'conv_json', (v) => { for (const d of [...arr(v.empty), ...arr(v.fill)]) d.loc = loc(d.loc, M); if (num(v.fluid_id)) v.fluid_id = M('obm_formulation_revisions', num(v.fluid_id)); });
  },
  report_inventory: (r, M) => json(r, 'mixes_json', (v) => { for (const m of arr(v)) { m.tank = loc(m.tank, M); for (const t of arr(m.transfers)) { t.to = loc(t.to, M); if (t.via !== undefined) t.via = loc(t.via, M); } } }),
  report_pumps: (r, M) => json(r, 'pumps_json', (v) => { for (const p of arr(v)) if (num(p.pump_id)) p.pump_id = M('mud_pumps', num(p.pump_id)); }),
  report_solids: (r, M) => json(r, 'data_json', (v) => {
    for (const s of arr(v.shakers)) if (num(s.shaker_id)) s.shaker_id = M('shale_shakers', num(s.shaker_id));
    for (const s of arr(v.equipment)) if (num(s.equip_id)) s.equip_id = M('solids_control_equipment', num(s.equip_id));
  }),
  report_dmr: (r, M) => { for (const c of ['engineering_json', 'services_json']) json(r, c, (v) => { for (const l of arr(v)) if (num(l.section_id)) l.section_id = M('sections', num(l.section_id)); }); },
  tx_undo_log: (r, M) => json(r, 'payload', (t) => {
    if (num(t.section_id)) t.section_id = M('sections', num(t.section_id));
    if (r.kind === 'fluid') { fluidTx(t, M); return; }
    if (num(t.product_id)) t.product_id = M('products', num(t.product_id));
    if (num(t.pit_id)) t.pit_id = M('mud_pits', num(t.pit_id));
  }),
};

// ---------- helpers ----------
const cols = (db, t) => db._all(`PRAGMA table_info(${t})`).map((c) => c.name);
const fks = (db, t) => db._all(`PRAGMA foreign_key_list(${t})`).map((f) => [f.from, f.table]);
const same = (a, b) => {
  const x = a === undefined || a === '' ? null : a; const y = b === undefined || b === '' ? null : b;
  if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  return x === y;
};
const sameOn = (keys, a, b) => keys.every((k) => same(a[k], b[k]));
const lc = (s) => String(s ?? '').trim().toLowerCase();
const unique = (base, taken) => { if (!taken(base)) return base; for (let i = 2; ; i++) if (!taken(`${base} ${i}`)) return `${base} ${i}`; };
const safeName = (s) => String(s || 'well').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'well';
const infoOf = (f) => Object.fromEntries(f._all('SELECT key, value FROM well_file_info').map((r) => [r.key, r.value]));

// What the calculations read from a product: the same values → the product already there is used.
const PRODUCT_CALC = ['name', 'category', 'unit', 'unit_size', 'sg', 'density_kgm3', 'packaging', 'consumption_unit', 'pack_size', 'pack_unit'];
const NOT_COMPARED = new Set(['id', 'formulation_id', 'revision_id', 'product_id', 'import_batch_id', 'status', 'source', 'approved_by', 'approved_at', 'created_at', 'created_by', 'updated_at', 'updated_by', 'row_version']);

const methods = {
  // The well file of a well: { name, bytes, reports }.
  exportWellFile(wellId) {
    const id = Number(wellId);
    const w = this._get('SELECT id, name FROM wells WHERE id = ?', [id]);
    if (!w) throw new Error('Well not found.');
    const f = new this.constructor(this.SQL, null, this.db.export());
    try {
      f.db.run('PRAGMA foreign_keys = OFF');
      f.db.run('BEGIN');
      const used = Object.fromEntries(MASTER_TABLES.map((t) => [t, new Set()]));
      const use = (t, v) => { if (used[t] && v !== null && v !== undefined) used[t].add(v); return v; };
      f.db.run('DELETE FROM wells WHERE id <> ?', [id]);
      for (const [t, col, parent] of WELL_TABLES) f.db.run(`DELETE FROM ${t} WHERE ${col} NOT IN (SELECT id FROM ${parent})`);
      // The shared rows these point to, through foreign keys and through ids kept in texts.
      const scan = (t) => { for (const [col, parent] of fks(f, t)) if (used[parent]) for (const r of f._all(`SELECT DISTINCT ${col} AS v FROM ${t} WHERE ${col} IS NOT NULL`)) use(parent, r.v); };
      const prune = (t) => { const key = t === 'currencies' ? 'code' : 'id'; for (const r of f._all(`SELECT ${key} AS v FROM ${t}`)) if (!used[t].has(r.v)) f.db.run(`DELETE FROM ${t} WHERE ${key} = ?`, [r.v]); };
      for (const t of ['wells', ...WELL_TABLES.map((x) => x[0])]) {
        scan(t);
        if (LOOSE[t]) for (const r of f._all(`SELECT * FROM ${t}`)) LOOSE[t](r, use);
      }
      // Lists that point to other lists: the pointing one first.
      prune('obm_formulation_revisions'); scan('obm_formulation_revisions');
      f.db.run('DELETE FROM obm_formulation_components WHERE revision_id NOT IN (SELECT id FROM obm_formulation_revisions)'); scan('obm_formulation_components');
      prune('products'); scan('products'); prune('rigs'); scan('rigs');
      for (const p of f._all('SELECT currency FROM products WHERE currency IS NOT NULL')) use('currencies', p.currency);
      for (const t of MASTER_TABLES) prune(t);
      f.db.run('DELETE FROM unit_profile_items WHERE profile_id NOT IN (SELECT id FROM unit_profiles)');
      f.db.run('DELETE FROM exchange_rates WHERE base_code NOT IN (SELECT code FROM currencies) OR quote_code NOT IN (SELECT code FROM currencies)');
      f.db.run('UPDATE personnel SET employee_id = NULL, work_location = NULL, nationality = NULL, notes = NULL');
      // Anything else (accounts, audit log, imports, a table added later and not listed here) is emptied.
      const known = new Set(['wells', ...WELL_TABLES.map((x) => x[0]), ...MASTER_TABLES, ...MASTER_CHILDREN]);
      for (const { name } of f._all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) if (!known.has(name)) f.db.run(`DELETE FROM "${name}"`);
      for (const t of known) {
        for (const [col, parent] of fks(f, t)) if (LEFT_OUT.includes(parent)) f.db.run(`UPDATE ${t} SET ${col} = NULL WHERE ${col} IS NOT NULL`);
        if (cols(f, t).includes('import_batch_id')) f.db.run(`UPDATE ${t} SET import_batch_id = NULL WHERE import_batch_id IS NOT NULL`);
      }
      f.db.run('UPDATE wells SET duplicated_from = NULL');
      const span = f._get('SELECT COUNT(*) AS n, MIN(report_date) AS a, MAX(report_date) AS b FROM reports');
      const info = { format: FORMAT, schema: f._scalar('PRAGMA user_version'), well: w.name, reports: span.n, first_date: span.a, last_date: span.b,
        exported_at: f._scalar("SELECT datetime('now','localtime')"), exported_by: this._user() };
      f.db.run('CREATE TABLE well_file_info (key TEXT PRIMARY KEY, value TEXT)');
      for (const [k, v] of Object.entries(info)) f.db.run('INSERT INTO well_file_info VALUES (?, ?)', [k, v === null ? null : String(v)]);
      f.db.run('COMMIT');
      f.db.run('VACUUM'); // the deleted rows of the other wells leave the file too
      const bytes = zlib.gzipSync(Buffer.from(f.db.export()), { level: 9 });
      this._tx(() => this._audit({ well_id: id, module: 'well', action: 'download-well-file', entity: 'wells', entity_id: id, details: { reports: span.n, bytes: bytes.length } }));
      return { name: `${safeName(w.name)}-${info.exported_at.slice(0, 10)}.dmrwell`, bytes: new Uint8Array(bytes), reports: span.n };
    } finally { f.close(); }
  },

  // Opens the bytes of a well file as a database in memory, upgraded to this program's schema.
  _openWellFile(bytes) {
    const bad = (m) => new Error(m || 'This is not a well file of this program. Choose a .dmrwell file made with "Download well file".');
    const buf = Buffer.from(bytes || []);
    const isDb = (b) => b.subarray(0, 15).toString('latin1') === 'SQLite format 3';
    if (isDb(buf)) throw bad('This is a full database (backup), not a well file. Choose a .dmrwell file made with "Download well file".');
    if (!(buf[0] === 0x1f && buf[1] === 0x8b)) throw bad();
    let raw;
    try { raw = zlib.gunzipSync(buf, { maxOutputLength: MAX_BYTES }); } catch (e) { throw bad('The well file is damaged or not complete. Download it again.'); }
    if (!isDb(raw)) throw bad();
    let probe; let info; let v;
    try {
      probe = new this.SQL.Database(raw);
      info = Object.fromEntries((probe.exec('SELECT key, value FROM well_file_info')[0] || { values: [] }).values);
      v = probe.exec('PRAGMA user_version')[0].values[0][0];
    } catch (e) { throw bad(); } finally { if (probe) probe.close(); }
    if (info.format !== FORMAT) throw bad();
    if (v > this._scalar('PRAGMA user_version')) throw bad('This well file was made with a newer version of the program. Install the latest version, then import it.');
    const f = new this.constructor(this.SQL, null, raw);
    if (f._scalar('SELECT COUNT(*) FROM wells') !== 1) { f.close(); throw bad(); }
    return f;
  },

  // What is in a well file, before importing it.
  wellFileInfo(bytes) {
    const f = this._openWellFile(bytes);
    try {
      const w = f._get('SELECT w.name, w.field, r.name AS rig, c.name AS client FROM wells w LEFT JOIN rigs r ON r.id = w.rig_id LEFT JOIN clients c ON c.id = w.client_id');
      const s = f._get('SELECT COUNT(*) AS n, MIN(report_date) AS a, MAX(report_date) AS b FROM reports');
      const i = infoOf(f);
      const taken = (n) => !!this._get('SELECT id FROM wells WHERE name = ?', [n]);
      return { ...w, reports: s.n, first_date: s.a, last_date: s.b, exported_at: i.exported_at, exported_by: i.exported_by,
        exists: taken(w.name), suggested_name: taken(w.name) ? unique(`${w.name} (imported)`, taken) : w.name };
    } finally { f.close(); }
  },

  // Adds the well of the file as a new well, all or nothing. Returns { id, name, reports, notes }.
  importWellFile(bytes, { name } = {}) {
    const f = this._openWellFile(bytes);
    try { return this._tx(() => this._importWell(f, name)); } finally { f.close(); }
  },

  _importWell(f, newName) {
    const src = f._get('SELECT * FROM wells');
    const name = String(newName === undefined || newName === null ? src.name : newName).trim();
    if (!name) throw new Error('Name for the well is required.');
    if (this._get('SELECT id FROM wells WHERE name = ?', [name])) throw new Error(`A well named "${name}" is already there. Give the imported well another name.`);
    const broken = this._all('PRAGMA foreign_key_check').length;
    const notes = [];
    const maps = {}; // table → Map old id → new id
    const M = (t, v) => { if (v === null || v === undefined) return null; const m = maps[t]; return m && m.has(v) ? m.get(v) : null; };
    const colsOf = {};
    const insert = (t, row) => {
      colsOf[t] = colsOf[t] || cols(this, t);
      const ks = colsOf[t].filter((k) => row[k] !== undefined && k !== 'id');
      return this._run(`INSERT INTO ${t}(${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`, ks.map((k) => row[k]));
    };
    const fkOf = {};
    const remap = (t, row) => {
      for (const [col, parent] of (fkOf[t] = fkOf[t] || fks(this, t))) {
        if (parent === 'currencies' || row[col] === null || row[col] === undefined) continue; // currencies go by code
        row[col] = LEFT_OUT.includes(parent) ? null : M(parent, row[col]);
      }
      if (row.import_batch_id !== undefined) row.import_batch_id = null;
      if (LOOSE[t]) LOOSE[t](row, M);
      return row;
    };
    const rowsOf = (t) => f._all(`SELECT * FROM ${t}`);

    // ----- shared lists: the one already there when it is the same, else added -----
    for (const c of rowsOf('currencies')) this.db.run('INSERT OR IGNORE INTO currencies(code, name, symbol, decimals, active) VALUES (?,?,?,?,?)', [c.code, c.name, c.symbol, c.decimals, c.active]);
    const rates = [];
    for (const r of rowsOf('exchange_rates')) {
      const ex = this._get('SELECT rate FROM exchange_rates WHERE base_code = ? AND quote_code = ? AND effective_date = ?', [r.base_code, r.quote_code, r.effective_date]);
      if (!ex) insert('exchange_rates', r); else if (!same(ex.rate, r.rate)) rates.push(`${r.base_code}/${r.quote_code} ${r.effective_date}`);
    }
    if (rates.length) notes.push(`The exchange rates of this computer were kept where the file has another rate: ${rates.join(', ')}.`);
    const byKey = (t, key) => {
      maps[t] = new Map();
      const have = new Map(this._all(`SELECT * FROM ${t} ORDER BY id DESC`).map((r) => [key(r), r.id]));
      for (const r of rowsOf(t)) { const old = r.id; const k = key(r); if (!have.has(k)) have.set(k, insert(t, remap(t, r))); maps[t].set(old, have.get(k)); }
    };
    for (const t of ['contractors', 'clients', 'rigs', 'fluid_types', 'lithologies', 'product_categories']) byKey(t, (r) => lc(r.name));
    byKey('personnel', (r) => lc(r.full_name));
    byKey('casing_master', (r) => `${r.description}|${r.grade || ''}`);
    byKey('drillstring_master', (r) => r.description);

    // Unit profile: the same name with the same units, else added under the well's name.
    maps.unit_profiles = new Map();
    // The units a profile stands for: a quantity without a line (added by a later version) is in its oilfield unit.
    const items = (db, id) => {
      const u = new Map(Object.entries(Units.PROFILES.oilfield).map(([q, unit]) => [q, `${unit}|`]));
      for (const i of db._all('SELECT quantity, unit, decimals FROM unit_profile_items WHERE profile_id = ?', [id])) u.set(i.quantity, `${i.unit}|${i.decimals ?? ''}`);
      return JSON.stringify([...u].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    };
    for (const p of rowsOf('unit_profiles')) {
      const it = items(f, p.id);
      const ex = this._all('SELECT id, name FROM unit_profiles ORDER BY id').find((x) => (lc(x.name) === lc(p.name) || lc(x.name).startsWith(`${lc(p.name)} (`)) && items(this, x.id) === it);
      let id = ex && ex.id;
      if (!id) {
        const taken = (n) => !!this._get('SELECT id FROM unit_profiles WHERE name = ?', [n]);
        const n = taken(p.name) ? unique(`${p.name} (${name})`, taken) : p.name;
        id = insert('unit_profiles', { ...p, name: n, kind: 'custom', builtin: 0 });
        for (const i of f._all('SELECT * FROM unit_profile_items WHERE profile_id = ?', [p.id])) this._run('INSERT INTO unit_profile_items(profile_id, quantity, unit, decimals) VALUES (?,?,?,?)', [id, i.quantity, i.unit, i.decimals]);
        if (n !== p.name) notes.push(`The unit profile "${p.name}" is different on this computer: the well uses its own, "${n}".`);
      }
      maps.unit_profiles.set(p.id, id);
    }

    // Products: the same code with the same density, package and unit, else added with the well's name in the code.
    maps.products = new Map();
    const mine = this._all('SELECT * FROM products ORDER BY id');
    const priceOf = new Map(); // old id → product of the file, when its price here is different
    const added = [];
    // A starter product never filled in (no price, no density) and used nowhere.
    const blank = (x) => !x.unit_price && !x.density_kgm3 && !x.sg && ['well_products', 'product_usage', 'report_inventory_tx', 'mud_programme_treatments', 'obm_formulation_components', 'product_conc_config']
      .every((t) => !this._scalar(`SELECT 1 FROM ${t} WHERE product_id = ? LIMIT 1`, [x.id]));
    const productCols = cols(this, 'products').filter((k) => !['id', 'code', 'row_version', 'created_at', 'import_batch_id'].includes(k));
    for (const p of rowsOf('products')) {
      let ex = mine.find((x) => (lc(x.code) === lc(p.code) || lc(x.code).startsWith(`${lc(p.code)} (`)) && sameOn(PRODUCT_CALC, x, p));
      const bare = !ex && mine.find((x) => lc(x.code) === lc(p.code));
      if (bare && blank(bare)) {
        const v = remap('products', { ...p });
        this._run(`UPDATE products SET ${productCols.map((k) => `${k} = ?`).join(', ')}, row_version = row_version + 1 WHERE id = ?`, [...productCols.map((k) => v[k] ?? null), bare.id]);
        Object.assign(bare, p, { id: bare.id, code: bare.code });
        ex = bare;
      }
      if (!ex) {
        const taken = (c) => mine.some((x) => lc(x.code) === lc(c));
        const code = taken(p.code) ? unique(`${p.code} (${name})`, taken) : p.code;
        if (code !== p.code) added.push(p.name);
        ex = { ...p, code, id: insert('products', { ...remap('products', { ...p }), code }) };
        mine.push(ex);
      }
      if (!same(ex.unit_price, p.unit_price) || !same(ex.currency, p.currency)) priceOf.set(p.id, p);
      maps.products.set(p.id, ex.id);
    }
    if (added.length) notes.push(`${added.length} product${added.length > 1 ? 's have' : ' has'} another density, package or unit on this computer, so the well uses its own: ${added.slice(0, 8).join(', ')}${added.length > 8 ? '…' : ''}.`);

    // Fluids (OBM Master): the same code with the same details, else added with the well's name in the code.
    maps.obm_formulations = new Map(); maps.obm_formulation_revisions = new Map();
    const group = (db, t, key) => { const m = new Map(); for (const r of db._all(`SELECT * FROM ${t} ORDER BY id`)) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); } return m; };
    const revCols = cols(this, 'obm_formulation_revisions').filter((k) => !NOT_COMPARED.has(k));
    const compCols = cols(this, 'obm_formulation_components').filter((k) => !NOT_COMPARED.has(k));
    const sRev = group(f, 'obm_formulation_revisions', 'formulation_id'); const sComp = group(f, 'obm_formulation_components', 'revision_id');
    const tRev = group(this, 'obm_formulation_revisions', 'formulation_id'); const tComp = group(this, 'obm_formulation_components', 'revision_id');
    const tForm = new Map(); for (const r of this._all('SELECT * FROM obm_formulations ORDER BY id')) tForm.set(lc(r.formulation_code), r);
    const sameRev = (a, b) => {
      const ca = sComp.get(a.id) || []; const cb = tComp.get(b.id) || [];
      return sameOn(revCols, a, b) && ca.length === cb.length && ca.every((c, i) => sameOn(compCols, c, cb[i]) && M('products', c.product_id) === (cb[i].product_id ?? null));
    };
    let fluidsAdded = 0;
    for (const o of rowsOf('obm_formulations')) {
      const revs = sRev.get(o.id) || [];
      const code = lc(o.formulation_code);
      const direct = tForm.get(code);
      const cand = !direct ? [] : [direct, ...[...tForm].filter(([k]) => k.startsWith(`${code} (`)).map(([, r]) => r)];
      let hit = null;
      for (const c of cand) {
        const there = tRev.get(c.id) || [];
        const pairs = revs.map((r) => [r, there.find((x) => sameRev(r, x))]);
        if (lc(c.name) === lc(o.name) && pairs.every((x) => x[1])) { hit = { c, pairs }; break; }
      }
      if (hit) { maps.obm_formulations.set(o.id, hit.c.id); for (const [a, b] of hit.pairs) maps.obm_formulation_revisions.set(a.id, b.id); continue; }
      const newCode = direct ? unique(`${o.formulation_code} (${name})`, (c) => tForm.has(lc(c))) : o.formulation_code;
      if (direct) fluidsAdded += 1;
      const id = insert('obm_formulations', { ...o, formulation_code: newCode });
      tForm.set(lc(newCode), { ...o, id, formulation_code: newCode });
      maps.obm_formulations.set(o.id, id);
      for (const r of revs) {
        maps.obm_formulation_revisions.set(r.id, insert('obm_formulation_revisions', remap('obm_formulation_revisions', { ...r })));
        for (const c of sComp.get(r.id) || []) insert('obm_formulation_components', remap('obm_formulation_components', { ...c }));
      }
    }
    if (fluidsAdded) notes.push(`${fluidsAdded} fluid${fluidsAdded > 1 ? 's' : ''} of the OBM Master ${fluidsAdded > 1 ? 'have' : 'has'} other details on this computer, so the well uses its own.`);

    // ----- the well -----
    const w = remap('wells', { ...src });
    w.name = name; w.duplicated_from = null;
    if (w.archived_at) { w.archived_at = null; w.status = 'Completed'; }
    if (w.well_code && this._get('SELECT id FROM wells WHERE well_code = ?', [w.well_code])) w.well_code = null;
    const wellId = insert('wells', w);
    maps.wells = new Map([[src.id, wellId]]);
    this._assignWellCode(wellId);

    // The report header, the hole sections and the first daily-report pages are kept in the units of Settings.
    const from = f.getSettings(); const to = this.getSettings();
    const conv = (q, key) => { const a = Units.resolveUnit(q, from[key]); const b = Units.resolveUnit(q, to[key]); return !a || !b || a === b ? null : (v) => (typeof v === 'number' ? Units.convert(v, q, a, b) : v); };
    const cD = conv('depth', 'depth_unit'); const cW = conv('mud_weight', 'mw_unit'); const cV = conv('volume', 'volume_unit');
    const each = (row, fn, ks) => { if (fn) for (const k of ks) row[k] = fn(row[k]); };
    const IN_SETTINGS_UNITS = {
      sections: (r) => each(r, cD, ['start_depth', 'end_depth']),
      reports: (r) => each(r, cD, ['md', 'tvd']),
      mud_checks: (r) => { each(r, cD, ['depth']); each(r, cW, ['mw']); },
      volumes: (r) => each(r, cV, ['active', 'reserve', 'hole', 'built', 'received', 'dumped', 'loss_downhole', 'loss_surface', 'loss_sce']),
    };

    const copied = []; // a BHA copied from another: linked when all are in
    for (const [t] of WELL_TABLES) {
      const hasId = cols(this, t).includes('id');
      if (hasId) maps[t] = new Map();
      const rows = f._all(`SELECT * FROM ${t}${hasId ? ' ORDER BY id' : ''}`);
      // Removed shakers first: the limit of 10 counts the shakers in use when a row is added.
      if (t === 'shale_shakers') rows.sort((a, b) => (a.deleted_at ? 0 : 1) - (b.deleted_at ? 0 : 1) || a.id - b.id);
      for (const r of rows) {
        const old = r.id; const pid = r.product_id;
        if (t === 'bha' && r.copied_from) copied.push([old, r.copied_from]);
        remap(t, r);
        if (IN_SETTINGS_UNITS[t]) IN_SETTINGS_UNITS[t](r);
        // A price taken from the product list: kept as it was where the list here has another price.
        if ((t === 'well_products' || t === 'product_usage') && r.unit_price === null && priceOf.has(pid)) r.unit_price = priceOf.get(pid).unit_price;
        if (t === 'well_products' && !r.currency && priceOf.has(pid)) r.currency = priceOf.get(pid).currency;
        if (t === 'report_dmr') for (const k of ['treatment_html', 'comments_html']) if (r[k]) r[k] = RichText.sanitize(r[k]);
        const id = insert(t, r);
        if (hasId) maps[t].set(old, id);
      }
    }
    for (const [id, o] of copied) if (M('bha', o)) this._run('UPDATE bha SET copied_from = ? WHERE id = ?', [M('bha', o), M('bha', id)]);

    if (this._all('PRAGMA foreign_key_check').length > broken) throw new Error('The well file is not complete: some of its lines point to data that is not in it. Nothing was imported.');
    const reports = maps.reports.size;
    const i = infoOf(f);
    this._audit({ well_id: wellId, module: 'well', action: 'import-well-file', entity: 'wells', entity_id: wellId, details: { from: src.name, reports, exported_at: i.exported_at, exported_by: i.exported_by } });
    return { id: wellId, name, reports, notes };
  },
};

const perms = { exportWellFile: 'read', wellFileInfo: 'read', importWellFile: 'edit' };

module.exports = { methods, perms, WELL_TABLES, MASTER_TABLES, MASTER_CHILDREN, LEFT_OUT };
