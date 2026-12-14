'use strict';
// Daily hydraulics (section 16.0): pressure losses, velocities, ECD / ESD, bit hydraulics and circulation times.
// Inputs and results are in canonical units (units.js: m, mm, m3, m3/min, kg/m3, kPa, m/min, m/s, kW); the
// equations are worked in oilfield units (ft, in, gpm, ppg, psi), as API RP 13D writes them.
//
// API RP 13D (power law, pipe and annulus):
//   pipe:    n = 3.32 log(θ600/θ300),  K = 5.11 θ600 / 1022ⁿ                       (dyne·sⁿ/cm²)
//   annulus: n = 0.657 log(θ100/θ3),   K = 5.11 θ100 / 170.2ⁿ  (θ600/θ300 when θ100 or θ3 is blank)
//   V = 24.51 Q / D² ft/min (pipe), 24.51 Q / (D2² − D1²) (annulus); Q in gpm, D in in
//   effective viscosity  μ = 100 K (96 V/D)^(n−1) ((3n+1)/4n)ⁿ (pipe),  100 K (144 V/(D2−D1))^(n−1) ((2n+1)/3n)ⁿ (annulus),
//     V in ft/s
//   Reynolds number  Re = 928 D V ρ / μ (D = pipe ID or D2 − D1; V ft/s; ρ ppg)
//   friction factor  laminar Re < 3470 − 1370n: f = 16/Re (pipe), 24/Re (annulus); turbulent Re > 4270 − 1370n:
//     f = a/Re^b, a = (log n + 3.93)/50, b = (1.75 − log n)/7; transitional: f = fl(Rel) + (Re − Rel)/800 × (a/Ret^b − fl(Rel))
//   pressure loss  ΔP = f V² ρ / (25.81 D) × L  psi (V ft/s, L ft)
//   critical velocity: the velocity at Re = 3470 − 1370n (end of laminar flow)
// Surface equipment (standpipe, hose, swivel, kelly / top drive): ΔP = 0.00001 Cse ρ (PV/ρ)^0.14 Q^1.86 psi (ρ ppg,
//   PV cP, Q gpm); Cse = 22, 8, 5, 4 for the surface equipment cases 1 to 4 (case 4: 45 ft × 4" standpipe, 55 ft × 3"
//   hose, 6 ft × 3" swivel, 40 ft × 4" kelly).
// Total pressure loss = surface equipment + drill string + bit + annulus + motor + downhole tools; it is what the
//   pumps work against, so it is compared with the pump (standpipe) pressure of 9.0.
// Bit: ΔP = ρ Q² / (12031 Cd² A²) psi (A = TFA, in²; Cd = 0.95, the nozzle coefficient: 12031 Cd² = 10858); jet velocity = 0.3208 Q / A ft/s; HHP = ΔP Q / 1714;
//   HSI = HHP / (π/4 × bit size²).
// ECD = MW + Σ annular ΔP above the depth / (0.052 × TVD). ESD = MW (no temperature or pressure correction).
// Cuttings (+ Cut): volume fraction in the annulus Ca = ROP·A_bit / (ROP·A_bit + Q) (no slip), mud with cuttings
//   = MW (1 − Ca) + ρ_cuttings Ca.
// Circulation: strokes = volume / (flow ÷ SPM), minutes = volume / flow. Surface to bit = drill string capacity;
//   bottoms up = annular volume from the bit; surface to surface = both; pits = active pit volume.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Hydraulics = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const FT = 0.3048; const IN_MM = 25.4; const GAL = 0.003785411784; const PPG = 119.826427; const PSI = 6.894757293; const HP = 0.745699872;
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const log10 = Math.log10;

  // n and K of the pipe and annulus from the dial readings (API RP 13D).
  function powerLaw(c) {
    const r = (k) => num(c[k]);
    const R600 = r('r600'); const R300 = r('r300'); const R100 = r('r100'); const R3 = r('r3');
    if (!(R600 > 0 && R300 > 0 && R600 >= R300)) return null;
    const np = 3.32 * log10(R600 / R300);
    const kp = 5.11 * R600 / 1022 ** np;
    let na; let ka; let annFrom = '100/3';
    if (R100 > 0 && R3 > 0 && R100 > R3) { na = 0.657 * log10(R100 / R3); ka = 5.11 * R100 / 170.2 ** na; } else { na = np; ka = kp; annFrom = '600/300'; }
    return { n_pipe: np, k_pipe: kp, n_ann: na, k_ann: ka, ann_from: annFrom, pv: R600 - R300, yp: R300 - (R600 - R300) };
  }

  const fTurb = (n, re) => ((log10(n) + 3.93) / 50) / re ** ((1.75 - log10(n)) / 7);
  // lam: 16 in a pipe, 24 in an annulus (API RP 13D).
  function friction(n, re, lam = 16) {
    const rl = 3470 - 1370 * n; const rt = 4270 - 1370 * n;
    if (re <= 0) return { f: 0, regime: 'none' };
    if (re < rl) return { f: lam / re, regime: 'laminar' };
    if (re > rt) return { f: fTurb(n, re), regime: 'turbulent' };
    return { f: lam / rl + (re - rl) / 800 * (fTurb(n, rt) - lam / rl), regime: 'transitional' };
  }
  const NOZZLE_CD = 0.95; // nozzle discharge coefficient
  const LOW_N = 0.2; // below it the turbulent friction factor falls far under that of water: the losses read low
  // Surface equipment cases (Cse).
  const SURFACE_CASES = { 1: 22, 2: 8, 3: 5, 4: 4 };
  const surfaceLoss = (kase, rho, pv, qGpm) => { const c = SURFACE_CASES[kase]; if (!c || !(qGpm > 0) || !(rho > 0)) return 0; return 0.00001 * c * rho * (Math.max(pv, 0.1) / rho) ** 0.14 * qGpm ** 1.86; };

  // One flow path. d: hydraulic diameter (in); geo: 'pipe' | 'ann'; v: ft/min; rho: ppg; L: ft.
  function flow(n, K, d, geo, vMin, rho, L) {
    const v = vMin / 60;
    const G = geo === 'pipe' ? ((3 * n + 1) / (4 * n)) ** n : ((2 * n + 1) / (3 * n)) ** n;
    const shear = geo === 'pipe' ? 96 : 144;
    const mu = (vv) => 100 * K * (shear * vv / d) ** (n - 1) * G;
    const re = v > 0 ? 928 * d * v * rho / mu(v) : 0;
    const fr = friction(n, re, geo === 'pipe' ? 16 : 24);
    const dp = fr.f * v * v * rho / (25.81 * d) * L;
    // Re ∝ V^(2−n): the velocity where Re reaches the end of laminar flow.
    const rc = 3470 - 1370 * n;
    const vc = (rc * 100 * K * (shear / d) ** (n - 1) * G / (928 * d * rho)) ** (1 / (2 - n));
    return { v_ftmin: vMin, re, regime: fr.regime, f: fr.f, dp_psi: dp, vc_ftmin: vc * 60, mu_cp: v > 0 ? mu(v) : null };
  }

  // TVD at an MD from survey stations [{ md_m, tvd_m }] (linear between stations, along the last inclination below).
  function tvdAt(stations, md) {
    if (!stations || !stations.length) return md;
    const s = stations;
    if (md <= s[0].md_m) return s[0].md_m > 0 ? md * s[0].tvd_m / s[0].md_m : md;
    for (let i = 1; i < s.length; i++) {
      if (md <= s[i].md_m) { const a = s[i - 1]; const b = s[i]; return a.tvd_m + (b.tvd_m - a.tvd_m) * (md - a.md_m) / (b.md_m - a.md_m || 1); }
    }
    const a = s[s.length - 2] || { md_m: 0, tvd_m: 0 }; const b = s[s.length - 1];
    const slope = b.md_m > a.md_m ? (b.tvd_m - a.tvd_m) / (b.md_m - a.md_m) : 1;
    return b.tvd_m + slope * (md - b.md_m);
  }

  // in: { hole (holevolume result), mud: { mw_kgm3, r600..r3 }, flow_m3min, spm, tfa_mm2, bit_size_mm, rop_mh,
  //   cuttings_kgm3, motor_kpa, tools_kpa, shoe_md_m, survey: [{ md_m, tvd_m }], pits_m3 }
  function calculate(i) {
    const errors = []; const warnings = [];
    const h = i.hole;
    if (!h || !h.ok) return { ok: false, reason: h ? h.reason : 'no well geometry (1.0 to 5.0)', errors, warnings };
    if (h.string_out) return { ok: false, string_out: true, reason: 'no string in the hole (5.0 BHA: pulled out of the hole)', errors, warnings };
    const mw = num(i.mud && i.mud.mw_kgm3);
    const Q = num(i.flow_m3min);
    if (mw === null || mw <= 0) return { ok: false, reason: 'no mud weight (10.0 Mud properties)', errors, warnings };
    const pl = powerLaw(i.mud || {});
    if (!pl) return { ok: false, reason: 'no 600 and 300 rpm readings (10.0 Mud properties)', errors, warnings };
    if (Q === null || Q <= 0) return { ok: false, reason: 'no flow rate (11.0 Mud pumps: SPM of the running pumps)', errors, warnings };
    if (pl.ann_from !== '100/3') warnings.push('Annulus: no 100 and 3 rpm readings, the 600/300 power law is used for the annulus too.');
    if (pl.n_pipe < LOW_N) warnings.push(`The 600 and 300 rpm readings are nearly the same (PV ${+pl.pv.toFixed(1)} cP, n ${pl.n_pipe.toFixed(2)}): the API RP 13D friction factor is then very small and the drill string loss is likely too low. Check the 600 and 300 rpm readings (10.0).`);
    const rho = mw / PPG; const qGpm = Q / GAL;
    const survey = (i.survey || []).filter((s) => num(s.md_m) !== null && num(s.tvd_m) !== null).sort((a, b) => a.md_m - b.md_m);
    if (!survey.length) warnings.push('No survey: TVD is taken as the MD (vertical well) for the ECD and ESD.');
    const bit = h.bit_depth_m; const md = h.md_m;
    // Annular sections from surface to the bit: hole intervals with the same hole and pipe, merged.
    const sections = [];
    for (const it of h.intervals) {
      if (it.from_m >= bit - 1e-6 || it.od_mm === null) continue;
      const to = Math.min(it.to_m, bit);
      const last = sections[sections.length - 1];
      const same = last && last.kind === it.kind && last.hole_mm === it.hole_mm && last.washout === it.washout && last.od_mm === it.od_mm && last.id_mm === it.id_mm && last.pipe === it.pipe && Math.abs(last.to_m - it.from_m) < 1e-6;
      if (same) last.to_m = to; else sections.push({ from_m: it.from_m, to_m: to, kind: it.kind, hole_mm: it.hole_mm, washout: it.washout, od_mm: it.od_mm, id_mm: it.id_mm, pipe: it.pipe });
    }
    // Full-gauge parts (the bit, stabilisers): the mud passes through the nozzles and blades, no annulus is worked out.
    const gauge = sections.filter((s) => s.od_mm >= s.hole_mm * Math.sqrt(s.washout) - 1e-6);
    if (gauge.some((s) => s.to_m - s.from_m > 5)) warnings.push(`${gauge.filter((s) => s.to_m - s.from_m > 5).map((s) => s.pipe || 'Pipe').join(', ')}: OD not smaller than the hole; no annular flow counted there.`);
    sections.splice(0, sections.length, ...sections.filter((s) => !gauge.includes(s)));
    if (!sections.length) return { ok: false, reason: 'no drill string in the hole (5.0 BHA of the report)', errors, warnings };
    let ds = 0; let ann = 0; let noId = 0;
    for (const s of sections) {
      const L = (s.to_m - s.from_m) / FT;
      const D2 = s.hole_mm * Math.sqrt(s.washout) / IN_MM; const D1 = s.od_mm / IN_MM; const ID = s.id_mm / IN_MM;
      s.length_m = s.to_m - s.from_m;
      const a = flow(pl.n_ann, pl.k_ann, D2 - D1, 'ann', 24.51 * qGpm / (D2 * D2 - D1 * D1), rho, L);
      s.ann = a; ann += a.dp_psi;
      if (ID > 0) { const p = flow(pl.n_pipe, pl.k_pipe, ID, 'pipe', 24.51 * qGpm / (ID * ID), rho, L); s.pipe_flow = p; ds += p.dp_psi; } else { s.pipe_flow = null; noId += s.length_m; }
    }
    if (noId > 0) warnings.push(`No inside diameter for ${noId.toFixed(1)} m of the drill string: no pressure loss counted there (5.0 BHA).`);
    // Bit.
    const tfa = num(i.tfa_mm2); const bitD = num(i.bit_size_mm);
    let bitRes = null;
    if (tfa > 0) {
      const A = tfa / IN_MM ** 2;
      const dp = rho * qGpm * qGpm / (12031 * NOZZLE_CD * NOZZLE_CD * A * A);
      const hhp = dp * qGpm / 1714;
      bitRes = { dp_psi: dp, jet_fts: 0.3208 * qGpm / A, hhp, hsi: bitD > 0 ? hhp / (Math.PI / 4 * (bitD / IN_MM) ** 2) : null };
      if (!(bitD > 0)) warnings.push('No bit size (4.0 Bit information): HSI not worked out.');
    } else warnings.push('No nozzles (4.0 Bit information): bit pressure loss, jet velocity and HHP not worked out.');
    const motor = (num(i.motor_kpa) || 0) / PSI; const tools = (num(i.tools_kpa) || 0) / PSI;
    const bitDp = bitRes ? bitRes.dp_psi : 0;
    const kase = i.surface_case === undefined || i.surface_case === null ? 4 : Number(i.surface_case);
    const surf = surfaceLoss(kase, rho, pl.pv, qGpm);
    const total = surf + ds + ann + bitDp + motor + tools;
    const pp = num(i.pump_pressure_kpa);
    const pump = pp !== null && pp > 0 ? { measured_kpa: pp, calc_kpa: total * PSI, diff_kpa: pp - total * PSI, diff_pct: total > 0 ? (pp / PSI - total) / total * 100 : null } : null;
    if (pump && pump.diff_pct !== null && Math.abs(pump.diff_pct) > 20) warnings.push(`Pump pressure (9.0) is ${Math.abs(pump.diff_pct).toFixed(0)} % ${pump.diff_pct > 0 ? 'more' : 'less'} than the total pressure loss worked out: check the flow rate (11.0: SPM, liner, stroke, efficiency), nozzles (4.0), drill string IDs (5.0), the mud check and the surface equipment case.`);
    // ECD and ESD at the shoe and at TD; annular loss down to a depth (no flow below the bit).
    const annTo = (depth) => sections.reduce((acc, s) => {
      if (!s.ann || depth <= s.from_m) return acc;
      const part = (Math.min(depth, s.to_m) - s.from_m) / (s.to_m - s.from_m);
      return acc + s.ann.dp_psi * part;
    }, 0);
    const rop = num(i.rop_mh); const rc = num(i.cuttings_kgm3) || 2600;
    let ca = 0;
    if (rop > 0 && bitD > 0) { const aBit = Math.PI / 4 * (bitD / 1000) ** 2; const qc = rop / 60 * aBit; ca = qc / (qc + Q); }
    const mwCut = mw * (1 - ca) + rc * ca;
    const at = (depth) => {
      if (depth === null || depth <= 0) return null;
      const tvd = tvdAt(survey, depth);
      const tvdFt = tvd / FT;
      const ecd = rho + annTo(depth) / (0.052 * tvdFt);
      return { md_m: depth, tvd_m: tvd, ecd_kgm3: ecd * PPG, ecd_cut_kgm3: ecd * PPG + (mwCut - mw), esd_kgm3: mw, esd_cut_kgm3: mwCut };
    };
    const shoe = num(i.shoe_md_m);
    if (shoe === null) warnings.push('No casing shoe (2.0 Cased hole): ECD at the shoe not worked out.');
    if (!(rop > 0)) warnings.push('No ROP (9.0 Drilling parameters): + Cut equals the value without cuttings.');
    // Circulation.
    const spm = num(i.spm);
    const perStk = spm > 0 ? Q / spm : null;
    const circ = (vol) => ({ volume_m3: vol, strokes: vol !== null && perStk ? vol / perStk : null, minutes: vol !== null ? vol / Q : null });
    const pits = num(i.pits_m3);
    const pipeCap = h.pipe_capacity_m3; const annVol = h.annular_m3;
    return {
      ok: true, errors, warnings,
      rheology: { ...pl, pv_cp: pl.pv, yp_pa: pl.yp * 0.4788026 },
      pump, flow_m3min: Q, spm, mw_kgm3: mw, cuttings_fraction: ca, mw_cut_kgm3: mwCut,
      sections: sections.map((s) => ({
        from_m: s.from_m, to_m: s.to_m, length_m: s.length_m, kind: s.kind, hole_mm: s.hole_mm, washout: s.washout, od_mm: s.od_mm, id_mm: s.id_mm, pipe: s.pipe,
        ann_vel_mmin: s.ann ? s.ann.v_ftmin * FT : null, crit_vel_mmin: s.ann ? s.ann.vc_ftmin * FT : null, ann_regime: s.ann ? s.ann.regime : null, ann_re: s.ann ? s.ann.re : null,
        ds_vel_mmin: s.pipe_flow ? s.pipe_flow.v_ftmin * FT : null, ds_regime: s.pipe_flow ? s.pipe_flow.regime : null,
        ds_loss_kpa: s.pipe_flow ? s.pipe_flow.dp_psi * PSI : null, ann_loss_kpa: s.ann ? s.ann.dp_psi * PSI : null,
      })),
      losses: {
        total_kpa: total * PSI, surface_kpa: surf * PSI, surface_case: kase, ds_kpa: ds * PSI, ann_kpa: ann * PSI, bit_kpa: bitRes ? bitDp * PSI : null, motor_kpa: motor * PSI, tools_kpa: tools * PSI,
        pct: total > 0 ? { surface: surf / total * 100, ds: ds / total * 100, ann: ann / total * 100, bit: bitDp / total * 100, motor: motor / total * 100, tools: tools / total * 100 } : null,
      },
      bit: bitRes ? { dp_kpa: bitRes.dp_psi * PSI, jet_ms: bitRes.jet_fts * FT, hhp_kw: bitRes.hhp * HP, hsi: bitRes.hsi, hsi_kwcm2: bitRes.hsi === null ? null : bitRes.hsi * HP / 6.4516 } : null,
      shoe: shoe !== null && shoe > 0 ? at(Math.min(shoe, md)) : null, td: at(md),
      circulation: { surf_bit: circ(pipeCap), bottoms_up: circ(annVol), surf_surf: circ(pipeCap + annVol), pits: circ(pits), per_stroke_m3: perStk },
    };
  }

  return { calculate, powerLaw, friction, flow, tvdAt, surfaceLoss, SURFACE_CASES, NOZZLE_CD };
}));
