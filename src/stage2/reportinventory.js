'use strict';
// Daily report section 13.0: product inventory. Transactions of the day for each product of the well:
//   receipt (purchase, transfer in), consumption (fresh mix or treatment, into a pit), transfer out (rig, warehouse),
//   adjustment: damaged (stock down), returned to stock (stock up), correction (+ or −).
// Closing stock = opening stock + receipts − consumption − transfers out ± adjustments, with the opening stock taken
// from every earlier report of the well (so editing an earlier report carries forward). The day's totals are kept in
// step in the product_usage table, which the report list, dashboard, costs and the stock of earlier versions read:
// received = receipts + positive adjustments, used = consumption, returned = transfers out + negative adjustments.
// Volume added to the mud by a consumption: liquids packed by volume add their volume; products packed by mass add
// mass ÷ density (density from the product's density, else SG × 1000).
const { num, isBlank, str } = require('../stage1/core');
const { sectionName } = require('./sections');
const MIX = require('./mixing');

const SECTION = '2.13';
const TYPES = {
  // Warehouse and Supplier (build 49) first; Purchase and Transfer in stay for the lines saved with them.
  receipt: { label: 'Receipt', subs: ['Warehouse', 'Supplier', 'Purchase', 'Transfer in'] },
  consumption: { label: 'Consumption', subs: ['Fresh mix', 'Treatment'] },
  transfer_out: { label: 'Transfer out', subs: ['Rig', 'Warehouse', 'Other'] },
  adjustment: { label: 'Adjustment', subs: ['Damaged', 'Returned', 'Correction'] },
};
// Direction of an adjustment follows its reason: damaged takes stock off, returned (to stock) puts it back, the
// quantity is entered without a sign; a correction carries its own sign.
const ADJ_SIGN = { Damaged: -1, Returned: 1 };
const adjQty = (t) => { const q = num(t.qty); if (q === null) return null; return ADJ_SIGN[t.sub_type] ? ADJ_SIGN[t.sub_type] * Math.abs(q) : q; };
// A line that can be stored: a product and a quantity (not 0).
const complete = (t) => !!t.product_id && TYPES[t.tx_type] && num(t.qty) !== null && num(t.qty) !== 0;
const MASS = { kg: 1, g: 0.001, lb: 0.45359237, lbs: 0.45359237, mt: 1000, tonne: 1000, tonnes: 1000, t: 1000 };
const VOLUME = { l: 0.001, ltr: 0.001, litre: 0.001, liter: 0.001, litres: 0.001, liters: 0.001, gal: 0.003785411784, usg: 0.003785411784, gallon: 0.003785411784, gallons: 0.003785411784, bbl: 0.158987294928, m3: 1 };
const PACK_UNITS = ['kg', 'lb', 'tonne', 'L', 'gal', 'bbl', 'm3'];

const V10_SQL = `
ALTER TABLE products ADD COLUMN pack_size REAL;
ALTER TABLE products ADD COLUMN pack_unit TEXT;
CREATE TABLE report_inventory_tx (
  id         INTEGER PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  tx_type    TEXT NOT NULL CHECK (tx_type IN ('receipt','consumption','transfer_out','adjustment')),
  sub_type   TEXT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty        REAL NOT NULL,
  pit_id     INTEGER REFERENCES mud_pits(id) ON DELETE SET NULL,
  pit_label  TEXT,
  reference  TEXT,
  unit_price REAL,
  remarks    TEXT
);
CREATE INDEX idx_invtx_report ON report_inventory_tx(report_id);
CREATE TABLE report_inventory (
  report_id  INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT
);
`;

// Version 20: a consumption goes into the Active or the Reserve system (system) and its quantity is split over tanks
// of that system; it is kept as one line per tank, with the group (grp) on each line.
const V20_SQL = `
ALTER TABLE report_inventory_tx ADD COLUMN grp TEXT;
ALTER TABLE report_inventory_tx ADD COLUMN system TEXT;
`;
const SYSTEMS = ['active', 'reserve'];
const EPS_Q = 1e-6;

// A consumption is entered once with its quantity and the system, then split over tanks (dist: [{ pit_id, qty }]).
// Lines out: one per tank, with the group and the line of the window (ui_ix). What is not put into a tank stays as a
// line without a tank, so the stock always uses the whole quantity. Other lines are passed through.
let grpSeq = 0;
const newGrp = () => `c${Date.now().toString(36)}${(grpSeq++).toString(36)}`;
function expandInvTx(list) {
  const out = [];
  (list || []).forEach((t, i) => {
    if (!t || t.tx_type !== 'consumption' || !Array.isArray(t.dist)) { out.push({ ...t, ui_ix: i }); return; }
    const grp = str(t.grp) || newGrp();
    const base = { ...t, dist: undefined, grp, system: SYSTEMS.includes(t.system) ? t.system : null, ui_ix: i };
    const total = num(t.qty);
    const rows = t.dist.filter((d) => d && (num(d.pit_id) || (num(d.qty) || 0) !== 0)).map((d) => ({ pit_id: num(d.pit_id), qty: num(d.qty) || 0 }));
    if (!rows.length) { out.push({ ...base, pit_id: null, pit_label: null, qty: total }); return; }
    let put = 0;
    for (const d of rows) { out.push({ ...base, pit_id: d.pit_id, pit_label: null, qty: d.qty }); put += d.qty; }
    if (total !== null && total - put > EPS_Q) out.push({ ...base, pit_id: null, pit_label: null, qty: total - put });
  });
  return out;
}
// Saved lines back to one consumption per group, with its split over the tanks.
function collapseInvTx(tx) {
  const out = []; const byGrp = new Map();
  for (const t of tx) {
    if (t.tx_type !== 'consumption') { out.push(t); continue; }
    const d = { pit_id: t.pit_id, qty: t.qty };
    if (t.grp && byGrp.has(t.grp)) { const g = byGrp.get(t.grp); g.qty = (num(g.qty) || 0) + (num(t.qty) || 0); if (t.pit_id) g.dist.push(d); continue; }
    const r = { ...t, dist: t.pit_id ? [d] : [] };
    delete r.pit_id; delete r.pit_label;
    if (t.grp) byGrp.set(t.grp, r);
    out.push(r);
  }
  for (const r of out) if (r.tx_type === 'consumption') r.qty = num(r.qty) === null ? null : +Number(r.qty).toFixed(9);
  return out;
}

// "25 kg sack", "50 lb", "55 gal drum", "1 MT big bag", "208 L" → { size, unit, kind, si } (si: kg or m3 per pack).
function parsePack(text) {
  if (isBlank(text)) return null;
  // "1,000 kg" (thousands) → 1000; "1,5 MT" (decimal comma) → 1.5.
  const tx = String(text).toLowerCase().replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2');
  const m = tx.match(/(\d+(?:\.\d+)?)\s*-?\s*(kg|g|lbs?|mt|tonnes?|t|l|ltr|litres?|liters?|gal(?:lons?)?|usg|bbl|m3|m³)\b/);
  if (!m) return null;
  return packOf(Number(m[1]), m[2].replace('m³', 'm3'));
}
function packOf(size, unit) {
  const u = String(unit || '').toLowerCase().replace('m³', 'm3');
  if (!(size > 0)) return null;
  if (MASS[u]) return { size, unit: u === 'lbs' ? 'lb' : ['mt', 'tonnes', 't'].includes(u) ? 'tonne' : u, kind: 'mass', si: size * MASS[u] };
  const vk = u.startsWith('gal') ? 'gal' : u;
  if (VOLUME[vk]) return { size, unit: ['l', 'ltr', 'litre', 'liter', 'litres', 'liters'].includes(u) ? 'L' : vk === 'usg' ? 'gal' : vk, kind: 'volume', si: size * VOLUME[vk] };
  return null;
}
// Pack of a product: the pack size entered in the master inventory, else read from its packaging or unit text.
function productPack(p) {
  const own = packOf(num(p.pack_size), p.pack_unit);
  if (own) return { ...own, from: 'master' };
  for (const t of [p.packaging, p.unit_size, p.unit]) { const x = parsePack(t); if (x) return { ...x, from: 'text' }; }
  return null;
}
const densityOf = (p) => (num(p.density_kgm3) > 0 ? num(p.density_kgm3) : num(p.sg) > 0 ? num(p.sg) * 1000 : null);

// Volume (m3) and mass (kg) that qty packs of a product add to the mud; reason when it cannot be worked out.
function addedBy(p, qty) {
  const pack = productPack(p);
  if (!pack) return { volume_m3: null, mass_kg: null, reason: 'no pack size (Master inventory → pack size, or packaging such as "25 kg sack")' };
  const rho = densityOf(p);
  if (pack.kind === 'volume') return { volume_m3: qty * pack.si, mass_kg: rho ? qty * pack.si * rho : null, reason: null };
  if (!rho) return { volume_m3: null, mass_kg: qty * pack.si, reason: 'no SG or density' };
  return { volume_m3: qty * pack.si / rho, mass_kg: qty * pack.si, reason: null };
}

// tx: the day's transactions. catalog: products by id with opening, price, min_stock, density and pack.
// The unit of a product in a message: its unit name (sack, drum…), "units" when the unit is a number or blank.
const unitWord = (u) => { const s = String(u || '').trim(); return !s || /^[\d.,\s]+$/.test(s) ? 'units' : s; };
function evaluateInventory(catalog, tx, pits = []) {
  const errors = []; const warnings = [];
  const byId = new Map(catalog.map((p) => [p.product_id, p]));
  const sums = new Map();
  const sum = (pid) => { if (!sums.has(pid)) sums.set(pid, { receipt: 0, consumption: 0, transfer_out: 0, adj_plus: 0, adj_minus: 0, cost: 0, volume_m3: 0, mass_kg: 0, volume_unknown: 0 }); return sums.get(pid); };
  const noVolume = new Set();
  const rows = tx.map((t, i) => {
    const n = `Line ${i + 1}`;
    const p = byId.get(Number(t.product_id));
    const qty = num(t.qty);
    const type = TYPES[t.tx_type];
    const out = { cost: null, volume_m3: null, mass_kg: null, reason: null };
    if (!type) { errors.push({ section: SECTION, message: `${n}: unknown transaction type.` }); return out; }
    if (!p) { errors.push({ section: SECTION, message: `${n} (${type.label}): choose a product.` }); return out; }
    const label = `${type.label} of ${p.name}`;
    if (qty === null) { errors.push({ section: SECTION, message: `${label}: enter the quantity.` }); return out; }
    if (t.tx_type === 'adjustment') {
      if (qty === 0) errors.push({ section: SECTION, message: `${label}: the quantity cannot be 0.` });
      else if (!t.sub_type) errors.push({ section: SECTION, message: `${label}: choose damaged, returned or correction.` });
    }
    else if (qty <= 0) errors.push({ section: SECTION, message: `${label}: the quantity must be more than 0.` });
    if (t.sub_type && !type.subs.includes(t.sub_type)) errors.push({ section: SECTION, message: `${label}: "${t.sub_type}" is not one of ${type.subs.join(', ')}.` });
    const s = sum(p.product_id);
    if (t.tx_type === 'receipt') s.receipt += qty;
    if (t.tx_type === 'transfer_out') s.transfer_out += qty;
    if (t.tx_type === 'adjustment') { const a = adjQty(t); if (a > 0) s.adj_plus += a; else s.adj_minus += -a; }
    if (t.tx_type === 'consumption') {
      if (!t.sub_type) errors.push({ section: SECTION, message: `${label}: choose fresh mix or treatment.` });
      if (Array.isArray(t.dist)) {
        // Split over the tanks of the system chosen: the quantities put into the tanks add up to the quantity used.
        if (!SYSTEMS.includes(t.system)) errors.push({ section: SECTION, message: `${label}: choose the Active or the Reserve system.` });
        const ds = t.dist.filter((d) => d && (num(d.pit_id) || (num(d.qty) || 0) !== 0));
        const put = ds.reduce((a, d) => a + (num(d.qty) || 0), 0);
        // Added to the Active or the Reserve system: counted against that system, no tank asked (the mix under 14.0 → Mixing
        // shares it into tanks when the user does so).
        if (!ds.length) { if (!SYSTEMS.includes(t.system)) warnings.push({ section: SECTION, message: `${label}: not put into any tank yet.` }); }
        else if (qty !== null && Math.abs(qty - put) > EPS_Q * Math.max(1, Math.abs(qty)) && !t.mix_id) {
          const u = unitWord(p.unit); const q2 = (x) => +x.toFixed(2);
          errors.push({ section: SECTION, message: `${label}: ${q2(put)} of the ${q2(qty)} ${u} used ${qty > put ? `is put into tanks; ${q2(qty - put)} ${u} still to put into a tank` : `is put into tanks; ${q2(put - qty)} ${u} too much`}.`.replace(/\s+/g, ' ') });
        }
        const seen = new Set();
        for (const d of ds) {
          if (!num(d.pit_id)) errors.push({ section: SECTION, message: `${label}: choose the tank for each part of the volume.` });
          else if (pits.length && !pits.some((x) => x.id === Number(d.pit_id))) errors.push({ section: SECTION, message: `${label}: a tank is not on this well.` });
          else if (seen.has(Number(d.pit_id))) errors.push({ section: SECTION, message: `${label}: the same tank is chosen twice.` });
          if ((num(d.qty) || 0) < 0) errors.push({ section: SECTION, message: `${label}: a tank cannot take a negative quantity.` });
          if (num(d.pit_id)) seen.add(Number(d.pit_id));
        }
      } else {
        if (!t.pit_id && isBlank(t.pit_label)) warnings.push({ section: SECTION, message: `${label}: no pit chosen.` });
        if (t.pit_id && pits.length && !pits.some((x) => x.id === Number(t.pit_id))) errors.push({ section: SECTION, message: `${label}: the pit is not on this well.` });
      }
      s.consumption += qty;
      const price = num(t.unit_price) ?? p.price;
      out.cost = price === null ? null : qty * price;
      if (out.cost !== null) s.cost += out.cost;
      const a = addedBy(p, qty);
      Object.assign(out, a);
      if (a.volume_m3 === null) { s.volume_unknown += 1; noVolume.add(`${p.name}: ${a.reason}`); } else s.volume_m3 += a.volume_m3;
      if (a.mass_kg !== null) s.mass_kg += a.mass_kg;
    }
    return out;
  });
  for (const x of noVolume) warnings.push({ section: SECTION, message: `Volume added not counted for ${x}.` });
  // Stock of every product with an opening stock or a transaction today.
  const stock = catalog.filter((p) => Math.abs(p.opening) > 1e-9 || sums.has(p.product_id)).map((p) => {
    const s = sums.get(p.product_id) || sum(p.product_id);
    const closing = p.opening + s.receipt - s.consumption - s.transfer_out + s.adj_plus - s.adj_minus;
    if (closing < -1e-9) errors.push({ section: SECTION, message: `${p.name}: closing stock would be ${+closing.toFixed(2)} ${unitWord(p.unit)}; more is used or sent out than is on location.` });
    else if (p.min_stock !== null && p.min_stock !== undefined && closing < p.min_stock) warnings.push({ section: SECTION, message: `${p.name}: closing stock ${+closing.toFixed(3)} is below the minimum of ${p.min_stock}.` });
    return { product_id: p.product_id, code: p.code, name: p.name, unit: p.unit, category: p.category, opening: p.opening, ...s, closing, min_stock: p.min_stock, price: p.price,
      below_min: p.min_stock !== null && p.min_stock !== undefined && closing < p.min_stock, value: p.price === null ? null : closing * p.price };
  }).sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || a.name.localeCompare(b.name));
  // Volume added by pit and use.
  const pitName = (t) => { const x = pits.find((q) => q.id === Number(t.pit_id)); return x ? `${x.name}${x.pit_type ? ` (${x.pit_type})` : ''}` : (t.pit_label || 'No pit chosen'); };
  // Per tank: each part of a consumption split over tanks, in proportion to its quantity.
  const byPit = new Map();
  expandInvTx(tx).forEach((t) => {
    const i = t.ui_ix; const u = tx[i];
    if (t.tx_type !== 'consumption' || !rows[i] || num(t.qty) === null || num(u.qty) === null) return;
    const f = num(u.qty) ? num(t.qty) / num(u.qty) : 0;
    const k = `${t.sub_type || ''}|${pitName(t)}`;
    if (!byPit.has(k)) byPit.set(k, { use: t.sub_type || '', pit: pitName(t), pit_id: num(t.pit_id), pit_type: (pits.find((q) => q.id === Number(t.pit_id)) || {}).pit_type || null, volume_m3: 0, mass_kg: 0, products: 0, unknown: 0, cost: 0 });
    const g = byPit.get(k);
    g.products += 1;
    if (rows[i].volume_m3 === null) g.unknown += 1; else g.volume_m3 += rows[i].volume_m3 * f;
    if (rows[i].mass_kg !== null) g.mass_kg += rows[i].mass_kg * f;
    if (rows[i].cost !== null) g.cost += rows[i].cost * f;
  });
  const pitRows = [...byPit.values()];
  const tot = (k, use) => pitRows.filter((g) => !use || g.use === use).reduce((a, g) => a + g[k], 0);
  return {
    rows,
    stock,
    pits: pitRows,
    totals: {
      daily_cost: stock.reduce((a, s) => a + s.cost, 0),
      volume_m3: tot('volume_m3'), volume_fresh_m3: tot('volume_m3', 'Fresh mix'), volume_treatment_m3: tot('volume_m3', 'Treatment'),
      mass_kg: tot('mass_kg'), volume_unknown: tot('unknown'),
      transactions: tx.length, below_min: stock.filter((s) => s.below_min).length,
      stock_value: stock.reduce((a, s) => a + (s.value || 0), 0),
    },
    errors,
    warnings,
  };
}

const TX_COLS = ['tx_type', 'sub_type', 'product_id', 'qty', 'pit_id', 'pit_label', 'reference', 'unit_price', 'remarks', 'section_id', 'grp', 'system', 'mix_id'];
// The checks of 13.0 with the mixes: consumption put into a mix goes into its tank; the mixes are worked out and their
// checks added.
// holePit: the pit a hole filled from the Active system goes through (the 14.0 fill pit). The volume mixed is worked
// out first, so each tank of a mix gets exactly the volume typed for it (MIX.shares).
function evaluateWithMixes(catalog, tx, pits, mixesIn, holePit = null, show = null) {
  const products = new Map(catalog.map((p) => [p.product_id, p]));
  const rm = MIX.resolveHole(mixesIn, holePit);
  const m = MIX.evaluateMixes(rm, tx, products, addedBy, pits, show);
  const mixes = MIX.withMixed(rm, m.mixes);
  const res = evaluateInventory(catalog, MIX.bindMixLines(tx, mixes), pits);
  res.mixes = m.mixes; res.mix_totals = m.totals;
  res.errors.push(...m.errors); res.warnings.push(...m.warnings);
  return res;
}

const methods = {
  // Products of the well (assigned ones, and any with stock or a transaction), with the opening stock before this report.
  _inventoryCatalog(report) {
    const inv = this.inventory(report.well_id, report.id);
    const open = new Map(inv.map((x) => [x.product_id, x]));
    const assigned = this._all(`SELECT wp.product_id, wp.unit_price AS well_price, wp.min_stock, wp.status AS well_status FROM well_products wp WHERE wp.well_id = ?`, [report.well_id]);
    const asg = new Map(assigned.map((a) => [a.product_id, a]));
    const today = new Set(this._all('SELECT DISTINCT product_id FROM report_inventory_tx WHERE report_id = ? UNION SELECT product_id FROM product_usage WHERE report_id = ?', [report.id, report.id]).map((x) => x.product_id));
    const all = this._all('SELECT * FROM products ORDER BY category, name');
    const useAll = !assigned.length;
    return all.filter((p) => useAll ? p.status === 'Active' || today.has(p.id) || Math.abs((open.get(p.id) || {}).opening || 0) > 1e-9
      : asg.has(p.id) || today.has(p.id) || Math.abs((open.get(p.id) || {}).opening || 0) > 1e-9).map((p) => {
      const a = asg.get(p.id) || {};
      const pack = productPack(p);
      return {
        product_id: p.id, code: p.code, name: p.name, category: p.category, unit: p.unit, packaging: p.packaging || p.unit_size, sg: p.sg, density_kgm3: p.density_kgm3,
        pack_size: p.pack_size, pack_unit: p.pack_unit, pack, density: densityOf(p),
        price: num(a.well_price) ?? num(p.unit_price), min_stock: num(a.min_stock), assigned: asg.has(p.id), active: (a.well_status || p.status) === 'Active',
        opening: (open.get(p.id) || {}).opening || 0, cum_used_before: ((open.get(p.id) || {}).cum_used || 0),
      };
    });
  },
  // The pit that fills the hole on this report (14.0): the fill pit given or saved, else the first Active pit.
  _holePit(report, fillLoc) {
    const pits = this._inventoryPits(report.well_id);
    const ok = (k) => (k !== null && k !== undefined && pits.some((p) => String(p.id) === String(k)) ? Number(k) : null);
    const saved = (this._get('SELECT fill_loc FROM report_fluid WHERE report_id = ?', [report.id]) || {}).fill_loc;
    const def = pits.find((p) => p.pit_type === 'Active') || pits.find((p) => p.pit_type === 'Suction') || pits[0];
    // A fill from the Reserve system: the hole share of a mix goes through the first Reserve tank.
    const sys = String(fillLoc || saved || '');
    if (sys === 'sys:reserve') { const tr = require('./tankroles'); const r = pits.find((p) => tr.baseRole(p) === 'reserve'); if (r) return r.id; }
    return ok(fillLoc) || ok(saved) || (def ? def.id : null);
  },
  // Mixes ready to book in 14.0: the hole of the Active system through its pit, and the volume mixed worked out from
  // the 13.0 lines (as on screen, else as saved), so each tank gets exactly the volume typed for it.
  _mixesReady(report, mixes, { tx = null, fillLoc = null } = {}) {
    const rm = MIX.resolveHole(mixes, this._holePit(report, fillLoc));
    if (!rm.length) return rm;
    const lines = Array.isArray(tx) ? tx.map(cleanTx) : this._all("SELECT * FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption'", [report.id]).map((t) => Object.fromEntries(TX_COLS.map((k) => [k, t[k]])));
    const products = new Map(this._inventoryCatalog(report).map((p) => [p.product_id, p]));
    return MIX.withMixed(rm, MIX.evaluateMixes(rm, lines, products, addedBy, this._inventoryPits(report.well_id)).mixes);
  },
  _inventoryPits(wellId) {
    return this._all("SELECT id, pit_code, name, pit_type, status FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL ORDER BY CASE pit_type WHEN 'Active' THEN 0 WHEN 'Suction' THEN 1 WHEN 'Reserve' THEN 2 ELSE 3 END, sort, id", [wellId]);
  },

  getReportInventory(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const saved = this._get('SELECT * FROM report_inventory WHERE report_id = ?', [reportId]);
    let tx = collapseInvTx(this._all('SELECT * FROM report_inventory_tx WHERE report_id = ? ORDER BY seq', [reportId]).map((t) => Object.fromEntries(['id', ...TX_COLS].map((k) => [k, t[k]]))));
    let legacy = false;
    if (!saved && !tx.length) {
      // Product lines entered on the old daily report screen, shown as transactions.
      const old = this._all('SELECT * FROM product_usage WHERE report_id = ? ORDER BY id', [reportId]);
      legacy = old.length > 0;
      for (const u of old) {
        if (u.received) tx.push({ tx_type: 'receipt', sub_type: 'Purchase', product_id: u.product_id, qty: u.received, unit_price: null });
        if (u.used) tx.push({ tx_type: 'consumption', sub_type: null, product_id: u.product_id, qty: u.used, unit_price: u.unit_price });
        if (u.returned) tx.push({ tx_type: 'transfer_out', sub_type: 'Other', product_id: u.product_id, qty: u.returned, unit_price: null });
      }
    }
    const catalog = this._inventoryCatalog(report);
    const pits = this._inventoryPits(report.well_id);
    const mixes = MIX.parseMixes(saved ? saved.mixes_json : null);
    const cum = this._scalar(`SELECT COALESCE(SUM(u.used * COALESCE(u.unit_price, p.unit_price)), 0) FROM product_usage u JOIN products p ON p.id = u.product_id JOIN reports r ON r.id = u.report_id
      WHERE r.well_id = ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?))`, [report.well_id, report.report_date, report.report_date, report.report_no]) || 0;
    const prev = this._get('SELECT report_no FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no < ?)) ORDER BY report_date DESC, report_no DESC LIMIT 1', [report.well_id, report.report_date, report.report_date, report.report_no]);
    return {
      tx, mixes, catalog, pits, legacy, saved: !!saved, sections: this._recapSections(report.well_id), report_section_id: report.section_id || null, cost_before: cum, prev_report_no: prev ? prev.report_no : null,
      options: { types: TYPES, pack_units: PACK_UNITS }, updated_at: saved ? saved.updated_at : null, updated_by: saved ? saved.updated_by : null,
      check: evaluateWithMixes(catalog, tx, pits, mixes, this._holePit(report), this._volumeShown(report.well_id)),
    };
  },

  // mixes: the mixes as on screen; not given, the saved ones.
  validateReportInventory(reportId, tx, { mixes, fillLoc = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    return evaluateWithMixes(this._inventoryCatalog(report), (tx || []).map(cleanTx), this._inventoryPits(report.well_id), mixes === undefined ? this._savedMixes(reportId) : MIX.cleanMixes(mixes), this._holePit(report, fillLoc), this._volumeShown(report.well_id));
  },
  // The unit and the decimals the volumes of a well are shown with.
  _volumeShown(wellId) {
    const wu = this.wellUnits(wellId); const unit = wu.units.volume; const d = wu.decimals ? wu.decimals.volume : null;
    return { unit, decimals: d ?? 2 };
  },
  _savedMixes(reportId) {
    return MIX.parseMixes((this._get('SELECT mixes_json FROM report_inventory WHERE report_id = ?', [reportId]) || {}).mixes_json);
  },

  saveReportInventory(reportId, txIn, { strict = false, mixes: mixesIn, fillLoc = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    // Incomplete lines (no product or quantity) are checked by Validate & save; a plain save keeps the complete ones.
    const mixes0 = mixesIn === undefined ? this._savedMixes(reportId) : MIX.cleanMixes(mixesIn);
    // Kept with the volume mixed, so 14.0 books each tank at exactly the volume typed for it.
    const mixes = this._mixesReady(report, mixes0, { tx: txIn || [], fillLoc }).map((m, i) => ({ ...mixes0[i], mixed_m3: m.mixed_m3 }));
    const all = MIX.bindMixLines((txIn || []).map(cleanTx), this._mixesReady(report, mixes, { tx: txIn || [], fillLoc }));
    const typed = all.filter(complete);
    // A consumption split over tanks is kept as one line per tank.
    const tx = expandInvTx(typed).filter((t) => t.tx_type !== 'consumption' || (num(t.qty) || 0) !== 0);
    const skipped = all.length - tx.length;
    const catalog = this._inventoryCatalog(report);
    const pits = this._inventoryPits(report.well_id);
    const res = evaluateWithMixes(catalog, strict ? all : typed, pits, mixes, this._holePit(report, fillLoc), this._volumeShown(report.well_id));
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run('DELETE FROM report_inventory_tx WHERE report_id = ?', [reportId]);
      const priceOf = new Map(catalog.map((p) => [p.product_id, p.price]));
      // A consumption linked to a hole section of this well; no link = the report's hole section.
      const secIds = new Set(this.listSections(report.well_id).map((x) => x.id));
      const secOk = (id) => (id && secIds.has(id) ? id : null);
      tx.forEach((t, i) => {
        // The price of a consumption is kept with it, so later price changes do not change saved costs.
        const price = t.tx_type === 'consumption' ? (t.unit_price ?? priceOf.get(t.product_id) ?? null) : t.unit_price;
        const pit = pits.find((x) => x.id === t.pit_id);
        this._run(`INSERT INTO report_inventory_tx(report_id, seq, ${TX_COLS.join(', ')}) VALUES (?, ?, ${TX_COLS.map(() => '?').join(', ')})`,
          [reportId, i + 1, t.tx_type, t.sub_type, t.product_id, t.qty, pit ? pit.id : null, pit ? `${pit.name}${pit.pit_type ? ` (${pit.pit_type})` : ''}` : t.pit_label, t.reference, price, t.remarks, secOk(t.section_id),
            t.tx_type === 'consumption' ? t.grp || null : null, t.tx_type === 'consumption' && SYSTEMS.includes(t.system) ? t.system : null, t.tx_type === 'consumption' ? t.mix_id || null : null]);
      });
      // Day totals per product for the report list, dashboard and costs (one line per product).
      this._run('DELETE FROM product_usage WHERE report_id = ?', [reportId]);
      const per = new Map();
      tx.forEach((t) => {
        if (!t.product_id || t.qty === null) return;
        if (!per.has(t.product_id)) per.set(t.product_id, { received: 0, used: 0, returned: 0, cost: 0 });
        const g = per.get(t.product_id);
        if (t.tx_type === 'receipt') g.received += t.qty;
        if (t.tx_type === 'transfer_out') g.returned += t.qty;
        if (t.tx_type === 'adjustment') { const a = adjQty(t); if (a > 0) g.received += a; else g.returned += -a; }
        if (t.tx_type === 'consumption') { g.used += t.qty; g.cost += t.qty * (t.unit_price ?? priceOf.get(t.product_id) ?? 0); }
      });
      for (const [pid, g] of per) {
        if (!g.received && !g.used && !g.returned) continue;
        // Average price of the day's consumption, so used × price gives the day's cost.
        const price = g.used ? g.cost / g.used : (priceOf.get(pid) ?? null);
        this._run('INSERT INTO product_usage(report_id, product_id, received, used, returned, unit_price) VALUES (?,?,?,?,?,?)', [reportId, pid, g.received, g.used, g.returned, price]);
      }
      this._run(`INSERT INTO report_inventory(report_id, updated_at, updated_by, mixes_json) VALUES (?, datetime('now','localtime'), ?, ?)
        ON CONFLICT(report_id) DO UPDATE SET updated_at = excluded.updated_at, updated_by = excluded.updated_by, mixes_json = excluded.mixes_json`, [reportId, this._user(), mixes.length ? JSON.stringify(mixes) : null]);
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-inventory' : 'save-inventory', entity: 'reports', entity_id: reportId,
        details: { transactions: tx.length, mixes: mixes.length, daily_cost: res.totals.daily_cost, errors: res.errors.length } });
      return { saved: true, skipped, mixes, ...res };
    });
  },
};

function cleanTx(t) {
  return {
    tx_type: t.tx_type, sub_type: str(t.sub_type), product_id: num(t.product_id), qty: num(t.qty), pit_id: num(t.pit_id), pit_label: str(t.pit_label),
    reference: str(t.reference), unit_price: num(t.unit_price), remarks: str(t.remarks),
    section_id: t.tx_type === 'consumption' ? num(t.section_id) || null : null,
    ...(t.tx_type === 'consumption' ? { grp: str(t.grp), system: SYSTEMS.includes(t.system) ? t.system : null, mix_id: str(t.mix_id) } : {}),
    ...(t.tx_type === 'consumption' && Array.isArray(t.dist) ? { dist: t.dist.map((d) => ({ pit_id: num(d && d.pit_id), qty: num(d && d.qty) })) } : {}),
  };
}

const perms = { getReportInventory: 'read', validateReportInventory: 'read', saveReportInventory: 'edit' };
module.exports = { evaluateWithMixes, methods, perms, V10_SQL, V20_SQL, expandInvTx, collapseInvTx, SYSTEMS, evaluateInventory, parsePack, packOf, productPack, addedBy, SECTION, TYPES, PACK_UNITS };
