'use strict';
// Build 98: RECAP → Monthly tickets. The three monthly tickets of a well (service ticket with the monthly consumption,
// engineering ticket, OBM tracking) worked out from its saved daily reports and written in the company's Excel layouts
// (src/stage2/ticketfill.js). What the reports do not hold is typed on the page and kept per well and month in
// monthly_tickets; a field that is missing is listed in the checks and left blank in the file, never filled by a guess.
const { num, str } = require('../stage1/core');
const { period, daysBetween, isWholeMudReceipt } = require('./recap');
const { KOC_PRODUCTS, kocProduct } = require('./ticket-koc');
const fill = require('./ticketfill');
const { sheetHtml } = require('../services/xlsxhtml');

const V41_SQL = `
CREATE TABLE IF NOT EXISTS monthly_tickets (
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  month      TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT,
  PRIMARY KEY (well_id, month)
);
`;

const BBL = 0.158987294928; const PPG = 119.826427;
const KINDS = { service: 'Service Ticket', engineering: 'Engineering Service Ticket', obm: 'OBM Tracking' };
// Typed fields of the header: which are carried from the month before, and which are only suggested from it.
const CARRIED = ['contract', 'superintendent', 'drilling_engineer'];
const PER_MONTH = ['job_no', 'sof_service', 'sof_eng'];
const HEADER = [...CARRIED, ...PER_MONTH, 'company_man', 'mud_engineer'];
const SENT_OUT = ['Backload to mud plant', 'To other rig / well'];
const round = (v, d) => (v === null ? null : Math.round((v + Number.EPSILON) * 10 ** d) / 10 ** d);
const sumOf = (xs) => xs.reduce((a, b) => a + (num(b) || 0), 0);
const fold = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const dmy = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${fill.MONTHS[m - 1].slice(0, 3)} ${y}`; };
const parse = (s, dflt) => { try { return JSON.parse(s) ?? dflt; } catch (e) { return dflt; } };
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const mapText = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).map(([k, v]) => [k, str(v)]).filter(([, v]) => v));

// What the page sends, reduced to what is kept.
function clean(d) {
  const x = isObj(d) ? d : {};
  const days = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => isIso(k)).map(([k, v]) => [k, num(v)]).filter(([, v]) => v !== null && v >= 0 && v <= 31));
  const eng = isObj(x.engineers) ? x.engineers : {}; const obm = isObj(x.obm) ? x.obm : {};
  return {
    from: isIso(x.from) ? x.from : null, to: isIso(x.to) ? x.to : null,
    header: Object.fromEntries(HEADER.map((k) => [k, str((x.header || {})[k])]).filter(([, v]) => v)),
    crane: num(x.crane), koc: mapText(x.koc),
    engineers: {
      days: Object.fromEntries(Object.entries(isObj(eng.days) ? eng.days : {}).map(([k, v]) => [k, days(v)]).filter(([, v]) => Object.keys(v).length)),
      position: mapText(eng.position),
      extra: (Array.isArray(eng.extra) ? eng.extra : []).slice(0, 20).map((e) => ({ name: str(e.name), position: str(e.position), rate: num(e.rate), days: days(e.days) })),
    },
    obm: {
      remarks: str(obm.remarks), note: mapText(obm.note),
      include: Object.fromEntries(Object.entries(isObj(obm.include) ? obm.include : {}).filter(([, v]) => typeof v === 'boolean')),
      extra: (Array.isArray(obm.extra) ? obm.extra : []).slice(0, 61).map((l) => ({ side: l.side === 'out' ? 'out' : 'in', date: isIso(l.date) ? l.date : null, note: str(l.note), type: str(l.type), mw: num(l.mw), rate: num(l.rate), volume: num(l.volume) })),
    },
  };
}

// The name of a whole mud on the OBM price list of the tickets.
function obmType(f) {
  const ppg = num(f.mud_weight_kgm3) === null ? null : round(f.mud_weight_kgm3 / PPG, 1);
  const owr = str(f.owr) ? String(f.owr).replace(/\/0(\d)$/, '/$1') : null;
  const caco3 = /caco3/i.test(`${f.formulation_code} ${f.name}`);
  return {
    type: ppg !== null && owr ? `${ppg.toFixed(1)} ppg OBM , OWR ${owr} with ${caco3 ? 'CaCO3' : 'BARITE 4.2 SG'} (NEW)` : str(f.name),
    mw: ppg, owr, weighting: caco3 ? 'CaCO3' : 'BARITE 4.2 SG', item: f.formulation_code, contract: f.contract_type || '', deep: /deep/i.test(`${f.contract_type} ${f.formulation_code}`),
    wbm: /wbm|water/i.test(String(f.mud_system || '')),
  };
}
const perBbl = (price, unitM3) => (num(price) !== null && num(unitM3) > 0 ? round(price / unitM3 * BBL, 6) : null);

const methods = {
  _ticketRow(wellId, month) {
    const r = this._get('SELECT * FROM monthly_tickets WHERE well_id = ? AND month = ?', [wellId, month]);
    return r ? { ...r, data: clean(parse(r.data_json, {})) } : null;
  },

  // Everything the tickets of the month show, the figures the reports give, what was typed, and the checks.
  getMonthlyTickets(wellId, month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new Error('Choose the month of the tickets.');
    const row = this._ticketRow(wellId, month);
    const saved = row ? row.data : clean({});
    const whole = period({ month });
    const from = saved.from && saved.from >= whole.from && saved.from <= whole.to ? saved.from : whole.from;
    const to = saved.to && saved.to >= from && saved.to <= whole.to ? saved.to : whole.to;
    const days = daysBetween(whole.from, whole.to);
    const h = this._recapHeader(wellId, { to });
    const checks = []; const check = (kind, level, text) => checks.push({ kind, level, text });
    const reports = this._all(`SELECT r.id, r.report_date, r.report_no, r.engineer, s.engineer1_id, s.engineer2_id, s.operator_rep, d.report_id AS dmr, d.me_rate, d.engineering_json
      FROM reports r LEFT JOIN report_s2 s ON s.report_id = r.id LEFT JOIN report_dmr d ON d.report_id = r.id
      WHERE r.well_id = ? AND r.report_date BETWEEN ? AND ? ORDER BY r.report_date, r.report_no`, [wellId, from, to]);
    const people = new Map(this._all('SELECT id, full_name, position FROM personnel').map((p) => [p.id, p]));
    const lastRep = [...reports].reverse();
    const nameOf = (id) => (people.get(id) ? str(people.get(id).full_name) : null);

    // Header: typed, else what the program holds, else (contract and signers) the last month saved before.
    const prevRow = this._get('SELECT data_json FROM monthly_tickets WHERE well_id = ? AND month < ? ORDER BY month DESC LIMIT 1', [wellId, month]);
    const prev = prevRow ? clean(parse(prevRow.data_json, {})).header : {};
    const defaults = Object.fromEntries(CARRIED.map((k) => [k, prev[k] || null]));
    if (!defaults.contract && /\d{4,}/.test(h.contract_ref || '')) defaults.contract = h.contract_ref;
    defaults.company_man = (lastRep.find((r) => str(r.operator_rep)) || {}).operator_rep || null;
    const withEng = lastRep.find((r) => nameOf(r.engineer1_id) || str(r.engineer));
    defaults.mud_engineer = withEng ? nameOf(withEng.engineer1_id) || str(withEng.engineer) : null;
    const suggest = Object.fromEntries(PER_MONTH.map((k) => [k, prev[k] || null]));
    const header = { well_name: h.well_name, rig_name: h.rig_name, field: h.field };
    for (const k of HEADER) header[k] = saved.header[k] || defaults[k] || null;

    const currency = this._recapCurrency(wellId);
    if (currency && currency !== 'KWD') check('all', 'warn', `The costs of this well are in ${currency}; the tickets are in KD. Nothing is converted.`);
    if (!header.rig_name) check('all', 'missing', 'Rig: choose it in Well information.');
    if (!header.field) check('all', 'missing', 'Field: type it in Well information.');
    if (!header.contract) check('all', 'missing', 'Contract number');
    if (!header.superintendent) { check('service', 'missing', 'KOC drilling superintendent (signature)'); check('engineering', 'missing', 'KOC drilling superintendent (signature)'); }
    if (!header.job_no) check('service', 'missing', 'Job ticket number');
    if (!header.sof_service) check('service', 'missing', 'SOF number of the service ticket');
    if (!header.sof_eng) check('engineering', 'missing', 'SOF number of the engineering ticket');
    if (!header.drilling_engineer) { check('service', 'missing', 'KOC drilling engineer (signature)'); check('obm', 'missing', 'KOC drilling engineer (signature)'); }
    if (!header.company_man) check('obm', 'missing', 'KOC company man (signature)');
    if (!header.mud_engineer) check('all', 'missing', 'Mud engineer (signature)');
    const dates = new Set(reports.map((r) => r.report_date));
    if (!dates.size) check('all', 'warn', 'There is no daily report in this period.');
    else {
      // Days between the first and the last report of the period without one; days before and after are said apart.
      const inP = days.filter((d) => d >= from && d <= to); const none = inP.filter((d) => !dates.has(d));
      const list = [...dates].sort(); const gap = none.filter((d) => d > list[0] && d < list[list.length - 1]);
      if (gap.length) check('all', 'warn', `No daily report on ${gap.map(dmy).join(', ')}.`);
      if (none.length > gap.length) check('all', 'info', `Daily reports from ${dmy(list[0])} to ${dmy(list[list.length - 1])} are in this ticket.`);
    }

    const products = this._ticketProducts(wellId, { from, to, saved, check });
    const engineers = this._ticketEngineers(wellId, { reports, people, saved, check, days, from, to });
    const obm = this._ticketObm(wellId, { from, to, saved, check, header: h });
    const cost = (xs, q) => round(sumOf(xs.map((x) => (x.rate ?? x.price ?? 0) * (x[q] || 0))), 3);
    const totals = {
      products: cost(products.rows, 'qty'), engineering: cost(engineers, 'total'),
      obm_in: cost(obm.in.filter((l) => l.include), 'volume'), obm_out: cost(obm.out.filter((l) => l.include), 'volume'),
      obm_in_bbl: round(sumOf(obm.in.filter((l) => l.include).map((l) => l.volume)), 2), obm_out_bbl: round(sumOf(obm.out.filter((l) => l.include).map((l) => l.volume)), 2),
    };
    return {
      well_id: wellId, month, from, to, days, header, defaults, suggest, saved, saved_at: row ? row.updated_at : null, saved_by: row ? row.updated_by : null,
      products: products.rows, price_list: products.list, crane: saved.crane, engineers, obm, totals, currency, checks, reports: reports.length,
    };
  },

  // Products used per day, one line per name, pack and price kept with the usage.
  _ticketProducts(wellId, { from, to, saved, check }) {
    const lines = this._recapConsumption(wellId, { from, to });
    const prods = this._recapProducts(wellId, [...new Set(lines.map((l) => l.product_id))]);
    const per = new Map();
    for (const l of lines) {
      const p = prods.get(l.product_id); const q = num(l.qty) || 0;
      if (!p || !q) continue;
      const k = kocProduct(p.name);
      const name = k ? k.name : p.name; const own = str(p.unit_size);
      const pack = own && /\d/.test(own) ? own : (k && k.pack) || own || '';
      const price = num(l.unit_price) ?? p.price;
      const key = `${fold(name)}|${fold(pack)}|${price}`;
      if (!per.has(key)) per.set(key, { name, koc: saved.koc[name] || (k && k.koc) || '', in_list: !!k, pack, price, by_day: {}, qty: 0, order: k ? KOC_PRODUCTS.findIndex((x) => x[0] === k.name) : 999 });
      const g = per.get(key); g.by_day[l.report_date] = round((g.by_day[l.report_date] || 0) + q, 3);
    }
    // The parts of a mix are kept per tank with 3 decimals, so 103 sacks can add up to 102.999: the day's whole number is meant.
    for (const g of per.values()) for (const [d, q] of Object.entries(g.by_day)) if (q && Math.abs(q - Math.round(q)) <= 0.006) g.by_day[d] = Math.round(q);
    const rows = [...per.values()].map((r) => ({ ...r, qty: round(sumOf(Object.values(r.by_day)), 3) })).filter((r) => r.qty)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || (b.price || 0) - (a.price || 0));
    const names = new Map(); rows.forEach((r) => names.set(r.name, [...(names.get(r.name) || []), r]));
    for (const [n, rs] of names) if (rs.length > 1) check('service', 'warn', `${n} was used at ${rs.length} prices or packs (${rs.map((r) => `${r.price ?? 'no price'} / ${r.pack || 'no pack'}`).join(', ')}): one line each.`);
    // A price of the reports that is no longer the well's price of the product.
    const now = new Map(); for (const p of prods.values()) { const k = kocProduct(p.name); now.set(k ? k.name : p.name, p.price); }
    for (const r of rows) {
      if (r.price === null) check('service', 'warn', `${r.name} has no price: it is not in the total.`);
      else if (now.get(r.name) !== null && Math.abs(now.get(r.name) - r.price) > 1e-6) check('service', 'warn', `${r.name}: the reports used the price ${r.price}, the product list now has ${now.get(r.name)}. The ticket uses the price of the reports.`);
      if (!r.koc) check('service', 'missing', `KOC description of ${r.name} (not on the KOC list)`);
      if (r.qty < 0) check('service', 'warn', `${r.name} has a negative quantity.`);
    }
    // The list behind the drop-downs of the file: the lines of this ticket first, then the KOC list at the current prices.
    const master = new Map(this._all('SELECT p.name, COALESCE(w.unit_price, p.unit_price) AS price FROM products p LEFT JOIN well_products w ON w.product_id = p.id AND w.well_id = ?', [wellId])
      .map((p) => { const k = kocProduct(p.name); return [fold(k ? k.name : p.name), num(p.price)]; }));
    const list = []; const seen = new Set();
    const add = (x) => { if (!seen.has(fold(x.name))) { seen.add(fold(x.name)); list.push(x); } };
    rows.forEach((r) => add({ name: r.name, koc: r.koc, pack: r.pack, price: r.price }));
    KOC_PRODUCTS.forEach(([name, koc, pack]) => add({ name, koc, pack, price: master.get(fold(name)) ?? null }));
    return { rows: rows.map(({ order, ...r }) => r), list };
  },

  // Engineers per day: the engineers of the report header, against the days charged in 18.0 of the same report.
  _ticketEngineers(wellId, { reports, people, saved, check, from, to }) {
    const rows = new Map();
    const byDate = new Map(); reports.forEach((r) => byDate.set(r.report_date, [...(byDate.get(r.report_date) || []), r]));
    for (const [date, rs] of byDate) {
      const who = new Map();
      for (const r of rs) for (const id of [r.engineer1_id, r.engineer2_id]) if (id && people.has(id)) who.set(id, people.get(id));
      const names = [...who.values()].map((p) => ({ name: p.full_name, position: str(p.position) }));
      if (!names.length) { const t = rs.map((r) => str(r.engineer)).find(Boolean); names.push({ name: t || '', position: null }); }
      const lines = rs.flatMap((r) => { const x = parse(r.engineering_json || '[]', []); return (Array.isArray(x) ? x : []).map((l) => ({ ...l, rate: num(l.rate) ?? num(r.me_rate) })); });
      const charged = lines.filter((l) => num(l.qty) !== null);
      const rate0 = lines.map((l) => l.rate).find((x) => x !== null && x !== undefined) ?? (this._engChargeOn(wellId, date) || {}).rate ?? null;
      // One place per day charged, each with the rate of its line.
      const slots = [];
      for (const l of charged) for (let q = num(l.qty); q > 1e-9 && slots.length < 40; q -= 1) slots.push({ q: Math.min(1, q), rate: l.rate, text: str(l.description) });
      const total = sumOf(charged.map((l) => l.qty));
      if (!charged.length) { check('engineering', 'warn', `${dmy(date)}: 18.0 has no quantity. 1 day is on the ticket for ${names[0].name || 'the engineer'}: check it.`); slots.push({ q: 1, rate: rate0, text: lines[0] ? str(lines[0].description) : null }); }
      else if (total > names.length) check('engineering', 'warn', `${dmy(date)}: 18.0 charges ${round(total, 2)} days for ${names.length} engineer${names.length === 1 ? '' : 's'} in the report. The ticket has 1 day each: check it.`);
      else if (total < names.length && names.length > 1) check('engineering', 'warn', `${dmy(date)}: ${names.length} engineers in the report, 18.0 charges ${round(total, 2)}: check who is on the ticket.`);
      if (!names[0].name) check('engineering', 'missing', `Engineer of ${dmy(date)}: choose Engineer 1 in the daily report`);
      names.forEach((n, i) => {
        const s = slots[i]; if (!s) return;
        const rate = s.rate ?? rate0; const key = `${fold(n.name)}|${rate === null ? '' : round(rate, 6)}`;
        if (!rows.has(key)) rows.set(key, { key, name: n.name, position: saved.engineers.position[key] || n.position || s.text || 'Mud Engineer', rate, days: {}, from_reports: {} });
        rows.get(key).days[date] = s.q; rows.get(key).from_reports[date] = s.q;
      });
    }
    for (const r of rows.values()) for (const [d, v] of Object.entries(saved.engineers.days[r.key] || {})) if (d >= from && d <= to) { if (v) r.days[d] = v; else delete r.days[d]; }
    const extra = saved.engineers.extra.map((e, i) => ({ key: `extra:${i}`, extra: true, name: e.name || '', position: e.position || '', rate: e.rate, days: Object.fromEntries(Object.entries(e.days).filter(([d, v]) => v && d >= from && d <= to)), from_reports: {} }));
    const out = [...rows.values(), ...extra].map((r) => ({ ...r, total: round(sumOf(Object.values(r.days)), 3) }));
    for (const r of out) if (r.rate === null && r.total) check('engineering', 'missing', `Daily rate of ${r.name || 'the engineer'}`);
    return out;
  },

  // Whole mud received and sent back: one line per day, fluid, rate and delivery note.
  _ticketObm(wellId, { from, to, saved, check, header }) {
    const all = this.listObmFormulations ? this.listObmFormulations({}) : [];
    const byRev = new Map(all.map((f) => [f.latest_revision_id, f]));
    const fluid = (id) => {
      if (!id) return null;
      if (byRev.has(id)) return byRev.get(id);
      return this._get('SELECT f.id, f.formulation_code, f.name, f.mud_system, r.* FROM obm_formulation_revisions r JOIN obm_formulations f ON f.id = r.formulation_id WHERE r.id = ?', [id]);
    };
    const { priceUnitM3 } = require('./reportfluids');
    const listPrice = (f) => (f ? perBbl(f.unit_price, priceUnitM3(f.unit_size)) : null);
    const lines = this._all(`SELECT t.*, r.report_date FROM report_fluid_tx t JOIN reports r ON r.id = t.report_id WHERE r.well_id = ? AND r.report_date BETWEEN ? AND ?
      AND t.tx_type IN ('receipt','transfer_out') ORDER BY r.report_date, r.report_no, t.seq`, [wellId, from, to]);
    const sides = { in: new Map(), out: new Map() }; const used = [];
    for (const t of lines) {
      const side = isWholeMudReceipt(t) ? 'in' : t.tx_type === 'transfer_out' && SENT_OUT.includes(t.sub_type) ? 'out' : null;
      if (!side) continue;
      const f = fluid(t.fluid_id); const o = f ? obmType(f) : null;
      if (o && o.wbm) continue;
      if (o) used.push({ f, o });
      const conv = /^mud conversion$/i.test(str(t.reference) || '');
      const ref = conv ? null : str(t.reference);
      const rate = perBbl(t.unit_price, t.price_unit_m3) ?? listPrice(f);
      const key = [side, t.report_date, t.fluid_id || '', rate ?? '', ref || ''].join('|');
      const m = sides[side];
      if (!m.has(key)) m.set(key, { key, date: t.report_date, note: ref, type: o ? o.type : str(t.fluid_label) || '', mw: o ? o.mw : null, rate, m3: 0, known: !!o, sub_type: t.sub_type });
      m.get(key).m3 += num(t.volume_m3) || 0;
    }
    const finish = (side) => {
      const word = side === 'in' ? 'delivery' : 'loading';
      const rows = [...sides[side].values()].map(({ m3, ...l }) => ({ ...l, volume: round(m3 / BBL, 2), note: saved.obm.note[l.key] || l.note || null,
        include: saved.obm.include[l.key] ?? (side === 'in' || l.known) }));
      saved.obm.extra.forEach((e, i) => { if (e.side === side) rows.push({ ...e, key: `extra:${i}`, extra: true, include: true }); });
      rows.sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')));
      for (const l of rows) {
        const at = `${l.date ? dmy(l.date) : 'a line typed'}, ${l.type || 'no fluid'}`;
        if (!l.include) { if (!l.known && !l.extra) check('obm', 'warn', `Backload of ${at}: the report has no fluid on the line, so it is left out. Tick it to include it.`); continue; }
        if (!l.note) check('obm', 'missing', `${side === 'in' ? 'Delivery' : 'Loading'} note number, ${at}`);
        if (l.rate === null) check('obm', 'missing', `Unit rate of the ${word}, ${at}`);
        if (l.volume === null || !l.date || !l.type) check('obm', 'missing', `Date, type or volume of the ${word}, ${at}`);
      }
      return rows;
    };
    const out = { in: finish('in'), out: finish('out'), remarks: saved.obm.remarks || '' };
    // The price list behind the drop-down: the contract group of the fluids used, else the one the well's contract names.
    const deep = used.length ? used[0].o.deep : !/dev/i.test(header.contract_ref || '');
    const row = (f, o) => ({ type: o.type, mw: o.mw, owr: o.owr, weighting: o.weighting, rate: listPrice(f), item: o.item, contract: o.contract });
    const list = []; const seen = new Set();
    const add = (f, o) => { if (o.type && !seen.has(fold(o.type))) { seen.add(fold(o.type)); list.push(row(f, o)); } };
    used.forEach(({ f, o }) => add(f, o));
    all.map((f) => ({ f, o: obmType(f) })).filter(({ o }) => o.deep === deep && !o.wbm && o.mw !== null).forEach(({ f, o }) => add(f, o));
    out.price_list = list.slice(0, 512); out.contract = deep ? 'Deep Drilling' : 'Development';
    return out;
  },

  saveMonthlyTicket(wellId, month, data) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new Error('Choose the month of the tickets.');
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    const d = clean(data);
    if (d.from && d.to && d.from > d.to) throw new Error('The period starts after it ends.');
    return this._tx(() => {
      this._run(`INSERT INTO monthly_tickets(well_id, month, data_json, updated_at, updated_by) VALUES (?,?,?, datetime('now','localtime'), ?)
        ON CONFLICT(well_id, month) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`, [wellId, month, JSON.stringify(d), this._user()]);
      this._audit({ well_id: wellId, module: 'recap', action: 'save-monthly-ticket', entity: 'wells', entity_id: wellId, details: { month } });
      return this.getMonthlyTickets(wellId, month);
    });
  },

  _ticketFile(wellId, month, kind) {
    if (!KINDS[kind]) throw new Error('Choose the service, engineering or OBM ticket.');
    const d = this.getMonthlyTickets(wellId, month);
    const obm = { ...d.obm, in: d.obm.in.filter((l) => l.include), out: d.obm.out.filter((l) => l.include) };
    const own = { company: this._wellLogo(wellId, 'company'), customer: this._wellLogo(wellId, 'customer') };
    const f = { service: fill.fillService, engineering: fill.fillEngineering, obm: fill.fillObm }[kind];
    return { d, out: f({ ...d, obm, engineers: d.engineers.filter((e) => e.total || e.name) }, own) };
  },
  generateMonthlyTicket(wellId, month, kind) {
    const { d, out } = this._ticketFile(wellId, month, kind);
    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
    const [y, m] = month.split('-').map(Number);
    const filename = `${[`${KINDS[kind]} Well ${safe(d.header.well_name)}`, safe(d.header.rig_name), `${fill.MONTHS[m - 1]}-${y}`].filter(Boolean).join(' ')}.xlsx`;
    this._audit({ well_id: wellId, module: 'recap', action: 'generate-monthly-ticket', entity: 'wells', entity_id: wellId, details: { month, kind } });
    return { bytes: new Uint8Array(out.bytes), filename, missing: d.checks.filter((c) => c.level === 'missing' && (c.kind === 'all' || c.kind === kind)).length };
  },
  previewMonthlyTicket(wellId, month, kind) {
    const { out } = this._ticketFile(wellId, month, kind);
    return { pages: out.pages.map((name) => ({ name, ...sheetHtml(out.bytes, name, { formats: true }) })) };
  },
};

const perms = { getMonthlyTickets: 'read', saveMonthlyTicket: 'edit', generateMonthlyTicket: 'read', previewMonthlyTicket: 'read' };
module.exports = { methods, perms, V41_SQL, clean, obmType };
