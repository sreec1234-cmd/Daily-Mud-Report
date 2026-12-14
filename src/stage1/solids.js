'use strict';
// Solids control equipment: up to 10 shale shakers (with screens) and the other equipment categories. A mud cleaner
// has a screen deck too: its screens are kept like a shaker's (equipment_screens, schema v9).
const { num, isBlank } = require('./core');
const eq = require('./equipment');

const MAX_SHAKERS = 10;
const CATEGORIES = ['Mud Cleaner', 'Desander', 'Desilter', 'Degasser', 'Centrifuge', 'Mud Cooler'];
const STATUSES = ['Active', 'Standby', 'Out of service'];
const SCREEN_TYPES = ['Pyramid', 'Flat', 'Hookstrip', 'Pretension', 'Composite', 'Wave'];
const SHAKER_COLS = ['shaker_code', 'name', 'manufacturer', 'model', 'screen_type', 'rated_capacity_m3min', 'status'];
const SCE_COLS = ['equip_code', 'name', 'category', 'equipment_type', 'manufacturer', 'model', 'units', 'rated_capacity_m3min', 'operating_params', 'status', 'remarks', 'number_of_screens', 'screen_type'];
const SCREENED = ['Mud Cleaner'];

// Screens as entered (rows with a mesh, API number or opening) and the number of decks; checked like a shaker's.
function screenList(s) {
  const screens = (s.screens || []).filter((x) => !isBlank(x.mesh) || !isBlank(x.api_number) || !isBlank(x.opening_um));
  if (!isBlank(s.number_of_screens) && !(Number.isInteger(Number(s.number_of_screens)) && Number(s.number_of_screens) >= 0 && Number(s.number_of_screens) <= 12)) {
    throw new Error('Number of screens must be a whole number from 0 to 12.');
  }
  if (!isBlank(s.number_of_screens) && Number(s.number_of_screens) < screens.length) throw new Error('More screens are listed than the number of screen decks.');
  return { screens, count: Math.max(screens.length, num(s.number_of_screens) || 0) };
}
const PREFIX = { 'Mud Cleaner': 'MC', Desander: 'DSN', Desilter: 'DSL', Degasser: 'DG', Centrifuge: 'CF', 'Mud Cooler': 'CL' };

const methods = {
  listSolids(wellId) {
    const shakers = this._all('SELECT * FROM shale_shakers WHERE well_id = ? AND deleted_at IS NULL ORDER BY sort, id', [wellId]);
    for (const s of shakers) {
      s.screens = this._all('SELECT * FROM shaker_screens WHERE shaker_id = ? ORDER BY position', [s.id]);
      s.number_of_screens = s.screens.length;
    }
    const equipment = this._all('SELECT * FROM solids_control_equipment WHERE well_id = ? AND deleted_at IS NULL ORDER BY category, sort, id', [wellId]);
    for (const e of equipment) e.screens = SCREENED.includes(e.category) ? this._all('SELECT * FROM equipment_screens WHERE equip_id = ? ORDER BY position', [e.id]) : [];
    const active = (x) => x.status === 'Active';
    return {
      shakers, equipment,
      summary: {
        shakers: shakers.length, shakers_active: shakers.filter(active).length, max_shakers: MAX_SHAKERS,
        shaker_capacity_m3min: shakers.filter(active).reduce((a, s) => a + (Number(s.rated_capacity_m3min) || 0), 0),
        by_category: CATEGORIES.map((c) => {
          const list = equipment.filter((e) => e.category === c);
          return { category: c, units: list.reduce((a, e) => a + (Number(e.units) || 0), 0), active: list.filter(active).length, items: list.length, capacity_m3min: list.filter(active).reduce((a, e) => a + (Number(e.rated_capacity_m3min) || 0) * (Number(e.units) || 1), 0) };
        }),
      },
      options: { categories: CATEGORIES, statuses: STATUSES, screenTypes: SCREEN_TYPES, screened: SCREENED },
      next_shaker_code: eq.nextCode(this, 'shale_shakers', 'shaker_code', wellId, 'SHK'),
    };
  },
  saveShaker(wellId, s) {
    return this._tx(() => {
      if (!s.id) {
        const n = this._scalar('SELECT COUNT(*) FROM shale_shakers WHERE well_id = ? AND deleted_at IS NULL', [wellId]);
        if (n >= MAX_SHAKERS) throw new Error(`A well can have at most ${MAX_SHAKERS} shale shakers.`);
      }
      const { screens, count } = screenList(s);
      const id = eq.saveRow(this, { table: 'shale_shakers', module: 'solids', wellId, row: { ...s, rated_capacity_m3min: num(s.rated_capacity_m3min), status: s.status || 'Active' }, cols: SHAKER_COLS, codeCol: 'shaker_code', label: 'Shaker' });
      this._run('DELETE FROM shaker_screens WHERE shaker_id = ?', [id]);
      for (let i = 0; i < count; i++) {
        const x = screens[i] || {};
        this._run('INSERT INTO shaker_screens(shaker_id, position, mesh, api_number, opening_um, screen_type) VALUES (?,?,?,?,?,?)',
          [id, i + 1, x.mesh ?? null, x.api_number ?? null, num(x.opening_um), x.screen_type || s.screen_type || null]);
      }
      return id;
    });
  },
  deleteShaker(id) { return this._tx(() => eq.softDelete(this, { table: 'shale_shakers', module: 'solids', id, label: 'Shaker' })); },
  duplicateShaker(id) {
    return this._tx(() => {
      const s = this._get('SELECT * FROM shale_shakers WHERE id = ?', [id]);
      if (!s) throw new Error('Shaker not found.');
      const screens = this._all('SELECT mesh, api_number, opening_um, screen_type FROM shaker_screens WHERE shaker_id = ? ORDER BY position', [id]);
      return this.saveShaker(s.well_id, { ...s, id: null, row_version: null, shaker_code: eq.nextCode(this, 'shale_shakers', 'shaker_code', s.well_id, 'SHK'), name: `${s.name} (copy)`, screens, number_of_screens: screens.length });
    });
  },
  saveSolidsEquipment(wellId, e) {
    if (!CATEGORIES.includes(e.category)) throw new Error(`Equipment category must be one of ${CATEGORIES.join(', ')}.`);
    const units = num(e.units) ?? 1;
    if (!(units >= 1) || !Number.isInteger(units)) throw new Error('Number of units must be a whole number of at least 1.');
    const screened = SCREENED.includes(e.category);
    const sc = screened ? screenList(e) : { screens: [], count: 0 };
    return this._tx(() => {
      const id = eq.saveRow(this, { table: 'solids_control_equipment', module: 'solids', wellId, row: { ...e, units, rated_capacity_m3min: num(e.rated_capacity_m3min), status: e.status || 'Active', number_of_screens: screened ? sc.count : null, screen_type: screened ? (e.screen_type || null) : null, equip_code: e.equip_code || eq.nextCode(this, 'solids_control_equipment', 'equip_code', wellId, PREFIX[e.category]) }, cols: SCE_COLS, codeCol: 'equip_code', label: 'Equipment' });
      this._run('DELETE FROM equipment_screens WHERE equip_id = ?', [id]);
      for (let i = 0; i < sc.count; i++) {
        const x = sc.screens[i] || {};
        this._run('INSERT INTO equipment_screens(equip_id, position, mesh, api_number, opening_um, screen_type) VALUES (?,?,?,?,?,?)',
          [id, i + 1, x.mesh ?? null, x.api_number ?? null, num(x.opening_um), x.screen_type || e.screen_type || null]);
      }
      return id;
    });
  },
  deleteSolidsEquipment(id) { return this._tx(() => eq.softDelete(this, { table: 'solids_control_equipment', module: 'solids', id, label: 'Equipment' })); },
  duplicateSolidsEquipment(id) {
    const e = this._get('SELECT * FROM solids_control_equipment WHERE id = ?', [id]);
    if (!e) throw new Error('Equipment not found.');
    const screens = this._all('SELECT mesh, api_number, opening_um, screen_type FROM equipment_screens WHERE equip_id = ? ORDER BY position', [id]);
    return this.saveSolidsEquipment(e.well_id, { ...e, id: null, row_version: null, equip_code: null, name: `${e.name} (copy)`, screens });
  },
};

const perms = {
  listSolids: 'read', saveShaker: 'edit', deleteShaker: 'edit', duplicateShaker: 'edit',
  saveSolidsEquipment: 'edit', deleteSolidsEquipment: 'edit', duplicateSolidsEquipment: 'edit',
};
module.exports = { methods, perms, MAX_SHAKERS, CATEGORIES, SCREENED };
