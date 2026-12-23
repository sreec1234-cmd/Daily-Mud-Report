'use strict';
// Mud properties of a daily report (section 2.10): the calculated values of each mud check, by fluid type
// (OBM, SBM, WBM) and by the salt of the water phase (calcium chloride, sodium chloride, sodium formate),
// and the rheological models fitted to the dial readings.
// Inputs and results are in canonical units (see units.js): kg/m3, degC, Pa, mPa.s, mL, mg/L, %, mm, V, s/qt.
// Dial readings (600 ... 3 rpm) are Fann 35 readings as read. Plain JS, used by the main process and the window.
//
// Sources of the equations:
//   API RP 13B-1 / ISO 10414-1 (water-based fluids) and API RP 13B-2 / ISO 10414-2 (oil-based fluids):
//     PV = θ600 − θ300, YP = θ300 − PV; retort solids; whole-mud alkalinity and excess lime = 1.295 × POM (lb/bbl);
//     chlorides to salt (CaCl2 = 1.565 × Cl⁻, NaCl = 1.648 × Cl⁻, by molar mass); salt %wt of the water phase;
//     brine density polynomials (CaCl2: 0.99707 + 0.007923 W + 0.00004964 W², NaCl: 0.99707 + 0.006504 W + 0.00004395 W²);
//     brine SG = brine density / fresh water density at the same temperature (the polynomial at W = 0), so fresh
//     water is SG 1.00; brine volume = water / (SG brine × (1 − W/100)); corrected solids = 100 − oil − brine;
//     the mud SG for the solids balance is the mud weight over 8.33 ppg (fresh water, as the API worksheet and MUDPRO);
//     average solids SG and the low / high gravity split by a material balance.
//   API RP 13D: LSRYP = 2θ3 − θ6; power law n and K for pipe (600/300) and annulus (100/3);
//     Herschel-Bulkley τy = 2θ3 − θ6, n = 3.32 log((θ600 − τy)/(θ300 − τy)), K = (θ300 − τy)/511ⁿ.
// Every result is null when an input it needs is blank, so a part-filled check never shows negative or made-up values.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MudCalc = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const LB100FT2 = 0.4788026; // Pa per lb/100ft² (dial readings are taken as lb/100ft², API RP 13D)
  const PPB = 2.853010174; // kg/m3 per lb/bbl
  const RPM_TO_RATE = 1.7023; // s⁻¹ per rpm, Fann 35 R1-B1
  const WATER_KGM3 = 8.33 * 119.826427; // fresh water, 8.33 ppg: the mud SG of the solids balance

  const FLUIDS = {
    OBM: { label: 'Oil based mud (OBM)', base: 'Oil', ratio: 'O/W' },
    SBM: { label: 'Synthetic based mud (SBM)', base: 'Synthetic', ratio: 'S/W' },
    WBM: { label: 'Water based mud (WBM)', base: 'Oil', ratio: null },
  };
  // Salt of the brine (water) phase. clFactor: mg/L salt per mg/L chloride (molar masses). poly: brine SG at 20 °C
  // from %wt salt (API RP 13B-2). sat: about the saturation limit at 20 °C, %wt.
  const SALTS = {
    CaCl2: { label: 'Calcium chloride (CaCl2)', short: 'CaCl2', clFactor: 1.565, poly: [0.99707, 0.007923, 0.00004964], sat: 40.2 },
    NaCl: { label: 'Sodium chloride (NaCl)', short: 'NaCl', clFactor: 1.648, poly: [0.99707, 0.006504, 0.00004395], sat: 26.4 },
    HCOONa: { label: 'Sodium formate (HCOONa)', short: 'Na formate', clFactor: null, poly: null, sat: 47 },
  };
  const MODELS = { bingham: 'Bingham plastic', powerlaw: 'Power law', hb: 'Herschel-Bulkley' };
  const SPEEDS = [600, 300, 200, 100, 6, 3];
  const MAX_CHECKS = 6;
  const DEFAULTS = { lgs_sg: 2.6, hgs_sg: 4.1, caco3_sg: 2.7, base_sg: { OBM: 0.81, WBM: 0.81, SBM: null } };

  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const has = (...v) => v.every((x) => x !== null);
  const round = (v, d) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

  // Fluid type from a mud type text ("OBM", "Synthetic oil based", "KCl polymer" ...).
  function fluidOf(mudType) {
    const t = String(mudType || '').toLowerCase();
    if (/sbm|synthetic/.test(t)) return 'SBM';
    if (/obm|oil|invert|emulsion/.test(t)) return 'OBM';
    return t ? 'WBM' : 'OBM';
  }

  function brineSg(salt, w) {
    const s = SALTS[salt];
    if (!s || !s.poly || w === null) return null;
    return s.poly[0] + s.poly[1] * w + s.poly[2] * w * w;
  }

  // Salt %wt of a solution holding c mg/L of salt (water-based filtrate): W = c / (10⁴ ρ(W)), solved by iteration.
  function wtFromSolution(salt, c) {
    if (c === null || !SALTS[salt] || !SALTS[salt].poly) return null;
    let w = c / 1e4;
    for (let i = 0; i < 50; i++) {
      const next = c / (1e4 * brineSg(salt, w));
      if (Math.abs(next - w) < 1e-9) return next;
      w = next;
    }
    return w;
  }

  // Rheological models from the dial readings. Returns parameters (canonical units) and the dial readings each model
  // predicts at the six speeds, with the RMS difference to the measured readings.
  function rheology(c) {
    const R = Object.fromEntries(SPEEDS.map((s) => [s, num(c[`r${s}`])]));
    const out = { bingham: null, powerlaw: null, hb: null, best: null };
    if (has(R[600], R[300]) && R[600] >= R[300] && R[300] >= 0) {
      const pv = R[600] - R[300]; const yp = R[300] - pv;
      out.bingham = { pv_cp: pv, yp_pa: yp * LB100FT2, dial: (rpm) => yp + pv * rpm / 300 };
    }
    if (has(R[600], R[300]) && R[600] > 0 && R[300] > 0 && R[600] >= R[300]) {
      const np = 3.32 * Math.log10(R[600] / R[300]);
      const kp = 5.11 * R[600] / 1022 ** np; // dyne·sⁿ/cm²
      const pl = { n_pipe: np, k_pipe: kp * 0.1, n_ann: null, k_ann: null, dial: (rpm) => kp * (rpm * RPM_TO_RATE) ** np / 5.11 };
      if (has(R[100], R[3]) && R[100] > 0 && R[3] > 0 && R[100] >= R[3]) {
        const na = 0.657 * Math.log10(R[100] / R[3]);
        pl.n_ann = na; pl.k_ann = 5.11 * R[100] / 170.2 ** na * 0.1;
      }
      out.powerlaw = pl;
    }
    if (has(R[600], R[300], R[6], R[3])) {
      const ty = 2 * R[3] - R[6];
      if (ty >= 0 && R[300] > ty && R[600] > R[300]) {
        const n = 3.32 * Math.log10((R[600] - ty) / (R[300] - ty));
        const k = (R[300] - ty) / 511 ** n; // lb·sⁿ/100ft²
        out.hb = { tau_y_pa: ty * LB100FT2, n, k: k * LB100FT2, dial: (rpm) => ty + k * (rpm * RPM_TO_RATE) ** n };
      }
    }
    let best = null;
    for (const m of Object.keys(MODELS)) {
      const mod = out[m];
      if (!mod) continue;
      const pts = SPEEDS.filter((s) => R[s] !== null);
      mod.predicted = Object.fromEntries(SPEEDS.map((s) => [s, mod.dial(s)]));
      mod.rms = pts.length ? Math.sqrt(pts.reduce((a, s) => a + (mod.dial(s) - R[s]) ** 2, 0) / pts.length) : null;
      if (pts.length >= 3 && mod.rms !== null && (best === null || mod.rms < out[best].rms - 1e-9)) best = m;
      delete mod.dial; // plain data only: the result crosses to the window
    }
    out.best = best;
    return out;
  }

  // Everything calculated for one check. opts: { fluid, salt, base_sg, lgs_sg, hgs_sg, weighted, caco3, caco3_sg, caco3_mode }.
  // A non-weighted mud (weighted: false) has no weighting material: all corrected solids are low gravity solids.
  function calcCheck(c, opts = {}) {
    const fluid = FLUIDS[opts.fluid] ? opts.fluid : 'OBM';
    const salt = SALTS[opts.salt] ? opts.salt : 'CaCl2';
    const S = SALTS[salt];
    const errors = []; const warnings = [];
    const r = {};
    const R = Object.fromEntries(SPEEDS.map((s) => [s, num(c[`r${s}`])]));
    // Bingham plastic and low shear yield point.
    r.pv = has(R[600], R[300]) ? R[600] - R[300] : null;
    r.yp = r.pv !== null ? (R[300] - r.pv) * LB100FT2 : null;
    r.lsryp = has(R[6], R[3]) ? (2 * R[3] - R[6]) * LB100FT2 : null;
    if (has(R[600], R[300]) && R[600] < R[300]) errors.push('600 rpm reading is lower than 300 rpm.');
    for (let i = 1; i < SPEEDS.length; i++) {
      const a = R[SPEEDS[i - 1]]; const b = R[SPEEDS[i]];
      if (has(a, b) && b > a && !(SPEEDS[i - 1] === 600)) warnings.push(`${SPEEDS[i]} rpm reading is higher than ${SPEEDS[i - 1]} rpm.`);
    }
    if (r.yp !== null && r.yp < 0) warnings.push('YP is negative: check the 600 and 300 rpm readings.');
    if (r.lsryp !== null && r.lsryp < 0) warnings.push('LSRYP is negative (3 rpm less than half of 6 rpm).');
    for (const g of ['gel10s', 'gel10m', 'gel30m']) if (num(c[g]) !== null && c[g] < 0) errors.push('Gels cannot be negative.');
    if (has(num(c.gel10s), num(c.gel10m)) && Number(c.gel10m) < Number(c.gel10s)) warnings.push('10 min gel is lower than 10 sec gel.');

    // Retort.
    const oil = num(c.oil); const water = num(c.water);
    for (const [k, l] of [['oil', 'Oil'], ['water', 'Water'], ['sand', 'Sand']]) if (num(c[k]) !== null && (c[k] < 0 || c[k] > 100)) errors.push(`${l} must be 0 to 100 %.`);
    r.total_solids = has(oil, water) ? 100 - oil - water : null;
    if (r.total_solids !== null && r.total_solids < 0) { errors.push(`Retort oil + water is ${round(oil + water, 1)} %, more than 100 %.`); r.total_solids = null; }
    r.ratio = null;
    if (fluid !== 'WBM' && has(oil, water) && oil + water > 0) {
      const o = Math.round(100 * oil / (oil + water));
      r.ratio = `${o}/${100 - o}`;
      r.ratio_oil = 100 * oil / (oil + water);
    }

    // Water phase: salt %wt, brine density and volume.
    r.salt_mgl = null; r.salt_wt = null; r.brine_sg = null; r.brine_vol = null; r.wps_ppm = null; r.wps_mgl = null;
    const cl = num(c.cl);
    if (cl !== null && cl < 0) errors.push('Chlorides cannot be negative.');
    if (S.poly) {
      if (cl !== null && cl >= 0) {
        r.salt_mgl = S.clFactor * cl;
        if (fluid === 'WBM') {
          // Filtrate chlorides: the filtrate is the brine.
          r.salt_wt = wtFromSolution(salt, r.salt_mgl);
        } else if (water !== null && water > 0) {
          // Whole mud chlorides: salt in the retort water.
          r.salt_wt = 100 * r.salt_mgl / (r.salt_mgl + 1e4 * water);
        } else if (water === 0 && cl > 0) errors.push('Chlorides are entered but the retort shows no water.');
      }
    } else {
      // Sodium formate has no chloride titration: its %wt and the brine SG are measured.
      r.salt_wt = num(c.salt_wt);
      r.brine_sg = num(c.brine_sg);
      if (r.brine_sg !== null && (r.brine_sg < 1 || r.brine_sg > 1.6)) errors.push('Brine SG must be 1.00 to 1.60.');
    }
    if (r.salt_wt !== null) {
      if (r.salt_wt < 0 || r.salt_wt >= 100) { errors.push('Salt %wt must be 0 to less than 100.'); r.salt_wt = null; }
      else if (r.salt_wt > S.sat) warnings.push(`${S.short} at ${round(r.salt_wt, 1)} %wt is above saturation (about ${S.sat} %wt): other salts in the water, or a titration error?`);
    }
    // Brine density (g/cm³) from the polynomial; its SG relative to fresh water at the same temperature.
    const rho = S.poly && r.salt_wt !== null ? brineSg(salt, r.salt_wt) : null;
    if (rho !== null) r.brine_sg = rho / S.poly[0];
    if (r.salt_wt !== null) {
      r.wps_ppm = 1e4 * r.salt_wt;
      if (rho !== null) r.wps_mgl = 1e4 * r.salt_wt * rho;
      else if (r.brine_sg !== null) r.wps_mgl = 1e4 * r.salt_wt * r.brine_sg;
    }
    if (water !== null && water === 0 && fluid !== 'WBM') r.brine_vol = 0;
    else if (water !== null && r.brine_sg !== null && r.salt_wt !== null) r.brine_vol = 100 * water / (r.brine_sg * (100 - r.salt_wt));

    // Corrected (suspended) solids and the low / high gravity split.
    r.corrected_solids = has(oil, r.brine_vol) ? 100 - oil - r.brine_vol : null;
    if (r.corrected_solids !== null && r.corrected_solids < 0) { errors.push(`Oil + brine is ${round(oil + r.brine_vol, 1)} %vol, more than 100 %: check the retort and chlorides.`); r.corrected_solids = null; }
    const mw = num(c.mw); const baseSg = num(opts.base_sg); const lgsSg = num(opts.lgs_sg); const hgsSg = num(opts.hgs_sg);
    r.solids_sg = null; r.lgs_vol = null; r.hgs_vol = null; r.lgs_kgm3 = null; r.hgs_kgm3 = null;
    if (mw !== null && (mw < 700 || mw > 2700)) warnings.push('Mud weight looks wrong (outside 0.70 to 2.70 SG).');
    const oilMass = oil === 0 ? 0 : (oil !== null && baseSg !== null ? oil * baseSg : null);
    const unweighted = opts.weighted === false;
    if (unweighted && r.corrected_solids !== null && lgsSg !== null) {
      r.lgs_vol = r.corrected_solids; r.hgs_vol = 0; r.lgs_kgm3 = 10 * lgsSg * r.lgs_vol; r.hgs_kgm3 = 0;
    }
    if (mw !== null && r.corrected_solids !== null && r.corrected_solids > 0.05 && oilMass !== null && r.brine_sg !== null) {
      r.solids_sg = (100 * mw / WATER_KGM3 - oilMass - r.brine_sg * r.brine_vol) / r.corrected_solids;
      if (unweighted) {
        if (lgsSg !== null && r.solids_sg > lgsSg + 0.3) warnings.push(`Average solids SG ${round(r.solids_sg, 2)} is well above the LGS SG ${lgsSg} for a non-weighted mud: check the mud weight and retort, or set the mud as weighted.`);
      } else if (lgsSg !== null && hgsSg !== null && hgsSg > lgsSg) {
        if (r.solids_sg < lgsSg - 0.005 || r.solids_sg > hgsSg + 0.005) {
          warnings.push(`Average solids SG ${round(r.solids_sg, 2)} is outside the LGS to HGS range (${lgsSg} to ${hgsSg}): check the mud weight, retort and chlorides. LGS and HGS are not split.`);
        } else {
          const s = Math.min(hgsSg, Math.max(lgsSg, r.solids_sg));
          r.hgs_vol = (s - lgsSg) / (hgsSg - lgsSg) * r.corrected_solids;
          r.lgs_vol = r.corrected_solids - r.hgs_vol;
          r.lgs_kgm3 = 10 * lgsSg * r.lgs_vol;
          r.hgs_kgm3 = 10 * hgsSg * r.hgs_vol;
        }
      }
    }
    if (oil !== null && oil > 0 && baseSg === null) warnings.push(`Enter the ${FLUIDS[fluid].base.toLowerCase()} SG to work out the solids split.`);

    // Optional (opts.caco3: true): LGS corrected for calcium carbonate, which the solids balance counts as low gravity
    // solids. CaCO3 vol% = [CaCO3 ppb ÷ (CaCO3 SG × 350)] × 100; corrected operational LGS = reported LGS − CaCO3 vol%.
    // Build 90: the corrected LGS can also be typed, as a percentage (opts.caco3_mode 'pct', c.lgs_corr_in in %vol) or
    // as a value (opts.caco3_mode 'mass', c.lgs_corr_kgm3_in in kg/m3); the other one follows with the LGS SG
    // (LGS kg/m3 = 10 × LGS SG × LGS %vol). lgs_corr_vol and lgs_corr_kgm3 are what the DMR, the specification and the
    // recaps take as the LGS when the correction is on (see lgsOf).
    r.caco3_vol = null; r.lgs_corr_vol = null; r.lgs_corr_kgm3 = null; r.lgs_corr_src = null;
    if (opts.caco3) {
      const ppb = num(c.caco3) === null ? null : c.caco3 / PPB; const sg = num(opts.caco3_sg);
      const mode = opts.caco3_mode === 'mass' ? 'mass' : 'pct';
      const typedPct = mode === 'pct' ? num(c.lgs_corr_in) : null;
      const typedKg = mode === 'mass' ? num(c.lgs_corr_kgm3_in) : null;
      if (ppb !== null && ppb < 0) errors.push('CaCO3 concentration cannot be negative.');
      else if (ppb !== null && (sg === null || sg <= 0)) warnings.push('Enter the CaCO3 SG to correct the LGS for calcium carbonate.');
      else if (ppb !== null) {
        r.caco3_vol = ppb / (sg * 350) * 100;
        if (r.lgs_vol !== null && typedPct === null && typedKg === null) {
          r.lgs_corr_vol = r.lgs_vol - r.caco3_vol;
          if (r.lgs_corr_vol < -0.05) { warnings.push(`CaCO3 (${round(r.caco3_vol, 2)} %vol) is more than the LGS (${round(r.lgs_vol, 2)} %vol): check the CaCO3 concentration and the solids analysis.`); r.lgs_corr_vol = null; } else if (r.lgs_corr_vol < 0) r.lgs_corr_vol = 0;
          if (r.lgs_corr_vol !== null) { r.lgs_corr_src = 'calc'; r.lgs_corr_kgm3 = lgsSg !== null ? 10 * lgsSg * r.lgs_corr_vol : null; }
        }
      }
      if (typedPct !== null) {
        if (typedPct < 0 || typedPct > 100) errors.push('Corrected LGS must be 0 to 100 %vol.');
        else {
          r.lgs_corr_vol = typedPct; r.lgs_corr_kgm3 = lgsSg !== null ? 10 * lgsSg * typedPct : null; r.lgs_corr_src = 'typed';
          if (r.lgs_vol !== null && typedPct > r.lgs_vol + 0.05) warnings.push(`Corrected LGS (${round(typedPct, 2)} %vol) is more than the LGS before the correction (${round(r.lgs_vol, 2)} %vol).`);
        }
      } else if (typedKg !== null) {
        if (typedKg < 0) errors.push('Corrected LGS cannot be negative.');
        else {
          r.lgs_corr_kgm3 = typedKg; r.lgs_corr_vol = lgsSg !== null && lgsSg > 0 ? typedKg / (10 * lgsSg) : null; r.lgs_corr_src = 'typed';
          if (r.lgs_corr_vol === null) warnings.push('Enter the LGS SG to work out the corrected LGS %vol from the value typed.');
          if (r.lgs_kgm3 !== null && typedKg > r.lgs_kgm3 * 1.0001 + 0.01) warnings.push(`Corrected LGS (${round(typedKg / PPB, 2)} lb/bbl) is more than the LGS before the correction (${round(r.lgs_kgm3 / PPB, 2)} lb/bbl).`);
        }
      }
    }

    // Oil based: excess lime from the whole-mud alkalinity (1.295 lb/bbl per mL POM).
    r.lime = fluid !== 'WBM' && num(c.pom) !== null ? 1.295 * PPB * c.pom : null;
    if (num(c.pom) !== null && c.pom < 0) errors.push('Whole mud alkalinity cannot be negative.');
    if (fluid === 'WBM') {
      if (num(c.ph) !== null && (c.ph < 0 || c.ph > 14)) errors.push('pH must be 0 to 14.');
      if (has(num(c.pf), num(c.mf)) && Number(c.mf) < Number(c.pf)) warnings.push('Mf is less than Pf.');
    }
    r.models = rheology(c);
    return { calc: r, errors, warnings };
  }

  // Specification of the approved mud programme interval for each property: [property key, where the value comes
  // from ('c' entered, 'x' calculated), spec min column, spec max column]. Values and limits are canonical.
  const SPEC = [
    ['mw', 'c', 'mw_min_kgm3', 'mw_max_kgm3'], ['fv', 'c', 'fv_min_sqt', 'fv_max_sqt'],
    ['pv', 'x', 'pv_min_mpas', 'pv_max_mpas'], ['yp', 'x', 'yp_min_pa', 'yp_max_pa'],
    ['gel10s', 'c', 'gel10s_min_pa', 'gel10s_max_pa'], ['gel10m', 'c', 'gel10m_min_pa', 'gel10m_max_pa'],
    ['api_fl', 'c', null, 'api_fl_max_ml'], ['hthp_fl', 'c', null, 'hthp_fl_max_ml'], ['es', 'c', 'es_min_v', null],
    ['ca', 'c', 'calcium_min_mgl', 'calcium_max_mgl'], ['cl', 'c', 'chloride_min_mgl', 'chloride_max_mgl'],
    ['total_solids', 'x', null, 'total_solids_max_pct'], ['mbt', 'c', 'mbt_min_kgm3', 'mbt_max_kgm3'], ['ph', 'c', 'ph_min', 'ph_max'],
    ['lgs_vol', 'x', null, 'lgs_max_pct'], ['wps_mgl', 'x', 'wps_min_mgl', 'wps_max_mgl'], ['lime', 'x', 'excess_lime_min_kgm3', 'excess_lime_max_kgm3'],
    ['kcl', 'c', 'kcl_min_pct', 'kcl_max_pct'],
    // Build 91: not in the mud programme, but a specification can be typed for them in 10.0.
    ...['r600', 'r300', 'r200', 'r100', 'r6', 'r3', 'gel30m', 'api_cake', 'hthp_cake', 'oil', 'water', 'sand', 'pom', 'pm', 'pf', 'mf', 'hardness', 'caco3'].map((k) => [k, 'c', null, null]),
    ...['lsryp', 'wps_ppm', 'corrected_solids', 'hgs_vol', 'lgs_kgm3', 'hgs_kgm3'].map((k) => [k, 'x', null, null]),
  ];
  // O/W ratio spec: "75/25-85/15" is a range of the oil fraction; a single "80/20" is a target (shown, not judged).
  function owrRange(t) {
    const m = String(t || '').match(/\d+(?:\.\d+)?\s*[/:]\s*\d+(?:\.\d+)?/g) || [];
    const oil = m.map((x) => { const [a, b] = x.split(/[/:]/).map(Number); return a + b > 0 ? 100 * a / (a + b) : null; }).filter((v) => v !== null);
    if (oil.length >= 2) return { min: Math.min(...oil), max: Math.max(...oil) };
    return oil.length ? { target: oil[0] } : null;
  }
  // Limits of each property from an interval row: { key: { min, max } }, only where a limit is given.
  function specLimits(row) {
    const out = {};
    if (!row) return out;
    for (const [k, , lo, hi] of SPEC) {
      const min = lo ? num(row[lo]) : null; const max = hi ? num(row[hi]) : null;
      if (min !== null || max !== null) out[k] = { min, max };
    }
    const o = owrRange(row.owr);
    if (o) out.ratio = { ...o, text: row.owr };
    return out;
  }
  // Build 91: the specification typed in 10.0 over the one of the mud programme.
  // Edits are kept per programme interval (specKey), { interval: { property: { min, max } or { text } (ratio) } }; both
  // blank = no specification for the property.
  const specKey = (it) => (it ? `${String(it.hole_section || '').trim()}|${String(it.mud_system || '').trim()}`.toLowerCase() : '');
  const SPEC_KEYS = new Set([...SPEC.map((s) => s[0]), 'ratio']);
  function cleanSpecEdits(e) {
    const out = {};
    for (const [ik, props] of Object.entries(e && typeof e === 'object' ? e : {})) {
      const o = {};
      for (const [k, v] of Object.entries(props || {})) {
        if (!SPEC_KEYS.has(k) || !v || typeof v !== 'object') continue;
        o[k] = k === 'ratio' ? { text: String(v.text || '').trim().slice(0, 60) } : { min: num(v.min), max: num(v.max) };
      }
      if (Object.keys(o).length) out[ik] = o;
    }
    return out;
  }
  function applySpecEdits(limits, edits) {
    const out = { ...(limits || {}) };
    for (const [k, v] of Object.entries(edits || {})) {
      const r = k === 'ratio' ? owrRange(v.text) : null;
      const L = k === 'ratio' ? (v.text ? { ...r, text: v.text } : null) : v.min !== null || v.max !== null ? { min: v.min, max: v.max } : null;
      if (L) out[k] = { ...L, edited: true }; else delete out[k];
    }
    return out;
  }
  // The specification of a report with the edits of its interval; without a mud programme, the typed one alone.
  function withSpecEdits(spec, edits) {
    const mine = (edits || {})[specKey(spec && spec.interval)] || {};
    if (!spec && !Object.keys(mine).length) return null;
    const base = spec || { programme: null, intervals: [], interval: null, how: null, md_m: null, limits: null };
    const prog = base.programme_limits !== undefined ? base.programme_limits : base.limits;
    const has = Object.keys(mine).length > 0;
    return { ...base, programme_limits: prog, limits: has || prog ? applySpecEdits(prog, mine) : prog, edits: mine };
  }
  // A specification typed as text: "11.5 - 13.2", "<= 5", "max 5", ">= 400", "400 min". A number alone is the maximum or
  // the minimum when the property only has that one in the programme (API filtrate, ES), else the exact value.
  // → { min, max } in the units typed, null for blank, or { error }.
  function parseSpec(text, key) {
    const t = String(text ?? '').trim().toLowerCase().replace(/,(?=\d{3}\b)/g, '').replace(/[–—−]/g, '-');
    if (!t || /^(-|n\/?a|none)$/.test(t)) return null;
    const N = '(\\d+(?:\\.\\d+)?|\\.\\d+)';
    let m = t.match(new RegExp(`^${N}\\s*(?:-|to)\\s*${N}$`));
    if (m) return Number(m[1]) <= Number(m[2]) ? { min: Number(m[1]), max: Number(m[2]) } : { error: 'the minimum is above the maximum' };
    m = t.match(new RegExp(`^(?:<=?|≤|max\\.?|-)\\s*${N}$`)) || t.match(new RegExp(`^${N}\\s*max\\.?$`));
    if (m) return { min: null, max: Number(m[1]) };
    m = t.match(new RegExp(`^(?:>=?|≥|min\\.?)\\s*${N}$`)) || t.match(new RegExp(`^${N}\\s*(?:min\\.?|\\+|-)$`));
    if (m) return { min: Number(m[1]), max: null };
    m = t.match(new RegExp(`^${N}$`));
    if (m) {
      const v = Number(m[1]); const s = SPEC.find((x) => x[0] === key) || [];
      return s[3] && !s[2] ? { min: null, max: v } : s[2] && !s[3] ? { min: v, max: null } : { min: v, max: v };
    }
    return { error: 'type a range (12 - 18), a maximum (<= 5) or a minimum (>= 400)' };
  }
  // The LGS reported for a check: the LGS corrected for CaCO3 when the correction is on and has a value, else the LGS
  // of the solids analysis. → { vol (%vol), kgm3, corrected }.
  function lgsOf(x) {
    const y = x || {};
    if (num(y.lgs_corr_vol) !== null || num(y.lgs_corr_kgm3) !== null) {
      return { vol: num(y.lgs_corr_vol), kgm3: num(y.lgs_corr_kgm3), corrected: true };
    }
    return { vol: num(y.lgs_vol), kgm3: num(y.lgs_kgm3), corrected: false };
  }
  // In or out of specification for one check: { key: { value, min, max, status: 'ok'|'low'|'high' } }.
  function specStatus(c, x, limits) {
    const out = {};
    if (!limits) return out;
    const tol = (v) => 1e-6 * Math.max(1, Math.abs(v));
    for (const [k, src] of SPEC) {
      const L = limits[k];
      if (!L) continue;
      const v = k === 'lgs_vol' ? lgsOf(x).vol : num(src === 'c' ? c[k] : x[k]);
      if (v === null) continue;
      const status = L.min !== null && v < L.min - tol(L.min) ? 'low' : L.max !== null && v > L.max + tol(L.max) ? 'high' : 'ok';
      out[k] = { value: v, min: L.min, max: L.max, status };
    }
    if (limits.ratio && limits.ratio.min !== undefined && x.ratio_oil !== undefined && x.ratio !== null) {
      const v = x.ratio_oil; const L = limits.ratio;
      out.ratio = { value: v, min: L.min, max: L.max, status: v < L.min - 0.5 ? 'low' : v > L.max + 0.5 ? 'high' : 'ok' };
    }
    return out;
  }
  const SPEC_LABELS = { mw: 'Mud weight', fv: 'Funnel viscosity', pv: 'PV', yp: 'YP', gel10s: 'Gel 10 sec', gel10m: 'Gel 10 min', api_fl: 'API filtrate',
    hthp_fl: 'HTHP filtrate', es: 'Electrical stability', ca: 'Calcium', cl: 'Chlorides', total_solids: 'Total solids', mbt: 'MBT', ph: 'pH',
    lgs_vol: 'LGS', wps_mgl: 'Water phase salinity', lime: 'Excess lime', kcl: 'KCl', ratio: 'Oil ratio',
    r600: '600 rpm reading', r300: '300 rpm reading', r200: '200 rpm reading', r100: '100 rpm reading', r6: '6 rpm reading', r3: '3 rpm reading', gel30m: 'Gel 30 min',
    api_cake: 'API cake', hthp_cake: 'HTHP cake', oil: 'Oil content', water: 'Water content', sand: 'Sand content', pom: 'POM', pm: 'Pm', pf: 'Pf', mf: 'Mf', hardness: 'Total hardness',
    caco3: 'CaCO3', lsryp: 'LSRYP', wps_ppm: 'Water phase salinity (ppm)', corrected_solids: 'Corrected solids', hgs_vol: 'HGS', lgs_kgm3: 'LGS (weight)', hgs_kgm3: 'HGS (weight)' };

  // All checks of a report: the same, with the check number on every message. limits: specLimits() of the
  // mud programme interval; values outside them are warnings.
  function evaluate(m, limits = null) {
    const errors = []; const warnings = []; const calc = [];
    const checks = (m && m.checks) || [];
    if (checks.length > MAX_CHECKS) errors.push({ section: '2.10', message: `At most ${MAX_CHECKS} mud checks per report.` });
    const opts = { fluid: m.fluid_type, salt: m.fluid_type === 'WBM' ? 'NaCl' : m.salt_type, base_sg: m.base_sg, lgs_sg: m.lgs_sg, hgs_sg: m.hgs_sg, weighted: m.weighting !== 'unweighted', caco3: !!m.caco3_on, caco3_sg: m.caco3_sg, caco3_mode: m.caco3_mode };
    if (m.weighting !== 'unweighted' && num(m.lgs_sg) !== null && num(m.hgs_sg) !== null && Number(m.hgs_sg) <= Number(m.lgs_sg)) errors.push({ section: '2.10', message: 'HGS SG must be more than LGS SG.' });
    checks.forEach((c, i) => {
      const x = calcCheck(c, opts);
      calc.push(x.calc);
      x.errors.forEach((e) => errors.push({ section: '2.10', message: `Check ${i + 1}: ${e}` }));
      x.warnings.forEach((e) => warnings.push({ section: '2.10', message: `Check ${i + 1}: ${e}` }));
      if (c.time && !/^\d{1,2}:\d{2}$/.test(String(c.time).trim())) warnings.push({ section: '2.10', message: `Check ${i + 1}: time should be hh:mm.` });
      const sp = specStatus(c, x.calc, limits);
      x.calc.spec = sp;
      const out = Object.keys(sp).filter((k) => sp[k].status !== 'ok');
      if (out.length) warnings.push({ section: '2.10', spec: true, message: `Check ${i + 1}: out of the mud programme specification: ${out.map((k) => `${SPEC_LABELS[k]} ${sp[k].status === 'low' ? 'below minimum' : 'above maximum'}`).join(', ')}.` });
    });
    return { errors, warnings, calc };
  }

  // The mud properties of a report: the fluid of the report (checked against the mud programme) and, when the report
  // has one, a second fluid (for example WBM beside OBM) with its own fluid type and checks, compared with the
  // programme interval given for it (limits2, Build 82). Its messages say "Fluid 2". → { errors, warnings, calc, fluid2: { calc } | null }.
  function evaluateAll(m, limits = null, limits2 = null) {
    const r = evaluate(m, limits);
    const f2 = m && m.fluid2;
    if (!f2) return { ...r, fluid2: null };
    const r2 = evaluate(f2, limits2);
    const tag = `Fluid 2 (${(FLUIDS[f2.fluid_type] || {}).label || f2.fluid_type || 'second fluid'})`;
    const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
    return {
      errors: [...r.errors, ...r2.errors.map((e) => ({ ...e, fluid: 2, message: `${tag}, ${lower(e.message)}` }))],
      warnings: [...r.warnings, ...r2.warnings.map((e) => ({ ...e, fluid: 2, message: `${tag}, ${lower(e.message)}` }))],
      calc: r.calc, fluid2: { calc: r2.calc },
    };
  }

  return { FLUIDS, SALTS, MODELS, SPEEDS, MAX_CHECKS, DEFAULTS, LB100FT2, PPB, RPM_TO_RATE, fluidOf, brineSg, wtFromSolution, rheology, calcCheck, evaluate, evaluateAll, SPEC, SPEC_LABELS, specLimits, specStatus, specKey, cleanSpecEdits, applySpecEdits, withSpecEdits, parseSpec, owrRange, lgsOf };
}));
