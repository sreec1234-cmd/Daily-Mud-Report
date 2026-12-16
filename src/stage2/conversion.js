'use strict';
// Mud system conversion on a daily report (14.0 Fluid inventory → Mud conversion), for example WBM → OBM or SBM on
// the same day:
//   1. the conversion (from / to system, the new fluid of the fluid master, the time);
//   2. the opening volumes of the hole, the Active pits and the Reserve pits (start of the day, and before the
//      conversion = opening and the other lines of the day);
//   3. the old mud taken out of the hole, the Active pits or the Reserve pits: dumped or returned to storage;
//   4. the old mud left (residual) per location, reconciled with the volume before the conversion;
//   5. the new fluid put into the hole, the Active pits and the Reserve pits;
//   6. 10.0 Mud properties switched to the new system (the old system kept as the second fluid);
//   7. the whole conversion written into the DMR of the day.
// The conversion is saved with the report (report_fluid.conv_json) and booked as 14.0 lines of the group 'conv:…'
// (losses "Dumped", transfers out "Backload to mud plant", receipts "Whole mud from mud plant"), worked out again from
// the conversion every time, so the pit volumes of later reports follow.

const V33_SQL = 'ALTER TABLE report_fluid ADD COLUMN conv_json TEXT;';
const HOLE = 'hole';
const SYSTEMS = ['WBM', 'OBM', 'SBM'];
const TO_SYSTEMS = ['OBM', 'SBM', 'WBM'];
const SYS_KEYS = { active: 'active', reserve: 'reserve' };
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
const isConv = (t) => !!(t && typeof t.grp === 'string' && t.grp.startsWith('conv:'));
const ACTIONS = { dump: 'Dump', storage: 'Return to storage' };

function cleanConv(c) {
  if (!c || typeof c !== 'object') return null;
  const from = SYSTEMS.includes(c.from) ? c.from : 'WBM';
  const to = TO_SYSTEMS.includes(c.to) && c.to !== from ? c.to : (from === 'WBM' ? 'OBM' : 'WBM');
  const rows = (list, extra) => (Array.isArray(list) ? list : []).filter((r) => r && (str(r.loc) || num(r.volume_m3) !== null)).map((r) => ({ loc: str(r.loc), volume_m3: num(r.volume_m3), ...extra(r) }));
  return {
    from, to, fluid_id: num(c.fluid_id) || null, time: str(c.time), remarks: str(c.remarks),
    empty: rows(c.empty, (r) => ({ action: r.action === 'dump' ? 'dump' : 'storage' })),
    fill: rows(c.fill, () => ({})),
    mud_done: !!c.mud_done,
  };
}
function parseConv(json) { try { return json ? cleanConv(JSON.parse(json)) : null; } catch (e) { return null; } }

const sysName = (s) => (s === 'active' ? 'Active pits' : 'Reserve pits');
function locName(loc, byKey) {
  if (loc === HOLE) return 'Hole';
  if (SYS_KEYS[loc]) return sysName(loc);
  return (byKey.get(loc) || {}).name || 'Tank';
}
// Pits of a system that can take or give fluid on this report.
const sysPits = (locs, s) => locs.filter((l) => l.kind === 'pit' && l.system === s && l.status !== 'Out of service');
// Split v over items by weight (else evenly); the parts add up to v exactly.
function split(v, items, weight) {
  if (!items.length) return [];
  const w = items.map((x) => Math.max(0, weight(x) || 0));
  const tot = w.reduce((a, b) => a + b, 0);
  const parts = items.map((x, i) => (tot > 0 ? (v * w[i]) / tot : v / items.length));
  const s = parts.reduce((a, b) => a + b, 0);
  parts[parts.length - 1] += v - s;
  return items.map((x, i) => ({ key: x.key, volume_m3: parts[i] })).filter((p) => p.volume_m3 > 1e-9);
}

// The 14.0 lines of a conversion. locs: the locations of the report; before: key → volume before the conversion;
// hole: { auto, fill_loc } (a calculated hole takes the new fluid through the tanks that fill the hole).
function convLines(conv, locs, before, { auto = false, fillLoc = null, fluidLabel = null } = {}) {
  const c = cleanConv(conv);
  if (!c) return { lines: [], errors: [] };
  const byKey = new Map(locs.map((l) => [l.key, l]));
  const errors = []; const warnings = [];
  const lines = [];
  const label = `Mud conversion ${c.from} → ${c.to}`;
  const tag = (s) => `conv:${s}`;
  const emptied = new Map();
  // 3. Old mud out: per location, a system split over its pits by their volume before the conversion.
  c.empty.forEach((r, i) => {
    const n = `Mud conversion, step 3 line ${i + 1}`;
    if (!r.loc) { errors.push(`${n}: choose the hole, the Active pits, the Reserve pits or a tank.`); return; }
    if (r.volume_m3 === null || r.volume_m3 <= 0) { errors.push(`${n} (${locName(r.loc, byKey)}): enter the volume taken out.`); return; }
    let parts;
    // Build 87: no more is taken out than the location holds before the conversion (what is left of the old mud once
    // the hole fill of the day, made before it, is taken from the tanks): "empty all" typed as the opening volume
    // empties it, and the tanks are not booked below zero.
    const held = (keys) => keys.reduce((a, k) => a + Math.max(0, (before && before.get(k)) || 0), 0);
    const cap = (keys) => {
      const h = held(keys);
      if (!before || !(r.volume_m3 > h + 1e-6)) return r.volume_m3;
      warnings.push(`${n} (${locName(r.loc, byKey)}): ${(+r.volume_m3.toFixed(2))} m³ typed but only ${(+h.toFixed(2))} m³ of ${c.from} is in it before the conversion; ${(+h.toFixed(2))} m³ is taken out.`);
      return h;
    };
    if (SYS_KEYS[r.loc]) {
      const P = sysPits(locs, r.loc);
      if (!P.length) { errors.push(`${n}: no tank of the ${sysName(r.loc)} on this report.`); return; }
      parts = split(cap(P.map((l) => l.key)), P, (l) => before.get(l.key));
    } else if (r.loc === HOLE || byKey.has(r.loc)) parts = [{ key: r.loc, volume_m3: cap([r.loc]) }];
    else { errors.push(`${n}: the tank is not on this well.`); return; }
    for (const p of parts) {
      emptied.set(p.key, (emptied.get(p.key) || 0) + p.volume_m3);
      const base = { from_loc: p.key, to_loc: null, volume_m3: p.volume_m3, fluid_id: null, fluid_label: c.from, reference: 'Mud conversion', grp: tag(`e${i}`) };
      lines.push(r.action === 'dump'
        ? { ...base, tx_type: 'loss', sub_type: 'Dumped', remarks: `${label}: ${c.from} dumped` }
        : { ...base, tx_type: 'transfer_out', sub_type: 'Backload to mud plant', remarks: `${label}: ${c.from} returned to storage` });
    }
  });
  // 5. New fluid in: a system split over its pits by the volume taken out of each (else by capacity); the hole, when
  // it is calculated, through the tank(s) that fill it.
  c.fill.forEach((r, i) => {
    const n = `Mud conversion, step 5 line ${i + 1}`;
    if (!r.loc) { errors.push(`${n}: choose the hole, the Active pits, the Reserve pits or a tank.`); return; }
    if (r.volume_m3 === null || r.volume_m3 <= 0) { errors.push(`${n} (${locName(r.loc, byKey)}): enter the volume of ${c.to}.`); return; }
    let parts; let via = null;
    if (SYS_KEYS[r.loc]) {
      const P = sysPits(locs, r.loc);
      if (!P.length) { errors.push(`${n}: no tank of the ${sysName(r.loc)} on this report.`); return; }
      const out = P.reduce((a, l) => a + (emptied.get(l.key) || 0), 0);
      const cap = P.reduce((a, l) => a + (l.capacity_m3 || 0), 0);
      parts = split(r.volume_m3, P, (l) => (out > 0 ? emptied.get(l.key) : cap > 0 ? l.capacity_m3 : 1));
    } else if (r.loc === HOLE) {
      if (auto) {
        // The hole volume is calculated: the new fluid goes into the tank(s) that fill the hole and the hole fill of
        // the day moves it into the hole.
        const sys = fillLoc === 'sys:active' ? 'active' : fillLoc === 'sys:reserve' ? 'reserve' : null;
        const P = sys ? sysPits(locs, sys) : fillLoc && byKey.has(fillLoc) ? [byKey.get(fillLoc)] : sysPits(locs, 'active').slice(0, 1);
        if (!P.length) { errors.push(`${n}: no tank fills the hole on this report.`); return; }
        parts = split(r.volume_m3, P, (l) => before.get(l.key)); via = P.map((l) => l.name).join(', ');
      } else parts = [{ key: HOLE, volume_m3: r.volume_m3 }];
    } else if (byKey.has(r.loc)) parts = [{ key: r.loc, volume_m3: r.volume_m3 }];
    else { errors.push(`${n}: the tank is not on this well.`); return; }
    for (const p of parts) {
      lines.push({ tx_type: 'receipt', sub_type: 'Whole mud from mud plant', from_loc: null, to_loc: p.key, volume_m3: p.volume_m3, fluid_id: c.fluid_id, fluid_label: fluidLabel || c.to,
        reference: 'Mud conversion', remarks: `${label}: ${c.to} ${r.loc === HOLE ? `for the hole${via ? ` (through ${via})` : ''}` : 'received'}`, grp: tag(`f${i}${r.loc === HOLE ? 'h' : ''}`) });
    }
  });
  return { lines, errors, warnings };
}

// Steps 2 to 5 per location, from the report worked out with the conversion (res) and without it (before).
function convSummary(conv, locs, before, res, lines, md) {
  const c = cleanConv(conv);
  if (!c) return null;
  const by = new Map(); const get = (k) => { if (!by.has(k)) by.set(k, { dumped_m3: 0, stored_m3: 0, new_m3: 0 }); return by.get(k); };
  let holeNew = 0;
  for (const t of lines) {
    if (t.tx_type === 'loss') get(t.from_loc).dumped_m3 += t.volume_m3;
    else if (t.tx_type === 'transfer_out') get(t.from_loc).stored_m3 += t.volume_m3;
    else if (t.tx_type === 'receipt') { if (/h$/.test(t.grp) && t.to_loc !== HOLE) holeNew += t.volume_m3; else get(t.to_loc).new_m3 += t.volume_m3; }
  }
  const after = new Map((res.locations || []).map((l) => [l.key, l.closing_m3]));
  const rows = locs.map((l) => {
    const g = by.get(l.key) || { dumped_m3: 0, stored_m3: 0, new_m3: 0 };
    const b = before.get(l.key) || 0;
    const residual = b - g.dumped_m3 - g.stored_m3; const nw = l.kind === HOLE ? g.new_m3 + holeNew : g.new_m3;
    const af = after.has(l.key) ? after.get(l.key) : null;
    // Build 87: what the other lines put in after the conversion (more of the new fluid received later in the day):
    // closing = remaining + new + after the conversion.
    const later = af === null ? 0 : af - residual - nw;
    return { key: l.key, name: l.name, kind: l.kind, system: l.kind === HOLE ? HOLE : l.system, opening_m3: l.opening_m3 || 0, before_m3: b, dumped_m3: g.dumped_m3, stored_m3: g.stored_m3,
      residual_m3: residual, new_m3: nw, later_m3: Math.abs(later) > 1e-9 ? later : 0, after_m3: af };
  });
  const sum = (list, k) => list.reduce((a, r) => a + (r[k] || 0), 0);
  const group = (s) => { const R = rows.filter((r) => r.system === s); return { system: s, opening_m3: sum(R, 'opening_m3'), before_m3: sum(R, 'before_m3'), dumped_m3: sum(R, 'dumped_m3'), stored_m3: sum(R, 'stored_m3'), residual_m3: sum(R, 'residual_m3'), new_m3: sum(R, 'new_m3'), later_m3: sum(R, 'later_m3'), after_m3: sum(R, 'after_m3') }; };
  const systems = { hole: group(HOLE), active: group('active'), reserve: group('reserve') };
  const totals = ['opening_m3', 'before_m3', 'dumped_m3', 'stored_m3', 'residual_m3', 'new_m3', 'later_m3', 'after_m3'].reduce((a, k) => ({ ...a, [k]: sum(rows, k) }), {});
  const errors = []; const warnings = [];
  for (const r of rows) {
    if (r.dumped_m3 + r.stored_m3 > 1e-6 && r.residual_m3 < -1e-3) errors.push(`Mud conversion: ${(r.dumped_m3 + r.stored_m3).toFixed(2)} m³ of ${c.from} taken out of ${r.name} is more than the ${r.before_m3.toFixed(2)} m³ in it before the conversion.`);
  }
  const left = rows.filter((r) => r.residual_m3 > 1e-3);
  if (left.length && (c.empty.length || c.fill.length)) warnings.push(`Mud conversion: ${left.reduce((a, r) => a + r.residual_m3, 0).toFixed(2)} m³ of ${c.from} is left (${left.map((r) => r.name).join(', ')}); it mixes with the ${c.to}.`);
  const mudOn = md && md.fluid_type ? md.fluid_type : null;
  if ((c.empty.length || c.fill.length) && mudOn && mudOn !== c.to) warnings.push(`Mud conversion: 10.0 Mud properties are still for ${mudOn}; switch them to ${c.to} (step 6).`);
  return { ...c, rows, systems, totals, errors, warnings, mud_on: mudOn, steps: { 1: true, 2: true, 3: c.empty.length > 0, 4: c.empty.length > 0 && !errors.length, 5: c.fill.length > 0, 6: mudOn === c.to, 7: c.empty.length > 0 || c.fill.length > 0 } };
}

// The conversion as text, for the DMR comments: vol(m3) → "123.4 bbl".
function convText(s, vol) {
  if (!s || !(s.empty.length || s.fill.length)) return '';
  const S = s.systems;
  const part = (g, k) => vol(g[k]);
  const L = [`MUD SYSTEM CONVERSION ${s.from} → ${s.to}${s.time ? ` at ${s.time}` : ''}${s.fluid_label ? ` (${s.fluid_label})` : ''}`];
  L.push(`- Opening ${s.from}: hole ${part(S.hole, 'opening_m3')}, active pits ${part(S.active, 'opening_m3')}, reserve pits ${part(S.reserve, 'opening_m3')}; before the conversion ${vol(s.totals.before_m3)}.`);
  const out = [];
  for (const [k, n] of [['hole', 'hole'], ['active', 'active pits'], ['reserve', 'reserve pits']]) {
    const g = S[k]; const x = [];
    if (g.dumped_m3 > 1e-6) x.push(`${vol(g.dumped_m3)} dumped`);
    if (g.stored_m3 > 1e-6) x.push(`${vol(g.stored_m3)} returned to storage`);
    if (x.length) out.push(`${n} ${x.join(' and ')}`);
  }
  if (out.length) L.push(`- ${s.from} emptied: ${out.join('; ')} (total dumped ${vol(s.totals.dumped_m3)}, returned to storage ${vol(s.totals.stored_m3)}).`);
  L.push(`- ${s.from} remaining: ${vol(Math.max(0, s.totals.residual_m3))} (hole ${vol(Math.max(0, S.hole.residual_m3))}, active ${vol(Math.max(0, S.active.residual_m3))}, reserve ${vol(Math.max(0, S.reserve.residual_m3))}).`);
  const ins = [['hole', 'hole'], ['active', 'active pits'], ['reserve', 'reserve pits']].filter(([k]) => S[k].new_m3 > 1e-6).map(([k, n]) => `${n} ${vol(S[k].new_m3)}`);
  if (ins.length) L.push(`- New ${s.to} introduced: ${ins.join(', ')} (total ${vol(s.totals.new_m3)}).`);
  L.push(`- Mud properties: ${s.mud_on === s.to ? `${s.to} system active${s.mud_on ? '' : ''}` : `still ${s.mud_on || s.from}`}.`);
  if (s.remarks) L.push(`- ${s.remarks}`);
  return L.join('\n');
}

module.exports = { V33_SQL, HOLE, SYSTEMS, TO_SYSTEMS, ACTIONS, isConv, cleanConv, parseConv, convLines, convSummary, convText, split };
