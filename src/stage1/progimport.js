'use strict';
// "Read a programme document": one PDF (or Excel) drilling programme read once for everything the program
// can take from it. Each part goes through the module's own import (sessions of imports.js), so every value is
// checked and can be corrected before it is saved, and each part has its own import history and undo:
//   well details   → Well Master fields (only the ones ticked)
//   hole sections  → drilling programme (PDDP), new draft revision
//   formation tops → formations, new draft revision
//   mud programme  → approved mud programme, new draft revision (from its tables, or from the mud weights per section)
//   BHA tallies    → BHA / drill string
//   everything else (objectives, directional data, logs, completion, offset wells, hazards, attachments)
//                  → kept with the well as "Programme document" information, chapter by chapter.
const crypto = require('crypto');
const engine = require('../services/importer');
const PD = require('../services/progdoc');
const D = require('../services/document');
const X = require('../services/extract');

const PARTS = [
  { module: 'pddp', title: 'Drilling programme: hole sections', what: 'hole sections, casing points, mud systems and weights' },
  { module: 'formations', title: 'Formation tops', what: 'formation names and tops' },
  { module: 'mudprog', title: 'Mud programme', what: 'mud system and properties per interval' },
  { module: 'bha', title: 'BHA / drill string', what: 'BHA components' },
];

const V37_SQL = `
CREATE TABLE IF NOT EXISTS well_programme_docs (
  id         INTEGER PRIMARY KEY,
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  file_id    INTEGER REFERENCES import_files(id) ON DELETE SET NULL,
  file_name  TEXT NOT NULL,
  sha256     TEXT,
  data       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_well_programme_docs_well ON well_programme_docs(well_id);
`;

// Well Master fields offered from the document, in form order.
const WELL_KEYS = ['name', 'well_number', 'rig_name', 'client_name', 'contractor_name', 'field', 'location', 'country', 'contract_ref', 'well_type', 'environment', 'planned_spud_date', 'planned_td_m'];

const methods = {
  async programmeDocRead(wellId, file) {
    if (!file || !file.bytes || !file.name) throw new Error('No file received.');
    if (!/\.(pdf|xlsx|xlsm|xls|csv)$/i.test(file.name)) throw new Error('Choose a PDF or Excel programme document.');
    if (wellId) {
      const w = this._wellOrThrow(wellId);
      if (w.archived_at) throw new Error('This well is archived.');
    }
    const read = await engine.readDocument(file.name, file.bytes);
    const depthUnit = X.documentDepthUnit(D.docText(read.doc));
    const info = PD.readProgrammeDocument(read.doc, depthUnit);
    const units = this.wellUnits(wellId || null).units;
    const parts = [];
    for (const p of PARTS) {
      let s = null;
      try { s = this._openImportSession(p.module, wellId || null, file, read, { quiet: true }); } catch (err) { s = null; }
      if (!s || !s.sheets.some((x) => x.extracted)) {
        // Nothing found: say so, with the reader's own reason when there is one.
        parts.push({ ...p, found: false, notes: [] });
        if (s) this._importSessions.delete(s.token);
        continue;
      }
      const opts = { sheet: s.sheet, headerRow: s.headerRow, mapping: s.mapping, units: s.units, edits: {}, options: {} };
      let preview = null;
      try { preview = this.importPreview(s.token, opts); } catch (err) { preview = { summary: null, general: [{ message: err.message }], rows: [] }; }
      const fields = s.fields.filter((f) => s.mapping[f.key] !== null && s.mapping[f.key] !== undefined);
      parts.push({
        ...p, found: true, session: s, setup: opts,
        notes: (s.extraction && s.extraction.notes) || [],
        summary: preview.summary, general: preview.general,
        columns: fields.map((f) => ({ key: f.key, label: f.label, unit: s.unitChoices[f.key] ? opts.units[f.key] : null })),
        rows: preview.rows.slice(0, 200),
      });
    }
    const current = wellId ? this.getWellMaster(wellId) : null;
    const well = info.well.filter((f) => WELL_KEYS.includes(f.key)).map((f) => ({
      ...f,
      current: current ? (current[f.key] ?? null) : null,
      // Ticked when the well has no value yet; a different value already in the well is left to the user.
      apply: !current || current[f.key] === null || current[f.key] === undefined || current[f.key] === '',
      same: !!current && String(current[f.key] ?? '').trim().toLowerCase() === String(f.value).trim().toLowerCase(),
    }));
    const token = crypto.randomBytes(12).toString('hex');
    if (!this._progDocs) this._progDocs = new Map();
    for (const [k, v] of this._progDocs) if (Date.now() - v.started > 7200000) this._progDocs.delete(k);
    this._progDocs.set(token, { wellId: wellId || null, name: file.name, bytes: Buffer.from(file.bytes), kind: read.kind, info, parts: parts.filter((p) => p.found).map((p) => p.session.token), started: Date.now() });
    return {
      token,
      file: file.name,
      kind: read.kind,
      pages: read.doc.blocks.length,
      depthUnit,
      wellId: wellId || null,
      well,
      parts: parts.map(({ session, ...p }) => (session ? { ...p, token: session.token, fields: session.fields, unitChoices: session.unitChoices, sheets: session.sheets, file: session.file, kind: session.kind, extraction: session.extraction, title2: session.title, headers: session.headers, top: session.top } : p)),
      chapters: info.chapters.map((c) => ({ no: c.no, title: c.title, pages: c.pages, pairs: c.pairs, chars: c.text.length })),
      units: { depth: units.depth },
    };
  },

  // Saves the well details that were ticked (creating the well when there is none yet) and the document's
  // information; returns the well id. The module parts are then imported with importCommit on their own tokens.
  programmeDocApply(token, { well = {}, keepInfo = true } = {}) {
    const s = this._progDocs && this._progDocs.get(token);
    if (!s) throw new Error('This reading has expired. Choose the file again.');
    const vals = Object.fromEntries(Object.entries(well).filter(([k]) => WELL_KEYS.includes(k)));
    return this._tx(() => {
      let wellId = s.wellId;
      if (!wellId) {
        if (!vals.name) throw new Error('A new well needs a name: tick the well name or type one.');
        wellId = this.saveWellMaster({ ...vals, id: null, status: 'Planned' });
      } else if (Object.keys(vals).length) {
        const cur = this.getWellMaster(wellId);
        this.saveWellMaster({ ...cur, ...vals, id: wellId, row_version: cur.row_version });
      }
      // The module imports were read before the well existed: they belong to it now.
      for (const t of s.parts) { const x = this._importSessions && this._importSessions.get(t); if (x) x.wellId = wellId; }
      let docId = null;
      if (keepInfo) {
        const sha = crypto.createHash('sha256').update(s.bytes).digest('hex');
        const fileId = this._storeImportFile({ wellId, module: 'programme-doc', name: s.name, bytes: s.bytes }, sha);
        docId = this._run('INSERT INTO well_programme_docs(well_id, file_id, file_name, sha256, data, created_by) VALUES (?,?,?,?,?,?)',
          [wellId, fileId, s.name, sha, JSON.stringify({ chapters: s.info.chapters, well: s.info.well }), this._user()]);
        this._audit({ well_id: wellId, module: 'well', action: 'programme-document', entity: 'well_programme_docs', entity_id: docId, details: { file: s.name, well_fields: Object.keys(vals) } });
      }
      s.wellId = wellId;
      return { wellId, docId };
    });
  },

  listProgrammeDocs(wellId) {
    return this._all('SELECT id, file_name, created_at, created_by FROM well_programme_docs WHERE well_id = ? AND deleted_at IS NULL ORDER BY id DESC', [wellId]);
  },
  getProgrammeDoc(id) {
    const r = this._get('SELECT * FROM well_programme_docs WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!r) throw new Error('Programme document not found.');
    return { ...r, data: JSON.parse(r.data) };
  },
  deleteProgrammeDoc(id) {
    return this._tx(() => {
      const r = this._get('SELECT id, well_id, file_name FROM well_programme_docs WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!r) throw new Error('Programme document not found.');
      this._run("UPDATE well_programme_docs SET deleted_at = datetime('now','localtime') WHERE id = ?", [id]);
      this._audit({ well_id: r.well_id, module: 'well', action: 'delete-programme-document', entity: 'well_programme_docs', entity_id: id, details: { file: r.file_name } });
      return true;
    });
  },
};

const perms = { programmeDocRead: 'edit', programmeDocApply: 'edit', listProgrammeDocs: 'read', getProgrammeDoc: 'read', deleteProgrammeDoc: 'edit' };

module.exports = { methods, perms, V37_SQL, PARTS, WELL_KEYS };
