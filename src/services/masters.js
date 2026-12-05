'use strict';
// Readers for master lists laid out as people keep them in Excel (not the import template):
// engineers roster, product master list, OBM price list and a planned wellpath (survey) report.
// Each returns { sheets, notes }: sheets whose headers are the module's own field labels (with units),
// so the usual mapping, unit conversion, validation, correction and commit steps run unchanged.

const blank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const text = (v) => (blank(v) ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).replace(/\s+/g, ' ').trim());
const lc = (v) => text(v).toLowerCase();
const numOf = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = text(v).replace(/,/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

// Cells of one row with merged-cell copies removed (ExcelJS repeats a merged value in every cell it covers).
function cellsOf(sheet, r) {
  const row = sheet.rows[r] || [];
  return row.map((v, c) => (sheet.covered && sheet.covered.has(`${r}:${c}`) ? null : v));
}
// First row (within maxRow) where every test matches some cell. Returns { row, cols: { key: colIndex } } or null.
function findHeader(sheet, tests, { maxRow = 40, from = 0, accept = () => true } = {}) {
  for (let r = from; r < Math.min(sheet.rows.length, from + maxRow); r++) {
    const row = cellsOf(sheet, r).map(lc);
    const cols = {};
    for (const [key, re, not] of tests) {
      const c = row.findIndex((t, i) => t && re.test(t) && !(not && not.test(t)) && !Object.values(cols).includes(i));
      if (c >= 0) cols[key] = c;
    }
    if (tests.filter((t) => t[3] !== false).every(([key]) => key in cols) && accept(cols)) return { row: r, cols };
  }
  return null;
}
// Columns a header cell spans when it is merged across several columns ("Unit" over D:E).
function spanOf(sheet, r, c) { return (sheet.spans && sheet.spans.get(`${r}:${c}`)) || 1; }
// A sheet already laid out as the import template (its own field labels) needs no reading.
function isTemplate(sheet, r, labels) {
  const row = cellsOf(sheet, r).map(lc);
  return labels.every((l) => row.includes(l));
}
// Units written in square brackets on the row under a header ("[ft]", "[°/100ft]").
function unitRow(sheet, r) {
  const row = cellsOf(sheet, r);
  const hits = row.filter((v) => /^\s*\[.*\]\s*$/.test(text(v))).length;
  return hits >= 2 ? row.map((v) => text(v).replace(/^\[|\]$/g, '').trim()) : null;
}

// ---------- engineers ----------
const ENG_TESTS = [
  ['name', /(^|\s)name\b|engineer|employee name/, /company|sheet|file/],
  ['id', /^(employee )?id\b|employee id|emp\.? ?id|staff id|badge|employee no/, null, false],
  ['position', /position|designation|job title|^title$|^role$/, null, false],
  ['location', /work location|^location$|^base$/, null, false],
  ['email', /e-?mail/, null, false],
  ['phone', /phone|mobile|contact no/, null, false],
  ['company', /company|employer/, null, false],
  ['nationality', /nationality/, null, false],
  ['status', /^status$|^active$/, null, false],
  ['notes', /^notes?$|remarks?|comments?/, null, false],
];
function engineerRows(sheet) {
  // A roster needs a name column and an ID or position column beside it.
  let h = findHeader(sheet, ENG_TESTS, { maxRow: 8, accept: (c) => c.id !== undefined || c.position !== undefined });
  if (!h) {
    // A roster whose name column is headed with a person's name instead of "Name": the column after "Sr. No.".
    const g = findHeader(sheet, [['sr', /^s\.? ?\/? ?no|^sr\b|^serial/], ...ENG_TESTS.slice(1, 4).map(([k, re]) => [k, re])], { maxRow: 8 });
    if (g) h = { row: g.row, cols: { name: g.cols.sr + 1, id: g.cols.id, position: g.cols.position, location: g.cols.location } };
  }
  if (!h || isTemplate(sheet, h.row, ['engineer name', 'employee id', 'status'])) return null;
  const out = [];
  for (let r = h.row + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] || [];
    const name = text(row[h.cols.name]);
    if (!name) continue;
    // Signature blocks, totals and day codes under a roster are not engineers.
    if (/^\d+$/.test(name) || /signature|total|prepared by|approved by|operations manager$/i.test(name)) continue;
    const g = (k) => (h.cols[k] === undefined ? null : text(row[h.cols[k]]) || null);
    let id = g('id'); let position = g('position');
    // A position typed in the ID column (ID left out) is still the position.
    if (id && !/\d/.test(id)) { if (!position || /^0$/.test(position)) position = id; id = null; }
    if (position && !/[a-z]/i.test(position)) position = null;
    out.push({ name, id, position, location: g('location'), email: g('email'), phone: g('phone'), company: g('company'), nationality: g('nationality'), status: g('status'), notes: g('notes'), r });
  }
  return { header: h, rows: out };
}

// ---------- engineers' monthly rota ----------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthNo = (t) => { const m = lc(t).match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?$/); return m ? MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[1])) + 1 : 0; };
const fullYear = (y) => (y < 100 ? 2000 + y : y);
// Month of a roster sheet from its name ("Jan-24", "January 2025", "May-2026").
function monthFromName(name) {
  const m = lc(name).match(/^([a-z]+)[\s\-_.]*(\d{2}|\d{4})$/);
  const mo = m ? monthNo(m[1]) : 0;
  return mo ? { year: fullYear(Number(m[2])), month: mo } : null;
}
// Month and year written in the sheet's title rows ("Month | July", "Month: July", "Year | 2025").
function monthFromCells(sheet, upto) {
  let month = 0; let year = 0;
  for (let r = 0; r < upto; r++) {
    const row = cellsOf(sheet, r).map(text);
    row.forEach((t, c) => {
      const mm = t.match(/^month\s*:?\s*([a-z]*)$/i); const yy = t.match(/^year\s*:?\s*(\d{4})?$/i);
      const next = row.slice(c + 1).find((x) => x) || '';
      if (mm && !month) month = monthNo(mm[1]) || monthNo(next);
      if (yy && !year) year = Number(yy[1] || (/^\d{4}$/.test(next) ? next : 0));
    });
  }
  return month && year ? { year, month } : null;
}
// Day codes explained above the roster ("KJ | Kuwait Job/Rig", "D | Days off").
function legendOf(sheet, upto) {
  const legend = {};
  for (let r = 0; r < upto; r++) {
    const row = cellsOf(sheet, r).map(text);
    row.forEach((t, c) => { if (/^[A-Z]{1,4}$/.test(t) && row[c + 1] && /[a-z]/.test(row[c + 1])) legend[t] = row[c + 1]; });
  }
  return legend;
}
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// One roster sheet: per engineer row the code for each day, the sheet's day totals and remarks.
function rotaOf(sheet, x) {
  const hr = x.header.row;
  const named = monthFromName(sheet.name); const written = monthFromCells(sheet, hr);
  const when = named || written;
  if (!when) return null;
  const head = cellsOf(sheet, hr).map(text);
  const legend = legendOf(sheet, hr);
  const firstData = Math.max(...Object.values(x.header.cols)) + 1;
  // Totals: columns headed with a day code, then "Total Days"; anything after that is a remark.
  const codeCols = []; let totalCol = -1;
  head.forEach((t, c) => {
    if (c < firstData) return;
    if (/^total/i.test(t)) { if (totalCol < 0) totalCol = c; } else if (totalCol < 0 && /^[A-Z]{1,4}$/.test(t)) codeCols.push(c);
  });
  if (!codeCols.length && totalCol < 0) return null; // a plain list, not a rota
  const lastDay = (codeCols.length ? codeCols[0] : totalCol) - 1;
  const nDays = Math.min(lastDay - firstData + 1, daysIn(when.year, when.month));
  if (nDays < 28) return null;
  const rota = new Map();
  for (const e of x.rows) {
    const row = sheet.rows[e.r] || [];
    const days = Array.from({ length: nDays }, (_, i) => text(row[firstData + i]).toUpperCase() || null);
    if (!days.some(Boolean)) continue;
    const totals = {};
    for (const c of codeCols) { const n = numOf(row[c]); totals[head[c]] = n ?? days.filter((d) => d === head[c]).length; }
    for (const d of days) if (d && !(d in totals)) totals[d] = days.filter((x2) => x2 === d).length;
    const remarks = row.slice((totalCol >= 0 ? totalCol : lastDay) + 1).map(text).filter((t) => t && /[a-z]/i.test(t)).join('; ') || null;
    rota.set(e, { year: when.year, month: when.month, sheet: text(sheet.name), location: e.location, position: e.position, days, totals,
      total: totalCol >= 0 ? numOf(row[totalCol]) : days.filter(Boolean).length, remarks, legend });
  }
  return { when, named, written, rota };
}
// Levenshtein distance, for names typed two ways ("Ionut Andrie Popa" / "Ionut Andrei Popa").
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function engineersForImport(sheets) {
  if (!sheets || !sheets.length) return { sheets: [], notes: [] };
  const found = sheets.map((s) => ({ s, x: engineerRows(s) })).filter((f) => f.x && f.x.rows.length);
  if (!found.length) return { sheets: [], notes: ['No engineer list (name and ID columns) found.'] };
  // The master list: a sheet named like an employee database, otherwise the one with the most engineers.
  const named = found.filter((f) => /employee|engineer|staff|personnel|master|database/i.test(f.s.name));
  const pick = (named.length ? named : found).reduce((a, b) => (b.x.rows.length > a.x.rows.length ? b : a));
  const people = []; const byId = new Map(); const byName = new Map();
  const nkey = (n) => lc(n);
  const add = (e, from) => { const p = { ...e, from, rota: [] }; people.push(p); if (p.id) byId.set(p.id, p); byName.set(nkey(p.name), p); return p; };
  pick.x.rows.forEach((e) => { if (!(e.id && byId.has(e.id)) && !byName.has(nkey(e.name))) add(e, pick.s.name); });
  const notes = [`${pick.x.rows.length} engineers on sheet "${pick.s.name}"${pick.s.hidden ? ' (hidden sheet)' : ''}.`];
  // Every other sheet: monthly rosters (also hidden ones) add their people and each month's rota.
  const months = []; const fuzzy = new Set(); const mismatch = [];
  for (const f of found.filter((x) => x !== pick)) {
    const ro = rotaOf(f.s, f.x);
    if (ro) months.push({ f, ro });
    else months.push({ f, ro: null });
  }
  // Oldest month first, so the latest roster gives the current position and work location.
  const order = (m) => (m.ro ? m.ro.when.year * 12 + m.ro.when.month : 1e9);
  months.sort((a, b) => order(a) - order(b));
  const added = [];
  for (const { f, ro } of months) {
    if (ro && ro.named && ro.written && (ro.named.month !== ro.written.month || ro.named.year !== ro.written.year)) {
      mismatch.push(`"${f.s.name}" says ${MONTHS[ro.written.month - 1]} ${ro.written.year} inside; taken as ${MONTHS[ro.named.month - 1]} ${ro.named.year} from the sheet name`);
    }
    for (const e of f.x.rows) {
      let p = (e.id && byId.get(e.id)) || byName.get(nkey(e.name));
      if (!p) {
        const close = people.find((q) => nkey(q.name).length > 8 && editDistance(nkey(q.name), nkey(e.name)) <= 2 && (!e.id || !q.id || e.id === q.id));
        if (close) { p = close; fuzzy.add(`"${e.name}" (sheet ${f.s.name}) taken as ${close.name}${close.id ? ` (${close.id})` : ''}`); byName.set(nkey(e.name), p); }
      }
      if (!p) { p = add(e, f.s.name); added.push(p); }
      if (!p.id && e.id && !byId.has(e.id)) { p.id = e.id; byId.set(e.id, p); }
      if (p.from !== pick.s.name) { // people only on rosters take their latest details
        if (e.position) p.position = e.position;
        if (e.location) p.location = e.location;
      } else {
        if (!p.position && e.position) p.position = e.position;
        if (!p.location && e.location) p.location = e.location;
      }
      const m = ro && ro.rota.get(e);
      if (m) {
        const i = p.rota.findIndex((x) => x.year === m.year && x.month === m.month);
        if (i >= 0) p.rota[i] = m; else p.rota.push(m);
      }
    }
  }
  if (added.length) notes.push(`${added.length} more people found only on the monthly sheets and added: ${added.map((e) => `${e.name}${e.id ? ` (${e.id})` : ' (no ID)'}`).join(', ')}.`);
  if (fuzzy.size) notes.push(`Names spelled another way were joined: ${[...fuzzy].join('; ')}. Check them in the preview.`);
  const rotaSheets = months.filter((m) => m.ro);
  if (rotaSheets.length) {
    const first = rotaSheets[0].ro.when; const last = rotaSheets[rotaSheets.length - 1].ro.when;
    notes.push(`Monthly rota read from ${rotaSheets.length} sheets, ${MONTHS[first.month - 1]} ${first.year} to ${MONTHS[last.month - 1]} ${last.year}: the code for each day, the day totals and remarks.`);
    const dup = rotaSheets.map((m) => `${m.ro.when.year}-${m.ro.when.month}`).filter((k, i, a) => a.indexOf(k) !== i);
    if (dup.length) notes.push(`Two sheets are for the same month (${[...new Set(dup)].join(', ')}); the later sheet is kept.`);
  }
  if (mismatch.length) notes.push(`Month written inside a sheet differs from its name: ${mismatch.join('; ')}.`);
  const skipped = months.filter((m) => !m.ro && m.f.s !== pick.s).map((m) => m.f.s.name);
  if (skipped.length) notes.push(`Sheets with names only (no daily rota): ${skipped.join(', ')}.`);
  const noId = people.filter((e) => !e.id).map((e) => e.name);
  if (noId.length) notes.push(`No employee ID for: ${noId.join(', ')}.`);
  const headers = ['Employee ID', 'Engineer Name', 'Position', 'Work Location', 'Company', 'Email', 'Phone', 'Nationality', 'Status', 'Notes', 'Rota Months'];
  const rows = people.map((e) => [e.id, e.name, e.position, e.location, e.company, e.email, e.phone, e.nationality,
    e.status ? (/^(inactive|no|n|0|left|resigned)$/i.test(e.status) ? 'Inactive' : 'Active') : null, e.notes, e.rota.length || null]);
  const sheet = { name: `Read from workbook: engineers (${pick.s.name}${rotaSheets.length ? ` and ${rotaSheets.length} monthly sheets` : ''})`, rows: [headers, ...rows], extracted: true };
  sheet.rota = Object.fromEntries(people.map((e, i) => [i + 1, e.rota]).filter(([, r]) => r.length));
  return { sheets: [sheet], notes };
}

// ---------- product master list ----------
const PACKAGES = /^(drum|sack|bag|b\/?bag|big bag|bulk|pail|can|tote|ibc|box|carton|tin|bottle|jerrican|jerry can|container|isotank|tank|each|pc|pcs|piece)$/i;
const MEASURES = /^(gal|gals|gallon|bbl|l|ltr|litre|liter|kg|kgs|lb|lbs|mt|ton|tonne|m3|g|oz|ea)$/i;
const PRODUCT_TESTS = [
  ['name', /brand name|product name|trade name|^product$|^item$|^material$|description|^name$/],
  ['category', /category|function|^class$|product type/, null, false],
  ['price', /price|cost|rate/, null, false],
  ['unit', /^unit$|^uom$|unit of measure|pack/, /price/, false],
  ['size', /^size$|pack size|unit size/, null, false],
  ['sg', /\bs\.?g\.?\b|specific gravity|density/, null, false],
  ['code', /code|item no|sap|part no|material no/, null, false],
  ['supplier', /supplier|vendor|manufacturer/, null, false],
  ['packaging', /packaging|package/, null, false],
  ['status', /status/, null, false],
];
const slugCode = (name) => text(name).toUpperCase().replace(/[^A-Z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

function productsForImport(sheets) {
  const out = []; const notes = [];
  for (const sheet of sheets || []) {
    const h = findHeader(sheet, PRODUCT_TESTS, { maxRow: 15 });
    if (!h || (h.cols.price === undefined && h.cols.unit === undefined) || isTemplate(sheet, h.row, ['product code', 'product name'])) continue;
    // Merged header cells ("Unit" over two columns, "Size" over two) hold several values side by side.
    const block = (k) => (h.cols[k] === undefined ? [] : Array.from({ length: spanOf(sheet, h.row, h.cols[k]) }, (_, i) => h.cols[k] + i));
    const packCols = [...new Set([...block('unit'), ...block('size'), ...block('packaging')])];
    const currency = (lc(cellsOf(sheet, h.row)[h.cols.price]).match(/\b(kwd|usd|sar|aed|eur|gbp|inr|qar|omr|bhd)\b/) || [])[1];
    // A plain list with its own codes and no merged columns maps directly; only other layouts are read here.
    if (h.cols.code !== undefined && !currency && !packCols.some((c) => spanOf(sheet, h.row, c) > 1)) continue;
    // First data row: after the header and any merged header rows below it.
    let r0 = h.row + 1;
    while (r0 < sheet.rows.length && cellsOf(sheet, r0).every((v, c) => blank(v) || (sheet.covered && sheet.covered.has(`${r0}:${c}`)))) r0++;
    const rows = []; const mismatch = []; const noSg = []; const codes = new Set(); const generated = new Set();
    for (let r = r0; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] || [];
      const name = text(row[h.cols.name]);
      if (!name) continue;
      let packText = null; let packNum = null; let measure = null; let pkg = null;
      for (const c of packCols) {
        const v = row[c]; const t = text(v);
        if (!t) continue;
        if (/^\d+(\.\d+)?\s*[a-z]/i.test(t)) packText = packText || t; // "55 Gal", "1.5 MT"
        else if (numOf(v) !== null) packNum = packNum ?? numOf(v);
        else if (MEASURES.test(t)) measure = measure || t;
        else if (PACKAGES.test(t.replace(/\s+/g, ' '))) pkg = pkg || t;
        else pkg = pkg || t;
      }
      if (!packText && packNum !== null && measure) packText = `${packNum} ${measure}`;
      const tn = packText ? numOf(packText.match(/^[\d.]+/)[0]) : null;
      if (packText && packNum !== null && tn !== null && Math.abs(tn - packNum) > 1e-9) mismatch.push(`${name} (${packText} but ${packNum} in the size column)`);
      const sgRaw = h.cols.sg === undefined ? null : row[h.cols.sg];
      const sg = numOf(sgRaw);
      if (h.cols.sg !== undefined && sg === null) noSg.push(name);
      let code = h.cols.code === undefined ? '' : text(row[h.cols.code]);
      if (!code) {
        code = slugCode(name);
        let n = 2; const base = code;
        while (codes.has(code) && !rows.some((x) => x[1] === name)) code = `${base}-${n++}`;
        generated.add(code);
      }
      codes.add(code);
      rows.push([code, name, h.cols.category === undefined ? null : text(row[h.cols.category]) || null, pkg || measure || null, packText,
        sg, h.cols.price === undefined ? null : numOf(row[h.cols.price]), currency ? currency.toUpperCase() : null,
        h.cols.supplier === undefined ? null : text(row[h.cols.supplier]) || null]);
    }
    if (!rows.length) continue;
    const headers = ['Product Code', 'Product Name', 'Product Category', 'Unit of Measurement', 'Packaging Type', 'Specific Gravity', 'Product Cost', 'Currency', 'Supplier'];
    out.push({ name: `Read from workbook: products (${sheet.name})`, rows: [headers, ...rows], extracted: true, generatedCodes: generated });
    notes.push(`${rows.length} products on sheet "${sheet.name}"${currency ? `, prices in ${currency.toUpperCase()}` : ''}.`);
    if (generated.size) notes.push(`The list has no product codes, so codes were made from the product names (for example ${[...generated][0]}). A product already in the master list with the same name is updated, not added again.`);
    if (mismatch.length) notes.push(`Pack size differs between the two size columns for ${mismatch.join('; ')}. The written pack size was used; please check.`);
    if (noSg.length) notes.push(`No specific gravity for ${noSg.join(', ')}.`);
  }
  return { sheets: out, notes };
}

// ---------- OBM / mud price list ----------
const OBM_TESTS = [
  ['type', /obm type|mud type|fluid type|formulation|description|^type$/],
  ['price', /price|cost|rate/],
  ['size', /unit size|^unit$|^size$|uom/, /price/, false],
  ['contract', /contract/, null, false],
  ['remarks', /remark|note|comment/, null, false],
  ['sn', /^s\/?n|^sr|^no\.?$/, null, false],
];
function obmForImport(sheets) {
  const out = []; const notes = [];
  for (const sheet of sheets || []) {
    const h = findHeader(sheet, OBM_TESTS, { maxRow: 10 });
    if (!h || isTemplate(sheet, h.row, ['formulation id'])) continue;
    const sizeCols = h.cols.size === undefined ? [] : Array.from({ length: spanOf(sheet, h.row, h.cols.size) }, (_, i) => h.cols.size + i);
    const priceHdr = lc(cellsOf(sheet, h.row)[h.cols.price]);
    const currency = (priceHdr.match(/\b(kwd|usd|sar|aed|eur|gbp|inr|qar|omr|bhd)\b/) || [])[1];
    const rows = []; const ids = new Map(); let unparsed = 0;
    for (let r = h.row + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] || [];
      const type = text(row[h.cols.type]);
      if (!type) continue;
      const price = numOf(row[h.cols.price]);
      // "OBM 80/20 CaCO3,  MW-7.4": system, oil/water ratio, weighting material and mud weight.
      const sys = (type.match(/^\s*(OBM|SBM|WBM|LTOBM|RDF|[A-Z]{2,5})\b/i) || [])[1] || null;
      const owr = (type.match(/(\d{2,3})\s*\/\s*(\d{1,2})\b/) || []);
      const mw = numOf((type.match(/\bMW\s*[-:=]?\s*([\d.]+)/i) || [])[1]);
      if (mw === null) unparsed++;
      const weight = /caco3|calcium carbonate|marble/i.test(type) ? 'CaCO3' : /hematite/i.test(type) ? 'Hematite' : /barite/i.test(type) ? 'Barite' : null;
      const contract = h.cols.contract === undefined ? null : text(row[h.cols.contract]) || null;
      const sizeVals = sizeCols.map((c) => text(row[c])).filter(Boolean);
      const unitSize = sizeVals.find((v) => /^\d/.test(v)) || null; // "1 bbl"
      const fluidClass = sizeVals.find((v) => !/^\d/.test(v)) || null; // "Whole Mud"
      // An ID that stays the same when the list is imported again: contract, type and mud weight.
      const cPart = contract ? (/^dev/i.test(contract) ? 'DEV' : /deep/i.test(contract) ? 'DEEP' : text(contract).toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8)) : null;
      const tPart = type.replace(/,?\s*MW\s*[-:=]?\s*[\d.]+/i, '').toUpperCase().replace(/[^A-Z0-9/]+/g, '-').replace(/^-+|-+$/g, '');
      let id = [cPart, tPart, mw !== null ? `MW${mw.toFixed(1)}` : null].filter(Boolean).join('-');
      const n = (ids.get(id) || 0) + 1; ids.set(id, n);
      if (n > 1) id = `${id}-${n}`;
      rows.push([id, type, sys ? sys.toUpperCase() : null, owr.length ? `${owr[1]}/${owr[2]}` : null, weight, mw, fluidClass, unitSize, price, currency ? currency.toUpperCase() : null, contract,
        h.cols.remarks === undefined ? null : text(row[h.cols.remarks]) || null]);
    }
    if (!rows.length) continue;
    const headers = ['Formulation ID', 'Formulation Name', 'Mud System', 'Oil/Water Ratio', 'Weighting Material', 'Mud Weight (ppg)', 'Fluid Class', 'Unit Size', 'Unit Price', 'Currency', 'Contract Type', 'Remarks'];
    out.push({ name: `Read from workbook: mud price list (${sheet.name})`, rows: [headers, ...rows], extracted: true });
    const contracts = [...new Set(rows.map((x) => x[10]).filter(Boolean))];
    notes.push(`${rows.length} mud types on sheet "${sheet.name}"${contracts.length ? ` (${contracts.join(', ')})` : ''}. Mud weight and oil/water ratio are read from the type name, for example "${rows[0][1]}".`);
    if (!currency) notes.push('The price column does not say the currency; set it in the Currency column if needed.');
    if (unparsed) notes.push(`${unparsed} rows have no "MW-" mud weight in their name.`);
  }
  return { sheets: out, notes };
}

// ---------- planned wellpath report ----------
const SV_COLS = [
  ['md', /^md$|measured depth/], ['inc', /^inc|inclination/], ['azi', /^azi|azimuth/, /section/],
  ['tvd', /^tvd$|true vertical/, /ss|sub/, false], ['tvdss', /tvdss|tvd ss|sub ?sea/, null, false],
  ['north', /^north$|^n\/s$|^\+n\/-s|local n|northing/, /grid/, false], ['east', /^east$|^e\/w$|^\+e\/-w|local e|easting/, /grid/, false],
  ['grid_east', /grid east|map e|easting \(map\)/, null, false], ['grid_north', /grid north|map n/, null, false],
  ['lat', /latitude/, null, false], ['lon', /longitude/, null, false],
  ['dls', /^dls|dog ?leg/, null, false], ['toolface', /tool ?face|^tf/, null, false],
  ['build', /build/, null, false], ['turn', /turn/, null, false], ['vs', /vert(ical)? ?sect|^vs$/, null, false],
  ['comment', /comment|remark|note/, null, false],
];
// Label / value pairs above the survey table ("Operator | Kuwait Oil Company", "Section Azimuth | 144.565°").
function surveyInfo(sheet, upTo) {
  const info = []; const tables = {}; let title = null;
  for (let r = 0; r < upTo; r++) {
    const vals = cellsOf(sheet, r).map(text).filter(Boolean);
    if (!vals.length) continue;
    if (vals.length === 1) { title = vals[0]; continue; }
    // A table: a header row followed by rows of the same width (casing sections, targets, survey programme).
    // (Rows of label / value pairs have at most four cells; a table header has more, or units under it.)
    const isHeader = (vals.length >= 5 || unitRow(sheet, r + 1)) && vals.every((v) => numOf(v) === null) && /md|tvd|north|name|sec|string|size/i.test(vals.join(' '));
    if (isHeader) {
      const cols = cellsOf(sheet, r).map((v, c) => [text(v), c]).filter(([v]) => v);
      let rr = r + 1;
      const units = unitRow(sheet, rr) ? cellsOf(sheet, rr++).map((v) => text(v).replace(/^\[|\]$/g, '')) : null;
      // Row names in a column with no header ("Slot Location", "Facility Reference Pt").
      const firstCol = Math.min(...cols.map(([, c]) => c));
      const nameCol = cellsOf(sheet, rr).findIndex((v, c) => c < firstCol && text(v) && numOf(v) === null);
      if (nameCol >= 0) cols.unshift(['Name', nameCol]);
      const rowsOut = [];
      for (; rr < upTo; rr++) {
        const rv = cellsOf(sheet, rr);
        if (rv.every(blank)) break;
        if (rv.map(text).filter(Boolean).length === 1) break;
        rowsOut.push(Object.fromEntries(cols.map(([h, c]) => [units && units[c] ? `${h} (${units[c]})` : h, numOf(rv[c]) ?? (text(rv[c]) || null)])));
      }
      tables[title || `Table ${Object.keys(tables).length + 1}`] = rowsOut;
      r = rr - 1;
      continue;
    }
    for (let i = 0; i + 1 < vals.length; i += 2) info.push([vals[i], vals[i + 1]]);
  }
  return { info, tables };
}
function surveyForImport(sheets) {
  const out = []; const notes = [];
  for (const sheet of sheets || []) {
    const h = findHeader(sheet, SV_COLS, { maxRow: 400 });
    if (!h) continue;
    const hdrRow = cellsOf(sheet, h.row).map(text);
    const units = unitRow(sheet, h.row + 1);
    const unitOf = (k) => {
      const c = h.cols[k];
      const u = units ? units[c] : (hdrRow[c].match(/\(([^)]+)\)|\[([^\]]+)\]/) || [])[1];
      return u ? u.replace(/°/g, 'deg').replace(/\s+/g, '').replace(/^deg\/100ft$/i, 'deg/100ft').replace(/^deg\/30m$/i, 'deg/30m') : null;
    };
    const depthU = /m$/i.test(unitOf('md') || '') && !/ft/i.test(unitOf('md') || '') ? 'm' : 'ft';
    const dlsU = unitOf('dls') || unitOf('build') || (depthU === 'ft' ? 'deg/100ft' : 'deg/30m');
    const gridU = unitOf('grid_east') === 'm' ? 'm' : depthU;
    const first = h.row + (units ? 2 : 1);
    const stations = [];
    for (let r = first; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] || [];
      const md = numOf(row[h.cols.md]);
      if (md === null) { if (stations.length && cellsOf(sheet, r).every(blank)) break; continue; }
      const g = (k) => (h.cols[k] === undefined ? null : numOf(row[h.cols[k]]));
      const t = (k) => (h.cols[k] === undefined ? null : text(row[h.cols[k]]) || null);
      stations.push({ md, inc: g('inc'), azi: g('azi'), tvd: g('tvd'), tvdss: g('tvdss'), north: g('north'), east: g('east'), grid_east: g('grid_east'), grid_north: g('grid_north'),
        lat: t('lat'), lon: t('lon'), dls: g('dls'), toolface: g('toolface'), build: g('build'), turn: g('turn'), vs: g('vs'), comment: t('comment') });
    }
    if (stations.length < 2) continue;
    // A point listed twice at the same depth (a casing point or KOP marker) is one station with both comments.
    const merged = []; let joined = 0;
    for (const s of stations) {
      const prev = merged[merged.length - 1];
      if (prev && Math.abs(prev.md - s.md) < 1e-6 && Math.abs((prev.inc ?? 0) - (s.inc ?? 0)) < 1e-6 && Math.abs((prev.azi ?? 0) - (s.azi ?? 0)) < 1e-6) {
        prev.comment = [prev.comment, s.comment].filter(Boolean).join('; ') || null;
        joined++;
      } else merged.push({ ...s });
    }
    const meta = surveyInfo(sheet, h.row);
    const az = meta.info.find(([k]) => /section azimuth|vs azimuth|vertical section azimuth/i.test(k));
    const section_azimuth_deg = az ? numOf(String(az[1]).replace(/[°\s]|deg/gi, '')) : null;
    const headers = ['Measured Depth (MD) (' + depthU + ')', 'Inclination', 'Azimuth', `TVD (${depthU})`, `TVDSS (${depthU})`, `Northing (${depthU})`, `Easting (${depthU})`,
      `Grid East (${gridU})`, `Grid North (${gridU})`, 'Latitude', 'Longitude', `Dogleg Severity (DLS) (${dlsU})`, 'Toolface', `Build Rate (${dlsU})`, `Turn Rate (${dlsU})`, `Vertical Section (${depthU})`, 'Comments'];
    const rows = merged.map((s) => [s.md, s.inc, s.azi, s.tvd, s.tvdss, s.north, s.east, s.grid_east, s.grid_north, s.lat, s.lon, s.dls, s.toolface, s.build, s.turn, s.vs, s.comment]);
    out.push({ name: `Read from workbook: survey stations (${sheet.name})`, rows: [headers, ...rows], extracted: true, survey: { ...meta, section_azimuth_deg } });
    notes.push(`${merged.length} stations from ${merged[0].md} to ${merged[merged.length - 1].md} ${depthU} on sheet "${sheet.name}".`);
    if (joined) notes.push(`${joined} stations listed twice at the same depth (casing points, KOP) were joined, keeping both comments.`);
    if (section_azimuth_deg !== null) notes.push(`Vertical section azimuth ${section_azimuth_deg}° is set on the survey revision.`);
    const tnames = Object.keys(meta.tables);
    if (meta.info.length || tnames.length) notes.push(`Report details kept with the survey: ${meta.info.length} header values${tnames.length ? ` and ${tnames.join(', ')}` : ''}.`);
  }
  return { sheets: out, notes };
}

module.exports = { engineersForImport, productsForImport, obmForImport, surveyForImport, slugCode, findHeader, cellsOf };
