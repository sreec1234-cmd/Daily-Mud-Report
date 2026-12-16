'use strict';
// Product concentration in the mud: a mass balance of every product in every pit and the hole, report by report.
//
// The active system (Active and Suction pits and the hole) is circulated: it is one well-mixed pool with one
// concentration. Every other pit is a pool of its own. Each pool holds a mass of each product M (kg); volumes are
// kept per location. For one report, in this order:
//   1. Products consumed into a pit (13.0): mass from the pack size (and SG for liquids); their volume when 14.0 counts it.
//   2. The 14.0 lines in their order: whole mud received brings the product concentrations typed on the receipt (none
//      typed: no product), base fluid and water bring none (dilution); a transfer, loss, dumping or transfer out takes
//      volume × the concentration of the pool it leaves at that moment (a transfer inside the active system moves
//      volume only); a correction changes the volume and keeps the concentration.
//   3. The calculated hole: its change comes from the fill pit; it ends at its calculated volume (a change with no
//      fill pit, and the hole on the first report, keep the concentration of the active system).
// Retained concentration = closing mass ÷ closing volume of the active system (Active and Suction pits + hole).
// Daily concentration added = mass added to the active system today ÷ its closing volume (as if nothing was lost).
// Cumulative concentration added = all product mass added to date ÷ all mud volume built to date (initial pit volumes,
// whole mud, base fluid, water and product volume). Interval: the same over the reports of one hole section.
// Nothing is stored: every figure is worked out again from the saved transactions, so editing a report never counts
// anything twice.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Concentration = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const LB = 0.45359237; const BBL = 0.158987294928; const GAL = 0.003785411784;
  const KGM3_PER_PPB = LB / BBL; // 2.853010 kg/m3 per lb/bbl
  // Units: kg/m3 (canonical), lb/bbl (= ppb), g/L, mg/L (ppm by volume of mud), ppm (mg/kg of mud: needs the mud
  // weight), gal/bbl and vol% (need the product density).
  const UNITS = {
    'lb/bbl': { label: 'lb/bbl', to: (c) => c / KGM3_PER_PPB },
    ppb: { label: 'ppb', to: (c) => c / KGM3_PER_PPB },
    'kg/m3': { label: 'kg/m³', to: (c) => c },
    'g/L': { label: 'g/L', to: (c) => c },
    'mg/L': { label: 'mg/L', to: (c) => c * 1000 },
    ppm: { label: 'ppm (mg/kg)', needs: 'mud', to: (c, o) => (o.mud_kgm3 > 0 ? c / o.mud_kgm3 * 1e6 : null) },
    'gal/bbl': { label: 'gal/bbl', needs: 'density', to: (c, o) => (o.density_kgm3 > 0 ? c / o.density_kgm3 * (BBL / GAL) : null) },
    'vol%': { label: 'vol %', needs: 'density', to: (c, o) => (o.density_kgm3 > 0 ? c / o.density_kgm3 * 100 : null) },
  };
  const METHODS = {
    solid: { label: 'Solids (by mass)', unit: 'lb/bbl', needs: ['mass'] },
    liquid: { label: 'Liquid additive (by volume)', unit: 'gal/bbl', needs: ['mass', 'density'] },
    dissolved: { label: 'Dissolved chemical', unit: 'mg/L', needs: ['mass'] },
  };
  // Default method from the product: a liquid pack (drum, tote, L, gal) → liquid; salts, lime, caustic, chlorides and
  // other soluble chemicals → dissolved; everything else → solids.
  function defaultMethod(p) {
    const text = `${p.category || ''} ${p.name || ''}`.toLowerCase();
    if (/(salt|chloride|caustic|lime|soda ash|bicarb|alkalin|potassium|calcium chloride|formate|ph )/.test(text)) return 'dissolved';
    if (p.pack && p.pack.kind === 'volume') return 'liquid';
    return 'solid';
  }
  // c in kg/m3 → the unit; null when the unit needs a density that is missing.
  function convert(c, unit, o = {}) {
    if (c === null || c === undefined || !Number.isFinite(c)) return null;
    const u = UNITS[unit] || UNITS['kg/m3'];
    return u.to(c, o);
  }

  // days: [{ id, report_no, report_date, section_id, tx: fluid lines, lines: 13.0 consumption lines { seq, product_id,
  //   qty, pit_id, section_id }, include_treatment, fill_loc, hole_fill_m3, hole_m3 (calculated, else null), mud_kgm3 }]
  // ctx: { locs: [{ key, name, system: 'active' | 'reserve' | 'hole', initial_m3 }], products: Map id → { id, name,
  //   unit, mass (qty → kg or null), volume (qty → m3 or null), reason }, formulations: Map fluid id → Map product id
  //   → kg/m3 }.
  function run(days, ctx) {
    const locs = new Map(ctx.locs.map((l) => [l.key, { ...l }]));
    const V = new Map(ctx.locs.map((l) => [l.key, l.initial_m3 || 0]));
    // Mass is kept per pool: the active system (Active and Suction pits and the hole) is circulated, so it is one
    // well-mixed pool; every other pit is a pool of its own. Volumes are kept per location.
    const ACT = '__active';
    const poolOf = (k) => { const l = locs.get(k); return l && l.system !== 'reserve' ? ACT : k; };
    const M = new Map([[ACT, new Map()], ...ctx.locs.filter((l) => l.system === 'reserve').map((l) => [l.key, new Map()])]);
    const poolVol = (pool) => { let v = 0; for (const [k] of locs) if (poolOf(k) === pool) v += V.get(k); return v; };
    const sysOf = (k) => { const l = locs.get(k); return !l ? null : l.system === 'reserve' ? 'reserve' : 'active'; };
    const pids = new Set();
    const cum = { added: new Map(), built_m3: ctx.locs.filter((l) => l.system !== 'hole').reduce((a, l) => a + (l.initial_m3 || 0), 0) };
    const sec = new Map(); // section → { start_m3, built_m3, added: Map }
    const out = [];
    const madd = (map, pid, v) => { if (!v) return; map.set(pid, (map.get(pid) || 0) + v); pids.add(pid); };
    const sysTotals = (sys) => {
      let vol = 0; const mass = new Map();
      for (const [k, l] of locs) if ((l.system === 'reserve' ? 'reserve' : 'active') === sys) vol += V.get(k);
      for (const [pool, mm] of M) if ((pool === ACT) === (sys === 'active')) for (const [pid, m] of mm) mass.set(pid, (mass.get(pid) || 0) + m);
      return { vol, mass };
    };
    for (const d of days) {
      const warnings = []; const sources = [];
      // 0. Tank roles of this report (14.0): a Reserve tank put into the Active system mixes into it; an Active tank
      // put into Reserve keeps the mud of the active system at its concentration at the start of the day.
      for (const [k, role] of Object.entries(d.roles || {})) {
        const l = locs.get(k);
        if (!l || l.system === 'hole' || !['active', 'reserve'].includes(role) || l.system === role) continue;
        const pm = new Map();
        if (role === 'active') {
          const own = M.get(k) || new Map(); const act = M.get(ACT);
          for (const [pid, m] of own) { act.set(pid, (act.get(pid) || 0) + m); pm.set(pid, m); }
          M.delete(k); l.system = 'active';
        } else {
          const pv = poolVol(ACT); const act = M.get(ACT); const own = new Map();
          if (pv > 1e-12) for (const [pid, m] of act) { const mk = m * V.get(k) / pv; own.set(pid, mk); act.set(pid, m - mk); pm.set(pid, mk); }
          l.system = 'reserve'; M.set(k, own);
        }
        sources.push({ source: '14.0', report_id: d.id, report_no: d.report_no, line: null, kind: `tank role: ${role === 'active' ? 'Reserve → Active' : 'Active → Reserve'}`, volume_m3: V.get(k), location: l.name, product_masses: Object.fromEntries(pm) });
      }
      const open = { active: sysTotals('active'), reserve: sysTotals('reserve') };
      const totalOpen = new Map(); for (const s of ['active', 'reserve']) for (const [pid, m] of open[s].mass) totalOpen.set(pid, (totalOpen.get(pid) || 0) + m);
      const flows = { added: { active: new Map(), reserve: new Map() }, received: new Map(), lost: new Map(), dumped: new Map(), sent: new Map(), neutral: new Map(),
        moved: { 'active>reserve': new Map(), 'reserve>active': new Map() }, added_qty: new Map(), unplaced: new Map() };
      const secKey = (s) => String(s || d.section_id || 'none');
      const secOf = (k) => { if (!sec.has(k)) sec.set(k, { start_m3: null, built_m3: 0, added: new Map(), first: d.id, last: d.id, reports: 0 }); return sec.get(k); };
      const dsec = secOf(secKey(null));
      if (dsec.start_m3 === null) dsec.start_m3 = [...V.values()].reduce((a, v) => a + v, 0);
      dsec.last = d.id; dsec.reports += 1;
      // Mass and volume moves of one location.
      const addM = (k, pid, m) => { const mm = M.get(poolOf(k)); mm.set(pid, (mm.get(pid) || 0) + m); pids.add(pid); };
      const conc = (k) => { const pool = poolOf(k); const v = poolVol(pool); const out = new Map(); if (v > 1e-12) for (const [pid, m] of M.get(pool)) out.set(pid, Math.max(0, m) / v); return out; };
      // Fluid leaving k (to `to`, or off location as `kind`) at the concentration of k at that moment.
      const take = (k, v, to, kind) => {
        const pm = new Map();
        if (!(to && poolOf(to) === poolOf(k))) {
          for (const [pid, c] of conc(k)) { const m = c * v; pm.set(pid, m); addM(k, pid, -m); if (to) addM(to, pid, m); else madd(flows[kind], pid, m); }
          if (to && sysOf(k) !== sysOf(to)) for (const [pid, m] of pm) madd(flows.moved[`${sysOf(k)}>${sysOf(to)}`], pid, m);
        } else for (const [pid, c] of conc(k)) pm.set(pid, c * v);
        V.set(k, V.get(k) - v); if (to) V.set(to, V.get(to) + v);
        return pm;
      };
      // A volume change with no fluid of its own keeps the concentration of the location.
      const neutral = (k, target) => {
        const pool = poolOf(k); const pv = poolVol(pool); const nv = pv - V.get(k) + target;
        if (pv > 1e-12) for (const [pid, m] of M.get(pool)) { const nm = m * nv / pv; madd(flows.neutral, pid, nm - m); M.get(pool).set(pid, nm); }
        else if (nv > 1e-12 && [...M.get(pool).values()].some((m) => m > 1e-12)) warnings.push(`${locs.get(k).name}: emptied and refilled by a correction.`);
        V.set(k, target);
      };
      const holeStart = (() => { const h = [...locs.values()].find((l) => l.system === 'hole'); return h ? V.get(h.key) : 0; })();
      // 1. Products from 13.0, into their pit. Build 88: a line with no pit but a system (a mix of the Active or the
      // Reserve system with no tank chosen) goes into the tanks of that system, by what each holds (its mass only: 14.0
      // books no volume for it); a mix of the new mud on the day of a conversion goes in after the conversion.
      const addLine = (l) => {
        const p = ctx.products.get(Number(l.product_id));
        if (!p) return;
        const k = l.pit_id ? String(l.pit_id) : null;
        const mass = p.mass(l.qty); const vol = p.volume(l.qty);
        const sys = !(k && locs.has(k)) && ['active', 'reserve'].includes(l.system) ? l.system : null;
        madd(flows.added_qty, p.id, Number(l.qty) || 0);
        sources.push({ source: '13.0', report_id: d.id, report_no: d.report_no, line: l.seq, kind: `Consumption${l.sub_type ? ` (${l.sub_type})` : ''}`, product_id: p.id, qty: Number(l.qty) || 0,
          location: k && locs.has(k) ? locs.get(k).name : sys ? `${sys === 'active' ? 'Active' : 'Reserve'} system` : null, mass_kg: mass, volume_m3: vol });
        if (mass === null) { warnings.push(`${p.name}: ${p.reason || 'no mass for the quantity'} (13.0 line ${l.seq}); not counted in the concentration.`); return; }
        if (sys) {
          const tanks = [...locs.values()].filter((x) => x.system !== 'hole' && (x.system === 'reserve' ? 'reserve' : 'active') === sys);
          const w = tanks.map((x) => Math.max(0, V.get(x.key) || 0)); const W = w.reduce((a, b) => a + b, 0);
          if (!tanks.length || !(W > 1e-12)) { madd(flows.unplaced, p.id, mass); warnings.push(`${p.name}: 13.0 line ${l.seq} goes into the ${sys === 'active' ? 'Active' : 'Reserve'} system, which holds no mud; its ${mass.toFixed(1)} kg are not counted in the concentration.`); return; }
          tanks.forEach((x, i) => { if (w[i] > 0) addM(x.key, p.id, mass * w[i] / W); });
          madd(flows.added[sys], p.id, mass); madd(cum.added, p.id, mass); madd(secOf(secKey(l.section_id)).added, p.id, mass);
          return;
        }
        if (!k || !locs.has(k)) { madd(flows.unplaced, p.id, mass); warnings.push(`${p.name}: 13.0 line ${l.seq} has no pit; its ${mass.toFixed(1)} kg are not counted in the concentration.`); return; }
        addM(k, p.id, mass);
        if (d.include_treatment !== false && vol !== null) { V.set(k, V.get(k) + vol); cum.built_m3 += vol; secOf(secKey(l.section_id)).built_m3 += vol; }
        madd(flows.added[sysOf(k)], p.id, mass);
        madd(cum.added, p.id, mass);
        madd(secOf(secKey(l.section_id)).added, p.id, mass);
      };
      const convLater = (d.tx || []).some((t) => String(t.grp || '').startsWith('conv:'));
      for (const l of d.lines || []) if (!(convLater && l.after_conv)) addLine(l);
      // 2. Fluid lines from 14.0. Fluid cannot leave a tank before it is in it: what comes in first (receipts, the water
      // and base fluid of the mixes), then the transfers (a transfer out of a tank that does not hold it yet waits for the
      // transfers into that tank), then the losses and what is sent out, then the adjustments (corrections to the
      // measured volume), and last the levelling of equalized tanks (end of the day). The volumes of 14.0 do not depend on this order; the product masses carried do.
      const one = (t) => {
        const v = Number(t.volume_m3);
        if (!Number.isFinite(v) || v === 0) return;
        const base = { source: '14.0', report_id: d.id, report_no: d.report_no, line: t.seq, kind: `${t.tx_type}${t.sub_type ? ` (${t.sub_type})` : ''}`, volume_m3: v, product_masses: null };
        if (t.tx_type === 'receipt' && locs.has(t.to_loc)) {
          V.set(t.to_loc, V.get(t.to_loc) + v); cum.built_m3 += v; secOf(secKey(t.section_id)).built_m3 += v;
          // Build 83: only the concentrations typed on the receipt (14.0); whole mud received with none brings no product
          // (the formulation of the fluid master is not taken: the user gives the concentrations of the mud received).
          const typed = Array.isArray(t.conc) && t.conc.length ? new Map(t.conc.filter((x) => ctx.products.has(Number(x.product_id))).map((x) => [Number(x.product_id), Number(x.kgm3) || 0])) : null;
          const f = typed;
          const pm = new Map();
          if (f) for (const [pid, c] of f) { if (!(c > 0)) continue; addM(t.to_loc, pid, v * c); madd(flows.received, pid, v * c); madd(cum.added, pid, v * c); madd(secOf(secKey(t.section_id)).added, pid, v * c); pm.set(pid, v * c); }
          sources.push({ ...base, location: locs.get(t.to_loc).name, product_masses: Object.fromEntries(pm), note: typed ? 'product concentrations typed on the receipt' : f ? 'products of the fluid master formulation' : 'no product (dilution)' });
        } else if (t.tx_type === 'adjustment' && locs.has(t.to_loc)) {
          const sign = t.sub_type === 'Correction' ? Math.sign(v) : 1;
          neutral(t.to_loc, V.get(t.to_loc) + sign * Math.abs(v));
          sources.push({ ...base, location: locs.get(t.to_loc).name, note: 'volume correction: concentration kept' });
        } else if (t.tx_type === 'transfer' && locs.has(t.from_loc) && locs.has(t.to_loc) && t.from_loc !== t.to_loc) {
          const pm = take(t.from_loc, v, t.to_loc);
          sources.push({ ...base, location: `${locs.get(t.from_loc).name} → ${locs.get(t.to_loc).name}`, product_masses: Object.fromEntries(pm) });
        } else if ((t.tx_type === 'loss' || t.tx_type === 'transfer_out') && locs.has(t.from_loc)) {
          const kind = t.tx_type === 'transfer_out' ? 'sent' : t.sub_type === 'Dumped' ? 'dumped' : 'lost';
          const pm = take(t.from_loc, v, null, kind);
          sources.push({ ...base, location: locs.get(t.from_loc).name, product_masses: Object.fromEntries(pm) });
        }
      };
      // A mud conversion (14.0, lines 'conv:…') comes after the other lines of the day: the old mud is taken out (with
      // the products in it) before the new mud is put in, so a full conversion leaves none of the old products (Build 83).
      const isConvLine = (t) => String(t.grp || '').startsWith('conv:');
      // Build 87: the new fluid of the conversion received on other lines of the day comes after the conversion too.
      const newIds = new Set((d.tx || []).filter((t) => isConvLine(t) && t.tx_type === 'receipt' && t.fluid_id).map((t) => Number(t.fluid_id)));
      const rank = (t) => (String(t.grp || '').startsWith('eq:') ? 6 : isConvLine(t) ? (t.tx_type === 'receipt' ? 5 : 4) : t.tx_type === 'receipt' ? (newIds.has(Number(t.fluid_id)) ? 5 : 0) : t.tx_type === 'transfer' ? 1 : t.tx_type === 'adjustment' ? 3 : 2);
      const of = (r) => (d.tx || []).filter((t) => rank(t) === r);
      of(0).forEach(one);
      const pend = of(1);
      while (pend.length) {
        const i = pend.findIndex((t) => !locs.has(t.from_loc) || V.get(t.from_loc) >= Number(t.volume_m3) - 1e-9);
        one(pend.splice(Math.max(0, i), 1)[0]);
      }
      of(2).forEach(one); of(3).forEach(one);
      // 3. Hole volume calculated from the geometry: the change comes from the fill pit; the hole ends at its
      // calculated volume (an empty hole, on the first report, is full of the mud of the active pits). The part of the
      // fill that carries the new mud of a conversion into the hole (receipts 'conv:…h' into the fill tank) moves after
      // the conversion; the rest (new hole drilled, losses of the day) before it (Build 83).
      const H = [...locs.values()].find((l) => l.system === 'hole');
      const holeCalc = !!(H && d.hole_m3 !== null && d.hole_m3 !== undefined);
      const fillTot = holeCalc ? Number(d.hole_fill_m3) || 0 : 0;
      // The fill by tank (a system fill is taken from several tanks), else the one fill pit.
      const parts = !holeCalc ? [] : Array.isArray(d.fill_parts) && d.fill_parts.length ? d.fill_parts : d.fill_loc ? [{ key: d.fill_loc, volume_m3: fillTot }] : [];
      const viaConv = new Map();
      for (const t of d.tx || []) if (isConvLine(t) && t.tx_type === 'receipt' && /h$/.test(String(t.grp))) viaConv.set(String(t.to_loc), (viaConv.get(String(t.to_loc)) || 0) + (Number(t.volume_m3) || 0));
      const fillPart = (key, q) => {
        if (Math.abs(q) < 1e-12 || !locs.has(key)) return;
        const from = q > 0 ? key : H.key; const to = q > 0 ? H.key : key;
        const pm = take(from, Math.abs(q), to);
        sources.push({ source: '14.0', report_id: d.id, report_no: d.report_no, line: null, kind: 'hole fill (calculated)', volume_m3: Math.abs(q), location: `${locs.get(from).name} → ${locs.get(to).name}`, product_masses: Object.fromEntries(pm) });
      };
      const pre = parts.map((p) => { const q = Number(p.volume_m3) || 0; const c = viaConv.get(String(p.key)) || 0; return q > 0 ? Math.max(0, q - c) : q; });
      const hasConv = (d.tx || []).some(isConvLine);
      // No conversion: the levelling of equalized tanks, then the hole fill (as before Build 83).
      if (!hasConv) of(6).forEach(one);
      if (Math.abs(fillTot) > 1e-12) parts.forEach((p, i) => fillPart(p.key, pre[i]));
      of(4).forEach(one); of(5).forEach(one);
      if (convLater) for (const l of d.lines || []) if (l.after_conv) addLine(l);
      if (Math.abs(fillTot) > 1e-12) parts.forEach((p, i) => fillPart(p.key, (Number(p.volume_m3) || 0) - pre[i]));
      if (hasConv) of(6).forEach(one);
      if (holeCalc) {
        if (holeStart <= 1e-12 && d.hole_m3 > 1e-12) warnings.push('The hole is taken as full of mud at the concentration of the active system (first report with a calculated hole volume): shown as volume correction.');
        if (Math.abs(V.get(H.key) - d.hole_m3) > 1e-12) neutral(H.key, d.hole_m3);
      }
      // Negative masses (more taken out of a tank than it held: the 14.0 volume balance shows it) are set to 0, as a
      // volume correction.
      for (const [k, mm] of M) for (const [pid, m] of mm) {
        if (m < -1e-9) { madd(flows.neutral, pid, -m); mm.set(pid, 0); }
        else if (m < 0) mm.set(pid, 0);
      }
      const close = { active: sysTotals('active'), reserve: sysTotals('reserve') };
      const totalClose = new Map(); for (const s of ['active', 'reserve']) for (const [pid, m] of close[s].mass) totalClose.set(pid, (totalClose.get(pid) || 0) + m);
      const products = [...pids].map((pid) => {
        const g = (map) => map.get(pid) || 0;
        const addedAll = g(flows.added.active) + g(flows.added.reserve);
        const conc = (sys, when) => { const s = when === 'open' ? open[sys] : close[sys]; return s.vol > 1e-12 ? (s.mass.get(pid) || 0) / s.vol : null; };
        // Mass balance of the whole location: opening + added + received with mud − lost − dumped − sent out
        // + volume corrections = closing (13.0 lines without a pit stay outside).
        const balance = (totalOpen.get(pid) || 0) + addedAll + g(flows.received) - g(flows.lost) - g(flows.dumped) - g(flows.sent) + g(flows.neutral) - (totalClose.get(pid) || 0);
        return {
          product_id: pid, qty_added: g(flows.added_qty), added_kg: addedAll, added_active_kg: g(flows.added.active), added_reserve_kg: g(flows.added.reserve), received_kg: g(flows.received),
          lost_kg: g(flows.lost), dumped_kg: g(flows.dumped), sent_kg: g(flows.sent), neutral_kg: g(flows.neutral), unplaced_kg: g(flows.unplaced),
          to_reserve_kg: g(flows.moved['active>reserve']), to_active_kg: g(flows.moved['reserve>active']),
          active_open_kg: open.active.mass.get(pid) || 0, active_close_kg: close.active.mass.get(pid) || 0, reserve_open_kg: open.reserve.mass.get(pid) || 0, reserve_close_kg: close.reserve.mass.get(pid) || 0,
          retained_open_kgm3: conc('active', 'open'), retained_kgm3: conc('active', 'close'), reserve_kgm3: conc('reserve', 'close'),
          daily_added_kgm3: close.active.vol > 1e-12 ? g(flows.added.active) / close.active.vol : null,
          cum_added_kg: cum.added.get(pid) || 0, cum_added_kgm3: cum.built_m3 > 1e-12 ? (cum.added.get(pid) || 0) / cum.built_m3 : null,
          balance_kg: balance,
        };
      });
      const s = secOf(secKey(null));
      out.push({
        report_id: d.id, report_no: d.report_no, report_date: d.report_date, section_id: d.section_id, mud_kgm3: d.mud_kgm3 || null,
        active_open_m3: open.active.vol, active_m3: close.active.vol, reserve_m3: close.reserve.vol, built_cum_m3: cum.built_m3,
        products, sources, warnings,
        section: { key: secKey(null), start_m3: s.start_m3, built_m3: s.built_m3, added: Object.fromEntries(s.added), reports: s.reports },
        locations: [...locs.values()].map((l) => { const pool = poolOf(l.key); const pv = poolVol(pool); return { key: l.key, name: l.name, system: l.system, volume_m3: V.get(l.key), pool: pool === ACT ? 'active' : l.key, mass: Object.fromEntries([...M.get(pool)].map(([pid, m]) => [pid, pv > 1e-12 ? m * V.get(l.key) / pv : 0])) }; }),
      });
    }
    return out;
  }
  return { run, convert, defaultMethod, UNITS, METHODS, KGM3_PER_PPB };
}));
