'use strict';
// GENERATE DMR: the daily report in the company's Excel format (the WBM or the OBM layout, from the report's mud
// type), filled from the report's data: header, drill string, casing, bit, active system volume balance, volume
// summary, mud checks with the plan, product usage, hydraulics, pumps, solids control, costs, engineers, and the
// inventory page. Values are written as text with the decimals of the format, in oilfield units (ft, in, bbl, ppg,
// psi, lb/100ft2, °F, lb/bbl, gpm, lbf), whatever units the program shows.
// The few things the program has nowhere else (project ID, recommended treatment, operational comments, pump
// pressure, BHCT, engineering and services charges) are kept per report in report_dmr.
const fs = require('fs');
const path = require('path');
const { num, str } = require('../stage1/core');
const { Workbook } = require('../services/xlsxfill');
const { placePictures } = require('../services/xlsxlogo');
const { sheetHtml } = require('../services/xlsxhtml');
const MudCalc = require('../services/mudcalc');
const RichText = require('../services/richtext');
const CONV = require('./conversion');

const V19_SQL = `
CREATE TABLE report_dmr (
  report_id        INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  project_id       TEXT,
  treatment        TEXT,
  comments         TEXT,
  pump_pressure_kpa REAL,
  bhct_c           REAL,
  engineering_json TEXT,
  services_json    TEXT,
  updated_at       TEXT,
  updated_by       TEXT
);
`;

// Version 27: the 17.0 remarks with their formatting (font, size, colour…), as clean HTML; the plain text stays in
// treatment / comments.
const V27_SQL = 'ALTER TABLE report_dmr ADD COLUMN treatment_html TEXT; ALTER TABLE report_dmr ADD COLUMN comments_html TEXT;';

// Version 39 (Build 90): the daily mud engineer (ME) service rate of the report, typed in the Report header. The
// mud engineer service lines of 18.0 take it as their rate, unless a line has a rate of its own (rate_manual).
const V39_SQL = 'ALTER TABLE report_dmr ADD COLUMN me_rate REAL;';

// ---------- units and text ----------
const FT = 0.3048; const IN = 25.4; const BBL = 0.158987294928; const BBL_M3 = BBL; const PPG = 119.826427; const LB100 = 0.4788026;
const PSI = 6.894757293; const PPB = 2.853010174; const GPM = 0.003785411784; const HP = 0.745699872; const LBF = 224.808943;
const ft = (m) => (num(m) === null ? null : m / FT);
const inch = (mm) => (num(mm) === null ? null : mm / IN);
const bbl = (m3) => (num(m3) === null ? null : m3 / BBL);
const ppg = (k) => (num(k) === null ? null : k / PPG);
const lb100 = (pa) => (num(pa) === null ? null : pa / LB100);
const psi = (kpa) => (num(kpa) === null ? null : kpa / PSI);
const lbbbl = (k) => (num(k) === null ? null : k / PPB);
const degF = (c) => (num(c) === null ? null : c * 9 / 5 + 32);
const lbf = (kn) => (num(kn) === null ? null : kn * LBF);
const cake32 = (mm) => (num(mm) === null ? null : mm / IN * 32);

// Number as text with fixed decimals ("-0.00" written as "0.00"); blank when there is no value.
function f(v, dp = 2) {
  const n = num(v);
  if (n === null) return '';
  const s = n.toFixed(dp);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}
const f0 = (v) => f(v, 0);
const pair = (a, b, dpa = 1, dpb = dpa) => (num(a) === null && num(b) === null ? '' : `${f(a, dpa) || '-'}/${f(b, dpb) || '-'}`);
// Plan range as MUDPRO prints it: "min - max" (also when equal), "- max" or "min -" when only one is given.
const range = (lo, hi, dp) => {
  const a = num(lo); const z = num(hi);
  if (a === null && z === null) return '';
  return `${f(a, dp)} - ${f(z, dp)}`.trim();
};
// A drilling parameter: the value, or "min - max" when both are given and differ.
const param = (lo, hi, dp) => {
  const a = num(lo); const z = num(hi);
  if (a === null && z === null) return '';
  if (a === null || z === null || Math.abs(a - z) < 1e-9) return f(a ?? z, dp);
  return `${f(a, dp)} - ${f(z, dp)}`;
};
// Pack size as MUDPRO writes it: "25.00 KG", "1.00 TON", "55.00 GAL", "12.00 Hrs".
const UNIT_TXT = { t: 'TON', tonne: 'TON', ton: 'TON', mt: 'TON', kg: 'KG', lb: 'LB', lbs: 'LB', gal: 'GAL', bbl: 'BBL', l: 'L', m3: 'M3', sx: 'SX', h: 'Hrs', hr: 'Hrs', hrs: 'Hrs', hour: 'Hrs', hours: 'Hrs', day: 'Days', days: 'Days', ea: 'EA', each: 'EA' };
const unitTxt = (u) => { const k = String(u || '').trim(); return UNIT_TXT[k.toLowerCase()] || k.toUpperCase(); };
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base', numeric: true });
function mdy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : '';
}
const sum = (xs) => xs.reduce((a, b) => a + (num(b) || 0), 0);
// The DMR shows no zeros, so it reads clean: a cell whose value is zero ("0", "0.00", "0/0.0", "0.00 - 0.00") is left
// blank; in a cell of several values ("1264.00/0.00", gels "10/0/0") a zero value is shown as "-". Text is untouched.
const NUM = /^-?\d[\d,]*(\.\d+)?$/;
const isZero = (p) => NUM.test(p.trim()) && Number(p.trim().replace(/,/g, '')) === 0;
function noZero(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v === 0 ? '' : v;
  const str0 = String(v); const t = str0.trim();
  if (!t || !/\d/.test(t) || !/^[-\d.,\s/]+$/.test(t)) return str0;
  if (isZero(t)) return '';
  const empty = (p) => isZero(p) || !p.trim() || p.trim() === '-';
  if (t.includes('/')) { const parts = t.split('/'); return parts.every(empty) ? '' : parts.map((p) => (isZero(p) ? '-' : p)).join('/'); }
  if (t.includes(' - ')) { const parts = t.split(' - '); return parts.every(empty) ? '' : parts.map((p) => (isZero(p) ? '' : p.trim())).join(' - ').trim(); }
  return str0;
}

// ---------- layout ----------
const TEMPLATES = { WBM: 'dmr-wbm.xlsx', OBM: 'dmr-obm.xlsx' };
// The sheet of the second fluid of 10.0 (Build 82).
const PAGE2 = 'DMR Fluid 2';
const formatFor = (fluidType) => (String(fluidType || '').toUpperCase() === 'WBM' ? 'WBM' : 'OBM');
const CHECK_COLS = ['P', 'U', 'Z'];
const PUMP_COLS = ['L', 'R', 'X', 'AD'];
const HYD_COLS = ['I', 'L', 'P', 'U', 'Z', 'AE'];
// Losses of the active system: row of the DMR and the 14.0 loss types it holds ("Others" takes the rest).
const LOSS_ROWS = [
  [24, ['Shakers / hydroclones']], [25, ['Cuttings retention']], [26, ['Centrifuge', 'Solids control']], [27, ['Evaporation']],
  [28, ['Dumped']], [29, ['Formation (downhole)', 'Downhole']], [30, ['Pit cleaning']], [31, ['Tripping']],
];
// Rows of the mud properties checked against the mud programme, per layout (outside = red bold).
const SPEC_ROWS = {
  OBM: { mw: 41, fv: 42, pv: 44, yp: 45, gel10s: 49, gel10m: 49, hthp_fl: 51, total_solids: 53, ratio: 56, lime: 58, cl: 59, es: 67, lgs_vol: 75 },
  WBM: { mw: 41, fv: 42, pv: 44, yp: 45, gel10s: 49, gel10m: 49, api_fl: 50, hthp_fl: 53, total_solids: 55, mbt: 59, ph: 60, ca: 64, cl: 65, lgs_vol: 76 },
};
const DOWNHOLE = new Set(['Formation (downhole)', 'Downhole', 'Left in hole', 'Left behind casing']);

// ---------- saved DMR data ----------
function cleanLines(v) {
  let a = v;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  // rate_manual (Build 90): a mud engineer service line with a rate of its own, which the ME service rate of the
  // Report header does not change.
  return a.map((l) => { const sid = num(l && l.section_id); return { description: str(l && l.description), section_id: sid !== null && sid > 0 ? sid : null, qty: num(l && l.qty), rate: num(l && l.rate), ...(l && l.rate_manual ? { rate_manual: true } : {}) }; })
    .filter((l) => l.description || l.qty !== null || l.rate !== null);
}
const lineCost = (l) => (l.qty !== null && l.rate !== null ? l.qty * l.rate : null);
// The same service on every report: the description, ignoring case and spaces.
const lineKey = (d) => String(d || '').trim().replace(/\s+/g, ' ').toLowerCase();
// The hole section a line is charged to: the one picked, else the section of its report.
const lineSection = (l, report) => l.section_id ?? (report && report.section_id ? Number(report.section_id) : null);

const methods = {
  // Reports of the well up to and including this one, in order.
  _dmrReportsTo(report, sectionOnly = false) {
    const args = [report.well_id, report.report_date, report.report_date, report.report_no];
    let sql = 'SELECT * FROM reports WHERE well_id = ? AND (report_date < ? OR (report_date = ? AND report_no <= ?))';
    if (sectionOnly) { sql += report.section_id ? ' AND section_id = ?' : ' AND section_id IS NULL'; if (report.section_id) args.push(report.section_id); }
    return this._all(`${sql} ORDER BY report_date, report_no`, args);
  },

  _dmrRow(reportId) {
    const r = this._get('SELECT * FROM report_dmr WHERE report_id = ?', [reportId]);
    return r ? { ...r, engineering: cleanLines(r.engineering_json), services: cleanLines(r.services_json) } : null;
  },

  // The GENERATE DMR page: what is saved for the report (else carried from the previous report: project ID,
  // engineering and services lines), the format, and text the comments can start from.
  getDmr(reportId) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const well = this.getWellMaster ? this.getWellMaster(report.well_id) : this.getWell(report.well_id);
    const saved = this._dmrRow(reportId);
    const prevRow = saved ? null : this._get(`SELECT d.* FROM report_dmr d JOIN reports r ON r.id = d.report_id WHERE r.well_id = ?
      AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?)) ORDER BY r.report_date DESC, r.report_no DESC LIMIT 1`,
    [report.well_id, report.report_date, report.report_date, report.report_no]);
    const prev = prevRow ? this._dmrRow(prevRow.report_id) : null;
    const charge = this._engChargeOn(report.well_id, report.report_date);
    const auto = saved && saved.me_rate_manual ? null : charge;
    const atRate = (ls) => (auto ? ls.map((l) => (l.rate_manual ? l : { ...l, rate: auto.rate })) : ls);
    const mud = this._get('SELECT fluid_type, fluid2_json FROM report_mud WHERE report_id = ?', [reportId]);
    const fluidType = (mud && mud.fluid_type) || report.mud_type || null;
    let f2 = null;
    try { f2 = mud && mud.fluid2_json ? JSON.parse(mud.fluid2_json) : null; } catch (e) { f2 = null; }
    return {
      report: { id: report.id, well_id: report.well_id, report_no: report.report_no, report_date: report.report_date, well_name: well ? well.name : null },
      fluid_type: fluidType, format: formatFor(fluidType), saved: !!saved, carried: !saved && !!prev,
      // The second fluid of 10.0 (Build 82: printed on the DMR).
      fluid2: f2 && (f2.checks || []).length ? { fluid_type: f2.fluid_type, checks: f2.checks.length, format: formatFor(f2.fluid_type) } : null,
      project_id: saved ? saved.project_id : (prev && prev.project_id) || (well && well.contract_ref) || null,
      treatment: saved ? saved.treatment : null, comments: saved ? saved.comments : null,
      treatment_html: saved ? saved.treatment_html || null : null, comments_html: saved ? saved.comments_html || null : null,
      pump_pressure_kpa: saved ? saved.pump_pressure_kpa : null, bhct_c: saved ? saved.bhct_c : null,
      // Build 90: the daily ME service rate (Report header), carried from the previous report until it is changed.
      // Build 91: with a validated monthly engineering charge, its rate per day, unless one was typed on the report.
      me_rate: auto ? auto.rate : saved ? num(saved.me_rate) : prev ? num(prev.me_rate) : null,
      me_rate_manual: !!(saved && saved.me_rate_manual), me_charge: charge,
      // Lines carried from the previous report are charged to the section of this report.
      engineering: atRate(saved ? saved.engineering : prev ? prev.engineering.map((l) => ({ ...l, section_id: report.section_id || l.section_id })) : []),
      services: saved ? saved.services : prev ? prev.services.map((l) => ({ ...l, qty: null, section_id: report.section_id || l.section_id })) : [],
      // 18.0: the hole sections of the well to charge a line to, and the days / quantity of each service on the
      // earlier reports (cumulative = these + this report).
      sections: this._all('SELECT id, hole_size, casing_size FROM sections WHERE well_id = ? ORDER BY sort, id', [report.well_id]).map((s) => ({ id: s.id, label: s.hole_size })),
      section_id: report.section_id || null,
      prior: this._dmrPrior(report),
      suggest: this._dmrSuggest(report),
      currency: this._recapCurrency(report.well_id),
      updated_at: saved ? saved.updated_at : null, updated_by: saved ? saved.updated_by : null,
    };
  },

  // Days (engineering) and quantities (services) of each service on the reports of the well before this one, in
  // total and by the hole section charged: { engineering: { key: { qty, by: { sectionId: qty } } }, services: ... }.
  _dmrPrior(report) {
    const out = { engineering: {}, services: {} };
    const rows = this._all(`SELECT d.engineering_json, d.services_json, r.section_id FROM report_dmr d JOIN reports r ON r.id = d.report_id
      WHERE r.well_id = ? AND r.id <> ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no < ?))`, [report.well_id, report.id, report.report_date, report.report_date, report.report_no]);
    for (const r of rows) {
      for (const k of ['engineering', 'services']) {
        for (const l of cleanLines(r[`${k}_json`])) {
          const key = lineKey(l.description); if (!key || l.qty === null) continue;
          const e = out[k][key] || (out[k][key] = { qty: 0, by: {}, name: String(l.description).trim().replace(/\s+/g, ' ') });
          e.qty += l.qty;
          const s = lineSection(l, r); const sk = s === null ? 'none' : String(s);
          e.by[sk] = (e.by[sk] || 0) + l.qty;
        }
      }
    }
    return out;
  },

  // Starting text for the comments (the time breakdown) and the treatment (products added and fluid moved).
  _dmrSuggest(report) {
    const time = this._all('SELECT * FROM report_time WHERE report_id = ? ORDER BY seq', [report.id]);
    const comments = time.map((t) => `- ${num(t.hours) !== null ? `${f(t.hours, 1)} h ` : ''}${[t.category, t.description].filter(Boolean).join(': ')}`).join('\n');
    const lines = [];
    const prods = new Map(this._all('SELECT id, name, unit FROM products').map((p) => [p.id, p]));
    const cons = this._all(`SELECT t.product_id, t.qty, t.pit_id, t.grp, t.system, COALESCE(p.name, t.pit_label) AS pit FROM report_inventory_tx t LEFT JOIN mud_pits p ON p.id = t.pit_id
      WHERE t.report_id = ? AND t.tx_type = 'consumption' ORDER BY t.seq`, [report.id]);
    // A consumption split over tanks is one line: "Added 60 sack Barite to the active system (Active 1, Suction 1)".
    const groups = [];
    for (const c of cons) {
      const g = c.grp && groups.find((x) => x.grp === c.grp);
      if (g) { g.qty += num(c.qty) || 0; if (c.pit) g.pits.push(c.pit); } else groups.push({ ...c, qty: num(c.qty) || 0, pits: c.pit ? [c.pit] : [] });
    }
    const q = (v) => f(v, Math.abs(v % 1) > 1e-9 ? 2 : 0);
    for (const c of groups) {
      const p = prods.get(c.product_id); if (!p) continue;
      const where = c.system && c.pits.length > 1 ? ` to the ${c.system} system (${c.pits.join(', ')})` : c.pits.length ? ` to ${c.pits.join(', ')}` : c.system ? ` to the ${c.system} system` : '';
      lines.push(`- Added ${q(c.qty)} ${p.unit || ''} ${p.name}${where}`.replace(/\s+/g, ' '));
    }
    const fx = this._all("SELECT * FROM report_fluid_tx WHERE report_id = ? AND tx_type IN ('receipt','transfer_out') ORDER BY seq", [report.id]);
    for (const t of fx) {
      const what = t.fluid_label || t.sub_type || 'fluid';
      const dv = (this._wellDecimals ? this._wellDecimals(report.well_id).volume : null) ?? 2;
      lines.push(t.tx_type === 'receipt' ? `- Received ${f(bbl(t.volume_m3), dv)} bbl ${what}` : `- Sent out ${f(bbl(t.volume_m3), dv)} bbl ${what} (${t.sub_type || 'transfer out'})`);
    }
    return { comments, treatment: lines.join('\n') };
  },

  // Saves the fields given and keeps the others: the GENERATE DMR page saves project ID, pump pressure and BHCT,
  // 17.0 User remarks the treatment and comments, 18.0 Daily service charges the engineering and services lines.
  saveDmr(reportId, d0 = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const cur = this.getDmr(reportId);
    const d = {};
    for (const k of ['project_id', 'treatment', 'comments', 'treatment_html', 'comments_html', 'pump_pressure_kpa', 'bhct_c', 'engineering', 'services', 'me_rate']) d[k] = d0 && Object.prototype.hasOwnProperty.call(d0, k) ? d0[k] : cur[k];
    // Formatted remarks: kept as clean HTML (only the formatting the editor offers) and as plain text. HTML given (a
    // string) wins; plain text given without its HTML drops the formatting.
    for (const k of ['treatment', 'comments']) {
      const hk = `${k}_html`;
      const given = d0 && typeof d0[hk] === 'string';
      if (given) {
        const runs = RichText.parse(d[hk]);
        d[k] = runs.length ? RichText.plain(runs) : null;
        d[hk] = runs.length && RichText.formatted(d[hk]) ? RichText.sanitize(d[hk]) : null;
      } else if (d0 && Object.prototype.hasOwnProperty.call(d0, k)) d[hk] = null;
    }
    const pp = num(d.pump_pressure_kpa); const bhct = num(d.bhct_c);
    if (pp !== null && pp < 0) throw new Error('Pump pressure cannot be negative.');
    if (bhct !== null && (bhct < -50 || bhct > 400)) throw new Error('BHCT looks wrong (must be -50 to 400 °C).');
    let meRate = num(d.me_rate);
    // Build 91: typed on the report (manual; with no ME rate, typed on its lines), or the rate of the monthly engineering charge.
    const charge = cur.me_charge;
    const given = d0 && Object.prototype.hasOwnProperty.call(d0, 'me_rate');
    const manual = d0 && d0.me_rate_manual !== undefined ? !!d0.me_rate_manual : given ? meRate !== null && !(charge && Math.abs(meRate - charge.rate) < 1e-6) : cur.me_rate_manual;
    if (!manual && charge) meRate = charge.rate;
    if (meRate !== null && meRate < 0) throw new Error('The ME service rate cannot be negative.');
    const eng = cleanLines(d.engineering); const svc = cleanLines(d.services);
    // Build 90: the mud engineer service lines take the ME service rate of the day, unless a line has its own rate.
    if (meRate !== null) for (const l of eng) if (!l.rate_manual) l.rate = meRate;
    for (const l of [...eng, ...svc]) {
      if ((l.qty !== null && l.qty < 0) || (l.rate !== null && l.rate < 0)) throw new Error('Quantities and rates cannot be negative.');
      if (!l.description) throw new Error('Every engineering and services line needs a description.');
    }
    const secIds = new Set(this._all('SELECT id FROM sections WHERE well_id = ?', [report.well_id]).map((s) => s.id));
    for (const l of [...eng, ...svc]) if (l.section_id !== null && !secIds.has(l.section_id)) throw new Error(`"${l.description}": the section picked is not a section of this well.`);
    if (eng.length > 5) throw new Error('At most 5 engineering lines (the format has 5 rows).');
    if (svc.length > 9) throw new Error('At most 9 services lines (the format has 9 rows).');
    return this._tx(() => {
      this._run(`INSERT INTO report_dmr(report_id, project_id, treatment, comments, treatment_html, comments_html, pump_pressure_kpa, bhct_c, engineering_json, services_json, me_rate, me_rate_manual, updated_at, updated_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?, datetime('now','localtime'), ?)
        ON CONFLICT(report_id) DO UPDATE SET project_id = excluded.project_id, treatment = excluded.treatment, comments = excluded.comments,
          treatment_html = excluded.treatment_html, comments_html = excluded.comments_html,
          pump_pressure_kpa = excluded.pump_pressure_kpa, bhct_c = excluded.bhct_c, engineering_json = excluded.engineering_json,
          services_json = excluded.services_json, me_rate = excluded.me_rate, me_rate_manual = excluded.me_rate_manual, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [reportId, str(d.project_id), str(d.treatment), str(d.comments), str(d.treatment_html), str(d.comments_html), pp, bhct, JSON.stringify(eng), JSON.stringify(svc), meRate, manual ? 1 : 0, this._user()]);
      this._audit({ well_id: report.well_id, module: 'dmr', action: 'save-dmr', entity: 'reports', entity_id: reportId, details: { engineering: eng.length, services: svc.length, me_rate: meRate } });
      return { saved: true, me_rate: meRate, me_rate_manual: manual, engineering: eng };
    });
  },

  // Active system volume balance of one report (m3), from 14.0: the pits that are active (by the role at the start
  // for the starting volume, at the end for the final volume) and the hole.
  _dmrVolumes(reportId) {
    const fl = this.getReportFluids(reportId);
    const c = fl.check || {};
    const locs = c.locations || [];
    const sys = new Map(locs.map((l) => [String(l.key), l.system === 'hole' ? 'active' : l.system]));
    // Losses from the Active / Reserve system are counted on the tanks they are taken from.
    const isSys = (t) => t.tx_type === 'loss' && /^sys:/.test(String(t.from_loc || ''));
    const before = new Map(locs.map((l) => [String(l.key), l.kind === 'hole' ? 'active' : (l.system_before || l.system)]));
    const isA = (k) => sys.get(String(k)) === 'active';
    const act = locs.filter((l) => isA(l.key));
    const res = locs.filter((l) => sys.get(String(l.key)) === 'reserve');
    const S = (ls, k) => sum(ls.map((l) => l[k]));
    const start = sum(locs.filter((l) => before.get(String(l.key)) === 'active').map((l) => l.opening_m3));
    const final = S(act, 'closing_m3');
    // Build 84: the lines of a mud conversion (left out of the 14.0 list) count too: the old mud dumped or sent back
    // from the hole and the active pits is booked as such, not as a transfer to the reserve.
    const convTx = this._all('SELECT * FROM report_fluid_tx WHERE report_id = ? ORDER BY seq', [reportId]).filter((t) => CONV.isConv(t));
    const tx = [...(fl.tx || []).filter((t) => !isSys(t)), ...(c.sys_tx || []), ...convTx.filter((t) => t.tx_type === 'loss')];
    // Moves between the active system and the rest (reserve pits, other locations).
    let fromRes = 0; let toRes = 0;
    for (const t of tx) {
      if (t.tx_type !== 'transfer') continue;
      const a = isA(t.from_loc); const b = isA(t.to_loc);
      if (!a && b) fromRes += num(t.volume_m3) || 0;
      else if (a && !b) toRes += num(t.volume_m3) || 0;
    }
    // Hole fill from a pit outside the active system, pits that changed role, adjustments.
    for (const l of locs) {
      const k = String(l.key);
      if (!isA(k) && num(l.fill)) { if (l.fill < 0) fromRes += -l.fill; else toRes += l.fill; }
      if (l.kind === 'pit' && before.get(k) !== sys.get(k)) {
        if (sys.get(k) === 'active') fromRes += num(l.opening_m3) || 0;
        else if (before.get(k) === 'active') toRes += num(l.opening_m3) || 0;
      }
      if (isA(k) && num(l.adj)) { if (l.adj > 0) fromRes += l.adj; else toRes += -l.adj; }
    }
    // Build 82: whole mud received today into a tank outside the active system (a reserve pit, a storage tank) and moved
    // into the active system the same day is booked as received whole mud, not as fluid from the reserve, so the whole
    // volume received and used shows as Whole Fluid Addition.
    let wholeVia = 0; const viaByFluid = {};
    for (const l of locs) {
      const k = String(l.key);
      if (isA(k) || !(num(l.whole_mud) > 0)) continue;
      let toAct = 0;
      for (const t of tx) if (t.tx_type === 'transfer' && String(t.from_loc) === k && isA(t.to_loc)) toAct += num(t.volume_m3) || 0;
      if (num(l.fill) < 0) toAct += -l.fill;
      const v = Math.min(num(l.whole_mud), toAct, fromRes - wholeVia);
      if (!(v > 0)) continue;
      wholeVia += v;
      // The fluid it was: the whole mud of the fluid master received into that tank today, pro rata.
      const rec = [];
      for (const t of fl.tx || []) {
        if (t.tx_type !== 'receipt' || !t.fluid_id) continue;
        const parts = Array.isArray(t.dist) && t.dist.length ? t.dist : [{ to_loc: t.to_loc, volume_m3: t.volume_m3 }];
        for (const d of parts) if (String(d.to_loc) === k) rec.push({ fluid_id: t.fluid_id, volume_m3: num(d.volume_m3) || 0 });
      }
      const tot = sum(rec.map((t) => t.volume_m3));
      for (const t of rec) if (tot > 0) viaByFluid[t.fluid_id] = (viaByFluid[t.fluid_id] || 0) + v * t.volume_m3 / tot;
    }
    fromRes -= wholeVia;
    // Build 84: the new mud a conversion puts straight into a reserve pit is booked, as MUDPRO does, as whole mud built in
    // the active system and transferred to the reserve, so Whole Fluid Addition shows all the whole mud received.
    let convRes = 0;
    for (const t of convTx) {
      if (t.tx_type !== 'receipt' || /h$/.test(String(t.grp || ''))) continue;
      const parts = (() => { try { const d = typeof t.dist === 'string' ? JSON.parse(t.dist) : t.dist; return Array.isArray(d) && d.length ? d : null; } catch (e) { return null; } })() || [{ to_loc: t.to_loc, volume_m3: t.volume_m3 }];
      for (const d of parts) if (d.to_loc !== null && d.to_loc !== undefined && sys.get(String(d.to_loc)) === 'reserve') convRes += num(d.volume_m3) || 0;
    }
    const losses = {};
    for (const t of tx) if (t.tx_type === 'loss' && isA(t.from_loc)) losses[t.sub_type] = (losses[t.sub_type] || 0) + (num(t.volume_m3) || 0);
    const lossRows = {};
    let lossTotal = 0;
    for (const [row, types] of LOSS_ROWS) { lossRows[row] = sum(types.map((t) => losses[t])); lossTotal += lossRows[row]; }
    lossRows[32] = sum(Object.entries(losses).filter(([k]) => !LOSS_ROWS.some(([, ts]) => ts.includes(k))).map(([, v]) => v));
    lossTotal += lossRows[32];
    const add = { product: S(act, 'product'), weight: S(act, 'weight'), base: S(act, 'base_fluid'), water: S(act, 'water'), whole: S(act, 'whole_mud') + S(act, 'built') + wholeVia + convRes };
    toRes += convRes;
    // Mixing (13.0) is done in the active system, as MUDPRO books it: what a mix of the Active system puts into a
    // reserve tank is built in the active system and transferred to the reserve.
    const viaActive = new Map();
    for (const m of fl.mixes || []) {
      if (m.system === 'reserve') continue;
      for (const t of m.transfers || []) { const k = String(t.to); if (t.to === null || t.to === undefined || isA(k)) continue; viaActive.set(k, (viaActive.get(k) || 0) + (num(t.volume_m3) || 0)); }
    }
    let mixedOut = 0;
    for (const l of res) {
      const v = viaActive.get(String(l.key)) || 0;
      const builtL = ['water', 'product', 'weight', 'base_fluid', 'whole_mud', 'built'].reduce((a, k) => a + (num(l[k]) || 0), 0);
      if (!(v > 0) || !(builtL > 0)) continue;
      const q = Math.min(1, v / builtL);
      add.product += q * (num(l.product) || 0); add.weight += q * (num(l.weight) || 0); add.base += q * (num(l.base_fluid) || 0);
      add.water += q * (num(l.water) || 0); add.whole += q * ((num(l.whole_mud) || 0) + (num(l.built) || 0));
      toRes += q * builtL; mixedOut += q * builtL;
    }
    const additions = fromRes + add.product + add.weight + add.base + add.water + add.whole;
    const sent = S(act, 'sent_out');
    // Internal movements the lists above missed close the balance (none in a consistent report).
    const rest = final - (start + additions - toRes - sent - lossTotal);
    if (Math.abs(rest) > 1e-6) { if (rest > 0) fromRes += rest; else toRes += -rest; }
    const subsurface = sum(Object.entries(losses).filter(([k]) => DOWNHOLE.has(k)).map(([, v]) => v));
    const built = (ls) => S(ls, 'whole_mud') + S(ls, 'built') + S(ls, 'base_fluid') + S(ls, 'water') + S(ls, 'product') + S(ls, 'weight');
    const lossOf = (ls) => { const keys = new Set(ls.map((l) => String(l.key))); return sum(tx.filter((t) => t.tx_type === 'loss' && keys.has(String(t.from_loc))).map((t) => t.volume_m3)); };
    return {
      start, final, received: fromRes, ...add, whole_via_reserve: wholeVia, via_by_fluid: viaByFluid, additions: fromRes + add.product + add.weight + add.base + add.water + add.whole,
      to_reserve: toRes, returned: sent, out: toRes + sent, loss_rows: lossRows, losses: lossTotal, subsurface, surface: lossTotal - subsurface,
      built_active: built(act) + mixedOut, built_reserve: built(res) - mixedOut, lost_active: lossOf(act), lost_reserve: lossOf(res),
      returned_active: sent, returned_reserve: S(res, 'sent_out'),
      fluids: fl, check: c,
    };
  },

  // Sum of the volume figures over reports (the interval or the whole well).
  _dmrVolumeCum(reports, current, currentId) {
    const keys = ['received', 'product', 'weight', 'base', 'water', 'whole', 'additions', 'to_reserve', 'returned', 'out', 'losses', 'subsurface', 'surface'];
    const out = Object.fromEntries(keys.map((k) => [k, 0])); out.loss_rows = {}; out.via_by_fluid = {}; out.via_before = {};
    for (const r of reports) {
      let v;
      if (r.id === currentId) v = current;
      else { try { v = this._dmrVolumes(r.id); } catch (e) { continue; } }
      for (const k of keys) out[k] += v[k] || 0;
      for (const [fid, x] of Object.entries(v.via_by_fluid || {})) { out.via_by_fluid[fid] = (out.via_by_fluid[fid] || 0) + x; if (r.id !== currentId) out.via_before[fid] = (out.via_before[fid] || 0) + x; }
      for (const [row, x] of Object.entries(v.loss_rows)) out.loss_rows[row] = (out.loss_rows[row] || 0) + x;
    }
    return out;
  },

  // Volume of cuttings drilled per report (m3): hole size of the bit (else the open hole) × depth drilled.
  _dmrCuttings(reports) {
    let prevMd = null; const out = new Map();
    const all = reports.length ? this._all(`SELECT r.id, s.md_m, b.size_mm, oh.hole_size_mm, oh.start_md_m FROM reports r LEFT JOIN report_s2 s ON s.report_id = r.id
      LEFT JOIN report_bit b ON b.report_id = r.id LEFT JOIN report_openhole oh ON oh.report_id = r.id WHERE r.well_id = ? ORDER BY r.report_date, r.report_no`, [reports[0].well_id]) : [];
    for (const r of all) {
      const md = num(r.md_m);
      const d = num(r.size_mm) ?? num(r.hole_size_mm);
      // The first report drills from the top of its open hole (else from surface).
      const from = prevMd !== null ? prevMd : (num(r.start_md_m) ?? 0);
      const drilled = md !== null ? Math.max(0, md - from) : 0;
      out.set(r.id, { drilled_m: md !== null ? md - from : null, volume_m3: d !== null ? Math.PI / 4 * (d / 1000) ** 2 * drilled : 0 });
      if (md !== null) prevMd = md;
    }
    return out;
  },

  // Everything the two sheets show, in oilfield text. { format, cells: { DMR: {ref: text}, Inventory: {...} }, warnings }
  // fluid2 (Build 82): how the second fluid of 10.0 is printed: 'page' (a DMR page of its own, in the layout of its
  // fluid type), 'columns' (in the check columns left free on this page) or 'none'. which: 2 fills the page of the
  // second fluid (its checks, plan and fluid name; the rest is the same report).
  _dmrData(reportId, { format = null, fluid2 = 'page', which = 1 } = {}) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [reportId]);
    if (!report) throw new Error('Report not found.');
    const warnings = [];
    const s2r = this.getReportS2(reportId);
    const mudAll = this.getReportMud(reportId);
    const f2 = mudAll.fluid2 && (mudAll.fluid2.checks || []).length && !mudAll.fluid2.carried ? mudAll.fluid2 : null;
    const page2 = which === 2 && !!f2;
    const mud = page2 ? { ...f2, spec: mudAll.spec2, check: { calc: (mudAll.check.fluid2 && mudAll.check.fluid2.calc) || [] } } : mudAll;
    const fmt = !page2 && (format === 'WBM' || format === 'OBM') ? format : formatFor(mud.fluid_type || report.mud_type);
    const mode = ['page', 'columns', 'none'].includes(fluid2) ? fluid2 : 'page';
    const hdr = this._recapHeader(report.well_id, { report });
    const dmr = this.getDmr(reportId);
    const cur = this._recapCurrency(report.well_id) || '';
    // Costs with the decimals chosen for the well (Well configuration → Decimal), else 2; volumes in bbl with 2
    // decimals, as the MUDPRO format prints them (the volume decimals of the well are for the screens).
    const DEC = this._wellDecimals ? this._wellDecimals(report.well_id) : {};
    const DC = DEC.cost ?? 2; const DV = 2;
    const fc = (v) => f(v, DC);
    const D = {}; const I = {};
    const s2 = s2r.s2 || {};

    // Header (both sheets).
    // Fluid name: the mud system of the mud programme interval (MUDPRO "Spud Mud"), else the mud type mixed in 13.0.
    const flu = this.getReportFluids(reportId);
    const mixType = ((flu.mixes || []).find((m) => m.mud_type) || {}).mud_type || null;
    // A mud system conversion on this report (14.0 → Mud conversion): the new system is the fluid of the day.
    const conv = flu.check && flu.check.conv && (flu.check.conv.empty.length || flu.check.conv.fill.length) ? flu.check.conv : null;
    const f2Name = (fl) => (fl ? (mudAll.spec2 && mudAll.spec2.interval && mudAll.spec2.interval.mud_system) || (MudCalc.FLUIDS[fl.fluid_type] || {}).label || fl.fluid_type || 'Fluid 2' : '');
    const fluidName = page2 ? f2Name(f2)
      : (conv && (conv.fluid_label || conv.to)) || (mud.spec && mud.spec.interval && mud.spec.interval.mud_system) || mixType || hdr.fluid_system || mud.fluid_type || '';
    const checkName = page2 ? fluidName : mixType || fluidName;
    const head = {
      project: dmr.project_id, date: mdy(report.report_date), no: String(report.report_no ?? ''), well: hdr.well_name, rig: hdr.rig_name, field: hdr.field,
      location: hdr.location, operator: hdr.operator, contractor: hdr.contractor, formation: hdr.formation, md: f(ft(hdr.md_m), 1),
      oprep: hdr.operator_rep, crep: hdr.contractor_rep, incazi: num(hdr.inc_deg) === null && num(hdr.azi_deg) === null ? '' : `${f(hdr.inc_deg, 2)}/${f(hdr.azi_deg, 2)}`,
      tvd: f(ft(hdr.tvd_m), 1), spud: mdy(hdr.spud_date), fluid: fluidName, activity: hdr.activity, bit: f(ft(hdr.bit_depth_m), 1),
    };
    Object.assign(D, {
      BB2: head.no, AB7: head.project, AT7: head.date, BL7: head.no, H8: head.well, AB8: head.rig, AT8: head.field, BL8: head.location,
      H9: head.operator, AB9: head.contractor, AT9: head.formation, BL9: head.md, H10: head.oprep, AB10: head.crep, AT10: head.incazi, BL10: head.tvd,
      H11: head.spud, AB11: head.fluid, AT11: head.activity, BL11: head.bit,
    });
    Object.assign(I, {
      V2: head.no, L7: head.project, U7: head.date, AC7: head.no, D8: head.well, L8: head.rig, U8: head.field, AC8: head.location,
      D9: head.operator, L9: head.contractor, U9: head.formation, AC9: head.md, D10: head.oprep, L10: head.crep, U10: head.incazi, AC10: head.tvd,
      D11: head.spud, L11: head.fluid, U11: head.activity, AC11: head.bit,
    });

    // Drill string, from surface down (the bit is under Bit Information).
    const rows = s2.string_out ? [] : ((s2r.bha && s2r.bha.string && s2r.bha.string.rows) || []).filter((r) => !/^bit$/i.test(String(r.component_type || ''))).slice().reverse();
    if (rows.length > 8) warnings.push(`The drill string has ${rows.length} rows; the DMR shows the first 8 from surface.`);
    rows.slice(0, 8).forEach((r, i) => {
      const n = 14 + i;
      D[`A${n}`] = r.description || r.component_type; D[`Q${n}`] = f(inch(r.od_mm), 3); D[`W${n}`] = f(inch(r.id_mm), 3); D[`AC${n}`] = f(ft(r.total_length_m ?? r.length_m), 1);
    });
    if (s2.string_out) D.A14 = 'Out of hole (BHA and string pulled out)';
    // Casing and open hole.
    const cas = (s2r.casing || []).slice().sort((a, b) => (num(a.shoe_md_m) || 0) - (num(b.shoe_md_m) || 0));
    const csRows = cas.map((c) => [`${c.description || f(inch(c.od_mm), 3)} ${c.liner ? 'LNR' : 'CSG'}`, f(inch(c.od_mm), 3), f(ft(c.shoe_md_m), 1)]);
    if (s2r.openhole && num(s2r.openhole.hole_size_mm) !== null) csRows.push([`${+inch(s2r.openhole.hole_size_mm).toFixed(3)}" Hole`, f(inch(s2r.openhole.hole_size_mm), 3), f(ft(s2r.openhole.end_md_m ?? hdr.md_m), 1)]);
    if (csRows.length > 8) warnings.push(`There are ${csRows.length} casing / open hole rows; the DMR shows 8.`);
    csRows.slice(-8).forEach((r, i) => { const n = 14 + i; D[`AJ${n}`] = r[0]; D[`AS${n}`] = r[1]; D[`AY${n}`] = r[2]; });
    // Bit.
    const bit = s2r.bit || {};
    D.BL13 = bit.bit_type || ''; D.BL14 = [bit.manufacturer, bit.iadc_code].filter(Boolean).join(' ') || ''; D.BL15 = f(inch(bit.size_mm), 3);
    (bit.nozzles || []).slice(0, 3).forEach((z, i) => { D[`BE${18 + i}`] = f0(z.count); D[`BL${18 + i}`] = f0(z.size_32nd); });
    if ((bit.nozzles || []).length > 3) warnings.push('The bit has more than 3 nozzle sizes; the DMR shows 3.');
    D.BL21 = num(bit.tfa_mm2) !== null ? f(bit.tfa_mm2 / (IN * IN), 3) : '';

    // Active volume balance: daily and the cumulative of the hole section (interval).
    const vol = this._dmrVolumes(reportId);
    const secReports = this._dmrReportsTo(report, true);
    const wellReports = this._dmrReportsTo(report, false);
    const ci = this._dmrVolumeCum(secReports, vol, reportId);
    const cw = this._dmrVolumeCum(wellReports, vol, reportId);
    const b = (v) => f(bbl(v), DV);
    const BAL = [[25, 'received'], [26, 'product'], [27, 'weight'], [28, 'base'], [29, 'water'], [30, 'whole'], [31, 'additions'], [32, 'to_reserve'], [33, 'returned'], [34, 'out']];
    D.M24 = b(vol.start);
    for (const [n, k] of BAL) { D[`M${n}`] = b(vol[k]); D[`P${n}`] = b(ci[k]); }
    for (const n of [24, 25, 26, 27, 28, 29, 30, 31, 32]) { D[`AB${n}`] = b(vol.loss_rows[n]); D[`AF${n}`] = b(ci.loss_rows[n]); }
    D.AB33 = b(vol.losses); D.AF33 = b(ci.losses); D.AB34 = b(vol.final);
    const bal = vol.start + vol.additions - vol.out - vol.losses - vol.final;
    if (Math.abs(bal) > 0.001) warnings.push(`Active volume balance is out by ${f(bbl(bal), DV)} bbl.`);

    // Volume summary.
    const hole = vol.check.hole || {}; const tot = vol.check.totals || {};
    const pits = (vol.check.tanks || vol.check.locations || []).filter((l) => l.kind === 'pit');
    const activePits = pits.filter((l) => l.system === 'active');
    const reservePits = pits.filter((l) => l.system === 'reserve');
    const activePitVol = sum(activePits.map((l) => l.closing_m3));
    const annular = num(hole.annular_m3) || 0; const string = num(hole.pipe_capacity_m3) || 0; const below = num(hole.below_bit_m3) || 0;
    const downhole = num(hole.hole_m3) ?? annular + string + below;
    const reserve = sum(reservePits.map((l) => l.closing_m3));
    const notFluid = num(tot.non_mud_m3) || 0;
    Object.assign(D, {
      AU23: b(activePitVol), AU24: b(annular), AU25: b(string), AU26: b(downhole), AU27: b(activePitVol + downhole), AU28: b(below), AU29: b(reserve),
      AU30: `${b(vol.built_active)}/${b(vol.built_reserve)}`, AU31: `${b(vol.lost_active)}/${b(vol.lost_reserve)}`, AU32: `${b(vol.returned_active)}/${b(vol.returned_reserve)}`,
      AU33: b(notFluid), AU34: b(activePitVol + downhole + reserve),
    });
    // Only the pits that hold fluid at the end of the day or had a movement today are listed.
    const pitBusy = (l) => ['closing_m3', 'opening_m3', 'mixed', 'whole_mud', 'transfer_in', 'transfer_out_int', 'fill', 'loss', 'sent_out', 'adj']
      .some((k) => Math.abs(num(l[k]) || 0) > 1e-9);
    const fit = (ls, max) => ls.filter(pitBusy).slice(0, max);
    const activeShown = fit(activePits, 12);
    if (activePits.filter(pitBusy).length > 12) warnings.push(`${activePits.filter(pitBusy).length} active pits hold mud or had movements; the DMR lists 12.`);
    activeShown.forEach((l, i) => { D[`BA${23 + i}`] = l.name; D[`BN${23 + i}`] = b(l.closing_m3); });

    // Mud checks, with the plan from the mud programme.
    const checks = (mud.checks || []).slice(0, 3);
    if ((mud.checks || []).length > 3) warnings.push(`The report has ${mud.checks.length} mud checks; the DMR shows the first 3.`);
    // The second fluid of 10.0 (Build 82): on a DMR page of its own, in the free check columns of this page, or not printed.
    const n2 = f2 ? f2.checks.length : 0;
    const s2s = n2 > 1 ? 's' : '';
    let cols2 = [];
    if (f2 && !page2) {
      const f2Fmt = formatFor(f2.fluid_type);
      if (mode === 'page') warnings.push(`The second fluid of 10.0 (${f2.fluid_type}, ${n2} check${s2s}) is printed on its own page, "DMR Fluid 2", in the ${f2Fmt} layout.`);
      else if (mode === 'none') warnings.push(`The second fluid of 10.0 (${f2.fluid_type}, ${n2} check${s2s}) is not printed (Second fluid: not printed).`);
      else {
        const freeCols = CHECK_COLS.length - checks.length;
        cols2 = f2.checks.slice(0, Math.max(0, freeCols)).map((c, j) => ({ c, j, col: CHECK_COLS[checks.length + j] }));
        if (!cols2.length) warnings.push(`The second fluid of 10.0 (${f2.fluid_type}) is not printed: the 3 check columns hold the checks of Fluid 1. Choose "On its own DMR page".`);
        else if (n2 > cols2.length) warnings.push(`The second fluid of 10.0 has ${n2} checks; ${cols2.length} fit in the free check column${cols2.length > 1 ? 's' : ''} (the first ${cols2.length}).`);
        if (cols2.length && f2Fmt !== fmt) warnings.push(`The second fluid (${f2.fluid_type}) is printed in the ${fmt} rows of this page: its properties with no ${fmt} row are left out. "On its own DMR page" prints them all.`);
      }
    }
    const calc = (mud.check && mud.check.calc) || [];
    const calc2 = (mudAll.check && mudAll.check.fluid2 && mudAll.check.fluid2.calc) || [];
    const lim = (mud.spec && mud.spec.limits) || {};
    const extrasOf = (fl) => {
      const extra = (re) => ((fl && fl.extra) || []).find((x) => re.test(String(x.name || '')));
      return { fine: extra(/fine\s*lcm/i), coarse: extra(/coarse\s*lcm/i), aw: extra(/water\s*activity|^aw$/i), k: extra(/^k\+|potassium/i), mu: extra(/make[\s-]*up.*(cl|chloride)/i) };
    };
    const exv = (e, i, dp = 2) => (e && e.values ? f(e.values[i], dp) : '');
    const W = fmt === 'WBM';
    const rowsMud = (c, x, i, fl = mud, name = checkName) => {
      const ex = extrasOf(fl);
      const fw = num(c.water) !== null ? c.water / 100 : null;
      // Build 90: with the CaCO3 correction of 10.0 on, the LGS rows (%vol and lb/bbl) carry the corrected LGS.
      const lgs = MudCalc.lgsOf(x);
      const base = {
        36: name, 37: c.source || '', 38: c.time || '', 39: f(degF(c.flowline_temp), 1), 40: f(ft(c.depth), 1), 41: f(ppg(c.mw), 2), 42: f(c.fv, 1),
        43: f(degF(c.rheo_temp), 1), 44: f(x.pv, 1), 45: f(lb100(x.yp), 1), 46: pair(c.r600, c.r300, 0), 47: pair(c.r200, c.r100, 0), 48: pair(c.r6, c.r3, 0),
        49: [c.gel10s, c.gel10m, c.gel30m].some((v) => num(v) !== null) ? [c.gel10s, c.gel10m, c.gel30m].map((v) => f(lb100(v), 1) || '-').join('/') : '',
      };
      if (W) {
        const lime = num(c.pm) !== null && num(c.pf) !== null && fw !== null ? 0.26 * (c.pm - fw * c.pf) : null;
        return {
          ...base, 50: f(c.api_fl, 1), 51: f(cake32(c.api_cake), 1), 52: f(degF(c.hthp_temp), 1), 53: f(c.hthp_fl, 1), 54: f(cake32(c.hthp_cake), 1),
          55: f(x.total_solids, 1), 56: f(c.oil, 1), 57: f(c.water, 1), 58: f(c.sand, 2), 59: f(lbbbl(c.mbt), 2), 60: f(c.ph, 2), 61: f(c.pm, 2), 62: f(c.pf, 2), 63: f(c.mf, 2),
          64: f0(c.ca), 65: f0(c.cl), 66: f0(c.hardness), 67: f(lime, 2), 68: exv(ex.k, i, 0), 69: exv(ex.mu, i, 0), 70: f(x.corrected_solids, 1), 71: exv(ex.fine, i),
          73: f(x.brine_sg, 2), 74: num(x.brine_vol) !== null && num(c.water) !== null ? f(x.brine_vol - c.water, 1) : '', 75: f(x.corrected_solids, 1),
          76: f(lgs.vol, 1), 77: f(lbbbl(lgs.kgm3), 2), 78: f(x.hgs_vol, 1), 79: f(lbbbl(x.hgs_kgm3), 2), 80: f(x.solids_sg, 2),
        };
      }
      return {
        ...base, 50: f(degF(c.hthp_temp), 1), 51: f(c.hthp_fl, 2), 52: f(cake32(c.hthp_cake), 0), 53: f(x.total_solids, 1), 54: f(c.oil, 1), 55: f(c.water, 1),
        56: x.ratio || '', 57: f(c.pom, 2), 58: f(lbbbl(x.lime), 2), 59: f0(c.cl), 60: f(x.corrected_solids, 1), 61: f(x.salt_wt, 1), 62: f0(x.wps_ppm),
        63: f(x.salt_wt, 1), 64: f0(x.salt_mgl), 65: num(x.brine_sg) !== null ? f(x.brine_sg * 8.345404, 2) : '', 66: f(x.brine_vol, 1), 67: f0(c.es),
        68: exv(ex.aw, i, 2), 69: exv(ex.fine, i), 70: exv(ex.coarse, i),
        73: num(x.brine_sg) !== null ? f(x.brine_sg * 8.345404, 2) : '', 74: f(x.brine_vol, 1), 75: f(lgs.vol, 1), 76: f(lbbbl(lgs.kgm3), 2), 77: f(x.hgs_vol, 1),
        78: f(lbbbl(x.hgs_kgm3), 2), 79: f(x.solids_sg, 2), 80: f(fl.base_sg, 2), 81: f(fl.lgs_sg, 2),
      };
    };
    checks.forEach((c, i) => { const r = rowsMud(c, calc[i] || {}, i); for (const [n, v] of Object.entries(r)) D[`${CHECK_COLS[i]}${n}`] = v; });
    const name2 = f2 ? `${f2Name(f2)} (Fluid 2)` : '';
    cols2.forEach(({ c, j, col }) => { const r = rowsMud(c, calc2[j] || {}, j, f2, name2); for (const [n, v] of Object.entries(r)) D[`${col}${n}`] = v; D[`${col}35`] = j ? `Fluid 2 #${j + 1}` : 'Fluid 2'; });
    // Optional (10.0): the LGS corrected for calcium carbonate. Build 90: the LGS rows of the layout carry the corrected
    // LGS (%vol and lb/bbl); the free row of the layout (OBM 71, WBM 81) keeps the LGS before the correction.
    const uncorr = (x) => (MudCalc.lgsOf(x).corrected ? f(x.lgs_vol, 1) : '');
    if (mud.caco3_on) {
      const row = W ? 81 : 71;
      D[`A${row}`] = 'LGS before CaCO3 corr.'; D[`L${row}`] = '%';
      checks.forEach((c, i) => { D[`${CHECK_COLS[i]}${row}`] = uncorr(calc[i] || {}); });
    }
    if (f2 && f2.caco3_on && cols2.length) {
      const row = W ? 81 : 71;
      D[`A${row}`] = 'LGS before CaCO3 corr.'; D[`L${row}`] = '%';
      cols2.forEach(({ j, col }) => { D[`${col}${row}`] = uncorr(calc2[j] || {}); });
    }
    // Values outside the mud programme are marked.
    const marks = [];
    let offSpec = 0;
    checks.forEach((c, i) => {
      const st = MudCalc.specStatus(c, calc[i] || {}, (mud.spec && mud.spec.limits) || null);
      for (const [k, v] of Object.entries(st)) {
        const row = SPEC_ROWS[fmt][k];
        if (row && v.status !== 'ok') { marks.push(`${CHECK_COLS[i]}${row}`); offSpec++; }
      }
    });
    // Fluid 2 in the free columns: against its own specification.
    cols2.forEach(({ c, j, col }) => {
      const st = MudCalc.specStatus(c, calc2[j] || {}, (mudAll.spec2 && mudAll.spec2.limits) || null);
      for (const [k, v] of Object.entries(st)) {
        const row = SPEC_ROWS[fmt][k];
        if (row && v.status !== 'ok') { marks.push(`${col}${row}`); offSpec++; }
      }
    });
    if (offSpec) warnings.push(`${offSpec} mud value(s) outside the mud programme are shown in red.`);
    const L = (k, conv, dp) => (lim[k] ? range(conv(lim[k].min), conv(lim[k].max), dp) : '');
    const id = (v) => num(v);
    const plan = {
      36: (mud.spec && mud.spec.interval && mud.spec.interval.mud_system) || fluidName, 41: L('mw', ppg, 2), 42: L('fv', id, 1), 44: L('pv', id, 1), 45: L('yp', lb100, 1),
      49: lim.gel10s || lim.gel10m ? `${L('gel10s', lb100, 1) || '-'}/${L('gel10m', lb100, 1) || '-'}` : '',
    };
    if (W) Object.assign(plan, { 50: L('api_fl', id, 1), 53: L('hthp_fl', id, 1), 55: L('total_solids', id, 1), 59: L('mbt', lbbbl, 2), 60: L('ph', id, 2), 64: L('ca', id, 0), 65: L('cl', id, 0), 67: L('lime', lbbbl, 2), 76: L('lgs_vol', id, 1) });
    else {
      Object.assign(plan, { 51: L('hthp_fl', id, 2), 53: L('total_solids', id, 1), 58: L('lime', lbbbl, 2), 59: L('cl', id, 0), 64: L('wps_mgl', id, 0), 67: L('es', id, 0), 75: L('lgs_vol', id, 1), 80: f(mud.base_sg, 2), 81: f(mud.lgs_sg, 2) });
      if (lim.ratio) plan[56] = lim.ratio.text || (lim.ratio.min !== undefined ? `${f(lim.ratio.min, 0)}/${f(100 - lim.ratio.min, 0)} - ${f(lim.ratio.max, 0)}/${f(100 - lim.ratio.max, 0)}` : '');
    }
    for (const [n, v] of Object.entries(plan)) if (v) D[`AE${n}`] = v;
    if (!W && mud.salt_type && mud.salt_type !== 'NaCl') {
      const salt = mud.salt_type === 'CaCl2' ? 'CaCl2' : mud.salt_type === 'HCOONa' ? 'Na Formate' : mud.salt_type;
      D.A63 = `${salt} Wt.  `; D.A64 = `${salt}  `;
    }

    // Product usage: products used today, then whole mud received at a price.
    const inv = this.getReportInventory(reportId);
    const cat = new Map((inv.catalog || []).map((p) => [p.product_id, p]));
    const size = (p) => (p && p.pack && num(p.pack.size) !== null ? `${f(p.pack.size, 2)} ${unitTxt(p.pack.unit)}` : (p && (p.packaging || p.unit)) || '');
    const usage = new Map();
    for (const t of inv.tx || []) {
      if (t.tx_type !== 'consumption') continue;
      const k = `${t.product_id}|${num(t.unit_price) ?? ''}`;
      if (!usage.has(k)) usage.set(k, { product_id: t.product_id, qty: 0, price: num(t.unit_price) ?? (cat.get(t.product_id) || {}).price ?? null });
      usage.get(k).qty += num(t.qty) || 0;
    }
    const stock = new Map((((inv.check || {}).stock) || []).map((s) => [s.product_id, s]));
    // Used to date (this report included): the 13.0 lines, and product lines of reports saved before 13.0.
    const cumUsed = new Map();
    for (const l of this._recapConsumption(report.well_id, { toReport: report })) cumUsed.set(l.product_id, (cumUsed.get(l.product_id) || 0) + (num(l.qty) || 0));
    const pu = [...usage.values()].map((u) => {
      const p = cat.get(u.product_id) || {};
      const cum = cumUsed.get(u.product_id) || 0;
      return { name: p.name || `Product ${u.product_id}`, size: size(p), used: u.qty, cum, price: u.price, cost: u.price !== null ? u.qty * u.price : null };
    }).sort(byName);
    // Build 84: the whole muds of the fluid master used today (moved into the active system, the hole included, or
    // received by a mud conversion), as on the inventory page, in their price unit (bbl, else m3), after the products.
    for (const x of (vol.check.stock || [])) {
      const viaT = num((vol.via_by_fluid || {})[x.id]) || 0; const viaB = num(cw.via_before[x.id]) || 0;
      const cb = x.cum_before || { used: 0 };
      const usedM3 = (num(x.used) || 0) + viaT;
      if (!(Math.abs(usedM3) > 1e-9)) continue;
      const pu1 = num(x.price_unit_m3) > 0 ? x.price_unit_m3 : BBL_M3;
      const unitBbl = bbl(pu1);
      const sz = Math.abs(unitBbl - 1) < 1e-6 ? '1.00 bbl' : Math.abs(pu1 - 1) < 1e-9 ? '1.00 m3' : `${f(unitBbl, 2)} bbl`;
      const price = num(x.unit_price);
      pu.push({ name: x.label || x.name || 'Whole mud', size: sz, used: usedM3 / pu1, cum: ((num(cb.used) || 0) + usedM3 + viaB) / pu1, price, cost: price !== null ? usedM3 / pu1 * price : null });
    }
    if (pu.length > 15) warnings.push(`${pu.length} products were used; the DMR lists 15 (all are on the inventory page).`);
    pu.slice(0, 15).forEach((p, i) => {
      const n = 37 + i;
      D[`AJ${n}`] = p.name; D[`AT${n}`] = p.size; D[`AY${n}`] = f(p.used, 2); D[`BC${n}`] = f(p.cum, 2); D[`BH${n}`] = fc(p.price); D[`BN${n}`] = fc(p.cost);
    });
    const unpriced = pu.filter((p) => p.price === null).length;
    if (unpriced) warnings.push(`${unpriced} product line(s) have no price: their cost is left out.`);

    D.AJ53 = dmr.treatment || ''; D.AJ73 = dmr.comments || '';
    // The remarks with their formatting.
    const rich = { DMR: {} };
    if (dmr.treatment_html) rich.DMR.AJ53 = RichText.parse(dmr.treatment_html);
    if (dmr.comments_html) rich.DMR.AJ73 = RichText.parse(dmr.comments_html);
    // The mud system conversion of the day, step by step, at the top of the comments.
    if (conv) {
      const text = CONV.convText(conv, (m3) => `${f(bbl(m3), 1)} bbl`);
      const [first, ...rest] = text.split('\n');
      const run = (t, b) => ({ ...RichText.fromText(t)[0], b });
      const old = rich.DMR.AJ73 || RichText.fromText(dmr.comments || '');
      rich.DMR.AJ73 = [run(`${first}\n`, true), run(`${rest.join('\n')}${old.length ? '\n\n' : ''}`, false), ...old];
      D.AJ73 = `${text}${dmr.comments ? `\n\n${dmr.comments}` : ''}`;
    }

    // Hydraulics.
    let hyd = null;
    try { hyd = this.hydraulicsReport(reportId).result; } catch (e) { warnings.push(`Hydraulics: ${e.message}`); }
    if (hyd && hyd.ok !== false) {
      const secs = hyd.sections || [];
      if (secs.length > 6) warnings.push(`Hydraulics has ${secs.length} sections; the DMR shows the first 6.`);
      secs.slice(0, 6).forEach((s, i) => {
        const c = HYD_COLS[i];
        D[`${c}83`] = num(s.hole_mm) !== null && num(s.od_mm) !== null ? `${f(inch(s.hole_mm), 3)} x ${f(inch(s.od_mm), 3)} x ${f(inch(s.id_mm), 3)}` : `${s.pipe || ''}${s.kind ? ` (${s.kind === 'cased' ? 'CH' : 'OH'})` : ''}`; D[`${c}84`] = f(ft(s.length_m), 1); D[`${c}85`] = f(ft(s.ann_vel_mmin), 1);
        D[`${c}86`] = f(ft(s.crit_vel_mmin), 1); D[`${c}87`] = f(ft(s.ds_vel_mmin), 1); D[`${c}88`] = f0(psi(s.ds_loss_kpa)); D[`${c}89`] = f0(psi(s.ann_loss_kpa));
      });
      const ls = hyd.losses || {}; const pct = ls.pct || {};
      const pp = (k, p) => (num(ls[k]) === null ? '' : `${f0(psi(ls[k]))}/${f(pct[p], 1)}`);
      Object.assign(D, { L91: f0(psi(ls.total_kpa)), L92: pp('bit_kpa', 'bit'), L93: pp('ds_kpa', 'ds'), L94: pp('ann_kpa', 'ann'), L95: pp('tools_kpa', 'tools'), L96: pp('motor_kpa', 'motor') });
      const e = (o, a, c2) => (o && (num(o[a]) !== null || num(o[c2]) !== null) ? `${f(ppg(o[a]), 2)}/${f(ppg(o[c2]), 2)}` : '');
      Object.assign(D, { AC91: e(hyd.shoe, 'ecd_kgm3', 'ecd_cut_kgm3'), AC92: e(hyd.td, 'ecd_kgm3', 'ecd_cut_kgm3'), AC93: e(hyd.shoe, 'esd_kgm3', 'esd_cut_kgm3'), AC94: e(hyd.td, 'esd_kgm3', 'esd_cut_kgm3') });
      const bt = hyd.bit || {};
      D.AC96 = f(ft(bt.jet_ms), 1); D.AC97 = num(bt.hhp_kw) !== null ? `${f(bt.hhp_kw / HP, 1)}/${f(bt.hsi, 2)}` : '';
      const rh = hyd.rheology || {}; const c0 = calc[0] || {};
      D.AC98 = num(c0.pv) !== null || num(c0.yp) !== null ? pair(c0.pv, lb100(c0.yp), 1) : pair(rh.pv_cp ?? rh.pv, rh.yp, 1);
      const circ = hyd.circulation || {};
      [['surf_bit', 99], ['bottoms_up', 100], ['surf_surf', 101], ['pits', 102]].forEach(([k, n]) => { if (circ[k]) { D[`AR${n}`] = f0(circ[k].strokes); D[`AT${n}`] = f0(circ[k].minutes); } });
    }

    // Drilling parameters, circulation, pumps.
    const mm = (a, b2, conv, dp) => range(conv(a), conv(b2), dp);
    D.AT91 = param(s2.rpm_min, s2.rpm_max, 1);
    const avgRop = s2r.check && s2r.check.calc ? s2r.check.calc.avg_rop_mh : null;
    D.AT92 = num(avgRop) !== null ? f(ft(avgRop), 1) : param(ft(s2.rop_min_mh), ft(s2.rop_max_mh), 1);
    D.AT93 = param(lbf(s2.wob_min_kn), lbf(s2.wob_max_kn), 0);
    void mm;
    D.AT94 = f(degF(dmr.bhct_c), 1);
    D.BM91 = f0(lbf(s2.pu_weight_kn)); D.BM92 = f0(lbf(s2.so_weight_kn)); D.BM93 = f0(lbf(s2.rot_weight_kn));
    D.AZ93 = 'Rotating Weight (lbf)'; D.AZ94 = 'Torque Drilling/Off-Btm (ft-lb)';
    // Torque, kN·m to ft·lbf (1 ft·lbf = 1.3558179483314004 N·m): drilling (on bottom) / off bottom.
    const ftlb = (v) => (num(v) === null ? null : v * 1000 / 1.3558179483314004);
    D.BM94 = num(s2.torque_on_knm) !== null || num(s2.torque_off_knm) !== null ? `${f0(ftlb(s2.torque_on_knm)) || '-'}/${f0(ftlb(s2.torque_off_knm)) || '-'}` : '';
    const pumps = this.getReportPumps(reportId);
    const prow = ((pumps.check && pumps.check.rows) || []);
    if (prow.length > 4) warnings.push(`${prow.length} pumps; the DMR shows 4.`);
    prow.slice(0, 4).forEach((p, i) => {
      const c = PUMP_COLS[i];
      D[`${c}101`] = f(inch(p.liner_id_mm), 3); D[`${c}102`] = f(inch(p.stroke_length_mm), 3); D[`${c}103`] = f(num(p.vol_efficiency) !== null ? p.vol_efficiency * 100 : null, 1);
      D[`${c}104`] = p.running === false || !(num(p.spm) > 0) ? '' : f0(p.spm); D[`${c}105`] = f(bbl(p.displacement_eff_m3stk), 4);
    });
    D.A102 = 'Stroke Length (in)';
    const flow = num(pumps.check && pumps.check.totals && pumps.check.totals.flow_m3min) ?? (hyd ? num(hyd.flow_m3min) : null);
    D.AR96 = f0(psi(dmr.pump_pressure_kpa)); D.AR97 = f(flow !== null ? flow / GPM : null, 1);

    // Solids control.
    const sol = this.getReportSolids(reportId);
    const shakers = sol.shakers || [];
    if (shakers.length > 6) warnings.push(`${shakers.length} shakers; the DMR shows 6.`);
    shakers.slice(0, 6).forEach((s, i) => {
      const n = 97 + i;
      D[`AY${n}`] = s.name || 'Shaker'; D[`BF${n}`] = (s.screens || []).some((x) => x.mesh) ? s.screens.map((x) => x.mesh || '-').join('/') : ''; D[`BP${n}`] = f(s.hours, 2);
    });
    const eq = sol.equipment || [];
    if (eq.length > 11) warnings.push(`${eq.length} solids control units; the DMR shows 11.`);
    eq.slice(0, 11).forEach((s, i) => {
      const n = 105 + i;
      D[`AY${n}`] = s.name || s.category; D[`BF${n}`] = f(ppg(s.of_kgm3), 2); D[`BK${n}`] = f(ppg(s.uf_kgm3), 2); D[`BP${n}`] = f(s.hours, 2);
    });
    D.BF104 = 'OF (ppg)'; D.BK104 = 'UF (ppg)';

    // Cuttings.
    const cut = this._dmrCuttings(wellReports);
    const today = cut.get(reportId) || {};
    const drilled = num(s2r.check && s2r.check.calc && s2r.check.calc.drilled_m) ?? today.drilled_m;
    D.AT104 = f(ft(drilled), 1); D.AT105 = b(today.volume_m3);
    const cutInt = sum(secReports.map((r) => (cut.get(r.id) || {}).volume_m3));
    const cutWell = sum(wellReports.map((r) => (cut.get(r.id) || {}).volume_m3));
    Object.assign(I, { AE94: D.AT104, AE95: D.AT105, AE96: b(cutInt), AE97: b(cutWell) });

    // Costs. Product cost = products used + whole mud received at a price.
    const recap = this.recapIntervalUsage(report.well_id, { toReportId: reportId });
    const secKey = report.section_id ? String(report.section_id) : 'none';
    const dayProd = sum(pu.map((p) => p.cost));
    const secProd = (recap.totals.cost_by[secKey] || 0) + (recap.totals.fluid_cost_by[secKey] || 0);
    const cumProd = (recap.totals.cost || 0) + (recap.totals.fluid_cost || 0);
    const dmrRows = new Map(this._all(`SELECT d.* FROM report_dmr d JOIN reports r ON r.id = d.report_id WHERE r.well_id = ?`, [report.well_id]).map((r) => [r.report_id, r]));
    const lines = (rid, k) => { const r = rid === reportId ? null : dmrRows.get(rid); return rid === reportId ? dmr[k] : r ? cleanLines(r[`${k}_json`]) : []; };
    const costOf = (ls) => sum(ls.map(lineCost));
    const dayEng = costOf(dmr.engineering); const daySvc = costOf(dmr.services);
    const mySec = report.section_id ? Number(report.section_id) : null;
    const secCost = (k) => sum(wellReports.map((r) => costOf(lines(r.id, k).filter((l) => lineSection(l, r) === mySec))));
    const secEng = secCost('engineering');
    const cumEng = sum(wellReports.map((r) => costOf(lines(r.id, 'engineering'))));
    const secSvc = secCost('services');
    const cumSvc = sum(wellReports.map((r) => costOf(lines(r.id, 'services'))));
    void secSvc;
    const costs = [cur, fc(dayProd), fc(secProd), fc(dayEng), fc(secEng), fc(cumProd), fc(cumEng), fc(dayProd + dayEng + daySvc), fc(cumProd + cumEng + cumSvc)];
    costs.forEach((v, i) => { D[`P${107 + i}`] = v; I[`G${93 + i}`] = v; });
    if (daySvc || cumSvc) warnings.push('Services are added to the total daily and total well cost.');
    const cl = `(${cur || '$'})`;
    D.BH36 = `Unit Cost ${cl}`; D.BN36 = `Daily Cost ${cl}`;
    I.I13 = `Price ${cl}`; I.AA13 = `Cost ${cl}`; I.K75 = `Cost ${cl}`; I.K86 = `Cost ${cl}`;

    // Fluid engineers.
    const eng = (pid) => (pid ? this._get('SELECT full_name, phone, email FROM personnel WHERE id = ?', [pid]) : null);
    [eng(s2.engineer1_id), eng(s2.engineer2_id)].forEach((p, i) => {
      if (!p) return;
      const n = 107 + i * 3; D[`AD${n}`] = p.full_name; D[`AD${n + 1}`] = p.phone || ''; D[`AD${n + 2}`] = p.email || '';
    });

    // ---------- Inventory page ----------
    const catalog = (inv.catalog || []).filter((p) => p.assigned || (num(p.opening) || 0) !== 0 || stock.has(p.product_id));
    const conc = new Map();
    try { for (const p of this.concentrationReport(reportId).products || []) conc.set(p.product_id, p); } catch (e) { warnings.push(`Concentrations: ${e.message}`); }
    const cumTx = (type) => new Map(this._all(`SELECT t.product_id, SUM(t.qty) AS q FROM report_inventory_tx t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND t.tx_type = ?
      AND (r.report_date < ? OR (r.report_date = ? AND r.report_no <= ?)) GROUP BY t.product_id`, [report.well_id, type, report.report_date, report.report_date, report.report_no]).map((r) => [r.product_id, r.q]));
    const cumRec = cumTx('receipt'); const cumRet = cumTx('transfer_out');
    // Only the products with stock at the end of the day, or received, used or returned today, are listed.
    const moved = (p) => { const s = stock.get(p.product_id) || {}; return [s.closing ?? p.opening, s.receipt, s.consumption, s.transfer_out].some((v) => Math.abs(num(v) || 0) > 1e-9); };
    const usedToday = (p) => Math.abs(num((stock.get(p.product_id) || {}).consumption) || 0) > 1e-9;
    const busy = [...catalog.filter(usedToday).sort(byName), ...catalog.filter((p) => !usedToday(p) && moved(p)).sort(byName)];
    // The rows left are filled with the other products of the well, by name, as MUDPRO lists its product list.
    const listed = [...busy, ...catalog.filter((p) => !busy.includes(p)).sort(byName)];
    // Build 82: the whole mud of the fluid master (OBM, WBM… received as mud) first, as received, sent back and used
    // (moved into the active system), in its price unit (bbl, else m3), to date as well.
    const wm = ((vol.check && vol.check.stock) || []).filter((x) => [x.opening, x.received, x.used, x.backload, x.lost, x.closing].some((v) => Math.abs(num(v) || 0) > 1e-9));
    wm.slice(0, 50).forEach((x, i) => {
      const n = 14 + i; const cb = x.cum_before || { received: 0, used: 0, backload: 0 };
      // Whole mud moved into the active system from the tank it was received in (booked as used on the DMR).
      const viaT = num((vol.via_by_fluid || {})[x.id]) || 0; const viaB = num(cw.via_before[x.id]) || 0;
      const pu = num(x.price_unit_m3) > 0 ? x.price_unit_m3 : BBL_M3;
      const q = (m3) => f((num(m3) || 0) / pu, 2);
      const unitBbl = bbl(pu);
      Object.assign(I, {
        [`A${n}`]: x.label || x.name || 'Whole mud', [`F${n}`]: Math.abs(unitBbl - 1) < 1e-6 ? '1.00 bbl' : Math.abs(pu - 1) < 1e-9 ? '1.00 m3' : `${f(unitBbl, 2)} bbl`, [`I${n}`]: fc(x.unit_price),
        [`K${n}`]: q(x.opening - viaB), [`M${n}`]: q(x.received), [`O${n}`]: q(cb.received + (x.received || 0)), [`Q${n}`]: q(x.backload), [`S${n}`]: q(cb.backload + (x.backload || 0)),
        [`U${n}`]: q(x.used + viaT), [`W${n}`]: q(cb.used + (x.used || 0) + viaB + viaT), [`Y${n}`]: q(x.closing - viaB - viaT), [`AA${n}`]: num(x.cost) ? fc(x.cost) : '',
      });
    });
    const off = Math.min(50, wm.length);
    if (busy.length + off > 50) warnings.push(`${busy.length + off} products and whole muds have stock or movements; the inventory page lists 50.`);
    listed.slice(0, 50 - off).forEach((p, i0) => {
      const i = i0 + off;
      const n = 14 + i; const s = stock.get(p.product_id) || {};
      const used = num(s.consumption) || 0;
      const k = conc.get(p.product_id) || {};
      Object.assign(I, {
        [`A${n}`]: p.name, [`F${n}`]: size(p), [`I${n}`]: fc(p.price), [`K${n}`]: f(s.opening ?? p.opening, 2), [`M${n}`]: f(s.receipt || 0, 2), [`O${n}`]: f(cumRec.get(p.product_id) || 0, 2),
        [`Q${n}`]: f((s.transfer_out || 0), 2), [`S${n}`]: f(cumRet.get(p.product_id) || 0, 2), [`U${n}`]: f(used, 2), [`W${n}`]: f(cumUsed.get(p.product_id) || 0, 2),
        [`Y${n}`]: f(s.closing ?? p.opening, 2), [`AA${n}`]: used ? fc(num(s.cost) ?? (num(p.price) !== null ? used * p.price : null)) : '',
        [`AC${n}`]: f(lbbbl(k.retained_open_kgm3), 2), [`AE${n}`]: f(lbbbl(k.retained_kgm3), 2),
      });
    });
    const VA = [[67, 'whole'], [68, 'base'], [69, 'water'], [70, 'product'], [71, 'weight'], [72, 'received'], [73, 'additions']];
    for (const [n, k] of VA) { I[`G${n}`] = b(vol[k]); I[`J${n}`] = b(ci[k]); I[`M${n}`] = b(cw[k]); }
    for (const [n, k] of [[67, 'to_reserve'], [68, 'returned'], [71, 'surface'], [72, 'subsurface'], [73, 'losses']]) { I[`X${n}`] = b(vol[k]); I[`AA${n}`] = b(ci[k]); I[`AD${n}`] = b(cw[k]); }
    // Services and engineering lines with the quantity to date.
    const cumQty = (k, desc) => sum(wellReports.flatMap((r) => lines(r.id, k).filter((l) => lineKey(l.description) === lineKey(desc)).map((l) => l.qty)));
    dmr.services.slice(0, 9).forEach((l, i) => { const n = 76 + i; Object.assign(I, { [`A${n}`]: l.description, [`G${n}`]: f(l.qty, 2), [`I${n}`]: f(cumQty('services', l.description), 2), [`K${n}`]: fc(lineCost(l)) }); });
    dmr.engineering.slice(0, 5).forEach((l, i) => { const n = 87 + i; Object.assign(I, { [`A${n}`]: l.description, [`G${n}`]: f(l.qty, 2), [`I${n}`]: f(cumQty('engineering', l.description), 2), [`K${n}`]: fc(lineCost(l)) }); });
    // Pits.
    // Mud type and weight of a tank: the 13.0 mix row into it, else the pit's fluid type and the mud check.
    const mixInto = new Map();
    for (const m of flu.mixes || []) for (const t of m.transfers || []) if (t.to !== null && t.to !== undefined) mixInto.set(String(t.to), { mud_type: t.mud_type || m.mud_type, mw: num(t.mw_kgm3) ?? num(m.mw_kgm3) });
    // Tanks that took the new system of a mud conversion; tanks emptied of the old system and given nothing are blank.
    if (conv) for (const r of conv.rows) if (r.kind === 'pit' && !mixInto.has(String(r.key)) && (r.new_m3 > 1e-6 || r.residual_m3 > 1e-6 || r.dumped_m3 + r.stored_m3 > 1e-6)) mixInto.set(String(r.key), { mud_type: r.new_m3 > 1e-6 ? (r.residual_m3 > 1e-3 ? `${conv.to} / ${conv.from}` : conv.to) : r.residual_m3 > 1e-3 ? conv.from : '', mw: null });
    const mwOf = (l) => {
      const mx = mixInto.get(String(l.key));
      if (mx && mx.mw !== null) return mx.mw;
      const ck = (mud.checks || []).find((c) => c.source && String(c.source).toLowerCase().includes(String(l.name).toLowerCase()));
      if (ck) return ck.mw;
      return l.system === 'active' && checks[0] ? checks[0].mw : null;
    };
    const pitRow = (l, n) => Object.assign(I, { [`M${n}`]: l.name, [`S${n}`]: b(l.closing_m3), [`U${n}`]: f(ppg(mwOf(l)), 2), [`W${n}`]: (mixInto.get(String(l.key)) || {}).mud_type || l.fluid_type || (l.system === 'active' ? checkName : '') });
    activeShown.forEach((l, i) => pitRow(l, 77 + i));
    if (reservePits.filter(pitBusy).length > 11) warnings.push(`${reservePits.filter(pitBusy).length} reserve pits hold mud or had movements; the inventory page lists 11.`);
    fit(reservePits, 11).forEach((l, i) => pitRow(l, 91 + i));
    // Time breakdown by activity.
    const tb = new Map();
    for (const t of s2r.time || []) { const k = t.category || t.description || 'Other'; tb.set(k, (tb.get(k) || 0) + (num(t.hours) || 0)); }
    [...tb].slice(0, 18).forEach(([k, h], i) => { I[`AA${75 + i}`] = k; I[`AE${75 + i}`] = f(h, 2); });

    return { format: fmt, cells: { DMR: D, Inventory: I }, rich, marks: { DMR: [...new Set(marks)] }, warnings, report, header: hdr, fluid2: f2 ? { fluid_type: f2.fluid_type, checks: n2, format: formatFor(f2.fluid_type), mode } : null };
  },

  // The DMR as an Excel workbook: { bytes, filename, format, warnings }.
  generateDmr(reportId, { format = null, fluid2 = 'page' } = {}) {
    const r = this._dmrBuild(reportId, { format, fluid2 });
    this._audit({ well_id: r.well_id, module: 'dmr', action: 'generate-dmr', entity: 'reports', entity_id: reportId, details: { format: r.format, fluid2: r.fluid2 ? `${r.fluid2.fluid_type} ${r.fluid2.mode}` : null, warnings: r.warnings.length } });
    return { bytes: r.bytes, filename: r.filename, format: r.format, fluid2: r.fluid2, warnings: r.warnings };
  },

  // The DMR drawn as HTML, page by page (the DMR and the inventory page), before it is saved: { pages: [{ name, html,
  // width, height }], filename, format, warnings }. The same workbook GENERATE DMR saves.
  previewDmr(reportId, { format = null, fluid2 = 'page' } = {}) {
    const r = this._dmrBuild(reportId, { format, fluid2 });
    const buf = Buffer.from(r.bytes);
    const F = r.fluid2 && r.fluid2.page ? r.fluid2 : null;
    const p1 = ['DMR', F ? `DMR ${F.no1} · Fluid 1 (${r.format})` : 'Daily report'];
    const p2 = F ? [PAGE2, `DMR ${F.no2} · Fluid 2 (${F.format})`] : null;
    const sheets = [...(F ? (F.first ? [p2, p1] : [p1, p2]) : [p1]), ['Inventory', 'Inventory']];
    const pages = sheets.map(([sheet, name]) => ({ name, ...sheetHtml(buf, sheet) }));
    return { pages, filename: r.filename, format: r.format, fluid2: r.fluid2, warnings: r.warnings };
  },

  // The remarks with their formatting and the values outside the programme in red (new styles of wb). sheetAs: the
  // sheet of wb that takes the DMR data (the page of the second fluid).
  _dmrStyle(wb, data, sheetAs = null) {
    const nm = (sheet) => (sheetAs && sheet === 'DMR' ? sheetAs : sheet);
    for (const [sheet, cells] of Object.entries(data.rich || {})) {
      const sh = wb.sheet(nm(sheet));
      for (const [ref, runs] of Object.entries(cells)) {
        const st = sh.style(ref);
        sh.setRich(ref, runs, wb.fontOf(st));
        // One alignment for all the paragraphs: the cell takes it (Excel aligns a whole cell, not a paragraph).
        if (['left', 'center', 'right', 'justify'].includes(runs.align) && st !== null) sh.setStyle(ref, wb.alignVariant(st, runs.align));
      }
    }
    for (const [sheet, refs] of Object.entries(data.marks || {})) {
      const sh = wb.sheet(nm(sheet));
      for (const ref of refs) { const st = sh.style(ref); if (st !== null) sh.setStyle(ref, wb.styleVariant(st, { color: 'FFC00000', bold: true })); }
    }
  },

  // Fills a template with the data of _dmrData (logos included).
  _dmrFill(data) {
    const file = path.join(__dirname, 'dmr-templates', TEMPLATES[data.format]);
    const wb = new Workbook(fs.readFileSync(file));
    for (const [sheet, cells] of Object.entries(data.cells)) {
      const sh = wb.sheet(sheet);
      for (const [ref, v] of Object.entries(cells)) sh.set(ref, noZero(v === null || v === undefined ? '' : String(v)));
    }
    this._dmrStyle(wb, data);
    // Logos of the well (Well configuration): the company logo on the left of the header, the customer logo on the right
    // in place of the template's picture.
    const company = this._wellLogo(data.report.well_id, 'company');
    const customer = this._wellLogo(data.report.well_id, 'customer');
    placePictures(wb, [
      company && { sheet: 'DMR', range: 'A1:M6', image: company, name: 'Company logo', replace: true },
      customer && { sheet: 'DMR', range: 'BG1:BS6', image: customer, name: 'Customer logo', replace: true },
      company && { sheet: 'Inventory', range: 'A1:H6', image: company, name: 'Company logo', replace: true },
      customer && { sheet: 'Inventory', range: 'X1:AF6', image: customer, name: 'Customer logo', replace: true },
    ]);
    return wb;
  },

  _dmrBuild(reportId, { format = null, fluid2 = 'page' } = {}) {
    const data = this._dmrData(reportId, { format, fluid2 });
    const warnings = [...data.warnings];
    let f2 = data.fluid2 ? { ...data.fluid2, page: false } : null;
    const d2 = f2 && f2.mode === 'page' ? this._dmrData(reportId, { which: 2 }) : null;
    // Build 83: two DMRs on the same day are numbered 7A and 7B: the WBM one is A, the OBM / SBM one B (the same layout:
    // Fluid 1 is A). The A page comes first.
    let L1 = ''; let L2 = '';
    if (d2) {
      const fluid1A = !(data.format !== 'WBM' && d2.format === 'WBM');
      L1 = fluid1A ? 'A' : 'B'; L2 = fluid1A ? 'B' : 'A';
      const no = String(data.report.report_no ?? '');
      data.cells.DMR.BB2 = `${no}${L1}`; data.cells.DMR.BL7 = `${no}${L1}`;
      d2.cells.DMR.BB2 = `${no}${L2}`; d2.cells.DMR.BL7 = `${no}${L2}`;
    }
    const wb = this._dmrFill(data);
    // Build 82: the second fluid of 10.0 on a DMR page of its own, in the layout of its fluid type.
    if (d2) {
      // Same styles.xml in both templates: the page is filled there, copied here, then styled with the styles of this workbook.
      const wb2 = this._dmrFill({ ...d2, cells: { DMR: d2.cells.DMR }, rich: {}, marks: {} });
      wb2.sheet('DMR').set('A35', `Fluid Property · Fluid 2 (${d2.format})`);
      const first = L2 === 'A';
      wb.addSheetFrom(wb2, 'DMR', PAGE2, first ? { before: 'DMR' } : { after: 'DMR' });
      this._dmrStyle(wb, { rich: { DMR: (d2.rich || {}).DMR || {} }, marks: { DMR: (d2.marks || {}).DMR || [] } }, PAGE2);
      for (const w of d2.warnings) if (/mud check|mud value|outside the mud programme/i.test(w) && !warnings.includes(w)) warnings.push(`Fluid 2 page: ${w}`);
      f2 = { ...f2, page: true, sheet: PAGE2, first, no1: `${data.report.report_no}${L1}`, no2: `${data.report.report_no}${L2}` };
    }
    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
    const h = data.header;
    const filename = `${[safe(h.well_name), safe(h.rig_name), data.report.report_date].filter(Boolean).join('_')}.xlsx`;
    const bytes = new Uint8Array(wb.toBuffer());
    return { bytes, filename, format: data.format, fluid2: f2, warnings, well_id: data.report.well_id };
  },
};

const perms = { getDmr: 'read', saveDmr: 'edit', generateDmr: 'read', previewDmr: 'read' };
module.exports = { methods, perms, V19_SQL, V27_SQL, V39_SQL, formatFor, f, mdy, noZero };
