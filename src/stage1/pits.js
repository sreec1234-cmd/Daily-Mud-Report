'use strict';
// Mud pit configuration: geometry, theoretical vs manufacturer capacity, system totals.
const { num } = require('./core');
const { pitCapacity } = require('../services/calc');
const eq = require('./equipment');

const SHAPES = ['Square', 'Rectangular', 'Horizontal Cylindrical', 'Vertical Cylindrical'];
const PIT_TYPES = ['Active', 'Reserve', 'Suction', 'Settling', 'Sand trap', 'Pill', 'Slug', 'Trip tank', 'Mixing', 'Storage', 'Premix'];
const STATUSES = ['Active', 'Standby', 'Out of service'];
const COLS = ['pit_code', 'name', 'pit_type', 'shape', 'length_m', 'width_m', 'height_m', 'diameter_m', 'orientation', 'calc_capacity_m3',
  'rated_capacity_m3', 'working_capacity_m3', 'dead_volume_m3', 'initial_volume_m3', 'display_unit', 'status'];

function prepare(p) {
  if (!SHAPES.includes(p.shape)) throw new Error(`Pit shape must be one of ${SHAPES.join(', ')}.`);
  const r = { ...p, status: p.status || 'Active' };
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
  listPits(wellId) {
    const pits = this._all('SELECT * FROM mud_pits WHERE well_id = ? AND deleted_at IS NULL ORDER BY sort, id', [wellId]).map((p) => ({
      ...p, capacity_m3: p.rated_capacity_m3 ?? p.calc_capacity_m3, capacity_basis: p.rated_capacity_m3 !== null ? 'manufacturer' : 'calculated',
    }));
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
        active_system_m3: sum('initial_volume_m3', (p) => inUse(p) && p.pit_type === 'Active'),
      },
      options: { shapes: SHAPES, types: PIT_TYPES, statuses: STATUSES },
      next_code: eq.nextCode(this, 'mud_pits', 'pit_code', wellId, 'PIT'),
    };
  },
  savePit(wellId, p) {
    return this._tx(() => eq.saveRow(this, { table: 'mud_pits', module: 'pits', wellId, row: prepare(p), cols: COLS, codeCol: 'pit_code', label: 'Pit' }));
  },
  deletePit(id) { return this._tx(() => eq.softDelete(this, { table: 'mud_pits', module: 'pits', id, label: 'Pit' })); },
  reorderPits(wellId, ids) { return this._tx(() => eq.reorder(this, { table: 'mud_pits', module: 'pits', wellId, ids })); },
  previewPitCapacity(p) { return pitCapacity(p); },
};

const perms = { listPits: 'read', savePit: 'edit', deletePit: 'edit', reorderPits: 'edit', previewPitCapacity: 'read' };
module.exports = { methods, perms, SHAPES };
