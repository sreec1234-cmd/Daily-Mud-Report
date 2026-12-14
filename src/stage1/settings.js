'use strict';
// Unit configuration (profiles) and currency configuration (kept separate from units).
const Units = require('../services/units');
const { isBlank, num } = require('./core');

const today = () => new Date().toISOString().slice(0, 10);

const methods = {
  // ---------- units ----------
  unitCatalog() {
    return Object.fromEntries(Object.entries(Units.QUANTITIES).map(([q, d]) => [q, { label: d.label, canonical: d.canonical, units: Object.keys(d.units) }]));
  },
  listUnitProfiles() {
    return this._all('SELECT * FROM unit_profiles ORDER BY builtin DESC, name').map((p) => ({ ...p, items: this._profileItems(p.id), wells: this._scalar('SELECT COUNT(*) FROM wells WHERE unit_profile_id = ?', [p.id]) }));
  },
  _profileItems(id) {
    const base = { ...Units.PROFILES.oilfield };
    for (const r of this._all('SELECT quantity, unit FROM unit_profile_items WHERE profile_id = ?', [id])) base[r.quantity] = r.unit;
    return base;
  },
  saveUnitProfile(p) {
    if (isBlank(p.name)) throw new Error('Profile name is required.');
    return this._tx(() => {
      if (p.id) {
        const cur = this._get('SELECT * FROM unit_profiles WHERE id = ?', [p.id]);
        if (!cur) throw new Error('Unit profile not found.');
        if (cur.builtin) throw new Error('The Oilfield and SI profiles are fixed. Make a user-defined copy to change units.');
      }
      for (const [q, u] of Object.entries(p.items || {})) {
        if (!Units.QUANTITIES[q]) throw new Error(`Unknown quantity ${q}.`);
        if (Units.resolveUnit(q, u) === null) throw new Error(`${u} is not a unit of ${Units.QUANTITIES[q].label.toLowerCase()}.`);
      }
      let id = p.id;
      if (id) this._run("UPDATE unit_profiles SET name = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?", [String(p.name).trim(), this._user(), id]);
      else id = this._run("INSERT INTO unit_profiles(name, kind, builtin, created_by, updated_by) VALUES (?, 'custom', 0, ?, ?)", [String(p.name).trim(), this._user(), this._user()]);
      this._run('DELETE FROM unit_profile_items WHERE profile_id = ?', [id]);
      for (const [q, u] of Object.entries(p.items || {})) this._run('INSERT INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [id, q, Units.resolveUnit(q, u)]);
      this._audit({ module: 'units', action: p.id ? 'update-profile' : 'create-profile', entity: 'unit_profiles', entity_id: id, details: { name: p.name, items: p.items } });
      for (const w of this._all('SELECT id FROM wells WHERE unit_profile_id = ?', [id])) this._touchModule(w.id, 'units');
      return id;
    });
  },
  deleteUnitProfile(id) {
    return this._tx(() => {
      const cur = this._get('SELECT * FROM unit_profiles WHERE id = ?', [id]);
      if (!cur || cur.builtin) throw new Error('Built-in profiles cannot be deleted.');
      const used = this._scalar('SELECT COUNT(*) FROM wells WHERE unit_profile_id = ?', [id]);
      if (used) throw new Error(`This profile is used by ${used} wells.`);
      this._run('DELETE FROM unit_profiles WHERE id = ?', [id]);
      this._audit({ module: 'units', action: 'delete-profile', entity: 'unit_profiles', entity_id: id, details: { name: cur.name } });
      return true;
    });
  },
  setWellUnitProfile(wellId, profileId) {
    return this._tx(() => {
      this._wellOrThrow(wellId);
      if (!this._get('SELECT id FROM unit_profiles WHERE id = ?', [profileId])) throw new Error('Unit profile not found.');
      this._run('UPDATE wells SET unit_profile_id = ?, row_version = row_version + 1 WHERE id = ?', [profileId, wellId]);
      this._audit({ well_id: wellId, module: 'units', action: 'select-profile', entity: 'wells', entity_id: wellId, details: { profile_id: profileId } });
      this._touchModule(wellId, 'units');
      return true;
    });
  },
  // Display units for a well (falls back to the Oilfield profile).
  wellUnits(wellId) {
    const pid = wellId ? this._scalar('SELECT unit_profile_id FROM wells WHERE id = ?', [wellId]) : null;
    const id = pid || this._scalar("SELECT id FROM unit_profiles WHERE kind = 'oilfield'");
    const p = this._get('SELECT id, name, kind FROM unit_profiles WHERE id = ?', [id]);
    return { profile: p, units: this._profileItems(id), decimals: this._wellDecimals ? this._wellDecimals(wellId) : null };
  },

  // ---------- currency ----------
  listCurrencies() { return this._all('SELECT * FROM currencies ORDER BY code'); },
  saveCurrency(c) {
    if (!/^[A-Z]{3}$/.test(String(c.code || '').toUpperCase())) throw new Error('Currency code must be 3 letters, for example USD.');
    return this._tx(() => {
      this._run(`INSERT INTO currencies(code, name, symbol, decimals) VALUES (?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET name = excluded.name, symbol = excluded.symbol, decimals = excluded.decimals`,
      [String(c.code).toUpperCase(), c.name || c.code, c.symbol || null, num(c.decimals) ?? 2]);
      this._audit({ module: 'currency', action: 'save-currency', entity: 'currencies', details: c });
      return true;
    });
  },
  getWellCurrency(wellId) {
    const cfg = this._get('SELECT * FROM well_currency_config WHERE well_id = ?', [wellId]);
    const extra = this._all('SELECT code FROM well_currencies WHERE well_id = ? ORDER BY code', [wellId]).map((r) => r.code);
    const codes = new Set([...(cfg ? [cfg.default_currency, cfg.reporting_currency] : []), ...extra]);
    const rates = cfg ? [...codes].filter((c) => c !== cfg.default_currency).map((c) => ({ quote: c, ...(this.findRate(cfg.default_currency, c) || {}) })) : [];
    return { config: cfg, currencies: extra, rates };
  },
  saveWellCurrency(wellId, { default_currency, reporting_currency, currencies = [] }) {
    const known = new Set(this.listCurrencies().map((c) => c.code));
    for (const c of [default_currency, reporting_currency, ...currencies]) if (!known.has(c)) throw new Error(`Unknown currency ${c}.`);
    return this._tx(() => {
      this._wellOrThrow(wellId);
      this._run(`INSERT INTO well_currency_config(well_id, default_currency, reporting_currency, created_by, updated_by) VALUES (?,?,?,?,?)
        ON CONFLICT(well_id) DO UPDATE SET default_currency = excluded.default_currency, reporting_currency = excluded.reporting_currency,
        updated_at = datetime('now','localtime'), updated_by = excluded.updated_by, row_version = row_version + 1`,
      [wellId, default_currency, reporting_currency, this._user(), this._user()]);
      this._run('DELETE FROM well_currencies WHERE well_id = ?', [wellId]);
      for (const c of new Set([default_currency, reporting_currency, ...currencies])) this._run('INSERT INTO well_currencies(well_id, code) VALUES (?,?)', [wellId, c]);
      this._audit({ well_id: wellId, module: 'currency', action: 'update', entity: 'well_currency_config', entity_id: wellId, details: { default_currency, reporting_currency, currencies } });
      this._touchModule(wellId, 'currency');
      return this.getWellCurrency(wellId);
    });
  },
  // Rates are history: a new effective date adds a row, it never replaces older ones.
  saveExchangeRate({ base_code, quote_code, rate, effective_date }) {
    const r = num(rate);
    if (!(r > 0)) throw new Error('Exchange rate must be greater than zero.');
    if (base_code === quote_code) throw new Error('Pick two different currencies.');
    if (isBlank(effective_date)) throw new Error('Effective date is required.');
    return this._tx(() => {
      const prev = this._get('SELECT * FROM exchange_rates WHERE base_code = ? AND quote_code = ? AND effective_date = ?', [base_code, quote_code, effective_date]);
      if (prev) this._run('UPDATE exchange_rates SET rate = ?, created_by = ?, created_at = datetime(\'now\',\'localtime\') WHERE id = ?', [r, this._user(), prev.id]);
      else this._run('INSERT INTO exchange_rates(base_code, quote_code, rate, effective_date, created_by) VALUES (?,?,?,?,?)', [base_code, quote_code, r, effective_date, this._user()]);
      this._audit({ module: 'currency', action: prev ? 'correct-rate' : 'add-rate', entity: 'exchange_rates', details: { base_code, quote_code, rate: r, effective_date, previous: prev ? prev.rate : null } });
      for (const w of this._all('SELECT well_id FROM well_currency_config WHERE default_currency IN (?,?)', [base_code, quote_code])) this._touchModule(w.well_id, 'currency');
      return true;
    });
  },
  listExchangeRates({ base = null, quote = null } = {}) {
    const where = []; const p = [];
    if (base) { where.push('base_code = ?'); p.push(base); }
    if (quote) { where.push('quote_code = ?'); p.push(quote); }
    return this._all(`SELECT * FROM exchange_rates ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY base_code, quote_code, effective_date DESC`, p);
  },
  // Latest rate on or before a date. 1 base = rate quote. Uses the inverse pair when only that exists.
  findRate(base, quote, date = today()) {
    if (base === quote) return { rate: 1, effective_date: null, inverse: false };
    const d = this._get('SELECT rate, effective_date FROM exchange_rates WHERE base_code = ? AND quote_code = ? AND effective_date <= ? ORDER BY effective_date DESC LIMIT 1', [base, quote, date]);
    if (d) return { ...d, inverse: false };
    const i = this._get('SELECT rate, effective_date FROM exchange_rates WHERE base_code = ? AND quote_code = ? AND effective_date <= ? ORDER BY effective_date DESC LIMIT 1', [quote, base, date]);
    return i ? { rate: 1 / i.rate, effective_date: i.effective_date, inverse: true } : null;
  },
  convertMoney(amount, from, to, date) {
    const r = this.findRate(from, to, date);
    if (!r) throw new Error(`No exchange rate ${from} → ${to} on or before ${date || today()}.`);
    return Number(amount) * r.rate;
  },
};

const perms = {
  unitCatalog: 'read', listUnitProfiles: 'read', saveUnitProfile: 'edit', deleteUnitProfile: 'edit', setWellUnitProfile: 'edit', wellUnits: 'read',
  listCurrencies: 'read', saveCurrency: 'edit', getWellCurrency: 'read', saveWellCurrency: 'edit', saveExchangeRate: 'edit', listExchangeRates: 'read', findRate: 'read', convertMoney: 'read',
};

module.exports = { methods, perms };
