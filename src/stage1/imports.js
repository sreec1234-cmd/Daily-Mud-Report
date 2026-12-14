'use strict';
// Excel import workflow shared by every Stage 1 module:
// start (read file) → preview (map, convert, validate, correct) → commit (one transaction) → history / error report / undo.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const engine = require('../services/importer');
const Units = require('../services/units');

const SPEC_FILES = ['products', 'obm', 'programme', 'mudprog', 'survey', 'formations', 'engineers', '../stage2/casing', '../stage2/drillstring', '../stage2/wellpath'];
let SPECS = null;
function specs() {
  if (!SPECS) {
    SPECS = {};
    for (const f of SPEC_FILES) {
      try { Object.assign(SPECS, require(`./${f}`).importSpecs || {}); } catch (err) { if (err.code !== 'MODULE_NOT_FOUND') throw err; }
    }
  }
  return SPECS;
}
function specOrThrow(module) {
  const s = specs()[module];
  if (!s) throw new Error(`No import for ${module}.`);
  return s;
}
const publicFields = (spec) => spec.fields.map(({ key, label, type, required, quantity, options, help }) => ({ key, label, type, required: !!required, quantity, options, help }));

const methods = {
  importSpecsList() {
    return Object.entries(specs()).map(([module, s]) => ({ module, title: s.title, wellScoped: !!s.wellScoped, pdf: (!!s.extract || s.pdf === true) && s.pdf !== false, image: !!s.image, fields: publicFields(s) }));
  },

  async importStart(module, wellId, file) {
    const spec = specOrThrow(module);
    if (spec.wellScoped && !wellId) throw new Error('Pick a well first.');
    if (wellId) {
      const w = this._wellOrThrow(wellId);
      if (w.archived_at) throw new Error('This well is archived.');
    }
    if (!file || !file.bytes || !file.name) throw new Error('No file received.');
    const isPdf = /\.pdf$/i.test(file.name);
    const isImage = /\.(jpe?g|png)$/i.test(file.name);
    if (isImage && !spec.image) throw new Error(`${spec.title} cannot be imported from a picture. Use the Excel file or the template.`);
    if (isPdf && ((!spec.extract && spec.pdf !== true) || spec.pdf === false)) throw new Error(`${spec.title} can be imported from Excel only. Use the Excel template.`);
    const read = await engine.readDocument(file.name, file.bytes);
    return this._openImportSession(module, wellId, file, read);
  },

  // A session on a document already read (importStart, or the whole-programme reader that offers one
  // session per module from one file). With quiet, a module that finds nothing returns null instead of failing.
  _openImportSession(module, wellId, file, read, { quiet = false } = {}) {
    const spec = specOrThrow(module);
    const isPdf = /\.pdf$/i.test(file.name);
    const isImage = /\.(jpe?g|png)$/i.test(file.name);
    let sheets = read.sheets;
    if (!sheets.length) throw new Error('The workbook has no worksheets.');
    // Programme documents and master lists kept in their own layout: tables found in the file (casing programme,
    // formation tops, interval properties, price lists, wellpath reports, rosters) are offered first as
    // ready-mapped sheets; the original sheets or pages stay available.
    let extraction = null;
    if (spec.extract) {
      try { extraction = spec.extract(read.doc, read.sheets); } catch (err) { extraction = { sheets: [], notes: [`The document could not be read automatically: ${err.message}`] }; }
      if (extraction && extraction.sheets.length) sheets = [...extraction.sheets, ...sheets];
      else if (quiet) return null;
      else if (isImage) throw new Error(`No ${spec.title.toLowerCase()} table was recognised in this picture. ${extraction && extraction.notes.length ? extraction.notes.join(' ') : ''}`.trim());
      else if (isPdf) throw new Error(`No ${spec.title.toLowerCase()} tables were found in this PDF. ${extraction && extraction.notes.length ? extraction.notes.join(' ') : ''} Import the Excel version or the template instead.`.trim());
    }
    const token = crypto.randomBytes(12).toString('hex');
    if (!this._importSessions) this._importSessions = new Map();
    // Drop sessions older than 2 hours.
    for (const [k, s] of this._importSessions) if (Date.now() - s.started > 7200000) this._importSessions.delete(k);
    const scored = sheets.map((sh) => {
      const hr = engine.detectHeaderRow(sh.rows, spec.fields);
      const map = engine.autoMap(sh.rows[hr] || [], spec.fields);
      return { sh, hr, hits: Object.values(map).filter((v) => v !== null).length };
    });
    const best = scored.find((x) => x.sh.extracted) || scored.reduce((a, b) => (b.hits > a.hits ? b : a));
    this._importSessions.set(token, { module, wellId: wellId || null, name: file.name, bytes: Buffer.from(file.bytes), sheets, kind: read.kind, extraction, started: Date.now() });
    const defaults = this.wellUnits(wellId || null).units;
    return {
      token,
      module,
      title: spec.title,
      file: file.name,
      fields: publicFields(spec),
      unitChoices: Object.fromEntries(spec.fields.filter((f) => f.quantity).map((f) => [f.key, Object.keys(Units.QUANTITIES[f.quantity].units)])),
      kind: read.kind,
      extraction: extraction ? { notes: extraction.notes, sheets: extraction.sheets.map((x) => x.name) } : null,
      sheets: scored.map(({ sh, hits }) => ({ name: sh.name, rows: sh.rows.length, matched: hits, extracted: !!sh.extracted })),
      ...this._sheetSetup(spec, best.sh, best.hr, defaults),
    };
  },

  // Header row, auto mapping and units for one sheet (used when the user switches sheet or header row).
  _sheetSetup(spec, sheet, headerRow, defaults) {
    const headers = (sheet.rows[headerRow] || []).map((h) => (h === null ? '' : String(h)));
    const mapping = engine.autoMap(headers, spec.fields);
    return {
      sheet: sheet.name,
      headerRow,
      headers,
      top: sheet.rows.slice(0, 12).map((r) => (r || []).map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v))),
      mapping,
      units: engine.autoUnits(headers, mapping, spec.fields, defaults),
    };
  },
  importSheetSetup(token, { sheet, headerRow = null }) {
    const s = this._session(token);
    const spec = specOrThrow(s.module);
    const sh = s.sheets.find((x) => x.name === sheet) || s.sheets[0];
    const hr = headerRow === null || headerRow === undefined ? engine.detectHeaderRow(sh.rows, spec.fields) : Number(headerRow);
    return this._sheetSetup(spec, sh, hr, this.wellUnits(s.wellId).units);
  },
  _session(token) {
    const s = this._importSessions && this._importSessions.get(token);
    if (!s) throw new Error('This import has expired. Choose the file again.');
    return s;
  },

  _evaluate(s, opts) {
    const spec = specOrThrow(s.module);
    const sh = s.sheets.find((x) => x.name === opts.sheet) || s.sheets[0];
    const headerRow = Number(opts.headerRow ?? 0);
    const mapping = { ...Object.fromEntries(spec.fields.map((f) => [f.key, null])), ...(opts.mapping || {}) };
    for (const f of spec.fields) {
      if (f.required && (mapping[f.key] === null || mapping[f.key] === undefined || mapping[f.key] === '')) {
        if (!(opts.defaults && f.key in opts.defaults)) throw new Error(`Map a column to the mandatory field "${f.label}".`);
      }
    }
    const units = opts.units || {};
    const records = engine.buildRecords({ rows: sh.rows, headerRow, mapping: Object.fromEntries(Object.entries(mapping).map(([k, v]) => [k, v === '' || v === null ? null : Number(v)])), units, fields: spec.fields, edits: opts.edits || {} });
    engine.markDuplicates(records, spec.keyFields, spec.recordLabel || 'Row');
    const ctx = { wellId: s.wellId, options: opts.options || {}, units };
    const general = spec.validate ? (spec.validate.call(this, records, ctx) || []) : [];
    const summary = engine.summarize(records);
    return { spec, sh, headerRow, mapping, units, records, general, summary, ctx };
  },

  importPreview(token, opts) {
    const s = this._session(token);
    const { records, general, summary } = this._evaluate(s, opts);
    return {
      summary,
      general,
      rows: records.map((r) => ({ row: r._row, index: r._index, raw: r._raw, errors: r._errors, warnings: r._warnings, duplicate: !!r._duplicate })),
    };
  },

  // Commits in one transaction. mode 'valid' imports the valid rows and records every rejected row;
  // mode 'all' refuses the whole import if any row is invalid. Any failure rolls everything back.
  async importCommit(token, opts) {
    const s = this._session(token);
    const ev = this._evaluate(s, opts);
    const { spec, records, summary, ctx } = ev;
    const mode = opts.mode === 'all' ? 'all' : 'valid';
    if (mode === 'all' && summary.rejected) throw new Error(`${summary.rejected} rows have problems. Correct them, or import the valid rows only.`);
    if (ev.general.some((g) => g.severity === 'error')) throw new Error(`Import blocked: ${ev.general.filter((g) => g.severity === 'error').map((g) => g.message).join(' ')}`);
    const valid = records.filter((r) => !r._errors.length);
    if (!valid.length) throw new Error('No valid rows to import.');
    const sha = crypto.createHash('sha256').update(s.bytes).digest('hex');
    const baseBatch = {
      well_id: s.wellId, module: s.module, sheet_name: ev.sh.name, header_row: ev.headerRow,
      mapping: JSON.stringify({ columns: ev.mapping, headers: (ev.sh.rows[ev.headerRow] || []).map(String), units: ev.units, options: ctx.options, mode }),
      total_records: summary.total, rejected_records: summary.rejected, duplicate_records: summary.duplicates,
      missing_mandatory: summary.missing_mandatory, validation_errors: summary.validation_errors,
    };
    try {
      return this._tx(() => {
        const fileId = this._storeImportFile(s, sha);
        const batchId = this._insertBatch({ ...baseBatch, file_id: fileId, status: 'committed' });
        const res = spec.commit.call(this, valid, { ...ctx, batchId, fileId, file: s.name, sheets: s.sheets, sheet: ev.sh, extraction: s.extraction });
        this._run('UPDATE import_batches SET imported_records = ?, updated_records = ?, target_table = ?, target_id = ?, undo_data = ? WHERE id = ?',
          [res.imported || 0, res.updated || 0, res.target_table || null, res.target_id || null, res.undo ? JSON.stringify(res.undo) : null, batchId]);
        for (const r of records.filter((x) => x._errors.length)) {
          this._run('INSERT INTO import_rows_rejected(batch_id, row_no, reasons, data) VALUES (?,?,?,?)', [batchId, r._row, JSON.stringify(r._errors.map((e) => e.message)), JSON.stringify(r._raw)]);
        }
        this._audit({ well_id: s.wellId, module: s.module, action: 'import', entity: 'import_batches', entity_id: batchId, details: { file: s.name, ...summary, imported: res.imported, updated: res.updated } });
        // Daily data (an actual survey while drilling) does not reopen the well setup approval.
        if (s.wellId && spec.statusModule !== false) this._touchModule(s.wellId, spec.statusModule || s.module);
        this._importSessions.delete(token);
        return { batch_id: batchId, summary: { ...summary, imported: res.imported || 0, updated: res.updated || 0 }, target_id: res.target_id || null };
      });
    } catch (err) {
      // Everything above was rolled back; keep a record that the attempt failed.
      this._tx(() => this._insertBatch({ ...baseBatch, status: 'failed', message: err.message }));
      throw new Error(`Import failed and was rolled back, nothing was saved: ${err.message}`);
    }
  },

  _insertBatch(b) {
    const cols = Object.keys(b);
    return this._run(`INSERT INTO import_batches(${cols.join(',')}, created_by) VALUES (${cols.map(() => '?').join(',')}, ?)`, [...Object.values(b), this._user()]);
  },

  // The original file is kept next to the database (not inside it), named by date, with its SHA-256 recorded.
  _storeImportFile(s, sha) {
    let stored = null;
    if (this.file) {
      const code = s.wellId ? this._scalar('SELECT well_code FROM wells WHERE id = ?', [s.wellId]) : 'MASTER';
      const dir = path.join(path.dirname(this.file), 'imports', code || 'MASTER');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      stored = path.join(dir, `${stamp}_${s.module}_${path.basename(s.name).replace(/[^\w.\- ]+/g, '_')}`);
      fs.writeFileSync(stored, s.bytes);
    }
    return this._run('INSERT INTO import_files(well_id, module, original_name, stored_path, sha256, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?,?)',
      [s.wellId, s.module, s.name, stored, sha, s.bytes.length, this._user()]);
  },

  listImportHistory({ wellId = null, module = null } = {}) {
    const where = ['b.deleted_at IS NULL']; const p = [];
    if (wellId) { where.push('b.well_id = ?'); p.push(wellId); }
    if (module) { where.push('b.module = ?'); p.push(module); }
    return this._all(`SELECT b.id, b.well_id, b.module, b.sheet_name, b.status, b.total_records, b.imported_records, b.updated_records,
        b.rejected_records, b.duplicate_records, b.missing_mandatory, b.validation_errors, b.target_table, b.target_id, b.message,
        b.created_at, b.created_by, b.undone_at, f.original_name, f.sha256, f.stored_path, (b.undo_data IS NOT NULL AND b.undone_at IS NULL) AS can_undo
      FROM import_batches b LEFT JOIN import_files f ON f.id = b.file_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY b.id DESC LIMIT 200`, p);
  },

  async importErrorReport(batchId) {
    const b = this._get('SELECT * FROM import_batches WHERE id = ?', [batchId]);
    if (!b) throw new Error('Import not found.');
    const spec = specOrThrow(b.module);
    const rejected = this._all('SELECT row_no, reasons, data FROM import_rows_rejected WHERE batch_id = ? ORDER BY row_no', [batchId])
      .map((r) => ({ row_no: r.row_no, reasons: JSON.parse(r.reasons), data: r.data ? JSON.parse(r.data) : null }));
    const summary = {
      file: this._scalar('SELECT original_name FROM import_files WHERE id = ?', [b.file_id]) || '', status: b.status, total_records: b.total_records,
      successfully_imported: b.imported_records, updated: b.updated_records, rejected_records: b.rejected_records, duplicate_records: b.duplicate_records,
      missing_mandatory_fields: b.missing_mandatory, validation_errors: b.validation_errors, imported_at: b.created_at, imported_by: b.created_by,
    };
    return engine.errorReportWorkbook({ title: spec.title, fields: spec.fields, rejected, summary });
  },
  // Error report straight from a preview (before committing), so problems can be fixed in Excel.
  async importPreviewErrorReport(token, opts) {
    const s = this._session(token);
    const { spec, records, summary } = this._evaluate(s, opts);
    const rejected = records.filter((r) => r._errors.length).map((r) => ({ row_no: r._row, reasons: r._errors.map((e) => e.message), data: r._raw }));
    return engine.errorReportWorkbook({ title: spec.title, fields: spec.fields, rejected, summary: { file: s.name, ...summary } });
  },

  async importTemplate(module, wellId = null) {
    const spec = specOrThrow(module);
    return engine.templateWorkbook(spec, this.wellUnits(wellId).units);
  },

  // Removes a line from the import history. The data an import brought in stays; undo it first to remove that too.
  deleteImportHistory(batchId) {
    return this._tx(() => {
      const b = this._get('SELECT b.*, f.original_name FROM import_batches b LEFT JOIN import_files f ON f.id = b.file_id WHERE b.id = ?', [batchId]);
      if (!b || b.deleted_at) throw new Error('Import not found.');
      this._run("UPDATE import_batches SET deleted_at = datetime('now','localtime'), deleted_by = ? WHERE id = ?", [this._user(), batchId]);
      this._audit({ well_id: b.well_id, module: b.module, action: 'delete-import-history', entity: 'import_batches', entity_id: batchId,
        details: { file: b.original_name, status: b.status, imported: b.imported_records, updated: b.updated_records, rejected: b.rejected_records, data_kept: b.status === 'committed' } });
      return true;
    });
  },

  undoImport(batchId) {
    return this._tx(() => {
      const b = this._get('SELECT * FROM import_batches WHERE id = ?', [batchId]);
      if (!b || b.status !== 'committed' || !b.undo_data || b.undone_at) throw new Error('This import cannot be undone.');
      const spec = specOrThrow(b.module);
      if (!spec.undo) throw new Error('This import cannot be undone.');
      spec.undo.call(this, JSON.parse(b.undo_data), b);
      this._run("UPDATE import_batches SET status = 'undone', undone_at = datetime('now','localtime') WHERE id = ?", [batchId]);
      this._audit({ well_id: b.well_id, module: b.module, action: 'undo-import', entity: 'import_batches', entity_id: batchId });
      if (b.well_id && spec.statusModule !== false) this._touchModule(b.well_id, spec.statusModule || b.module);
      return true;
    });
  },
};

const perms = {
  importSpecsList: 'read', importStart: 'edit', importSheetSetup: 'edit', importPreview: 'edit', importCommit: 'edit',
  listImportHistory: 'read', importErrorReport: 'read', importPreviewErrorReport: 'edit', importTemplate: 'read', undoImport: 'edit', deleteImportHistory: 'edit',
};

module.exports = { methods, perms };
