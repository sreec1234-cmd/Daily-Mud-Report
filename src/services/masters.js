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
  const h = findHeader(sheet, ENG_TESTS, { maxRow: 8, accept: (c) => c.id !== undefined || c.position !== undefined });
  if (!h || isTemplate(sheet, h.row, ['engineer name', 'employee id', 'status'])) return null;
  const out = [];
  for (let r = h.row + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] || [];
    const name = text(row[h.cols.name]);
    if (!name) continue;
    // Signature blocks, totals and day codes under a roster are not engineers.
    if (/^\d+$/.test(name) || /signature|total|prepared by|approved by|operations manager$/i.test(name)) continue;
    const g = (k) => (h.cols[k] === undefined ? null : text(row[h.cols[k]]) || null);
    let id = g('id');
    if (id && !/\d/.test(id)) id = null;
    out.push({ name, id, position: g('position'), location: g('location'), email: g('email'), phone: g('phone'), company: g('company'), nationality: g('nationality'), status: g('status'), notes: g('notes') });
  }
  return { header: h, rows: out };
}
function engineersForImport(sheets) {
  if (!sheets || !sheets.length) return { sheets: [], notes: [] };
  const found = sheets.map((s) => ({ s, x: engineerRows(s) })).filter((f) => f.x && f.x.rows.length);
  if (!found.length) return { sheets: [], notes: ['No engineer list (name and ID columns) found.'] };
  // The master list: a sheet named like an employee database, otherwise the one with the most engineers.
  const named = found.filter((f) => /employee|engineer|staff|personnel|master|database/i.test(f.s.name));
  const pick = (named.length ? named : found).reduce((a, b) => (b.x.rows.length > a.x.rows.length ? b : a));
  const key = (e) => e.name.toLowerCase();
  const have = new Set(pick.x.rows.map(key));
  const headers = ['Employee ID', 'Engineer Name', 'Position', 'Work Location', 'Company', 'Email', 'Phone', 'Nationality', 'Status', 'Notes'];
  const rows = pick.x.rows.map((e) => [e.id, e.name, e.position, e.location, e.company, e.email, e.phone, e.nationality,
    e.status ? (/^(inactive|no|n|0|left|resigned)$/i.test(e.status) ? 'Inactive' : 'Active') : null, e.notes]);
  const notes = [`${pick.x.rows.length} engineers on sheet "${pick.s.name}"${pick.s.hidden ? ' (hidden sheet)' : ''}.`];
  const noId = pick.x.rows.filter((e) => !e.id).map((e) => e.name);
  if (noId.length) notes.push(`No employee ID for: ${noId.join(', ')}.`);
  // Visible sheets (for example the current month's roster) that list people the master list does not have.
  for (const f of found.filter((x) => x !== pick && !x.s.hidden)) {
    const extra = f.x.rows.filter((e) => !have.has(key(e)));
    if (extra.length) notes.push(`Sheet "${f.s.name}" also lists ${extra.map((e) => `${e.name}${e.id ? ` (${e.id})` : ''}`).join(', ')}, not in "${pick.s.name}". Choose that sheet to import them.`);
  }
  return { sheets: [{ name: `Read from workbook: engineers (${pick.s.name})`, rows: [headers, ...rows], extracted: true }], notes };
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
