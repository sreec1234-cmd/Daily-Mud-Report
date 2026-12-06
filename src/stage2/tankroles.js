'use strict';
// Tank roles (14.0): every pit of the well is in the Active system or in Reserve. The role starts from the pit type of
// the Well configuration (Active and Suction pits are Active, every other type Reserve) and can be changed on a daily
// report, for example when a receipt goes into a tank that is to be circulated. A change is kept with the report it
// was made on (report_fluid.roles_json) and holds from that report on, until another report changes it again.
// Version 17 also adds: received volume split over several tanks (report_fluid_tx.grp / grp_total_m3), and the
// weighting and additional properties of 10.0 Mud properties.

const V17_SQL = `
ALTER TABLE report_fluid ADD COLUMN roles_json TEXT;
ALTER TABLE report_fluid_tx ADD COLUMN grp TEXT;
ALTER TABLE report_fluid_tx ADD COLUMN grp_total_m3 REAL;
ALTER TABLE report_mud ADD COLUMN weighting TEXT;
ALTER TABLE report_mud ADD COLUMN extra_json TEXT;
`;
const ACTIVE_TYPES = ['Active', 'Suction'];
const ROLES = ['active', 'reserve'];
// A pit's system before any daily change: from its role (Active, Reserve, Storage) on the Mud pit configuration;
// Storage pits are kept with Reserve on the daily report (not circulated). Older rows without a role: from the pit type.
const baseRole = (p) => {
  const role = p && typeof p === 'object' ? p.role : null;
  const type = p && typeof p === 'object' ? p.pit_type : p;
  if (role) return role === 'Active' ? 'active' : 'reserve';
  return ACTIVE_TYPES.includes(type) ? 'active' : 'reserve';
};
const parseRoles = (s) => { try { const o = s ? JSON.parse(s) : {}; return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
const cleanRoles = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => /^\d+$/.test(String(k)) && ROLES.includes(v)));

const methods = {
  // Role of every pit of the well for each report, in report order: [{ report_id, before: {key: role}, after }].
  // live: { reportId, roles } — the changes typed on screen for that report (instead of the saved ones).
  _roleTimeline(wellId, live = null) {
    const pits = this._all('SELECT id, pit_type, role FROM mud_pits WHERE well_id = ?', [wellId]);
    const cur = Object.fromEntries(pits.map((p) => [String(p.id), baseRole(p)]));
    const reports = this._all(`SELECT r.id, f.roles_json FROM reports r LEFT JOIN report_fluid f ON f.report_id = r.id
      WHERE r.well_id = ? ORDER BY r.report_date, r.report_no`, [wellId]);
    const out = [];
    for (const r of reports) {
      const before = { ...cur };
      const changes = live && live.reportId === r.id ? cleanRoles(live.roles) : parseRoles(r.roles_json);
      for (const [k, v] of Object.entries(changes)) if (k in cur) cur[k] = v;
      out.push({ report_id: r.id, before, after: { ...cur }, changes });
    }
    return { timeline: out, current: { ...cur }, base: Object.fromEntries(pits.map((p) => [String(p.id), baseRole(p)])) };
  },
  // Roles in force on a report (after its own changes), and before it.
  _rolesAt(report, liveRoles = undefined) {
    const { timeline, base } = this._roleTimeline(report.well_id, liveRoles !== undefined ? { reportId: report.id, roles: liveRoles } : null);
    const t = timeline.find((x) => x.report_id === report.id);
    return t ? { before: t.before, after: t.after } : { before: base, after: base };
  },
};

module.exports = { methods, perms: {}, V17_SQL, baseRole, cleanRoles, parseRoles, ROLES };
