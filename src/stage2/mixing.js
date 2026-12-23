'use strict';
// Mixing in 13.0 Product inventory: a volume of new mud built in one tank of the Active or the Reserve system.
//   Volume mixed = weighting material volume + product volume + water + base fluid
// The weighting material and product volumes come from the consumption lines of 13.0 put into the mix ("Added to:
// Mix …"): each product adds weight ÷ density, or its liquid volume (reportinventory.addedBy); a product whose category
// names weight (barite, weighting agent, calcium carbonate "Weighting / bridging") counts as weighting material, as in
// 14.0. Water and base fluid are typed on the mix. The volume to mix is the target: the difference with the volume
// mixed is shown. The mixed mud is then transferred from the mix tank to other tanks of the Active or Reserve system.
// The mix is booked in 14.0 Fluid inventory as ordinary lines (marked with the mix id): water and base fluid received
// into the mix tank, and a pit-to-pit transfer for each transfer. The products are already put into the mix tank by
// their consumption lines. So the tank volumes, the concentrations (15.0), the DMR and the tank history all follow.
// Version 42 of the screen: a mix has no mix tank. The volume mixed is shared straight into the tanks of the Active or
// Reserve system and the hole (transfers): each tank gets its share of the water, the base fluid and the products, in
// proportion to the volume it receives (14.0 receipts and the 13.0 consumption split over those tanks). The share of the
// hole goes into the pit the hole is filled from (via), then into the hole: a pit-to-hole transfer, or with a calculated
// hole the hole fill of 14.0 from that pit. Mixes saved before (with a mix tank, m.tank) are booked as they were.
// Each tank of a mix carries the mud type and the mud weight of the mud it receives.
// Volumes in m3, mud weight in kg/m3.
const { num, str } = require('../stage1/core');
const Units = require('../services/units');

const SECTION = '2.13';
const SYSTEMS = ['active', 'reserve'];
const TOL = 1e-3; // m3 (1 litre): volume mixed against the volume to mix
const ACTIVE = 'active'; // a hole filled from the Active system (the 14.0 fill pit)
const HOLE = 'hole';

const V24_SQL = `
ALTER TABLE report_inventory ADD COLUMN mixes_json TEXT;
ALTER TABLE report_inventory_tx ADD COLUMN mix_id TEXT;
ALTER TABLE report_fluid_tx ADD COLUMN mix_id TEXT;
`;

let seq = 0;
const newMixId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;
const isWeight = (p) => /weight/i.test((p && p.category) || '');

// Mixes as typed → stored form. Ids are kept, so consumption lines stay linked.
function cleanMixes(list) {
  return (Array.isArray(list) ? list : []).filter((m) => m && typeof m === 'object').map((m, i) => {
    const pos = (v) => { const x = num(v); return x === null ? null : x; };
    return {
      id: str(m.id) || newMixId(),
      name: str(m.name) || `Mix ${i + 1}`,
      system: SYSTEMS.includes(m.system) ? m.system : 'active',
      tank: num(m.tank),
      target_m3: pos(m.target_m3),
      water_m3: pos(m.water_m3),
      base_m3: pos(m.base_m3),
      owr_oil: pos(m.owr_oil),
      owr_water: pos(m.owr_water),
      remarks: str(m.remarks),
      mud_type: str(m.mud_type),
      mw_kgm3: num(m.mw_kgm3),
      // Volume mixed as last worked out (products need the catalog): each tank then gets exactly the volume typed.
      mixed_m3: num(m.mixed_m3),
      transfers: (Array.isArray(m.transfers) ? m.transfers : []).filter((t) => t && (t.to === HOLE || num(t.to) || num(t.volume_m3) !== null)).map((t) => {
        const c = { volume_m3: num(t.volume_m3), mud_type: str(t.mud_type), mw_kgm3: num(t.mw_kgm3) };
        return t.to === HOLE ? { to: HOLE, ...c, auto: !!t.auto, via: t.via === ACTIVE ? ACTIVE : num(t.via) } : { to: num(t.to), ...c };
      }),
    };
  });
}
function parseMixes(json) {
  if (!json) return [];
  try { return cleanMixes(JSON.parse(json)); } catch (e) { return []; }
}

// The hole filled from the Active system (via 'active'): its share goes through the pit that fills the hole in 14.0
// (holePit: the fill pit of the report, else the first Active pit), so no Active pit has to be chosen.
function resolveHole(mixes, holePit) {
  return cleanMixes(mixes).map((m) => ({ ...m, transfers: m.transfers.map((t) => (t.to === HOLE && t.via === ACTIVE ? { ...t, via: num(holePit), via_system: true } : t)) }));
}

// The calculated hole row of a mix: how much of it is this mix (from_mix) and how much is mud already in the tanks
// (from_tanks). mixed: the volume mixed, when worked out just now.
const HOLE_OVER = 0.1; // m3: the hole row is rounded to a whole bbl or m3, a small excess is that rounding
function mixHoleSplit(m, mixed = m.mixed_m3) {
  const row = m.transfers.filter((t) => t.to === HOLE && t.auto && t.volume_m3 > 0).reduce((a, t) => a + t.volume_m3, 0);
  if (m.tank || !(row > 0) || mixed === null || mixed === undefined) return { row, from_mix: row, from_tanks: 0 };
  const tanks = m.transfers.filter((t) => t.to && t.to !== HOLE && t.volume_m3 > 0).reduce((a, t) => a + t.volume_m3, 0);
  const from = Math.min(row, Math.max(0, mixed - tanks));
  return row - from > HOLE_OVER ? { row, from_mix: from, from_tanks: row - from } : { row, from_mix: row, from_tanks: 0 };
}

// Where the mud of a mix without a mix tank goes: each destination with its pit (for the hole: the pit it is filled
// from) and its share f of the volume mixed. Each tank receives exactly the volume typed for it: water, base fluid and
// products in proportion f = volume of the tank ÷ volume mixed (water + base fluid + products = volume mixed). When
// more is typed than mixed, the shares are scaled down to what was mixed (flagged). Destinations without a pit or a
// volume are left out (flagged).
// Build 92: a calculated hole (auto) takes what is left of the mix after its tanks, not more: when the hole takes more
// than that, the rest is mud already in the tanks (mixHoleSplit), and each tank still gets the volume typed for it.
function shares(m) {
  const ds = m.transfers.filter((t) => t.to && t.volume_m3 > 0 && t.to !== m.tank).map((t) => ({ t, pit: t.to === HOLE ? t.via : t.to, v: t.volume_m3 })).filter((d) => d.pit && d.pit !== ACTIVE);
  const x = mixHoleSplit(m);
  if (x.from_tanks > TOL) for (const d of ds) if (d.t.to === HOLE && d.t.auto) d.v = x.from_mix;
  const S = ds.reduce((a, d) => a + d.v, 0);
  const D = Math.max(S, m.mixed_m3 > 0 ? m.mixed_m3 : 0);
  return S > 0 ? ds.map((d) => ({ ...d, f: d.v / D })) : [];
}

// The 14.0 lines of the mixes: water and base fluid received into each tank (its share), and the hole share moved
// from its pit into the hole. A mix saved with a mix tank: water and base fluid into the mix tank, then the transfers.
function mixFluidLines(mixes) {
  const out = [];
  for (const m of cleanMixes(mixes)) {
    const base = { mix_id: m.id, mix_name: m.name, reference: null, remarks: `Mixing: ${m.name}`, fluid_id: null, unit_price: null, price_unit_m3: null, section_id: null };
    if (m.tank) {
      const tank = String(m.tank);
      if (m.water_m3 > 0) out.push({ ...base, tx_type: 'receipt', sub_type: 'Water', from_loc: null, to_loc: tank, volume_m3: m.water_m3 });
      if (m.base_m3 > 0) out.push({ ...base, tx_type: 'receipt', sub_type: 'Base fluid', from_loc: null, to_loc: tank, volume_m3: m.base_m3 });
      for (const t of m.transfers) {
        if (!t.to || !(t.volume_m3 > 0) || t.to === m.tank) continue;
        if (t.to === HOLE && t.auto) continue; // the calculated hole fill of 14.0, from the mix tank
        out.push({ ...base, tx_type: 'transfer', sub_type: 'Pit to pit', from_loc: tank, to_loc: String(t.to), volume_m3: t.volume_m3 });
      }
      continue;
    }
    for (const d of shares(m)) {
      const pit = String(d.pit); const hole = d.t.to === HOLE;
      const rm = hole ? `Mixing: ${m.name} (for the hole)` : base.remarks;
      if (m.water_m3 > 0) out.push({ ...base, remarks: rm, tx_type: 'receipt', sub_type: 'Water', from_loc: null, to_loc: pit, volume_m3: m.water_m3 * d.f });
      if (m.base_m3 > 0) out.push({ ...base, remarks: rm, tx_type: 'receipt', sub_type: 'Base fluid', from_loc: null, to_loc: pit, volume_m3: m.base_m3 * d.f });
      if (hole && !d.t.auto) out.push({ ...base, remarks: rm, tx_type: 'transfer', sub_type: 'Pit to pit', from_loc: pit, to_loc: HOLE, volume_m3: d.v });
    }
  }
  return out;
}

// Consumption lines put into a mix: the quantity is split over its tanks in proportion to their share (the parts add up
// exactly to the share of the volume mixed that is put in); a mix saved with a mix tank: all of it into that tank.
function bindMixLines(tx, mixes) {
  const byId = new Map(cleanMixes(mixes).map((m) => [m.id, m]));
  return (tx || []).map((t) => {
    if (!t || t.tx_type !== 'consumption' || !str(t.mix_id)) return t;
    const m = byId.get(str(t.mix_id));
    if (!m) return t;
    if (m.tank) return { ...t, system: m.system, dist: [{ pit_id: m.tank, qty: num(t.qty) }] };
    const q = num(t.qty); const sh = shares(m);
    if (q === null || !sh.length) return { ...t, system: m.system, dist: [] };
    const byPit = new Map();
    for (const d of sh) byPit.set(Number(d.pit), (byPit.get(Number(d.pit)) || 0) + d.f);
    const list = [...byPit]; let put = 0;
    const tot = list.reduce((a, [, f]) => a + f, 0); const all = Math.abs(tot - 1) <= 1e-9 ? 1 : tot;
    const dist = list.map(([pit, f], k) => { const x = k === list.length - 1 ? q * all - put : q * f; put += x; return { pit_id: pit, qty: x }; });
    return { ...t, system: m.system, dist };
  });
}

// Volumes are typed and read in the unit and decimals of the well (show: { unit, decimals }): a difference those decimals
// hide is no difference. Example, no decimals: 938 bbl put in of 937.9 bbl mixed reads "938 of 938". Hidden: the
// difference itself rounds to 0, or both volumes read the same.
function hiddenDiff(a, b, show) {
  if (!show) return false;
  const p = 10 ** show.decimals; const r = (v) => Math.round(Units.fromCanonical(v, 'volume', show.unit) * p + 1e-7);
  return r(Math.abs(a - b)) === 0 || r(a) === r(b);
}

// mixes as typed; tx: 13.0 lines (consumption lines carry mix_id); products: Map id → product row (category, pack,
// density); addedBy: (product, qty) → { volume_m3, mass_kg, reason }; pits: [{ id, name }].
function evaluateMixes(mixesIn, tx, products, addedBy, pits = [], show = null) {
  const errors = []; const warnings = [];
  const mixes = cleanMixes(mixesIn);
  const pitName = (id) => { if (id === HOLE) return 'Hole'; const p = pits.find((x) => x.id === Number(id)); return p ? p.name : null; };
  const ids = new Set(mixes.map((m) => m.id));
  (tx || []).forEach((t, i) => {
    if (t && t.tx_type === 'consumption' && str(t.mix_id) && !ids.has(str(t.mix_id))) {
      const p = products.get(Number(t.product_id));
      errors.push({ section: SECTION, message: `Consumption${p ? ` of ${p.name}` : ` line ${i + 1}`}: its mix has been removed; choose where it is added.` });
    }
  });
  const names = new Set();
  const out = mixes.map((m) => {
    const label = `Mixing "${m.name}"`;
    if (names.has(m.name.toLowerCase())) errors.push({ section: SECTION, message: `${label}: two mixes have the same name.` });
    names.add(m.name.toLowerCase());
    if (m.tank && pits.length && !pitName(m.tank)) errors.push({ section: SECTION, message: `${label}: the mix tank is not on this well.` });
    const mwBad = (v) => v !== null && (v < 500 || v > 3000);
    if (mwBad(m.mw_kgm3)) warnings.push({ section: SECTION, message: `${label}: mud weight ${+(m.mw_kgm3 / 119.826427).toFixed(2)} ppg looks wrong.` });
    for (const [k, l] of [['target_m3', 'volume to mix'], ['water_m3', 'water'], ['base_m3', 'base fluid']]) if (m[k] !== null && m[k] < 0) errors.push({ section: SECTION, message: `${label}: the ${l} cannot be negative.` });
    if ((m.owr_oil !== null && m.owr_oil < 0) || (m.owr_water !== null && m.owr_water < 0)) errors.push({ section: SECTION, message: `${label}: the oil / water ratio cannot be negative.` });
    // Products put into the mix.
    let product = 0; let weight = 0; let unknown = 0; let mass = 0; const lines = [];
    for (const t of tx || []) {
      if (!t || t.tx_type !== 'consumption' || str(t.mix_id) !== m.id) continue;
      const p = products.get(Number(t.product_id)); const q = num(t.qty);
      if (!p || q === null || q <= 0) continue;
      const a = addedBy(p, q);
      const w = isWeight(p);
      lines.push({ product_id: p.id ?? p.product_id, name: p.name, unit: p.unit, qty: q, weighting: w, volume_m3: a.volume_m3, mass_kg: a.mass_kg, reason: a.reason });
      if (a.volume_m3 === null) { unknown += 1; warnings.push({ section: SECTION, message: `${label}: the volume of ${p.name} is not counted (${a.reason}).` }); continue; }
      if (w) weight += a.volume_m3; else product += a.volume_m3;
      if (a.mass_kg !== null) mass += a.mass_kg;
    }
    const water = m.water_m3 || 0; const base = m.base_m3 || 0;
    const mixed = weight + product + water + base;
    // Volume to mix left empty (or 0): the user's choice not to keep a mix volume (products added as a treatment).
    // Nothing about the volume to mix or the mix balance is flagged; the products are still booked as consumption.
    const treat = !(m.target_m3 > 0);
    const diff = m.target_m3 === null ? null : mixed - m.target_m3;
    if (!treat && Math.abs(diff) > Math.max(TOL, 0.005 * Math.abs(m.target_m3))) warnings.push({ section: SECTION, message: `${label}: volume mixed ${+mixed.toFixed(3)} m³ is ${+Math.abs(diff).toFixed(3)} m³ ${diff < 0 ? 'less' : 'more'} than the volume to mix (${+m.target_m3.toFixed(3)} m³).` });
    if (mixed <= 0 && !treat) warnings.push({ section: SECTION, message: `${label}: nothing mixed yet (no products put into the mix, no water or base fluid).` });
    // Transfers of the mixed mud.
    let moved = 0; const seen = new Set();
    const hs = mixHoleSplit(m, mixed);
    m.transfers.forEach((t, j) => {
      const n = `${label}, transfer ${j + 1}`;
      if (!t.to) errors.push({ section: SECTION, message: `${n}: choose the tank it goes to.` });
      else if (t.to === HOLE && !m.tank && !t.via) errors.push({ section: SECTION, message: t.via_system ? `${n}: no Active pit on this well to fill the hole from.` : `${n}: choose the pit the hole is filled from (or the Active system).` });
      else if (t.to === HOLE && !m.tank && pits.length && !pitName(t.via)) errors.push({ section: SECTION, message: `${n}: the pit the hole is filled from is not on this well.` });
      else if (t.to === m.tank) errors.push({ section: SECTION, message: `${n}: the tank is the mix tank itself.` });
      else if (pits.length && !pitName(t.to)) errors.push({ section: SECTION, message: `${n}: the tank is not on this well.` });
      else if (seen.has(t.to)) warnings.push({ section: SECTION, message: `${n}: ${pitName(t.to) || 'this tank'} is chosen twice.` });
      if (t.to) seen.add(t.to);
      if (mwBad(t.mw_kgm3)) warnings.push({ section: SECTION, message: `${n}: mud weight ${+(t.mw_kgm3 / 119.826427).toFixed(2)} ppg looks wrong.` });
      // Calculated hole: the volume is the hole fill of 14.0 (taken from the mix tank), not typed.
      if (t.to === HOLE && t.auto) { if (t.volume_m3 > 0 && (m.tank || t.via)) moved += Math.min(t.volume_m3, hs.from_mix); return; }
      if (t.volume_m3 === null) errors.push({ section: SECTION, message: `${n}: enter the volume.` });
      else if (t.volume_m3 <= 0) errors.push({ section: SECTION, message: `${n}: the volume must be more than 0.` });
      // Counted only where it is booked: a tank of the well, or the hole through a pit of the well.
      else if (t.to && t.to !== m.tank && (m.tank || !pits.length || (t.to === HOLE ? pitName(t.via) : pitName(t.to)))) moved += t.volume_m3;
    });
    // Volume balance: the volume mixed is all shared into the tanks and the hole (a mix with a mix tank keeps the rest).
    const left = !m.tank && moved > 0 && hiddenDiff(mixed, moved, show) ? 0 : mixed - moved;
    const balanced = mixed > TOL && Math.abs(left) <= TOL;
    // Without a volume to mix, only water or base fluid typed and not put into a tank is flagged (it would not be
    // booked anywhere); products not put in a tank are still consumed, and more put in than mixed comes from the mud
    // already in the tanks.
    const liquid = water + base;
    if (treat) { if (!m.tank && liquid > TOL && left > TOL) errors.push({ section: SECTION, message: `${label}: ${+liquid.toFixed(3)} m³ of water and base fluid typed but only ${+moved.toFixed(3)} m³ put into the tanks and the hole; put the other ${+Math.min(left, liquid).toFixed(3)} m³ into tanks.` }); }
    else if (m.tank) { if (moved > mixed + TOL) warnings.push({ section: SECTION, message: `${label}: ${+moved.toFixed(3)} m³ transferred is more than the ${+mixed.toFixed(3)} m³ mixed; the rest comes from the mud already in ${pitName(m.tank) || 'the mix tank'}.` }); }
    else if (mixed > TOL && !balanced) errors.push({ section: SECTION, message: left > 0 ? `${label}: ${+mixed.toFixed(3)} m³ mixed but only ${+moved.toFixed(3)} m³ put into the tanks and the hole; put the other ${+left.toFixed(3)} m³ into tanks (its products go with it).` : `${label}: ${+moved.toFixed(3)} m³ put into the tanks and the hole is ${+(-left).toFixed(3)} m³ more than the ${+mixed.toFixed(3)} m³ mixed.` });
    return { id: m.id, name: m.name, system: m.system, tank: m.tank, tank_name: pitName(m.tank), target_m3: m.target_m3, water_m3: water, base_m3: base, product_m3: product, weight_m3: weight,
      product_mass_kg: mass, unknown, mixed_m3: mixed, diff_m3: diff, transferred_m3: moved, left_m3: left, balanced: m.tank ? null : treat ? !(liquid > TOL && left > TOL) : balanced, treatment: treat, lines,
      to_hole_m3: m.transfers.filter((t) => t.to === HOLE && t.volume_m3 > 0 && (m.tank || !pits.length || pitName(t.via))).reduce((a, t) => a + (t.auto ? Math.min(t.volume_m3, hs.from_mix) : t.volume_m3), 0),
      hole_row_m3: hs.row, hole_from_tanks_m3: hs.from_tanks,
      to_tanks_m3: m.transfers.filter((t) => t.to && t.to !== HOLE && t.to !== m.tank && t.volume_m3 > 0 && (!pits.length || pitName(t.to))).reduce((a, t) => a + t.volume_m3, 0),
      // Rows with a volume that is not booked anywhere: no tank (or a tank no longer on the well), or a hole without its pit.
      unplaced_m3: m.tank ? 0 : m.transfers.filter((t) => t.volume_m3 > 0 && !(t.to === HOLE ? (!pits.length || pitName(t.via)) : t.to && (!pits.length || pitName(t.to)))).reduce((a, t) => a + t.volume_m3, 0),
      owr: liquidOwr(m, lines) };
  });
  return { mixes: out, errors, warnings, totals: { mixed_m3: out.reduce((a, x) => a + x.mixed_m3, 0), transferred_m3: out.reduce((a, x) => a + x.transferred_m3, 0) } };
}
// Oil / water ratio of the liquids put into the mix (base fluid : water), as percentages.
function liquidOwr(m) {
  const o = m.base_m3 || 0; const w = m.water_m3 || 0;
  return o + w > 0 ? { oil_pct: o / (o + w) * 100, water_pct: w / (o + w) * 100 } : null;
}
// Water and base fluid that make the mix up to the volume to mix: what is left after the products and weighting
// material, split by the oil / water ratio (oil : water); with no ratio, all of it goes to the one already typed.
function makeUp(target, solidsAndProducts, { oil = null, water = null, haveBase = false, haveWater = false } = {}) {
  const left = target - solidsAndProducts;
  if (!(left > 0)) return null;
  if (oil !== null && water !== null && oil + water > 0) return { base_m3: left * oil / (oil + water), water_m3: left * water / (oil + water) };
  if (haveBase && !haveWater) return { base_m3: left, water_m3: 0 };
  if (haveWater && !haveBase) return { base_m3: 0, water_m3: left };
  return null;
}

// The mixes with their volume mixed as worked out by evaluateMixes (so shares() puts exactly the typed volumes).
function withMixed(mixes, evaluated) {
  const by = new Map((evaluated || []).map((r) => [r.id, r.mixed_m3]));
  return cleanMixes(mixes).map((m) => (by.has(m.id) ? { ...m, mixed_m3: by.get(m.id) } : m));
}

module.exports = { HOLE, ACTIVE, V24_SQL, SECTION, cleanMixes, mixHoleSplit, parseMixes, mixFluidLines, bindMixLines, shares, resolveHole, withMixed, evaluateMixes, hiddenDiff, makeUp, newMixId, isWeight };
