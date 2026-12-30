'use strict';
// Daily report 15.0 Product concentration: the mass balance of src/services/concentration.js over every report of the
// well, fed by 13.0 Product inventory (consumption into pits) and 14.0 Fluid inventory (receipts, transfers, losses,
// dumping, transfers out, corrections, the calculated hole). Nothing is stored except the calculation method and the
// unit chosen for each product of a well: every figure is worked out again from the saved transactions (and the lines
// on screen for the report being edited), with the report and line each mass comes from.
const { num, str } = require('../stage1/core');
const C = require('../services/concentration');
const { addedBy, productPack, expandInvTx } = require('./reportinventory');
const { HOLE, ACTIVE_TYPES } = require('./reportfluids');
const { cleanConc } = require('./wellprofile');

const V14_SQL = `
CREATE TABLE product_conc_config (
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  method     TEXT NOT NULL CHECK (method IN ('solid','liquid','dissolved')),
  unit       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT,
  PRIMARY KEY (well_id, product_id)
);
`;
const SECTION = '2.15';

const methods = {
  // Pits of the well and the hole, with their initial volume and system.
  _concLocations(wellId) {
    const { pits } = this.listPits(wellId);
    return [...pits.map((p) => ({ key: String(p.id), name: p.name, code: p.pit_code, pit_type: p.pit_type, system: require('./tankroles').baseRole(p), initial_m3: num(p.initial_volume_m3) || 0 })),
      { key: HOLE, name: 'Hole', code: 'HOLE', pit_type: null, system: 'hole', initial_m3: 0 }];
  },
  // Products of the well (consumed or in a formulation of the fluid master), with the mass and volume of a quantity,
  // and the calculation method and unit of each.
  _concProducts(wellId, ids) {
    const cfg = new Map(this._all('SELECT * FROM product_conc_config WHERE well_id = ?', [wellId]).map((c) => [c.product_id, c]));
    const rows = ids.length ? this._all(`SELECT * FROM products WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : [];
    return new Map(rows.map((p) => {
      const pack = productPack(p);
      const density = num(p.density_kgm3) > 0 ? num(p.density_kgm3) : num(p.sg) > 0 ? num(p.sg) * 1000 : null;
      const probe = addedBy(p, 1);
      const method = (cfg.get(p.id) || {}).method || C.defaultMethod({ ...p, pack });
      const unit = (cfg.get(p.id) || {}).unit || C.METHODS[method].unit;
      return [p.id, {
        id: p.id, code: p.code, name: p.name, category: p.category, unit: p.unit, packaging: p.packaging || p.unit_size || null, density_kgm3: density, pack,
        method, conc_unit: unit, configured: cfg.has(p.id),
        mass: (q) => { const a = addedBy(p, num(q) || 0); return a.mass_kg; }, volume: (q) => { const a = addedBy(p, num(q) || 0); return a.volume_m3; },
        reason: probe.mass_kg === null ? probe.reason || 'no mass' : null,
      }];
    }));
  },
  // Product concentrations (kg/m3) of each fluid master formulation of the well, by product.
  _concFormulations(wellId) {
    const out = new Map();
    const byName = new Map(this._all('SELECT id, name FROM products').map((p) => [String(p.name).trim().toLowerCase(), p.id]));
    const revs = this._all('SELECT DISTINCT fluid_id FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND t.fluid_id IS NOT NULL', [wellId]).map((x) => x.fluid_id);
    for (const f of (this.listWellFormulations ? this.listWellFormulations(wellId) : [])) if (!revs.includes(f.revision_id)) revs.push(f.revision_id);
    for (const id of revs) {
      const m = new Map();
      for (const c of this._all('SELECT product_id, product_name, concentration_kgm3 FROM obm_formulation_components WHERE revision_id = ?', [id])) {
        const pid = c.product_id || byName.get(String(c.product_name || '').trim().toLowerCase());
        if (pid && num(c.concentration_kgm3) > 0) m.set(pid, (m.get(pid) || 0) + num(c.concentration_kgm3));
      }
      if (m.size) out.set(id, m);
    }
    return out;
  },
  // Mud weight of a report (first check of 10.0 with a mud weight), kg/m3.
  _concMudWeight(reportId) {
    const r = this._get('SELECT checks_json FROM report_mud WHERE report_id = ?', [reportId]);
    if (!r) return null;
    try { const c = JSON.parse(r.checks_json || '[]').find((x) => num(x.mw) > 0); return c ? num(c.mw) : null; } catch (e) { return null; }
  },
  // The reports of the well in order, each with its fluid lines, consumption lines and hole figures: as saved, or for
  // the report being edited as on screen (live: { reportId, inventoryTx, fluidData, geometry }).
  _concDays(wellId, { upTo = null, live = null } = {}) {
    let reports = this._all('SELECT * FROM reports WHERE well_id = ? ORDER BY report_date, report_no', [wellId]);
    if (upTo) { const i = reports.findIndex((r) => r.id === upTo.id); if (i >= 0) reports = reports.slice(0, i + 1); }
    let liveEval = null;
    const liveRoles = live && live.fluidData && live.fluidData.roles !== undefined ? { reportId: live.reportId, roles: live.fluidData.roles } : null;
    const rolesOf = new Map(this._roleTimeline(wellId, liveRoles).timeline.map((x) => [x.report_id, x.after]));
    const days = reports.map((r) => {
      const f = this._get('SELECT * FROM report_fluid WHERE report_id = ?', [r.id]);
      let tx = this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [r.id]);
      let lines = this._all("SELECT seq, sub_type, product_id, qty, pit_id, section_id, system, mix_id FROM report_inventory_tx WHERE report_id = ? AND tx_type = 'consumption' ORDER BY seq", [r.id]);
      // Build 88: the mud type of each mix (13.0), so a mix of the new mud on the day of a conversion goes in after it.
      let liveConv;
      let mixTypes = new Map(this._savedMixes(r.id).map((m) => [m.id, m.mud_type || null]));
      let include = f ? f.include_treatment !== 0 : true;
      let fillLoc = f ? f.fill_loc : null; let fill = f ? num(f.hole_fill_m3) : null; let hole = f ? num(f.hole_m3) : null;
      let fillParts = f ? require('./reportfluids').fillPartsOf(f) : [];
      if (live && live.reportId === r.id) {
        // The consumption of a mix as on screen goes into the tanks of the mix (its share of the volume mixed).
        const liveData = live.fluidData ? this._cleanFluidData(r, live.fluidData, { inventoryTx: Array.isArray(live.inventoryTx) ? live.inventoryTx : null }) : null;
        const liveTx = Array.isArray(live.inventoryTx) && liveData && Array.isArray(liveData.mixes) ? require('./mixing').bindMixLines(live.inventoryTx, liveData.mixes) : live.inventoryTx;
        if (Array.isArray(liveTx)) {
          lines = expandInvTx(liveTx).map((t, i) => ({ ...t, seq: i + 1 })).filter((t) => t.tx_type === 'consumption' && num(t.product_id) && num(t.qty) > 0)
            .map((t) => ({ seq: t.seq, sub_type: t.sub_type, product_id: num(t.product_id), qty: num(t.qty), pit_id: num(t.pit_id), section_id: num(t.section_id), system: t.system || null, mix_id: t.mix_id || null }));
          if (liveData && Array.isArray(liveData.mixes)) mixTypes = new Map(liveData.mixes.map((m) => [m.id, m.mud_type || null]));
        }
        if (live.fluidData) {
          const data = liveData;
          liveConv = data.conv || null;
          liveEval = this._fluidEval(r, data, { invTx: Array.isArray(liveTx) ? liveTx : null, geometry: live.geometry || null });
          tx = [...data.tx.filter((t) => !(typeof t.from_loc === 'string' && t.from_loc.startsWith('sys:'))), ...(liveEval.sys_tx || []), ...(liveEval.eq_tx || [])].map((t, i) => ({ ...t, seq: i + 1 }));
          include = data.include_treatment;
          const T = liveEval.totals;
          fillLoc = T.fill_loc || liveEval.fill_loc; fill = T.hole_auto ? T.hole_fill_m3 : null; hole = T.hole_auto ? T.hole_m3 : null;
          fillParts = (T.fill_parts || []).map((p) => ({ key: p.key, volume_m3: p.volume_m3 }));
        }
      }
      tx = tx.map((t) => ({ ...t, conc: t.tx_type === 'receipt' ? cleanConc(t.conc !== undefined && t.conc !== null ? t.conc : t.conc_json) : null }));
      // The new mud of a mud conversion that day (14.0): a mix of that mud type is treated after the conversion.
      const convTo = (() => { if (!tx.some((t) => String(t.grp || '').startsWith('conv:'))) return null; try { return liveConv !== undefined ? (liveConv || {}).to || null : (JSON.parse((f && f.conv_json) || 'null') || {}).to || null; } catch (e) { return null; } })();
      lines = lines.map((l) => ({ ...l, after_conv: !!(convTo && l.mix_id && mixTypes.get(l.mix_id) === convTo) }));
      return { id: r.id, report_no: r.report_no, report_date: r.report_date, section_id: r.section_id, roles: rolesOf.get(r.id) || {}, tx, lines, include_treatment: include, fill_loc: fillLoc, fill_parts: fillParts, hole_fill_m3: fill, hole_m3: hole,
        mud_kgm3: this._concMudWeight(r.id) };
    });
    return { days, liveEval };
  },
  _concRun(wellId, opts = {}) {
    const { days, liveEval } = this._concDays(wellId, opts);
    const formulations = this._concFormulations(wellId);
    const ids = new Set();
    for (const d of days) for (const l of d.lines) ids.add(Number(l.product_id));
    for (const m of formulations.values()) for (const pid of m.keys()) ids.add(pid);
    for (const d of days) for (const t of d.tx) for (const x of t.conc || []) ids.add(Number(x.product_id));
    const products = this._concProducts(wellId, [...ids].filter(Boolean));
    const locs = this._concLocations(wellId);
    const res = C.run(days, { locs, products, formulations });
    return { res, products, locs, liveEval, days };
  },
  _concProductMeta(p) {
    return { product_id: p.id, code: p.code, name: p.name, category: p.category, unit: p.unit, packaging: p.packaging, density_kgm3: p.density_kgm3, method: p.method, conc_unit: p.conc_unit,
      configured: p.configured, mass_known: !p.reason, reason: p.reason };
  },
  // Warnings for data a product's method or unit needs.
  _concDataWarnings(products, used, mud) {
    const w = [];
    for (const pid of used) {
      const p = products.get(pid); if (!p) continue;
      if (p.reason) w.push(`${p.name}: ${p.reason}; its mass is not known, so it is not in the concentration.`);
      const U = C.UNITS[p.conc_unit];
      if (U && U.needs === 'density' && !(p.density_kgm3 > 0)) w.push(`${p.name}: ${U.label} needs the product SG or density (Master inventory).`);
      if (U && U.needs === 'mud' && !(mud > 0)) w.push(`${p.name}: ppm by weight needs the mud weight of 10.0 Mud properties.`);
      if (p.method === 'liquid' && p.pack && p.pack.kind !== 'volume') w.push(`${p.name}: set as a liquid additive but packed by weight (${p.packaging || 'no packaging'}).`);
    }
    return w;
  },

  // 15.0 of one report: today's figures (as on screen when the lines are given), the sources and the checks.
  concentrationReport(reportId, { inventoryTx = null, fluidData = null, geometry = null } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const live = inventoryTx || fluidData ? { reportId, inventoryTx, fluidData, geometry } : null;
    const { res, products, locs, liveEval } = this._concRun(report.well_id, { upTo: report, live });
    const today = res[res.length - 1];
    if (!today) return { report_id: reportId, products: [], sources: [], warnings: ['No reports.'], errors: [] };
    const warnings = [...today.warnings];
    const used = new Set(today.products.filter((p) => p.cum_added_kg > 0 || p.active_close_kg > 0 || p.reserve_close_kg > 0 || p.added_kg > 0).map((p) => p.product_id));
    warnings.push(...this._concDataWarnings(products, used, today.mud_kgm3));
    // The volumes of the balance must be the volumes of 14.0.
    const check = liveEval || this._fluidEval(report, this._cleanFluidData(report, { tx: this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [reportId]), measured: {}, ...(this._get('SELECT include_treatment, fill_loc FROM report_fluid WHERE report_id = ?', [reportId]) || {}) }));
    for (const l of check.locations) {
      const mine = today.locations.find((x) => x.key === l.key);
      if (mine && Math.abs(mine.volume_m3 - l.closing_m3) > 1e-6) warnings.push(`${l.name}: closing volume ${mine.volume_m3.toFixed(3)} m³ in the concentration balance against ${l.closing_m3.toFixed(3)} m³ in 13.0.`);
    }
    if (!(today.active_m3 > 0)) warnings.push('No active mud volume: enter the pits and movements in 13.0 Daily transaction.');
    const errors = [];
    for (const p of today.products) if (Math.abs(p.balance_kg) > 1e-6) errors.push(`${(products.get(p.product_id) || {}).name || p.product_id}: mass balance does not close by ${p.balance_kg.toFixed(3)} kg.`);
    // Interval (hole section of the report): mass added in the section ÷ (volume at its start + volume built in it).
    const s = today.section;
    const interval = Object.fromEntries(Object.entries(s.added).map(([pid, kg]) => [pid, (s.start_m3 + s.built_m3) > 1e-12 ? kg / (s.start_m3 + s.built_m3) : null]));
    const prev = res.length > 1 ? res[res.length - 2] : null;
    const sec = report.section_id ? this._get('SELECT hole_size FROM sections WHERE id = ?', [report.section_id]) : null;
    return {
      report_id: reportId, report_no: report.report_no, report_date: report.report_date, section: sec ? sec.hole_size : null, prev_report_no: prev ? prev.report_no : null,
      mud_kgm3: today.mud_kgm3, active_open_m3: today.active_open_m3, active_m3: today.active_m3, reserve_m3: today.reserve_m3, built_cum_m3: today.built_cum_m3,
      interval: { start_m3: s.start_m3, built_m3: s.built_m3, reports: s.reports, added_kg: s.added, kgm3: interval },
      products: today.products.filter((p) => used.has(p.product_id)).map((p) => ({ ...this._concProductMeta(products.get(p.product_id)), ...p, interval_kgm3: interval[p.product_id] ?? null }))
        .sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || String(a.name).localeCompare(String(b.name))),
      sources: today.sources.map((x) => ({ ...x, product: x.product_id ? (products.get(x.product_id) || {}).name : null })),
      locations: today.locations.map((l) => ({ ...l, name: (locs.find((x) => x.key === l.key) || {}).name || l.name })),
      names: Object.fromEntries([...products.values()].map((p) => [p.id, p.name])),
      methods: C.METHODS, units: Object.fromEntries(Object.entries(C.UNITS).map(([k, u]) => [k, { label: u.label, needs: u.needs || null }])),
      warnings, errors,
    };
  },

  // Every report of the well, per product (RECAP trend and hole sections).
  concentrationHistory(wellId) {
    const { res, products } = this._concRun(wellId);
    const secs = new Map(this.listSections(wellId).map((s) => [String(s.id), s.hole_size]));
    const rows = res.map((d) => ({
      report_id: d.report_id, report_no: d.report_no, report_date: d.report_date, section_id: d.section_id, section: secs.get(String(d.section_id)) || null, mud_kgm3: d.mud_kgm3,
      active_m3: d.active_m3, built_cum_m3: d.built_cum_m3, warnings: d.warnings.length,
      products: Object.fromEntries(d.products.map((p) => [p.product_id, { qty: p.qty_added, added_kg: p.added_kg, daily_added_kgm3: p.daily_added_kgm3, retained_kgm3: p.retained_kgm3, reserve_kgm3: p.reserve_kgm3, cum_added_kg: p.cum_added_kg, cum_added_kgm3: p.cum_added_kgm3, lost_kg: p.lost_kg + p.dumped_kg, sent_kg: p.sent_kg }])),
    }));
    // Hole sections: mass added, volume at the start and built, interval concentration and retained at the end.
    const sections = new Map();
    for (const d of res) {
      const k = d.section.key;
      sections.set(k, { key: k, section: secs.get(k) || (k === 'none' ? 'No section' : k), start_m3: d.section.start_m3, built_m3: d.section.built_m3, reports: d.section.reports,
        added_kg: d.section.added, last_report_no: d.report_no, retained: Object.fromEntries(d.products.map((p) => [p.product_id, p.retained_kgm3])) });
    }
    const used = new Set(res.flatMap((d) => d.products.filter((p) => p.cum_added_kg > 0).map((p) => p.product_id)));
    return {
      well_id: wellId, rows, sections: [...sections.values()], products: [...used].map((pid) => this._concProductMeta(products.get(pid))).filter((p) => p.product_id)
        .sort((a, b) => String(a.name).localeCompare(String(b.name))), units: Object.fromEntries(Object.entries(C.UNITS).map(([k, u]) => [k, { label: u.label, needs: u.needs || null }])),
    };
  },

  // The wells of the rig of this well: per well and product, the mass added to date, the cumulative and the retained
  // concentration at the last report.
  concentrationRig(wellId) {
    const w = this._get('SELECT rig_id FROM wells WHERE id = ?', [wellId]);
    if (!w) throw new Error('Well not found.');
    const rig = w.rig_id ? this._get('SELECT name FROM rigs WHERE id = ?', [w.rig_id]) : null;
    const wells = w.rig_id ? this._all('SELECT id, name, well_code FROM wells WHERE rig_id = ? ORDER BY name', [w.rig_id]) : this._all('SELECT id, name, well_code FROM wells WHERE id = ?', [wellId]);
    const out = [];
    for (const x of wells) {
      const { res, products } = this._concRun(x.id);
      const last = res[res.length - 1];
      if (!last) continue;
      for (const p of last.products) {
        if (!(p.cum_added_kg > 0)) continue;
        const m = products.get(p.product_id);
        out.push({ well_id: x.id, well: x.name, well_code: x.well_code, reports: res.length, last_report_no: last.report_no, last_date: last.report_date, product_id: p.product_id, product: m ? m.name : String(p.product_id),
          density_kgm3: m ? m.density_kgm3 : null, conc_unit: m ? m.conc_unit : 'kg/m3', cum_added_kg: p.cum_added_kg, cum_added_kgm3: p.cum_added_kgm3, retained_kgm3: p.retained_kgm3, mud_kgm3: last.mud_kgm3 });
      }
    }
    return { rig: rig ? rig.name : null, wells: wells.length, rows: out };
  },

  saveConcConfig(wellId, productId, { method, unit } = {}) {
    if (!C.METHODS[method]) throw new Error('Choose solids, liquid additive or dissolved chemical.');
    if (!C.UNITS[unit]) throw new Error('Unknown concentration unit.');
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    if (!this._get('SELECT id FROM products WHERE id = ?', [productId])) throw new Error('Product not found.');
    return this._tx(() => {
      this._run(`INSERT INTO product_conc_config(well_id, product_id, method, unit, updated_by) VALUES (?,?,?,?,?)
        ON CONFLICT(well_id, product_id) DO UPDATE SET method = excluded.method, unit = excluded.unit, updated_at = datetime('now','localtime'), updated_by = excluded.updated_by`,
      [wellId, productId, method, str(unit), this._user()]);
      this._audit({ well_id: wellId, module: 'dmr', action: 'save-concentration-method', entity: 'products', entity_id: productId, details: { method, unit } });
      return true;
    });
  },
};

const perms = { concentrationReport: 'read', concentrationHistory: 'read', concentrationRig: 'read', saveConcConfig: 'edit' };
module.exports = { methods, perms, V14_SQL, SECTION };
