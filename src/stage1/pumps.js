'use strict';
// Mud pump configuration: type-specific displacement, efficiencies and the active pump set.
const { num, isBlank } = require('./core');
const { pumpDisplacement, pumpPerformance, PUMP_TYPES } = require('../services/calc');
const eq = require('./equipment');

const STATUSES = ['Available', 'Under maintenance', 'Out of service'];
const COLS = ['pump_code', 'name', 'manufacturer', 'model', 'pump_type', 'spm', 'in_service', 'status'];
const SPEC_COLS = ['cylinders', 'acting', 'liner_id_mm', 'rod_diameter_mm', 'stroke_length_mm', 'max_spm', 'vol_efficiency', 'mech_efficiency',
  'max_pressure_kpa', 'max_flow_m3min', 'mfr_displacement_m3stk', 'calc_displacement_m3stk'];

function prepareSpec(p) {
  const t = PUMP_TYPES[p.pump_type];
  if (!t) throw new Error('Pump type must be Triplex, Duplex or Quintuplex.');
  const s = {
    cylinders: num(p.cylinders) || t.cylinders,
    acting: t.acting,
    liner_id_mm: num(p.liner_id_mm), rod_diameter_mm: num(p.rod_diameter_mm), stroke_length_mm: num(p.stroke_length_mm),
    max_spm: num(p.max_spm), vol_efficiency: num(p.vol_efficiency), mech_efficiency: num(p.mech_efficiency),
    max_pressure_kpa: num(p.max_pressure_kpa), max_flow_m3min: num(p.max_flow_m3min), mfr_displacement_m3stk: num(p.mfr_displacement_m3stk),
  };
  if (!(s.liner_id_mm > 0)) throw new Error('Liner ID is required.');
  if (!(s.stroke_length_mm > 0)) throw new Error('Stroke length is required.');
  if (s.acting === 'double' && !(s.rod_diameter_mm > 0) && !(s.mfr_displacement_m3stk > 0)) throw new Error('A duplex (double-acting) pump needs the piston rod diameter, or the manufacturer displacement per stroke.');
  if (s.rod_diameter_mm !== null && s.rod_diameter_mm >= s.liner_id_mm) throw new Error('Rod diameter must be smaller than the liner ID.');
  for (const k of ['vol_efficiency', 'mech_efficiency']) {
    if (s[k] === null) s[k] = k === 'vol_efficiency' ? 0.95 : 0.9;
    if (s[k] > 1) s[k] /= 100; // entered as a percentage
    if (!(s[k] > 0 && s[k] <= 1)) throw new Error('Efficiencies must be between 0 and 100 %.');
  }
  if (s.cylinders !== t.cylinders) throw new Error(`A ${p.pump_type.toLowerCase()} pump has ${t.cylinders} cylinders.`);
  s.calc_displacement_m3stk = pumpDisplacement(s);
  return s;
}

const methods = {
  listPumps(wellId) {
    const pumps = this._all(`SELECT p.*, ${SPEC_COLS.map((c) => `s.${c}`).join(', ')} FROM mud_pumps p LEFT JOIN pump_specifications s ON s.pump_id = p.id
      WHERE p.well_id = ? AND p.deleted_at IS NULL ORDER BY p.sort, p.id`, [wellId]).map((p) => ({ ...p, performance: pumpPerformance(p, p.spm) }));
    const active = pumps.filter((p) => p.in_service && p.status === 'Available');
    const sum = (list, k) => list.reduce((a, p) => a + (Number(p.performance[k]) || 0), 0);
    const maxTotal = sum(active, 'max_flow_m3min');
    const eff = sum(active, 'effective_flow_m3min');
    return {
      pumps,
      totals: {
        pumps: pumps.length, active: active.length,
        theoretical_flow_m3min: sum(active, 'theoretical_flow_m3min'),
        effective_flow_m3min: eff,
        max_available_flow_m3min: maxTotal,
        utilization: maxTotal ? eff / maxTotal : null,
        max_pressure_kpa: active.length ? Math.min(...active.map((p) => p.max_pressure_kpa ?? Infinity).filter(Number.isFinite)) : null,
      },
      options: { types: Object.keys(PUMP_TYPES), statuses: STATUSES, typeInfo: PUMP_TYPES },
      next_code: eq.nextCode(this, 'mud_pumps', 'pump_code', wellId, 'MP'),
    };
  },
  savePump(wellId, p) {
    return this._tx(() => {
      const spec = prepareSpec(p);
      const row = { ...p, in_service: p.in_service === false || p.in_service === 0 ? 0 : 1, spm: num(p.spm) };
      if (row.spm !== null && spec.max_spm !== null && row.spm > spec.max_spm) throw new Error(`Pump speed ${row.spm} SPM is above the maximum ${spec.max_spm} SPM.`);
      if (isBlank(row.status)) row.status = 'Available';
      const id = eq.saveRow(this, { table: 'mud_pumps', module: 'pumps', wellId, row, cols: COLS, codeCol: 'pump_code', label: 'Pump' });
      this._run(`INSERT INTO pump_specifications(pump_id, ${SPEC_COLS.join(',')}) VALUES (?, ${SPEC_COLS.map(() => '?').join(',')})
        ON CONFLICT(pump_id) DO UPDATE SET ${SPEC_COLS.map((c) => `${c} = excluded.${c}`).join(', ')}`, [id, ...SPEC_COLS.map((c) => spec[c])]);
      return id;
    });
  },
  deletePump(id) { return this._tx(() => eq.softDelete(this, { table: 'mud_pumps', module: 'pumps', id, label: 'Pump' })); },
  reorderPumps(wellId, ids) { return this._tx(() => eq.reorder(this, { table: 'mud_pumps', module: 'pumps', wellId, ids })); },
  // Operational configuration: which pumps run, and at what speed.
  setPumpOperation(wellId, list) {
    return this._tx(() => {
      for (const x of list) {
        const p = this._get('SELECT p.*, s.max_spm FROM mud_pumps p LEFT JOIN pump_specifications s ON s.pump_id = p.id WHERE p.id = ? AND p.well_id = ?', [x.id, wellId]);
        if (!p) throw new Error('Pump not found.');
        const spm = num(x.spm);
        if (spm !== null && p.max_spm !== null && spm > p.max_spm) throw new Error(`${p.name}: ${spm} SPM is above the maximum ${p.max_spm} SPM.`);
        this._run('UPDATE mud_pumps SET in_service = ?, spm = ?, row_version = row_version + 1, updated_by = ? WHERE id = ?', [x.in_service ? 1 : 0, spm, this._user(), x.id]);
      }
      this._audit({ well_id: wellId, module: 'pumps', action: 'operation', details: { pumps: list } });
      this._touchModule(wellId, 'pumps');
      return this.listPumps(wellId);
    });
  },
  previewPump(p) {
    const s = prepareSpec(p);
    return pumpPerformance(s, num(p.spm));
  },
};

const perms = { listPumps: 'read', savePump: 'edit', deletePump: 'edit', reorderPumps: 'edit', setPumpOperation: 'edit', previewPump: 'read' };
module.exports = { methods, perms };
