'use strict';
// Hole volume from the well geometry of a daily report (all lengths in m, diameters in mm, volumes in m3).
// The hole from surface to the MD is cut into intervals at every casing top and shoe, the open hole start and every
// drill string component end. In each interval the hole diameter is the smallest casing ID that covers it (strings
// nested inside each other, liners hung from their top), else the open hole size with its washout.
//   hole capacity      = Σ π/4 × D² × L                      (open hole × (1 + washout / 100))
//   pipe displacement  = Σ π/4 × (OD² − ID²) × L             (steel of the drill string; no ID = solid)
//   pipe capacity      = Σ π/4 × ID² × L                      (mud inside the string)
//   annular volume     = Σ (π/4 × D² × washout − π/4 × OD²) × L, from the string top to the bit
//   below the bit      = hole capacity from the bit to the MD
//   hole volume (mud in the hole) = hole capacity − pipe displacement = annular + pipe capacity + below the bit
// In oilfield units this is the usual D²(in) / 1029.4 bbl/ft per interval.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HoleVolume = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const area = (dMm) => Math.PI / 4 * (dMm / 1000) ** 2; // m2
  const EPS = 1e-6;

  // g: { md_m, bit_depth_m, casing: [{ description, id_mm, top_md_m, shoe_md_m }], openhole: { hole_size_mm, start_md_m,
  // washout_pct }, string: [{ description, od_mm, id_mm, top_md_m, bottom_md_m }] }
  function holeVolume(g) {
    const md = num(g.md_m);
    if (md === null || md <= 0) return { ok: false, reason: 'no MD on the report (1.0 Well information)' };
    const casing = (g.casing || []).filter((c) => num(c.id_mm) > 0 && num(c.shoe_md_m) !== null)
      .map((c) => ({ ...c, top: Math.max(0, num(c.top_md_m) ?? 0), shoe: num(c.shoe_md_m), id: num(c.id_mm) }));
    const oh = g.openhole || {};
    const ohD = num(oh.hole_size_mm);
    const wash = 1 + (num(oh.washout_pct) || 0) / 100;
    const bit = Math.min(num(g.bit_depth_m) ?? md, md);
    const string = (g.string || []).filter((r) => num(r.top_md_m) !== null && num(r.bottom_md_m) !== null && num(r.od_mm) > 0)
      .map((r) => ({ ...r, top: Math.max(0, num(r.top_md_m)), bottom: Math.min(md, num(r.bottom_md_m)), od: num(r.od_mm), id: num(r.id_mm) || 0 }))
      .filter((r) => r.bottom > r.top + EPS);
    const cuts = new Set([0, md, bit]);
    for (const c of casing) { cuts.add(Math.min(md, c.top)); cuts.add(Math.min(md, c.shoe)); }
    if (num(oh.start_md_m) !== null) cuts.add(Math.min(md, Math.max(0, num(oh.start_md_m))));
    for (const r of string) { cuts.add(r.top); cuts.add(r.bottom); }
    const pts = [...cuts].filter((x) => x >= 0 && x <= md).sort((a, b) => a - b);
    const t = { cased_m3: 0, open_m3: 0, open_gauge_m3: 0, displacement_m3: 0, pipe_capacity_m3: 0, annular_m3: 0, below_bit_m3: 0 };
    const intervals = [];
    let missing = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]; const b = pts[i]; const L = b - a;
      if (L <= EPS) continue;
      const mid = (a + b) / 2;
      const cov = casing.filter((c) => c.top <= mid && mid < c.shoe);
      let D = null; let kind = 'cased'; let f = 1;
      if (cov.length) D = Math.min(...cov.map((c) => c.id));
      else if (ohD !== null) { D = ohD; kind = 'open'; f = wash; } // below the last shoe (or no casing)
      if (D === null) { missing += L; continue; }
      const cap = area(D) * L * f;
      if (kind === 'cased') t.cased_m3 += cap; else { t.open_m3 += cap; t.open_gauge_m3 += area(D) * L; }
      const p = string.find((r) => r.top <= mid && mid < r.bottom);
      if (p) {
        t.displacement_m3 += (area(p.od) - area(p.id)) * L;
        t.pipe_capacity_m3 += area(p.id) * L;
        t.annular_m3 += cap - area(p.od) * L;
      } else if (mid >= bit) t.below_bit_m3 += cap;
      intervals.push({ from_m: a, to_m: b, kind, hole_mm: D, washout: f, pipe: p ? p.description || null : null, od_mm: p ? p.od : null, id_mm: p ? p.id : null });
    }
    if (missing > EPS) return { ok: false, reason: `no hole size for ${missing.toFixed(1)} m of the hole (2.0 Cased hole and 3.0 Open hole)` };
    // Above the string top and below the bit, with no pipe: all hole capacity is mud.
    const capacity = t.cased_m3 + t.open_m3;
    const stringLen = string.reduce((a, r) => a + (r.bottom - r.top), 0);
    const noPipeAbove = capacity - t.below_bit_m3 - t.annular_m3 - t.pipe_capacity_m3 - t.displacement_m3;
    return {
      ok: true, md_m: md, bit_depth_m: bit, string_length_m: stringLen, intervals,
      capacity_m3: capacity, cased_m3: t.cased_m3, open_m3: t.open_m3, washout_m3: t.open_m3 - t.open_gauge_m3,
      displacement_m3: t.displacement_m3, pipe_capacity_m3: t.pipe_capacity_m3, annular_m3: t.annular_m3 + Math.max(0, noPipeAbove),
      below_bit_m3: t.below_bit_m3, hole_m3: capacity - t.displacement_m3,
    };
  }
  return { holeVolume };
}));
