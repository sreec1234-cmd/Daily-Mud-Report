'use strict';
// Daily report section 14.0: fluid inventory. The same principle as 13.0 Product inventory, for the mud itself, laid
// out like the Vol Summary sheet of the DMR workbook.
// Locations: each pit of the well and the hole. Per location:
//   closing = opening + volume mixed (base fluid + water + products + weighting material) + whole mud received
//             + transfers in − transfers out − losses − sent out ± adjustments
// The opening volume is the pit's initial volume plus every movement of the earlier reports (so editing an earlier
// report carries forward). Products consumed in 13.0 (fresh mix or treatment) add their volume to the pit they went
// into (weight ÷ density, or the liquid volume); weighting materials are shown apart.
// The hole volume is calculated from the well geometry of the report (services/holevolume.js: hole capacity − pipe
// displacement). The change in hole volume and the losses from the hole are made up from the pit chosen to fill the
// hole (an active pit by default), as the pit level falls when new hole is drilled. Without the geometry (no MD, casing
// or open hole) the hole is kept as a ledger of its own movements.
// Whole mud is received from the well's fluid master (the OBM Master formulations assigned to the well): fluid, source,
// unit price (from the master, can be changed on the line) and volume; cost = volume ÷ price unit × unit price.
// Fluid stock per fluid (whole mud not yet in the active system): opening + received − used − backload − lost.
// A strapped (measured) volume per location shows the difference and can be booked as a correction.
// All volumes are stored in m3. The day's figures are kept in step in the volumes table (report list, dashboard).
const { num, isBlank, str } = require('../stage1/core');
const { sectionName } = require('./sections');
const Units = require('../services/units');
const { addedBy, expandInvTx } = require('./reportinventory');
const { holeVolume, cementBehindCasing } = require('../services/holevolume');
const { cleanConc } = require('./wellprofile');
const { cleanRoles } = require('./tankroles');
const { isEq, cleanEqual, equalizeLines, mergeView, emptyEqual } = require('./equalize');
const MIX = require('./mixing');
const CONV = require('./conversion');

const SECTION = '2.14';
const HOLE = 'hole';
const WHOLE_MUD = ['Whole mud from mud plant', 'Whole mud from other rig / well'];
// Loss types of the workbook (Daily Losses Summary), grouped for the dashboard.
const LOSS_GROUPS = {
  downhole: ['Formation (downhole)', 'Left in hole'],
  sce: ['Shakers / hydroclones', 'Cuttings retention', 'Centrifuge'],
  surface: ['Evaporation', 'Pit cleaning', 'Tripping', 'Surface', 'Interface', 'Dead volume'],
  dumped: ['Dumped'],
};
// Names used by the first version of 14.0; saved lines keep working.
const LEGACY = {
  receipt: ['Built (fresh mix)', 'From mud plant', 'From other rig / well'],
  loss: ['Downhole', 'Solids control', 'Left behind casing', 'Other'],
};
const LEGACY_LOSS_GROUP = { Downhole: 'downhole', 'Left behind casing': 'downhole', 'Solids control': 'sce', Other: 'surface' };
const FROM_HOLE = ['Formation (downhole)', 'Left in hole', 'Downhole', 'Left behind casing'];
const TYPES = {
  receipt: { label: 'Receipt', subs: [...WHOLE_MUD, 'Base fluid', 'Water'], to: true },
  transfer: { label: 'Internal transfer', subs: ['Pit to pit', 'To hole', 'From hole'], from: true, to: true },
  loss: { label: 'Loss', subs: [...LOSS_GROUPS.sce, ...LOSS_GROUPS.surface, ...LOSS_GROUPS.downhole, 'Dumped'], from: true },
  transfer_out: { label: 'Transfer out', subs: ['Backload to mud plant', 'To other rig / well', 'Disposal'], from: true },
  adjustment: { label: 'Adjustment', subs: ['Correction', 'Gain (influx)'], to: true },
};
const subsOf = (type) => [...TYPES[type].subs, ...(LEGACY[type] || [])];
const isWholeMud = (sub) => WHOLE_MUD.includes(sub) || sub === 'From mud plant' || sub === 'From other rig / well';
const lossGroup = (sub) => Object.keys(LOSS_GROUPS).find((g) => LOSS_GROUPS[g].includes(sub)) || LEGACY_LOSS_GROUP[sub] || 'surface';
// Pits counted in the active (circulating) system with the hole; every other pit type is reserve / storage.
const ACTIVE_TYPES = ['Active', 'Suction'];
const EPS = 1e-6;
// Tank volume checks (below empty, over capacity): 1 litre, so the rounding of a volume typed in bbl is not an error.
const VTOL = 1e-3;
const VOL = { bbl: 0.158987294928, m3: 1, 'm³': 1, l: 0.001, ltr: 0.001, litre: 0.001, liter: 0.001, gal: 0.003785411784, usg: 0.003785411784 };

// "1 bbl", "1 /bbl", "per bbl", "m3", "1000 L" → m3 per price unit; null when it is not a volume.
function priceUnitM3(text) {
  if (isBlank(text)) return null;
  const m = String(text).toLowerCase().replace(/,/g, '').match(/(\d+(?:\.\d+)?)?\s*(?:\/|per)?\s*(bbl|m3|m³|ltr|litres?|liters?|l|gal(?:lons?)?|usg)\b/);
  if (!m) return null;
  const size = m[1] ? Number(m[1]) : 1;
  const u = m[2].startsWith('gal') ? 'gal' : m[2].replace(/s$/, '');
  return size > 0 && VOL[u] ? size * VOL[u] : null;
}
// A loss from the Active or the Reserve system (from_loc 'sys:active' / 'sys:reserve'): the user takes it from tanks of
// that system (dist: [{ from_loc, volume_m3 }]); without a distribution it is split over the tanks in proportion to their
// volume. Saved as one line per tank in the group 'sysloss:…' (so the tank volumes of later reports follow), and shown
// again as one line with its distribution.
const SYS_LOC = { 'sys:active': 'active', 'sys:reserve': 'reserve' };
const isSysLoc = (k) => typeof k === 'string' && k.startsWith('sys:');
const isSysPart = (t) => !!(t && typeof t.grp === 'string' && t.grp.startsWith('sysloss:'));
let sysSeq = 0;
// tx: the lines of the report; locs: the locations worked out without these losses (closing before the loss).
function splitSysLosses(locs, tx) {
  const out = [];
  tx.forEach((t, i) => {
    if (t.tx_type !== 'loss' || !SYS_LOC[t.from_loc]) return;
    const v = num(t.volume_m3); if (!(v > 0)) return;
    const sys = SYS_LOC[t.from_loc];
    if (Array.isArray(t.dist)) {
      const grp = `sysloss:${sys}:${Date.now().toString(36)}${(sysSeq++).toString(36)}`;
      for (const d of t.dist) {
        const q = num(d.volume_m3);
        if (!d.from_loc || !(q > 0)) continue;
        out.push({ ...t, dist: undefined, from_loc: String(d.from_loc), volume_m3: q, grp, grp_total_m3: v, ui_ix: t.ui_ix ?? i, sys_part: true });
      }
      return;
    }
    const pits = locs.filter((l) => l.kind === 'pit' && l.system === sys && l.status !== 'Out of service');
    const w = pits.map((l) => Math.max(0, Number(l.closing_m3) || 0)); const W = w.reduce((a, x) => a + x, 0);
    if (!pits.length || !(W > 0)) return;
    const grp = `sysloss:${sys}:${Date.now().toString(36)}${(sysSeq++).toString(36)}`;
    let put = 0;
    pits.forEach((l, k) => {
      if (!(w[k] > 0)) return;
      const last = w.slice(k + 1).every((x) => !(x > 0));
      const x = last ? v - put : v * w[k] / W; put += x;
      out.push({ ...t, from_loc: l.key, volume_m3: x, grp, grp_total_m3: v, ui_ix: t.ui_ix ?? i, sys_part: true });
    });
  });
  return out;
}
// Saved lines of a system loss back to one line (from the Active or the Reserve system).
function collapseSysLosses(tx) {
  const out = []; const seen = new Map();
  for (const t of tx) {
    if (!isSysPart(t)) { out.push(t); continue; }
    if (seen.has(t.grp)) continue;
    const sys = t.grp.split(':')[1] === 'reserve' ? 'reserve' : 'active';
    const r = { ...t, from_loc: `sys:${sys}`, volume_m3: t.grp_total_m3 !== null && t.grp_total_m3 !== undefined ? t.grp_total_m3 : t.volume_m3, grp: null, grp_total_m3: null, dist: [] };
    delete r.id; seen.set(t.grp, r); out.push(r);
  }
  // The tanks each loss is taken from.
  for (const t of tx) if (isSysPart(t) && seen.has(t.grp)) seen.get(t.grp).dist.push({ from_loc: t.from_loc, volume_m3: t.volume_m3 });
  return out;
}
const adjVol = (t) => { const v = num(t.volume_m3); if (v === null) return null; return t.sub_type === 'Gain (influx)' ? Math.abs(v) : v; };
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
// Fluid stock (whole mud not yet in the active system) of one line. sysOf(location) → 'active' | 'reserve' | 'hole'.
function stockMoves(t, sysOf) {
  const v = num(t.volume_m3);
  const out = { received: 0, used: 0, backload: 0, lost: 0 };
  if (!t.fluid_id || v === null || isSysLoc(t.from_loc)) return out;
  const inSys = (k) => k && sysOf(k) !== 'reserve';
  // Build 83: whole mud received in a mud conversion (14.0, step 5) fills the hole, the active and the reserve pits in
  // place of the old system: all of it is used.
  if (t.tx_type === 'receipt') { out.received = v; if (inSys(t.to_loc) || CONV.isConv(t)) out.used = v; }
  if (t.tx_type === 'transfer' && t.from_loc && t.to_loc) {
    if (!inSys(t.from_loc) && inSys(t.to_loc)) out.used = v;
    if (inSys(t.from_loc) && !inSys(t.to_loc)) out.used = -v;
  }
  if (t.tx_type === 'transfer_out') { out.backload = v; if (inSys(t.from_loc)) out.used = -v; }
  if (t.tx_type === 'loss' && t.from_loc && !inSys(t.from_loc)) out.lost = v;
  return out;
}
const lineCost = (t) => (t.tx_type === 'receipt' && t.fluid_id && num(t.unit_price) !== null && num(t.price_unit_m3) > 0 && num(t.volume_m3) !== null
  ? num(t.volume_m3) / num(t.price_unit_m3) * num(t.unit_price) : null);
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
// Version 12: fluid master on the lines (whole mud received, its price), the calculated hole volume and the pit that
// fills the hole.
const V12_SQL = `
ALTER TABLE report_fluid_tx ADD COLUMN fluid_id INTEGER;
ALTER TABLE report_fluid_tx ADD COLUMN fluid_label TEXT;
ALTER TABLE report_fluid_tx ADD COLUMN unit_price REAL;
ALTER TABLE report_fluid_tx ADD COLUMN price_unit_m3 REAL;
ALTER TABLE report_fluid ADD COLUMN fill_loc TEXT;
ALTER TABLE report_fluid ADD COLUMN hole_m3 REAL;
ALTER TABLE report_fluid ADD COLUMN hole_fill_m3 REAL;
ALTER TABLE report_fluid ADD COLUMN hole_json TEXT;
`;
// Version 29: the hole filled from the Active or the Reserve system: the tanks it is taken from, as typed (dist) and as
// booked (parts: [{ key, volume_m3 }], positive = taken from the tank into the hole).
const V29_SQL = 'ALTER TABLE report_fluid ADD COLUMN fill_json TEXT;';
// Version 30: when and by whom each 14.0 line was entered (kept when the report is saved again).
const V30_SQL = 'ALTER TABLE report_fluid_tx ADD COLUMN entered_at TEXT; ALTER TABLE report_fluid_tx ADD COLUMN entered_by TEXT;';
// The hole fill split over the tanks of a system: volumes typed for some tanks (dist) are taken from them; the rest is
// split over the other tanks in proportion to their volume before the fill (all tanks when none was typed). A negative
// fill (mud back from the hole) is always split by volume. Returns { parts, typed, error }. tol: the volumes typed match
// the hole when they differ by less than what the volume decimals show (841 typed for 840.874 shown as 841 bbl); they are
// then booked in proportion so that the tanks give exactly what the hole takes.
function splitFill(fill, pits, dist, tol = 1e-6) {
  const keys = new Set(pits.map((l) => l.key));
  const sgn = fill < 0 ? -1 : 1; const mag = Math.abs(fill);
  // The volumes typed for the tanks (positive: taken from the tank for the hole; for a smaller hole, put back into it).
  const typed = Array.isArray(dist) ? dist.filter((d) => d && keys.has(String(d.loc)) && num(d.volume_m3) !== null && num(d.volume_m3) >= 0).map((d) => ({ key: String(d.loc), volume_m3: sgn * num(d.volume_m3), auto: false })) : [];
  const T = typed.reduce((a, d) => a + Math.abs(d.volume_m3), 0);
  let diff = mag - T;
  const tl = Math.max(1e-6, num(tol) || 0);
  if (Math.abs(diff) <= tl && T > 1e-9 && Math.abs(diff) > 1e-12) { const k = mag / T; for (const d of typed) d.volume_m3 *= k; diff = 0; }
  let error = null;
  if (mag > 1e-6 || T > 1e-6) {
    if (Math.abs(diff) > tl) error = `the volumes typed before for each tank add up to ${+T.toFixed(3)} m³, but the hole ${sgn > 0 ? 'takes' : 'gives back'} ${+mag.toFixed(3)} m³ today. Let the program share it over the tanks.`;
  }
  return { parts: typed, typed: T, error };
}
// Build 92: the hole fill shared over the tanks of a system by the program (no tank is typed any more).
//   Mud for the hole: first the part of a mix put into the hole (+ Hole), from the tank it was mixed in (mixHole), then
//   the rest from every tank of the system in proportion to the mud it holds; never more than the tanks hold (short_m3:
//   what is missing). Build 94: the mix part too is never more than its tank still holds (some of the mix may have
//   been lost or moved the same day). Mud back from a smaller hole goes into the room left in the tanks when it fits, else by volume.
// pits: tanks of the system in service; before(l): volume of a tank before the fill.
function shareFill(fill, pits, before, mixIn = new Map()) {
  const at = new Map(pits.map((l) => [l.key, l]));
  const mixHole = new Map([...mixIn].map(([k, v]) => [k, at.has(k) ? Math.min(v, Math.max(0, before(at.get(k)))) : v]));
  const parts = new Map(); const mag = Math.abs(fill);
  if (!(mag > EPS)) return { parts: [], short_m3: 0 };
  const put = (k, v) => { if (v > 1e-12) parts.set(k, (parts.get(k) || 0) + v); };
  const spread = (list, q) => { const W = list.reduce((a, [, w]) => a + w, 0); for (const [l, w] of list) put(l.key, q * w / W); };
  let short = 0;
  if (fill > 0) {
    const H = [...mixHole.values()].reduce((a, v) => a + v, 0); const k = H > mag ? mag / H : 1;
    for (const [key, v] of mixHole) put(key, v * k);
    const rest = mag - Math.min(H, mag);
    if (rest > 1e-9) {
      const w = pits.map((l) => [l, Math.max(0, before(l) - (mixHole.get(l.key) || 0))]).filter(([, v]) => v > 1e-9);
      const have = w.reduce((a, [, v]) => a + v, 0);
      if (have > 1e-9) spread(w, Math.min(rest, have));
      short = Math.max(0, rest - have);
    }
  } else {
    const room = pits.map((l) => [l, l.capacity_m3 > 0 ? Math.max(0, l.capacity_m3 - before(l)) : null]);
    const fits = room.every(([, r]) => r !== null) && room.reduce((a, [, r]) => a + r, 0) >= mag;
    const vol = pits.map((l) => [l, Math.max(0, before(l))]);
    spread(fits ? room : vol.some(([, v]) => v > 1e-9) ? vol : pits.map((l) => [l, 1]), mag);
  }
  return { parts: [...parts].map(([key, v]) => ({ key, volume_m3: Math.sign(fill) * v, auto: true })), short_m3: short };
}
// Daily cost of whole mud received on a report (SQL, for the report list and dashboard).
const FLUID_COST_SQL = (rid) => `(SELECT COALESCE(SUM(ft.volume_m3 / ft.price_unit_m3 * ft.unit_price), 0) FROM report_fluid_tx ft
  WHERE ft.report_id = ${rid} AND ft.tx_type = 'receipt' AND ft.fluid_id IS NOT NULL AND ft.price_unit_m3 > 0 AND ft.unit_price IS NOT NULL)`;

// locs: [{ key, name, kind ('pit' | 'hole'), pit_type, system, fluid_type, color, capacity_m3, status, opening_m3 }].
// o: { products: Map location → { product_m3, weight_m3, unknown }, measured, hole: { calc, fill_loc }, fluids: catalog
// with opening stock }.
function evaluateFluids(locs, tx, o = {}) {
  const { products = new Map(), measured = {}, hole = {}, fluids = [] } = o;
  const errors = []; const warnings = [];
  const byKey = new Map(locs.map((l) => [l.key, l]));
  const sysOf = (k) => (byKey.get(k) || {}).system || 'reserve';
  const auto = !!(hole.calc && hole.calc.ok && byKey.has(HOLE));
  const zero = () => ({ whole_mud: 0, base_fluid: 0, water: 0, built: 0, product: 0, weight: 0, transfer_in: 0, transfer_out_int: 0, fill: 0, loss: 0, sent_out: 0, adj: 0 });
  const sums = new Map(locs.map((l) => [l.key, zero()]));
  const totals = { received_m3: 0, whole_mud_m3: 0, base_fluid_m3: 0, water_m3: 0, built_m3: 0, product_m3: 0, weight_m3: 0, transfer_m3: 0, transfer_dir: { active_active: 0, active_reserve: 0, reserve_active: 0, reserve_reserve: 0 }, loss_m3: 0, sent_out_m3: 0, backload_m3: 0, adjust_m3: 0, fluid_cost: 0, losses: {}, loss_groups: { downhole: 0, sce: 0, surface: 0, dumped: 0 }, receipts: {}, sent: {} };
  for (const s of subsOf('loss')) totals.losses[s] = 0;
  for (const s of subsOf('receipt')) totals.receipts[s] = 0;
  for (const s of TYPES.transfer_out.subs) totals.sent[s] = 0;
  const fluidById = new Map(fluids.map((f) => [f.id, f]));
  const rows = tx.map((t, i) => {
    const T = TYPES[t.tx_type];
    const n = t.mix_id ? `Mixing "${t.mix_name || 'mix'}"` : CONV.isConv(t) ? 'Mud conversion' : `Line ${(t.ui_ix ?? i) + 1}`;
    const out = { cost: null, ui_ix: t.mix_id || CONV.isConv(t) ? -1 : t.ui_ix ?? i, mix_id: t.mix_id || null, conv: CONV.isConv(t) || undefined };
    if (!T) { errors.push({ section: SECTION, message: `${n}: unknown transaction type.` }); return out; }
    const v = num(t.volume_m3);
    const label = `${T.label}${t.sub_type ? ` (${t.sub_type})` : ''}`;
    if (v === null) { errors.push({ section: SECTION, message: `${n}, ${label}: enter the volume.` }); return out; }
    if (t.tx_type === 'adjustment' && t.sub_type !== 'Gain (influx)') { if (v === 0) errors.push({ section: SECTION, message: `${n}, ${label}: the volume cannot be 0.` }); }
    else if (v <= 0) errors.push({ section: SECTION, message: `${n}, ${label}: the volume must be more than 0.` });
    if (t.sub_type && t.tx_type !== 'transfer' && !subsOf(t.tx_type).includes(t.sub_type)) errors.push({ section: SECTION, message: `${n}: "${t.sub_type}" is not one of ${T.subs.join(', ')}.` });
    if (!t.sub_type && t.tx_type !== 'transfer') errors.push({ section: SECTION, message: `${n}, ${label}: choose the ${t.tx_type === 'loss' ? 'kind of loss' : t.tx_type === 'receipt' ? 'source' : t.tx_type === 'adjustment' ? 'reason' : 'destination'}.` });
    if (T.from && !t.from_loc) errors.push({ section: SECTION, message: `${n}, ${label}: choose where the fluid comes from.` });
    if (T.to && !t.to_loc) errors.push({ section: SECTION, message: `${n}, ${label}: choose where the fluid goes.` });
    for (const k of [T.from ? t.from_loc : null, T.to ? t.to_loc : null]) if (k && !byKey.has(k) && !(t.tx_type === 'loss' && SYS_LOC[k])) errors.push({ section: SECTION, message: `${n}, ${label}: ${isSysLoc(k) ? 'only a loss can come from the Active or the Reserve system' : 'the pit is not on this well'}.` });
    if (t.tx_type === 'loss' && SYS_LOC[t.from_loc] && v > 0 && !locs.some((l) => l.kind === 'pit' && l.system === SYS_LOC[t.from_loc] && l.status !== 'Out of service')) errors.push({ section: SECTION, message: `${n}, ${label}: no tank of the ${SYS_LOC[t.from_loc] === 'active' ? 'Active' : 'Reserve'} system on this report.` });
    if (t.tx_type === 'transfer' && t.from_loc && t.from_loc === t.to_loc) errors.push({ section: SECTION, message: `${n}, ${label}: from and to are the same.` });
    if (auto && (t.tx_type === 'transfer' || t.tx_type === 'adjustment' || t.tx_type === 'receipt') && (t.from_loc === HOLE || t.to_loc === HOLE)) errors.push({ section: SECTION, message: `${n}, ${label}: the hole volume is calculated from the well geometry; the mud for the hole is taken from the pit that fills the hole. Remove the hole from this line.` });
    // Receipt into Active or Reserve inventory: the tank must be one of that inventory (Well configuration → mud pits:
    // Active and Suction pits are Active inventory, every other pit type Reserve) and in service.
    if (t.tx_type === 'receipt' && t.to_loc && byKey.has(t.to_loc)) {
      const l = byKey.get(t.to_loc);
      const cat = l.system === 'reserve' ? 'reserve' : 'active';
      if (t.inv_cat && !t.grp && t.inv_cat !== cat) errors.push({ section: SECTION, message: `${n}, ${label}: ${l.name} is ${cat === 'active' ? 'an Active' : 'a Reserve'} tank, not ${t.inv_cat === 'active' ? 'Active' : 'Reserve'} inventory.` });
      if (l.status === 'Out of service') errors.push({ section: SECTION, message: `${n}, ${label}: ${l.name} is out of service and cannot receive fluid.` });
    }
    if (t.tx_type === 'receipt' && t.to_loc === HOLE && !auto) warnings.push({ section: SECTION, message: `${n}, ${label}: received straight into the hole.` });
    for (const k of [t.from_loc, t.tx_type === 'receipt' ? null : t.to_loc]) { const l = byKey.get(k); if (l && l.status === 'Out of service') warnings.push({ section: SECTION, message: `${n}: ${l.name} is out of service.` }); }
    if (t.fluid_id && !fluidById.has(Number(t.fluid_id))) errors.push({ section: SECTION, message: `${n}, ${label}: the fluid is not in the fluid master of this well.` });
    if (t.tx_type === 'receipt' && isWholeMud(t.sub_type) && !t.fluid_id) warnings.push({ section: SECTION, message: `${n}, ${label}: choose the fluid from the fluid master, for its price and stock.` });
    if (t.tx_type === 'receipt' && t.fluid_id) {
      out.cost = lineCost(t);
      const f = fluidById.get(Number(t.fluid_id));
      if (out.cost === null && f) warnings.push({ section: SECTION, message: `${n}: no cost for ${f.label}: ${num(t.unit_price) === null ? 'no unit price' : `the unit size "${f.unit_size || ''}" is not a volume (for example "1 bbl")`} in the fluid master.` });
      if (out.cost !== null) totals.fluid_cost += out.cost;
    }
    // Value of a backload at its rate (shown on the line and in the RECAP; the daily cost is not credited).
    if (t.tx_type === 'transfer_out' && t.fluid_id) out.value = lineCost({ ...t, tx_type: 'receipt' });
    const ok = (k) => sums.has(k);
    if (t.tx_type === 'receipt' && ok(t.to_loc)) {
      const s = sums.get(t.to_loc);
      if (isWholeMud(t.sub_type)) { s.whole_mud += v; totals.whole_mud_m3 += v; }
      else if (t.sub_type === 'Base fluid') { s.base_fluid += v; totals.base_fluid_m3 += v; }
      else if (t.sub_type === 'Water') { s.water += v; totals.water_m3 += v; }
      else { s.built += v; totals.built_m3 += v; }
      totals.received_m3 += v; if (t.sub_type in totals.receipts) totals.receipts[t.sub_type] += v;
    }
    if (t.tx_type === 'transfer' && ok(t.from_loc) && ok(t.to_loc) && t.from_loc !== t.to_loc) {
      sums.get(t.from_loc).transfer_out_int += v; sums.get(t.to_loc).transfer_in += v; if (!isEq(t)) totals.transfer_m3 += v;
      // Tank to tank transfers typed on the report, by direction (Active / Reserve system of each tank on this report).
      const a = byKey.get(t.from_loc); const b = byKey.get(t.to_loc);
      if (!isEq(t) && !t.mix_id && a.kind === 'pit' && b.kind === 'pit') totals.transfer_dir[`${a.system === 'reserve' ? 'reserve' : 'active'}_${b.system === 'reserve' ? 'reserve' : 'active'}`] += v;
    }
    if (t.tx_type === 'loss' && ok(t.from_loc)) { sums.get(t.from_loc).loss += v; totals.loss_m3 += v; if (t.sub_type in totals.losses) totals.losses[t.sub_type] += v; totals.loss_groups[lossGroup(t.sub_type)] += v; }
    if (t.tx_type === 'transfer_out' && ok(t.from_loc)) { sums.get(t.from_loc).sent_out += v; totals.sent_out_m3 += v; if (t.sub_type in totals.sent) totals.sent[t.sub_type] += v; if (t.sub_type === 'Backload to mud plant') totals.backload_m3 += v; }
    if (t.tx_type === 'adjustment' && ok(t.to_loc)) { const a = adjVol(t); sums.get(t.to_loc).adj += a; totals.adjust_m3 += a; }
    return out;
  });
  // Products of 13.0 into each pit.
  let productUnknown = 0;
  for (const [k, p] of products) {
    if (!sums.has(k)) continue;
    sums.get(k).product += p.product_m3; sums.get(k).weight += p.weight_m3;
    totals.product_m3 += p.product_m3; totals.weight_m3 += p.weight_m3; productUnknown += p.unknown || 0;
  }
  if (productUnknown) warnings.push({ section: SECTION, message: `${productUnknown} product line${productUnknown > 1 ? 's' : ''} of Daily product usage not counted in the volume (no pack size or SG in the master inventory).` });
  // Hole: the calculated volume; the change and the hole losses are made up from the fill pit.
  const holeLoc = byKey.get(HOLE);
  let fill = 0; let fillLoc = null; let fillParts = []; let fillTanks = []; let fillTaken = 0; let fillAuto = false; let fillShort = 0;
  if (auto) {
    const s = sums.get(HOLE);
    const before = holeLoc.opening_m3 + s.transfer_in - s.transfer_out_int - s.loss - s.sent_out + s.adj + s.whole_mud + s.base_fluid + s.water + s.built;
    fill = hole.calc.hole_m3 - before;
    s.fill += fill;
    const sysFill = SYS_LOC[hole.fill_loc] || null;
    if (sysFill) {
      // The Active or the Reserve system: the program shares the fill over its tanks in service (Build 92); the volumes
      // typed for each tank on a report saved before are kept.
      const pits = locs.filter((l) => l.kind === 'pit' && l.system === sysFill && l.status !== 'Out of service');
      const before = (l) => { const x = sums.get(l.key); return l.opening_m3 + x.base_fluid + x.water + x.built + x.product + x.weight + x.whole_mud + x.transfer_in - x.transfer_out_int - x.loss - x.sent_out + x.adj; };
      if (pits.length) {
        // Build 87: the new fluid a mud conversion put into tanks for the hole is taken from those tanks by the hole fill;
        // the rest of the fill (the hole made before the conversion, old mud) as typed, else, when nothing is typed, from
        // the tanks in proportion to the old mud each holds (its volume without the conversion lines).
        let dist = hole.fill_dist;
        if (hole.conv_day && fill > EPS) {
          const keys = new Set(pits.map((l) => l.key));
          const convH = new Map(); const convNet = new Map(); let H = 0;
          // The new fluid of the conversion: received on other lines of the day too, after the conversion (not old mud).
          const newIds = new Set(tx.filter((t) => CONV.isConv(t) && t.tx_type === 'receipt' && t.fluid_id).map((t) => Number(t.fluid_id)));
          for (const t of tx) {
            if (!CONV.isConv(t) && !(t.tx_type === 'receipt' && newIds.has(Number(t.fluid_id)))) continue;
            const v = num(t.volume_m3) || 0;
            if (t.tx_type === 'receipt' && keys.has(String(t.to_loc))) {
              convNet.set(String(t.to_loc), (convNet.get(String(t.to_loc)) || 0) + v);
              if (CONV.isConv(t) && /h$/.test(String(t.grp))) { convH.set(String(t.to_loc), (convH.get(String(t.to_loc)) || 0) + v); H += v; }
            } else if (keys.has(String(t.from_loc))) convNet.set(String(t.from_loc), (convNet.get(String(t.from_loc)) || 0) - v);
          }
          const typed = (Array.isArray(dist) ? dist : []).filter((d) => d && keys.has(String(d.loc)) && num(d.volume_m3) > 0);
          const T = typed.reduce((a, d) => a + num(d.volume_m3), 0);
          const tl = Math.max(1e-6, num(hole.fill_tol) || 0);
          const hParts = (k) => [...convH].map(([loc, v]) => ({ loc, volume_m3: v * k }));
          const merge = (xs) => { const m = new Map(); for (const d of xs) m.set(String(d.loc), (m.get(String(d.loc)) || 0) + d.volume_m3); return [...m].map(([loc, volume_m3]) => ({ loc, volume_m3 })); };
          if (!(T > 0)) {
            if (H >= fill - 1e-9) dist = hParts(H > 0 ? fill / H : 0);
            else {
              const rest = fill - H;
              const w = pits.map((l) => { const x = sums.get(l.key); return Math.max(0, l.opening_m3 + x.base_fluid + x.water + x.built + x.product + x.weight + x.whole_mud + x.transfer_in - x.transfer_out_int - x.loss - x.sent_out + x.adj - (convNet.get(l.key) || 0)); });
              const W = w.reduce((a, v) => a + v, 0);
              dist = merge([...hParts(1), ...pits.map((l, k) => ({ loc: l.key, volume_m3: rest * (W > 0 ? w[k] / W : 1 / pits.length) }))]);
            }
          } else if (H > 0 && Math.abs(T + H - fill) <= tl) dist = merge([...typed.map((d) => ({ loc: String(d.loc), volume_m3: num(d.volume_m3) })), ...hParts(1)]);
        }
        const keysOf = new Set(pits.map((l) => l.key));
        const anyTyped = (Array.isArray(dist) ? dist : []).some((d) => d && keysOf.has(String(d.loc)) && num(d.volume_m3) > 0);
        let sp;
        if (anyTyped) sp = splitFill(fill, pits, dist, hole.fill_tol);
        else {
          fillAuto = true;
          // Losses and equalized levels worked out after the fill do not change how it was shared (fill_fixed).
          const mh = new Map([...(hole.mix_hole || [])].filter(([k, v]) => v > 1e-9 && (byKey.get(k) || {}).kind === 'pit'));
          const a = hole.fill_fixed || shareFill(fill, pits, before, mh);
          fillShort = a.short_m3 > Math.max(1e-6, num(hole.fill_tol) || 0) ? a.short_m3 : 0;
          sp = { parts: a.parts, error: fillShort ? `the hole takes ${+fill.toFixed(3)} m³ today, but the tanks hold ${+a.short_m3.toFixed(3)} m³ less than that. Take it from the other system, or put more mud into these tanks (receipt, mixing or tank transfer).` : null };
        }
        fillLoc = hole.fill_loc; fillTanks = pits.map((l) => ({ key: l.key, before_m3: before(l) }));
        fillParts = sp.parts.map((p) => ({ ...p, before_m3: before(byKey.get(p.key)) }));
        for (const p of sp.parts) sums.get(p.key).fill -= p.volume_m3;
        if (sp.error) errors.push({ section: SECTION, message: `Hole fill from the ${sysFill === 'active' ? 'Active' : 'Reserve'} system: ${sp.error}` });
      } else if (Math.abs(fill) > EPS) warnings.push({ section: SECTION, message: `No tank of the ${sysFill === 'active' ? 'Active' : 'Reserve'} system in service: the change in hole volume is not taken from any pit.` });
    } else {
      fillLoc = hole.fill_loc && byKey.has(hole.fill_loc) && hole.fill_loc !== HOLE ? hole.fill_loc : null;
      if (fillLoc) { sums.get(fillLoc).fill -= fill; fillParts = [{ key: fillLoc, volume_m3: fill, auto: false }]; }
    }
    fillTaken = fillParts.reduce((a, p) => a + p.volume_m3, 0);
    if (fillLoc || sysFill) { /* taken from the pit or the system (or warned above) */ }
    else if (Math.abs(fill) > EPS) warnings.push({ section: SECTION, message: 'No pit chosen to fill the hole: the change in hole volume is not taken from any pit.' });
  } else if (holeLoc) warnings.push({ section: SECTION, message: `Hole volume not calculated: ${hole.calc ? hole.calc.reason : 'no well geometry'}. The hole is kept from its own movements.` });
  // Volumes shown with few decimals (Well configuration → Decimal): a tank that would close below zero by less than the
  // screen can show (half of the last digit, o.round_m3) was emptied. Example: 249.56 bbl shown as 250 and 250 bbl
  // transferred out. What leaves it last (transfer, loss, sent out) is cut by that much; the tank it went to gets that much less.
  const round = num(o.round_m3) || 0;
  const trims = [];
  const closeOf = (l) => { const s = sums.get(l.key); return l.opening_m3 + s.base_fluid + s.water + s.built + s.product + s.weight + s.whole_mud + s.transfer_in - s.transfer_out_int + s.fill - s.loss - s.sent_out + s.adj; };
  if (round > VTOL) for (const l of locs) {
    if (l.kind !== 'pit') continue;
    let short = -closeOf(l);
    if (!(short > VTOL && short < round)) continue;
    for (let i = tx.length - 1; i >= 0 && short > 1e-12; i--) {
      const t = tx[i]; const v = num(t.volume_m3);
      if (!(v > 0) || t.from_loc !== l.key || !['transfer', 'loss', 'transfer_out'].includes(t.tx_type)) continue;
      if (t.tx_type === 'transfer' && (!sums.has(t.to_loc) || t.to_loc === t.from_loc)) continue;
      const cut = Math.min(short, v);
      const s = sums.get(l.key);
      if (t.tx_type === 'transfer') {
        s.transfer_out_int -= cut; sums.get(t.to_loc).transfer_in -= cut;
        const b = byKey.get(t.to_loc);
        if (!isEq(t)) { totals.transfer_m3 -= cut; if (!t.mix_id && b && b.kind === 'pit') totals.transfer_dir[`${l.system === 'reserve' ? 'reserve' : 'active'}_${b.system === 'reserve' ? 'reserve' : 'active'}`] -= cut; }
      } else if (t.tx_type === 'loss') {
        s.loss -= cut; totals.loss_m3 -= cut; if (t.sub_type in totals.losses) totals.losses[t.sub_type] -= cut; totals.loss_groups[lossGroup(t.sub_type)] -= cut;
      } else {
        s.sent_out -= cut; totals.sent_out_m3 -= cut; if (t.sub_type in totals.sent) totals.sent[t.sub_type] -= cut; if (t.sub_type === 'Backload to mud plant') totals.backload_m3 -= cut;
      }
      trims.push({ key: l.key, name: l.name, ix: i, volume_m3: cut, to: t.tx_type === 'transfer' ? t.to_loc : null });
      if (rows[i]) rows[i].trim_m3 = (rows[i].trim_m3 || 0) + cut;
      short -= cut;
    }
  }
  // Closing volume of a tank: below empty or over its capacity by more than the decimals shown can hide.
  const lim = Math.max(VTOL, round);
  const locations = locs.map((l) => {
    const s = sums.get(l.key);
    const mixed = s.base_fluid + s.water + s.built + s.product + s.weight;
    const closing = l.opening_m3 + mixed + s.whole_mud + s.transfer_in - s.transfer_out_int + s.fill - s.loss - s.sent_out + s.adj;
    const m = num(measured[l.key]);
    const out = { ...l, ...s, mixed, closing_m3: closing, measured_m3: m, diff_m3: m === null ? null : m - closing, calculated: l.kind === HOLE && auto,
      fill_pct: l.capacity_m3 > 0 ? closing / l.capacity_m3 * 100 : null };
    if (closing < -lim) errors.push({ section: SECTION, message: `${l.name}: closing volume would be ${+closing.toFixed(3)} m³; more fluid leaves than is in it.` });
    else if (l.capacity_m3 > 0 && closing > l.capacity_m3 + lim) errors.push({ section: SECTION, message: `${l.name}: closing volume ${+closing.toFixed(2)} m³ is more than its capacity of ${+l.capacity_m3.toFixed(2)} m³ (a tank cannot hold more than its capacity).` });
    if (m !== null && m < 0) errors.push({ section: SECTION, message: `${l.name}: the measured volume cannot be negative.` });
    else if (out.diff_m3 !== null && Math.abs(out.diff_m3) > 0.0005 && !out.calculated) warnings.push({ section: SECTION, message: `${l.name}: measured ${+m.toFixed(2)} m³ differs from the calculated ${+closing.toFixed(2)} m³ by ${out.diff_m3 > 0 ? '+' : ''}${+out.diff_m3.toFixed(2)} m³ (add a correction to book it).` });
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
  // Fluid stock per fluid of the master.
  const sm = new Map(fluids.map((f) => [f.id, { received: 0, used: 0, backload: 0, lost: 0, cost: 0 }]));
  tx.forEach((t, i) => {
    const f = Number(t.fluid_id); if (!sm.has(f)) return;
    const d = stockMoves(t, sysOf); const g = sm.get(f);
    g.received += d.received; g.used += d.used; g.backload += d.backload; g.lost += d.lost;
    if (rows[i] && rows[i].cost !== null) g.cost += rows[i].cost;
  });
  const stock = fluids.filter((f) => Math.abs(f.opening || 0) > EPS || tx.some((t) => Number(t.fluid_id) === f.id)).map((f) => {
    const g = sm.get(f.id);
    const closing = (f.opening || 0) + g.received - g.used - g.backload - g.lost;
    if (closing < -EPS) warnings.push({ section: SECTION, message: `${f.label}: fluid stock would be ${+closing.toFixed(2)} m³; more is used or sent out than was received.` });
    return { id: f.id, label: f.label, code: f.code, name: f.name, mw_kgm3: f.mw_kgm3, unit_price: f.unit_price, unit_size: f.unit_size, currency: f.currency, price_unit_m3: f.price_unit_m3,
      opening: f.opening || 0, ...g, closing, cum_before: f.cum_before || null, value: f.unit_price !== null && f.price_unit_m3 > 0 ? closing / f.price_unit_m3 * f.unit_price : null };
  });
  Object.assign(totals, {
    opening_m3: sumOf('opening_m3', all), closing_m3: sumOf('closing_m3', all),
    active_m3: sumOf('closing_m3', sys('active')), hole_m3: sumOf('closing_m3', sys(HOLE)), reserve_m3: sumOf('closing_m3', sys('reserve')),
    capacity_m3: locations.filter((l) => l.kind === 'pit').reduce((a, l) => a + (l.capacity_m3 || 0), 0),
    mixed_m3: totals.base_fluid_m3 + totals.water_m3 + totals.built_m3 + totals.product_m3 + totals.weight_m3,
    hole_fill_m3: fill, fill_tol_m3: hole.fill_tol || 1e-6, fill_loc: fillLoc, fill_parts: fillParts, fill_tanks: fillTanks, hole_untaken_m3: fill - fillTaken, fill_auto: fillAuto, fill_by_program: fillAuto || !(Array.isArray(hole.fill_dist) ? hole.fill_dist : []).some((d) => d && num(d.volume_m3) > 0), fill_short_m3: fillShort, hole_auto: auto, measured: locations.filter((l) => l.measured_m3 !== null).length, transactions: tx.length,
    stock_value: stock.reduce((a, s) => a + (s.value || 0), 0),
  });
  totals.circulating_m3 = totals.active_m3 + totals.hole_m3;
  // Balance of the whole location: transfers inside the well and the hole fill cancel out (unless no pit fills the hole).
  totals.balance_m3 = totals.opening_m3 + totals.received_m3 + totals.product_m3 + totals.weight_m3 - totals.loss_m3 - totals.sent_out_m3 + totals.adjust_m3 + (auto ? fill - fillTaken : 0);
  return { rows, locations, by_fluid: [...byFluid.values()], stock, hole: hole.calc || null, totals, errors, warnings, trims };
}

const TX_COLS = ['tx_type', 'sub_type', 'from_loc', 'to_loc', 'volume_m3', 'reference', 'remarks', 'fluid_id', 'fluid_label', 'unit_price', 'price_unit_m3', 'section_id', 'grp', 'grp_total_m3', 'conc_json', 'mix_id', 'entered_at', 'entered_by'];
const BBL = 0.158987294928;
const earlierSql = (alias = 'r') => `${alias}.well_id = ? AND ${alias}.id <> ? AND (${alias}.report_date < ? OR (${alias}.report_date = ? AND ${alias}.report_no < ?))`;
const earlierArgs = (report) => [report.well_id, report.id, report.report_date, report.report_date, report.report_no];

const methods = {
  // The well's fluid master: the OBM Master formulations assigned to the well, with the price unit in m3.
  _fluidCatalog(report) {
    return (this.listWellFormulations ? this.listWellFormulations(report.well_id) : []).map((f) => ({
      id: f.revision_id, code: f.formulation_code, name: f.name, label: `${f.formulation_code} · ${f.name}`, mw_kgm3: num(f.mud_weight_kgm3), owr: f.owr,
      unit_size: f.unit_size, unit_price: num(f.unit_price), currency: f.currency, price_unit_m3: priceUnitM3(f.unit_size), status: f.status, revision_no: f.revision_no,
    }));
  },
  // The pits of the well and the hole, with the opening volume before this report.
  _fluidLocations(report, { includeProducts = true, roles = undefined } = {}) {
    const { pits } = this.listPits(report.well_id);
    const R = this._rolesAt(report, roles);
    const earlier = this._all(`SELECT t.* FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE ${earlierSql()}`, earlierArgs(report));
    const fills = this._all(`SELECT f.fill_loc, f.hole_fill_m3, f.fill_json FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${earlierSql()} AND f.hole_fill_m3 IS NOT NULL`, earlierArgs(report));
    const net = new Map();
    const add = (k, v) => net.set(k, (net.get(k) || 0) + v);
    for (const t of earlier) for (const [k, v] of moves(t)) add(k, v);
    for (const f of fills) { add(HOLE, f.hole_fill_m3); const P = fillPartsOf(f); for (const p of P) add(p.key, -p.volume_m3); }
    if (includeProducts) for (const [k, v] of this._productAdds(report, { earlier: true })) add(k, v.product_m3 + v.weight_m3);
    // Build 94: what a tank emptied to 0 on screen was short by on an earlier report (the trims of that report): it closed
    // at 0 there, so it opens at 0 here, not at a small volume below empty.
    if (includeProducts) for (const [k, v] of this._carriedTrims(report.well_id, report).total) add(k, v);
    const order = (p) => (p.role === 'Active' || (!p.role && p.pit_type === 'Active') ? (p.pit_type === 'Suction' ? 1 : 0) : p.role === 'Storage' ? 3 : 2);
    const list = [...pits].sort((a, b) => order(a) - order(b) || (a.sort || 0) - (b.sort || 0) || a.id - b.id).map((p) => ({
      key: String(p.id), id: p.id, name: p.name, code: p.pit_code, kind: 'pit', pit_type: p.pit_type, role: p.role || null, system: R.after[String(p.id)] || require('./tankroles').baseRole(p),
      system_before: R.before[String(p.id)] || require('./tankroles').baseRole(p),
      fluid_type: p.fluid_type, color: p.display_color, capacity_m3: num(p.capacity_m3), working_m3: num(p.working_capacity_m3), dead_m3: num(p.dead_volume_m3), status: p.status,
      initial_m3: num(p.initial_volume_m3) || 0, opening_m3: (num(p.initial_volume_m3) || 0) + (net.get(String(p.id)) || 0),
    }));
    // The hole opens at the calculated volume of the last report that had one, else from its own movements.
    const last = this._get(`SELECT f.hole_m3 FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${earlierSql()} ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`, earlierArgs(report));
    const holeOpen = last && last.hole_m3 !== null ? last.hole_m3 : net.get(HOLE) || 0;
    list.push({ key: HOLE, id: null, name: 'Hole', code: 'HOLE', kind: HOLE, pit_type: null, system: HOLE, fluid_type: null, color: null, capacity_m3: null, status: null, initial_m3: 0, opening_m3: holeOpen });
    return { list, earlier, firstReport: !this._scalar(`SELECT COUNT(*) FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${earlierSql()}`, earlierArgs(report)) };
  },
  // Half of the last volume digit shown for the well, in m³ (the tolerance of volumes typed as they are shown).
  _volumeTol(wellId) {
    try { const wu = this.wellUnits(wellId); const u = wu.units.volume; const d = wu.decimals && wu.decimals.volume !== null && wu.decimals.volume !== undefined ? wu.decimals.volume : (Units.DECIMALS[Units.resolveUnit('volume', u)] ?? 2); return Units.toCanonical(0.5 * 10 ** -d, 'volume', u) || 1e-6; } catch (e) { return 1e-6; }
  },
  // The trims (see evaluateFluids) of the saved reports of the well, worked out again from their saved lines: report by
  // report, a tank short by less than the screen shows closed at 0. before: only the reports before this one.
  // Returns { total: Map tank → m³, by: Map report id → Map tank → m³ }.
  _carriedTrims(wellId, before = null) {
    const total = new Map(); const by = new Map(); const round = this._volumeTol(wellId);
    if (!(round > VTOL)) return { total, by };
    const w = before ? earlierSql() : 'r.well_id = ?'; const a = before ? earlierArgs(before) : [wellId];
    const reports = this._all(`SELECT r.id FROM reports r WHERE ${w} ORDER BY r.report_date, r.report_no`, a);
    if (!reports.length) return { total, by };
    const group = (rows) => { const m = new Map(); for (const x of rows) { if (!m.has(x.report_id)) m.set(x.report_id, []); m.get(x.report_id).push(x); } return m; };
    const lines = group(this._all(`SELECT t.* FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE ${w} ORDER BY t.seq`, a));
    const fills = group(this._all(`SELECT f.report_id, f.fill_loc, f.hole_fill_m3, f.fill_json FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${w} AND f.hole_fill_m3 IS NOT NULL`, a));
    const prods = this._productAdds({ well_id: wellId }, { earlier: true, where: [w, a], byReport: true });
    const bal = new Map(this._all('SELECT id, initial_volume_m3 v FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL', [wellId]).map((p) => [String(p.id), num(p.v) || 0]));
    const add = (k, v) => { if (bal.has(k)) bal.set(k, bal.get(k) + v); };
    for (const { id } of reports) {
      const L = lines.get(id) || [];
      for (const t of L) for (const [k, v] of moves(t)) add(k, v);
      for (const f of fills.get(id) || []) for (const p of fillPartsOf(f)) add(p.key, -p.volume_m3);
      for (const [k, v] of prods.get(id) || []) add(k, v.product_m3 + v.weight_m3);
      const note = (k, v) => { if (!by.has(id)) by.set(id, new Map()); const m = by.get(id); m.set(k, (m.get(k) || 0) + v); total.set(k, (total.get(k) || 0) + v); add(k, v); };
      for (const k of bal.keys()) {
        let short = -bal.get(k);
        if (!(short > VTOL && short < round)) continue;
        for (let i = L.length - 1; i >= 0 && short > 1e-12; i--) {
          const t = L[i]; const v = num(t.volume_m3);
          if (!(v > 0) || t.from_loc !== k || !['transfer', 'loss', 'transfer_out'].includes(t.tx_type) || (t.tx_type === 'transfer' && (!t.to_loc || t.to_loc === k))) continue;
          const cut = Math.min(short, v);
          note(k, cut); if (t.tx_type === 'transfer') note(t.to_loc, -cut);
          short -= cut;
        }
      }
    }
    return { total, by };
  },
  // Volume added by products consumed in 13.0 (fresh mix and treatment), per pit, split into weighting materials and
  // other products: of this report (lines given, else saved) or of every earlier report of the well (earlier: true).
  // Reports that turned the product volume off are left out.
  _productAdds(report, { earlier = false, invTx = null, include = true, where = null, byReport = false } = {}) {
    const all = new Map(); let out = all;
    if (!earlier && !include) return out;
    let lines;
    if (earlier) {
      lines = this._all(`SELECT t.report_id, t.product_id, t.qty, t.pit_id FROM report_inventory_tx t JOIN reports r ON r.id = t.report_id LEFT JOIN report_fluid f ON f.report_id = r.id
        WHERE ${where ? where[0] : earlierSql()} AND t.tx_type = 'consumption' AND t.pit_id IS NOT NULL AND COALESCE(f.include_treatment, 1) = 1`, where ? where[1] : earlierArgs(report));
    } else if (Array.isArray(invTx)) {
      lines = expandInvTx(invTx).filter((t) => t.tx_type === 'consumption' && num(t.pit_id) && num(t.product_id) && num(t.qty) > 0).map((t) => ({ product_id: num(t.product_id), qty: num(t.qty), pit_id: num(t.pit_id) }));
    } else {
      lines = this._all("SELECT product_id, qty, pit_id FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' AND pit_id IS NOT NULL", [report.id]);
    }
    if (!lines.length) return out;
    const prods = new Map(this._all('SELECT * FROM products').map((p) => [p.id, p]));
    for (const l of lines) {
      const p = prods.get(l.product_id);
      if (!p) continue;
      const k = String(l.pit_id);
      if (byReport) { if (!all.has(l.report_id)) all.set(l.report_id, new Map()); out = all.get(l.report_id); }
      if (!out.has(k)) out.set(k, { product_m3: 0, weight_m3: 0, unknown: 0 });
      const g = out.get(k);
      const a = addedBy(p, l.qty);
      if (a.volume_m3 === null) { g.unknown += 1; continue; }
      if (/weight/i.test(p.category || '')) g.weight_m3 += a.volume_m3; else g.product_m3 += a.volume_m3;
    }
    return all;
  },
  // Well geometry of the report for the hole volume: from the window (sections 1.0 to 5.0 as typed) or as saved.
  _fluidGeometry(report, geometry) {
    let g = geometry;
    if (!g) { const d = this.getReportS2(report.id); g = { md_m: d.s2.md_m, bit_depth_m: d.s2.bit_depth_m, string_out: d.s2.string_out, bha_id: d.s2.bha_id, casing: d.casing, openhole: d.openhole, bit_size_mm: (d.bit || {}).size_mm, well_fluids: d.well_fluids }; }
    const md = num(g.md_m);
    const out = !!(g.string_out === true || Number(g.string_out) === 1 || num(g.bit_depth_m) === 0);
    const bit = out ? 0 : num(g.bit_depth_m) ?? md;
    const bha = g.bha_id && !out ? this.getBha(Number(g.bha_id), { bitDepthM: bit }) : null;
    const string = bha ? bha.string.rows.map((r) => ({ description: r.description, od_mm: r.od_mm, id_mm: r.id_mm, top_md_m: r.top_md_m, bottom_md_m: r.bottom_md_m })) : [];
    // Without an open hole size (3.0), the bit size (4.0) is taken for the open hole.
    const oh = { ...(g.openhole || {}) };
    const ohFromBit = num(oh.hole_size_mm) === null && num(g.bit_size_mm) > 0;
    if (ohFromBit) oh.hole_size_mm = num(g.bit_size_mm);
    const fluids = (g.well_fluids || []).filter((f) => f && (f.fluid || f.top_md_m !== null)).map((f) => ({ fluid: str(f.fluid) || 'Other fluid', top_md_m: num(f.top_md_m), bottom_md_m: num(f.bottom_md_m) }));
    const calc = holeVolume({ md_m: md, bit_depth_m: bit, casing: g.casing || [], openhole: oh, string, fluids });
    if (calc.ok) calc.open_from_bit = ohFromBit;
    if (calc.ok) { calc.string_name = bha ? bha.name : null; calc.string_out = out; }
    calc.fluids_typed = fluids.length;
    // Cement behind the cemented strings; without a hole size typed, the hole size of the drilling programme for
    // that casing size (else, for the deepest string, the open hole size).
    const prog = this.currentProgramme ? this.currentProgramme(report.well_id) : null;
    const holes = prog ? prog.rows.filter((r) => num(r.hole_size_mm) > 0 && num(r.casing_size_mm) > 0) : [];
    const casing = (g.casing || []).map((c) => {
      if (!c.cemented || num(c.hole_mm) !== null) return c;
      const h = holes.find((r) => Math.abs(num(r.casing_size_mm) - num(c.od_mm)) < 1);
      return { ...c, hole_mm: h ? num(h.hole_size_mm) : null, hole_from: h ? 'drilling programme' : null };
    });
    calc.cement = cementBehindCasing(casing);
    for (const r of calc.cement.rows) { const c = casing[r.ix]; r.hole_from = c && c.hole_from ? c.hole_from : null; }
    return calc;
  },
  _fluidEval(report, data, { invTx = null, geometry = null } = {}) {
    const { list: locs, earlier, firstReport } = this._fluidLocations(report, { roles: data.roles });
    const include = data.include_treatment !== false && data.include_treatment !== 0;
    const products = this._productAdds(report, { invTx, include });
    const calc = this._fluidGeometry(report, geometry);
    // First report with fluids: the hole is already full of mud, at the calculated volume, unless a mix of 13.0 puts
    // mud into the hole on this report: then the hole is filled from that mix, so it opens empty and the hole fill of
    // the day is the whole calculated hole volume.
    const holeLoc = locs.find((l) => l.key === HOLE);
    const mixes = data.mixes !== undefined ? data.mixes : (this._savedMixes ? this._savedMixes(report.id) : []);
    const mixFillsHole = MIX.cleanMixes(mixes || []).some((m) => !m.tank && m.transfers.some((t) => t.to === HOLE));
    if (calc.ok && firstReport) holeLoc.opening_m3 = mixFillsHole ? 0 : calc.hole_m3;
    const pits = locs.filter((l) => l.kind === 'pit');
    // Build 92: a report not saved yet takes the mud for the hole from the whole Active system.
    const defFill = pits.some((l) => l.system === 'active' && l.status !== 'Out of service') ? 'sys:active' : (pits.find((l) => l.pit_type === 'Active') || pits.find((l) => l.pit_type === 'Suction') || pits.find((l) => l.system === 'active') || pits[0] || {}).key || null;
    const hasSys = (s) => pits.some((l) => l.system === s);
    const fillLoc = data.fill_loc && (locs.some((l) => l.key === data.fill_loc) || (SYS_LOC[data.fill_loc] && hasSys(SYS_LOC[data.fill_loc]))) ? data.fill_loc : defFill;
    // Fluid stock opening from the earlier reports.
    const fluids = this._fluidCatalog(report);
    const { timeline } = this._roleTimeline(report.well_id);
    const rolesOf = new Map(timeline.map((x) => [x.report_id, x.after]));
    const open = new Map();
    // Received, used, sent back and lost on the earlier reports (the inventory page of the DMR shows them to date).
    const cumB = new Map();
    for (const t of earlier) {
      if (!t.fluid_id) continue;
      const ro = rolesOf.get(t.report_id) || {}; const d = stockMoves(t, (k) => (k === HOLE ? HOLE : ro[k] || 'reserve'));
      open.set(t.fluid_id, (open.get(t.fluid_id) || 0) + d.received - d.used - d.backload - d.lost);
      const g = cumB.get(t.fluid_id) || { received: 0, used: 0, backload: 0, lost: 0 };
      g.received += d.received; g.used += d.used; g.backload += d.backload; g.lost += d.lost; cumB.set(t.fluid_id, g);
    }
    const ids = new Set(fluids.map((f) => f.id));
    for (const t of [...earlier, ...data.tx]) {
      // Fluids of earlier lines that are no longer assigned to the well stay in the stock.
      if (t.fluid_id && !ids.has(Number(t.fluid_id))) { ids.add(Number(t.fluid_id)); fluids.push({ id: Number(t.fluid_id), code: '', name: t.fluid_label || `Fluid ${t.fluid_id}`, label: t.fluid_label || `Fluid ${t.fluid_id}`, unit_price: num(t.unit_price), price_unit_m3: num(t.price_unit_m3), mw_kgm3: null, removed: true }); }
    }
    for (const f of fluids) { f.opening = open.get(f.id) || 0; f.cum_before = cumB.get(f.id) || { received: 0, used: 0, backload: 0, lost: 0 }; }
    // Equalized tanks in force on this report: their pits are equalized again at the end of the day (equalize.js).
    const EQ = data.equal !== undefined ? this._equalChecks(report, data.equal, locs) : { errors: [], warnings: [], E: this._equalAt(report) };
    const groups = EQ.E.after.map((g) => ({ ...g, keys: g.pits.map(String).filter((k) => locs.some((l) => l.key === k)) })).filter((g) => g.keys.length >= 2);
    const grouped = new Set(groups.flatMap((g) => g.keys));
    const measured = Object.fromEntries(Object.entries(data.measured || {}).filter(([k]) => !grouped.has(k)));
    const fillDist = SYS_LOC[fillLoc] ? (Array.isArray(data.fill_dist) ? data.fill_dist : this._savedFillDist(report.id, fillLoc)) : null;
    // Half of the last volume digit shown for the well, in m³: the hole fill typed for the tanks matches within it.
    const fillTol = this._volumeTol(report.well_id);
    // Build 87: on the day of a mud conversion (and for the report worked out without it, which gives the volumes before
    // it), a hole fill from a system with no volume typed for its tanks is taken from them by the program.
    const convDay = !!data.conv_base || !!(data.conv && ((data.conv.empty || []).length || (data.conv.fill || []).length));
    // The part of each mix put into the hole, by the tank it is mixed in: taken from there first.
    const mixHole = new Map();
    if (SYS_LOC[fillLoc] && this._mixesReady) {
      for (const m of this._mixesReady(report, mixes || [], { tx: invTx, fillLoc })) {
        const booked = include ? m.mixed_m3 || 0 : (m.water_m3 || 0) + (m.base_m3 || 0);
        for (const d of m.tank ? [] : MIX.shares(m)) if (d.t.to === HOLE && d.t.auto) mixHole.set(String(d.pit), (mixHole.get(String(d.pit)) || 0) + booked * d.f);
      }
    }
    const opts = { products, measured, hole: { mix_hole: mixHole, calc, fill_loc: fillLoc, fill_dist: fillDist, fill_tol: fillTol, conv_day: convDay }, fluids, round_m3: fillTol };
    let res = evaluateFluids(locs, data.tx, opts);
    if (res.totals.fill_auto) opts.hole.fill_fixed = { parts: res.totals.fill_parts.map(({ key, volume_m3, auto }) => ({ key, volume_m3, auto })), short_m3: res.totals.fill_short_m3 };
    // Losses from the Active or the Reserve system: split over its tanks by their volume before the loss.
    const sysTx = splitSysLosses(res.locations, data.tx);
    if (sysTx.length) { res = evaluateFluids(locs, [...data.tx, ...sysTx], opts); res.rows = res.rows.slice(0, data.tx.length); }
    // Build 94: the mud for the hole was shared before these losses. When that leaves a tank below empty or over its
    // capacity, it is shared again with the losses counted, and that share is used if it leaves fewer tanks out of range.
    if (sysTx.length && res.totals.fill_auto) {
      const lim = Math.max(VTOL, fillTol); const out = (r) => r.locations.filter((l) => l.kind === 'pit' && (l.closing_m3 < -lim || (l.capacity_m3 > 0 && l.closing_m3 > l.capacity_m3 + lim))).length;
      if (out(res)) {
        const again = evaluateFluids(locs, [...data.tx, ...sysTx], { ...opts, hole: { ...opts.hole, fill_fixed: undefined } });
        if (out(again) < out(res)) { again.rows = again.rows.slice(0, data.tx.length); res = again; opts.hole.fill_fixed = { parts: again.totals.fill_parts.map(({ key, volume_m3, auto }) => ({ key, volume_m3, auto })), short_m3: again.totals.fill_short_m3 }; }
      }
    }
    const eqTx = groups.length ? equalizeLines(res.locations, groups) : [];
    if (eqTx.length) { res = evaluateFluids(locs, [...data.tx, ...sysTx, ...eqTx], opts); res.rows = res.rows.slice(0, data.tx.length); }
    res.eq_tx = eqTx; res.sys_tx = sysTx;
    res.sys_losses = sysTx.reduce((a, t) => { (a[t.grp] = a[t.grp] || { ui_ix: t.ui_ix, parts: [] }).parts.push({ key: t.from_loc, volume_m3: t.volume_m3 }); return a; }, {});
    res.hole_first = !!(calc.ok && firstReport); res.hole_from_mix = !!(calc.ok && firstReport && mixFillsHole);
    res.errors.push(...EQ.errors); res.warnings.push(...EQ.warnings);
    res.tanks = mergeView(res.locations, groups, eqTx, data.measured || {});
    const lab = (g) => ({ id: g.id, name: g.name, pits: g.pits, keys: g.pits.map(String), from_report_id: g.from_report_id || null });
    res.equal = { before: EQ.E.before.map(lab), after: groups.map(lab), changes: EQ.E.changes };
    for (const v of res.tanks) {
      if (!v.equalized) continue;
      if (v.capacity_m3 > 0 && v.closing_m3 > v.capacity_m3 + Math.max(VTOL, fillTol)) res.errors.push({ section: SECTION, message: `${v.name}: closing volume ${+v.closing_m3.toFixed(2)} m³ is more than its capacity of ${+v.capacity_m3.toFixed(2)} m³ (a tank cannot hold more than its capacity).` });
      if (v.diff_m3 !== null && Math.abs(v.diff_m3) > 0.0005) res.warnings.push({ section: SECTION, message: `${v.name}: measured ${+v.measured_m3.toFixed(2)} m³ differs from the calculated ${+v.closing_m3.toFixed(2)} m³ by ${v.diff_m3 > 0 ? '+' : ''}${+v.diff_m3.toFixed(2)} m³ (add a correction to book it).` });
    }
    // The volume of one receipt or transfer is not checked against the capacity: mud may leave the tank the same day
    // (a loss, the hole, another transfer). What counts is the closing volume of the tank, checked above.
    res.fill_loc = fillLoc; res.fill_dist = fillDist; res.conv_day = convDay;
    for (const g of groupsOf(data.tx)) {
      if (g.total === null) continue;
      const diff = g.total - g.sum;
      if (Math.abs(diff) > 1e-6) res.errors.push({ section: SECTION, message: `Line ${g.ui_ix + 1}, receipt: ${+g.sum.toFixed(3)} m³ of the ${+g.total.toFixed(3)} m³ received is put into tanks; ${diff > 0 ? `${+diff.toFixed(3)} m³ still to distribute` : `${+(-diff).toFixed(3)} m³ too much`}.` });
    }
    // Losses from the Active or the Reserve system taken from tanks: tanks of that system, and the whole loss taken.
    data.tx.forEach((t, i) => {
      if (t.tx_type !== 'loss' || !SYS_LOC[t.from_loc] || !Array.isArray(t.dist)) return;
      const sys = SYS_LOC[t.from_loc]; const n = `Line ${(t.ui_ix ?? i) + 1}, loss`; const sysName = sys === 'active' ? 'Active' : 'Reserve';
      let sum = 0; const seenK = new Set();
      for (const d of t.dist) {
        const q = num(d.volume_m3);
        if (!d.from_loc && q === null) continue;
        const l = locs.find((x) => x.key === String(d.from_loc));
        if (!d.from_loc) res.errors.push({ section: SECTION, message: `${n}: choose the tank the ${+(q || 0).toFixed(3)} m³ is taken from.` });
        else if (!l || l.kind !== 'pit') res.errors.push({ section: SECTION, message: `${n}: the tank is not on this well.` });
        else if (l.system !== sys) res.errors.push({ section: SECTION, message: `${n}: ${l.name} is not in the ${sysName} system on this report.` });
        if (d.from_loc && seenK.has(String(d.from_loc))) res.errors.push({ section: SECTION, message: `${n}: ${(l || {}).name || 'a tank'} is listed twice.` });
        if (d.from_loc) seenK.add(String(d.from_loc));
        if (q !== null && q < 0) res.errors.push({ section: SECTION, message: `${n}: a volume taken from a tank cannot be negative.` });
        sum += q > 0 ? q : 0;
      }
      const total = num(t.volume_m3) || 0; const diff = total - sum;
      if (Math.abs(diff) > 1e-6) res.errors.push({ section: SECTION, message: `${n}: ${+sum.toFixed(3)} m³ of the ${+total.toFixed(3)} m³ lost is taken from tanks; ${diff > 0 ? `${+diff.toFixed(3)} m³ still to take from a tank of the ${sysName} system` : `${+(-diff).toFixed(3)} m³ too much`}.` });
    });
    // Role changes made on this report.
    res.role_changes = locs.filter((l) => l.kind === 'pit' && l.system !== l.system_before).map((l) => ({ key: l.key, name: l.name, from: l.system_before, to: l.system }));
    // Fluids in the well that are not mud: other fluids over depth intervals (3.1) and cement behind casing (2.0).
    const plugs = calc.ok ? calc.fluids || [] : [];
    if (!calc.ok && calc.fluids_typed) res.warnings.push({ section: SECTION, message: `${calc.fluids_typed} fluid interval${calc.fluids_typed > 1 ? 's' : ''} of 3.1 Well profile not counted: the hole volume is not calculated (${calc.reason}).` });
    const cement = calc.cement || { rows: [], issues: [], volume_m3: 0, open_m3: 0, cased_m3: 0 };
    for (const m of cement.issues) res.warnings.push({ section: '2.2', message: m });
    const plugM3 = plugs.reduce((a, f) => a + f.volume_m3, 0);
    res.other = { fluids: plugs, cement: cement.rows, fluids_m3: plugM3, cement_m3: cement.volume_m3, cement_open_m3: cement.open_m3, cement_cased_m3: cement.cased_m3, total_m3: plugM3 + cement.volume_m3 };
    Object.assign(res.totals, { other_fluids_m3: plugM3, cement_m3: cement.volume_m3, non_mud_m3: plugM3 + cement.volume_m3, in_well_m3: (res.totals.hole_m3 || 0) + plugM3 + cement.volume_m3 });
    res.balance = volumeBalance(res, [...data.tx, ...sysTx, ...eqTx], Math.max(VTOL, fillTol));
    if (data.conv && data.conv_ctx) {
      const C = data.conv_ctx;
      const mudFluid = data.mud_fluid || (this._get('SELECT fluid_type FROM report_mud WHERE report_id = ?', [report.id]) || {}).fluid_type || null;
      const before = C.before || new Map(res.locations.map((l) => [l.key, l.closing_m3]));
      res.conv = CONV.convSummary(data.conv, C.locs || res.locations, before, res, C.lines, { fluid_type: mudFluid });
      res.conv.fluid_label = C.fluid_label;
      res.conv.dmr_text = CONV.convText(res.conv, (m3) => `${(m3 / BBL).toFixed(1)} bbl`);
      for (const m of [...C.errors, ...res.conv.errors]) res.errors.push({ section: SECTION, message: m });
      for (const m of [...(C.warnings || []), ...res.conv.warnings]) res.warnings.push({ section: SECTION, message: m });
    }
    return res;
  },

  // Transaction history of one tank (pit id) over every saved report of the well: the initial volume, then each line
  // that moves fluid in or out of it (receipts, transfers, losses, transfers out, adjustments), the product volume put
  // into it (13.0) and the hole fill taken from it, with the running balance. The balance after a report is the
  // opening of the next report.
  fluidTankLedger(wellId, pitId) {
    const pit = this._get('SELECT * FROM mud_pits WHERE id = ? AND well_id = ? AND deleted_at IS NULL', [pitId, wellId]);
    if (!pit) throw new Error('Tank not found on this well.');
    const key = String(pit.id);
    // Capacity as the 14.0 locations show it (listPits works it out from the rated or calculated capacity).
    const capOf = (id) => { const x = this.listPits(wellId).pits.find((q) => q.id === id); return x ? num(x.capacity_m3) : null; };
    const system = this._roleTimeline(wellId).current[String(pit.id)] || require('./tankroles').baseRole(pit);
    const pits = new Map(this._all('SELECT id, name FROM mud_pits WHERE well_id = ?', [wellId]).map((x) => [String(x.id), x.name]));
    const where = (k) => (k === HOLE ? 'Hole' : pits.get(k) || k || '');
    let bal = num(pit.initial_volume_m3) || 0;
    const rows = [{ date: null, report_no: null, kind: 'Initial volume', description: 'Well configuration', in_m3: null, out_m3: null, balance_m3: bal }];
    const push = (r, kind, description, v, reference = null) => {
      if (Math.abs(v) < 1e-12) return;
      bal += v;
      rows.push({ date: r.report_date, report_no: r.report_no, report_id: r.id, kind, description, reference, in_m3: v > 0 ? v : null, out_m3: v < 0 ? -v : null, balance_m3: bal });
    };
    const reports = this._all(`SELECT r.*, f.include_treatment, f.fill_loc, f.hole_fill_m3, f.fill_json FROM reports r LEFT JOIN report_fluid f ON f.report_id = r.id
      WHERE r.well_id = ? ORDER BY r.report_date, r.report_no`, [wellId]);
    const trims = this._carriedTrims(wellId).by;
    for (const r of reports) {
      for (const t of this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [r.id])) {
        for (const [k, v] of moves(t)) {
          if (k !== key) continue;
          const T = TYPES[t.tx_type];
          const other = t.tx_type === 'transfer' ? (v > 0 ? `from ${where(t.from_loc)}` : `to ${where(t.to_loc)}`) : '';
          push(r, T.label, [t.sub_type, t.fluid_label, other, t.mix_id ? (t.remarks || 'mixing') : null].filter(Boolean).join(' · '), v, t.reference);
        }
      }
      if (r.include_treatment !== 0) {
        const add = this._productAdds(r).get(key);
        if (add) push(r, 'Products', add.weight_m3 ? 'products and weighting material' : 'products', add.product_m3 + add.weight_m3);
      }
      if (num(r.hole_fill_m3) !== null) for (const p of fillPartsOf(r)) if (p.key === key) push(r, 'Hole fill', `${r.hole_fill_m3 >= 0 ? 'to the hole (calculated)' : 'from the hole (calculated)'}${SYS_LOC[r.fill_loc] ? `, share of the ${SYS_LOC[r.fill_loc] === 'active' ? 'Active' : 'Reserve'} system` : ''}`, -p.volume_m3);
      const cut = trims.has(r.id) ? trims.get(r.id).get(key) : 0;
      if (cut) push(r, 'Rounding', 'emptied to 0 as shown on screen', cut);
    }
    return { tank: { id: pit.id, key, name: pit.name, code: pit.pit_code, pit_type: pit.pit_type, system, status: pit.status, capacity_m3: capOf(pit.id) }, rows, closing_m3: bal };
  },

  // The tank volumes of a system hole fill as saved: as typed, else (saved before build 53, split automatically) the
  // volumes booked then, so the report keeps its figures until the user changes them.
  _savedFillDist(reportId, fillLoc) {
    if (!SYS_LOC[fillLoc]) return null;
    const saved = this._get('SELECT fill_loc, fill_json FROM report_fluid WHERE report_id = ?', [reportId]);
    if (!saved || saved.fill_loc !== fillLoc) return null;
    const j = fillJson(saved);
    if (Array.isArray(j.dist)) return j.dist;
    if (Array.isArray(j.parts)) return j.parts.filter((p) => p && p.key).map((p) => ({ loc: String(p.key), volume_m3: Math.abs(num(p.volume_m3) || 0) }));
    return null;
  },

  getReportFluids(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const saved = this._get('SELECT * FROM report_fluid WHERE report_id = ?', [reportId]);
    const data = this._savedFluidData(report); const tx = data.tx;
    const prev = this._get('SELECT report_no FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no < ?)) ORDER BY report_date DESC, report_no DESC LIMIT 1', [report.well_id, report.report_date, report.report_date, report.report_no]);
    // Volumes typed on the old daily report screen, for reference.
    const legacy = saved || tx.length ? null : this._get('SELECT * FROM volumes WHERE report_id = ?', [reportId]);
    const costBefore = this._scalar(`SELECT COALESCE(SUM(ft.volume_m3 / ft.price_unit_m3 * ft.unit_price), 0) FROM report_fluid_tx ft JOIN reports r ON r.id = ft.report_id
      WHERE ${earlierSql()} AND ft.tx_type = 'receipt' AND ft.fluid_id IS NOT NULL AND ft.price_unit_m3 > 0 AND ft.unit_price IS NOT NULL`, earlierArgs(report)) || 0;
    const check = this._openingCheck(report, this._fluidEval(report, this._cleanFluidData(report, data)));
    const R = this._rolesAt(report);
    return {
      base_roles: R.before,
      ...data, well_id: report.well_id, fill_loc: check.fill_loc, saved: !!saved, sections: this._recapSections(report.well_id), report_section_id: report.section_id || null, prev_report_no: prev ? prev.report_no : null, legacy: legacy || null, legacy_unit: this.getSettings().volume_unit, cost_before: costBefore,
      conv_options: { from: CONV.SYSTEMS, to: CONV.TO_SYSTEMS, actions: CONV.ACTIONS }, fluids: this._fluidCatalog(report), formulations: this._fluidFormulationConc(report), conc_products: this.fluidConcProducts(), options: { types: TYPES, whole_mud: WHOLE_MUD, from_hole: FROM_HOLE, active_types: ACTIVE_TYPES, loss_groups: LOSS_GROUPS },
      updated_at: saved ? saved.updated_at : null, updated_by: saved ? saved.updated_by : null, check,
    };
  },

  // Product concentrations (kg/m3) of the fluid master formulations of the well, to start the concentrations of a
  // whole mud receipt: { fluid id: [{ product_id, name, kgm3 }] }, and the products that can be typed.
  _fluidFormulationConc(report) {
    const out = {};
    const names = new Map(this._all('SELECT id, name FROM products').map((p) => [p.id, p.name]));
    const byName = new Map([...names].map(([id, n]) => [String(n).trim().toLowerCase(), id]));
    for (const f of this._fluidCatalog(report)) {
      const m = new Map();
      for (const c of this._all('SELECT product_id, product_name, concentration_kgm3 FROM obm_formulation_components WHERE revision_id = ?', [f.id])) {
        const pid = c.product_id || byName.get(String(c.product_name || '').trim().toLowerCase());
        if (pid && num(c.concentration_kgm3) > 0) m.set(pid, (m.get(pid) || 0) + num(c.concentration_kgm3));
      }
      out[f.id] = [...m].map(([pid, k]) => ({ product_id: pid, name: names.get(pid) || `Product ${pid}`, kgm3: k }));
    }
    return out;
  },
  fluidConcProducts() {
    return this._all("SELECT id, code, name, category, unit FROM products WHERE active = 1 AND COALESCE(status, 'Active') <> 'Inactive' ORDER BY name");
  },

  // The data of a saved report as _fluidEval takes it (getReportFluids without the lists of the window).
  _savedFluidData(report) {
    const saved = this._get('SELECT * FROM report_fluid WHERE report_id = ?', [report.id]);
    const tx = this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [report.id]).filter((t) => !isEq(t) && !t.mix_id && !CONV.isConv(t)).map((t) => ({ ...Object.fromEntries(['id', ...TX_COLS].map((k) => [k, t[k]])), conc: cleanConc(t.conc_json) }));
    let measured = {};
    try { measured = saved && saved.measured ? JSON.parse(saved.measured) : {}; } catch (e) { measured = {}; }
    return { tx: collapseSysLosses(collapseReceipts(tx)), measured, include_treatment: saved ? !!saved.include_treatment : true, fill_loc: saved ? saved.fill_loc : null,
      fill_dist: saved ? this._savedFillDist(report.id, saved.fill_loc) : null,
      roles: saved && saved.roles_json ? JSON.parse(saved.roles_json) : {}, equal: cleanEqual(saved && saved.equal_json ? JSON.parse(saved.equal_json) : {}),
      mixes: this._savedMixes ? this._savedMixes(report.id) : [], conv: saved ? CONV.parseConv(saved.conv_json) : null };
  },
  // Build 94: does this report start with what the report before closed with? The opening comes from what was saved; the
  // report before is worked out again as it stands now (its well geometry or tanks may have changed after it was saved).
  // openings: the locations of this report. Returns { report_id, report_no, items: [{ key, name, opening_m3, closing_m3, diff_m3 }] }.
  _openingDiff(report, openings) {
    const prev = this._get(`SELECT r.* FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${earlierSql()} ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`, earlierArgs(report));
    if (!prev) return null;
    const was = this._fluidEval(prev, this._cleanFluidData(prev, this._savedFluidData(prev)));
    const m = new Map(was.locations.map((l) => [l.key, l.closing_m3]));
    return { report_id: prev.id, report_no: prev.report_no, report_date: prev.report_date,
      items: openings.filter((l) => m.has(l.key) && Math.abs(l.opening_m3 - m.get(l.key)) > TOL).map((l) => ({ key: l.key, name: l.name, opening_m3: l.opening_m3, closing_m3: m.get(l.key), diff_m3: l.opening_m3 - m.get(l.key) })) };
  },
  _openingCheck(report, res) {
    const B = res.balance; const d = this._openingDiff(report, res.locations);
    const V = (x) => `⟦${+Number(x).toFixed(6)}⟧`;
    const items = d ? d.items : [];
    B.checks.unshift({ key: 'opening', label: 'Start of the day = end of the report before', ok: !items.length, diff_m3: null, report_no: d ? d.report_no : null,
      detail: !d ? 'first report of the well: starts from the initial volume of each tank' : items.length ? items.map((i) => `${i.name} starts at ${V(i.opening_m3)}, report #${d.report_no} ends at ${V(i.closing_m3)}`).join('; ') : `every tank and the hole start with what report #${d.report_no} ended with`,
      items: items.map((i) => ({ ...i, report_no: d.report_no })) });
    B.discrepancies = B.checks.filter((c) => !c.ok).length; B.ok = !B.discrepancies;
    return res;
  },
  // The earlier reports whose saved volumes are out of date (see _openingDiff), oldest first; fix: work them out again and
  // save them, one after the other, so each report starts with what the one before ended with. Only volumes the program
  // works out change (hole volume, mud for the hole); the lines typed on those reports stay as they are.
  fluidCarryCheck(reportId) { return this._fluidCarry(reportId, false); },
  fluidCarryUpdate(reportId) { return this._tx(() => this._fluidCarry(reportId, true)); },
  _fluidCarry(reportId, fix) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const list = [...this._all(`SELECT r.* FROM report_fluid f JOIN reports r ON r.id = f.report_id WHERE ${earlierSql()} ORDER BY r.report_date, r.report_no`, earlierArgs(report)), report];
    const out = [];
    for (let i = 1; i < list.length; i++) {
      const d = this._openingDiff(list[i], this._fluidLocations(list[i]).list);
      if (!d || !d.items.length) continue;
      out.push(d);
      if (!fix) continue;
      // The lines keep the date and time they were entered, and who entered them.
      const old = this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [d.report_id]);
      this.saveReportFluids(d.report_id, this._savedFluidData(list[i - 1]));
      for (const t of old) this._run('UPDATE report_fluid_tx SET entered_at = ?, entered_by = ? WHERE report_id = ? AND seq = ? AND tx_type = ? AND COALESCE(mix_id, \'\') = ?', [t.entered_at, t.entered_by, d.report_id, t.seq, t.tx_type, t.mix_id || '']);
    }
    return out;
  },

  validateReportFluids(reportId, data, { inventoryTx = null, geometry = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const clean = this._cleanFluidData(report, data, { inventoryTx });
    // The consumption of a mix as on screen goes into the tanks of the mix (its share of the volume mixed).
    const invTx = Array.isArray(inventoryTx) && Array.isArray(clean.mixes) ? MIX.bindMixLines(inventoryTx, clean.mixes) : inventoryTx;
    return this._openingCheck(report, this._fluidEval(report, clean, { invTx, geometry }));
  },

  // Fluid lines: the fluid label, unit price (master price unless typed) and price unit come from the fluid master.
  // inventoryTx: the 13.0 lines as on screen (the volume of each mix is worked out from them), else the saved ones.
  _cleanFluidData(report, d, { inventoryTx = null } = {}) {
    let dd = d && d.mixes !== undefined && this._mixesReady ? { ...d, mixes: this._mixesReady(report, d.mixes, { tx: inventoryTx, fillLoc: d.fill_loc }) } : d;
    // Build 86: whole mud received into a system with its tank left on "Tank… (all tanks)" goes into every tank in
    // service of that system (Active unless Reserve is chosen), in proportion to what each holds at the start of the day
    // (evenly when they are all empty), or by the room left in them when the mud fits, so it is put into tanks: received
    // into the Active system, it is used.
    const blankRow = (r) => r && isBlank(r.to_loc) && num(r.volume_m3) > 0;
    if (dd && Array.isArray(dd.tx) && dd.tx.some((t) => t && t.tx_type === 'receipt' && Array.isArray(t.dist) && t.dist.some(blankRow))) {
      // The tanks as they close without the mud to place (the mud conversion of the day included).
      const noBlank = dd.tx.map((t) => (t && t.tx_type === 'receipt' && Array.isArray(t.dist) ? { ...t, dist: t.dist.filter((r) => !blankRow(r)) } : t));
      const base = this._fluidEval(report, this._cleanFluidData(report, { ...dd, mixes: undefined, tx: noBlank }, { inventoryTx }));
      const pitsOf = (sys) => base.locations.filter((l) => l.kind === 'pit' && l.system === sys && l.status !== 'Out of service');
      dd = { ...dd, tx: dd.tx.map((t) => {
        if (!(t && t.tx_type === 'receipt' && Array.isArray(t.dist) && t.dist.some(blankRow))) return t;
        const pits = pitsOf(t.system === 'reserve' ? 'reserve' : 'active');
        if (!pits.length) return t;
        const dist = [];
        for (const r of t.dist) {
          if (!blankRow(r)) { dist.push(r); continue; }
          const v = num(r.volume_m3); let put = 0;
          // The room left in each tank at the end of the day when every tank has a capacity and the mud fits; else by
          // what each holds at the start of the day; else evenly.
          const room = pits.map((l) => (num(l.capacity_m3) > 0 ? Math.max(0, l.capacity_m3 - (num(l.closing_m3) || 0)) : null));
          const R = room.every((x) => x !== null) ? room.reduce((a, x) => a + x, 0) : 0;
          const w0 = pits.map((l) => Math.max(0, num(l.opening_m3) || 0)); const W0 = w0.reduce((a, x) => a + x, 0);
          const w = R >= v - 1e-9 && R > 0 ? room : W0 > 0 ? w0 : pits.map(() => 1);
          const W = w.reduce((a, x) => a + x, 0);
          const last = w.reduce((a, x, k) => (x > 0 ? k : a), -1);
          pits.forEach((l, k) => { if (!(w[k] > 0)) return; const q = k === last ? v - put : v * w[k] / W; put += q; dist.push({ to_loc: l.key, volume_m3: q }); });
        }
        return { ...t, dist };
      }) };
    }
    const x = cleanData(dd);
    const cat = new Map(this._fluidCatalog(report).map((f) => [f.id, f]));
    // A line linked to a hole section of this well; no link = the report's hole section.
    const secIds = new Set(this.listSections(report.well_id).map((s) => s.id));
    for (const t of x.tx) {
      if (t.section_id && !secIds.has(t.section_id)) t.section_id = null;
      const f = t.fluid_id ? cat.get(t.fluid_id) : null;
      if (f) { t.fluid_label = f.label; if (t.unit_price === null) t.unit_price = f.unit_price; if (t.price_unit_m3 === null) t.price_unit_m3 = f.price_unit_m3; }
      // Receipts carry the price (cost); a transfer out keeps its rate for the value of the backload (no credit).
      if (t.tx_type !== 'receipt' && !(t.tx_type === 'transfer_out' && f)) { t.unit_price = null; t.price_unit_m3 = null; }
    }
    // Mud conversion (WBM → OBM / SBM): its lines from the volumes before it (the report without the conversion).
    if (x.conv === undefined) { const sv = this._get('SELECT conv_json FROM report_fluid WHERE report_id = ?', [report.id]); x.conv = sv ? CONV.parseConv(sv.conv_json) : null; }
    if (x.conv && (x.conv.empty.length || x.conv.fill.length)) {
      // The new fluid received on other lines of the day comes after the conversion: not in the volumes before it.
      const isNew = (t) => t.tx_type === 'receipt' && x.conv.fluid_id && Number(t.fluid_id) === Number(x.conv.fluid_id);
      const base = this._fluidEval(report, { ...x, tx: x.tx.filter((t) => !isNew(t)), conv: null, conv_base: true });
      const before = new Map(base.locations.map((l) => [l.key, l.closing_m3]));
      const f = x.conv.fluid_id ? cat.get(x.conv.fluid_id) : null;
      const { lines, errors, warnings: convWarn = [] } = CONV.convLines(x.conv, base.locations, before, { auto: !!base.totals.hole_auto, fillLoc: base.fill_loc, fluidLabel: f ? f.label : null });
      const tx = lines.map((t) => cleanTx({ ...t, ui_ix: null }));
      for (const t of tx) { const g = t.fluid_id ? cat.get(t.fluid_id) : null; if (g && t.tx_type === 'receipt') { t.fluid_label = g.label; t.unit_price = g.unit_price; t.price_unit_m3 = g.price_unit_m3; } }
      x.tx.push(...tx);
      x.conv_ctx = { locs: base.locations, before, lines: tx, errors, warnings: convWarn, fluid_label: f ? f.label : null };
    } else if (x.conv) x.conv_ctx = { locs: null, before: null, lines: [], errors: [], warnings: [], fluid_label: null };
    return x;
  },

  saveReportFluids(reportId, dataIn, { strict = false } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    // Incomplete lines are checked by Validate & save; a plain save keeps the complete ones.
    const all = this._cleanFluidData(report, dataIn);
    const typed = all.tx.filter(complete);
    const skipped = all.tx.length - typed.length;
    const res = this._fluidEval(report, strict ? all : { ...all, tx: typed });
    // Equalization lines worked out from the lines kept.
    const kept = strict && typed.length !== all.tx.length ? this._fluidEval(report, { ...all, tx: typed }) : res;
    const tx = [...typed.filter((t) => !isSysLoc(t.from_loc)), ...(kept.sys_tx || []), ...kept.eq_tx];
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      this._run('DELETE FROM report_fluid_tx WHERE report_id = ?', [reportId]);
      // A line entered on this report keeps the date and time it was entered and who entered it; a new line gets them now.
      const d = new Date(); const p2 = (x) => String(x).padStart(2, '0');
      const now = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
      tx.forEach((t0, i) => {
        const fresh = !t0.id;
        const t = { ...t0, entered_at: t0.entered_at || (fresh ? now : null), entered_by: t0.entered_by || (fresh ? this._user() : null) };
        this._run(`INSERT INTO report_fluid_tx(report_id, seq, ${TX_COLS.join(', ')}) VALUES (?, ?, ${TX_COLS.map(() => '?').join(', ')})`, [reportId, i + 1, ...TX_COLS.map((k) => (t[k] === undefined ? null : t[k]))]);
      });
      const measured = Object.fromEntries(Object.entries(all.measured).filter(([, v]) => v !== null));
      const t = res.totals;
      const holeJson = res.hole && res.hole.ok ? JSON.stringify({ ...res.hole, intervals: undefined }) : null;
      const roles = Object.fromEntries((res.role_changes || []).map((x) => [x.key, x.to]));
      const fl = t.fill_loc || res.fill_loc;
      // A fill shared by the program is saved as nothing typed ([]), not as the parts it booked.
      const fillJ = SYS_LOC[fl] ? JSON.stringify({ dist: t.fill_auto ? [] : res.fill_dist || [], parts: (t.fill_parts || []).map((p) => ({ key: p.key, volume_m3: p.volume_m3 })) }) : null;
      this._run(`INSERT INTO report_fluid(report_id, include_treatment, measured, fill_loc, hole_m3, hole_fill_m3, hole_json, roles_json, equal_json, fill_json, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET include_treatment = excluded.include_treatment, measured = excluded.measured, fill_loc = excluded.fill_loc, hole_m3 = excluded.hole_m3,
          hole_fill_m3 = excluded.hole_fill_m3, hole_json = excluded.hole_json, fill_json = excluded.fill_json, roles_json = excluded.roles_json, equal_json = excluded.equal_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, all.include_treatment ? 1 : 0, JSON.stringify(measured), fl, t.hole_auto ? t.hole_m3 : null, t.hole_auto ? t.hole_fill_m3 : null, holeJson, Object.keys(roles).length ? JSON.stringify(roles) : null, all.equal === undefined ? ((this._get('SELECT equal_json FROM report_fluid WHERE report_id = ?', [reportId]) || {}).equal_json || null) : !emptyEqual(all.equal) ? JSON.stringify(all.equal) : null, fillJ, this._user()]);
      if (all.conv !== undefined) this._run('UPDATE report_fluid SET conv_json = ? WHERE report_id = ?', [all.conv && (all.conv.empty.length || all.conv.fill.length || all.conv.fluid_id || all.conv.mud_done) ? JSON.stringify(all.conv) : null, reportId]);
      // Day figures for the report list and dashboard, in the volume unit of the settings (bbl or m³).
      const unit = this.getSettings().volume_unit;
      const f = unit === 'bbl' ? 1 / BBL : 1;
      const r = (v) => Math.round(v * f * 1000) / 1000;
      const G = t.loss_groups;
      const old = this._get('SELECT remarks FROM volumes WHERE report_id = ?', [reportId]);
      this._run('DELETE FROM volumes WHERE report_id = ?', [reportId]);
      this._run(`INSERT INTO volumes(report_id, active, reserve, hole, built, received, dumped, loss_downhole, loss_surface, loss_sce, remarks) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [reportId, r(t.active_m3), r(t.reserve_m3), r(t.hole_m3), r(t.mixed_m3), r(t.whole_mud_m3), r(G.dumped), r(G.downhole), r(G.surface), r(G.sce), old ? old.remarks : null]);
      this._run("UPDATE reports SET updated_at = datetime('now','localtime') WHERE id = ?", [reportId]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: strict ? 'validate-save-fluids' : 'save-fluids', entity: 'reports', entity_id: reportId,
        details: { transactions: typed.length, closing_m3: +t.closing_m3.toFixed(3), fluid_cost: +t.fluid_cost.toFixed(2), errors: res.errors.length } });
      return { saved: true, skipped, ...res };
    });
  },
};

function cleanTx(t) {
  const c = { tx_type: t.tx_type, sub_type: str(t.sub_type), from_loc: str(t.from_loc), to_loc: str(t.to_loc), volume_m3: num(t.volume_m3), reference: str(t.reference), remarks: str(t.remarks),
    fluid_id: num(t.fluid_id), fluid_label: str(t.fluid_label), unit_price: num(t.unit_price), price_unit_m3: num(t.price_unit_m3), section_id: num(t.section_id) || null,
    inv_cat: t.tx_type === 'receipt' && ['active', 'reserve'].includes(t.inv_cat) ? t.inv_cat : null,
    grp: t.tx_type === 'receipt' || isEq(t) || isSysPart(t) || CONV.isConv(t) ? str(t.grp) : null, grp_total_m3: (t.tx_type === 'receipt' || isSysPart(t)) && str(t.grp) ? num(t.grp_total_m3) : null, ui_ix: Number.isInteger(t.ui_ix) ? t.ui_ix : undefined, mix_id: str(t.mix_id), mix_name: str(t.mix_name),
    id: num(t.id) || undefined, entered_at: str(t.entered_at), entered_by: str(t.entered_by) };
  // Product concentrations of whole mud received, as typed on the receipt (none typed: the fluid master formulation).
  const conc = c.tx_type === 'receipt' && isWholeMud(c.sub_type) ? cleanConc(t.conc !== undefined ? t.conc : t.conc_json) : null;
  c.conc = conc && conc.length ? conc : null;
  c.conc_json = c.conc ? JSON.stringify(c.conc) : null;
  const T = TYPES[c.tx_type];
  if (T && !T.from) c.from_loc = null;
  if (T && !T.to) c.to_loc = null;
  if (c.tx_type === 'transfer' && c.from_loc && c.to_loc) c.sub_type = transferSub(c.from_loc, c.to_loc);
  // A loss from the Active or the Reserve system: the tanks it is taken from, as typed.
  if (c.tx_type === 'loss' && SYS_LOC[c.from_loc] && Array.isArray(t.dist)) c.dist = t.dist.filter((d) => d && (str(d.from_loc) || num(d.volume_m3) !== null)).map((d) => ({ from_loc: str(d.from_loc), volume_m3: num(d.volume_m3) }));
  // Without a fluid of the fluid master, fluid_label is the fluid type typed (OBM, Spud mud…).
  return c;
}
// A receipt is entered once with its volume and split over tanks (dist: [{ to_loc, volume_m3 }]); it is kept as one
// line per tank, with the group and the volume received on each line. Lines without a distribution are kept as typed.
let grpSeq = 0;
function expandReceipts(list) {
  const out = [];
  list.forEach((t, i) => {
    if (t.tx_type !== 'receipt' || !Array.isArray(t.dist)) { out.push({ ...t, ui_ix: i }); return; }
    const grp = str(t.grp) || `g${Date.now().toString(36)}${(grpSeq++).toString(36)}`;
    const total = num(t.volume_m3);
    const rows = t.dist.filter((d) => d && (str(d.to_loc) || num(d.volume_m3) !== null));
    if (!rows.length) { out.push({ ...t, dist: undefined, to_loc: null, grp, grp_total_m3: total, ui_ix: i }); return; }
    for (const d of rows) out.push({ ...t, dist: undefined, to_loc: str(d.to_loc), volume_m3: num(d.volume_m3), grp, grp_total_m3: total, ui_ix: i });
  });
  return out;
}
// Saved lines back to one receipt per group, with its distribution.
function collapseReceipts(tx) {
  const out = []; const byGrp = new Map();
  for (const t of tx) {
    if (t.tx_type !== 'receipt') { out.push(t); continue; }
    if (t.grp && byGrp.has(t.grp)) { const g = byGrp.get(t.grp); g.dist.push({ to_loc: t.to_loc, volume_m3: t.volume_m3, id: t.id }); continue; }
    const r = { ...t, volume_m3: t.grp && t.grp_total_m3 !== null && t.grp_total_m3 !== undefined ? t.grp_total_m3 : t.volume_m3, dist: [{ to_loc: t.to_loc, volume_m3: t.volume_m3, id: t.id }] };
    delete r.to_loc;
    if (t.grp) byGrp.set(t.grp, r);
    out.push(r);
  }
  return out;
}
// Receipts split over tanks: volume received and volume put into tanks.
function groupsOf(tx) {
  const m = new Map();
  for (const t of tx) {
    if (t.tx_type !== 'receipt' || !t.grp) continue;
    if (!m.has(t.grp)) m.set(t.grp, { total: num(t.grp_total_m3), sum: 0, ui_ix: t.ui_ix ?? 0 });
    if (t.to_loc) m.get(t.grp).sum += num(t.volume_m3) || 0;
  }
  return [...m.values()];
}
// Volume balance check of 14.0 (the "Check volume balance" button): every figure worked out a second way and
// compared. Returns { ok, discrepancies, checks: [{ key, label, ok, detail, diff_m3 }] }.
const TOL = 0.0005; // m3 (0.5 litre)
function volumeBalance(res, txIn, lim = VTOL) {
  const checks = [];
  const V = (x) => `⟦${+Number(x).toFixed(6)}⟧`;
  const add = (key, label, ok, detail, diff = null, items = []) => checks.push({ key, label, ok, detail, diff_m3: diff, items });
  const t = res.totals; const locs = res.locations;
  const trim = new Map();
  for (const x of res.trims || []) { trim.set(x.key, (trim.get(x.key) || 0) + x.volume_m3); if (x.to) trim.set(x.to, (trim.get(x.to) || 0) - x.volume_m3); }
  // 1. Each pit and the hole: closing again from the opening and the lines (a second calculation).
  const net = new Map(locs.map((l) => [l.key, 0]));
  for (const x of txIn || []) if (complete(x)) for (const [k, v] of moves(x)) if (net.has(k)) net.set(k, net.get(k) + v);
  const bad = []; const badI = [];
  for (const l of locs) {
    const again = l.opening_m3 + net.get(l.key) + l.product + l.weight + l.fill + (trim.get(l.key) || 0);
    const d = l.closing_m3 - again;
    if (Math.abs(d) > TOL) { bad.push(`${l.name} ${d > 0 ? '+' : ''}${V(d)}`); badI.push({ key: l.key, name: l.name, diff_m3: d }); }
  }
  add('locations', 'Each pit and the hole: opening + movements = closing', !bad.length, bad.length ? bad.join(', ') : `${locs.length} locations checked`, null, badI);
  // 2. The whole location: opening + received + products − losses − sent out ± adjustments = closing.
  const dTot = t.closing_m3 - t.balance_m3;
  add('location', 'Total on location: opening + in − out = closing', Math.abs(dTot) <= TOL, `opening ${V(t.opening_m3)} + received ${V(t.received_m3)} + products ${V((t.product_m3 + t.weight_m3))} − losses ${V(t.loss_m3)} − sent out ${V(t.sent_out_m3)} ${t.adjust_m3 < 0 ? '−' : '+'} adjustments ${V(Math.abs(t.adjust_m3))}${t.hole_auto && Math.abs(t.hole_untaken_m3 || 0) > 1e-9 ? ` + hole change not taken from a tank ${V(t.hole_untaken_m3)}` : ''} = ${V(t.balance_m3)}; closing ${V(t.closing_m3)}`, dTot);
  // 3. Transfers inside the well: what leaves one location arrives in another (the hole fill included).
  const tin = locs.reduce((a, l) => a + l.transfer_in, 0); const tout = locs.reduce((a, l) => a + l.transfer_out_int, 0);
  const fill = locs.reduce((a, l) => a + l.fill, 0);
  const dTr = tin - tout + (t.fill_loc ? fill : 0) - (SYS_LOC[t.fill_loc] ? (t.hole_untaken_m3 || 0) : 0);
  const untaken = t.hole_auto && SYS_LOC[t.fill_loc] ? t.hole_untaken_m3 || 0 : 0;
  add('transfers', 'Internal transfers and hole fill: out = in', Math.abs(dTr) <= TOL && Math.abs(untaken) <= TOL, `transfers out ${V(tout)}, in ${V(tin)}${t.hole_auto ? `; hole fill ${V(t.hole_fill_m3 || 0)} ${SYS_LOC[t.fill_loc] ? `from ${(t.fill_parts || []).length} tank${(t.fill_parts || []).length === 1 ? '' : 's'} of the ${SYS_LOC[t.fill_loc] === 'active' ? 'Active' : 'Reserve'} system${Math.abs(t.hole_untaken_m3 || 0) > 1e-9 ? ` (${V(t.hole_untaken_m3)} not yet taken from a tank)` : ''}` : t.fill_loc ? 'from the fill pit' : 'from no pit'}` : ''}`, dTr,
    Math.abs(untaken) > TOL ? [{ untaken_m3: untaken, fill_m3: t.hole_fill_m3 || 0, system: SYS_LOC[t.fill_loc], short_m3: t.fill_short_m3 || 0 }] : []);
  // 4. Receipts: the volume received is all in tanks.
  const groups = groupsOf((txIn || []).filter((x) => x.tx_type === 'receipt'));
  const open = groups.filter((g) => g.total !== null && Math.abs(g.total - g.sum) > 1e-6);
  add('receipts', 'Receipts: volume received = volume put into tanks', !open.length, groups.length ? (open.length ? open.map((g) => `line ${g.ui_ix + 1}: ${V(g.sum)} of ${V(g.total)}`).join(', ') : `${groups.length} receipt${groups.length > 1 ? 's' : ''} fully distributed`) : 'no receipts today', null,
    open.map((g) => ({ ui_ix: g.ui_ix, sum_m3: g.sum, total_m3: g.total })));
  // 5. Strapped (measured) volumes against the calculated closing volumes.
  // Equalized tanks are strapped as one tank (their own pits hold no measured volume).
  const meas = [...locs, ...(res.tanks || []).filter((l) => l.equalized)].filter((l) => l.measured_m3 !== null && l.measured_m3 !== undefined && !l.calculated);
  const off = meas.filter((l) => Math.abs(l.diff_m3) > TOL);
  add('measured', 'Measured (strapped) = calculated volume', !off.length, meas.length ? (off.length ? off.map((l) => `${l.name} ${l.diff_m3 > 0 ? '+' : ''}${V(l.diff_m3)}`).join(', ') : `${meas.length} pit${meas.length > 1 ? 's' : ''} measured, all match`) : 'no pit measured today (type the strapped volumes to compare)', null,
    off.map((l) => ({ key: l.key, name: l.name, diff_m3: l.diff_m3, measured_m3: l.measured_m3, closing_m3: l.closing_m3 })));
  // 6. No pit below empty or over its capacity.
  const neg = locs.filter((l) => l.closing_m3 < -lim); const over = locs.filter((l) => l.capacity_m3 > 0 && l.closing_m3 > l.capacity_m3 + lim);
  add('limits', 'No pit below empty or over capacity', !neg.length && !over.length, [...neg.map((l) => `${l.name} below empty`), ...over.map((l) => `${l.name} over capacity`)].join(', ') || 'all pits within 0 and their capacity', null,
    [...neg.map((l) => ({ key: l.key, name: l.name, kind: 'below', closing_m3: l.closing_m3 })), ...over.map((l) => ({ key: l.key, name: l.name, kind: 'over', closing_m3: l.closing_m3, capacity_m3: l.capacity_m3 }))]);
  // 7. Hole: closing = calculated hole volume (mud), the other fluids taken off.
  if (t.hole_auto && res.hole) {
    const h = locs.find((l) => l.kind === HOLE); const dH = h ? h.closing_m3 - res.hole.hole_m3 : 0;
    add('hole', 'Hole: closing = calculated hole volume', Math.abs(dH) <= TOL, `calculated ${V(res.hole.hole_m3)}${res.hole.other_m3 > 1e-9 ? ` (after ${V(res.hole.other_m3)} of other fluids)` : ''}`, dH);
  }
  // 8. Fluid stock of the fluid master never below zero.
  const ns = res.stock.filter((s) => s.closing < -1e-6);
  add('stock', 'Whole mud stock: no fluid below zero', !ns.length, ns.length ? ns.map((s) => `${s.label} ${V(s.closing)}`).join(', ') : `${res.stock.length} fluid${res.stock.length === 1 ? '' : 's'} checked`, null,
    ns.map((s) => ({ name: s.label, closing_m3: s.closing })));
  // 9. Errors left on the lines (incomplete or wrong lines are not in the figures).
  const errs = res.errors.filter((e) => e.section === SECTION);
  add('lines', 'Every line complete and correct', !errs.length, errs.length ? `${errs.length} to correct (see the checks)` : `${(txIn || []).length} line${(txIn || []).length === 1 ? '' : 's'}`);
  const n = checks.filter((c) => !c.ok).length;
  return { ok: !n, discrepancies: n, checks };
}

function cleanData(d) {
  const x = d || {};
  const measured = {};
  for (const [k, v] of Object.entries(x.measured || {})) { if (!isBlank(v)) measured[k] = num(v); }
  // Lines of the mixes (13.0): worked out again from the mixes when they are given, else kept as saved.
  const own = (x.tx || []).filter((t) => !isEq(t) && !CONV.isConv(t) && (x.mixes === undefined || !(t && t.mix_id)));
  const mixTx = x.mixes === undefined ? [] : MIX.mixFluidLines(x.mixes).map((t) => cleanTx({ ...t, ui_ix: null }));
  return { tx: [...expandReceipts(own).map(cleanTx), ...mixTx], measured, include_treatment: x.include_treatment !== false && x.include_treatment !== 0, fill_loc: str(x.fill_loc),
    fill_dist: Array.isArray(x.fill_dist) ? x.fill_dist.filter((d) => d && !isBlank(d.loc) && !isBlank(d.volume_m3)).map((d) => ({ loc: String(d.loc), volume_m3: num(d.volume_m3) })).filter((d) => d.volume_m3 !== null) : null,
    roles: cleanRoles(x.roles), equal: x.equal === undefined ? undefined : cleanEqual(x.equal), mixes: x.mixes === undefined ? undefined : x.mixes,
    conv: x.conv === undefined ? undefined : CONV.cleanConv(x.conv), mud_fluid: str(x.mud_fluid) };
}

const perms = { fluidTankLedger: 'read', getReportFluids: 'read', validateReportFluids: 'read', saveReportFluids: 'edit', fluidConcProducts: 'read', fluidCarryCheck: 'read', fluidCarryUpdate: 'edit' };
// The saved hole fill of a report by tank: the parts of a system fill, else the one fill pit.
function fillJson(f) { try { return f && f.fill_json ? JSON.parse(f.fill_json) || {} : {}; } catch (e) { return {}; } }
function fillPartsOf(f) {
  const j = fillJson(f);
  if (Array.isArray(j.parts)) return j.parts.filter((p) => p && p.key).map((p) => ({ key: String(p.key), volume_m3: num(p.volume_m3) || 0 }));
  return f && f.fill_loc && !isSysLoc(f.fill_loc) && num(f.hole_fill_m3) !== null ? [{ key: f.fill_loc, volume_m3: num(f.hole_fill_m3) }] : [];
}
module.exports = { V30_SQL, V29_SQL, fillPartsOf, fillJson, splitFill, shareFill, SYS_LOC, volumeBalance, splitSysLosses, collapseSysLosses, collapseReceipts, expandReceipts, methods, perms, V11_SQL, V12_SQL, FLUID_COST_SQL, evaluateFluids, moves, stockMoves, priceUnitM3, lossGroup, SECTION, TYPES, HOLE, ACTIVE_TYPES, LOSS_GROUPS, WHOLE_MUD };
