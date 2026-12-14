'use strict';
// Reusable Excel import engine: read workbook, find header row, map columns, convert units,
// validate types / mandatory fields / duplicates, and build templates and error reports.
const ExcelJS = require('exceljs');
const Units = require('./units');

const MAX_BYTES = 25 * 1024 * 1024;
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// ---------- reading ----------
function cellValue(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result); // formula: use the stored result, never evaluate
    if ('formula' in v || 'sharedFormula' in v) return null; // formula never calculated in Excel: no value to read
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
    if ('error' in v) return null;
    return String(v);
  }
  return v;
}

function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((x) => (x === '' ? null : (Number.isFinite(Number(x)) && x.trim() !== '' ? Number(x) : x))));
}

async function readWorkbook(name, bytes) {
  const buf = Buffer.from(bytes);
  if (buf.length > MAX_BYTES) throw new Error('File is larger than 25 MB.');
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'txt') return [{ name: 'CSV', rows: parseCsv(buf.toString('utf8').replace(/^﻿/, '')) }];
  if (ext === 'xls') throw new Error('Old .xls files are not supported. Open the file in Excel and save it as .xlsx, then import again.');
  if (ext !== 'xlsx' && ext !== 'xlsm') throw new Error('Pick an Excel (.xlsx, .csv) or PDF file.');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch (err) { throw new Error(`This file could not be read as Excel: ${err.message}`); }
  return wb.worksheets.filter((ws) => ws.state !== 'veryHidden').map((ws) => {
    const rows = [];
    // Merged cells: ExcelJS repeats the master value into merged cells, which suits programme tables.
    // The merge ranges are also kept (spans / covered) so documents can be read as laid out.
    const spans = new Map(); const covered = new Set();
    // Only rows that hold values: some workbooks report a million formatted rows, and visiting every one hangs the import.
    const ncol = ws.columnCount; // computed by ExcelJS over every row: read once
    ws.eachRow((r, n) => {
      const vals = [];
      for (let c = 1; c <= ncol; c++) {
        const cell = r.getCell(c);
        vals.push(cellValue(cell.value));
        if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
          covered.add(`${n - 1}:${c - 1}`);
          if (cell.master.row === n) spans.set(`${n - 1}:${cell.master.col - 1}`, c - cell.master.col + 1);
        }
      }
      rows[n - 1] = vals;
    });
    // Stray formatting or a blank string far below the table (seen at row 1,048,000) is not data: the sheet ends
    // at the last row before a run of 1,000 empty rows.
    const filled = (r) => r && r.some((v) => !blank(v));
    let last = -1; let gap = 0;
    for (let i = 0; i < rows.length; i++) {
      if (filled(rows[i])) { last = i; gap = 0; } else if (++gap >= 1000 && last >= 0) break;
    }
    rows.length = last + 1;
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return { name: ws.name, rows, spans, covered, hidden: ws.state === 'hidden' };
  });
}

// Excel, CSV or PDF. Returns { kind, sheets, doc } where doc is the layout model used to find tables.
async function readDocument(name, bytes) {
  const ext = String(name).toLowerCase().split('.').pop();
  if (['jpg', 'jpeg', 'png'].includes(ext)) {
    // A picture of a table (photo or screenshot): the ruled tables are read by OCR.
    if (Buffer.from(bytes).length > MAX_BYTES) throw new Error('File is larger than 25 MB.');
    const Doc = require('./document');
    const res = await require('./ocr').readImageTables(name, bytes);
    if (!res.sheets.length) throw new Error('No ruled table was found in this picture. The picture must show the table with its grid lines; a straight, sharp screenshot reads best.');
    return { kind: 'image', sheets: res.sheets, doc: { kind: 'image', blocks: res.sheets.map(Doc.sheetToBlock) } };
  }
  if (ext === 'pdf') {
    const Doc = require('./document');
    if (Buffer.from(bytes).length > MAX_BYTES) throw new Error('File is larger than 25 MB.');
    const doc = await Doc.readPdf(bytes);
    if (doc.chars < 20) throw new Error('This PDF has no readable text: it looks like a scanned image. Import the Excel version, or a PDF saved from the original document (not scanned).');
    const sheets = doc.blocks.map((b) => ({ name: b.name, rows: Doc.blockToRows(b) }));
    return { kind: 'pdf', sheets, doc };
  }
  const sheets = await readWorkbook(name, bytes);
  const Doc = require('./document');
  return { kind: ext === 'csv' || ext === 'txt' ? 'csv' : 'excel', sheets, doc: { kind: 'excel', blocks: sheets.map(Doc.sheetToBlock) } };
}

// ---------- mapping ----------
const norm = (s) => String(s ?? '').toLowerCase().replace(/[([][^)\]]*[)\]]/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim();

function fieldNames(f) { return [f.key.replace(/_/g, ' '), f.label, ...(f.synonyms || [])].map(norm).filter(Boolean); }

function scoreHeader(header, f) {
  const h = norm(header);
  if (!h) return 0;
  const names = fieldNames(f);
  if (names.includes(h)) return 3;
  if (names.some((n) => n.length >= 3 && (h.startsWith(`${n} `) || h.endsWith(` ${n}`)))) return 2;
  if (names.some((n) => n.length >= 4 && h.includes(n))) return 1;
  return 0;
}

function detectHeaderRow(rows, fields) {
  let best = 0; let bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i] || [];
    const score = fields.reduce((a, f) => a + (r.some((h) => typeof h === 'string' && scoreHeader(h, f) >= 2) ? 1 : 0), 0);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

// mapping: field key → column index (or null). Greedy by best score, each column used once.
function autoMap(headers, fields) {
  const cand = [];
  fields.forEach((f) => headers.forEach((h, c) => { const s = scoreHeader(h, f); if (s) cand.push({ k: f.key, c, s }); }));
  cand.sort((a, b) => b.s - a.s);
  const mapping = Object.fromEntries(fields.map((f) => [f.key, null]));
  const used = new Set();
  for (const x of cand) if (mapping[x.k] === null && !used.has(x.c)) { mapping[x.k] = x.c; used.add(x.c); }
  return mapping;
}

// Unit per mapped numeric field: from the header "(ft)" if valid, else the default display unit.
function autoUnits(headers, mapping, fields, defaults = {}) {
  const out = {};
  for (const f of fields) {
    if (!f.quantity) continue;
    const col = mapping[f.key];
    const fromHeader = col !== null && col !== undefined ? Units.unitFromHeader(headers[col]) : null;
    const resolved = fromHeader ? Units.resolveUnit(f.quantity, fromHeader) : null;
    out[f.key] = resolved || f.unit || defaults[f.quantity] || Units.QUANTITIES[f.quantity].canonical;
  }
  return out;
}

// ---------- validation ----------
function toDate(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; // day/month/year
  return null;
}

function parseNumber(v) {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return null;
  const s = String(v).trim().replace(/,/g, '').replace(/\s+/g, '');
  // Fractions such as 12-1/4 or 12 1/4 (hole sizes) and 8½.
  const frac = String(v).trim().match(/^(\d+)[\s-]+(\d+)\/(\d+)/);
  if (frac) return Number(frac[1]) + Number(frac[2]) / Number(frac[3]);
  const half = s.match(/^(\d+)([½¼¾⅛⅜⅝⅞])/);
  if (half) return Number(half[1]) + { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 }[half[2]];
  const lead = s.match(/^-?\d+(\.\d+)?/);
  return lead && lead[0].length === s.replace(/["'”]+$/, '').length ? Number(lead[0]) : null;
}

// Turns raw sheet rows into typed, canonical records with per-row errors.
function buildRecords({ rows, headerRow, mapping, units, fields, edits = {} }) {
  const out = [];
  for (let i = headerRow + 1; i < rows.length; i++) {
    const raw = rows[i] || [];
    const rowEdits = edits[i] || {};
    const valueOf = (f) => (f.key in rowEdits ? rowEdits[f.key] : (mapping[f.key] === null || mapping[f.key] === undefined ? null : cellValue(raw[mapping[f.key]])));
    const mappedVals = fields.map(valueOf);
    if (mappedVals.every(blank)) continue; // fully empty row: not a record
    const rec = { _row: i + 1, _index: i, _errors: [], _warnings: [], _orig: {}, _raw: {} };
    fields.forEach((f, k) => {
      const v = mappedVals[k];
      rec._raw[f.key] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
      if (blank(v)) {
        rec[f.key] = null;
        if (f.required) rec._errors.push({ type: 'missing', field: f.key, message: `${f.label} is missing` });
        return;
      }
      switch (f.type) {
        case 'number':
        case 'integer': {
          const n = parseNumber(v);
          if (n === null || !Number.isFinite(n)) { rec._errors.push({ type: 'type', field: f.key, message: `${f.label} "${v}" is not a number` }); rec[f.key] = null; return; }
          if (f.type === 'integer' && !Number.isInteger(n)) { rec._errors.push({ type: 'type', field: f.key, message: `${f.label} must be a whole number` }); return; }
          let c = n;
          if (f.quantity) {
            try { c = Units.toCanonical(n, f.quantity, units[f.key]); } catch (err) { rec._errors.push({ type: 'unit', field: f.key, message: err.message }); return; }
            rec._orig[f.key] = { value: n, unit: units[f.key] };
          }
          // Limits are in the field's canonical unit; the message shows them in the unit of the file.
          const lim = (x) => (f.quantity ? `${+Units.fromCanonical(x, f.quantity, units[f.key]).toPrecision(4)} ${units[f.key]}` : x);
          if (f.min !== undefined && c < f.min) rec._errors.push({ type: 'range', field: f.key, message: `${f.label} ${n} is below ${lim(f.min)}` });
          if (f.max !== undefined && c > f.max) rec._errors.push({ type: 'range', field: f.key, message: `${f.label} ${n} is above ${lim(f.max)}` });
          rec[f.key] = c;
          return;
        }
        case 'range': {
          // "18-24", "18 – 24", "< 5", "> 400", "max 4", "min 400" or a single value.
          const t = String(v).trim().replace(/,/g, '');
          let lo = null; let hi = null; let m;
          // "N/C" (no control), "N/A", "NC" or a dash: the programme sets no limit for this property.
          if (/^(n\/?c|n\/?a|no\s*control|not\s*controlled|none|-+|–|—)$/i.test(t)) {
            rec[f.key] = { min: null, max: null };
            rec._warnings.push({ field: f.key, message: `${f.label} "${t}" read as no limit` });
            return;
          }
          if ((m = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)/i))) { lo = Number(m[1]); hi = Number(m[2]); }
          else if ((m = t.match(/^(?:<|<=|≤|max\.?|maximum)\s*(-?\d+(?:\.\d+)?)/i))) hi = Number(m[1]);
          else if ((m = t.match(/^(?:>|>=|≥|min\.?|minimum)\s*(-?\d+(?:\.\d+)?)/i))) lo = Number(m[1]);
          else if (typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(t)) { lo = Number(t); hi = Number(t); if (f.single === 'max') lo = null; if (f.single === 'min') hi = null; }
          else { rec._errors.push({ type: 'type', field: f.key, message: `${f.label} "${v}" is not a value or range such as 18-24` }); rec[f.key] = null; return; }
          if (lo !== null && hi !== null && lo > hi) rec._errors.push({ type: 'range', field: f.key, message: `${f.label}: minimum ${lo} is above maximum ${hi}` });
          try {
            rec[f.key] = { min: f.quantity ? Units.toCanonical(lo, f.quantity, units[f.key]) : lo, max: f.quantity ? Units.toCanonical(hi, f.quantity, units[f.key]) : hi };
          } catch (err) { rec._errors.push({ type: 'unit', field: f.key, message: err.message }); return; }
          if (f.quantity) rec._orig[f.key] = { value: t, unit: units[f.key] };
          return;
        }
        case 'date': {
          const d = toDate(v);
          if (!d) rec._errors.push({ type: 'type', field: f.key, message: `${f.label} "${v}" is not a date` });
          rec[f.key] = d;
          return;
        }
        case 'enum': {
          const hit = f.options.find((o) => o.toLowerCase() === String(v).trim().toLowerCase());
          if (!hit) rec._errors.push({ type: 'type', field: f.key, message: `${f.label} "${v}" must be one of: ${f.options.join(', ')}` });
          rec[f.key] = hit || String(v).trim();
          return;
        }
        default:
          rec[f.key] = String(v instanceof Date ? v.toISOString().slice(0, 10) : v).trim();
      }
    });
    out.push(rec);
  }
  return out;
}

function markDuplicates(records, keyFields, label = 'Record') {
  if (!keyFields || !keyFields.length) return 0;
  const seen = new Map(); let dups = 0;
  for (const r of records) {
    if (keyFields.some((k) => blank(r[k]))) continue;
    const key = keyFields.map((k) => String(r[k]).trim().toLowerCase()).join('|');
    if (seen.has(key)) {
      r._errors.push({ type: 'duplicate', message: `${label} duplicates row ${seen.get(key)} in this file` });
      r._duplicate = true; dups++;
    } else seen.set(key, r._row);
  }
  return dups;
}

function summarize(records) {
  const rejected = records.filter((r) => r._errors.length);
  const count = (t) => records.filter((r) => r._errors.some((e) => e.type === t)).length;
  return {
    total: records.length,
    valid: records.length - rejected.length,
    rejected: rejected.length,
    duplicates: records.filter((r) => r._duplicate).length,
    missing_mandatory: count('missing'),
    validation_errors: records.filter((r) => r._errors.some((e) => !['missing', 'duplicate'].includes(e.type))).length,
    warnings: records.filter((r) => r._warnings.length).length,
  };
}

// ---------- writing ----------
// Column headings as the import template has them: a quantity column names its unit in brackets.
const headerLabels = (spec, displayUnits = {}) => spec.fields.map((f) => (f.quantity ? `${f.label} (${Units.label(f.unit || displayUnits[f.quantity] || Units.QUANTITIES[f.quantity].canonical)})` : f.label));

// A list kept in the app, written with the import template's headings so the file can be edited and imported again.
// Values are written as stored; only a quantity column without a fixed unit is converted to its display unit.
async function listWorkbook(spec, rows, { displayUnits = {}, title = spec.title, info = [] } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Daily Mud Report';
  const ws = wb.addWorksheet(spec.sheetName || 'Data');
  const headers = headerLabels(spec, displayUnits);
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6B5C' } };
  const value = (f, v) => {
    if (blank(v)) return null;
    if (f.quantity && !f.unit && displayUnits[f.quantity]) return Units.fromCanonical(Number(v), f.quantity, displayUnits[f.quantity]);
    if (f.type === 'number') { const n = Number(v); return Number.isFinite(n) ? n : v; }
    return v;
  };
  for (const r of rows) ws.addRow(spec.fields.map((f) => value(f, r[f.key])));
  spec.fields.forEach((f, i) => {
    const longest = rows.reduce((m, r) => Math.max(m, blank(r[f.key]) ? 0 : String(r[f.key]).length), headers[i].length);
    ws.getColumn(i + 1).width = Math.max(10, Math.min(50, longest + 2));
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  const about = wb.addWorksheet('About');
  about.addRow([title]).font = { bold: true, size: 14 };
  about.addRow(['Exported', new Date().toLocaleString('en-GB')]);
  about.addRow(['Rows', rows.length]);
  for (const line of info) about.addRow(line);
  about.addRow([]);
  about.addRow(['The first sheet has the same columns as the import template, so it can be edited and imported again.']);
  about.getColumn(1).width = 22; about.getColumn(2).width = 40;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function templateWorkbook(spec, displayUnits = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Daily Mud Report';
  const ws = wb.addWorksheet(spec.sheetName || 'Data');
  const headers = headerLabels(spec, displayUnits);
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6B5C' } };
  spec.fields.forEach((f, i) => {
    ws.getColumn(i + 1).width = Math.max(12, Math.min(40, headers[i].length + 4));
    if (f.required) ws.getCell(1, i + 1).note = 'Mandatory';
    if (f.type === 'enum') {
      for (let r = 2; r <= 500; r++) ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: !f.required, formulae: [`"${f.options.join(',')}"`] };
    }
  });
  for (const ex of spec.examples || []) ws.addRow(spec.fields.map((f) => ex[f.key] ?? null));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const help = wb.addWorksheet('Instructions');
  help.addRow([`${spec.title} import template`]).font = { bold: true, size: 14 };
  help.addRow(['Keep the header row. Columns can be in any order; extra columns are ignored. Units in brackets can be changed (for example "(m)" instead of "(ft)") and are converted on import.']);
  help.addRow(['The example rows can be deleted.']);
  help.addRow([]);
  help.addRow(['Column', 'Mandatory', 'Type', 'Allowed units / values', 'Notes']).font = { bold: true };
  for (const f of spec.fields) {
    help.addRow([f.label, f.required ? 'Yes' : '', f.type || 'text',
      f.quantity ? Object.keys(Units.QUANTITIES[f.quantity].units).map(Units.label).join(', ') : f.type === 'enum' ? f.options.join(', ') : '', f.help || '']);
  }
  help.getColumn(1).width = 34; help.getColumn(4).width = 50; help.getColumn(5).width = 60;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function errorReportWorkbook({ title, fields, rejected, summary }) {
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Summary');
  s.addRow([`${title}: import error report`]).font = { bold: true, size: 14 };
  for (const [k, v] of Object.entries(summary || {})) s.addRow([k.replace(/_/g, ' '), v]);
  s.getColumn(1).width = 30;
  const ws = wb.addWorksheet('Rejected rows');
  ws.addRow(['Row in file', 'Problems', ...fields.map((f) => f.label)]).font = { bold: true };
  for (const r of rejected) {
    ws.addRow([r.row_no, r.reasons.join('; '), ...fields.map((f) => (r.data ? r.data[f.key] ?? null : null))]);
  }
  ws.getColumn(2).width = 60;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

module.exports = { readWorkbook, readDocument, detectHeaderRow, autoMap, autoUnits, buildRecords, markDuplicates, summarize, templateWorkbook, listWorkbook, errorReportWorkbook, cellValue, parseNumber, toDate, norm };
