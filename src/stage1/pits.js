'use strict';
// Mud pit configuration: geometry, theoretical vs manufacturer capacity, system totals.
const { num } = require('./core');
const { pitCapacity } = require('../services/calc');
const eq = require('./equipment');

const SHAPES = ['Square', 'Rectangular', 'Horizontal Cylindrical', 'Vertical Cylindrical'];
const PIT_TYPES = ['Active', 'Reserve', 'Suction', 'Intermediate', 'Settling', 'Sand trap', 'Degasser', 'Desander', 'Desilter', 'Pill', 'Slug', 'Trip tank', 'Mixing', 'Storage', 'Premix'];
// Role of the pit in the mud system: Active (circulated), Reserve (mud kept aside) or Storage (base oil, water, brine
// and other fluids kept on location). On daily reports Storage pits are listed with the Reserve pits.
const ROLES = ['Active', 'Reserve', 'Storage'];
// Role of a pit saved without one: the rule daily reports used before roles existed (Active and Suction pits are in
// the active system). The screen suggests a role from the pit type and always sends it.
const roleOfType = (t) => (['Active', 'Suction'].includes(t) ? 'Active' : t === 'Storage' ? 'Storage' : 'Reserve');
const V23_SQL = `
ALTER TABLE mud_pits ADD COLUMN role TEXT;
UPDATE mud_pits SET role = CASE WHEN pit_type IN ('Active','Suction') THEN 'Active' WHEN pit_type = 'Storage' THEN 'Storage' ELSE 'Reserve' END;
`;
const STATUSES = ['Active', 'Standby', 'Out of service'];
const COLS = ['pit_code', 'name', 'pit_type', 'shape', 'length_m', 'width_m', 'height_m', 'diameter_m', 'orientation', 'calc_capacity_m3',
  'rated_capacity_m3', 'working_capacity_m3', 'dead_volume_m3', 'initial_volume_m3', 'display_unit', 'status', 'fluid_type_id', 'color', 'role'];
const HEX = /^#[0-9a-f]{6}$/i;

function prepare(p) {
  if (!SHAPES.includes(p.shape)) throw new Error(`Pit shape must be one of ${SHAPES.join(', ')}.`);
  const r = { ...p, status: p.status || 'Active' };
  r.role = p.role || roleOfType(p.pit_type);
  if (!ROLES.includes(r.role)) throw new Error(`Pit role must be one of ${ROLES.join(', ')}.`);
  r.fluid_type_id = num(p.fluid_type_id);
  // A pit's own colour is optional; without one it takes the colour of its fluid type.
  r.color = p.color && String(p.color).trim() ? String(p.color).trim() : null;
  if (r.color && !HEX.test(r.color)) throw new Error('Pit colour must be a colour code such as #5c3a1e.');
  for (const k of ['length_m', 'width_m', 'height_m', 'diameter_m', 'rated_capacity_m3', 'working_capacity_m3', 'dead_volume_m3', 'initial_volume_m3']) {
    r[k] = num(p[k]);
    if (r[k] !== null && r[k] < 0) throw new Error(`${k.replace(/_m3?$/, '').replace(/_/g, ' ')} cannot be negative.`);
  }
  // Only the dimensions that belong to the shape are kept.
  if (r.shape === 'Square') { if (r.length_m !== null && r.width_m !== null && Math.abs(r.length_m - r.width_m) > 1e-6) throw new Error('A square pit needs equal length and width.'); r.diameter_m = null; r.orientation = null; }
  if (r.shape === 'Rectangular') { r.diameter_m = null; r.orientation = null; }
  if (r.shape === 'Vertical Cylindrical') { r.length_m = null; r.width_m = null; r.orientation = 'Vertical'; }
  if (r.shape === 'Horizontal Cylindrical') { r.width_m = null; r.height_m = null; r.orientation = r.orientation || 'Horizontal'; }
  r.calc_capacity_m3 = pitCapacity(r);
  const cap = r.rated_capacity_m3 ?? r.calc_capacity_m3;
  if (cap !== null && r.working_capacity_m3 !== null && r.working_capacity_m3 > cap + 1e-9) throw new Error(`${r.name}: working capacity is larger than the pit capacity.`);
  if (r.dead_volume_m3 !== null && r.working_capacity_m3 !== null && r.dead_volume_m3 > r.working_capacity_m3 + 1e-9) throw new Error(`${r.name}: dead volume is larger than the working capacity.`);
  if (cap !== null && r.initial_volume_m3 !== null && r.initial_volume_m3 > cap + 1e-9) throw new Error(`${r.name}: initial volume is larger than the pit capacity.`);
  return r;
}

const methods = {
  listFluidTypes({ all = false } = {}) {
    return this._all(`SELECT id, name, code, color, sort, builtin, active, row_version FROM fluid_types ${all ? '' : 'WHERE active = 1'} ORDER BY sort, name`);
  },
  // Colour (and name) of each pit fluid type. Changing a colour recolours every pit of that fluid.
  saveFluidType(f) {
    const name = String(f.name || '').trim();
    if (!name) throw new Error('Fluid type name is required.');
    const color = String(f.color || '').trim();
    if (!HEX.test(color)) throw new Error('Colour must be a colour code such as #5c3a1e.');
    return this._tx(() => {
      const clash = this._get('SELECT id FROM fluid_types WHERE name = ? AND id IS NOT ?', [name, f.id || null]);
      if (clash) throw new Error(`Fluid type ${name} already exists.`);
      let id = f.id;
      if (id) {
        const before = this._get('SELECT * FROM fluid_types WHERE id = ?', [id]);
        if (!before) throw new Error('Fluid type not found.');
        this._run("UPDATE fluid_types SET name = ?, code = ?, color = ?, active = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?",
          [name, String(f.code || '').trim() || null, color, f.active === false || f.active === 0 ? 0 : 1, this._user(), id]);
        this._audit({ module: 'pits', action: 'update', entity: 'fluid_types', entity_id: id, details: { name, color: { from: before.color, to: color } } });
      } else {
        const sort = (this._scalar('SELECT MAX(sort) FROM fluid_types') ?? -1) + 1;
        id = this._run('INSERT INTO fluid_types(name, code, color, sort, created_by, updated_by) VALUES (?,?,?,?,?,?)', [name, String(f.code || '').trim() || null, color, sort, this._user(), this._user()]);
        this._audit({ module: 'pits', action: 'create', entity: 'fluid_types', entity_id: id, details: { name, color } });
      }
      return id;
    });
  },
  listPits(wellId) {
    const types = this.listFluidTypes({ all: true });
    const byId = new Map(types.map((t) => [t.id, t]));
    const pits = this._all('SELECT * FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL ORDER BY sort, id', [wellId]).map((p) => {
      const ft = byId.get(p.fluid_type_id) || null;
      return {
        ...p, role: p.role || roleOfType(p.pit_type), capacity_m3: p.rated_capacity_m3 ?? p.calc_capacity_m3, capacity_basis: p.rated_capacity_m3 !== null ? 'manufacturer' : 'calculated',
        fluid_type: ft ? ft.name : null, fluid_code: ft ? ft.code : null, display_color: p.color || (ft ? ft.color : null),
      };
    });
    const sum = (k, f = () => true) => pits.filter(f).reduce((a, p) => a + (Number(p[k]) || 0), 0);
    const inUse = (p) => p.status !== 'Out of service';
    return {
      pits,
      totals: {
        pits: pits.length,
        system_capacity_m3: sum('capacity_m3', inUse),
        calc_capacity_m3: sum('calc_capacity_m3', inUse),
        working_capacity_m3: sum('working_capacity_m3', inUse),
        dead_volume_m3: sum('dead_volume_m3', inUse),
        initial_volume_m3: sum('initial_volume_m3', inUse),
        // Room left to receive mud: working capacity not yet filled.
        available_volume_m3: sum('working_capacity_m3', inUse) - sum('initial_volume_m3', inUse),
        // Mud that can actually be pumped: initial volume above the dead volume.
        usable_volume_m3: pits.filter(inUse).reduce((a, p) => a + Math.max(0, (Number(p.initial_volume_m3) || 0) - (Number(p.dead_volume_m3) || 0)), 0),
        active_system_m3: sum('initial_volume_m3', (p) => inUse(p) && p.role === 'Active'),
        // Capacity of the pits in service by role.
        by_role: Object.fromEntries(ROLES.map((r) => [r, { pits: pits.filter((p) => inUse(p) && p.role === r).length, capacity_m3: sum('capacity_m3', (p) => inUse(p) && p.role === r) }])),
      },
      options: { shapes: SHAPES, types: PIT_TYPES, roles: ROLES, statuses: STATUSES, fluids: types.filter((t) => t.active) },
      fluid_types: types,
      next_code: eq.nextCode(this, 'mud_pits', 'pit_code', wellId, 'PIT'),
    };
  },
  savePit(wellId, p) {
    return this._tx(() => eq.saveRow(this, { table: 'mud_pits', module: 'pits', wellId, row: prepare(p), cols: COLS, codeCol: 'pit_code', label: 'Pit' }));
  },
  deletePit(id) { return this._tx(() => eq.softDelete(this, { table: 'mud_pits', module: 'pits', id, label: 'Pit' })); },
  reorderPits(wellId, ids) { return this._tx(() => eq.reorder(this, { table: 'mud_pits', module: 'pits', wellId, ids })); },
  previewPitCapacity(p) { return pitCapacity(p); },
  // A pit layout file (PDF, scanned PDF, Word, Excel or a picture) read into a list of pits for review; nothing is saved.
  async extractPitLayout(wellId, file) {
    this._wellOrThrow(wellId);
    if (!file || !file.bytes || !file.name) throw new Error('No file received.');
    const res = await require('../services/pitlayout').extractPitLayout(file.name, Buffer.from(file.bytes));
    const existing = this._all('SELECT id, pit_code, name FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL', [wellId]);
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    // A pit already configured with the same name is updated instead of added twice.
    for (const p of res.pits) { const m = existing.find((e) => norm(e.name) === norm(p.name)); p.match_id = m ? m.id : null; p.match_code = m ? m.pit_code : null; }
    return res;
  },
  // The reviewed pits saved in one go: new pits get the next pit IDs; a pit matched to an existing one updates its
  // name, role, type, dimensions and capacity and keeps everything else (volumes, fluid, colour, status).
  importPits(wellId, rows) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('No pits to save.');
    return this._tx(() => {
      let added = 0; let updated = 0;
      for (const [i, x] of rows.entries()) {
        const name = String(x.name || '').trim();
        if (!name) throw new Error(`Row ${i + 1}: the pit needs a name.`);
        const base = x.match_id ? this._get('SELECT * FROM mud_pits WHERE id = ? AND well_id = ? AND deleted_at IS NULL', [x.match_id, wellId]) : null;
        const row = {
          ...(base || { status: 'Active', shape: 'Rectangular' }),
          id: base ? base.id : null, row_version: base ? base.row_version : undefined,
          pit_code: base ? base.pit_code : eq.nextCode(this, 'mud_pits', 'pit_code', wellId, 'PIT'),
          name, role: x.role, pit_type: x.pit_type || (base && base.pit_type) || x.role,
          shape: x.shape || (base && base.shape) || 'Rectangular',
          length_m: num(x.length_m), width_m: num(x.width_m), height_m: num(x.height_m), diameter_m: num(x.diameter_m),
          rated_capacity_m3: num(x.rated_capacity_m3),
        };
        // A new pit can be filled to the capacity on the layout until a working capacity is set; a pit made smaller
        // keeps a working capacity no larger than its new capacity.
        if (row.rated_capacity_m3 !== null && (!base || row.working_capacity_m3 === null || row.working_capacity_m3 === undefined || row.working_capacity_m3 > row.rated_capacity_m3)) row.working_capacity_m3 = row.rated_capacity_m3;
        if (row.shape === 'Square' && row.length_m !== null && row.width_m !== null && Math.abs(row.length_m - row.width_m) > 1e-6) row.shape = 'Rectangular';
        try {
          eq.saveRow(this, { table: 'mud_pits', module: 'pits', wellId, row: prepare(row), cols: COLS, codeCol: 'pit_code', label: 'Pit' });
        } catch (err) { throw new Error(`${name}: ${err.message}`); }
        if (base) updated++; else added++;
      }
      return { added, updated };
    });
  },
};

const perms = { listFluidTypes: 'read', saveFluidType: 'edit', listPits: 'read', savePit: 'edit', deletePit: 'edit', reorderPits: 'edit', previewPitCapacity: 'read', extractPitLayout: 'edit', importPits: 'edit' };
module.exports = { methods, perms, SHAPES, ROLES, PIT_TYPES, V23_SQL, roleOfType };
