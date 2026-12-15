'use strict';
const { sectionName } = require('./sections');
// Stage 2 sections of a daily mud report:
// 2.1 well information, 2.2 cased hole, 2.3 open hole, 2.4 bit, 2.5-2.7 drill string / BHA, 2.8 drilling parameters,
// 2.9 time distribution. All values canonical (m, mm, kg/m, kN, m/hr, mm²).
const { isBlank, num, str } = require('../stage1/core');
const BHA = require('../services/bha');
const WP = require('./wellprofile');

const ACTIVITIES = ['Drilling', 'Sliding', 'Reaming', 'Circulating', 'Tripping in', 'Tripping out', 'Running casing', 'Cementing', 'Logging', 'BOP / wellhead', 'Wait on cement', 'Coring', 'Fishing', 'Rig repair', 'Waiting', 'Other'];
// Time categories that count as drilling (on-bottom) time for the average ROP.
const DRILLING_CATS = ['Drilling', 'Sliding'];
const S2_COLS = ['dmr_no', 'report_time', 'engineer1_id', 'engineer2_id', 'operator_rep', 'contractor_rep', 'activity', 'md_m', 'tvd_m', 'inc_deg', 'azi_deg',
  'interval_id', 'interval_label', 'formation', 'npt_hours', 'bha_id', 'bit_depth_m', 'string_out', 'wob_min_kn', 'wob_max_kn', 'rpm_min', 'rpm_max', 'rop_min_mh', 'rop_max_mh',
  'drilling_hours', 'rot_weight_kn', 'so_weight_kn', 'pu_weight_kn', 'torque_on_knm', 'torque_off_knm'];
// 9.0 Drilling parameters: drilling (on-bottom) torque and off-bottom torque, in kN·m.
const V35_SQL = 'ALTER TABLE report_s2 ADD COLUMN torque_on_knm REAL; ALTER TABLE report_s2 ADD COLUMN torque_off_knm REAL;';
const TEXT = new Set(['dmr_no', 'report_time', 'operator_rep', 'contractor_rep', 'activity', 'interval_label', 'formation']);
const FT = 0.3048;

// "06:00" → minutes. "24:00" is allowed as the end of the day.
const minutes = (t) => { const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/); return m && Number(m[1]) <= 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null; };
function timeHours(r) {
  const a = minutes(r.from_time); let b = minutes(r.to_time);
  if (a === null || b === null) return num(r.hours);
  if (b <= a) b += 24 * 60; // past midnight
  return (b - a) / 60;
}

// Calculated values and checks for the Stage 2 sections. p is the payload (canonical units); ctx has prevMd, bha, etc.
// 5.0 BHA pulled out of the hole: the string out flag, or a bit depth of 0. Out of the hole, the bit depth is 0 and
// nothing is in the hole (no pipe capacity or displacement: the hole is full of mud).
const isOut = (p) => !!(p && (Number(p.string_out) === 1 || p.string_out === true || num(p.bit_depth_m) === 0));
function normOut(p) { return isOut(p) ? { ...p, string_out: 1, bit_depth_m: 0 } : { ...p, string_out: 0 }; }

function evaluate(p0, ctx) {
  const p = normOut(p0);
  const out = isOut(p);
  const errors = []; const warnings = []; const calc = {};
  const md = num(p.md_m);
  // 2.1 drilled depth: today's MD minus the previous report's MD.
  calc.drilled_m = md !== null && ctx.prevMd !== null && ctx.prevMd !== undefined ? md - ctx.prevMd : null;
  if (calc.drilled_m !== null && calc.drilled_m < 0) warnings.push({ section: '2.1', message: `MD is ${Math.abs(calc.drilled_m).toFixed(1)} m less than the previous report.` });
  if (md !== null && num(p.tvd_m) !== null && num(p.tvd_m) > md + 0.01) errors.push({ section: '2.1', message: 'TVD is greater than MD.' });
  if (num(p.inc_deg) !== null && (p.inc_deg < 0 || p.inc_deg > 180)) errors.push({ section: '2.1', message: 'Inclination must be 0 to 180°.' });
  if (num(p.azi_deg) !== null && (p.azi_deg < 0 || p.azi_deg >= 360)) errors.push({ section: '2.1', message: 'Azimuth must be 0 to less than 360°.' });
  if (num(p.npt_hours) !== null && (p.npt_hours < 0 || p.npt_hours > 24)) errors.push({ section: '2.1', message: 'NPT hours must be 0 to 24.' });
  if (p.engineer1_id && p.engineer1_id === p.engineer2_id) warnings.push({ section: '2.1', message: 'Engineer 1 and engineer 2 are the same person.' });

  // 2.2 cased hole: length = shoe - top; strings nested inside each other.
  calc.casing = (p.casing || []).map((c) => ({ length_m: num(c.shoe_md_m) !== null && num(c.top_md_m) !== null ? c.shoe_md_m - c.top_md_m : null }));
  (p.casing || []).forEach((c, i) => {
    const n = `Casing ${i + 1} (${c.description || 'no description'})`;
    if (isBlank(c.description)) errors.push({ section: '2.2', message: `Casing ${i + 1}: no description.` });
    if (num(c.od_mm) === null) errors.push({ section: '2.2', message: `${n}: no OD.` });
    if (num(c.id_mm) === null) warnings.push({ section: '2.2', message: `${n}: no ID.` });
    if (num(c.od_mm) !== null && num(c.id_mm) !== null && c.id_mm >= c.od_mm) errors.push({ section: '2.2', message: `${n}: ID is not smaller than OD.` });
    if (num(c.shoe_md_m) === null) errors.push({ section: '2.2', message: `${n}: no shoe depth.` });
    if (num(c.top_md_m) !== null && num(c.shoe_md_m) !== null && c.shoe_md_m <= c.top_md_m) errors.push({ section: '2.2', message: `${n}: shoe is not below the top.` });
    // Cemented: top of cement within the string, the hole it was run in larger than its OD.
    if (c.cemented) {
      const toc = num(c.toc_md_m);
      if (toc !== null && num(c.shoe_md_m) !== null && toc >= c.shoe_md_m) errors.push({ section: '2.2', message: `${n}: the top of cement must be above the shoe.` });
      if (toc !== null && num(c.top_md_m) !== null && toc < c.top_md_m - 0.01) warnings.push({ section: '2.2', message: `${n}: the top of cement is above the top of the string; the cement is counted from the top of the string.` });
      if (num(c.hole_mm) !== null && num(c.od_mm) !== null && c.hole_mm <= c.od_mm) errors.push({ section: '2.2', message: `${n}: the hole size must be larger than the casing OD.` });
    }
    if (md !== null && num(c.shoe_md_m) !== null && c.shoe_md_m > md + 0.01) errors.push({ section: '2.2', message: `${n}: shoe is below the current MD.` });
  });
  const bySize = [...(p.casing || [])].filter((c) => num(c.od_mm) !== null).sort((a, b) => b.od_mm - a.od_mm);
  for (let i = 1; i < bySize.length; i++) {
    const outer = bySize[i - 1]; const inner = bySize[i];
    if (num(outer.id_mm) !== null && inner.od_mm >= outer.id_mm) errors.push({ section: '2.2', message: `${inner.description} (OD) does not fit inside ${outer.description} (ID).` });
    if (num(outer.shoe_md_m) !== null && num(inner.shoe_md_m) !== null && inner.shoe_md_m < outer.shoe_md_m) warnings.push({ section: '2.2', message: `${inner.description} shoe is shallower than the ${outer.description} shoe.` });
  }
  const last = bySize.length ? bySize.reduce((a, c) => (num(c.shoe_md_m) !== null && (a === null || c.shoe_md_m > a.shoe_md_m) ? c : a), null) : null;
  calc.last_shoe_m = last ? last.shoe_md_m : null;

  // 3.1 Well profile: fluids other than mud over depth intervals.
  const wf = WP.checkWellFluids(p.well_fluids, md);
  errors.push(...wf.errors); warnings.push(...wf.warnings);

  // 2.3 open hole: interval length = end MD - start MD; volume = pi/4 × D² × L × (1 + washout/100).
  const oh = p.openhole || {};
  calc.oh_length_m = num(oh.end_md_m) !== null && num(oh.start_md_m) !== null ? oh.end_md_m - oh.start_md_m : null;
  const dM = num(oh.hole_size_mm) !== null ? oh.hole_size_mm / 1000 : null;
  calc.oh_volume_m3 = dM !== null && calc.oh_length_m !== null ? Math.PI / 4 * dM * dM * calc.oh_length_m : null;
  calc.oh_volume_washout_m3 = calc.oh_volume_m3 !== null ? calc.oh_volume_m3 * (1 + (num(oh.washout_pct) || 0) / 100) : null;
  if (calc.oh_length_m !== null && calc.oh_length_m < 0) errors.push({ section: '2.3', message: 'Open hole end MD is above its start MD.' });
  if (num(oh.washout_pct) !== null && (oh.washout_pct < 0 || oh.washout_pct > 200)) errors.push({ section: '2.3', message: 'Washout must be 0 to 200 %.' });
  // A cemented last casing: the open hole shown is the hole it was cemented in (e.g. 30" in 36" hole), no shoe / under-ream check.
  const cemented = !!(last && last.cemented);
  if (!cemented && calc.last_shoe_m !== null && num(oh.start_md_m) !== null && Math.abs(oh.start_md_m - calc.last_shoe_m) > 0.5) warnings.push({ section: '2.3', message: 'Open hole does not start at the last casing shoe.' });
  if (md !== null && num(oh.end_md_m) !== null && Math.abs(oh.end_md_m - md) > 0.5) warnings.push({ section: '2.3', message: 'Open hole end MD differs from the report MD.' });
  if (!cemented && last && num(last.id_mm) !== null && num(oh.hole_size_mm) !== null && oh.hole_size_mm > last.id_mm + 0.5) warnings.push({ section: '2.3', message: `Hole size is larger than the ${last.description} ID: an under-reamed section?` });

  // 2.4 bit: total flow area from the nozzles.
  const bit = p.bit || {};
  calc.tfa_mm2 = BHA.tfaMm2(bit.nozzles);
  if (num(bit.size_mm) !== null && num(oh.hole_size_mm) !== null && Math.abs(bit.size_mm - oh.hole_size_mm) > 0.5) warnings.push({ section: '2.4', message: 'Bit size differs from the open hole size.' });
  (bit.nozzles || []).forEach((z) => { if (num(z.size_32nd) !== null && (z.size_32nd < 6 || z.size_32nd > 32)) warnings.push({ section: '2.4', message: `Nozzle size ${z.size_32nd}/32" looks wrong.` }); });

  // 2.5-2.7 drill string: depths from the bit depth.
  const bitDepth = num(p.bit_depth_m) ?? md;
  if (out) {
    calc.string = { total_length_m: 0, bha_length_m: 0, air_weight_kg: 0, top_md_m: null, out: true };
  } else if (ctx.bha) {
    const s = BHA.stringDepths(ctx.bha.components, bitDepth);
    calc.string = { total_length_m: s.total_length_m, bha_length_m: s.bha_length_m, air_weight_kg: s.air_weight_kg, top_md_m: s.top_md_m };
    // Lengths in the depth unit of the well.
    const L = (m) => (ctx.depthFt ? `${(m / FT).toFixed(1)} ft` : `${m.toFixed(1)} m`);
    const fillC = s.fill_index >= 0 ? ctx.bha.components[s.fill_index] : null;
    if (bitDepth !== null && fillC && s.below_fill_m > bitDepth + 0.5) {
      warnings.push({ section: '2.5', message: `The components below "${fillC.description || 'To surface'}" (marked To surface) add up to ${L(s.below_fill_m)}, more than the bit depth of ${L(bitDepth)} by ${L(s.below_fill_m - bitDepth)}: check their lengths and quantities, or mark To surface on a component further down.` });
    } else if (bitDepth !== null && !fillC && Math.abs(s.total_length_m - bitDepth) > 0.5) {
      warnings.push({ section: '2.5', message: `The components of the string add up to ${L(s.total_length_m)}, but the bit is at ${L(bitDepth)} (${s.total_length_m > bitDepth ? `${L(s.total_length_m - bitDepth)} too long` : `${L(bitDepth - s.total_length_m)} short`}). Tick "To surface" on the drill pipe that reaches the rig floor: its length then follows the bit depth, and only the components below it count.` });
    }
    if (ctx.bha.status !== 'Approved') warnings.push({ section: '2.5', message: `BHA "${ctx.bha.name}" is not approved yet.` });
    const big = ctx.bha.components.find((c) => num(c.od_mm) !== null && num(oh.hole_size_mm) !== null && c.od_mm > oh.hole_size_mm + 0.5);
    if (big) errors.push({ section: '2.5', message: `${big.description} OD is larger than the hole size.` });
    const bitC = ctx.bha.components[0];
    if (bitC && bitC.component_type === 'Bit' && num(bitC.od_mm) !== null && num(bit.size_mm) !== null && Math.abs(bitC.od_mm - bit.size_mm) > 0.5) warnings.push({ section: '2.5', message: 'The BHA bit size differs from the bit information.' });
    for (const x of ctx.bha.check.issues.filter((i) => i.severity === 'error')) errors.push({ section: '2.5', message: `BHA component ${x.index + 1}: ${x.message}` });
  } else warnings.push({ section: '2.5', message: 'No drill string / BHA on this report.' });
  if (bitDepth !== null && md !== null && bitDepth > md + 0.01) errors.push({ section: '2.4', message: 'Bit depth is deeper than the drilled depth (MD of 1.0): correct the bit depth or the MD.' });

  // 2.9 time distribution: hours from the times; the day adds up to 24 hours.
  const times = (p.time || []).map((r) => ({ ...r, hours: timeHours(r) }));
  calc.time_hours = times.reduce((a, r) => a + (num(r.hours) || 0), 0);
  calc.npt_from_time = times.filter((r) => r.npt).reduce((a, r) => a + (num(r.hours) || 0), 0);
  calc.drilling_hours = times.filter((r) => DRILLING_CATS.includes(r.category)).reduce((a, r) => a + (num(r.hours) || 0), 0);
  if (times.length && Math.abs(calc.time_hours - 24) > 0.01) errors.push({ section: '2.9', message: `Time distribution adds up to ${calc.time_hours.toFixed(2)} h, not 24 h.` });
  times.forEach((r, i) => {
    if (num(r.hours) === null || r.hours <= 0) errors.push({ section: '2.9', message: `Time row ${i + 1}: no hours.` });
    if (i > 0 && minutes(r.from_time) !== null && minutes(times[i - 1].to_time) !== null && minutes(r.from_time) !== minutes(times[i - 1].to_time) % (24 * 60) && minutes(r.from_time) !== minutes(times[i - 1].to_time)) warnings.push({ section: '2.9', message: `Time row ${i + 1} does not start when row ${i} ends.` });
  });
  if (times.length && num(p.npt_hours) !== null && Math.abs(calc.npt_from_time - p.npt_hours) > 0.01) warnings.push({ section: '2.9', message: `NPT rows add up to ${calc.npt_from_time.toFixed(2)} h; the well information says ${p.npt_hours} h.` });

  // 2.8 drilling parameters: average ROP = drilled depth / drilling hours.
  const dh = times.length ? calc.drilling_hours : num(p.drilling_hours);
  calc.avg_rop_mh = calc.drilled_m !== null && dh ? calc.drilled_m / dh : null;
  for (const [a, b, label] of [['wob_min_kn', 'wob_max_kn', 'WOB'], ['rpm_min', 'rpm_max', 'RPM'], ['rop_min_mh', 'rop_max_mh', 'ROP']]) {
    if (num(p[a]) !== null && num(p[b]) !== null && p[a] > p[b]) errors.push({ section: '2.8', message: `${label}: minimum is more than maximum.` });
    if ((num(p[a]) !== null && p[a] < 0) || (num(p[b]) !== null && p[b] < 0)) errors.push({ section: '2.8', message: `${label} cannot be negative.` });
  }
  if (num(p.pump_pressure_kpa) !== null && p.pump_pressure_kpa < 0) errors.push({ section: '2.8', message: 'Pump pressure cannot be negative.' });
  if (num(p.pu_weight_kn) !== null && num(p.rot_weight_kn) !== null && p.pu_weight_kn < p.rot_weight_kn) warnings.push({ section: '2.8', message: 'Pick-up weight is less than the rotating weight.' });
  for (const [k, label] of [['torque_on_knm', 'Drilling torque'], ['torque_off_knm', 'Off-bottom torque']]) if (num(p[k]) !== null && p[k] < 0) errors.push({ section: '2.8', message: `${label} cannot be negative.` });
  if (num(p.torque_on_knm) !== null && num(p.torque_off_knm) !== null && p.torque_off_knm > p.torque_on_knm) warnings.push({ section: '2.8', message: 'Off-bottom torque is more than the drilling torque: check the two values (the drilling torque, on bottom, is usually the higher one).' });
  if (num(p.so_weight_kn) !== null && num(p.rot_weight_kn) !== null && p.so_weight_kn > p.rot_weight_kn) warnings.push({ section: '2.8', message: 'Slack-off weight is more than the rotating weight.' });
  return { errors, warnings, calc };
}

const methods = {
  // Everything the Stage 2 screens need for one report. Sections not saved yet are carried from the previous report.
  getReportS2(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const prev = this._get('SELECT * FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no < ?)) ORDER BY report_date DESC, report_no DESC LIMIT 1',
      [report.well_id, report.report_date, report.report_date, report.report_no]);
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const legacyM = (v) => (num(v) === null ? null : legacyFt ? v * FT : Number(v));
    let s2 = this._get('SELECT * FROM report_s2 WHERE report_id = ?', [reportId]);
    const prevS2 = prev ? this._get('SELECT * FROM report_s2 WHERE report_id = ?', [prev.id]) : null;
    const saved = !!s2;
    const source = saved ? reportId : null;
    const from = source || (prev && prevS2 ? prev.id : null);
    const carried = !saved && !!from;
    if (!s2) {
      // Out of the hole at the end of the previous report: this one starts out of the hole too.
      const keep = ['engineer1_id', 'engineer2_id', 'operator_rep', 'contractor_rep', 'interval_id', 'interval_label', 'formation', 'bha_id', 'string_out', 'wob_min_kn', 'wob_max_kn', 'rpm_min', 'rpm_max', 'rot_weight_kn', 'so_weight_kn', 'pu_weight_kn', 'torque_on_knm', 'torque_off_knm'];
      s2 = { report_id: reportId, ...(prevS2 ? Object.fromEntries(keep.map((k) => [k, prevS2[k]])) : {}) };
    }
    s2.string_out = isOut(s2);
    if (s2.string_out) s2.bit_depth_m = 0;
    if (s2.md_m === null || s2.md_m === undefined) s2.md_m = legacyM(report.md);
    if (s2.tvd_m === null || s2.tvd_m === undefined) s2.tvd_m = legacyM(report.tvd);
    if (isBlank(s2.activity)) s2.activity = report.activity;
    // 9.0 pump pressure: kept with the GENERATE DMR fields (one value for the report).
    const dmrRow = this._get('SELECT pump_pressure_kpa FROM report_dmr WHERE report_id = ?', [reportId]);
    s2.pump_pressure_kpa = dmrRow ? dmrRow.pump_pressure_kpa : null;
    const wellCode = this._scalar('SELECT well_code FROM wells WHERE id = ?', [report.well_id]);
    if (isBlank(s2.dmr_no)) s2.dmr_no = `DMR-${wellCode || report.well_id}-${String(report.report_no).padStart(3, '0')}`;
    const casing = from ? this._all('SELECT * FROM report_casing WHERE report_id = ? ORDER BY seq', [from]).map(({ id, report_id, ...c }) => ({ ...c, cemented: !!c.cemented })) : [];
    const wellFluids = from ? this._all('SELECT fluid, top_md_m, bottom_md_m, remarks FROM report_well_fluids WHERE report_id = ? ORDER BY seq', [from]) : [];
    const openhole = from ? this._get('SELECT * FROM report_openhole WHERE report_id = ?', [from]) || {} : {};
    const bit = from ? this._get('SELECT * FROM report_bit WHERE report_id = ?', [from]) || {} : {};
    bit.nozzles = bit.nozzles_json ? JSON.parse(bit.nozzles_json) : [];
    if (carried && openhole) { openhole.end_md_m = s2.md_m ?? openhole.end_md_m; delete openhole.report_id; }
    const time = source ? this._all('SELECT * FROM report_time WHERE report_id = ? ORDER BY seq', [reportId]) : [];
    const prevMd = prev ? (prevS2 && prevS2.md_m !== null ? prevS2.md_m : legacyM(prev.md)) : null;
    const wellId = report.well_id;
    const mud = this.currentMudProgramme ? this.currentMudProgramme(wellId) : null;
    const form = this.currentFormationSet ? this.currentFormationSet(wellId) : null;
    const prog = this.currentProgramme ? this.currentProgramme(wellId) : null;
    const lookups = {
      engineers: this.listEngineers({}).map((e) => ({ id: e.id, name: e.full_name, employee_id: e.employee_id, position: e.position })),
      intervals: mud ? mud.rows.map((r) => ({ id: r.id, label: `${r.hole_section}${r.mud_system ? ` · ${r.mud_system}` : ''}`, start_md_m: r.start_md_m, end_md_m: r.end_md_m })) : [],
      formations: form ? form.rows.map((r) => ({ name: r.name, top_md_m: r.top_md_m, base_md_m: r.base_md_m })) : [],
      holeSizes: prog ? prog.rows.filter((r) => num(r.hole_size_mm) !== null).map((r) => ({ label: r.hole_section, hole_size_mm: r.hole_size_mm, start_md_m: r.start_md_m, td_md_m: r.td_md_m, casing_size_mm: r.casing_size_mm })) : [],
      reps: this._all('SELECT DISTINCT operator_rep AS o, contractor_rep AS c FROM report_s2 rs JOIN reports r ON r.id = rs.report_id WHERE r.well_id = ?', [wellId]),
      bhas: this.listBhas({ wellId }),
      // 1.0 Current activity: the list, then the activities the user added on the reports (Build 82).
      activities: [...ACTIVITIES, ...this._all(`SELECT DISTINCT TRIM(activity) AS a FROM report_s2 WHERE activity IS NOT NULL AND TRIM(activity) <> ''`)
        .map((x) => x.a).filter((x) => !ACTIVITIES.some((y) => y.toLowerCase() === x.toLowerCase())).sort((a, b) => a.localeCompare(b))],
      // The list of activities and those typed on the time distribution of this well.
      timeCategories: [...ACTIVITIES, ...this._all(`SELECT DISTINCT t.category FROM report_time t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND t.category IS NOT NULL AND TRIM(t.category) <> ''`, [wellId])
        .map((x) => x.category.trim()).filter((x) => !ACTIVITIES.includes(x)).sort((a, b) => a.localeCompare(b))],
      otherFluids: WP.OTHER_FLUIDS,
    };
    const bitDepth = num(s2.bit_depth_m) ?? num(s2.md_m);
    const bha = s2.bha_id ? this.getBha(s2.bha_id, { bitDepthM: bitDepth }) : null;
    const well = this.getWellMaster ? this.getWellMaster(wellId) : null;
    const out = { report, well, s2, casing, openhole, bit, time, well_fluids: wellFluids, prev: prev ? { id: prev.id, report_no: prev.report_no, md_m: prevMd } : null, carried, lookups, bha, units: this.wellUnits(wellId) };
    out.check = evaluate({ ...s2, casing, openhole, bit, time, well_fluids: wellFluids }, { prevMd, bha, depthFt: /^ft/i.test(String((out.units.units || {}).depth || '')) });
    return out;
  },

  // Checks without saving (the "Validate well geometry & drill string" button).
  validateReportS2(reportId, p) {
    const ctx = this._s2ctx(reportId, p);
    return evaluate(p, ctx);
  },
  _s2ctx(reportId, p) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const prev = this._get('SELECT * FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no < ?)) ORDER BY report_date DESC, report_no DESC LIMIT 1',
      [report.well_id, report.report_date, report.report_date, report.report_no]);
    const legacyFt = (this.getSettings().depth_unit || 'm') === 'ft';
    const prevS2 = prev ? this._get('SELECT md_m FROM report_s2 WHERE report_id = ?', [prev.id]) : null;
    const prevMd = prev ? (prevS2 && prevS2.md_m !== null ? prevS2.md_m : num(prev.md) === null ? null : legacyFt ? prev.md * FT : prev.md) : null;
    const bitDepth = num(p.bit_depth_m) ?? num(p.md_m);
    const bha = p.bha_id ? this.getBha(Number(p.bha_id), { bitDepthM: bitDepth }) : null;
    if (p.bha_id && !bha) throw new Error('The BHA on this report no longer exists.');
    if (bha && bha.well_id !== report.well_id) throw new Error('That BHA belongs to another well. Copy it to this well first.');
    let depthFt = false; try { depthFt = /^ft/i.test(String(this.wellUnits(report.well_id).units.depth || '')); } catch (e) { depthFt = false; }
    return { report, prevMd, bha, legacyFt, depthFt };
  },

  // Saves every Stage 2 section of the report. strict: refuse when the checks find errors (Validate & Save).
  saveReportS2(reportId, p0, { strict = false } = {}) {
    const p = normOut(p0);
    const ctx = this._s2ctx(reportId, p);
    const res = evaluate(p, ctx);
    if (strict && res.errors.length) throw new Error(`Correct these before saving: ${res.errors.map((e) => `[${sectionName(e.section)}] ${e.message}`).join(' ')}`);
    return this._tx(() => {
      const vals = Object.fromEntries(S2_COLS.map((k) => [k, TEXT.has(k) ? str(p[k]) : ['engineer1_id', 'engineer2_id', 'interval_id', 'bha_id'].includes(k) ? (p[k] ? Number(p[k]) : null) : num(p[k])]));
      vals.drilling_hours = (p.time || []).length ? res.calc.drilling_hours : num(p.drilling_hours);
      const has = this._scalar('SELECT COUNT(*) FROM report_s2 WHERE report_id = ?', [reportId]);
      const validated = strict ? [new Date().toISOString().slice(0, 19).replace('T', ' '), this._user(), JSON.stringify({ warnings: res.warnings })] : [null, null, null];
      if (has) {
        this._run(`UPDATE report_s2 SET ${S2_COLS.map((k) => `${k} = ?`).join(', ')}, validated_at = ?, validated_by = ?, validation_json = ?, updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE report_id = ?`,
          [...S2_COLS.map((k) => vals[k]), ...validated, this._user(), reportId]);
      } else {
        this._run(`INSERT INTO report_s2(report_id, ${S2_COLS.join(', ')}, validated_at, validated_by, validation_json, created_by, updated_by) VALUES (?, ${S2_COLS.map(() => '?').join(', ')}, ?, ?, ?, ?, ?)`,
          [reportId, ...S2_COLS.map((k) => vals[k]), ...validated, this._user(), this._user()]);
      }
      this._run('DELETE FROM report_casing WHERE report_id = ?', [reportId]);
      (p.casing || []).filter((c) => !isBlank(c.description)).forEach((c, i) => this._run(`INSERT INTO report_casing(report_id, seq, casing_master_id, description, od_mm, weight_kgm, id_mm, grade, top_md_m, shoe_md_m, liner, cemented, toc_md_m, hole_mm)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [reportId, i + 1, c.casing_master_id ? Number(c.casing_master_id) : null, String(c.description).trim(), num(c.od_mm), num(c.weight_kgm), num(c.id_mm), str(c.grade), num(c.top_md_m), num(c.shoe_md_m), c.liner ? 1 : 0,
          c.cemented ? 1 : 0, c.cemented ? num(c.toc_md_m) : null, c.cemented ? num(c.hole_mm) : null]));
      this._run('DELETE FROM report_well_fluids WHERE report_id = ?', [reportId]);
      (p.well_fluids || []).map(WP.cleanWellFluid).filter((f) => f.fluid || f.top_md_m !== null || f.bottom_md_m !== null)
        .forEach((f, i) => this._run('INSERT INTO report_well_fluids(report_id, seq, fluid, top_md_m, bottom_md_m, remarks) VALUES (?,?,?,?,?,?)', [reportId, i + 1, f.fluid || 'Other fluid', f.top_md_m, f.bottom_md_m, f.remarks]));
      this._run('DELETE FROM report_openhole WHERE report_id = ?', [reportId]);
      const oh = p.openhole || {};
      this._run('INSERT INTO report_openhole(report_id, hole_size_mm, start_md_m, end_md_m, washout_pct) VALUES (?,?,?,?,?)', [reportId, num(oh.hole_size_mm), num(oh.start_md_m), num(oh.end_md_m), num(oh.washout_pct)]);
      this._run('DELETE FROM report_bit WHERE report_id = ?', [reportId]);
      const b = p.bit || {};
      const nozzles = (b.nozzles || []).filter((z) => num(z.size_32nd) !== null).map((z) => ({ count: num(z.count) ?? 1, size_32nd: num(z.size_32nd) }));
      this._run(`INSERT INTO report_bit(report_id, bit_no, manufacturer, bit_type, iadc_code, serial_no, size_mm, nozzles_json, tfa_mm2, depth_in_m, depth_out_m, hours, dull_grade)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [reportId, str(b.bit_no), str(b.manufacturer), str(b.bit_type), str(b.iadc_code), str(b.serial_no), num(b.size_mm), JSON.stringify(nozzles), nozzles.length ? BHA.tfaMm2(nozzles) : null, num(p.bit_depth_m) ?? num(p.md_m), num(p.md_m), num(b.hours), str(b.dull_grade)]);
      if (Object.prototype.hasOwnProperty.call(p, 'pump_pressure_kpa')) {
        this._run(`INSERT INTO report_dmr(report_id, pump_pressure_kpa, updated_at, updated_by) VALUES (?, ?, datetime('now','localtime'), ?)
          ON CONFLICT(report_id) DO UPDATE SET pump_pressure_kpa = excluded.pump_pressure_kpa`, [reportId, num(p.pump_pressure_kpa), this._user()]);
      }
      this._run('DELETE FROM report_time WHERE report_id = ?', [reportId]);
      (p.time || []).forEach((r, i) => this._run('INSERT INTO report_time(report_id, seq, from_time, to_time, hours, category, description, npt) VALUES (?,?,?,?,?,?,?,?)',
        [reportId, i + 1, str(r.from_time), str(r.to_time), timeHours(r), str(r.category), str(r.description), r.npt ? 1 : 0]));
      // Keep the report list (legacy columns, in the legacy depth unit) in step.
      const toLegacy = (m) => (m === null ? null : ctx.legacyFt ? m / FT : m);
      const eng = vals.engineer1_id ? this._scalar('SELECT full_name FROM personnel WHERE id = ?', [vals.engineer1_id]) : null;
      this._run('UPDATE reports SET md = ?, tvd = ?, activity = COALESCE(?, activity), engineer = COALESCE(?, engineer), updated_at = datetime(\'now\',\'localtime\') WHERE id = ?',
        [toLegacy(vals.md_m), toLegacy(vals.tvd_m), vals.activity, eng, reportId]);
      this._audit({ well_id: ctx.report.well_id, module: 'dmr', action: strict ? 'validate-save-s2' : 'save-s2', entity: 'reports', entity_id: reportId, details: { errors: res.errors.length, warnings: res.warnings.length } });
      return { saved: true, ...res };
    });
  },
};

const perms = { getReportS2: 'read', validateReportS2: 'read', saveReportS2: 'edit' };
const V32_SQL = 'ALTER TABLE report_s2 ADD COLUMN string_out INTEGER;';
module.exports = { V32_SQL, V35_SQL, isOut,  methods, perms, evaluate, ACTIVITIES, timeHours };
