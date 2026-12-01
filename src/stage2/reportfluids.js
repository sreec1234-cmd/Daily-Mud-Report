'use strict';
// Daily report section 14.0: fluid inventory. The same principle as 13.0 Product inventory, for the mud itself:
//   opening volume of each location (each pit of the well, and the hole) → receipts (built, from the mud plant, from
//   another rig, base fluid, water), internal transfers (pit to pit, pit to hole, hole to pit), losses (downhole,
//   solids control, surface, dumped, left behind casing), transfers out (backload, other rig, disposal) and
//   adjustments (correction ±, gain) → closing volume = opening + in − out.
// The opening volume is the pit's initial volume (well configuration; the hole starts empty) plus every transaction of
// the earlier reports of the well, so editing an earlier report carries forward. Products used for a treatment in
// 13.0 add their volume to the pit they went into (a fresh mix is not counted again: its volume is in the "Built"
// receipt). A strapped (measured) volume can be entered per location; the difference from the calculated volume is
// shown and can be booked as a correction. All volumes are stored in m3.
// The day's figures are kept in step in the volumes table, which the report list and dashboard read.
const { num, isBlank, str } = require('../stage1/core');
const { sectionName } = require('./sections');
const { addedBy } = require('./reportinventory');

const SECTION = '2.14';
const HOLE = 'hole';
const TYPES = {
  receipt: { label: 'Receipt', subs: ['Built (fresh mix)', 'From mud plant', 'From other rig / well', 'Base fluid', 'Water'], to: true },
  transfer: { label: 'Internal transfer', subs: ['Pit to pit', 'To hole', 'From hole'], from: true, to: true },
  loss: { label: 'Loss', subs: ['Downhole', 'Solids control', 'Surface', 'Dumped', 'Left behind casing', 'Other'], from: true },
  transfer_out: { label: 'Transfer out', subs: ['Backload to mud plant', 'To other rig / well', 'Disposal'], from: true },
  adjustment: { label: 'Adjustment', subs: ['Correction', 'Gain (influx)'], to: true },
};
// Pits counted in the active (circulating) system with the hole; every other pit type is reserve / storage.
const ACTIVE_TYPES = ['Active', 'Suction'];
const EPS = 1e-6;

// A correction carries its own sign; a gain is always into the location.
const adjVol = (t) => { const v = num(t.volume_m3); if (v === null) return null; return t.sub_type === 'Gain (influx)' ? Math.abs(v) : v; };
// The direction of an internal transfer follows from where it goes.
const transferSub = (from, to) => (to === HOLE ? 'To hole' : from === HOLE ? 'From hole' : 'Pit to pit');
// Volume change of each location for one transaction (no checks).
function moves(t) {
  const v = num(t.volume_m3);
  if (v === null || !TYPES[t.tx_type]) return [];
  if (t.tx_type === 'receipt') return t.to_loc ? [[t.to_loc, v]] : [];
  if (t.tx_type === 'transfer') return t.from_loc && t.to_loc && t.from_loc !== t.to_loc ? [[t.from_loc, -v], [t.to_loc, v]] : [];
  if (t.tx_type === 'loss' || t.tx_type === 'transfer_out') return t.from_loc ? [[t.from_loc, -v]] : [];
  if (t.tx_type === 'adjustment') return t.to_loc ? [[t.to_loc, adjVol(t)]] : [];
  return [];
}
// A line that can be stored: a known type, a volume (not 0) and the locations it needs.
const complete = (t) => { const T = TYPES[t.tx_type]; const v = num(t.volume_m3); return !!T && v !== null && v !== 0 && (!T.from || !!t.from_loc) && (!T.to || !!t.to_loc); };

const V11_SQL = `
CREATE TABLE report_fluid_tx (
  id         INTEGER PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  tx_type    TEXT NOT NULL CHECK (tx_type IN ('receipt','transfer','loss','transfer_out','adjustment')),
  sub_type   TEXT,
  from_loc   TEXT,
  to_loc     TEXT,
  volume_m3  REAL NOT NULL,
  reference  TEXT,
  remarks    TEXT
);
CREATE INDEX idx_fluidtx_report ON report_fluid_tx(report_id);
CREATE TABLE report_fluid (
  report_id         INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  include_treatment INTEGER NOT NULL DEFAULT 1,
  measured          TEXT,
  updated_at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by        TEXT
);
`;

// locs: [{ key, name, kind ('pit' | 'hole'), pit_type, system ('active' | 'reserve' | 'hole'), fluid_type, color,
// capacity_m3, status, opening_m3 }]. tx: the day's transactions. treatment: Map location → m3 added by products.
// measured: { location: m3 } strapped volumes.
function evaluateFluids(locs, tx, { treatment = new Map(), measured = {} } = {}) {
  const errors = []; const warnings = [];
  const byKey = new Map(locs.map((l) => [l.key, l]));
  const nameOf = (k) => (byKey.get(k) || {}).name || k;
  const sums = new Map(locs.map((l) => [l.key, { receipt: 0, transfer_in: 0, transfer_out_int: 0, loss: 0, sent_out: 0, adj: 0, treatment: 0 }]));
  const totals = { received_m3: 0, built_m3: 0, transfer_m3: 0, loss_m3: 0, sent_out_m3: 0, adjust_m3: 0, treatment_m3: 0, losses: {}, receipts: {}, sent: {} };
  for (const s of TYPES.loss.subs) totals.losses[s] = 0;
  for (const s of TYPES.receipt.subs) totals.receipts[s] = 0;
  for (const s of TYPES.transfer_out.subs) totals.sent[s] = 0;
  tx.forEach((t, i) => {
    const T = TYPES[t.tx_type];
    const n = `Line ${i + 1}`;
    if (!T) { errors.push({ section: SECTION, message: `${n}: unknown transaction type.` }); return; }
    const v = num(t.volume_m3);
    const label = `${T.label}${t.sub_type ? ` (${t.sub_type})` : ''}`;
    if (v === null) { errors.push({ section: SECTION, message: `${n}, ${label}: enter the volume.` }); return; }
    if (t.tx_type === 'adjustment' && t.sub_type !== 'Gain (influx)') { if (v === 0) errors.push({ section: SECTION, message: `${n}, ${label}: the volume cannot be 0.` }); }
    else if (v <= 0) errors.push({ section: SECTION, message: `${n}, ${label}: the volume must be more than 0.` });
    if (t.sub_type && !T.subs.includes(t.sub_type)) errors.push({ section: SECTION, message: `${n}: "${t.sub_type}" is not one of ${T.subs.join(', ')}.` });
    if (!t.sub_type && t.tx_type !== 'transfer') errors.push({ section: SECTION, message: `${n}, ${label}: choose the ${t.tx_type === 'loss' ? 'kind of loss' : t.tx_type === 'receipt' ? 'source' : t.tx_type === 'adjustment' ? 'reason' : 'destination'}.` });
    if (T.from && !t.from_loc) errors.push({ section: SECTION, message: `${n}, ${label}: choose where the fluid comes from.` });
    if (T.to && !t.to_loc) errors.push({ section: SECTION, message: `${n}, ${label}: choose where the fluid goes.` });
    for (const k of [T.from ? t.from_loc : null, T.to ? t.to_loc : null]) if (k && !byKey.has(k)) errors.push({ section: SECTION, message: `${n}, ${label}: the pit is not on this well.` });
    if (t.tx_type === 'transfer' && t.from_loc && t.from_loc === t.to_loc) errors.push({ section: SECTION, message: `${n}, ${label}: from and to are the same.` });
    if (t.tx_type === 'receipt' && t.to_loc === HOLE) warnings.push({ section: SECTION, message: `${n}, ${label}: received straight into the hole.` });
    for (const k of [t.from_loc, t.to_loc]) { const l = byKey.get(k); if (l && l.status === 'Out of service') warnings.push({ section: SECTION, message: `${n}: ${l.name} is out of service.` }); }
    const ok = (k) => sums.has(k);
    if (t.tx_type === 'receipt' && ok(t.to_loc)) { sums.get(t.to_loc).receipt += v; totals.received_m3 += v; if (t.sub_type in totals.receipts) totals.receipts[t.sub_type] += v; if (t.sub_type === 'Built (fresh mix)') totals.built_m3 += v; }
    if (t.tx_type === 'transfer' && ok(t.from_loc) && ok(t.to_loc) && t.from_loc !== t.to_loc) { sums.get(t.from_loc).transfer_out_int += v; sums.get(t.to_loc).transfer_in += v; totals.transfer_m3 += v; }
    if (t.tx_type === 'loss' && ok(t.from_loc)) { sums.get(t.from_loc).loss += v; totals.loss_m3 += v; if (t.sub_type in totals.losses) totals.losses[t.sub_type] += v; }
    if (t.tx_type === 'transfer_out' && ok(t.from_loc)) { sums.get(t.from_loc).sent_out += v; totals.sent_out_m3 += v; if (t.sub_type in totals.sent) totals.sent[t.sub_type] += v; }
    if (t.tx_type === 'adjustment' && ok(t.to_loc)) { const a = adjVol(t); sums.get(t.to_loc).adj += a; totals.adjust_m3 += a; }
  });
  for (const [k, v] of treatment) { if (sums.has(k)) { sums.get(k).treatment += v; totals.treatment_m3 += v; } }
  const locations = locs.map((l) => {
    const s = sums.get(l.key);
    const closing = l.opening_m3 + s.receipt + s.transfer_in - s.transfer_out_int - s.loss - s.sent_out + s.adj + s.treatment;
    const m = num(measured[l.key]);
    const out = { ...l, ...s, closing_m3: closing, measured_m3: m, diff_m3: m === null ? null : m - closing,
      fill_pct: l.capacity_m3 > 0 ? closing / l.capacity_m3 * 100 : null, moved: Object.values(s).some((x) => Math.abs(x) > EPS) };
    if (closing < -EPS) errors.push({ section: SECTION, message: `${l.name}: closing volume would be ${+closing.toFixed(3)} m³; more fluid leaves than is in it.` });
    else if (l.capacity_m3 > 0 && closing > l.capacity_m3 + EPS) warnings.push({ section: SECTION, message: `${l.name}: closing volume ${+closing.toFixed(2)} m³ is more than its capacity of ${+l.capacity_m3.toFixed(2)} m³.` });
    if (m !== null && m < 0) errors.push({ section: SECTION, message: `${l.name}: the measured volume cannot be negative.` });
    else if (out.diff_m3 !== null && Math.abs(out.diff_m3) > 0.0005) warnings.push({ section: SECTION, message: `${l.name}: measured ${+m.toFixed(2)} m³ differs from the calculated ${+closing.toFixed(2)} m³ by ${out.diff_m3 > 0 ? '+' : ''}${+out.diff_m3.toFixed(2)} m³ (add a correction to book it).` });
    return out;
  });
  const sumOf = (k, f) => locations.filter(f).reduce((a, l) => a + l[k], 0);
  const sys = (s) => (l) => l.system === s;
  const all = () => true;
  const byFluid = new Map();
  for (const l of locations) {
    const k = l.kind === HOLE ? 'In hole' : (l.fluid_type || 'Fluid type not set');
    if (!byFluid.has(k)) byFluid.set(k, { fluid_type: k, color: l.kind === HOLE ? null : l.color, closing_m3: 0, locations: 0 });
    const g = byFluid.get(k); g.closing_m3 += l.closing_m3; g.locations += 1;
  }
  Object.assign(totals, {
    opening_m3: sumOf('opening_m3', all), closing_m3: sumOf('closing_m3', all),
    active_m3: sumOf('closing_m3', sys('active')), hole_m3: sumOf('closing_m3', sys(HOLE)), reserve_m3: sumOf('closing_m3', sys('reserve')),
    active_opening_m3: sumOf('opening_m3', sys('active')) + sumOf('opening_m3', sys(HOLE)),
    capacity_m3: locations.filter((l) => l.kind === 'pit').reduce((a, l) => a + (l.capacity_m3 || 0), 0),
    measured: locations.filter((l) => l.measured_m3 !== null).length,
    transactions: tx.length,
  });
  totals.circulating_m3 = totals.active_m3 + totals.hole_m3;
  // Balance of the whole location: transfers inside the well cancel out.
  totals.balance_m3 = totals.opening_m3 + totals.received_m3 + totals.treatment_m3 - totals.loss_m3 - totals.sent_out_m3 + totals.adjust_m3;
  return { locations, by_fluid: [...byFluid.values()], totals, errors, warnings };
}

const TX_COLS = ['tx_type', 'sub_type', 'from_loc', 'to_loc', 'volume_m3', 'reference', 'remarks'];
const BBL = 0.158987294928;

const methods = {
  // The pits of the well and the hole, with the opening volume before this report.
  _fluidLocations(report) {
    const { pits } = this.listPits(report.well_id);
    const earlier = this._all(`SELECT t.* FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id
      WHERE r.well_id = ? AND r.id <> ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?))`, [report.well_id, report.id, report.report_date, report.report_date, report.report_no]);
    const net = new Map();
    for (const t of earlier) for (const [k, v] of moves(t)) net.set(k, (net.get(k) || 0) + v);
    for (const [k, v] of this._treatmentAdds(report, { earlier: true })) net.set(k, (net.get(k) || 0) + v);
    const order = (p) => (p.pit_type === 'Active' ? 0 : p.pit_type === 'Suction' ? 1 : p.pit_type === 'Reserve' ? 2 : 3);
    const list = [...pits].sort((a, b) => order(a) - order(b) || (a.sort || 0) - (b.sort || 0) || a.id - b.id).map((p) => ({
      key: String(p.id), id: p.id, name: p.name, code: p.pit_code, kind: 'pit', pit_type: p.pit_type, system: ACTIVE_TYPES.includes(p.pit_type) ? 'active' : 'reserve',
      fluid_type: p.fluid_type, color: p.display_color, capacity_m3: num(p.capacity_m3), working_m3: num(p.working_capacity_m3), dead_m3: num(p.dead_volume_m3), status: p.status,
      initial_m3: num(p.initial_volume_m3) || 0, opening_m3: (num(p.initial_volume_m3) || 0) + (net.get(String(p.id)) || 0),
    }));
    list.push({ key: HOLE, id: null, name: 'Hole', code: 'HOLE', kind: HOLE, pit_type: null, system: HOLE, fluid_type: null, color: null, capacity_m3: null, status: null, initial_m3: 0, opening_m3: net.get(HOLE) || 0 });
    return list;
  },
  // Volume added by products used for a treatment (13.0), per pit: of this report (lines given, else saved), or of
  // every earlier report of the well (earlier: true). Reports that turned the treatment volume off are left out.
  _treatmentAdds(report, { earlier = false, invTx = null, include = true } = {}) {
    const out = new Map();
    if (!earlier && !include) return out;
    let lines;
    if (earlier) {
      lines = this._all(`SELECT t.product_id, t.qty, t.pit_id FROM report_inventory_tx t JOIN reports r ON r.id = t.report_id LEFT JOIN report_fluid f ON f.report_id = r.id
        WHERE r.well_id = ? AND r.id <> ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?)) AND t.tx_type = 'consumption' AND t.sub_type = 'Treatment'
          AND t.pit_id IS NOT NULL AND COALESCE(f.include_treatment, 1) = 1`, [report.well_id, report.id, report.report_date, report.report_date, report.report_no]);
    } else if (Array.isArray(invTx)) {
      lines = invTx.filter((t) => t.tx_type === 'consumption' && t.sub_type === 'Treatment' && num(t.pit_id) && num(t.product_id) && num(t.qty) > 0)
        .map((t) => ({ product_id: num(t.product_id), qty: num(t.qty), pit_id: num(t.pit_id) }));
    } else {
      lines = this._all("SELECT product_id, qty, pit_id FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND sub_type = 'Treatment' AND pit_id IS NOT NULL", [report.id]);
    }
    if (!lines.length) return out;
    const prods = new Map(this._all('SELECT * FROM products').map((p) => [p.id, p]));
    for (const l of lines) {
      const p = prods.get(l.product_id);
      if (!p) continue;
      const a = addedBy(p, l.qty);
      if (a.volume_m3 === null) continue;
      const k = String(l.pit_id);
      out.set(k, (out.get(k) || 0) + a.volume_m3);
    }
    return out;
  },
  _fluidEval(report, data, invTx) {
    const locs = this._fluidLocations(report);
    const include = data.include_treatment !== false && data.include_treatment !== 0;
    const treatment = this._treatmentAdds(report, { invTx, include });
    return evaluateFluids(locs, data.tx, { treatment, measured: data.measured });
  },

  getReportFluids(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const saved = this._get('SELECT * FROM report_fluid WHERE report_id = ?', [reportId]);
    const tx = this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [reportId]).map((t) => Object.fromEntries(['id', ...TX_COLS].map((k) => [k, t[k]])));
    let measured = {};
    try { measured = saved && saved.measured ? JSON.parse(saved.measured) : {}; } catch (e) { measured = {}; }
    const data = { tx, measured, include_treatment: saved ? !!saved.include_treatment : true };
    const prev = this._get('SELECT report_no FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no < ?)) ORDER BY report_date DESC, report_no DESC LIMIT 1', [report.well_id, report.report_date, report.report_date, report.report_no]);
    // Volumes typed on the old daily report screen, for reference.
    const legacy = saved || tx.length ? null : this._get('SELECT * FROM volumes WHERE report_id = ?', [reportId]);
    return {
      ...data, saved: !!saved, prev_report_no: prev ? prev.report_no : null, legacy: legacy || null, legacy_unit: this.getSettings().volume_unit,
      options: { types: TYPES, active_types: ACTIVE_TYPES }, updated_at: saved ? saved.updated_at : null, updated_by: saved ? saved.updated_by : null,
      check: this._fluidEval(report, data, null),
    };
  },

  validateReportFluids(reportId, data, { inventoryTx = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    return this._fluidEval(report, cleanData(data), inventoryTx);
  },

  saveReportFluids(reportId, dataIn, { strict = false } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    // Incomplete lines are checked by Validate & save; a plain save keeps the complete ones.
    const all = cleanData(dataIn);
    const tx = all.tx.filter(complete);
    const skipped = all.tx.length - tx.length;
    const res = this._fluidEval(report, strict ? all : { ...all, tx }, null);
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run('DELETE FROM report_fluid_tx WHERE report_id = ?', [reportId]);
      tx.forEach((t, i) => {
        this._run(`INSERT INTO report_fluid_tx(report_id, seq, ${TX_COLS.join(', ')}) VALUES (?, ?, ${TX_COLS.map(() => '?').join(', ')})`, [reportId, i + 1, ...TX_COLS.map((k) => t[k])]);
      });
      const measured = Object.fromEntries(Object.entries(all.measured).filter(([, v]) => v !== null));
      this._run(`INSERT INTO report_fluid(report_id, include_treatment, measured, updated_at, updated_by) VALUES (?, ?, ?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET include_treatment = excluded.include_treatment, measured = excluded.measured, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, all.include_treatment ? 1 : 0, JSON.stringify(measured), this._user()]);
      // Day figures for the report list and dashboard, in the volume unit of the settings (bbl or m³).
      const unit = this.getSettings().volume_unit;
      const f = unit === 'bbl' ? 1 / BBL : 1;
      const r = (v) => Math.round(v * f * 1000) / 1000;
      const t = res.totals; const L = t.losses;
      const old = this._get('SELECT remarks FROM volumes WHERE report_id = ?', [reportId]);
      this._run('DELETE FROM volumes WHERE report_id = ?', [reportId]);
      this._run(`INSERT INTO volumes(report_id, active, reserve, hole, built, received, dumped, loss_downhole, loss_surface, loss_sce, remarks) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [reportId, r(t.active_m3), r(t.reserve_m3), r(t.hole_m3), r(t.built_m3), r(t.received_m3 - t.built_m3), r(L.Dumped),
          r(L.Downhole + L['Left behind casing']), r(L.Surface + L.Other), r(L['Solids control']), old ? old.remarks : null]);
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-fluids' : 'save-fluids', entity: 'reports', entity_id: reportId,
        details: { transactions: tx.length, closing_m3: +t.closing_m3.toFixed(3), errors: res.errors.length } });
      return { saved: true, skipped, ...res };
    });
  },
};

function cleanTx(t) {
  const c = { tx_type: t.tx_type, sub_type: str(t.sub_type), from_loc: str(t.from_loc), to_loc: str(t.to_loc), volume_m3: num(t.volume_m3), reference: str(t.reference), remarks: str(t.remarks) };
  const T = TYPES[c.tx_type];
  if (T && !T.from) c.from_loc = null;
  if (T && !T.to) c.to_loc = null;
  if (c.tx_type === 'transfer' && c.from_loc && c.to_loc) c.sub_type = transferSub(c.from_loc, c.to_loc);
  return c;
}
function cleanData(d) {
  const x = d || {};
  const measured = {};
  for (const [k, v] of Object.entries(x.measured || {})) { if (!isBlank(v)) measured[k] = num(v); }
  return { tx: (x.tx || []).map(cleanTx), measured, include_treatment: x.include_treatment !== false && x.include_treatment !== 0 };
}

const perms = { getReportFluids: 'read', validateReportFluids: 'read', saveReportFluids: 'edit' };
module.exports = { methods, perms, V11_SQL, evaluateFluids, moves, SECTION, TYPES, HOLE, ACTIVE_TYPES };
