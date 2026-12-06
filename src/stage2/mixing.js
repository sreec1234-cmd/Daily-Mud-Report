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
// Volumes in m3.
const { num, str } = require('../stage1/core');

const SECTION = '2.13';
const SYSTEMS = ['active', 'reserve'];
const TOL = 1e-3; // m3 (1 litre): volume mixed against the volume to mix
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
      transfers: (Array.isArray(m.transfers) ? m.transfers : []).filter((t) => t && (t.to === HOLE || num(t.to) || num(t.volume_m3) !== null))
        .map((t) => (t.to === HOLE ? { to: HOLE, volume_m3: num(t.volume_m3), auto: !!t.auto } : { to: num(t.to), volume_m3: num(t.volume_m3) })),
    };
  });
}
function parseMixes(json) {
  if (!json) return [];
  try { return cleanMixes(JSON.parse(json)); } catch (e) { return []; }
}

// The 14.0 lines of the mixes: water and base fluid into the mix tank, then the transfers out of it.
function mixFluidLines(mixes) {
  const out = [];
  for (const m of cleanMixes(mixes)) {
    if (!m.tank) continue;
    const tank = String(m.tank);
    const base = { mix_id: m.id, mix_name: m.name, reference: null, remarks: `Mixing: ${m.name}`, fluid_id: null, unit_price: null, price_unit_m3: null, section_id: null };
    if (m.water_m3 > 0) out.push({ ...base, tx_type: 'receipt', sub_type: 'Water', from_loc: null, to_loc: tank, volume_m3: m.water_m3 });
    if (m.base_m3 > 0) out.push({ ...base, tx_type: 'receipt', sub_type: 'Base fluid', from_loc: null, to_loc: tank, volume_m3: m.base_m3 });
    for (const t of m.transfers) {
      if (!t.to || !(t.volume_m3 > 0) || t.to === m.tank) continue;
      if (t.to === HOLE && t.auto) continue; // the calculated hole fill of 14.0, from the mix tank

      out.push({ ...base, tx_type: 'transfer', sub_type: 'Pit to pit', from_loc: tank, to_loc: String(t.to), volume_m3: t.volume_m3 });
    }
  }
  return out;
}

// Consumption lines put into a mix go into its tank only, in its system: the whole quantity.
function bindMixLines(tx, mixes) {
  const byId = new Map(cleanMixes(mixes).map((m) => [m.id, m]));
  return (tx || []).map((t) => {
    if (!t || t.tx_type !== 'consumption' || !str(t.mix_id)) return t;
    const m = byId.get(str(t.mix_id));
    if (!m) return t;
    return { ...t, system: m.system, dist: m.tank ? [{ pit_id: m.tank, qty: num(t.qty) }] : [] };
  });
}

// mixes as typed; tx: 13.0 lines (consumption lines carry mix_id); products: Map id → product row (category, pack,
// density); addedBy: (product, qty) → { volume_m3, mass_kg, reason }; pits: [{ id, name }].
function evaluateMixes(mixesIn, tx, products, addedBy, pits = []) {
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
    if (!m.tank) errors.push({ section: SECTION, message: `${label}: choose the tank it is mixed in.` });
    else if (pits.length && !pitName(m.tank)) errors.push({ section: SECTION, message: `${label}: the mix tank is not on this well.` });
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
    const diff = m.target_m3 === null ? null : mixed - m.target_m3;
    if (m.target_m3 === null || m.target_m3 === 0) warnings.push({ section: SECTION, message: `${label}: enter the volume to mix.` });
    else if (Math.abs(diff) > TOL) warnings.push({ section: SECTION, message: `${label}: volume mixed ${+mixed.toFixed(3)} m³ is ${+Math.abs(diff).toFixed(3)} m³ ${diff < 0 ? 'less' : 'more'} than the volume to mix (${+m.target_m3.toFixed(3)} m³).` });
    if (mixed <= 0) warnings.push({ section: SECTION, message: `${label}: nothing mixed yet (no products put into the mix, no water or base fluid).` });
    // Transfers of the mixed mud.
    let moved = 0; const seen = new Set();
    m.transfers.forEach((t, j) => {
      const n = `${label}, transfer ${j + 1}`;
      if (!t.to) errors.push({ section: SECTION, message: `${n}: choose the tank it goes to.` });
      else if (t.to === m.tank) errors.push({ section: SECTION, message: `${n}: the tank is the mix tank itself.` });
      else if (pits.length && !pitName(t.to)) errors.push({ section: SECTION, message: `${n}: the tank is not on this well.` });
      else if (seen.has(t.to)) warnings.push({ section: SECTION, message: `${n}: ${pitName(t.to) || 'this tank'} is chosen twice.` });
      if (t.to) seen.add(t.to);
      // Calculated hole: the volume is the hole fill of 14.0 (taken from the mix tank), not typed.
      if (t.to === HOLE && t.auto) { if (t.volume_m3 > 0) moved += t.volume_m3; return; }
      if (t.volume_m3 === null) errors.push({ section: SECTION, message: `${n}: enter the volume.` });
      else if (t.volume_m3 <= 0) errors.push({ section: SECTION, message: `${n}: the volume must be more than 0.` });
      else if (t.to && t.to !== m.tank) moved += t.volume_m3; // the same lines as mixFluidLines books
    });
    if (moved > mixed + TOL) warnings.push({ section: SECTION, message: `${label}: ${+moved.toFixed(3)} m³ transferred is more than the ${+mixed.toFixed(3)} m³ mixed; the rest comes from the mud already in ${pitName(m.tank) || 'the mix tank'}.` });
    return { id: m.id, name: m.name, system: m.system, tank: m.tank, tank_name: pitName(m.tank), target_m3: m.target_m3, water_m3: water, base_m3: base, product_m3: product, weight_m3: weight,
      product_mass_kg: mass, unknown, mixed_m3: mixed, diff_m3: diff, transferred_m3: moved, left_m3: mixed - moved, lines,
      to_hole_m3: m.transfers.filter((t) => t.to === HOLE && t.volume_m3 > 0).reduce((a, t) => a + t.volume_m3, 0),
      to_tanks_m3: m.transfers.filter((t) => t.to && t.to !== HOLE && t.to !== m.tank && t.volume_m3 > 0).reduce((a, t) => a + t.volume_m3, 0),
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

module.exports = { HOLE, V24_SQL, SECTION, cleanMixes, parseMixes, mixFluidLines, bindMixLines, evaluateMixes, makeUp, newMixId, isWeight };
