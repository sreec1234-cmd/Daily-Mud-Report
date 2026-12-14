'use strict';
// Drill String Master (component database), BHA configurations (per well, and saved templates in the BHA Master),
// and the BHA import from an Excel tally or a PDF tally / schematic document.
const { isBlank, num, str } = require('../stage1/core');
const BHA = require('../services/bha');
const BHAX = require('../services/bhaextract');

const STATUSES = ['Active', 'Inactive'];
const DIM = ['od_mm', 'id_mm', 'weight_kgm', 'tj_od_mm', 'tj_id_mm', 'length_m'];
const VOL = ['capacity_m3m', 'displacement_m3m'];
const MASTER_COLS = ['component_type', 'description', ...DIM, 'connection', 'manufacturer', 'notes', 'status', 'category', ...VOL, 'source'];
const CATEGORIES = ['Tubular', 'Downhole tool'];
// A row without a category: drill pipe, HWDP and drill collars are tubulars, the rest downhole tools.
const CATEGORY_SQL = "COALESCE(d.category, CASE WHEN d.component_type IN ('Drill pipe','HWDP','Drill collar') THEN 'Tubular' ELSE 'Downhole tool' END)";
// Pipe first (drill pipe, HWDP, collars), then the tools from the bit up as BHA.TYPES lists them.
const TYPE_ORDER = ['Drill pipe', 'HWDP', 'Drill collar', ...BHA.TYPES.filter((t) => !['Drill pipe', 'HWDP', 'Drill collar'].includes(t))];
const TYPE_ORDER_SQL = `CASE d.component_type ${TYPE_ORDER.map((t, i) => `WHEN '${t.replace(/'/g, "''")}' THEN ${i}`).join(' ')} ELSE 99 END`;
const areaM2 = (mm) => (Math.PI / 4) * (mm / 1000) ** 2;
const COMP_COLS = ['seq', 'component_type', 'description', 'master_id', 'serial_no', 'od_mm', 'id_mm', 'tj_od_mm', 'tj_id_mm', 'weight_kgm', 'length_m', 'quantity', 'fill_to_surface', 'connection', 'notes'];

const dimFields = [
  { key: 'od_mm', label: 'OD', type: 'number', quantity: 'length', unit: 'mm', min: 10, max: 1500, synonyms: ['od', 'o.d.', 'outside diameter', 'outer diameter', 'body od', 'max od', 'size'] },
  { key: 'id_mm', label: 'ID', type: 'number', quantity: 'length', unit: 'mm', min: 0, max: 1300, synonyms: ['id', 'i.d.', 'inside diameter', 'inner diameter', 'bore', 'body id', 'min id'] },
  { key: 'weight_kgm', label: 'Weight', type: 'number', quantity: 'linear_weight', unit: 'kg/m', min: 0, max: 2000, synonyms: ['weight', 'wt', 'nominal weight', 'adjusted weight', 'lb/ft', 'ppf', 'unit weight'] },
  { key: 'tj_od_mm', label: 'Tool Joint OD', type: 'number', quantity: 'length', unit: 'mm', min: 10, max: 1500, synonyms: ['tool joint od', 'tj od', 'tjod', 'connection od', 'box od'] },
  { key: 'tj_id_mm', label: 'Tool Joint ID', type: 'number', quantity: 'length', unit: 'mm', min: 0, max: 1300, synonyms: ['tool joint id', 'tj id', 'tjid', 'connection id', 'pin id'] },
  { key: 'length_m', label: 'Component Length', type: 'number', quantity: 'depth', unit: 'm', min: 0, max: 12000, synonyms: ['length', 'len', 'component length', 'joint length', 'length per joint', 'unit length'] },
];
const MASTER_FIELDS = [
  { key: 'component_type', label: 'Component Type', type: 'enum', options: BHA.TYPES, synonyms: ['type', 'component type', 'tool type'] },
  { key: 'category', label: 'Category', type: 'enum', options: ['Tubular', 'Downhole tool'], synonyms: ['category', 'group'] },
  { key: 'description', label: 'Component Description', required: true, synonyms: ['description', 'component', 'component description', 'tool', 'item', 'name'] },
  ...dimFields,
  { key: 'connection', label: 'Connection', synonyms: ['connection', 'thread', 'top connection', 'conn'] },
  { key: 'capacity_m3m', label: 'Capacity', type: 'number', quantity: 'pipe_capacity', unit: 'm3/m', min: 0, max: 1, synonyms: ['capacity', 'pipe capacity', 'bbl/ft capacity', 'internal capacity'] },
  { key: 'displacement_m3m', label: 'Displacement', type: 'number', quantity: 'pipe_capacity', unit: 'm3/m', min: 0, max: 1, synonyms: ['displacement', 'steel displacement', 'closed end displacement'] },
  { key: 'manufacturer', label: 'Manufacturer', synonyms: ['manufacturer', 'vendor', 'supplier', 'make', 'company'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'remarks', 'comments'] },
  { key: 'status', label: 'Status', type: 'enum', options: STATUSES, synonyms: ['status'] },
];
const BHA_FIELDS = [
  { key: 'seq', label: 'No.', type: 'number', min: 0, max: 1000, synonyms: ['no', 'no.', '#', 'item', 'item no', 'seq', 'sequence', 's/n', 'sr no', 'sr.no.', 'position'] },
  { key: 'description', label: 'Component Description', required: true, synonyms: ['description', 'component', 'component description', 'tool', 'item description', 'bha component', 'equipment'] },
  { key: 'component_type', label: 'Component Type', synonyms: ['type', 'component type', 'category', 'tool type'] },
  ...dimFields,
  { key: 'quantity', label: 'Quantity', type: 'number', min: 0, max: 1000, synonyms: ['quantity', 'qty', 'joints', 'jts', 'no of joints', 'nos', 'count'] },
  { key: 'serial_no', label: 'Serial No.', synonyms: ['serial', 'serial no', 'serial number', 's/n no', 'sn', 'asset no'] },
  { key: 'connection', label: 'Connection', synonyms: ['connection', 'thread', 'top connection', 'conn', 'top conn'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'remarks', 'comments'] },
];

// A row has its whole length: a quantity (joints of a tally import, or a payload from before build 71) is multiplied
// into the length and dropped.
const V34_SQL = `
UPDATE bha_components SET length_m = length_m * quantity WHERE quantity > 1 AND length_m IS NOT NULL AND (length_m <= 14
  OR EXISTS (SELECT 1 FROM drillstring_master d WHERE d.id = bha_components.master_id AND d.length_m > 0 AND ABS(d.length_m - bha_components.length_m) <= 0.02 * d.length_m));
UPDATE bha_components SET quantity = 1 WHERE quantity <> 1;
`;
function cleanComp(c, i) {
  const type = BHA.classify(c.description, c.component_type);
  const q = num(c.quantity) && num(c.quantity) > 0 ? Math.round(num(c.quantity)) : 1;
  return {
    seq: i + 1, component_type: type, description: String(c.description || '').replace(/\s+/g, ' ').trim(), master_id: c.master_id ? Number(c.master_id) : null,
    serial_no: str(c.serial_no), od_mm: num(c.od_mm), id_mm: num(c.id_mm), tj_od_mm: num(c.tj_od_mm), tj_id_mm: num(c.tj_id_mm),
    weight_kgm: num(c.weight_kgm), length_m: num(c.length_m) === null ? null : num(c.length_m) * q, quantity: 1,
    fill_to_surface: c.fill_to_surface ? 1 : 0, connection: str(c.connection), notes: str(c.notes),
  };
}

const methods = {
  // ---------- Drill String Master ----------
  // category: '' (all), 'Tubular' (drill pipe, HWDP, drill collars) or 'Downhole tool'.
  listDrillStringMaster({ search = '', type = '', category = '', includeInactive = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this._all(`SELECT d.*, ${CATEGORY_SQL} AS category, (SELECT COUNT(*) FROM bha_components c WHERE c.master_id = d.id) AS used FROM drillstring_master d
      WHERE (d.description LIKE ?1 OR d.component_type LIKE ?1 OR COALESCE(d.manufacturer,'') LIKE ?1 OR COALESCE(d.connection,'') LIKE ?1 OR COALESCE(d.source,'') LIKE ?1)
        AND (?2 = '' OR d.component_type = ?2) AND (?3 = '' OR ${CATEGORY_SQL} = ?3) ${includeInactive ? '' : "AND d.status = 'Active'"}
      ORDER BY ${CATEGORY_SQL} DESC, ${TYPE_ORDER_SQL}, d.component_type, d.od_mm DESC, d.weight_kgm, d.description`, [q, type || '', category || '']);
  },
  saveDrillStringMaster(d) {
    if (isBlank(d.description)) throw new Error('Component description is required.');
    if (num(d.od_mm) !== null && num(d.id_mm) !== null && num(d.id_mm) >= num(d.od_mm)) throw new Error('ID must be smaller than OD.');
    return this._tx(() => {
      const clash = this._get('SELECT id FROM drillstring_master WHERE description = ? AND id IS NOT ?', [String(d.description).trim(), d.id || null]);
      if (clash) throw new Error(`${d.description} is already in the Drill String Master.`);
      if (d.id) this._checkVersion('drillstring_master', d.id, d.row_version);
      return this._writeMasterComp(d.id || null, d, null).id;
    });
  },
  setDrillStringStatus(id, status) {
    if (!STATUSES.includes(status)) throw new Error('Unknown status.');
    return this._tx(() => {
      this._run("UPDATE drillstring_master SET status = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?", [status, this._user(), id]);
      this._audit({ module: 'drillstring', action: `component-${status.toLowerCase()}`, entity: 'drillstring_master', entity_id: id });
      return true;
    });
  },
  _writeMasterComp(id, d, batchId) {
    const vals = Object.fromEntries(MASTER_COLS.map((k) => [k, DIM.includes(k) || VOL.includes(k) ? num(d[k]) : str(d[k])]));
    vals.description = String(d.description).replace(/\s+/g, ' ').trim();
    vals.component_type = BHA.classify(vals.description, d.component_type);
    vals.status = vals.status || 'Active';
    if (!CATEGORIES.includes(vals.category)) vals.category = ['Drill pipe', 'HWDP', 'Drill collar'].includes(vals.component_type) ? 'Tubular' : 'Downhole tool';
    // Capacity (bore) and displacement (steel) per length from the OD and ID when they are not given.
    if (vals.capacity_m3m === null && vals.id_mm !== null) vals.capacity_m3m = areaM2(vals.id_mm);
    if (vals.displacement_m3m === null && vals.id_mm !== null && vals.od_mm !== null) vals.displacement_m3m = areaM2(vals.od_mm) - areaM2(vals.id_mm);
    if (id) {
      const before = this._get('SELECT * FROM drillstring_master WHERE id = ?', [id]);
      if (d.source === undefined) vals.source = before.source;
      const v = batchId ? Object.fromEntries(Object.entries(vals).map(([k, x]) => [k, x === null ? before[k] : x])) : vals;
      this._run(`UPDATE drillstring_master SET ${MASTER_COLS.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
        [...MASTER_COLS.map((k) => v[k]), this._user(), id]);
      this._audit({ module: 'drillstring', action: 'update', entity: 'drillstring_master', entity_id: id, details: { description: vals.description, batch: batchId } });
      return { id, created: false, before };
    }
    const newId = this._run(`INSERT INTO drillstring_master(${MASTER_COLS.join(', ')}, import_batch_id, created_by, updated_by) VALUES (${MASTER_COLS.map(() => '?').join(', ')}, ?, ?, ?)`,
      [...MASTER_COLS.map((k) => vals[k]), batchId, this._user(), this._user()]);
    this._audit({ module: 'drillstring', action: 'create', entity: 'drillstring_master', entity_id: newId, details: { description: vals.description, batch: batchId } });
    return { id: newId, created: true };
  },

  // ---------- BHA configurations ----------
  // wellId: that well's BHAs; master: true for the BHA Master (templates).
  listBhas({ wellId = null, master = false } = {}) {
    return this._all(`SELECT b.*, w.name AS well_name, (SELECT COUNT(*) FROM bha_components c WHERE c.bha_id = b.id) AS components,
        (SELECT COUNT(*) FROM report_s2 r WHERE r.bha_id = b.id) AS reports
      FROM bha b LEFT JOIN wells w ON w.id = b.well_id
      WHERE ${master ? 'b.well_id IS NULL' : wellId ? 'b.well_id = ?' : 'b.well_id IS NOT NULL'} ORDER BY b.well_id, b.bha_no DESC, b.id DESC`, master || !wellId ? [] : [wellId]);
  },
  // A BHA with its components bottom-up (seq 1 = bit) and, given a bit depth, each component's top and bottom depth.
  getBha(id, { bitDepthM = null } = {}) {
    const b = this._get('SELECT b.*, w.name AS well_name FROM bha b LEFT JOIN wells w ON w.id = b.well_id WHERE b.id = ?', [id]);
    if (!b) return null;
    b.components = this._all('SELECT * FROM bha_components WHERE bha_id = ? ORDER BY seq', [id]);
    b.string = BHA.stringDepths(b.components, bitDepthM);
    b.check = BHA.validate(b.components, { master: this.listDrillStringMaster({ includeInactive: true }), holeSizeMm: b.hole_size_mm });
    return b;
  },
  saveBha(b) {
    if (isBlank(b.name)) throw new Error('Give the BHA a name.');
    const comps = (b.components || []).filter((c) => !isBlank(c.description)).map(cleanComp);
    return this._tx(() => {
      let id = b.id || null;
      if (id) {
        const cur = this._get('SELECT * FROM bha WHERE id = ?', [id]);
        if (!cur) throw new Error('BHA not found.');
        // An approved BHA can be changed: it stays approved, and the change is in the audit log with who made it.
        this._checkVersion('bha', id, b.row_version);
        this._run(`UPDATE bha SET name = ?, bha_no = ?, hole_size_mm = ?, purpose = ?, notes = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`,
          [String(b.name).trim(), num(b.bha_no), num(b.hole_size_mm), str(b.purpose), str(b.notes), this._user(), id]);
      } else {
        id = this._newBha({ ...b, source: b.source || 'manual' });
      }
      this._writeComponents(id, comps);
      const wellId = this._scalar('SELECT well_id FROM bha WHERE id = ?', [id]);
      const wasApproved = b.id ? this._scalar('SELECT status FROM bha WHERE id = ?', [id]) === 'Approved' : false;
      this._audit({ well_id: wellId, module: 'bha', action: b.id ? (wasApproved ? 'update-approved' : 'update') : 'create', entity: 'bha', entity_id: id, details: { name: b.name, components: comps.length } });
      return id;
    });
  },
  _newBha(b) {
    const wellId = b.well_id || null;
    const no = num(b.bha_no) ?? (wellId ? (this._scalar('SELECT MAX(bha_no) FROM bha WHERE well_id = ?', [wellId]) || 0) + 1 : null);
    return this._run(`INSERT INTO bha(well_id, bha_no, name, hole_size_mm, purpose, status, source, source_file, copied_from, import_batch_id, notes, created_by, updated_by)
      VALUES (?,?,?,?,?, 'Draft', ?,?,?,?,?,?,?)`, [wellId, no, String(b.name).trim(), num(b.hole_size_mm), str(b.purpose), b.source || 'manual', str(b.source_file), b.copied_from || null, b.import_batch_id || null, str(b.notes), this._user(), this._user()]);
  },
  _writeComponents(bhaId, comps) {
    this._run('DELETE FROM bha_components WHERE bha_id = ?', [bhaId]);
    comps.forEach((c, i) => this._run(`INSERT INTO bha_components(bha_id, ${COMP_COLS.join(', ')}) VALUES (?, ${COMP_COLS.map(() => '?').join(', ')})`,
      [bhaId, ...COMP_COLS.map((k) => (k === 'seq' ? i + 1 : c[k]))]));
  },
  approveBha(id) {
    return this._tx(() => {
      const b = this.getBha(id);
      if (!b) throw new Error('BHA not found.');
      if (b.status === 'Approved') return true;
      if (!b.components.length) throw new Error('The BHA has no components.');
      const errs = b.check.issues.filter((x) => x.severity === 'error').concat(b.check.general.filter((x) => x.severity === 'error'));
      if (errs.length) throw new Error(`Correct these first: ${errs.slice(0, 5).map((e) => (e.index !== undefined ? `component ${e.index + 1}: ${e.message}` : e.message)).join(' ')}`);
      this._run("UPDATE bha SET status = 'Approved', approved_at = datetime('now','localtime'), approved_by = ?, row_version = row_version + 1 WHERE id = ?", [this._user(), id]);
      this._audit({ well_id: b.well_id, module: 'bha', action: 'approve', entity: 'bha', entity_id: id, details: { name: b.name } });
      return true;
    });
  },
  // Copy a BHA (from this well, another well or the BHA Master) to a well, or to the BHA Master (wellId null), as a draft.
  copyBha(id, { wellId = null, name = null } = {}) {
    return this._tx(() => {
      const b = this.getBha(id);
      if (!b) throw new Error('BHA not found.');
      if (wellId) this._wellOrThrow(wellId);
      const newId = this._newBha({ well_id: wellId, name: name || `${b.name}${b.well_id && b.well_id !== wellId ? ` (from ${b.well_name})` : ''}`, hole_size_mm: b.hole_size_mm, purpose: b.purpose, notes: b.notes, source: b.well_id === null ? 'master' : 'copied', copied_from: id });
      this._writeComponents(newId, b.components.map(cleanComp));
      this._audit({ well_id: wellId, module: 'bha', action: 'copy', entity: 'bha', entity_id: newId, details: { from: id, name: b.name } });
      return newId;
    });
  },
  // Approved BHAs can be deleted too. A BHA on daily reports is deleted only with force: those reports are left with
  // no BHA (their drill string section shows none until another is chosen).
  deleteBha(id, { force = false } = {}) {
    return this._tx(() => {
      const b = this._get('SELECT * FROM bha WHERE id = ?', [id]);
      if (!b) throw new Error('BHA not found.');
      const reports = this._all('SELECT r.report_no FROM report_s2 s JOIN reports r ON r.id = s.report_id WHERE s.bha_id = ? ORDER BY r.report_date, r.report_no', [id]);
      if (reports.length && !force) throw new Error(`This BHA is on ${reports.length} daily report${reports.length === 1 ? '' : 's'} (#${reports.map((r) => r.report_no).join(', #')}). Delete it anyway to leave those reports with no BHA.`);
      this._run('UPDATE report_s2 SET bha_id = NULL WHERE bha_id = ?', [id]);
      this._run('DELETE FROM bha WHERE id = ?', [id]);
      this._audit({ well_id: b.well_id, module: 'bha', action: 'delete', entity: 'bha', entity_id: id, details: { name: b.name, status: b.status, reports: reports.map((r) => r.report_no) } });
      return { deleted: true, reports: reports.length };
    });
  },
  // Reports a BHA is on (for the delete question).
  bhaReports(id) {
    return this._all('SELECT r.id, r.report_no, r.report_date FROM report_s2 s JOIN reports r ON r.id = s.report_id WHERE s.bha_id = ? ORDER BY r.report_date, r.report_no', [id]);
  },
};

const importSpecs = {
  drillstring: {
    title: 'Drill String Master',
    sheetName: 'Drill String',
    fields: MASTER_FIELDS,
    keyFields: ['description'],
    recordLabel: 'Component',
    wellScoped: false,
    pdf: false,
    examples: [
      { component_type: 'Drill pipe', description: '5" DP 19.5 lb/ft S-135', od_mm: 127, id_mm: 108.6, weight_kgm: 29.02, tj_od_mm: 168.3, tj_id_mm: 82.6, length_m: 9.45, connection: 'NC50', status: 'Active' },
      { component_type: 'HWDP', description: '5" HWDP', od_mm: 127, id_mm: 76.2, weight_kgm: 74.4, tj_od_mm: 168.3, tj_id_mm: 76.2, length_m: 9.45, connection: 'NC50', status: 'Active' },
    ],
    validate(records) {
      for (const r of records) {
        if (num(r.od_mm) !== null && num(r.id_mm) !== null && r.id_mm >= r.od_mm) r._errors.push({ type: 'validation', message: 'ID is not smaller than OD' });
        if (num(r.od_mm) === null) r._warnings.push({ type: 'missing', message: 'No OD' });
        const t = BHA.classify(r.description, r.component_type);
        if (t === 'Other') r._warnings.push({ type: 'unrecognised', message: 'Component type not recognised: set it in the Type column' });
      }
      return [];
    },
    commit(rows, ctx) {
      let imported = 0; let updated = 0;
      const undo = { inserted: [], updated: [] };
      for (const r of rows) {
        const ex = this._get('SELECT id FROM drillstring_master WHERE description = ?', [String(r.description).replace(/\s+/g, ' ').trim()]);
        const res = this._writeMasterComp(ex ? ex.id : null, r, ctx.batchId);
        if (res.created) { imported++; undo.inserted.push(res.id); } else { updated++; undo.updated.push(res.before); }
      }
      return { imported, updated, target_table: 'drillstring_master', undo };
    },
    undo(u) {
      for (const id of u.inserted || []) {
        if (this._scalar('SELECT COUNT(*) FROM bha_components WHERE master_id = ?', [id])) this._run("UPDATE drillstring_master SET status = 'Inactive' WHERE id = ?", [id]);
        else this._run('DELETE FROM drillstring_master WHERE id = ?', [id]);
      }
      for (const b of u.updated || []) this._run(`UPDATE drillstring_master SET ${MASTER_COLS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...MASTER_COLS.map((k) => b[k]), b.id]);
    },
  },

  // A BHA tally from Excel or a PDF (text PDFs: each page's table is offered as a sheet). Creates a draft BHA for the well.
  bha: {
    title: 'BHA / Drill String',
    sheetName: 'BHA',
    fields: BHA_FIELDS,
    keyFields: [],
    recordLabel: 'Component',
    wellScoped: true,
    // Tallies in their own layout (service company reports, rig worksheets, joint-by-joint tallies, PDF work string
    // reports, pictures) are read into one clean table per BHA first; the original sheets or pages stay available.
    pdf: true,
    image: true,
    extract: (doc, sheets) => BHAX.extract(doc, sheets),
    examples: [
      { seq: 1, description: '12-1/4" PDC Bit', od_mm: 311.15, length_m: 0.4, quantity: 1, serial_no: 'B-1' },
      { seq: 2, description: '9-5/8" Mud Motor', od_mm: 244.5, id_mm: 76.2, length_m: 9.1, quantity: 1 },
      { seq: 3, description: '8" Drill Collar', od_mm: 203.2, id_mm: 71.4, weight_kgm: 219.0, length_m: 9.4, quantity: 6 },
      { seq: 4, description: '5" Drill Pipe', od_mm: 127, id_mm: 108.6, weight_kgm: 29.02, tj_od_mm: 168.3, tj_id_mm: 82.6, length_m: 9.45, quantity: 100 },
    ],
    validate(records, ctx) {
      const master = this.listDrillStringMaster({ includeInactive: false });
      const hole = num(ctx.options && ctx.options.hole_size_mm);
      const res = BHA.validate(records, { master, holeSizeMm: hole, units: ctx.units });
      for (const x of res.issues) {
        const r = records[x.index];
        if (!r) continue;
        if (x.severity === 'error') r._errors.push({ type: x.type, message: x.message });
        else r._warnings.push({ type: x.type, message: x.message });
      }
      records.forEach((r, i) => { r._type = res.types[i]; if (res.master[i]) r._master_id = res.master[i].id; });
      ctx.order = res.order;
      const general = res.general.map((g) => ({ severity: g.severity, message: g.message }));
      if (res.order === 'top-down') general.push({ severity: 'info', message: 'The tally lists the string from the top down (bit last): it is stored bottom-up, bit first.' });
      return general;
    },
    commit(rows, ctx) {
      const wellId = ctx.wellId;
      // The validated rows in string order, bit first.
      const bitLast = rows.length > 1 && BHA.classify(rows[rows.length - 1].description, rows[rows.length - 1].component_type) === 'Bit';
      const ordered = bitLast ? [...rows].reverse() : rows;
      const comps = ordered.map((r, i) => {
        const m = r._master_id ? this._get('SELECT * FROM drillstring_master WHERE id = ?', [r._master_id]) : null;
        // Blank dimensions are filled from the master record when the component is recognised there.
        const fill = (k) => (num(r[k]) !== null ? r[k] : m ? m[k] : null);
        return cleanComp({ ...r, component_type: r._type || r.component_type, master_id: m ? m.id : null, id_mm: fill('id_mm'), weight_kgm: fill('weight_kgm'), tj_od_mm: fill('tj_od_mm'), tj_id_mm: fill('tj_id_mm') }, i);
      });
      // The drill pipe reaches surface: its length follows from the bit depth on each report unless the tally gives joints.
      const dp = comps.findIndex((c) => c.component_type === 'Drill pipe');
      if (dp === comps.length - 1 && (ctx.options && ctx.options.dp_to_surface)) comps[dp].fill_to_surface = 1;
      // A BHA read from a workbook of several BHAs keeps the sheet's name ("BHA #5 - 22in Stiff BHA").
      const read = ctx.sheet && ctx.sheet.extracted ? String(ctx.sheet.name).replace(/\s*\((BHA read|read from [^)]*)\)\s*$/, '').trim() : '';
      const name = (ctx.options && ctx.options.name) || (read && !/^(Sheet\d*|BHA|Picture table \d+)$/i.test(read) ? `${read} (${ctx.file})` : `BHA from ${ctx.file}`);
      const id = this._newBha({ well_id: wellId, name, hole_size_mm: num(ctx.options && ctx.options.hole_size_mm), source: /\.pdf$/i.test(ctx.file) ? 'pdf' : /\.(jpe?g|png)$/i.test(ctx.file) ? 'picture' : 'excel', source_file: ctx.file, import_batch_id: ctx.batchId });
      this._writeComponents(id, comps);
      if (ctx.options && ctx.options.report_id) {
        const has = this._scalar('SELECT COUNT(*) FROM report_s2 WHERE report_id = ?', [ctx.options.report_id]);
        if (has) this._run('UPDATE report_s2 SET bha_id = ? WHERE report_id = ?', [id, ctx.options.report_id]);
        else this._run('INSERT INTO report_s2(report_id, bha_id, created_by, updated_by) VALUES (?,?,?,?)', [ctx.options.report_id, id, this._user(), this._user()]);
      }
      return { imported: comps.length, updated: 0, target_table: 'bha', target_id: id, undo: { bha_id: id, report_id: (ctx.options && ctx.options.report_id) || null } };
    },
    undo(u) {
      if (this._scalar("SELECT COUNT(*) FROM bha WHERE id = ? AND status = 'Approved'", [u.bha_id])) throw new Error('This BHA has been approved; the import cannot be undone.');
      if (u.report_id) this._run('UPDATE report_s2 SET bha_id = NULL WHERE report_id = ? AND bha_id = ?', [u.report_id, u.bha_id]);
      const used = this._scalar('SELECT COUNT(*) FROM report_s2 WHERE bha_id = ?', [u.bha_id]);
      if (used) throw new Error('This BHA is used on other daily reports; it cannot be undone.');
      this._run('DELETE FROM bha WHERE id = ?', [u.bha_id]);
    },
  },
};

const perms = {
  listDrillStringMaster: 'read', saveDrillStringMaster: 'edit', setDrillStringStatus: 'edit',
  listBhas: 'read', getBha: 'read', saveBha: 'edit', approveBha: 'approve', copyBha: 'edit', deleteBha: 'edit', bhaReports: 'read',
};
module.exports = { V34_SQL, methods, perms, importSpecs, BHA_FIELDS, MASTER_FIELDS };
