'use strict';
// Oil on cuttings from a retort test, as in the EPA retort procedure for non-aqueous base fluid retained on cuttings
// (40 CFR 435 Subpart A, Appendix 7, from API RP 13B-2):
//   A  empty retort assembly (cup, lid, steel wool)          g
//   B  retort assembly with the wet cuttings sample           g
//   E  retort assembly with the dry cuttings after retorting  g (cooled)
//   C  dry, empty liquid receiver                             g
//   D  liquid receiver with the oil and water recovered       g
//   V  water recovered                                        mL (= g, water at 1 g/mL)
// Mass of wet cuttings Mw = B − A; mass of dry retorted solids Md = E − A; mass of base fluid (oil) Mo = D − (C + V).
// Without the receiver weights, the oil is its volume read on the receiver × the base fluid SG: Mo = Vo × SG.
// Oil on cuttings (wet basis)   = Mo ÷ Mw × 100  % by weight (also × 1000 in g/kg)
// Oil on dry cuttings           = Mo ÷ Md × 1000 g/kg (and % by weight)
// Water on cuttings             = V ÷ Mw × 100   %;  solids = Md ÷ Mw × 100 %
// Mass balance (Md + Mo + V) ÷ Mw must be 0.95 to 1.05, else the test is repeated.
// Plain JS (no Node or DOM), so the window loads the same file.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OOC = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const blank = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
  const num = (v) => (blank(v) ? null : Number(v));
  const FIELDS = ['a_g', 'b_g', 'e_g', 'c_g', 'd_g', 'water_ml', 'oil_ml', 'oil_sg'];
  function clean(r) {
    if (!r || typeof r !== 'object') return null;
    const out = {};
    for (const k of FIELDS) out[k] = num(r[k]);
    out.method = r.method === 'volume' ? 'volume' : 'weight';
    return FIELDS.some((k) => out[k] !== null) ? out : null;
  }
  // r: retort readings. Returns { ok, errors, warnings, ... results }.
  function calc(rIn) {
    const r = clean(rIn);
    const res = { ok: false, errors: [], warnings: [], wet_g: null, dry_g: null, oil_g: null, water_g: null, oil_wet_pct: null, oil_wet_gkg: null, oil_dry_gkg: null, oil_dry_pct: null, water_pct: null, solids_pct: null, balance: null };
    if (!r) return res;
    const need = (k, label) => { if (r[k] === null) res.errors.push(`enter ${label}`); };
    need('a_g', 'the empty retort weight (A)'); need('b_g', 'the retort weight with wet cuttings (B)'); need('e_g', 'the retort weight with dry cuttings (E)');
    need('water_ml', 'the water recovered (V, mL; 0 if none)');
    if (r.method === 'volume') { need('oil_ml', 'the oil recovered (mL)'); need('oil_sg', 'the base fluid SG'); } else { need('c_g', 'the empty receiver weight (C)'); need('d_g', 'the receiver weight with the liquids (D)'); }
    for (const k of FIELDS) if (r[k] !== null && r[k] < 0) res.errors.push('weights and volumes cannot be negative');
    if (res.errors.length) { res.errors = [...new Set(res.errors)]; return res; }
    const wet = r.b_g - r.a_g; const dry = r.e_g - r.a_g; const water = r.water_ml;
    if (!(wet > 0)) res.errors.push('the wet cuttings weigh nothing: B must be more than A');
    if (dry < 0) res.errors.push('E is less than A: check the weights');
    if (dry > wet) res.errors.push('the dry cuttings (E − A) weigh more than the wet sample (B − A)');
    let oil;
    if (r.method === 'volume') {
      if (r.oil_sg !== null && (r.oil_sg < 0.6 || r.oil_sg > 1.2)) res.warnings.push(`base fluid SG ${r.oil_sg} is unusual (most are 0.75 to 0.90)`);
      oil = r.oil_ml * r.oil_sg;
    } else {
      oil = r.d_g - (r.c_g + water);
      if (oil < -1e-9) res.errors.push('D is less than C + water: the oil comes out negative, check the receiver weights and the water volume');
    }
    if (res.errors.length) return res;
    oil = Math.max(0, oil);
    Object.assign(res, {
      ok: true, wet_g: wet, dry_g: dry, oil_g: oil, water_g: water,
      oil_wet_pct: oil / wet * 100, oil_wet_gkg: oil / wet * 1000,
      oil_dry_gkg: dry > 0 ? oil / dry * 1000 : null, oil_dry_pct: dry > 0 ? oil / dry * 100 : null,
      water_pct: water / wet * 100, solids_pct: dry / wet * 100,
      balance: (dry + oil + water) / wet,
    });
    if (res.balance < 0.95 || res.balance > 1.05) res.warnings.push(`mass balance (dry solids + oil + water) ÷ wet sample = ${res.balance.toFixed(3)}, outside 0.95 to 1.05: repeat the retort test`);
    return res;
  }
  return { calc, clean, FIELDS };
}));
