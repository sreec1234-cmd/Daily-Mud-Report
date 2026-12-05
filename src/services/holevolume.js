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
// Fluids other than mud placed over a depth interval (3.1 Well profile: a cement plug, a spacer, a pill…) fill the hole
// over that interval (hole capacity − pipe displacement there): their volume is taken off the mud in the hole.
//   mud in the hole = hole capacity − pipe displacement − other fluids
// Cement behind casing (2.0 Cased hole, cemented): annulus between the casing OD and the hole it was run in (open hole)
// or the casing outside it (inside the previous casing), from the top of cement to the shoe.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HoleVolume = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const area = (dMm) => Math.PI / 4 * (dMm / 1000) ** 2; // m2
  const EPS = 1e-6;

  // g: { md_m, bit_depth_m, casing: [{ description, id_mm, top_md_m, shoe_md_m }], openhole: { hole_size_mm, start_md_m,
  // washout_pct }, string: [{ description, od_mm, id_mm, top_md_m, bottom_md_m }], fluids: [{ fluid, top_md_m,
  // bottom_md_m }] (other fluids in the hole) }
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
    // Other fluids over a depth interval, within the hole.
    const fluids = (g.fluids || []).map((f, i) => ({ ...f, ix: i, top: num(f.top_md_m), bottom: num(f.bottom_md_m) }))
      .filter((f) => f.top !== null && f.bottom !== null && f.bottom > f.top + EPS)
      .map((f) => ({ ...f, top: Math.max(0, Math.min(md, f.top)), bottom: Math.max(0, Math.min(md, f.bottom)), volume_m3: 0, length_m: 0 }));
    for (const f of fluids) { cuts.add(f.top); cuts.add(f.bottom); }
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
      // The first fluid interval that covers it takes the hole there (around the steel of the string, if any).
      const fl = fluids.find((x) => x.top <= mid && mid < x.bottom);
      if (fl) { fl.volume_m3 += cap - (p ? (area(p.od) - area(p.id)) * L : 0); fl.length_m += L; }
      if (p) {
        t.displacement_m3 += (area(p.od) - area(p.id)) * L;
        t.pipe_capacity_m3 += area(p.id) * L;
        t.annular_m3 += cap - area(p.od) * L;
      } else if (mid >= bit) t.below_bit_m3 += cap;
      intervals.push({ from_m: a, to_m: b, kind, hole_mm: D, washout: f, pipe: p ? p.description || null : null, od_mm: p ? p.od : null, id_mm: p ? p.id : null, fluid: fl ? fl.fluid || 'Other fluid' : null });
    }
    if (missing > EPS) return { ok: false, reason: `no hole size for ${missing.toFixed(1)} m of the hole (2.0 Cased hole and 3.0 Open hole)` };
    // Above the string top and below the bit, with no pipe: all hole capacity is mud.
    const capacity = t.cased_m3 + t.open_m3;
    const stringLen = string.reduce((a, r) => a + (r.bottom - r.top), 0);
    const noPipeAbove = capacity - t.below_bit_m3 - t.annular_m3 - t.pipe_capacity_m3 - t.displacement_m3;
    const other = fluids.reduce((a, x) => a + x.volume_m3, 0);
    return {
      ok: true, md_m: md, bit_depth_m: bit, string_length_m: stringLen, intervals,
      capacity_m3: capacity, cased_m3: t.cased_m3, open_m3: t.open_m3, washout_m3: t.open_m3 - t.open_gauge_m3,
      displacement_m3: t.displacement_m3, pipe_capacity_m3: t.pipe_capacity_m3, annular_m3: t.annular_m3 + Math.max(0, noPipeAbove),
      below_bit_m3: t.below_bit_m3, well_m3: capacity - t.displacement_m3, other_m3: other, hole_m3: capacity - t.displacement_m3 - other,
      fluids: fluids.map((x) => ({ ix: x.ix, fluid: x.fluid || 'Other fluid', kind: x.kind || null, top_md_m: x.top, bottom_md_m: x.bottom, length_m: x.length_m, volume_m3: x.volume_m3 })),
    };
  }

  // Cement behind casing. casing: [{ description, od_mm, id_mm, top_md_m, shoe_md_m, cemented, toc_md_m, hole_mm }].
  // For each cemented string, from the top of cement (blank: the top of the string) to the shoe, cut at the shoes of
  // the other strings: where a larger string covers it, the annulus is up to that string's ID (cased annulus), else up
  // to the hole the string was run in (open-hole annulus).
  //   annular volume = Σ π/4 × (D outside² − casing OD²) × L
  function cementBehindCasing(casing) {
    const all = (casing || []).map((c, i) => ({ ...c, ix: i, top: Math.max(0, num(c.top_md_m) ?? 0), shoe: num(c.shoe_md_m), od: num(c.od_mm), id: num(c.id_mm) }));
    const rows = []; const issues = [];
    for (const c of all) {
      if (!c.cemented) continue;
      const name = c.description || `Casing ${c.ix + 1}`;
      if (c.od === null || c.shoe === null) { issues.push(`${name}: no OD or shoe depth for the cement volume.`); continue; }
      const toc = num(c.toc_md_m) === null ? c.top : Math.max(c.top, num(c.toc_md_m));
      if (toc >= c.shoe - EPS) { issues.push(`${name}: the top of cement is not above the shoe.`); continue; }
      const hole = num(c.hole_mm);
      const outer = all.filter((o) => o !== c && o.od !== null && o.od > c.od + EPS && o.id !== null && o.shoe !== null);
      const cuts = new Set([toc, c.shoe]);
      for (const o of outer) { if (o.shoe > toc && o.shoe < c.shoe) cuts.add(o.shoe); if (o.top > toc && o.top < c.shoe) cuts.add(o.top); }
      const pts = [...cuts].sort((a, b) => a - b);
      let open = 0; let cased = 0; let openLen = 0; let casedLen = 0; let missing = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]; const b = pts[i]; const L = b - a; if (L <= EPS) continue;
        const mid = (a + b) / 2;
        const cov = outer.filter((o) => o.top <= mid && mid < o.shoe);
        if (cov.length) { const D = Math.min(...cov.map((o) => o.id)); cased += Math.max(0, area(D) - area(c.od)) * L; casedLen += L; }
        else if (hole !== null && hole > 0) { open += Math.max(0, area(hole) - area(c.od)) * L; openLen += L; }
        else missing += L;
      }
      if (missing > EPS) issues.push(`${name}: no hole size for the cement in ${missing.toFixed(1)} m of open hole (2.0 Cased hole, hole size).`);
      if (hole !== null && hole <= c.od) issues.push(`${name}: the hole size is not larger than the casing OD.`);
      rows.push({ ix: c.ix, description: name, od_mm: c.od, hole_mm: hole, toc_md_m: toc, shoe_md_m: c.shoe, open_m3: open, cased_m3: cased, open_length_m: openLen, cased_length_m: casedLen, volume_m3: open + cased, complete: missing <= EPS });
    }
    return { rows, issues, open_m3: rows.reduce((a, r) => a + r.open_m3, 0), cased_m3: rows.reduce((a, r) => a + r.cased_m3, 0), volume_m3: rows.reduce((a, r) => a + r.volume_m3, 0) };
  }
  return { holeVolume, cementBehindCasing };
}));
