'use strict';
// Equalized tanks (14.0): two or more pits of the same system opened to each other (equalizer line) and handled as
// one tank under a name of its own, with the capacity and the volume of its pits added up. The change is kept with the
// report it was made on (report_fluid.equal_json: { add: [{ id, name, pits: [pit id] }], remove: [group id] }) and holds
// from that report on, until a later report unequalizes it; the pits then come back under their own names.
//
// While equalized, the pits stay separate in the stored lines (a line into the equalized tank is booked to its first
// pit). At the end of every report the tanks are equalized again: two sets of internal transfers, made by the
// program and stored with the report (grp "eq:<group id>"), bring the whole volume into the first pit (so it mixes)
// and then give each pit its share by capacity (the same level in every pit), so each pit holds the same mud at the
// same concentration. Unequalizing needs no move: each pit keeps its share.

const { num, str } = require('../stage1/core');

const V21_SQL = 'ALTER TABLE report_fluid ADD COLUMN equal_json TEXT;';
const EQ_PREFIX = 'eq:';
const isEq = (t) => !!(t && typeof t.grp === 'string' && t.grp.startsWith(EQ_PREFIX));

// Events of one report, cleaned: names trimmed, pits as numbers (unique), ids kept to safe characters.
function cleanEqual(o) {
  const x = o && typeof o === 'object' ? o : {};
  const id = (v) => { const s = str(v); return s && /^[\w.-]{1,40}$/.test(s) ? s : null; };
  const add = (Array.isArray(x.add) ? x.add : []).map((g) => ({
    id: id(g && g.id), name: str(g && g.name) ? String(str(g.name)).slice(0, 60) : null,
    pits: [...new Set((Array.isArray(g && g.pits) ? g.pits : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))],
  })).filter((g) => g.id);
  const remove = [...new Set((Array.isArray(x.remove) ? x.remove : []).map(id).filter(Boolean))];
  return { add, remove };
}
const parseEqual = (s) => { try { return cleanEqual(s ? JSON.parse(s) : {}); } catch (e) { return { add: [], remove: [] }; } };
const emptyEqual = (e) => !e || (!e.add.length && !e.remove.length);

// Volume transfers that equalize the pits of each group at the end of the day. locs: locations with closing_m3 and
// capacity_m3 (14.0 evaluation without these lines). Returns 14.0 transfer lines.
function equalizeLines(locs, groups) {
  const out = [];
  const byKey = new Map(locs.map((l) => [l.key, l]));
  for (const g of groups) {
    const ms = g.keys.map((k) => byKey.get(k)).filter(Boolean);
    if (ms.length < 2) continue;
    const caps = ms.map((l) => num(l.capacity_m3));
    const w = caps.every((c) => c > 0) ? caps : ms.map(() => 1);
    const W = w.reduce((a, v) => a + v, 0);
    const vol = ms.map((l) => Math.max(0, num(l.closing_m3) || 0));
    const S = vol.reduce((a, v) => a + v, 0);
    const first = ms[0].key;
    const line = (from, to, v) => ({ tx_type: 'transfer', sub_type: 'Pit to pit', from_loc: from, to_loc: to, volume_m3: v, reference: null,
      remarks: `Equalization (${g.name})`, fluid_id: null, fluid_label: null, unit_price: null, price_unit_m3: null, section_id: null, grp: `${EQ_PREFIX}${g.id}`, grp_total_m3: null, conc: null, conc_json: null });
    // Everything into the first pit (mixed), then each other pit takes its share back.
    ms.forEach((l, i) => { if (i && vol[i] > 1e-9) out.push(line(l.key, first, vol[i])); });
    ms.forEach((l, i) => { const v = S * w[i] / W; if (i && v > 1e-9) out.push(line(first, l.key, v)); });
  }
  return out;
}

const SUM_KEYS = ['opening_m3', 'closing_m3', 'initial_m3', 'whole_mud', 'base_fluid', 'water', 'built', 'product', 'weight', 'transfer_in', 'transfer_out_int', 'fill', 'loss', 'sent_out', 'adj', 'mixed'];
// The 14.0 locations as the user sees them: each equalized group as one tank (the key of its first pit, its own name,
// the volumes and capacity of its pits added up, the transfers between its pits left out).
function mergeView(locations, groups, eqTx, measured = {}) {
  const inGroup = new Map();
  for (const g of groups) g.keys.forEach((k, i) => inGroup.set(k, { g, first: i === 0 }));
  const out = [];
  for (const l of locations) {
    const m = inGroup.get(l.key);
    if (!m) { out.push(l); continue; }
    if (!m.first) continue;
    const ms = m.g.keys.map((k) => locations.find((x) => x.key === k)).filter(Boolean);
    const v = { ...l, name: m.g.name, code: ms.map((x) => x.code).filter(Boolean).join(' + '), equal_id: m.g.id, equalized: true,
      members: ms.map((x) => ({ key: x.key, id: x.id, name: x.name, code: x.code, capacity_m3: x.capacity_m3, closing_m3: x.closing_m3, opening_m3: x.opening_m3 })) };
    for (const k of SUM_KEYS) v[k] = ms.reduce((a, x) => a + (Number(x[k]) || 0), 0);
    const cap = ms.every((x) => num(x.capacity_m3) > 0) ? ms.reduce((a, x) => a + num(x.capacity_m3), 0) : null;
    v.capacity_m3 = cap;
    v.working_m3 = ms.every((x) => num(x.working_m3) > 0) ? ms.reduce((a, x) => a + num(x.working_m3), 0) : null;
    const eqV = (eqTx || []).filter((t) => t.grp === `${EQ_PREFIX}${m.g.id}`).reduce((a, t) => a + (num(t.volume_m3) || 0), 0);
    v.transfer_in -= eqV; v.transfer_out_int -= eqV;
    v.fill_pct = cap > 0 ? v.closing_m3 / cap * 100 : null;
    v.status = ms.some((x) => x.status === 'Out of service') ? 'Out of service' : l.status;
    const meas = num(measured[l.key]);
    v.measured_m3 = meas; v.diff_m3 = meas === null ? null : meas - v.closing_m3;
    out.push(v);
  }
  return out;
}

const methods = {
  // Equalized groups in force for each report of the well, in report order: [{ report_id, before, after, changes }];
  // a group: { id, name, pits: [pit id], from_report_id }. live: { reportId, equal } — this report's changes as typed.
  _equalTimeline(wellId, live = null) {
    const pits = new Set(this._all('SELECT id FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL', [wellId]).map((p) => p.id));
    const reports = this._all(`SELECT r.id, f.equal_json FROM reports r LEFT JOIN report_fluid f ON f.report_id = r.id
      WHERE r.well_id = ? ORDER BY r.report_date, r.report_no`, [wellId]);
    let cur = [];
    const out = [];
    for (const r of reports) {
      const before = cur.map((g) => ({ ...g, pits: [...g.pits] }));
      const ev = live && live.reportId === r.id ? cleanEqual(live.equal) : parseEqual(r.equal_json);
      cur = cur.filter((g) => !ev.remove.includes(g.id));
      for (const g of ev.add) {
        const ps = g.pits.filter((p) => pits.has(p));
        const taken = new Set(cur.flatMap((x) => x.pits));
        if (!g.name || ps.length < 2 || ps.some((p) => taken.has(p)) || cur.some((x) => x.id === g.id)) continue;
        cur.push({ id: g.id, name: g.name, pits: ps, from_report_id: r.id });
      }
      out.push({ report_id: r.id, before, after: cur.map((g) => ({ ...g, pits: [...g.pits] })), changes: ev });
    }
    return out;
  },
  _equalAt(report, liveEqual = undefined) {
    const tl = this._equalTimeline(report.well_id, liveEqual !== undefined ? { reportId: report.id, equal: liveEqual } : null);
    const t = tl.find((x) => x.report_id === report.id);
    return t || { before: [], after: [], changes: { add: [], remove: [] } };
  },
  // Checks of the changes typed on a report against the groups before it. locs: 14.0 locations (system after roles).
  _equalChecks(report, ev, locs) {
    const errors = []; const warnings = [];
    const E = this._equalAt(report, ev);
    const byKey = new Map(locs.map((l) => [l.key, l]));
    const before = new Set(E.before.map((g) => g.id));
    const taken = new Map();
    for (const g of E.before) if (!ev.remove.includes(g.id)) for (const p of g.pits) taken.set(p, g.name);
    for (const id of ev.remove) if (!before.has(id)) warnings.push({ section: '2.14', message: 'An equalized tank to unequalize is not equalized before this report.' });
    for (const g of ev.add) {
      const n = g.name || 'Equalized tank';
      if (!g.name) errors.push({ section: '2.14', message: 'Equalize tanks: give the equalized tank a name.' });
      const ps = g.pits.filter((p) => byKey.has(String(p)));
      if (ps.length < 2) errors.push({ section: '2.14', message: `${n}: choose at least two tanks of this well to equalize.` });
      for (const p of ps) {
        if (taken.has(p)) errors.push({ section: '2.14', message: `${n}: ${byKey.get(String(p)).name} is already in the equalized tank ${taken.get(p)}.` });
        taken.set(p, n);
      }
      const sys = new Set(ps.map((p) => byKey.get(String(p)).system));
      if (sys.size > 1) errors.push({ section: '2.14', message: `${n}: equalized tanks must all be in the same system (Active or Reserve).` });
      if (ps.some((p) => byKey.get(String(p)).status === 'Out of service')) warnings.push({ section: '2.14', message: `${n}: a tank out of service is equalized.` });
    }
    // Groups in force: all their pits in one system.
    for (const g of E.after) {
      const sys = new Set(g.pits.map((p) => (byKey.get(String(p)) || {}).system).filter(Boolean));
      if (sys.size > 1 && !ev.add.some((x) => x.id === g.id)) errors.push({ section: '2.14', message: `${g.name}: the equalized tanks are in different systems; change the status of all of them, or unequalize first.` });
    }
    return { errors, warnings, E };
  },
};

module.exports = { methods, perms: {}, V21_SQL, EQ_PREFIX, isEq, cleanEqual, parseEqual, emptyEqual, equalizeLines, mergeView };
