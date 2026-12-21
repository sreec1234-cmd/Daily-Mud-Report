'use strict';
// RECAP: well summaries built from the daily reports.
//   Interval / section cumulative usage: product consumption (13.0) per hole section, with the fluid received, lost and
//     sent out (14.0) per section. A line counts for the section it is linked to, else for the report's hole section.
//   Monthly product usage: product consumption per day of a period (a month by default).
//   Monthly fluid transactions: whole mud received in a period, with the monthly and cumulative received volumes.
// Quantities are in the product's unit, volumes canonical (m3); the window converts them to the user's units.
// Cost of a consumption = quantity × the unit price kept with the line; cost of a fluid line = volume ÷ price unit ×
// unit price (the price unit from the fluid master, for example "1 bbl").
const ExcelJS = require('exceljs');
const { num, str, isBlank } = require('../stage1/core');
const { LOSS_GROUPS, WHOLE_MUD, lossGroup } = require('./reportfluids');

// A 14.0 receipt of whole mud: from the mud plant or another rig / well (also the names of the first version of 14.0),
// or a fluid of the fluid master that is not base fluid or water.
const isWholeMudReceipt = (t) => t.tx_type === 'receipt' && t.sub_type !== 'Base fluid' && t.sub_type !== 'Water'
  && (!!t.fluid_id || WHOLE_MUD.includes(t.sub_type) || ['From mud plant', 'From other rig / well'].includes(t.sub_type));

// Hole section of each transaction line; null = follows the report's hole section.
const V13_SQL = `
ALTER TABLE report_inventory_tx ADD COLUMN section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL;
ALTER TABLE report_fluid_tx ADD COLUMN section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL;
`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 62;
const UNLINKED = 'none';
const isoDay = (d) => d.toISOString().slice(0, 10);
function daysBetween(from, to) {
  const out = [];
  const d = new Date(`${from}T00:00:00Z`); const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length <= MAX_DAYS) { out.push(isoDay(d)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
// "2026-11" → first and last day of the month; or a from/to pair as given.
function period(p = {}) {
  let from = str(p.from); let to = str(p.to);
  const m = str(p.month);
  if (m && /^\d{4}-\d{2}$/.test(m) && (!from || !to)) {
    const [y, mo] = m.split('-').map(Number);
    from = `${m}-01`;
    to = isoDay(new Date(Date.UTC(y, mo, 0)));
  }
  if (!from || !to || !DATE_RE.test(from) || !DATE_RE.test(to)) throw new Error('Choose the period (month, or from and to dates).');
  if (from > to) throw new Error('The period starts after it ends.');
  if (daysBetween(from, to).length > MAX_DAYS) throw new Error(`The period can be at most ${MAX_DAYS} days.`);
  return { from, to };
}
const lineCostSql = (a) => `CASE WHEN ${a}.price_unit_m3 > 0 AND ${a}.unit_price IS NOT NULL THEN ${a}.volume_m3 / ${a}.price_unit_m3 * ${a}.unit_price END`;

const methods = {
  // Hole sections of the well for the line link and the recap columns, in their order.
  _recapSections(wellId) {
    return this.listSections(wellId).map((s) => ({ id: s.id, label: str(s.hole_size) || `Section ${s.id}`, casing_size: s.casing_size, mud_system: s.mud_system }));
  },

  // Product consumption lines of the well: the 13.0 lines, and the product lines of reports saved before 13.0 existed
  // (product_usage of a report with no 13.0 save), each with the report's date, number and section.
  _recapConsumption(wellId, { from = null, to = null, toReport = null } = {}) {
    const where = ['r.well_id = ?']; const args = [wellId];
    if (from) { where.push('r.report_date >= ?'); args.push(from); }
    if (to) { where.push('r.report_date <= ?'); args.push(to); }
    if (toReport) { where.push('(r.report_date < ? OR (r.report_date = ? AND r.report_no <= ?))'); args.push(toReport.report_date, toReport.report_date, toReport.report_no); }
    const w = where.join(' AND ');
    const tx = this._all(`SELECT r.id AS report_id, r.report_date, r.report_no, COALESCE(t.section_id, r.section_id) AS section_id, t.product_id, t.qty, t.unit_price
      FROM report_inventory_tx t JOIN reports r ON r.id = t.report_id WHERE ${w} AND t.tx_type = 'consumption'`, args);
    const legacy = this._all(`SELECT r.id AS report_id, r.report_date, r.report_no, r.section_id, u.product_id, u.used AS qty, u.unit_price
      FROM product_usage u JOIN reports r ON r.id = u.report_id WHERE ${w} AND u.used > 0
        AND NOT EXISTS (SELECT 1 FROM report_inventory ri WHERE ri.report_id = r.id) AND NOT EXISTS (SELECT 1 FROM report_inventory_tx t2 WHERE t2.report_id = r.id)`, args);
    return [...tx, ...legacy];
  },

  // Products with the well's price (else the master price) and the pack text.
  _recapProducts(wellId, ids) {
    if (!ids.length) return new Map();
    const rows = this._all(`SELECT p.id, p.code, p.name, p.category, p.unit, p.unit_size, p.packaging, p.unit_price AS master_price, wp.unit_price AS well_price
      FROM products p LEFT JOIN well_products wp ON wp.product_id = p.id AND wp.well_id = ? WHERE p.id IN (${ids.map(() => '?').join(',')})`, [wellId, ...ids]);
    return new Map(rows.map((p) => [p.id, { product_id: p.id, code: p.code, name: p.name, category: p.category, unit: p.unit, unit_size: p.packaging || p.unit_size || p.unit || null,
      price: num(p.well_price) ?? num(p.master_price) }]));
  },

  // Report header for a recap: the well, and the last report of the period (or up to the chosen report).
  _recapHeader(wellId, { report = null, to = null } = {}) {
    const w = this.getWellMaster ? this.getWellMaster(wellId) : this.getWell(wellId);
    if (!w) throw new Error('Well not found.');
    const r = report || (to
      ? this._get('SELECT * FROM reports WHERE well_id = ? AND report_date <= ? ORDER BY report_date DESC, report_no DESC LIMIT 1', [wellId, to])
      : this._get('SELECT * FROM reports WHERE well_id = ? ORDER BY report_date DESC, report_no DESC LIMIT 1', [wellId]));
    const s2 = r ? this._get('SELECT * FROM report_s2 WHERE report_id = ?', [r.id]) : null;
    const sec = r && r.section_id ? this._get('SELECT * FROM sections WHERE id = ?', [r.section_id]) : null;
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const legacyM = (v) => (num(v) === null ? null : legacyFt ? v * 0.3048 : Number(v));
    return {
      well_name: w.name, well_code: w.well_code || null, rig_name: w.rig_name || null, field: w.field || null, location: w.location || null,
      operator: w.client_name || w.operator || null, contractor: w.contractor_name || null, contract_ref: w.contract_ref || null,
      spud_date: w.spud_date || w.planned_spud_date || null,
      report_id: r ? r.id : null, report_date: r ? r.report_date : null, report_no: r ? r.report_no : null, section: sec ? sec.hole_size : null,
      md_m: s2 && s2.md_m !== null ? s2.md_m : r ? legacyM(r.md) : null, tvd_m: s2 && s2.tvd_m !== null ? s2.tvd_m : r ? legacyM(r.tvd) : null,
      inc_deg: s2 ? s2.inc_deg : null, azi_deg: s2 ? s2.azi_deg : null, bit_depth_m: s2 ? s2.bit_depth_m : null,
      formation: s2 ? s2.formation : null, operator_rep: s2 ? s2.operator_rep : null, contractor_rep: s2 ? s2.contractor_rep : null,
      activity: (s2 && s2.activity) || (r && r.activity) || null, fluid_system: (sec && sec.mud_system) || (r && r.mud_type) || null,
    };
  },

  // Reports of the well for the "up to report" choice.
  recapReports(wellId) {
    return this._all('SELECT id, report_no, report_date FROM reports WHERE well_id = ? ORDER BY report_date DESC, report_no DESC', [wellId]);
  },

  // Interval / section cumulative usage, from the first report up to the chosen report (default: all reports).
  recapIntervalUsage(wellId, { toReportId = null } = {}) {
    const toReport = toReportId ? this._get('SELECT * FROM reports WHERE id = ? AND well_id = ?', [toReportId, wellId]) : null;
    if (toReportId && !toReport) throw new Error('Report not found.');
    const sections = this._recapSections(wellId);
    const known = new Set(sections.map((s) => s.id));
    const key = (sid) => (sid && known.has(sid) ? String(sid) : UNLINKED);
    const lines = this._recapConsumption(wellId, { toReport });
    const prods = this._recapProducts(wellId, [...new Set(lines.map((l) => l.product_id))]);
    const per = new Map();
    const costBy = {}; let cost = 0; let unpriced = 0;
    for (const l of lines) {
      const p = prods.get(l.product_id); if (!p) continue;
      if (!per.has(l.product_id)) per.set(l.product_id, { ...p, qty: {}, cost_by: {}, total_qty: 0, cost: 0 });
      const g = per.get(l.product_id); const k = key(l.section_id);
      const q = num(l.qty) || 0;
      const price = num(l.unit_price) ?? p.price;
      g.qty[k] = (g.qty[k] || 0) + q; g.total_qty += q;
      if (price === null) { unpriced++; continue; }
      g.cost_by[k] = (g.cost_by[k] || 0) + q * price; g.cost += q * price;
      costBy[k] = (costBy[k] || 0) + q * price; cost += q * price;
    }
    const products = [...per.values()].sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || String(a.name).localeCompare(String(b.name)));
    // Fluids per section: received by source, losses by group, sent out by destination, and the cost of the received mud.
    const where = toReport ? ' AND (r.report_date < ? OR (r.report_date = ? AND r.report_no <= ?))' : '';
    const fx = this._all(`SELECT t.tx_type, t.sub_type, t.volume_m3, COALESCE(t.section_id, r.section_id) AS section_id, ${lineCostSql('t')} AS cost
      FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND t.tx_type IN ('receipt','loss','transfer_out')${where}`,
    [wellId, ...(toReport ? [toReport.report_date, toReport.report_date, toReport.report_no] : [])]);
    const FROWS = [
      ['whole_mud', 'Whole mud received'], ['base_fluid', 'Base fluid received'], ['water', 'Water received'],
      ['loss_downhole', 'Losses downhole'], ['loss_sce', 'Losses solids control'], ['loss_surface', 'Losses surface'], ['loss_dumped', 'Dumped'],
      ['sent_out', 'Backload and sent out'],
    ];
    const fl = Object.fromEntries(FROWS.map(([k]) => [k, {}]));
    const fluidCost = {}; let fluidCostTotal = 0;
    for (const t of fx) {
      const v = num(t.volume_m3) || 0; const k = key(t.section_id);
      let row = null;
      if (t.tx_type === 'receipt') row = t.sub_type === 'Base fluid' ? 'base_fluid' : t.sub_type === 'Water' ? 'water' : 'whole_mud';
      else if (t.tx_type === 'loss') row = `loss_${lossGroup(t.sub_type)}`;
      else row = 'sent_out';
      fl[row][k] = (fl[row][k] || 0) + v;
      if (t.tx_type === 'receipt' && num(t.cost) !== null) { fluidCost[k] = (fluidCost[k] || 0) + t.cost; fluidCostTotal += t.cost; }
    }
    const fluids = FROWS.map(([k, label]) => ({ key: k, label, by: fl[k], total_m3: Object.values(fl[k]).reduce((a, b) => a + b, 0) })).filter((r) => r.total_m3 > 0);
    const used = new Set([...products.flatMap((p) => Object.keys(p.qty)), ...fluids.flatMap((f) => Object.keys(f.by))]);
    const cols = [...sections.map((s) => ({ key: String(s.id), label: s.label, mud_system: s.mud_system })), ...(used.has(UNLINKED) ? [{ key: UNLINKED, label: 'No section' }] : [])];
    return {
      header: this._recapHeader(wellId, { report: toReport }), columns: cols, products, fluids,
      totals: { cost_by: costBy, cost, fluid_cost_by: fluidCost, fluid_cost: fluidCostTotal, unpriced }, currency: this._recapCurrency(wellId),
    };
  },

  // Product consumption per day of the period.
  recapMonthlyProducts(wellId, p = {}) {
    const { from, to } = period(p);
    const days = daysBetween(from, to);
    const lines = this._recapConsumption(wellId, { from, to });
    const prods = this._recapProducts(wellId, [...new Set(lines.map((l) => l.product_id))]);
    const per = new Map(); const costByDay = {}; let cost = 0; let unpriced = 0;
    for (const l of lines) {
      const pr = prods.get(l.product_id); if (!pr) continue;
      if (!per.has(l.product_id)) per.set(l.product_id, { ...pr, by_day: {}, total_qty: 0, cost: 0 });
      const g = per.get(l.product_id); const q = num(l.qty) || 0;
      g.by_day[l.report_date] = (g.by_day[l.report_date] || 0) + q; g.total_qty += q;
      const price = num(l.unit_price) ?? pr.price;
      if (price === null) { unpriced++; continue; }
      g.cost += q * price; cost += q * price; costByDay[l.report_date] = (costByDay[l.report_date] || 0) + q * price;
    }
    const products = [...per.values()].sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || String(a.name).localeCompare(String(b.name)));
    return { header: this._recapHeader(wellId, { to }), from, to, days, products, totals: { cost, cost_by_day: costByDay, unpriced }, currency: this._recapCurrency(wellId) };
  },

  // Monthly fluid transactions (Build 90): only the whole mud received (14.0 receipts of whole mud: from the mud plant,
  // from another rig / well, or a fluid of the fluid master), line by line in the period, with the received volume and
  // cost to date of each line (cumulative in the period and for the well), and a summary per month from the first
  // receipt of the well to the end of the period. Base fluid, water, losses, transfers and backload are left out.
  recapMonthlyFluids(wellId, p = {}) {
    const { from, to } = period(p);
    const cat = new Map((this.listWellFormulations ? this.listWellFormulations(wellId) : []).map((f) => [f.revision_id, f]));
    // Every whole mud receipt of the well up to the end of the period, in order (the cumulative starts at the first).
    const all = this._all(`SELECT t.*, r.report_date, r.report_no, ${lineCostSql('t')} AS cost FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id
      WHERE r.well_id = ? AND r.report_date <= ? AND t.tx_type = 'receipt' ORDER BY r.report_date, r.report_no, t.seq`, [wellId, to])
      .filter((t) => isWholeMudReceipt(t));
    const mwOf = (id) => {
      if (!id) return null;
      const f = cat.get(id);
      if (f) return num(f.mud_weight_kgm3);
      const r = this._get('SELECT mud_weight_kgm3 FROM obm_formulation_revisions WHERE id = ?', [id]);
      return r ? num(r.mud_weight_kgm3) : null;
    };
    const unitOf = (id) => { const f = id ? cat.get(id) : null; return f ? f.unit_size : null; };
    let cumWell = 0; let cumWellCost = 0; let cumPer = 0; let cumPerCost = 0;
    let beforeM3 = 0; let beforeCost = 0;
    const received = [];
    const months = new Map();
    for (const t of all) {
      const v = num(t.volume_m3) || 0; const c = num(t.cost);
      cumWell += v; cumWellCost += c || 0;
      const mk = t.report_date.slice(0, 7);
      if (!months.has(mk)) months.set(mk, { month: mk, lines: 0, volume_m3: 0, cost: 0, in_period_m3: 0 });
      const m = months.get(mk); m.lines++; m.volume_m3 += v; m.cost += c || 0;
      if (t.report_date < from) { beforeM3 += v; beforeCost += c || 0; continue; }
      m.in_period_m3 += v;
      cumPer += v; cumPerCost += c || 0;
      received.push({
        date: t.report_date, report_no: t.report_no, sub_type: t.sub_type, fluid: t.fluid_label || null, fluid_id: t.fluid_id, mw_kgm3: mwOf(t.fluid_id),
        unit_price: num(t.unit_price), price_unit: unitOf(t.fluid_id), rate_m3: num(t.price_unit_m3) > 0 && num(t.unit_price) !== null ? t.unit_price / t.price_unit_m3 : null,
        volume_m3: v, cost: c, reference: t.reference || null, remarks: t.remarks || null,
        cum_period_m3: cumPer, cum_well_m3: cumWell, cum_period_cost: cumPerCost, cum_well_cost: cumWellCost,
      });
    }
    // Monthly summary: each month with a receipt, with the cumulative volume and cost to the end of the month.
    let cv = 0; let cc = 0;
    const monthly = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((m) => {
      cv += m.volume_m3; cc += m.cost;
      return { ...m, cum_m3: cv, cum_cost: cc, in_period: m.month >= from.slice(0, 7) && m.month <= to.slice(0, 7) };
    });
    const sum = (xs, k) => xs.reduce((a, x) => a + (num(x[k]) || 0), 0);
    return {
      header: this._recapHeader(wellId, { to }), from, to, received, monthly,
      totals: {
        received_m3: sum(received, 'volume_m3'), received_cost: sum(received, 'cost'), lines: received.length,
        unpriced: received.filter((x) => x.cost === null).length,
        before_m3: beforeM3, before_cost: beforeCost, cum_m3: cumWell, cum_cost: cumWellCost,
      },
      currency: this._recapCurrency(wellId),
    };
  },

  // The well's reporting currency (as the daily report shows it), else the settings currency.
  _recapCurrency(wellId) {
    const cfg = this._get('SELECT * FROM well_currency_config WHERE well_id = ?', [wellId]);
    return (cfg && (cfg.reporting_currency || cfg.default_currency)) || this.getSettings().currency || '';
  },

  // Excel workbook of a recap as shown in the window: { title, sheet, header: [[label, value]], tables: [{ title,
  // columns: [label], num: [bool], rows: [[...]], foot: [...] }] }.
  async recapWorkbook(spec) {
    const s = spec || {};
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(String(s.sheet || 'Recap').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    let r = 1;
    const width = Math.max(4, ...(s.tables || []).map((t) => (t.columns || []).length));
    ws.getCell(r, 1).value = String(s.title || 'Recap'); ws.getCell(r, 1).font = { bold: true, size: 14 }; r += 2;
    const hdr = (s.header || []).filter((h) => Array.isArray(h));
    for (let i = 0; i < hdr.length; i += 3) {
      hdr.slice(i, i + 3).forEach(([k, v], j) => {
        const c = 1 + j * Math.max(2, Math.floor(width / 3));
        ws.getCell(r, c).value = String(k); ws.getCell(r, c).font = { bold: true, color: { argb: 'FF546E7A' } };
        ws.getCell(r, c + 1).value = isBlank(v) ? '' : v;
      });
      r++;
    }
    r++;
    const border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    for (const t of s.tables || []) {
      if (t.title) { ws.getCell(r, 1).value = String(t.title); ws.getCell(r, 1).font = { bold: true, size: 12 }; r++; }
      (t.columns || []).forEach((c, j) => {
        const cell = ws.getCell(r, j + 1); cell.value = String(c); cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6B5C' } }; cell.border = border; cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      });
      r++;
      for (const row of [...(t.rows || []), ...(t.foot ? [t.foot] : [])]) {
        row.forEach((v, j) => {
          const cell = ws.getCell(r, j + 1);
          cell.value = v === null || v === undefined ? '' : v; cell.border = border;
          if (typeof v === 'number') cell.numFmt = (t.fmt && t.fmt[j]) || '#,##0.00';
        });
        if (t.foot && row === t.foot) row.forEach((_, j) => { ws.getCell(r, j + 1).font = { bold: true }; });
        r++;
      }
      r++;
    }
    ws.columns.forEach((c, j) => { c.width = j === 0 ? 30 : 13; });
    return new Uint8Array(await wb.xlsx.writeBuffer());
  },
};

const perms = { recapReports: 'read', recapIntervalUsage: 'read', recapMonthlyProducts: 'read', recapMonthlyFluids: 'read', recapWorkbook: 'read' };
module.exports = { methods, perms, V13_SQL, period, daysBetween, UNLINKED, isWholeMudReceipt };
