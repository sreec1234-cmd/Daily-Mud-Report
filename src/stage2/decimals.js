'use strict';
// Decimals of a well (Well configuration → Decimal): how many decimals the screens, the RECAP and GENERATE DMR show for
// costs (prices, costs, values) and for volumes (bbl or m³ as the well's units). Not set: the usual decimals (cost 2,
// or 3 for KWD, BHD, OMR...; volumes as their unit).
const KINDS = { cost: 'Cost', volume: 'Volume' };
const MAX = 4;

const V26_SQL = 'ALTER TABLE wells ADD COLUMN decimals_json TEXT;';

// { cost, volume }: a whole number from 0 to 4 each, or null for the usual decimals.
function cleanDecimals(d) {
  const out = {};
  for (const k of Object.keys(KINDS)) {
    const v = d && d[k] !== undefined && d[k] !== null && d[k] !== '' ? Number(d[k]) : null;
    if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= MAX)) throw new Error(`${KINDS[k]} decimals: choose a whole number from 0 to ${MAX}.`);
    out[k] = v;
  }
  return out;
}

const methods = {
  _wellDecimals(wellId) {
    const raw = wellId ? this._scalar('SELECT decimals_json FROM wells WHERE id = ?', [wellId]) : null;
    let d = null;
    try { d = raw ? JSON.parse(raw) : null; } catch (e) { d = null; }
    try { return cleanDecimals(d); } catch (e) { return cleanDecimals(null); }
  },
  getWellDecimals(wellId) {
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    return this._wellDecimals(wellId);
  },
  saveWellDecimals(wellId, d) {
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    const clean = cleanDecimals(d);
    return this._tx(() => {
      const set = Object.values(clean).some((v) => v !== null);
      this._run('UPDATE wells SET decimals_json = ? WHERE id = ?', [set ? JSON.stringify(clean) : null, wellId]);
      this._audit({ well_id: wellId, module: 'well', action: 'save-decimals', entity: 'wells', entity_id: wellId, details: clean });
      return clean;
    });
  },
};

const perms = { getWellDecimals: 'read', saveWellDecimals: 'edit' };
module.exports = { methods, perms, V26_SQL, cleanDecimals, KINDS, MAX };
