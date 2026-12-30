'use strict';
// Transaction history of a well with undo: every saved line of 13.0 Product inventory and 14.0 Fluid inventory over
// the reports of the well, oldest first. Undo takes a line out of its report and saves that report again through the
// normal save (so the stock, the volumes, the daily cost and the concentrations are worked out again from the lines
// that are left); the line is kept in the undo log with who undid it and why, and can be put back (Restore) at the
// place it had in its report. Nothing is counted twice: a line is either in its report or in the undo log.
const { num, str } = require('../stage1/core');
const FL = require('./reportfluids');
const IV = require('./reportinventory');

const V15_SQL = `
CREATE TABLE tx_undo_log (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('product','fluid')),
  seq         INTEGER NOT NULL,
  payload     TEXT NOT NULL,
  reason      TEXT,
  undone_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  undone_by   TEXT,
  restored_at TEXT,
  restored_by TEXT
);
CREATE INDEX idx_undo_well ON tx_undo_log(well_id);
`;
const KINDS = ['product', 'fluid'];
const FL_COLS = ['tx_type', 'sub_type', 'from_loc', 'to_loc', 'volume_m3', 'reference', 'remarks', 'fluid_id', 'fluid_label', 'unit_price', 'price_unit_m3', 'section_id', 'grp', 'grp_total_m3', 'conc_json', 'mix_id', 'entered_at', 'entered_by'];
const IV_COLS = ['tx_type', 'sub_type', 'product_id', 'qty', 'pit_id', 'pit_label', 'reference', 'unit_price', 'remarks', 'section_id', 'grp', 'system', 'mix_id'];
const pick = (t, cols) => Object.fromEntries(cols.map((k) => [k, t[k] === undefined ? null : t[k]]));

const methods = {
  // One saved line as the history shows it: report, type, what, where, quantity.
  _txRow(kind, t, r, names) {
    const base = { kind, id: t.id, report_id: r.id, report_no: r.report_no, report_date: r.report_date, seq: t.seq, tx_type: t.tx_type, sub_type: t.sub_type, reference: t.reference, remarks: t.remarks };
    if (kind === 'fluid') {
      const T = FL.TYPES[t.tx_type] || { label: t.tx_type };
      return { ...base, type_label: T.label, item: t.fluid_label || '', from: names.loc(t.from_loc), to: names.loc(t.to_loc), qty: num(t.volume_m3), unit: 'm3', entered_at: t.entered_at || null, entered_by: t.entered_by || null };
    }
    const T = IV.TYPES[t.tx_type] || { label: t.tx_type };
    const p = names.prod.get(t.product_id) || {};
    return { ...base, type_label: T.label, product_id: t.product_id, item: p.name ? `${p.code ? `${p.code} · ` : ''}${p.name}` : `Product ${t.product_id}`,
      from: t.tx_type === 'transfer_out' ? 'Stock' : '', to: t.tx_type === 'consumption' ? (t.pit_label || '') : '', qty: num(t.qty), unit: p.unit || '' };
  },
  _txNames(wellId) {
    const pits = new Map(this._all('SELECT id, name FROM mud_pits WHERE well_id = ?', [wellId]).map((x) => [String(x.id), x.name]));
    const prod = new Map(this._all('SELECT id, code, name, unit FROM products').map((p) => [p.id, p]));
    return { loc: (k) => (!k ? '' : k === FL.HOLE ? 'Hole' : pits.get(String(k)) || String(k)), prod };
  },

  // Saved lines of the well (kind 'product', 'fluid' or 'all'; a report id narrows it to that report), and the undone
  // lines that can be restored.
  transactionHistory(wellId, { kind = 'all', reportId = null } = {}) {
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    const kinds = kind === 'all' ? KINDS : KINDS.filter((k) => k === kind);
    if (!kinds.length) throw new Error('Choose product or fluid transactions.');
    const names = this._txNames(wellId);
    const reports = this._all('SELECT id, report_no, report_date FROM reports WHERE well_id = ? ORDER BY report_date, report_no', [wellId]).filter((r) => !reportId || r.id === Number(reportId));
    const rows = [];
    for (const r of reports) {
      for (const k of kinds) {
        const table = k === 'fluid' ? 'report_fluid_tx' : 'report_inventory_tx';
        for (const t of this._all(`SELECT * FROM ${table} WHERE report_id = ? ORDER BY seq`, [r.id])) { if (k === 'fluid' && typeof t.grp === 'string' && t.grp.startsWith('eq:')) continue; rows.push(this._txRow(k, t, r, names)); }
      }
    }
    const undone = this._all(`SELECT u.*, r.report_no, r.report_date FROM tx_undo_log u JOIN reports r ON r.id = u.report_id
      WHERE u.well_id = ? AND u.restored_at IS NULL ${reportId ? 'AND u.report_id = ?' : ''} ORDER BY u.id DESC`, reportId ? [wellId, Number(reportId)] : [wellId])
      .filter((u) => kinds.includes(u.kind))
      .map((u) => {
        let t = {};
        try { t = JSON.parse(u.payload); } catch (e) { t = {}; }
        return { ...this._txRow(u.kind, { ...t, id: null, seq: u.seq }, { id: u.report_id, report_no: u.report_no, report_date: u.report_date }, names), log_id: u.id, reason: u.reason, undone_at: u.undone_at, undone_by: u.undone_by };
      });
    return { rows, undone };
  },

  // Saves the lines of one report again, through the normal save of 13.0 or 14.0.
  _txResave(kind, reportId, lines) {
    if (kind === 'fluid') {
      const d = this.getReportFluids(reportId);
      return this.saveReportFluids(reportId, { tx: lines, measured: d.measured, include_treatment: d.include_treatment, fill_loc: d.fill_loc, fill_dist: d.fill_dist, roles: d.roles || {}, equal: d.equal });
    }
    return this.saveReportInventory(reportId, lines);
  },
  _txLines(kind, reportId) {
    const table = kind === 'fluid' ? 'report_fluid_tx' : 'report_inventory_tx';
    return this._all(`SELECT * FROM ${table} WHERE report_id = ? ORDER BY seq`, [reportId]);
  },

  // Undo one saved line (kind 'product' or 'fluid', the line id from the history).
  undoTransaction(kind, txId, { reason = null } = {}) {
    if (!KINDS.includes(kind)) throw new Error('Choose product or fluid transactions.');
    const table = kind === 'fluid' ? 'report_fluid_tx' : 'report_inventory_tx';
    const t = this._get(`SELECT * FROM ${table} WHERE id = ?`, [txId]);
    if (!t) throw new Error('This transaction is no longer on its report (it was changed or undone). Refresh the history.');
    if (kind === 'fluid' && t.mix_id) throw new Error('This line comes from a mix (water, base fluid or a transfer of the mixed mud): change it under 13.0 Daily transaction → Volume transaction → Mixing.');
    const report = this._get('SELECT * FROM reports WHERE id = ?', [t.report_id]);
    const cols = kind === 'fluid' ? FL_COLS : IV_COLS;
    return this._tx(() => {
      const rest = this._txLines(kind, t.report_id).filter((x) => x.id !== t.id).map((x) => pick(x, cols));
      // A receipt split over several tanks: the receipt is smaller by the volume of the tank line undone.
      if (kind === 'fluid' && t.grp) for (const x of rest) if (x.grp === t.grp) x.grp_total_m3 = (num(x.grp_total_m3) || 0) - (num(t.volume_m3) || 0);
      const res = this._txResave(kind, t.report_id, rest);
      this._run('INSERT INTO tx_undo_log(well_id, report_id, kind, seq, payload, reason, undone_by) VALUES (?,?,?,?,?,?,?)',
        [report.well_id, t.report_id, kind, t.seq, JSON.stringify(pick(t, cols)), str(reason), this._user()]);
      const logId = this._scalar('SELECT last_insert_rowid()');
      this._audit({ well_id: report.well_id, module: 'dmr', action: 'undo-transaction', entity: 'reports', entity_id: t.report_id,
        details: { kind, line: t.seq, tx_type: t.tx_type, sub_type: t.sub_type, quantity: kind === 'fluid' ? t.volume_m3 : t.qty, reason: str(reason), log_id: logId } });
      return { undone: true, log_id: logId, report_id: t.report_id, report_no: report.report_no, errors: res.errors || [], warnings: res.warnings || [] };
    });
  },

  // Put an undone line back on its report, at the place it had.
  restoreTransaction(logId) {
    const u = this._get('SELECT * FROM tx_undo_log WHERE id = ?', [logId]);
    if (!u) throw new Error('Undone transaction not found.');
    if (u.restored_at) throw new Error('This transaction was already restored.');
    const report = this._get('SELECT * FROM reports WHERE id = ?', [u.report_id]);
    if (!report) throw new Error('Its report no longer exists.');
    const cols = u.kind === 'fluid' ? FL_COLS : IV_COLS;
    const line = pick(JSON.parse(u.payload), cols);
    return this._tx(() => {
      const lines = this._txLines(u.kind, u.report_id).map((x) => pick(x, cols));
      // A tank line of a split receipt comes back into its receipt, which grows by its volume.
      if (u.kind === 'fluid' && line.grp) {
        const same = lines.filter((x) => x.grp === line.grp);
        const total = (same.length ? num(same[0].grp_total_m3) || 0 : 0) + (num(line.volume_m3) || 0);
        for (const x of [...same, line]) x.grp_total_m3 = total;
      }
      lines.splice(Math.max(0, Math.min(lines.length, u.seq - 1)), 0, line);
      const res = this._txResave(u.kind, u.report_id, lines);
      this._run("UPDATE tx_undo_log SET restored_at = datetime('now','localtime'), restored_by = ? WHERE id = ?", [this._user(), logId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: 'restore-transaction', entity: 'reports', entity_id: u.report_id,
        details: { kind: u.kind, line: u.seq, tx_type: line.tx_type, sub_type: line.sub_type, log_id: logId } });
      return { restored: true, report_id: u.report_id, report_no: report.report_no, errors: res.errors || [], warnings: res.warnings || [] };
    });
  },
};

const perms = { transactionHistory: 'read', undoTransaction: 'edit', restoreTransaction: 'edit' };
module.exports = { methods, perms, V15_SQL };
