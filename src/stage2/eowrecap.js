'use strict';
// RECAP → End of Well recap and Section recap: the well (or one hole section) summed up from its daily reports, as an
// Excel workbook in the layout of the company's End of Well recap:
//   Cover Page       title, logos of the well, well and people, who prepared / reviewed / approved the recap
//   Well Details     well summary (dates, depth, maximum mud weight, angle and temperature, costs) and one row per interval
//   Well Costs Summary  per interval and for the whole well: depths, days, product, fluid and engineering costs
//   Product Summary  costs by interval, and every product used by interval (units and cost)
//   LCM Summary      the days with downhole losses or loss circulation material used
//   one sheet per interval  header, mud properties (min / max / average and the mud programme), volume accounting,
//                    formations, solids control, time distribution, products, fluids and engineering with the plan of
//                    the mud programme, cost analysis, lessons learned and the operations day by day
//   Main List        the products of the well with their pack size and price
// The figures come from the saved reports; nothing is typed again except what the program has nowhere else (well
// objectives, the people who prepare, review and approve the recap, lessons learned). Values are in oilfield units
// (ft, in, bbl, ppg, lb/100ft², °F, gpm) as in GENERATE DMR, costs in the well's reporting currency.
const ExcelJS = require('exceljs');
const { num, str, isBlank } = require('../stage1/core');
const MudCalc = require('../services/mudcalc');
const { sheetHtml } = require('../services/xlsxhtml');

const FT = 0.3048; const BBL = 0.158987294928; const PPG = 119.826427; const LB100 = 0.4788026; const PPB = 2.853010174; const GPM = 0.003785411784;
const ft = (m) => (num(m) === null ? null : m / FT);
const bbl = (m3) => (num(m3) === null ? null : m3 / BBL);
const degF = (c) => (num(c) === null ? null : c * 9 / 5 + 32);
const sumOf = (xs) => xs.reduce((a, b) => a + (num(b) || 0), 0);
const maxOf = (xs) => { const v = xs.map(num).filter((x) => x !== null); return v.length ? Math.max(...v) : null; };
const minOf = (xs) => { const v = xs.map(num).filter((x) => x !== null); return v.length ? Math.min(...v) : null; };
const avgOf = (xs) => { const v = xs.map(num).filter((x) => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const lineKey = (d) => String(d || '').trim().replace(/\s+/g, ' ').toLowerCase();

// Hole size of a label as a number of inches: 16" → 16, 12-1/4" → 12.25, 8 1/2 → 8.5, 12.25" → 12.25.
function sizeIn(label) {
  const m = /(\d+(?:\.\d+)?)(?:[\s-]+(\d+)\s*\/\s*(\d+))?/.exec(String(label || ''));
  if (!m) return null;
  return Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
}
const sizeTxt = (v) => (v === null ? '' : `${+v.toFixed(3)}"`);

// Mud properties of the interval sheet: key, label, unit, value of a check (c: as typed, x: calculated), decimals.
const PROPS = [
  ['mw', 'Mud Weight', 'ppg', (c) => (num(c.mw) === null ? null : c.mw / PPG), 2],
  ['fv', 'Funnel Viscosity', 's/qt', (c) => num(c.fv), 0],
  ['r600', 'Fann 600', 'rpm', (c) => num(c.r600), 0], ['r300', 'Fann 300', 'rpm', (c) => num(c.r300), 0],
  ['r200', 'Fann 200', 'rpm', (c) => num(c.r200), 0], ['r100', 'Fann 100', 'rpm', (c) => num(c.r100), 0],
  ['r6', 'Fann 6', 'rpm', (c) => num(c.r6), 0], ['r3', 'Fann 3', 'rpm', (c) => num(c.r3), 0],
  ['pv', 'PV', 'cP', (c, x) => num(x.pv), 0],
  ['yp', 'YP', 'lb/100ft²', (c, x) => (num(x.yp) === null ? null : x.yp / LB100), 0],
  ['lsryp', 'LSYP', 'lb/100ft²', (c, x) => (num(x.lsryp) === null ? null : x.lsryp / LB100), 0],
  ['gel10s', 'Gels 10 s', 'lb/100ft²', (c) => (num(c.gel10s) === null ? null : c.gel10s / LB100), 0],
  ['gel10m', 'Gels 10 min', 'lb/100ft²', (c) => (num(c.gel10m) === null ? null : c.gel10m / LB100), 0],
  ['gel30m', 'Gels 30 min', 'lb/100ft²', (c) => (num(c.gel30m) === null ? null : c.gel30m / LB100), 0],
  ['api_fl', 'API Filtrate', 'ml/30 min', (c) => num(c.api_fl), 1],
  ['hthp_fl', 'HP/HT Filtrate', 'ml/30 min', (c) => num(c.hthp_fl), 1],
  ['total_solids', 'Solids', '% by vol.', (c, x) => num(x.total_solids), 1],
  ['corrected_solids', 'Corrected Solids', '% by vol.', (c, x) => num(x.corrected_solids), 1],
  ['water', 'Water', '% by vol.', (c) => num(c.water), 1],
  ['oil', 'Oil', '% by vol.', (c) => num(c.oil), 1],
  ['ratio', 'Oil/Water ratio', '', (c, x) => num(x.ratio_oil), 0],
  ['sand', 'Sand', '% by vol.', (c) => num(c.sand), 2],
  ['ph', 'pH', '', (c) => num(c.ph), 1],
  ['pm', 'Pm', 'ml', (c) => num(c.pm), 2], ['pf', 'Pf', 'ml', (c) => num(c.pf), 2], ['mf', 'Mf', 'ml', (c) => num(c.mf), 2],
  ['pom', 'Pom', 'ml', (c) => num(c.pom), 2],
  ['lime', 'Excess lime', 'lb/bbl', (c, x) => (num(x.lime) === null ? null : x.lime / PPB), 2],
  ['cl', 'Cl- mud', 'mg/l', (c) => num(c.cl), 0],
  ['ca', 'Ca++', 'mg/l', (c) => num(c.ca), 0],
  ['hardness', 'Total hardness', 'mg/l', (c) => num(c.hardness), 0],
  ['kcl', 'KCl', '% by wt.', (c) => num(c.kcl), 1],
  ['salt_wt', 'Salt water phase', '% by wt.', (c, x) => num(x.salt_wt), 1],
  ['mbt', 'MBT', 'lb/bbl eq.', (c) => (num(c.mbt) === null ? null : c.mbt / PPB), 1],
  // Build 90: the LGS corrected for CaCO3 when the correction of 10.0 is on.
  ['lgs_vol', 'Low Gravity Sol.', '%', (c, x) => MudCalc.lgsOf(x).vol, 1],
  ['es', 'Electric Stability', 'Volt', (c) => num(c.es), 0],
  ['flowline_temp', 'Flowline temperature', '°F', (c) => degF(c.flowline_temp), 0],
];
// The mud programme limits are canonical: the same conversion as the property.
const SPEC_CONV = { mw: (v) => v / PPG, yp: (v) => v / LB100, gel10s: (v) => v / LB100, gel10m: (v) => v / LB100, lime: (v) => v / PPB, mbt: (v) => v / PPB };

// Losses of the volume accounting, as the 14.0 loss types.
const LOSS_ROWS = [
  ['Cuttings retention', 'Cutting Retention'], ['Evaporation', 'Evaporation'], ['Shakers / hydroclones', 'Shakers / Mud Cleaner'], ['Dumped', 'Dumped'],
  ['Centrifuge', 'Centrifuge losses'], ['Tripping', 'Trip Losses'], ['Pit cleaning', 'Pit Residues'], ['Interface', 'Interface'],
  ['Surface', 'Other Surface losses'], ['Dead volume', 'Dead volume'], ['Formation (downhole)', 'Formation losses'], ['Left in hole', 'Vol left in hole'],
];
const LCM_RE = /\b(lcm|loss|lost circ|bridg|seal|fib(re|er)|mica|nut ?shell|cellophane|marble|calcium carbonate|graphite)/i;

const methods = {
  // Everything the recap shows, canonical (m, m³, kg/m³...) except the mud properties (oilfield, as printed).
  // sectionId: one hole section (Section recap), else the whole well.
  endOfWellRecapData(wellId, { sectionId = null } = {}) {
    const well = this._get('SELECT * FROM wells WHERE id = ?', [wellId]);
    if (!well) throw new Error('Well not found.');
    const header = this._recapHeader(wellId);
    const currency = this._recapCurrency(wellId);
    const dec = this._wellDecimals ? this._wellDecimals(wellId) : {};
    const reports = this._all('SELECT * FROM reports WHERE well_id = ? ORDER BY report_date, report_no', [wellId]);
    if (!reports.length) throw new Error('This well has no daily reports yet: the recap is made from the reports.');
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const legacyM = (v) => (num(v) === null ? null : legacyFt ? v * FT : Number(v));
    const s2Of = new Map(this._all('SELECT s.* FROM report_s2 s JOIN reports r ON r.id = s.report_id WHERE r.well_id = ?', [wellId]).map((s) => [s.report_id, s]));
    const dmrOf = new Map(this._all('SELECT d.* FROM report_dmr d JOIN reports r ON r.id = d.report_id WHERE r.well_id = ?', [wellId]).map((d) => [d.report_id, d]));
    const person = new Map(this._all('SELECT id, full_name, email, phone FROM personnel').map((p) => [p.id, p]));

    // Each report: depth, angle, mud checks, volumes, pumps, solids control, time.
    const rep = reports.map((r) => {
      const s2 = s2Of.get(r.id) || {};
      let mud = null; try { mud = this.getReportMud(r.id); } catch (e) { mud = null; }
      const checks = mud && mud.saved ? mud.checks.map((c, i) => ({ c, x: (mud.check && mud.check.calc && mud.check.calc[i]) || {} })) : [];
      let fl = null; try { fl = this.getReportFluids(r.id).check; } catch (e) { fl = null; }
      let flow = null; try { const p = this.getReportPumps(r.id); flow = p.saved && p.check ? num(p.check.totals.flow_m3min) : null; } catch (e) { flow = null; }
      const sol = this._get('SELECT data_json FROM report_solids WHERE report_id = ?', [r.id]);
      let solids = null; try { solids = sol ? JSON.parse(sol.data_json) : null; } catch (e) { solids = null; }
      const d = dmrOf.get(r.id) || {};
      return {
        id: r.id, report_no: r.report_no, date: r.report_date, section_id: r.section_id || null,
        md_m: num(s2.md_m) ?? legacyM(r.md), tvd_m: num(s2.tvd_m) ?? legacyM(r.tvd), inc_deg: num(s2.inc_deg), azi_deg: num(s2.azi_deg),
        formation: str(s2.formation), activity: str(s2.activity) || str(r.activity), drilling_hours: num(s2.drilling_hours),
        engineers: [s2.engineer1_id, s2.engineer2_id].map((id) => person.get(id)).filter(Boolean), operator_rep: str(s2.operator_rep),
        fluid_type: mud ? mud.fluid_type : r.mud_type || null, checks, totals: fl ? fl.totals : null, flow_m3min: flow, solids,
        time: this._all('SELECT category, hours FROM report_time WHERE report_id = ? ORDER BY seq', [r.id]),
        bhct_c: num(d.bhct_c), comments: str(d.comments), treatment: str(d.treatment),
        engineering: parseLines(d.engineering_json), services: parseLines(d.services_json),
      };
    });

    // Hole sections in their order; reports without a section make a "No section" interval.
    const secRows = this.listSections(wellId);
    const sections = secRows.map((s) => ({ id: s.id, label: str(s.hole_size) || `Section ${s.id}`, casing_size: str(s.casing_size), mud_system: str(s.mud_system), start_m: legacyM(s.start_depth) }));
    if (rep.some((r) => !r.section_id || !sections.some((s) => s.id === r.section_id))) sections.push({ id: null, label: 'No section', casing_size: null, mud_system: null, start_m: null });
    const secKey = (id) => (id && sections.some((s) => s.id === id) ? id : null);
    rep.forEach((r) => { r.section_id = secKey(r.section_id); });

    // Products used, by the section of each line (13.0 / RECAP), with the price kept with the line.
    const usage = this.recapIntervalUsage(wellId);
    const pkey = (id) => (id === null ? 'none' : String(id));
    // Fluids received (whole mud with a price) and sent out, by section.
    const fx = this._all(`SELECT t.tx_type, t.sub_type, t.fluid_id, t.fluid_label, t.volume_m3, t.unit_price, t.price_unit_m3, COALESCE(t.section_id, r.section_id) AS section_id
      FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND t.tx_type IN ('receipt','transfer_out') AND t.fluid_id IS NOT NULL ORDER BY r.report_date, r.report_no, t.seq`, [wellId]);
    // Planned products of the mud programme, matched to a section by its hole size.
    let prog = null; try { prog = this.currentMudProgramme ? this.currentMudProgramme(wellId) : null; } catch (e) { prog = null; }
    let formations = []; try { const fs0 = this.currentFormationSet ? this.currentFormationSet(wellId) : null; formations = fs0 ? fs0.rows : []; } catch (e) { formations = []; }
    const lith = new Map(this._all('SELECT id, name FROM lithologies').map((l) => [l.id, l.name]));
    const prodInfo = new Map(this._all('SELECT id, name, category, unit, packaging, unit_size FROM products').map((p) => [p.id, p]));

    let prevEnd = null; let prevCasing = null;
    const out = sections.map((s, i) => {
      const rs = rep.filter((r) => r.section_id === s.id);
      const first = rs[0]; const last = rs[rs.length - 1];
      const mds = rs.map((r) => r.md_m).filter((v) => v !== null);
      const to = mds.length ? Math.max(...mds) : null;
      const from = prevEnd ?? s.start_m ?? (i === 0 ? 0 : (mds.length ? Math.min(...mds) : null));
      // Mud properties: min / max / average of every check; the mud programme of the last report.
      const all = rs.flatMap((r) => r.checks);
      let spec = null; try { spec = last ? this._mudSpec(this._get('SELECT * FROM reports WHERE id = ?', [last.id])) : null; } catch (e) { spec = null; }
      const limits = (spec && spec.limits) || {};
      const props = PROPS.map(([key, label, unit, get, dp]) => {
        const vals = all.map(({ c, x }) => get(c, x || {})).filter((v) => v !== null && Number.isFinite(v));
        const L = limits[key];
        let specTxt = '';
        if (key === 'ratio' && L && L.text) specTxt = String(L.text);
        else if (L) { const cv = SPEC_CONV[key] || ((v) => v); const a = L.min === null ? null : cv(L.min); const b = L.max === null ? null : cv(L.max); specTxt = a !== null && b !== null ? `${+a.toFixed(dp)}-${+b.toFixed(dp)}` : a !== null ? `>=${+a.toFixed(dp)}` : `<=${+b.toFixed(dp)}`; }
        return { key, label, unit, dp, min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, spec: specTxt };
      }).filter((p) => p.min !== null || p.spec);
      // Volume accounting (14.0 of each report).
      const T = rs.map((r) => r.totals).filter(Boolean);
      const tsum = (k) => sumOf(T.map((t) => t[k]));
      const sub = (k, s0) => sumOf(T.map((t) => (t[k] || {})[s0]));
      const vol = {
        initial_m3: first && first.totals ? first.totals.opening_m3 : null,
        whole_mud_m3: tsum('whole_mud_m3'), water_m3: tsum('water_m3'), base_fluid_m3: tsum('base_fluid_m3'), product_m3: tsum('product_m3'), weight_m3: tsum('weight_m3'),
        adjust_m3: tsum('adjust_m3'),
        losses: LOSS_ROWS.map(([k, label]) => ({ key: k, label, m3: sub('losses', k) })),
        sent_out_m3: tsum('sent_out_m3'), final_m3: last && last.totals ? last.totals.closing_m3 : null, hole_m3: last && last.totals ? last.totals.hole_m3 : null,
      };
      vol.built_m3 = vol.water_m3 + vol.base_fluid_m3 + vol.product_m3 + vol.weight_m3;
      vol.handled_m3 = (vol.initial_m3 || 0) + vol.whole_mud_m3 + vol.built_m3 + vol.adjust_m3;
      vol.consumed_m3 = sumOf(vol.losses.map((l) => l.m3));
      vol.downhole_m3 = sumOf(vol.losses.filter((l) => ['Formation (downhole)', 'Left in hole'].includes(l.key)).map((l) => l.m3));
      // Time distribution.
      const time = new Map();
      for (const r of rs) for (const t of r.time) { const k = str(t.category) || 'Other'; time.set(k, (time.get(k) || 0) + (num(t.hours) || 0)); }
      const drillTime = [...time].filter(([k]) => /^drill/i.test(k) && !/cement|out/i.test(k)).reduce((a, [, h]) => a + h, 0);
      const dh = rs.map((r) => r.drilling_hours).filter((v) => v !== null);
      const drilling_hours = dh.length ? sumOf(dh) : drillTime || null;
      const footage = to !== null && from !== null ? Math.max(0, to - from) : null;
      // Formations met in the interval.
      const lo = from ?? 0; const hi = to ?? lo;
      const forms = formations.filter((f) => num(f.top_md_m) !== null && f.top_md_m <= hi + 0.01 && (num(f.base_md_m) === null ? f.top_md_m >= lo - 0.01 : f.base_md_m >= lo - 0.01))
        .map((f) => ({ name: f.name, top_m: f.top_md_m, lithology: str(f.lithology_text) || lith.get(f.lithology_id) || '' }));
      // Solids control: screens on the first and last report.
      const solids = solidsRows(first && first.solids, last && last.solids, rs);
      // Products by the section of the line, with the plan of the mud programme.
      const k = pkey(s.id);
      const pi = prog && prog.rows ? prog.rows.find((p) => sizeIn(p.hole_section) !== null && sizeIn(p.hole_section) === sizeIn(s.label)) : null;
      const planned = (pi && pi.products && Array.isArray(pi.products.items) ? pi.products.items : []).filter((x) => x && x.product);
      const products = usage.products.filter((p) => (p.qty[k] || 0) !== 0).map((p) => {
        const q = p.qty[k] || 0; const c = p.cost_by[k];
        const pl = planned.find((x) => lineKey(x.product) === lineKey(p.name));
        return { product_id: p.product_id, name: p.name, category: p.category, unit: p.unit, unit_size: p.unit_size, price: q && c !== undefined ? c / q : p.price, qty: q, cost: c ?? null,
          planned_qty: pl ? num(pl.units) : null, planned_cost: pl ? num(pl.cost) : null };
      });
      for (const pl of planned) {
        if (products.some((p) => lineKey(p.name) === lineKey(pl.product))) continue;
        products.push({ product_id: null, name: pl.product, unit_size: pl.unit_size || null, price: num(pl.unit_price), qty: 0, cost: 0, planned_qty: num(pl.units), planned_cost: num(pl.cost) });
      }
      // Fluids received and sent out with a price.
      const fin = new Map(); const fout = new Map();
      for (const t of fx.filter((t) => (secKey(t.section_id) ?? null) === s.id)) {
        const m = t.tx_type === 'receipt' ? fin : fout;
        const label = str(t.fluid_label) || `Fluid ${t.fluid_id}`;
        const rate = num(t.unit_price) !== null && num(t.price_unit_m3) > 0 ? t.unit_price / t.price_unit_m3 : null;
        const g = m.get(label) || { label, sub_type: t.sub_type, rate_m3: rate, m3: 0, cost: 0 };
        g.m3 += num(t.volume_m3) || 0; if (rate !== null) { g.cost += (num(t.volume_m3) || 0) * rate; g.rate_m3 = rate; }
        m.set(label, g);
      }
      // Engineering and services charged to the section (18.0).
      const eng = new Map();
      for (const r of rep) {
        for (const [kind, lines] of [['Engineering', r.engineering], ['Service', r.services]]) {
          for (const l of lines) {
            const ls = secKey(l.section_id ?? r.section_id);
            if (ls !== s.id) continue;
            const kk = `${kind}:${lineKey(l.description)}`;
            const g = eng.get(kk) || { kind, description: l.description || kind, rate: null, qty: 0, cost: 0 };
            g.qty += l.qty || 0; if (l.rate !== null) g.rate = l.rate; if (l.qty !== null && l.rate !== null) g.cost += l.qty * l.rate;
            eng.set(kk, g);
          }
        }
      }
      const cost = {
        product: sumOf(products.map((p) => p.cost)), planned_product: planned.length ? sumOf(planned.map((p) => p.cost)) : null,
        fluid_in: sumOf([...fin.values()].map((f) => f.cost)), fluid_out: sumOf([...fout.values()].map((f) => f.cost)),
        engineering: sumOf([...eng.values()].map((e) => e.cost)),
      };
      cost.fluid = cost.fluid_in - cost.fluid_out;
      cost.section = cost.product + cost.fluid;
      cost.total = cost.section + cost.engineering;
      const dates = rs.map((r) => r.date);
      const item = {
        no: i + 1, id: s.id, label: s.label, size_in: sizeIn(s.label), casing_size: s.casing_size, mud_system: s.mud_system || (last && last.fluid_type) || null,
        reports: rs.length, start_date: dates[0] || null, end_date: dates[dates.length - 1] || null, days: dates.length ? dayDiff(dates[0], dates[dates.length - 1]) + 1 : 0,
        from_m: from, to_m: to, footage_m: footage, tvd_m: maxOf(rs.map((r) => r.tvd_m)), max_inc_deg: maxOf(rs.map((r) => r.inc_deg)),
        azi_deg: last ? last.azi_deg : null, hole_m3: vol.hole_m3, drilling_hours, rop: footage && drilling_hours ? ft(footage) / drilling_hours : null,
        flow_min_gpm: minOf(rs.map((r) => (r.flow_m3min ? r.flow_m3min / GPM : null))), flow_max_gpm: maxOf(rs.map((r) => (r.flow_m3min ? r.flow_m3min / GPM : null))),
        bhct_f: degF(maxOf(rs.map((r) => r.bhct_c))), max_temp_f: maxOf(props.filter((p) => p.key === 'flowline_temp').map((p) => p.max)),
        max_mw_ppg: (props.find((p) => p.key === 'mw') || {}).max ?? null,
        prev_casing: prevCasing ? prevCasing.size : null, prev_casing_m: prevCasing ? prevCasing.depth_m : null, casing_m: s.casing_size ? to : null,
        props, vol, time: [...time].map(([category, hours]) => ({ category, hours })), formations: forms, solids, products,
        fluids_in: [...fin.values()], fluids_out: [...fout.values()], engineering: [...eng.values()], cost,
        planned: pi ? { hole_section: pi.hole_section, total_cost: num(pi.products && pi.products.total_cost) } : null,
        ops: rs.map((r) => ({ date: r.date, report_no: r.report_no, md_m: r.md_m, activity: r.activity, comments: r.comments })),
      };
      if (to !== null) prevEnd = to;
      if (s.casing_size) prevCasing = { size: s.casing_size, depth_m: to };
      return item;
    });

    // LCM summary: days with downhole losses or LCM products used.
    const lcmLines = this._all(`SELECT r.id AS report_id, t.product_id, SUM(t.qty) AS qty, MAX(t.unit_price) AS unit_price FROM report_inventory_tx t JOIN reports r ON r.id = t.report_id
      WHERE r.well_id = ? AND t.tx_type = 'consumption' GROUP BY r.id, t.product_id`, [wellId]);
    const lcm = [];
    for (const r of rep) {
      const used = lcmLines.filter((l) => l.report_id === r.id).map((l) => ({ ...l, p: prodInfo.get(l.product_id) })).filter((l) => l.p && (LCM_RE.test(l.p.category || '') || LCM_RE.test(l.p.name || '')));
      const down = r.totals ? sumOf(['Formation (downhole)', 'Left in hole'].map((k) => (r.totals.losses || {})[k])) : 0;
      if (!used.length && !(down > 1e-9)) continue;
      const sec = out.find((s) => s.id === r.section_id);
      const mw = maxOf(r.checks.map(({ c }) => (num(c.mw) === null ? null : c.mw / PPG)));
      lcm.push({ date: r.date, report_no: r.report_no, md_m: r.md_m, formation: r.formation, lithology: (formations.find((f) => lineKey(f.name) === lineKey(r.formation)) || {}).lithology_text || '',
        section: sec ? sec.label : '', section_id: r.section_id, mud_system: sec ? sec.mud_system : r.fluid_type, mw_ppg: mw, downhole_m3: down, losses_m3: r.totals ? num(r.totals.loss_m3) : null,
        products: used.map((l) => `${+Number(l.qty).toFixed(2)} ${l.p.unit || ''} ${l.p.name}`.replace(/\s+/g, ' ')).join(', '),
        cost: sumOf(used.map((l) => (num(l.unit_price) === null ? null : l.qty * l.unit_price))), operation: r.activity || '' });
    }

    // The well: dates, depth, maxima, people, costs.
    const mdMax = maxOf(rep.map((r) => r.md_m));
    const tdRep = mdMax === null ? null : rep.find((r) => r.md_m !== null && r.md_m >= mdMax - 1e-6);
    const engineers = []; const reps = [];
    for (const r of rep) { for (const e of r.engineers) if (!engineers.some((x) => x.id === e.id)) engineers.push(e); if (r.operator_rep && !reps.includes(r.operator_rep)) reps.push(r.operator_rep); }
    const pick = sectionId === null || sectionId === undefined || sectionId === '' ? out : out.filter((s) => String(s.id) === String(sectionId) || (sectionId === 'none' && s.id === null));
    if (!pick.length) throw new Error('Hole section not found.');
    const ids = new Set(pick.map((s) => pkey(s.id)));
    const products = usage.products.map((p) => {
      const by = {}; let qty = 0; let cost = 0;
      for (const s of pick) { const q = p.qty[pkey(s.id)] || 0; if (q) { by[pkey(s.id)] = q; qty += q; cost += p.cost_by[pkey(s.id)] || 0; } }
      return { product_id: p.product_id, name: p.name, category: p.category, unit_size: p.unit_size, price: p.price, by, qty, cost };
    }).filter((p) => p.qty !== 0);
    const tot = (k) => sumOf(pick.map((s) => s.cost[k]));
    const startDate = pick[0].start_date || header.spud_date; const endDate = pick[pick.length - 1].end_date;
    const allMd = pick.flatMap((s) => [s.to_m]);
    const rSel = rep.filter((r) => pick.some((s) => s.id === r.section_id));
    return {
      kind: pick.length === out.length && !sectionId ? 'well' : 'section', section: sectionId ? pick[0] : null,
      header: { ...header, well_number: well.well_number || null, well_type: well.well_type || null, environment: well.environment || null, country: well.country || null },
      currency, decimals: { cost: dec.cost ?? null, volume: dec.volume ?? null },
      start_date: startDate || null, end_date: endDate || null, days: startDate && endDate ? dayDiff(startDate, endDate) + 1 : null,
      td_date: tdRep && (!sectionId || pick.some((s) => s.id === tdRep.section_id)) ? tdRep.date : (rSel.length ? rSel[rSel.length - 1].date : null),
      md_m: maxOf(allMd), tvd_m: maxOf(pick.map((s) => s.tvd_m)), max_inc_deg: maxOf(pick.map((s) => s.max_inc_deg)), max_temp_f: maxOf(pick.map((s) => s.max_temp_f)),
      max_mw_ppg: maxOf(pick.map((s) => s.max_mw_ppg)),
      engineers: [...new Map(rSel.flatMap((r) => r.engineers).map((e) => [e.id, e])).values()].map((e) => ({ name: e.full_name, email: e.email, phone: e.phone })),
      operator_reps: [...new Set(rSel.map((r) => r.operator_rep).filter(Boolean))],
      sections: pick, all_sections: out.map((s) => ({ id: s.id, label: s.label })),
      products: products.sort((a, b) => String(a.name).localeCompare(String(b.name))),
      lcm: lcm.filter((l) => ids.has(pkey(l.section_id))),
      totals: { product: tot('product'), planned_product: pick.some((s) => s.cost.planned_product !== null) ? tot('planned_product') : null, fluid: tot('fluid'), engineering: tot('engineering'), total: tot('total'),
        footage_m: sumOf(pick.map((s) => s.footage_m)), consumed_m3: sumOf(pick.map((s) => s.vol.consumed_m3)), unpriced: usage.totals.unpriced },
      main_list: [...prodInfo.values()].filter((p) => usage.products.some((u) => u.product_id === p.id) || this._get('SELECT 1 FROM well_products WHERE well_id = ? AND product_id = ?', [wellId, p.id]))
        .map((p) => { const u = usage.products.find((x) => x.product_id === p.id); const w = this._get('SELECT unit_price FROM well_products WHERE well_id = ? AND product_id = ?', [wellId, p.id]);
          const m = this._get('SELECT unit_price, sg FROM products WHERE id = ?', [p.id]);
          return { category: p.category, name: p.name, unit_size: p.packaging || p.unit_size || p.unit, unit: p.unit, price: u ? u.price : num(w && w.unit_price) ?? num(m && m.unit_price), sg: m ? num(m.sg) : null }; })
        .sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || String(a.name).localeCompare(String(b.name))),
    };
  },

  // Hole sections of the well for the Section recap, with their number of reports.
  eowRecapSections(wellId) {
    const secs = this.listSections(wellId).map((s) => ({ id: s.id, label: str(s.hole_size) || `Section ${s.id}`, reports: this._scalar('SELECT COUNT(*) FROM reports WHERE well_id = ? AND section_id = ?', [wellId, s.id]) }));
    const loose = this._scalar('SELECT COUNT(*) FROM reports r WHERE r.well_id = ? AND (r.section_id IS NULL OR NOT EXISTS (SELECT 1 FROM sections s WHERE s.id = r.section_id AND s.well_id = r.well_id))', [wellId]);
    return loose ? [...secs, { id: null, label: 'No section', reports: loose }] : secs;
  },

  // The workbook: { bytes, filename }. cover: { objectives, project_engineer, client_specialist, prepared: { title, name,
  // contact }, reviewed: {...}, approved: {...}, lessons } as typed on the RECAP page.
  async generateEndOfWellRecap(wellId, { sectionId = null, cover = {} } = {}) {
    const d = this.endOfWellRecapData(wellId, { sectionId });
    const logos = { company: this._wellLogo ? this._wellLogo(wellId, 'company') : null, customer: this._wellLogo ? this._wellLogo(wellId, 'customer') : null };
    const bytes = await buildWorkbook(d, cover || {}, logos);
    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
    const what = d.kind === 'well' ? 'End of Well Recap' : `Section Recap ${d.section.size_in !== null ? `${+d.section.size_in.toFixed(3)} in` : safe(d.section.label)}`;
    const filename = `${[what, safe(d.header.well_name), safe(d.header.rig_name)].filter(Boolean).join(' - ')}.xlsx`;
    this._audit({ well_id: wellId, module: 'recap', action: 'generate-eow-recap', entity: 'wells', entity_id: wellId, details: { section_id: sectionId || null } });
    return { bytes, filename, sheets: SHEETS_OF(d) };
  },

  // The recap drawn as HTML, sheet by sheet, before it is saved.
  async previewEndOfWellRecap(wellId, { sectionId = null, cover = {} } = {}) {
    const d = this.endOfWellRecapData(wellId, { sectionId });
    const logos = { company: this._wellLogo ? this._wellLogo(wellId, 'company') : null, customer: this._wellLogo ? this._wellLogo(wellId, 'customer') : null };
    const buf = Buffer.from(await buildWorkbook(d, cover || {}, logos));
    const pages = SHEETS_OF(d).map((name) => { try { return { name, ...sheetHtml(buf, name) }; } catch (e) { return { name, html: `<div class="notice">${String(e.message)}</div>` }; } });
    return { pages, kind: d.kind, sections: d.all_sections };
  },
};

function parseLines(v) {
  let a = v;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  return a.map((l) => { const sid = num(l && l.section_id); return { description: str(l && l.description), section_id: sid !== null && sid > 0 ? sid : null, qty: num(l && l.qty), rate: num(l && l.rate) }; })
    .filter((l) => l.description || l.qty !== null || l.rate !== null);
}

// Screens of a shaker as "2 x 120, 2 x 140".
function screensTxt(sh) {
  const m = new Map();
  for (const s of (sh && sh.screens) || []) { const k = str(s.api_number) ? `API ${s.api_number}` : str(s.mesh); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m].map(([k, n]) => `${n} x ${k}`).join(', ');
}
function solidsRows(first, last, rs) {
  const rows = [];
  const hours = (code, kind) => sumOf(rs.map((r) => { const s = r.solids && (r.solids[kind] || []).find((x) => (x.code || x.name) === code); return s ? s.hours : null; }));
  for (const sh of (last && last.shakers) || (first && first.shakers) || []) {
    const code = sh.code || sh.name; const f = ((first && first.shakers) || []).find((x) => (x.code || x.name) === code);
    rows.push({ name: sh.name || sh.code, initial: screensTxt(f || sh), final: screensTxt(sh), hours: hours(code, 'shakers') || null });
  }
  for (const e of (last && last.equipment) || (first && first.equipment) || []) {
    const code = e.code || e.name;
    rows.push({ name: e.name || e.code, initial: str(e.category) || '', final: str(e.model) || '', hours: hours(code, 'equipment') || null });
  }
  return rows;
}

// ---------- the workbook ----------
const GREEN = 'FF00B050'; const NAVY = 'FF002060'; const PALE = 'FFE2EFDA'; const GREY = 'FFF2F2F2'; const WHITE = 'FFFFFFFF';
const sheetName = (s) => String(s).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
function intervalSheet(s) {
  const z = s.size_in !== null ? sizeTxt(s.size_in) : '';
  return sheetName(`${z ? `${z} ` : ''}Int-${s.no}`.trim());
}
function SHEETS_OF(d) {
  return ['Cover Page', 'Well Details', 'Well Costs Summary', 'Product Summary', 'LCM Summary', ...d.sections.map(intervalSheet), 'Main List'];
}
// Dates as text (dd-Mmm-yyyy): the same in Excel and in the preview.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateOf = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${m[3]}-${MON[+m[2] - 1]}-${m[1]}` : null; };

function painter(ws) {
  const edge = (style) => ({ style, color: { argb: 'FF000000' } });
  const P = {
    put(r, c, v, o = {}) {
      const cell = ws.getCell(r, c);
      // Numbers kept to the decimals they show (the in-app preview draws the value as it is stored).
      if (typeof v === 'number' && Number.isFinite(v) && o.fmt) { const m = /\.([0#]+)/.exec(String(o.fmt).split(';')[0]); const dp = m ? m[1].length : 0; v = Number(v.toFixed(dp)); }
      cell.value = v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v)) ? null : v;
      cell.font = { name: 'Arial', size: o.size || 10, bold: !!o.bold, italic: !!o.italic, color: { argb: o.color || 'FF000000' } };
      if (o.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
      const numeric = typeof v === 'number' || v instanceof Date;
      cell.alignment = { horizontal: o.h || (numeric ? 'right' : 'left'), vertical: o.v || 'middle', wrapText: o.wrap !== false && !!(o.wrap || typeof v === 'string'), indent: o.indent || 0 };
      if (numeric && o.fmt) cell.numFmt = o.fmt;
      if (v instanceof Date) cell.numFmt = o.fmt || 'dd-mmm-yyyy';
      if (o.border !== false) { const e = edge(o.border || 'thin'); cell.border = { top: e, left: e, bottom: e, right: e }; }
      return cell;
    },
    // A merged block with the same look on every cell (borders and fill show on the whole block).
    span(r, c, r2, c2, v, o = {}) {
      if (r2 > r || c2 > c) ws.mergeCells(r, c, r2, c2);
      for (let i = r; i <= r2; i++) for (let j = c; j <= c2; j++) if (i !== r || j !== c) P.put(i, j, null, { ...o, h: undefined });
      return P.put(r, c, v, o);
    },
    band(r, c, c2, text, o = {}) { return P.span(r, c, r + (o.rows || 1) - 1, c2, text, { bold: true, size: o.size || 12, fill: GREEN, h: 'center', border: o.border || 'medium', color: o.color }); },
    head(r, c, c2, text, o = {}) { return P.span(r, c, r + (o.rows || 1) - 1, c2, text, { bold: true, size: o.size || 10, fill: o.fill || GREEN, h: 'center', wrap: true, border: o.border || 'thin' }); },
    label(r, c, c2, text, o = {}) { return P.span(r, c, r, c2, text, { bold: true, color: NAVY, fill: o.fill || PALE, h: o.h || 'right', ...o }); },
    widths(ws0, list) { list.forEach((w, i) => { ws0.getColumn(i + 1).width = w; }); },
  };
  return P;
}

async function buildWorkbook(d, cover, logos) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Daily Mud Report'; wb.created = new Date();
  const cur = d.currency || '';
  const cd = d.decimals.cost ?? (['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'LYD', 'IQD'].includes(String(cur).toUpperCase()) ? 3 : 2);
  const vd = d.decimals.volume ?? 0;
  const fx = (n) => (n > 0 ? `#,##0.${'0'.repeat(n)}` : '#,##0');
  const COST = fx(cd); const VOL = fx(vd); const FTF = '#,##0'; const Q = '#,##0.##;-#,##0.##;0';
  const v = (x) => (x === null || x === undefined ? null : x);
  const H = d.header;
  const isWell = d.kind === 'well';
  const title = isWell ? 'END OF WELL RECAP' : `SECTION RECAP · ${d.section.label}`;
  const page = (ws, landscape = true) => { ws.pageSetup = { paperSize: 9, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }; ws.views = [{ showGridLines: false }]; };
  const addLogo = (ws, img, tl, br) => {
    if (!img || !img.data) return;
    const ext = /png/i.test(img.mime || img.type || '') ? 'png' : /gif/i.test(img.mime || img.type || '') ? 'gif' : 'jpeg';
    const id = wb.addImage({ buffer: img.data, extension: ext });
    ws.addImage(id, { tl, br, editAs: 'oneCell' });
  };

  // ---------- Cover Page ----------
  {
    const ws = wb.addWorksheet('Cover Page'); page(ws, false);
    const P = painter(ws); P.widths(ws, [2, 14, 14, 14, 14, 14, 14, 14, 14, 2]);
    for (let r = 1; r <= 5; r++) ws.getRow(r).height = 18;
    addLogo(ws, logos.company, { col: 1, row: 0.2 }, { col: 3.6, row: 4.8 });
    addLogo(ws, logos.customer, { col: 6.4, row: 0.2 }, { col: 9, row: 4.8 });
    P.span(7, 2, 9, 9, title, { bold: true, size: 26, fill: GREEN, color: NAVY, h: 'center', border: 'medium' });
    P.span(10, 2, 11, 9, `${H.well_name || ''}${H.rig_name ? `  ·  ${H.rig_name}` : ''}`, { bold: true, size: 18, color: NAVY, h: 'center', border: 'medium' });
    P.span(12, 2, 12, 9, [H.operator, H.field, d.start_date && d.end_date ? `${d.start_date} to ${d.end_date}` : null].filter(Boolean).join('  ·  '), { size: 11, h: 'center', border: 'medium' });
    let r = 14;
    const pairRow = (a, av, b, bv) => {
      P.label(r, 2, 3, a, { h: 'left' }); P.span(r, 4, r, 5, v(av) ?? '', { size: 10 });
      P.label(r, 6, 7, b, { h: 'left' }); P.span(r, 8, r, 9, v(bv) ?? '', { size: 10 });
      ws.getRow(r).height = 22; r++;
    };
    pairRow('Operator:', H.operator, 'Field:', H.field);
    pairRow('Well Name:', H.well_name, 'Location:', H.location);
    pairRow('Rig Name:', H.rig_name, 'Contract / Project:', H.contract_ref);
    pairRow('Contractor:', H.contractor, 'Well Type:', H.well_type);
    const engs = d.engineers.map((e) => e.name);
    const n = Math.max(1, engs.length, d.operator_reps.length);
    for (let i = 0; i < n; i++) pairRow('Mud Supervisor:', engs[i] || '', 'Operator Representative:', d.operator_reps[i] || (i === 0 ? cover.client_specialist || '' : ''));
    if (cover.project_engineer) pairRow('Project Engineer:', cover.project_engineer, 'Operator Mud Specialist:', cover.client_specialist || '');
    P.label(r, 2, 3, 'Well Objectives', { h: 'left' }); P.span(r, 4, r + 2, 9, cover.objectives || '', { wrap: true, v: 'top' }); r += 4;
    P.head(r, 2, 3, 'Recap Status'); P.head(r, 4, 5, 'Title'); P.head(r, 6, 7, 'Name'); P.head(r, 8, 9, 'Contact Details'); r++;
    for (const [k, label] of [['prepared', 'Prepared By:'], ['reviewed', 'Reviewed By:'], ['approved', 'Approved by:']]) {
      const x = cover[k] || {};
      P.label(r, 2, 3, label, { h: 'left' }); P.span(r, 4, r, 5, x.title || ''); P.span(r, 6, r, 7, x.name || ''); P.span(r, 8, r, 9, x.contact || '');
      ws.getRow(r).height = 30; r++;
    }
    ws.pageSetup.printArea = `A1:J${r}`;
  }

  // ---------- Well Details ----------
  {
    const ws = wb.addWorksheet('Well Details'); page(ws);
    const P = painter(ws); P.widths(ws, [2, 7, 13, 13, 8, 14, 12, 12, 12, 10, 11, 10, 10, 11, 18, 16, 2]);
    P.span(2, 2, 3, 16, 'Recap - Well Summary', { bold: true, size: 20, color: NAVY, fill: GREEN, h: 'center', border: 'medium' });
    const rows = [
      [['Start Date :', dateOf(d.start_date)], ['Operator :', H.operator], ['Total Depth (MD / TVD) :', [d.md_m, d.tvd_m].map((x) => (x === null ? '--' : Math.round(ft(x)))).join(' / ')]],
      [['End Date :', dateOf(d.end_date)], ['Well Name :', H.well_name], ['Max Temp / Max Angle :', `${d.max_temp_f === null ? '--' : Math.round(d.max_temp_f)} / ${d.max_inc_deg === null ? '--' : +d.max_inc_deg.toFixed(1)}`]],
      [['TD Date :', dateOf(d.td_date)], ['Rig Name :', H.rig_name], ['Max Mud Weight :', d.max_mw_ppg === null ? '--' : +d.max_mw_ppg.toFixed(2)]],
      [['Field :', H.field], ['Well Location :', H.location], [`Fluids Prod. Cost (${cur}) :`, d.totals.product + d.totals.fluid]],
      [['Description :', H.well_type], ['Contractor :', H.contractor], [`Eng. Cost (${cur}) :`, d.totals.engineering]],
      [['Well No. :', H.well_number], ['Total Days :', d.days], [`Total Cost (${cur}) :`, d.totals.total]],
      [['Spud Date :', dateOf(H.spud_date)], ['Fluids Engineer :', d.engineers.map((e) => e.name).join(', ')], ['Project Engineer :', cover.project_engineer || '']],
    ];
    let r = 5;
    for (const row of rows) {
      const [[a, av], [b, bv], [c, cv]] = row;
      P.label(r, 2, 3, a); P.span(r, 4, r, 5, v(av) ?? '', { fmt: typeof av === 'number' ? COST : undefined });
      P.label(r, 6, 7, b); P.span(r, 8, r, 10, v(bv) ?? '', {});
      P.label(r, 11, 13, c); P.span(r, 14, r, 16, v(cv) ?? '', { fmt: typeof cv === 'number' ? (/Cost/.test(c) ? COST : undefined) : undefined, h: 'right' });
      r++;
    }
    r++;
    P.band(r, 2, 16, 'WELL DETAILS', { size: 14 }); r++;
    const heads = ['Int.\nNo.', 'Start Date', 'End Date', 'Int.\nDays', 'Casing\nSize / Type', 'Csg Depth\nTD (ft)', 'Depth TVD\n(ft)', 'Depth\nDrilled (ft)', 'Hole\nSize (in)', 'Max. Mud\nWeight (ppg)', 'Max\nAngle (°)', 'Max.\nTemp. (°F)', 'Frac.\nGradient (ppg)', 'Fluid Type', `Total\nInt. Cost (${cur})`];
    heads.forEach((h, i) => P.head(r, 2 + i, 2 + i, h));
    ws.getRow(r).height = 32; r++;
    for (const s of d.sections) {
      const vals = [s.no, dateOf(s.start_date), dateOf(s.end_date), s.days, s.casing_size || '--', s.casing_m === null ? '--' : Math.round(ft(s.casing_m)),
        s.tvd_m === null ? '--' : Math.round(ft(s.tvd_m)), s.footage_m === null ? '--' : Math.round(ft(s.footage_m)), s.label, s.max_mw_ppg === null ? '--' : +s.max_mw_ppg.toFixed(2),
        s.max_inc_deg === null ? '--' : +s.max_inc_deg.toFixed(1), s.max_temp_f === null ? '--' : Math.round(s.max_temp_f), '--', s.mud_system || '--', s.cost.total];
      vals.forEach((x, i) => P.put(r, 2 + i, x, { h: i === 13 || i === 8 ? 'left' : 'center', fmt: i === 14 ? COST : FTF }));
      r++;
    }
    P.span(r, 2, r, 4, 'Total', { bold: true, fill: GREY }); P.put(r, 5, d.days, { bold: true, fill: GREY, h: 'center' });
    for (let c = 6; c <= 8; c++) P.put(r, c, null, { fill: GREY });
    P.put(r, 9, Math.round(ft(d.totals.footage_m)), { bold: true, fill: GREY, h: 'center', fmt: FTF });
    for (let c = 10; c <= 15; c++) P.put(r, c, null, { fill: GREY });
    P.put(r, 16, d.totals.total, { bold: true, fill: GREY, fmt: COST });
    ws.pageSetup.printArea = `A1:Q${r + 1}`;
  }

  // ---------- Well Costs Summary ----------
  {
    const ws = wb.addWorksheet('Well Costs Summary'); page(ws);
    const S = d.sections; const n = S.length; const last = 5 + n + 1;
    const P = painter(ws); P.widths(ws, [2, 30, 8, ...S.map(() => 14), 16, 2]);
    P.span(2, 2, 2, 4 + n, 'Well Cost Summary', { bold: true, size: 18, color: NAVY, fill: GREEN, h: 'center', border: 'medium' });
    P.label(3, 2, 2, 'Operator :'); P.span(3, 3, 3, 4 + n, [H.operator, H.well_name, H.rig_name, H.field].filter(Boolean).join('  ·  '));
    let r = 5;
    P.head(r, 2, 3, 'Items'); S.forEach((s, i) => P.head(r, 4 + i, 4 + i, `Interval # ${s.no}\n${s.label}`)); P.head(r, 4 + n, 4 + n, isWell ? 'Entire Well /\nProject' : 'Section total');
    ws.getRow(r).height = 32; r++;
    const row = (label, unit, vals, total, fmt, o = {}) => {
      P.put(r, 2, label, { bold: !!o.bold, fill: o.fill }); P.put(r, 3, unit, { h: 'center', fill: o.fill });
      vals.forEach((x, i) => P.put(r, 4 + i, x === null || x === undefined ? '--' : x, { fmt, h: typeof x === 'number' ? 'right' : 'center', bold: !!o.bold, fill: o.fill }));
      P.put(r, 4 + n, total === null || total === undefined ? '--' : total, { fmt, h: typeof total === 'number' ? 'right' : 'center', bold: true, fill: o.fill || GREY });
      r++;
    };
    const sec = (text) => { P.span(r, 2, r, 4 + n, text, { bold: true, fill: PALE, color: NAVY }); r++; };
    const ftv = (m) => (m === null ? null : Math.round(ft(m)));
    row('Fluid Type', '', S.map((s) => s.mud_system), null, undefined);
    row('Starting Depth (MD)', 'ft', S.map((s) => ftv(s.from_m)), minOf(S.map((s) => ftv(s.from_m))), FTF);
    row('Final Depth (MD)', 'ft', S.map((s) => ftv(s.to_m)), maxOf(S.map((s) => ftv(s.to_m))), FTF);
    row('Depth Drilled', 'ft', S.map((s) => ftv(s.footage_m)), ftv(d.totals.footage_m), FTF);
    row('Hole Size', 'in', S.map((s) => (s.size_in === null ? s.label : sizeTxt(s.size_in))), null);
    row('Casing Size', 'in', S.map((s) => s.casing_size || '--'), null);
    row('Start Day', '', S.map((s) => dateOf(s.start_date)), dateOf(d.start_date), 'dd-mmm-yyyy');
    row('End Day', '', S.map((s) => dateOf(s.end_date)), dateOf(d.end_date), 'dd-mmm-yyyy');
    row('Total Days', '', S.map((s) => s.days), sumOf(S.map((s) => s.days)), FTF);
    sec(`Total Fluid Service Cost (${cur})`);
    sec('Product Cost');
    row('Product Cost', cur, S.map((s) => s.cost.product), d.totals.product, COST);
    row('Planned Product Cost', cur, S.map((s) => s.cost.planned_product), d.totals.planned_product, COST);
    row('Product Cost Difference', cur, S.map((s) => (s.cost.planned_product === null ? null : s.cost.product - s.cost.planned_product)), d.totals.planned_product === null ? null : d.totals.product - d.totals.planned_product, COST);
    sec('Fluid Cost (whole mud received less sent out)');
    row('Fluid Cost', cur, S.map((s) => s.cost.fluid), d.totals.fluid, COST);
    sec('Engineering Cost');
    row('Eng. Cost', cur, S.map((s) => s.cost.engineering), d.totals.engineering, COST);
    const per = (a, b) => (b > 0 ? a / b : null);
    row('Cost / ft drilled', `${cur}/ft`, S.map((s) => per(s.cost.section, ft(s.footage_m))), per(d.totals.product + d.totals.fluid, ft(d.totals.footage_m)), COST);
    row('Cost / bbl of fluid', `${cur}/bbl`, S.map((s) => per(s.cost.section, bbl(s.vol.consumed_m3))), per(d.totals.product + d.totals.fluid, bbl(d.totals.consumed_m3)), COST);
    row('Cost + Eng. / ft', `${cur}/ft`, S.map((s) => per(s.cost.total, ft(s.footage_m))), per(d.totals.total, ft(d.totals.footage_m)), COST);
    row('Cost + Eng. / bbl', `${cur}/bbl`, S.map((s) => per(s.cost.total, bbl(s.vol.consumed_m3))), per(d.totals.total, bbl(d.totals.consumed_m3)), COST);
    row('Total Intervals and Well Cost', cur, S.map((s) => s.cost.total), d.totals.total, COST, { bold: true, fill: PALE });
    r++;
    P.label(r, 2, 2, 'Note: Justifications for Fluid Cost Diff', { h: 'left', v: 'top' }); P.span(r, 3, r + 3, 4 + n, '', { v: 'top' });
    ws.pageSetup.printArea = `A1:${ws.getColumn(last + 1).letter}${r + 4}`;
  }

  // ---------- Product Summary ----------
  {
    const ws = wb.addWorksheet('Product Summary'); page(ws);
    const S = d.sections; const n = S.length;
    const P = painter(ws); P.widths(ws, [2, 34, 13, 12, ...S.map(() => 12), 13, 16, 2]);
    const lastC = 6 + n;
    P.span(2, 2, 2, lastC, 'PRODUCT SUMMARY SHEET', { bold: true, size: 18, color: NAVY, fill: GREEN, h: 'center', border: 'medium' });
    let r = 4;
    P.band(r, 2, lastC, 'Well Cost Summary By Interval'); r++;
    P.head(r, 2, 2, 'Interval'); P.head(r, 3, 3, `Products Cost\n${cur}`); P.head(r, 4, 4, `Fluid Cost\n${cur}`); P.head(r, 5, 5, `Engineering Cost\n${cur}`); P.head(r, 6, 6, `Interval Cost\n${cur}`);
    ws.getRow(r).height = 30; r++;
    for (const s of S) { P.put(r, 2, `${s.no}. ${s.label}`); [s.cost.product, s.cost.fluid, s.cost.engineering, s.cost.total].forEach((x, i) => P.put(r, 3 + i, x, { fmt: COST })); r++; }
    P.put(r, 2, 'Total', { bold: true, fill: GREY }); [d.totals.product, d.totals.fluid, d.totals.engineering, d.totals.total].forEach((x, i) => P.put(r, 3 + i, x, { fmt: COST, bold: true, fill: GREY })); r += 2;
    P.band(r, 2, lastC, 'Well Cost Summary By Product'); r++;
    P.head(r, 2, 2, 'Product Name', { rows: 2 }); P.head(r, 3, 3, 'Unit\nSize', { rows: 2 }); P.head(r, 4, 4, `Unit Price\n${cur}`, { rows: 2 });
    S.forEach((s, i) => { P.head(r, 5 + i, 5 + i, `Int-${s.no}`); P.head(r + 1, 5 + i, 5 + i, s.label, { fill: PALE }); });
    P.head(r, 5 + n, 5 + n, 'Total Units\nUsed', { rows: 2 }); P.head(r, 6 + n, 6 + n, `Total Cost\n${cur}`, { rows: 2 });
    ws.getRow(r).height = 22; ws.getRow(r + 1).height = 30; r += 2;
    for (const p of d.products) {
      P.put(r, 2, p.name); P.put(r, 3, p.unit_size || '', { h: 'center' }); P.put(r, 4, p.price, { fmt: COST });
      S.forEach((s, i) => P.put(r, 5 + i, p.by[s.id === null ? 'none' : String(s.id)] || null, { fmt: Q, h: 'center' }));
      P.put(r, 5 + n, p.qty, { fmt: Q, h: 'center', bold: true }); P.put(r, 6 + n, p.cost, { fmt: COST, bold: true });
      r++;
    }
    P.span(r, 2, r, 5 + n, 'Total product cost', { bold: true, fill: GREY, h: 'right' }); P.put(r, 6 + n, sumOf(d.products.map((p) => p.cost)), { fmt: COST, bold: true, fill: GREY });
    ws.pageSetup.printArea = `A1:${ws.getColumn(lastC + 1).letter}${r + 1}`;
  }

  // ---------- LCM Summary ----------
  {
    const ws = wb.addWorksheet('LCM Summary'); page(ws);
    const P = painter(ws); P.widths(ws, [12, 10, 16, 14, 14, 16, 9, 12, 12, 40, 12, 30]);
    P.span(1, 1, 1, 12, 'LCM PILL SUMMARY', { bold: true, size: 16, color: NAVY, fill: GREEN, h: 'center', border: 'medium' });
    ['Date', 'Depth (ft)', 'Formation', 'Lithology', 'Interval', 'Mud System', 'MW (ppg)', 'Downhole losses (bbl)', 'Total losses (bbl)', 'LCM products used', `LCM cost (${cur})`, 'Operation'].forEach((h, i) => P.head(2, 1 + i, 1 + i, h));
    ws.getRow(2).height = 32;
    let r = 3;
    for (const l of d.lcm) {
      [dateOf(l.date), l.md_m === null ? null : Math.round(ft(l.md_m)), l.formation || '', l.lithology || '', l.section, l.mud_system || '', l.mw_ppg === null ? null : +l.mw_ppg.toFixed(2),
        bbl(l.downhole_m3), bbl(l.losses_m3), l.products || '', l.cost || null, l.operation || ''].forEach((x, i) => P.put(r, 1 + i, x, { fmt: [null, FTF, null, null, null, null, '0.00', VOL, VOL, null, COST, null][i] || undefined, h: [1, 6, 7, 8].includes(i) ? 'center' : undefined }));
      r++;
    }
    if (!d.lcm.length) { P.span(r, 1, r, 12, 'No downhole losses and no loss circulation material used on the reports.', { italic: true, h: 'center' }); r++; }
    ws.pageSetup.printArea = `A1:L${r}`;
  }

  // ---------- one sheet per interval ----------
  for (const s of d.sections) {
    const ws = wb.addWorksheet(intervalSheet(s)); page(ws);
    const P = painter(ws);
    // 18 working columns B..S.
    P.widths(ws, [2, ...Array(18).fill(9.5), 2]);
    const C = (i) => 2 + i; // column of grid index 0..17
    let r = 2;
    P.span(r, C(0), r + 1, C(17), `${H.well_name || ''} ${s.label} Section Fluids`, { bold: true, size: 18, color: NAVY, fill: GREEN, h: 'center', border: 'medium' }); r += 2;
    P.label(r, C(0), C(1), 'From :'); P.span(r, C(2), r, C(4), dateOf(s.start_date), { h: 'center' });
    P.label(r, C(5), C(6), 'To :'); P.span(r, C(7), r, C(9), dateOf(s.end_date), { h: 'center' });
    P.label(r, C(10), C(11), 'Spud :'); P.span(r, C(12), r, C(13), dateOf(H.spud_date), { h: 'center' });
    P.label(r, C(14), C(15), 'Days :'); P.span(r, C(16), r, C(17), s.days, { h: 'center' }); r += 2;
    const grid = (pairs) => {
      pairs.forEach(([label], i) => P.head(r, C(i * 3), C(i * 3 + 2), label, { fill: PALE }));
      r++;
      pairs.forEach(([, val, fmt], i) => P.span(r, C(i * 3), r, C(i * 3 + 2), val === null || val === undefined || val === '' ? '--' : val, { h: 'center', fmt }));
      r++;
    };
    const fr = (m) => (m === null ? null : Math.round(ft(m)));
    grid([['Operator', H.operator], ['Contractor', H.contractor], ['Rig', H.rig_name], ['Well', H.well_name], ['Field', H.field], ['Section', s.label]]);
    grid([['From (Depth, ft)', fr(s.from_m), FTF], ['To (Depth, ft)', fr(s.to_m), FTF], ['TVD (Depth, ft)', fr(s.tvd_m), FTF],
      ['Deviation / Azimuth (°)', s.max_inc_deg === null ? null : `${+s.max_inc_deg.toFixed(1)} / ${s.azi_deg === null ? '--' : +s.azi_deg.toFixed(1)}`], ['Footage (ft)', fr(s.footage_m), FTF], ['Hole Volume (bbl)', bbl(s.hole_m3), VOL]]);
    grid([['Drilling Hours', s.drilling_hours, '0.0'], ['ROP (ft/hr)', s.rop, '0.0'], ['Minimum Flow Rate (gpm)', s.flow_min_gpm, FTF], ['Maximum Flow Rate (gpm)', s.flow_max_gpm, FTF], ['BHCT (°F)', s.bhct_f, FTF], ['Max. flowline temp. (°F)', s.max_temp_f, FTF]]);
    grid([['Previous CSG Size', s.prev_casing], ['Previous CSG Depth (ft)', fr(s.prev_casing_m), FTF], ['Current CSG Size', s.casing_size], ['Current CSG Depth (ft)', fr(s.casing_m), FTF], ['Mud Type', s.mud_system], ['Reports', s.reports]]);
    r++;
    // Three blocks side by side: mud properties (B..I), volume accounting (J..N), formations / solids control / time (O..S).
    const top = r;
    let a = top;
    P.head(a, C(0), C(2), 'Mud Properties'); P.head(a, C(3), C(3), 'Unit'); P.head(a, C(4), C(4), 'Min'); P.head(a, C(5), C(5), 'Max'); P.head(a, C(6), C(6), 'Avg'); P.head(a, C(7), C(7), "Mud\nSpec's");
    ws.getRow(a).height = 28; a++;
    const owr = (o) => (o === null ? null : `${Math.round(o)} / ${Math.round(100 - o)}`);
    for (const p of s.props) {
      P.span(a, C(0), a, C(2), p.label); P.put(a, C(3), p.unit, { h: 'center', size: 8 });
      const f2 = p.dp > 0 ? `0.${'0'.repeat(p.dp)}` : '0';
      if (p.key === 'ratio') { [p.min, p.max, p.avg].forEach((x, i) => P.put(a, C(4 + i), owr(x), { h: 'center' })); }
      else [p.min, p.max, p.avg].forEach((x, i) => P.put(a, C(4 + i), x === null ? null : +x.toFixed(p.dp), { h: 'center', fmt: f2 }));
      P.put(a, C(7), p.spec || '', { h: 'center', size: 8 });
      a++;
    }
    if (!s.props.length) { P.span(a, C(0), a, C(7), 'No mud checks on the reports of this interval.', { italic: true }); a++; }
    let b = top;
    P.head(b, C(8), C(12), 'Volume Accounting  bbl.'); ws.getRow(b).height = 28; b++;
    const vrow = (label, m3, o = {}) => { P.span(b, C(8), b, C(10), label, { bold: !!o.bold, fill: o.fill }); P.span(b, C(11), b, C(12), m3 === null || m3 === undefined ? null : bbl(m3), { fmt: VOL, bold: !!o.bold, fill: o.fill }); b++; };
    const V = s.vol;
    P.span(b, C(8), b, C(12), 'Volume added', { bold: true, fill: PALE, color: NAVY }); b++;
    vrow('Initial Volume (pits + hole)', V.initial_m3); vrow('Whole Mud received', V.whole_mud_m3); vrow('Water Added', V.water_m3); vrow('Base fluid Added', V.base_fluid_m3);
    vrow('Chemical Added', V.product_m3); vrow('Weight Material Added', V.weight_m3); vrow('Adjustments / influx', V.adjust_m3);
    vrow('Volume Built', V.built_m3, { bold: true }); vrow('Total Vol Handled', V.handled_m3, { bold: true, fill: GREY });
    P.span(b, C(8), b, C(12), 'Volume lost and sent out', { bold: true, fill: PALE, color: NAVY }); b++;
    for (const l of V.losses) vrow(l.label, l.m3);
    vrow('Total Mud Consumed', V.consumed_m3, { bold: true }); vrow('Vol Transferred out', V.sent_out_m3); vrow('Final Volume (pits + hole)', V.final_m3, { bold: true, fill: GREY });
    let c = top;
    P.head(c, C(13), C(14), 'Formation'); P.head(c, C(15), C(15), 'Top (ft)'); P.head(c, C(16), C(17), 'Lithology'); ws.getRow(c).height = 28; c++;
    for (const f of s.formations) { P.span(c, C(13), c, C(14), f.name); P.put(c, C(15), fr(f.top_m), { fmt: FTF, h: 'center' }); P.span(c, C(16), c, C(17), f.lithology); c++; }
    if (!s.formations.length) { P.span(c, C(13), c, C(17), 'No formation tops in the interval.', { italic: true, size: 8 }); c++; }
    c++;
    P.head(c, C(13), C(14), 'Solid Control Equipment'); P.head(c, C(15), C(16), 'Initial Screens'); P.head(c, C(17), C(17), 'Final Screens'); ws.getRow(c).height = 28; c++;
    for (const e of s.solids) { P.span(c, C(13), c, C(14), e.name); P.span(c, C(15), c, C(16), e.initial, { size: 8 }); P.put(c, C(17), e.final, { size: 8 }); c++; }
    if (!s.solids.length) { P.span(c, C(13), c, C(17), 'No solids control on the reports.', { italic: true, size: 8 }); c++; }
    c++;
    P.head(c, C(13), C(16), 'Time Distribution'); P.head(c, C(17), C(17), 'hr.'); c++;
    for (const t of s.time) { P.span(c, C(13), c, C(16), t.category); P.put(c, C(17), t.hours, { fmt: '0.0', h: 'center' }); c++; }
    if (s.time.length) { P.span(c, C(13), c, C(16), 'Total', { bold: true, fill: GREY }); P.put(c, C(17), sumOf(s.time.map((t) => t.hours)), { fmt: '0.0', h: 'center', bold: true, fill: GREY }); c++; }
    r = Math.max(a, b, c) + 1;

    // Interval cost summary.
    P.band(r, C(0), C(17), 'Interval Cost Summary'); r++;
    const tableHead = (first, cols) => { P.head(r, C(0), C(5), first); cols.forEach(([h, c0, c1]) => P.head(r, C(c0), C(c1), h)); ws.getRow(r).height = 28; r++; };
    tableHead('Products For Drilling Fluid', [['Unit\nSize', 6, 7], [`Unit\nPrice`, 8, 9], ['Units\nUsed', 10, 11], [`Total\nCost (${cur})`, 12, 13], ['Planned\nUnits', 14, 15], [`Planned\nCost (${cur})`, 16, 17]]);
    for (const p of s.products) {
      P.span(r, C(0), r, C(5), p.name); P.span(r, C(6), r, C(7), p.unit_size || '', { h: 'center' }); P.span(r, C(8), r, C(9), p.price, { fmt: COST });
      P.span(r, C(10), r, C(11), p.qty, { fmt: Q, h: 'center' }); P.span(r, C(12), r, C(13), p.cost, { fmt: COST });
      P.span(r, C(14), r, C(15), p.planned_qty, { fmt: Q, h: 'center' }); P.span(r, C(16), r, C(17), p.planned_cost, { fmt: COST }); r++;
    }
    if (!s.products.length) { P.span(r, C(0), r, C(17), 'No products used in this interval.', { italic: true }); r++; }
    r++;
    tableHead('Whole Mud Received (mud plant / other well)', [['Unit', 6, 7], [`Price\n${cur}/bbl`, 8, 9], ['Volume\nbbl', 10, 11], [`Total\nCost (${cur})`, 12, 13], ['Type', 14, 17]]);
    const fluidRow = (f, sign) => {
      P.span(r, C(0), r, C(5), f.label); P.span(r, C(6), r, C(7), 'bbl', { h: 'center' }); P.span(r, C(8), r, C(9), f.rate_m3 === null ? null : f.rate_m3 * BBL, { fmt: COST });
      P.span(r, C(10), r, C(11), sign * bbl(f.m3), { fmt: VOL }); P.span(r, C(12), r, C(13), sign * f.cost, { fmt: COST }); P.span(r, C(14), r, C(17), f.sub_type || '', { size: 8 }); r++;
    };
    s.fluids_in.forEach((f) => fluidRow(f, 1));
    s.fluids_out.forEach((f) => fluidRow({ ...f, label: `${f.label} (sent out)` }, -1));
    if (!s.fluids_in.length && !s.fluids_out.length) { P.span(r, C(0), r, C(17), 'No priced whole mud received or sent out in this interval.', { italic: true }); r++; }
    r++;
    tableHead('Engineering Service and Daily Services (18.0)', [['Type', 6, 7], [`Rate\n${cur}`, 8, 9], ['Days /\nQty', 10, 11], [`Total\nCost (${cur})`, 12, 13]]);
    for (const e of s.engineering) {
      P.span(r, C(0), r, C(5), e.description); P.span(r, C(6), r, C(7), e.kind, { h: 'center' }); P.span(r, C(8), r, C(9), e.rate, { fmt: COST });
      P.span(r, C(10), r, C(11), e.qty, { fmt: Q, h: 'center' }); P.span(r, C(12), r, C(13), e.cost, { fmt: COST }); r++;
    }
    if (!s.engineering.length) { P.span(r, C(0), r, C(13), 'No engineering or service charges in this interval.', { italic: true }); r++; }
    r++;
    // Section costs and the interval cost analysis.
    const k0 = r;
    P.head(r, C(0), C(8), `Section Costs (${cur})`); r++;
    const crow = (label, x, o = {}) => { P.span(r, C(0), r, C(5), label, { bold: !!o.bold, fill: o.fill }); P.span(r, C(6), r, C(8), x, { fmt: COST, bold: !!o.bold, fill: o.fill }); r++; };
    crow('Actual Product Cost', s.cost.product); crow('Planned Product Cost', s.cost.planned_product);
    crow('Actual Fluid Cost (received less sent out)', s.cost.fluid); crow('Actual Section Cost (Product + Fluid)', s.cost.section, { bold: true });
    crow('Engineering Service Cost', s.cost.engineering); crow('Total Interval Cost', s.cost.total, { bold: true, fill: PALE });
    let q = k0;
    P.head(q, C(9), C(17), 'Interval Cost Analysis'); q++;
    const arow = (label, x, fmt) => { P.span(q, C(9), q, C(14), label); P.span(q, C(15), q, C(17), x, { fmt }); q++; };
    arow(`Total Interval Product + Fluid Cost, ${cur}`, s.cost.section, COST);
    arow('Total New Volume Built, bbls', bbl(V.built_m3), VOL);
    arow('Total Volume Handled, bbls', bbl(V.handled_m3), VOL);
    arow('Volume Transferred out, bbls', bbl(V.sent_out_m3), VOL);
    arow('Net Volume used for this section, bbls', bbl(V.consumed_m3), VOL);
    arow(`Net Cost per bbl, ${cur}/bbl`, V.consumed_m3 > 0 ? s.cost.section / bbl(V.consumed_m3) : null, COST);
    arow(`Net Cost per foot, ${cur}/ft`, s.footage_m > 0 ? s.cost.section / ft(s.footage_m) : null, COST);
    r = Math.max(r, q) + 1;
    P.band(r, C(0), C(17), 'Lesson Learned'); r++;
    P.span(r, C(0), r + 3, C(17), (cover.lessons && cover.lessons[String(s.id ?? 'none')]) || '', { v: 'top', wrap: true }); r += 5;
    P.band(r, C(0), C(17), 'Interval Operational Summary'); r++;
    P.head(r, C(0), C(1), 'Date'); P.head(r, C(2), C(2), 'Report'); P.head(r, C(3), C(4), 'MD (ft)'); P.head(r, C(5), C(17), 'Operations'); r++;
    for (const o of s.ops) {
      const text = [o.activity, o.comments].filter(Boolean).join(' — ');
      P.span(r, C(0), r, C(1), dateOf(o.date), { h: 'center' }); P.put(r, C(2), o.report_no, { h: 'center' }); P.span(r, C(3), r, C(4), fr(o.md_m), { fmt: FTF, h: 'center' });
      P.span(r, C(5), r, C(17), text, { wrap: true, v: 'top', size: 9 });
      ws.getRow(r).height = Math.min(150, Math.max(15, 13 * Math.ceil((text.length || 1) / 150)));
      r++;
    }
    ws.pageSetup.printArea = `A1:T${r}`;
  }

  // ---------- Main List ----------
  {
    const ws = wb.addWorksheet('Main List'); page(ws, false);
    const P = painter(ws); P.widths(ws, [2, 22, 36, 16, 10, 14, 2]);
    P.span(1, 2, 1, 6, 'Main List · products of the well', { bold: true, size: 14, color: NAVY, fill: GREEN, h: 'center', border: 'medium' });
    ['Product Category', 'Company Brand name', 'Unit', 'Density S.G.', `Price ${cur}`].forEach((h, i) => P.head(2, 2 + i, 2 + i, h));
    let r = 3;
    for (const p of d.main_list) { [p.category || '', p.name, p.unit_size || '', p.sg, p.price].forEach((x, i) => P.put(r, 2 + i, x, { fmt: i === 4 ? COST : i === 3 ? '0.00' : undefined, h: i === 3 ? 'center' : undefined })); r++; }
    ws.pageSetup.printArea = `A1:G${r}`;
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const perms = { eowRecapSections: 'read', endOfWellRecapData: 'read', generateEndOfWellRecap: 'read', previewEndOfWellRecap: 'read' };
module.exports = { methods, perms, sizeIn, SHEETS_OF };
