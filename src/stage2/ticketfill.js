'use strict';
// Build 98: the three monthly ticket workbooks, filled from the ticket data of src/stage2/tickets.js into the templates
// of src/stage2/ticket-templates (made by build/make-ticket-templates.js from the company's own tickets). The formulas
// of the tickets are kept live, each with its value, so the files can be edited in Excel and also read without it.
const fs = require('fs');
const path = require('path');
const { Workbook, colNum } = require('../services/xlsxfill');
const { placePictures } = require('../services/xlsxlogo');
const { imageInfo } = require('./logos');

const DIR = path.join(__dirname, 'ticket-templates');
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const serial = (iso) => (iso ? Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000) : null);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso, ord) => { const [y, m, d] = iso.split('-').map(Number); const p = String(d).padStart(2, '0'); const s = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'; return `${p}${ord ? s : ''}${ord ? ' ' : '-'}${MONTHS[m - 1]}-${y}`; };
const r6 = (v) => (v === null || v === undefined ? null : Math.round(v * 1e6) / 1e6);
const sum = (xs) => r6(xs.reduce((a, b) => a + (Number(b) || 0), 0));

// The list rows of a template: the sample's own rows, with hidden spare rows before the last ones.
const LISTS = {
  products: { sheet: 'MONTHLY CONSUMPTION', first: 15, spare: [40, 73], last: 74 },
  ticket: { sheet: 'SERVICE TICKET', first: 12, spare: [31, 68], last: 71 },
  obm: { sheet: 'OBM Tracking sheet', first: 12, spare: [32, 71], last: 72 },
};
const MAX_PRODUCTS = 60; const MAX_ENGINEERS = 20; const MAX_OBM = 61;
// The n rows used, in the order they are seen; the spare rows needed are shown.
function rowsFor(sh, L, n) {
  const own = L.spare[0] - L.first + (L.last - L.spare[1]);
  const extra = Math.max(0, n - own);
  const out = [];
  for (let r = L.first; r <= L.last; r++) {
    if (r >= L.spare[0] && r <= L.spare[1]) {
      if (r - L.spare[0] >= extra) continue;
      const row = sh.rows.get(r); row.attrs = row.attrs.replace(/\s+hidden="1"/, '');
    }
    out.push(r);
  }
  return out;
}
// Hides or shows column n (1-based).
function hideColumn(sh, n, hidden) {
  sh.head = sh.head.replace(/<col\b[^>]*\/>/g, (c) => {
    const a = Number(/min="(\d+)"/.exec(c)[1]); const b = Number(/max="(\d+)"/.exec(c)[1]);
    if (n < a || n > b) return c;
    const part = (p, q, h) => (p > q ? '' : c.replace(/\s+hidden="\d"/, '').replace(/min="\d+"/, `min="${p}"`).replace(/max="\d+"/, `max="${q}"`).replace(/\/>$/, h ? ' hidden="1"/>' : '/>'));
    const was = /hidden="1"/.test(c);
    return part(a, n - 1, was) + part(n, n, hidden) + part(n + 1, b, was);
  });
}
const open = (name) => new Workbook(fs.readFileSync(path.join(DIR, `${name}.xlsx`)));

// The logos: the well's own when it has them, else those of the ticket. Placed again in every file, because hidden day
// columns would change their width.
function logos(wb, places, own) {
  wb.flush();
  const get = (n) => { const e = wb.entries.find((x) => x.name === n); return e ? e.data : null; };
  const pics = [];
  for (const [sheet, kind, range] of places) {
    let image = own && own[kind];
    if (!image) {
      const rels = String(get(wb.sheetFiles[sheet].replace(/([^/]+)$/, '_rels/$1.rels')) || '');
      const dr = (/Target="\.\.\/(drawings\/[^"]+)"/.exec(rels) || [])[1];
      const xml = String(get(`xl/${dr}`) || ''); const drels = String(get(`xl/${dr.replace(/([^/]+)$/, '_rels/$1.rels')}`) || '');
      const [a, b] = range.split(':').map((x) => colNum(x.replace(/\d+/, '')) - 1);
      const an = (xml.match(/<xdr:twoCellAnchor\b[\s\S]*?<\/xdr:twoCellAnchor>/g) || []).find((x) => { const c = Number((/<xdr:col>(\d+)</.exec(x) || [])[1]); return c >= a && c <= b; });
      const id = an && (/r:embed="([^"]+)"/.exec(an) || [])[1];
      const rel = id && (drels.match(/<Relationship\b[^>]*>/g) || []).find((x) => x.includes(`Id="${id}"`));
      const data = rel && get(`xl/${/Target="\.\.\/([^"]+)"/.exec(rel)[1]}`);
      const info = data && imageInfo(data);
      if (info) image = { ...info, data: Buffer.from(data) };
    }
    if (image) pics.push({ sheet, range, image, name: kind === 'company' ? 'Company logo' : 'Customer logo', replace: true });
  }
  placePictures(wb, pics);
}
const finish = (wb) => {
  // The text of a file without a cached value would be stale: Excel calculates it all when it opens the file.
  const buf = wb.toBuffer(); wb.sheets = {}; return buf;
};

// ---------- service ticket ----------
function fillService(d, own) {
  if (d.products.length > MAX_PRODUCTS) throw new Error(`The service ticket has room for ${MAX_PRODUCTS} products; this period has ${d.products.length}. Choose a shorter period.`);
  const wb = open('service-ticket');
  const h = d.header;
  // MASTER DATA: the ticket's list with the prices of this ticket. The first row of a name is the one Excel looks up.
  const m = wb.sheet('MASTER DATA'); const look = new Map();
  d.price_list.slice(0, 266).forEach((p, i) => {
    const r = i + 2;
    m.set(`A${r}`, i + 1); m.set(`B${r}`, p.name); m.set(`C${r}`, p.koc || ''); m.set(`D${r}`, p.pack || ''); m.set(`E${r}`, p.price);
    const k = p.name.toLowerCase(); if (!look.has(k)) look.set(k, p);
  });
  const vl = (cell, n) => `IFERROR(VLOOKUP(${cell},'MASTER DATA'!$B$2:$E$279,${n},FALSE),"")`;
  const putLook = (sh, ref, cell, n, p, key) => { const x = look.get(p.name.toLowerCase()); if (x && (x[key] ?? null) === (p[key] ?? null) && (p[key] ?? '') !== '') sh.setFormula(ref, vl(cell, n), p[key]); else sh.set(ref, p[key]); };

  const c = wb.sheet('MONTHLY CONSUMPTION');
  [['P6', h.well_name], ['P7', h.rig_name], ['P8', h.field], ['P9', h.contract], ['P10', h.sof_service], ['P11', serial(d.from)], ['P12', serial(d.to)]].forEach(([r, v]) => c.set(r, v));
  const dayCol = (i) => colName(5 + i); // E = day 1 … AI = day 31
  for (let i = 0; i < 31; i++) { c.set(`${dayCol(i)}14`, i < d.days.length ? serial(d.days[i]) : ''); hideColumn(c, 5 + i, i >= d.days.length); }
  const cr = rowsFor(c, LISTS.products, d.products.length);
  cr.forEach((r, i) => {
    const p = d.products[i];
    if (p) {
      c.set(`B${r}`, p.name); putLook(c, `C${r}`, `B${r}`, 3, p, 'pack'); putLook(c, `D${r}`, `B${r}`, 4, p, 'price');
      d.days.forEach((x, k) => { const q = p.by_day[x]; if (!q) return; const ref = `${dayCol(k)}${r}`; c.set(ref, q); frac(wb, c, ref, q); });
    }
    c.setFormula(`AJ${r}`, `SUM(E${r}:AI${r})`, p ? p.qty : 0); if (p) frac(wb, c, `AJ${r}`, p.qty);
    c.setFormula(`AK${r}`, `IFERROR(D${r}*AJ${r},0)`, p ? r6((p.price || 0) * p.qty) : 0);
  });
  const total = sum(d.products.map((p) => (p.price || 0) * p.qty));
  c.setFormula('AK75', 'SUM(AK15:AK74)', total);
  c.set('B77', `The attached Consumption sheet for Well ${h.well_name} dated from ${longDate(d.from, true)} to ${longDate(d.to, true)} (SOF No: ${h.sof_service || ''})`);
  c.set('B84', h.mud_engineer); c.set('K84', h.superintendent); c.set('AD84', h.drilling_engineer);
  if (d.crane) { c.set('AJ89', 'Crane'); c.set('AK89', d.crane); c.set('AJ98', 'Total'); c.setFormula('AK98', 'AK75+AK89', r6(total + d.crane)); }

  const t = wb.sheet('SERVICE TICKET');
  [['H3', h.job_no], ['H4', h.contract], ['H5', h.sof_service], ['H6', serial(d.from)], ['H7', serial(d.to)], ['C10', h.well_name], ['A81', h.mud_engineer], ['H81', h.superintendent]].forEach(([r, v]) => t.set(r, v));
  t.setStyle('I5', t.style('I4')); // the frame has a gap here in the sample
  t.setFormula('C9', "'MONTHLY CONSUMPTION'!P7", h.rig_name || '');
  const tr = rowsFor(t, LISTS.ticket, d.products.length);
  d.products.forEach((p, i) => {
    const r = tr[i]; const s = cr[i];
    t.setFormula(`A${r}`, `'MONTHLY CONSUMPTION'!B${s}`, p.name);
    putLook(t, `C${r}`, `A${r}`, 2, p, 'koc'); putLook(t, `F${r}`, `A${r}`, 3, p, 'pack');
    if (p.price !== null) t.setFormula(`G${r}`, `'MONTHLY CONSUMPTION'!D${s}`, p.price);
    t.setFormula(`H${r}`, `IFERROR('MONTHLY CONSUMPTION'!AJ${s},"")`, p.qty);
    t.setFormula(`I${r}`, `IFERROR(H${r}*G${r},"")`, r6((p.price || 0) * p.qty));
  });
  t.setFormula('I72', 'SUM(I12:I71)', total);
  logos(wb, [['SERVICE TICKET', 'company', 'A1:B1'], ['SERVICE TICKET', 'customer', 'H1:I1'], ['MONTHLY CONSUMPTION', 'company', 'B4:B12'], ['MONTHLY CONSUMPTION', 'customer', 'AG4:AK12']], own);
  return { bytes: finish(wb), total, pages: ['SERVICE TICKET', 'MONTHLY CONSUMPTION'] };
}
// The day cells of the tickets show whole numbers only: a part of a unit gets its decimals.
function frac(wb, sh, ref, v) { if (Math.abs(v - Math.round(v)) > 1e-9) sh.setStyle(ref, wb.numFmtVariant(sh.style(ref), '0.###;;;@', true)); }

// ---------- engineering ticket ----------
function fillEngineering(d, own) {
  if (d.engineers.length > MAX_ENGINEERS) throw new Error(`The engineering ticket has room for ${MAX_ENGINEERS} engineers; this period has ${d.engineers.length}.`);
  const wb = open('engineering-ticket');
  const h = d.header;
  const inPeriod = (x) => x >= d.from && x <= d.to;
  const remark = `The Engineering cost is for Well ${h.well_name} from ${longDate(d.from)} to ${longDate(d.to)} (SOF NO : ${h.sof_eng || ''})`;
  const total = sum(d.engineers.map((e) => (e.rate || 0) * e.total));
  const one = (name, hc, first, sumCol, cost) => {
    const s = wb.sheet(name);
    [h.well_name, h.rig_name, h.field, h.contract, h.sof_eng, serial(d.from), serial(d.to)].forEach((v, i) => s.set(`${hc}${6 + i}`, v));
    for (let i = 0; i < 31; i++) {
      const c = colName(first + i); const x = d.days[i];
      s.set(`${c}14`, x && inPeriod(x) ? h.well_name : ''); s.set(`${c}15`, x ? serial(x) : ''); hideColumn(s, first + i, !x);
    }
    const a = colName(first); const b = colName(first + 30);
    for (let r = 17; r <= 36; r++) {
      const e = d.engineers[r - 17];
      if (e) {
        s.set(`B${r}`, e.name); s.set(`C${r}`, e.position); if (cost) s.set(`D${r}`, e.rate);
        d.days.forEach((x, i) => { const q = e.days[x]; if (q) { const ref = `${colName(first + i)}${r}`; s.set(ref, q); frac(wb, s, ref, q); } });
      }
      s.setFormula(`${sumCol}${r}`, `SUM(${a}${r}:${b}${r})`, e ? e.total : 0); if (e) frac(wb, s, `${sumCol}${r}`, e.total);
      if (cost) { s.setFormula(`AK${r}`, `D${r}*AJ${r}`, e ? r6((e.rate || 0) * e.total) : 0); s.setStyle(`AK${r}`, wb.numFmtVariant(s.style(`AK${r}`), '#,##0.000;;;@')); }
    }
    s.set('B39', remark); s.set('B46', h.mud_engineer);
    return s;
  };
  const c = one('MONTHLY ENG WITH COST', 'P', 5, 'AJ', true);
  c.setFormula('AJ37', 'SUM(AK17:AK36)', total); c.set('AH46', h.superintendent);
  const g = one('MONTHLY ENGINEERING', 'O', 4, 'AI', false); g.set('AA46', h.superintendent);
  logos(wb, [['MONTHLY ENG WITH COST', 'company', 'B4:B12'], ['MONTHLY ENG WITH COST', 'customer', 'AF4:AK12'], ['MONTHLY ENGINEERING', 'company', 'B4:C12'], ['MONTHLY ENGINEERING', 'customer', 'AC4:AI12']], own);
  return { bytes: finish(wb), total, pages: ['MONTHLY ENG WITH COST', 'MONTHLY ENGINEERING'] };
}

// ---------- OBM tracking ----------
function fillObm(d, own) {
  const wb = open('obm-tracking');
  const h = d.header; const n = Math.max(d.obm.in.length, d.obm.out.length);
  if (n > MAX_OBM) throw new Error(`The OBM tracking sheet has room for ${MAX_OBM} lines; this period has ${n}. Choose a shorter period.`);
  // The hidden price master: the whole mud price list of the contract, as in the program's fluid master.
  const m = wb.sheet('Deep OBM New Price Master'); const look = new Map();
  m.set('A1', `OBM PRICE MASTER - ${String(d.obm.contract || '').toUpperCase()}${h.contract ? ` CONTRACT No. ${h.contract}` : ''}`);
  m.set('A2', 'Pick the OBM type from the drop list on the tracking sheet - mud weight and unit rate come from this master.');
  m.set('A3', 'Source: fluid master of the Daily Mud Report program');
  d.obm.price_list.slice(0, 512).forEach((p, i) => {
    const r = i + 5; const k = p.type.toLowerCase(); if (!look.has(k)) look.set(k, p);
    [i + 1, p.type, p.mw, p.owr, p.weighting, '1 bbl (Whole Mud)', p.rate, p.item, p.contract, ''].forEach((v, j) => m.set(`${colName(j + 1)}${r}`, v));
  });
  const t = wb.sheet('OBM Tracking sheet');
  [['H2', h.well_name], ['H3', h.rig_name], ['H4', h.field], ['H6', h.contract], ['H7', serial(d.from)], ['H8', serial(d.to)], ['A80', h.drilling_engineer], ['F80', h.company_man], ['J80', h.mud_engineer]].forEach(([r, v]) => t.set(r, v));
  t.setFormula('N80', 'IF(I80="","",I80)', '');
  const rows = rowsFor(t, LISTS.obm, n);
  const side = (list, [A, B, C, D, E, F, G]) => rows.forEach((r, i) => {
    const x = list[i]; const p = x && look.get(String(x.type || '').toLowerCase());
    const mw = `IF($${C}${r}="","",IFERROR(INDEX(OBM_MW,MATCH($${C}${r},OBM_Type,0)),""))`; const rate = `IF($${C}${r}="","",IFERROR(INDEX(OBM_Price,MATCH($${C}${r},OBM_Type,0)),""))`;
    if (x) {
      // A date in every row whatever the format of the row.
      t.set(`${A}${r}`, serial(x.date)); t.setStyle(`${A}${r}`, t.style(`${A}12`));
      t.set(`${B}${r}`, x.note || ''); t.set(`${C}${r}`, x.type || ''); t.set(`${F}${r}`, x.volume);
      if (p && Math.abs((p.mw ?? -1) - (x.mw ?? -1)) < 1e-6) t.setFormula(`${D}${r}`, mw, x.mw); else t.set(`${D}${r}`, x.mw);
      if (p && Math.abs((p.rate ?? -1) - (x.rate ?? -1)) < 1e-6) t.setFormula(`${E}${r}`, rate, x.rate); else t.set(`${E}${r}`, x.rate);
    } else { t.setFormula(`${D}${r}`, mw, ''); t.setFormula(`${E}${r}`, rate, ''); }
    t.setFormula(`${G}${r}`, `IF(OR(${E}${r}="",${F}${r}=""),"",${E}${r}*${F}${r})`, x && x.rate !== null && x.volume !== null ? r6(x.rate * x.volume) : '');
  });
  side(d.obm.in, ['A', 'B', 'C', 'D', 'E', 'F', 'G']); side(d.obm.out, ['H', 'I', 'J', 'K', 'L', 'M', 'N']);
  const tot = (xs) => [sum(xs.map((x) => x.volume)), sum(xs.map((x) => (x.rate || 0) * (x.volume || 0)))];
  const [vi, ci] = tot(d.obm.in); const [vo, co] = tot(d.obm.out);
  t.setFormula('F73', 'SUM(F12:F72)', vi); t.setFormula('G73', 'SUM(G12:G72)', ci); t.setFormula('M73', 'SUM(M12:M72)', vo); t.setFormula('N73', 'SUM(N12:N72)', co);
  t.set('A74', `REMARKS:  ${d.obm.remarks || ''}`.trimEnd());
  logos(wb, [['OBM Tracking sheet', 'customer', 'A1:B8'], ['OBM Tracking sheet', 'company', 'L1:N8']], own);
  return { bytes: finish(wb), total: r6(ci - co), pages: ['OBM Tracking sheet'] };
}

module.exports = { fillService, fillEngineering, fillObm, longDate, serial, MONTHS };
