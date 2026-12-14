'use strict';
// Drill string / BHA: component recognition, string depths and lengths, and the import validation rules.
// Everything here works in canonical units: diameters in mm, lengths and depths in m, weight per length in kg/m.
// Plain JS with no Node or DOM dependency, so the window can load the same file for live checks.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BHA = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  // Component types, matched on the description in this order (the first match wins).
  const TYPES = [
    ['Whipstock', /whip-?\s?stock/i],
    ['Bit', /(?<!near[\s-]?)\bbit\b(?!\s*(sub|stab))|\bpdc\b(?!\s*flex)|\btci\b|tricone|roller cone|\bcore head\b/i],
    ['Mill', /\bmills?\b|\bmilling\b|watermelon/i],
    ['UBHO sub', /\bubho\b|orient(ing|ation)? sub|mule-?\s?shoe sub/i],
    ['Under-reamer', /under-?reamer|hole opener|\breamer\b|\bur\b/i],
    ['RSS', /\brss\b|rotary[\s-]?steerable|power ?drive|autotrak|geo-?pilot|i-?cruise|\bxceed\b/i],
    ['Motor', /\bmotor\b|\bpdm\b|mud motor|positive displacement/i],
    ['MWD', /\bmwd\b|measurement while drilling|gyro/i],
    ['LWD', /\blwd\b|logging while drilling|resistivity|gamma|density|neutron|sonic|\bpwd\b/i],
    ['Stabilizer', /stab|stabili[sz]er|\bnbs\b|roller reamer/i],
    ['Jar', /\bjar\b|\bjars\b/i],
    ['Accelerator', /accelerator|intensifier/i],
    ['Shock sub', /shock (sub|tool)/i],
    ['Float sub', /float/i],
    ['Crossover', /\bx\/?o\b|\bx[\/-]?over|cross-?over/i],
    ['Non-mag drill collar', /\bnm\b.*(collar|dc)|non-?mag|monel|\bnmdc\b/i],
    ['Pony drill collar', /pony/i],
    ['Drill collar', /drill collar|\bdc\b|\bcollar\b/i],
    ['HWDP', /hwdp|heavy ?weight|\bhw\b/i],
    ['Drill pipe', /drill ?pipe|\bdp\b/i],
    ['Sub', /\bsub\b|saver|circ(ulating)? sub|filter|bit sub|bypass|\bpbl\b/i],
  ];
  const TYPE_NAMES = [...TYPES.map((t) => t[0]), 'Other'];
  const classify = (description, given) => {
    const g = String(given || '').trim();
    const hit = TYPE_NAMES.find((t) => t.toLowerCase() === g.toLowerCase());
    if (hit) return hit;
    const t = `${g} ${description || ''}`;
    const m = TYPES.find(([, re]) => re.test(t));
    return m ? m[0] : 'Other';
  };
  const PIPE = new Set(['Drill pipe']);
  const CUTTERS = new Set(['Whipstock', 'Mill']);
  const blank = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
  const num = (v) => (blank(v) ? null : Number(v));

  // Component depths from the bit up. comps are bottom-up (index 0 = bit); length_m is the whole length of the row (since
  // build 71 there is no quantity: a row of 15 joints carries the length of the 15 joints).
  // One component may be marked fill_to_surface (normally the drill pipe): its length makes the string reach surface.
  // The component marked "To surface" reaches the surface: only the components below it (toward the bit) have their own
  // length, it takes the rest up to surface, and the components listed above it are not in the hole (not counted).
  function stringDepths(comps, bitDepthM) {
    const len = (c) => num(c.length_m) || 0;
    const fill = comps.findIndex((c) => c.fill_to_surface);
    const fixed = comps.reduce((a, c, i) => a + (fill >= 0 && i >= fill ? 0 : len(c)), 0);
    const bitDepth = num(bitDepthM);
    const fillLen = fill >= 0 && bitDepth !== null ? Math.max(0, bitDepth - fixed) : null;
    let bottom = bitDepth;
    const rows = comps.map((c, i) => {
      if (fill >= 0 && i > fill) return { ...c, total_length_m: 0, bottom_md_m: bottom, top_md_m: bottom, above_surface: true };
      const total = i === fill ? fillLen : len(c);
      const r = { ...c, total_length_m: total, bottom_md_m: bottom, top_md_m: bottom !== null && total !== null ? bottom - total : null };
      bottom = r.top_md_m;
      return r;
    });
    const total = rows.reduce((a, r) => a + (r.total_length_m || 0), 0);
    // BHA = the components below the one marked "To surface"; without one, everything below the lowest drill pipe.
    const dpAt = fill >= 0 ? fill : rows.findIndex((r) => PIPE.has(r.component_type));
    const bhaRows = dpAt >= 0 ? rows.slice(0, dpAt) : rows;
    const bhaLength = bhaRows.reduce((a, r) => a + (r.total_length_m || 0), 0);
    // Weight in air = sum of weight per length × length (kg).
    const airKg = rows.reduce((a, r) => a + (num(r.weight_kgm) || 0) * (r.total_length_m || 0), 0);
    return { rows, total_length_m: total, bha_length_m: bhaLength, bha_count: bhaRows.length, fill_length_m: fillLen, fill_index: fill, below_fill_m: fill >= 0 ? fixed : null,
      above_count: fill >= 0 ? comps.length - fill - 1 : 0, air_weight_kg: airKg, top_md_m: bitDepth !== null ? bitDepth - total : null };
  }

  // Total flow area of the bit nozzles: sum of pi/4 × d², d = n/32 in (n = nozzle size in 32nds of an inch). Returns mm².
  function tfaMm2(nozzles) {
    let a = 0;
    for (const z of nozzles || []) {
      const n = num(z.size_32nd); const count = num(z.count) ?? 1;
      if (n === null || n <= 0) continue;
      const dMm = (n / 32) * 25.4;
      a += count * Math.PI / 4 * dMm * dMm;
    }
    return a;
  }

  // ---------- import validation ----------
  const tokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9/]+/g, ' ').split(' ').filter((t) => t.length > 1);
  const similarity = (a, b) => { const A = new Set(tokens(a)); const B = new Set(tokens(b)); if (!A.size || !B.size) return 0; let n = 0; for (const t of A) if (B.has(t)) n++; return n / Math.max(A.size, B.size); };
  // Best Drill String Master match: same type, OD within 1 mm, then description likeness.
  function matchMaster(c, master) {
    let best = null;
    for (const m of master || []) {
      if (m.component_type && c.component_type && m.component_type !== c.component_type) continue;
      const odOk = num(c.od_mm) !== null && num(m.od_mm) !== null ? Math.abs(num(c.od_mm) - num(m.od_mm)) <= 1 : false;
      const sim = similarity(c.description, m.description);
      const score = (odOk ? 1 : 0) + sim;
      if (score >= 1.2 || (odOk && c.component_type !== 'Other') || sim >= 0.8) { if (!best || score > best.score) best = { ...m, score, odOk }; }
    }
    return best;
  }

  // rows: file order, canonical units. Returns { order: 'bottom-up' | 'top-down', issues: [{ index, severity, type, message }], general: [...] }.
  function validate(rows, { master = [], holeSizeMm = null, units = {} } = {}) {
    const issues = []; const general = [];
    const add = (index, severity, type, message) => issues.push({ index, severity, type, message });
    const typed = rows.map((r) => ({ ...r, component_type: classify(r.description, r.component_type) }));
    const bits = typed.map((r, i) => (r.component_type === 'Bit' ? i : -1)).filter((i) => i >= 0);
    let order = 'bottom-up';
    // A milling / sidetrack run has a mill or a whipstock at the bottom instead of a bit.
    const cutter = (i) => typed[i] && CUTTERS.has(typed[i].component_type);
    if (!bits.length && cutter(0)) order = 'bottom-up';
    else if (!bits.length && typed.length > 1 && cutter(typed.length - 1)) order = 'top-down';
    else if (!bits.length) general.push({ severity: 'warning', message: 'No bit found. The bit (or the mill / whipstock of a milling run) should be the bottom component of the BHA.' });
    else if (bits.length > 1) bits.slice(1).forEach((i) => add(i, 'error', 'sequence', 'A second bit: a BHA has one bit.'));
    if (bits.length) {
      if (bits[0] === typed.length - 1 && typed.length > 1) order = 'top-down';
      else if (bits[0] !== 0) add(bits[0], 'error', 'sequence', 'The bit must be at the bottom of the string (first or last row of the tally).');
    }
    // Bottom-up view for sequence rules.
    const up = order === 'top-down' ? typed.map((r, i) => ({ r, i })).reverse() : typed.map((r, i) => ({ r, i }));
    // Sequence numbers, when the tally has them: no repeats, no gaps.
    const seqs = typed.map((r) => num(r.seq));
    if (seqs.some((s) => s !== null)) {
      const seen = new Map();
      seqs.forEach((s, i) => {
        if (s === null) { add(i, 'warning', 'sequence', 'No sequence number.'); return; }
        if (seen.has(s)) add(i, 'error', 'sequence', `Sequence number ${s} repeats row ${seen.get(s) + 1}.`); else seen.set(s, i);
      });
      const sorted = [...seen.keys()].sort((a, b) => a - b);
      for (let k = 1; k < sorted.length; k++) if (sorted[k] - sorted[k - 1] > 1) general.push({ severity: 'warning', message: `Sequence numbers jump from ${sorted[k - 1]} to ${sorted[k]}.` });
      const dir = seqs.filter((s) => s !== null);
      const asc = dir.every((s, k) => k === 0 || s > dir[k - 1]); const desc = dir.every((s, k) => k === 0 || s < dir[k - 1]);
      if (!asc && !desc) general.push({ severity: 'warning', message: 'Sequence numbers are not in order down the tally; the rows are taken in file order.' });
    }
    // Pipe above collars: drill pipe below HWDP or collars, or a motor/RSS far from the bit, is pointed out.
    const pos = (t) => up.findIndex((x) => x.r.component_type === t);
    const dp = pos('Drill pipe');
    if (dp >= 0) up.slice(dp + 1).forEach((x) => { if (['Drill collar', 'Non-mag drill collar', 'Pony drill collar', 'Motor', 'RSS', 'MWD', 'LWD'].includes(x.r.component_type)) add(x.i, 'warning', 'sequence', `${x.r.component_type} above drill pipe: check the order.`); });
    for (const t of ['Motor', 'RSS']) { const p = pos(t); if (p > 3) add(up[p].i, 'warning', 'sequence', `${t} is ${p} components above the bit: it normally sits directly above the bit or a near-bit stabiliser.`); }
    // Units: diameters that look like the other unit.
    const odVals = typed.map((r) => num(r.od_mm)).filter((v) => v !== null);
    if (odVals.length && odVals.every((v) => v < 40)) general.push({ severity: 'error', message: `Every OD is under 40 mm: the sizes look like inches read as ${units.od_mm || 'mm'}. Set the OD unit to inch on the mapping step.` });
    if (odVals.length && odVals.some((v) => v > 1300)) general.push({ severity: 'error', message: `OD over 1,300 mm: the sizes look like millimetres read as inches. Check the OD unit.` });
    const lenVals = typed.map((r) => num(r.length_m)).filter((v) => v !== null);
    if (lenVals.length > 3 && lenVals.every((v) => v < 1.5)) general.push({ severity: 'warning', message: 'Every length is under 1.5 m: check the length unit (ft or m).' });
    // Per component.
    const serials = new Map();
    typed.forEach((r, i) => {
      const od = num(r.od_mm); const id = num(r.id_mm); const L = num(r.length_m);
      if (blank(r.description)) add(i, 'error', 'missing', 'No component name.');
      if (od === null) add(i, 'error', 'dimension', 'No OD.');
      if (L === null && !r.fill_to_surface) add(i, 'error', 'dimension', 'No length.');
      if (id === null && r.component_type !== 'Bit') add(i, 'warning', 'dimension', 'No ID.');
      if (blank(r.weight_kgm) && ['Drill pipe', 'HWDP', 'Drill collar', 'Non-mag drill collar', 'Pony drill collar'].includes(r.component_type)) add(i, 'warning', 'dimension', 'No weight per length.');
      if (od !== null && id !== null && id >= od) add(i, 'error', 'dimension', 'ID is not smaller than OD.');
      if (num(r.tj_od_mm) !== null && od !== null && num(r.tj_od_mm) < od) add(i, 'warning', 'dimension', 'Tool joint OD is smaller than the body OD.');
      if (num(r.tj_id_mm) !== null && num(r.tj_od_mm) !== null && num(r.tj_id_mm) >= num(r.tj_od_mm)) add(i, 'error', 'dimension', 'Tool joint ID is not smaller than tool joint OD.');
      if (L !== null && L <= 0) add(i, 'error', 'dimension', 'Length must be more than zero.');
      if (L !== null && L > 200 && !PIPE.has(r.component_type) && r.component_type !== 'HWDP' && (num(r.quantity) || 1) === 1) add(i, 'warning', 'units', `Length ${Math.round(L)} m for one ${r.component_type.toLowerCase()}: check the length unit or the quantity.`);
      if (num(r.quantity) !== null && (num(r.quantity) <= 0 || !Number.isInteger(num(r.quantity)))) add(i, 'error', 'dimension', 'Quantity must be a whole number above zero.');
      if (holeSizeMm && od !== null && od > holeSizeMm + 0.5) add(i, 'error', 'dimension', `OD is larger than the hole size.`);
      // Duplicates: the same serial number twice, or a row repeated exactly.
      const sn = String(r.serial_no || '').trim().toUpperCase();
      if (sn) { if (serials.has(sn)) add(i, 'error', 'duplicate', `Serial number ${r.serial_no} is also on row ${serials.get(sn) + 1}.`); else serials.set(sn, i); }
      const prev = typed[i - 1];
      if (prev && !sn && !['Drill pipe', 'HWDP', 'Drill collar'].includes(r.component_type) && String(prev.description).trim() === String(r.description).trim() && prev.od_mm === r.od_mm && prev.id_mm === r.id_mm && prev.length_m === r.length_m) add(i, 'warning', 'duplicate', 'Same as the row above: a duplicate?');
      // Master database.
      const m = matchMaster(r, master);
      r._master = m;
      if (r.component_type === 'Other' && !m) add(i, 'warning', 'unrecognised', 'Unrecognised tool: not a known component type and not in the Drill String Master.');
      else if (!m && master.length) add(i, 'info', 'master', `Not in the Drill String Master (${r.component_type}).`);
      else if (m && num(m.id_mm) !== null && id !== null && Math.abs(num(m.id_mm) - id) > 1) add(i, 'warning', 'master', `ID differs from the master (${m.description}).`);
    });
    return { order, types: typed.map((r) => r.component_type), master: typed.map((r) => (r._master ? { id: r._master.id, description: r._master.description } : null)), issues, general };
  }

  return { TYPES: TYPE_NAMES, classify, stringDepths, tfaMm2, validate, matchMaster };
}));
