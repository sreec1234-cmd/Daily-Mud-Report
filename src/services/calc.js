'use strict';
// Engineering calculations used by Stage 1. Pure functions, canonical SI units in and out.

const PI = Math.PI;
const D2R = PI / 180;
const isNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

// ---------- mud pits ----------
// Theoretical (geometric) capacity in m3. Dimensions in metres.
// Square / rectangular: V = L·W·H
// Vertical cylinder:    V = π/4·D²·H
// Horizontal cylinder:  V = π/4·D²·L (full), partial fill by circular segment area.
function pitCapacity(p) {
  const L = Number(p.length_m); const W = Number(p.width_m); const H = Number(p.height_m); const D = Number(p.diameter_m);
  switch (p.shape) {
    case 'Square':
    case 'Rectangular':
      return isNum(p.length_m) && isNum(p.width_m) && isNum(p.height_m) ? L * W * H : null;
    case 'Vertical Cylindrical':
      return isNum(p.diameter_m) && isNum(p.height_m) ? (PI / 4) * D * D * H : null;
    case 'Horizontal Cylindrical':
      return isNum(p.diameter_m) && isNum(p.length_m) ? (PI / 4) * D * D * L : null;
    default:
      return null;
  }
}

// Volume held at a given fluid level (m) for any pit shape.
function pitVolumeAtLevel(p, level) {
  const h = Number(level);
  if (!isNum(level) || h <= 0) return 0;
  if (p.shape === 'Horizontal Cylindrical') {
    const r = Number(p.diameter_m) / 2;
    const y = Math.min(h, 2 * r);
    const area = r * r * Math.acos((r - y) / r) - (r - y) * Math.sqrt(2 * r * y - y * y);
    return area * Number(p.length_m);
  }
  const full = pitCapacity(p);
  const height = Number(p.height_m);
  if (full === null || !height) return null;
  return full * Math.min(h, height) / height;
}

// ---------- mud pumps ----------
// Displacement per stroke (m3/stk) from geometry. Lengths in mm.
//  Single-acting (triplex, quintuplex): V = n · π/4 · D² · S
//  Double-acting duplex:                V = 2 · π/4 · S · (2·D² − d²)   (d = piston rod diameter)
const PUMP_TYPES = {
  Triplex: { cylinders: 3, acting: 'single' },
  Quintuplex: { cylinders: 5, acting: 'single' },
  Duplex: { cylinders: 2, acting: 'double' },
};

function pumpDisplacement(spec) {
  const D = Number(spec.liner_id_mm) / 1000;
  const S = Number(spec.stroke_length_mm) / 1000;
  const n = Number(spec.cylinders);
  if (!(D > 0) || !(S > 0) || !(n > 0)) return null;
  if (spec.acting === 'double') {
    if (!isNum(spec.rod_diameter_mm)) return null;
    const d = Number(spec.rod_diameter_mm) / 1000;
    if (d >= D) return null;
    return n * (PI / 4) * S * (2 * D * D - d * d);
  }
  return n * (PI / 4) * D * D * S;
}

// Flow figures for one pump at a speed. Efficiencies as fractions (0–1).
function pumpPerformance(spec, spm) {
  const calc = pumpDisplacement(spec);
  const useMfr = isNum(spec.mfr_displacement_m3stk) && Number(spec.mfr_displacement_m3stk) > 0;
  const disp = useMfr ? Number(spec.mfr_displacement_m3stk) : calc;
  const ve = isNum(spec.vol_efficiency) ? Number(spec.vol_efficiency) : 1;
  const me = isNum(spec.mech_efficiency) ? Number(spec.mech_efficiency) : 1;
  const s = isNum(spm) ? Number(spm) : null;
  const theoretical = disp !== null && s !== null ? disp * s : null; // m3/min
  const effective = theoretical !== null ? theoretical * ve : null;
  const maxFlow = isNum(spec.max_flow_m3min) ? Number(spec.max_flow_m3min)
    : disp !== null && isNum(spec.max_spm) ? disp * Number(spec.max_spm) * ve : null;
  return {
    calc_displacement_m3stk: calc,
    displacement_m3stk: disp,
    displacement_source: useMfr ? 'manufacturer' : 'calculated',
    theoretical_flow_m3min: theoretical,
    effective_flow_m3min: effective,
    overall_efficiency: ve * me,
    utilization: effective !== null && maxFlow ? effective / maxFlow : null,
    max_flow_m3min: maxFlow,
  };
}

// ---------- directional survey: minimum curvature ----------
// Stations sorted by MD; md in m, inc/azi in degrees. Returns calculated TVD, N, E, VS, DLS, build, turn.
// The first station is the tie-in: its imported TVD/N/E are used when given, otherwise it is taken
// as a straight hole from surface (TVD = MD·cos(inc), N = E = 0).
function minimumCurvature(stations, vsAzimuthDeg = null) {
  const out = [];
  let tvd = 0; let n = 0; let e = 0;
  stations.forEach((st, i) => {
    const md = Number(st.md_m); const inc = Number(st.inc_deg) * D2R; const azi = Number(st.azi_deg) * D2R;
    if (i === 0) {
      tvd = isNum(st.tvd_m) ? Number(st.tvd_m) : (Number(st.inc_deg) === 0 ? md : md * Math.cos(inc));
      n = isNum(st.northing_m) ? Number(st.northing_m) : 0;
      e = isNum(st.easting_m) ? Number(st.easting_m) : 0;
      out.push({ tvd_calc_m: tvd, northing_calc_m: n, easting_calc_m: e, dls_calc_deg30m: 0, build_calc_deg30m: 0, turn_calc_deg30m: 0 });
      return;
    }
    const p = stations[i - 1];
    const dmd = md - Number(p.md_m);
    const i1 = Number(p.inc_deg) * D2R; const a1 = Number(p.azi_deg) * D2R;
    const cosDl = Math.cos(inc - i1) - Math.sin(i1) * Math.sin(inc) * (1 - Math.cos(azi - a1));
    const dl = Math.acos(Math.min(1, Math.max(-1, cosDl)));
    const rf = dl < 1e-9 ? 1 : (2 / dl) * Math.tan(dl / 2);
    n += (dmd / 2) * (Math.sin(i1) * Math.cos(a1) + Math.sin(inc) * Math.cos(azi)) * rf;
    e += (dmd / 2) * (Math.sin(i1) * Math.sin(a1) + Math.sin(inc) * Math.sin(azi)) * rf;
    tvd += (dmd / 2) * (Math.cos(i1) + Math.cos(inc)) * rf;
    let dAzi = Number(st.azi_deg) - Number(p.azi_deg);
    if (dAzi > 180) dAzi -= 360;
    if (dAzi < -180) dAzi += 360;
    out.push({
      tvd_calc_m: tvd, northing_calc_m: n, easting_calc_m: e,
      dls_calc_deg30m: dmd > 0 ? (dl / D2R) * 30 / dmd : null,
      build_calc_deg30m: dmd > 0 ? (Number(st.inc_deg) - Number(p.inc_deg)) * 30 / dmd : null,
      turn_calc_deg30m: dmd > 0 ? dAzi * 30 / dmd : null,
    });
  });
  // Vertical section along the given azimuth, or the closure azimuth of the last station.
  const last = out[out.length - 1];
  const vsAz = isNum(vsAzimuthDeg) ? Number(vsAzimuthDeg) * D2R
    : last ? Math.atan2(last.easting_calc_m, last.northing_calc_m) : 0;
  out.forEach((r) => { r.vs_calc_m = r.northing_calc_m * Math.cos(vsAz) + r.easting_calc_m * Math.sin(vsAz); });
  return { stations: out, vs_azimuth_deg: ((vsAz / D2R) + 360) % 360 };
}

module.exports = { pitCapacity, pitVolumeAtLevel, pumpDisplacement, pumpPerformance, PUMP_TYPES, minimumCurvature };
