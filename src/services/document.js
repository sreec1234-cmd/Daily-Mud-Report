'use strict';
// Document model shared by Excel and PDF imports: a list of blocks (worksheets or PDF pages), each a list of
// text lines, each line a list of cells with a horizontal extent. Tables are found in it by their headers,
// whatever the layout (multi-line headers, wrapped cells, merged cells, tables continued on the next page).

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------- reading PDF ----------
let pdfjsPromise = null;
function pdfjs() {
  // pdfjs-dist is an ES module; load it once, on first use.
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

async function readPdf(bytes) {
  const lib = await pdfjs();
  let doc;
  try {
    doc = await lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0, useWorkerFetch: false }).promise;
  } catch (err) {
    throw new Error(`This file could not be read as PDF: ${err.message}`);
  }
  const blocks = [];
  let chars = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = [];
      const seen = new Set();
      for (const it of tc.items) {
        const text = clean(it.str);
        if (!text) continue;
        const fs = Math.hypot(it.transform[2], it.transform[3]) || 8;
        const x0 = it.transform[4];
        const y = vp.height - it.transform[5];
        // Some generators draw the same text twice at the same place (bold effect, repeated headers).
        const key = `${text}|${Math.round(x0 / 2)}|${Math.round(y / 2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ text, x0, x1: x0 + Math.max(it.width, fs * 0.3 * text.length * 0.5), y, fs });
        chars += text.length;
      }
      blocks.push({ name: `Page ${n}`, kind: 'pdf', page: n, lines: groupLines(items) });
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return { kind: 'pdf', blocks, chars, pages: blocks.length };
}

// Items whose baselines are within half a font size form one line; cells sorted left to right.
function groupLines(items) {
  items.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const lines = [];
  for (const it of items) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(it.y - last.y) <= Math.min(it.fs, last.fs) * 0.45) {
      last.cells.push(it);
      last.fs = Math.max(last.fs, it.fs);
    } else lines.push({ y: it.y, fs: it.fs, cells: [it] });
  }
  for (const l of lines) {
    l.cells.sort((a, b) => a.x0 - b.x0);
    // Join pieces of one word that were drawn separately (gap smaller than a fifth of the font size).
    const out = [];
    for (const c of l.cells) {
      // The same text drawn twice a point or so apart (bold effect, repeated headers): keep one.
      if (out.some((o) => o.text === c.text && Math.abs(o.x0 - c.x0) < c.fs * 0.8)) continue;
      const p = out[out.length - 1];
      if (p && c.x0 - p.x1 < c.fs * 0.2 && c.x0 >= p.x1 - c.fs * 0.3) { p.text = clean(`${p.text}${c.x0 - p.x1 > c.fs * 0.08 ? ' ' : ''}${c.text}`); p.x1 = Math.max(p.x1, c.x1); } else out.push({ text: c.text, x0: c.x0, x1: c.x1, fs: c.fs });
    }
    l.cells = out;
  }
  return lines;
}

// A PDF page as a grid of rows and columns, for mapping columns by hand when no known table is found.
// Column boundaries are the gaps that no cell crosses on lines that have several cells.
function blockToRows(block) {
  if (block.kind !== 'pdf') return block.rows;
  const multi = block.lines.filter((l) => l.cells.length > 1);
  const spans = multi.flatMap((l) => l.cells.map((c) => [c.x0, c.x1])).sort((a, b) => a[0] - b[0]);
  const cols = [];
  for (const [a, b] of spans) {
    const last = cols[cols.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else cols.push([a, b]);
  }
  if (!cols.length) cols.push([0, 1e9]);
  const colOf = (c) => {
    let best = 0; let bestD = Infinity;
    cols.forEach(([a, b], i) => { const d = c.x1 < a ? a - c.x1 : c.x0 > b ? c.x0 - b : 0; if (d < bestD) { bestD = d; best = i; } });
    return best;
  };
  return block.lines.map((l) => {
    const row = new Array(cols.length).fill(null);
    for (const c of l.cells) { const i = colOf(c); row[i] = row[i] ? `${row[i]} ${c.text}` : c.text; }
    return row;
  });
}

// ---------- Excel worksheets as blocks ----------
// rows: values; spans: optional per-row map column → number of merged columns starting there; hidden: merged-away cells.
function sheetToBlock(sheet) {
  const lines = [];
  sheet.rows.forEach((r, i) => {
    const cells = [];
    (r || []).forEach((v, c) => {
      if (v === null || v === undefined || (sheet.covered && sheet.covered.has(`${i}:${c}`))) return;
      const text = clean(v instanceof Date ? v.toISOString().slice(0, 10) : v);
      if (!text) return;
      const span = (sheet.spans && sheet.spans.get(`${i}:${c}`)) || 1;
      cells.push({ text, x0: c, x1: c + span - 0.05, value: v });
    });
    if (cells.length) lines.push({ y: i, fs: 1, row: i, cells });
  });
  return { name: sheet.name, kind: 'sheet', lines, rows: sheet.rows };
}

// ---------- values ----------
function parseFraction(s) {
  const t = clean(s).replace(/^\*+/, '');
  let m = t.match(/^(\d+)\s*([½¼¾⅛⅜⅝⅞])/);
  if (m) return Number(m[1]) + FRACTIONS[m[2]];
  m = t.match(/^(\d+)(?:[\s-]+|\s*-\s*)(\d+)\s*\/\s*(\d+)/);
  if (m && Number(m[3])) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = t.match(/^(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}
// A hole or pipe size such as 12-1/4", 12¼", 12 1/4", 18.625, 9-5/8 in.
function parseSize(s) {
  const t = clean(s);
  if (!t || !/^\*?\d/.test(t)) return null;
  const n = parseFraction(t);
  return n !== null && n > 1 && n < 60 ? n : null;
}
// A depth or other number: "1,456 ft", "7142.76", "-23". Returns null for ranges and text.
function parseNum(s) {
  if (typeof s === 'number') return s;
  const t = clean(s).replace(/,/g, '').replace(/\s*(ft|m|ftmd|ft\.?\s*md|ppg|psi|°|deg)\.?$/i, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
// "8.8-9.2", "9.5 - 9.6", "19.2", "<500", "max 4" → {min, max}; null when not a value or range.
function parseRange(s) {
  if (typeof s === 'number') return { min: s, max: s };
  const t = clean(s).replace(/,/g, '');
  let m = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)/i);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  m = t.match(/^(?:<|<=|≤|max\.?|maximum)\s*(-?\d+(?:\.\d+)?)/i);
  if (m) return { min: null, max: Number(m[1]) };
  m = t.match(/^(?:>|>=|≥|min\.?|minimum)\s*(-?\d+(?:\.\d+)?)/i);
  if (m) return { min: Number(m[1]), max: null };
  m = t.match(/^(-?\d+(?:\.\d+)?)(?:\s|$)/);
  if (m) return { min: Number(m[1]), max: Number(m[1]) };
  return null;
}
const sizeLabel = (n) => {
  if (n === null || n === undefined) return '';
  const whole = Math.floor(n + 1e-9); const f = n - whole;
  const map = [[0.125, '1/8'], [0.25, '1/4'], [0.375, '3/8'], [0.5, '1/2'], [0.625, '5/8'], [0.75, '3/4'], [0.875, '7/8']];
  const hit = map.find(([v]) => Math.abs(v - f) < 0.01);
  if (Math.abs(f) < 0.01) return `${whole}"`;
  return hit ? `${whole}-${hit[1]}"` : `${n}"`;
};

// Unit named in header text: depth in ft or m, mud weight in ppg / sg / pcf / kg/m3, pressure psi.
function unitIn(text, quantity) {
  const t = ` ${String(text || '').toLowerCase()} `;
  if (quantity === 'depth') {
    if (/(\bft\b|feet|\bfoot\b|ftmd|ft\.|'\s*md|ftb|ft\s*\)|\(ft|ft[a-z]*\b)/.test(t)) return 'ft';
    if (/(\bm\b|\(m\)|metre|meter|\bmmd\b|\bm\s*md\b)/.test(t)) return 'm';
    return null;
  }
  if (quantity === 'mud_weight') {
    if (/ppg|lb\/gal|lbm\/gal/.test(t)) return 'ppg';
    if (/\bsg\b|s\.g\.|g\/cc|g\/cm3/.test(t)) return 'sg';
    if (/pcf|lb\/ft3/.test(t)) return 'pcf';
    if (/kg\/m3|kg\/m³/.test(t)) return 'kg/m3';
    return null;
  }
  return null;
}

// ---------- tables ----------
const isNumericCell = (t) => /^[-<>≤≥]?\s*-?\d[\d,]*(\.\d+)?k?(\s*(-|–|to|\/)\s*(-?\d[\d,]*(\.\d+)?k?)?)?\s*(ft|m|ppg|psi|"|”|in)?$/i.test(clean(t))
  || /^\*?\d+(\s*-?\s*\d+\/\d+|[½¼¾⅛⅜⅝⅞])?\s*("|”|''|in\b)/.test(clean(t)) || /^\d+\s*-\s*\d+\/\d+$/.test(clean(t));
const numericCount = (line) => line.cells.filter((c) => isNumericCell(c.text)).length;
const UNIT_ONLY = /^(ppg|sg|pcf|cp|lb\/100 ?ft2|lb\/100 ?ft²|ml|mg\/l|ppb|ppm|%|rpm|volts?|v|sec|s|min|cc|ft|m|psi|kg\/m3)$/i;
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));

// Header columns from a window of header lines: the most detailed lines define the columns; text from
// lines with wider cells (spanning titles such as "SET AT IN FT" over "MD | TVD") is added to every
// column it covers. Texts are joined top to bottom.
function headerColumns(lines) {
  const order = lines.map((l, i) => ({ l, i })).sort((a, b) => b.l.cells.length - a.l.cells.length);
  const cols = [];
  for (const { l, i } of order) {
    for (const c of l.cells) {
      const hits = cols.filter((k) => overlap(k, c) > 0);
      if (!hits.length) cols.push({ x0: c.x0, x1: c.x1, parts: [{ i, text: c.text }] });
      else for (const k of hits) k.parts.push({ i, text: c.text });
    }
  }
  cols.sort((a, b) => a.x0 - b.x0);
  for (const k of cols) k.text = clean(k.parts.sort((a, b) => a.i - b.i).map((p) => p.text).join(' '));
  return cols;
}

function assign(cols, cell, pdf = true) {
  let best = -1; let bestV = 0;
  cols.forEach((k, i) => { const v = overlap(k, cell); if (v > bestV) { bestV = v; best = i; } });
  if (best >= 0) return best;
  if (!pdf) {
    // Worksheet: a value in a column without a title belongs to the titled column on its left.
    cols.forEach((k, i) => { if (k.x0 <= cell.x0) best = i; });
    return best >= 0 ? best : 0;
  }
  const mid = (cell.x0 + cell.x1) / 2;
  let bestD = Infinity;
  cols.forEach((k, i) => { const d = Math.abs((k.x0 + k.x1) / 2 - mid); if (d < bestD) { bestD = d; best = i; } });
  return best;
}

// Finds every occurrence of a table in the document.
// spec: { cols: [{ key, re, required }], isRow(values) → bool, stop: RegExp, minCols }
// Returns [{ block, headerText: {key: text}, rows: [{ key: text }], line }].
function findTables(doc, spec) {
  const found = [];
  const req = spec.cols.filter((c) => c.required);
  for (const block of doc.blocks) {
    const lines = block.lines;
    const pdf = block.kind === 'pdf';
    for (let i = 0; i < lines.length; i++) {
      // A header starts on a line without numbers; its column titles may be split over several lines.
      if (numericCount(lines[i]) > 0 && lines[i].cells.length > 1) continue;
      // Header window: up to 7 lines, closely spaced, before the first line that looks like data.
      const win = [];
      for (let j = i; j < Math.min(lines.length, i + (pdf ? 7 : 2)); j++) {
        const l = lines[j];
        if (win.length && numericCount(l) >= 1) break;
        if (win.length && (pdf ? l.y - win[win.length - 1].y > l.fs * 2.6 : l.y - win[win.length - 1].y > 1)) break;
        win.push(l);
      }
      // A wrapped first data cell (for example "OBM (70:30)" above the first row) can look like a last header
      // line: drop trailing lines that sit closer to the next line than to the header line above them.
      if (pdf) {
        while (win.length > 1) {
          const k = win.length - 1;
          const nextL = lines[i + win.length];
          if (!nextL || win[k].cells.length > 2) break;
          if (nextL.y - win[k].y < win[k].y - win[k - 1].y && numericCount(nextL) >= 2) win.pop(); else break;
        }
      }
      // A section title in a larger font right above the column titles is not part of them.
      const fsMin = Math.min(...win.map((l) => l.fs));
      let title = -1;
      if (pdf) win.forEach((l, n) => { if (n < win.length - 1 && l.cells.length === 1 && l.fs > fsMin * 1.15) title = n; });
      const hdr = title >= 0 ? win.slice(title + 1) : win;
      const cols = headerColumns(hdr);
      const map = {};
      const used = new Set();
      for (const k of spec.cols) {
        // Column titles are short; a paragraph that happens to overlap a column is not a title.
        const idx = cols.findIndex((c, n) => !used.has(n) && c.text.length <= 80 && k.re.test(c.text) && !(k.not && k.not.test(c.text)));
        if (idx >= 0) { map[k.key] = idx; used.add(idx); }
      }
      if (req.some((k) => map[k.key] === undefined)) continue;
      if (Object.keys(map).length < (spec.minCols || 2)) continue;
      // Data lines.
      const rows = [];
      const pending = [];
      let lastY = win[win.length - 1].y;
      const gapLimit = pdf ? Math.max(30, win[0].fs * 6) : 2.5;
      const attachDist = pdf ? win[0].fs * 2.4 : 0;
      let j = i + win.length;
      for (; j < lines.length; j++) {
        const l = lines[j];
        const first = l.cells[0].text;
        if (spec.stop && spec.stop.test(first)) break;
        const vals = {};
        for (const c of l.cells) {
          const n = assign(cols, c, pdf);
          const key = Object.keys(map).find((k) => map[k] === n);
          if (key) vals[key] = vals[key] ? `${vals[key]} ${c.text}` : c.text;
        }
        // A wide gap ends the table, unless the next line is plainly another row of it (a last row printed
        // below a tall remark cell): it fills most of the columns and reads as a row.
        if (l.y - lastY > gapLimit) {
          const rowLike = pdf && !spec.single && l.y - lastY <= gapLimit * 4 && l.cells.length >= Math.max(3, Object.keys(map).length * 0.6) && spec.isRow(vals);
          if (!rowLike) break;
        }
        // One record spread over several lines (a properties table with wrapped values).
        if (spec.single) {
          if (!Object.keys(vals).length) continue;
          // A line of units only (ppg, cp, lb/100ft2 ...) under the titles is not data.
          if (l.cells.every((c) => UNIT_ONLY.test(c.text))) { lastY = l.y; continue; }
          if (!rows.length) rows.push({ _y: l.y, _line: j, _parts: {} });
          addParts(rows[0], { y: l.y, vals });
          lastY = l.y;
          continue;
        }
        // A repeated header (table continued on the next page) is skipped.
        if (spec.cols.filter((k) => vals[k.key] && k.re.test(vals[k.key])).length >= 2 && numericCount(l) === 0) { lastY = l.y; continue; }
        if (spec.isRow(vals)) {
          const row = { _y: l.y, _line: j, _parts: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, [{ y: l.y, text: v }]])) };
          // Earlier wrapped lines that are nearer to this row than to the previous one belong to it.
          while (pending.length) {
            const p = pending.shift();
            const prev = rows[rows.length - 1];
            const dThis = l.y - p.y; const dPrev = prev ? p.y - prev._y : Infinity;
            const target = dThis <= dPrev ? row : prev;
            if (Math.min(dThis, dPrev) <= attachDist) addParts(target, p);
          }
          rows.push(row);
          lastY = l.y;
        } else if (pdf) {
          // A wrapped line: it belongs to the nearer of the previous and the next row.
          pending.push({ y: l.y, vals });
          lastY = l.y;
        }
        // Excel: a non-data row inside the table (sub-heading, note) is skipped; two in a row end the table.
      }
      const prev = rows[rows.length - 1];
      for (const p of pending) if (prev && p.y - prev._y <= attachDist) addParts(prev, p);
      if (!rows.length) continue;
      found.push({
        block: block.name, kind: block.kind, line: i,
        header: Object.fromEntries(Object.entries(map).map(([k, n]) => [k, cols[n].text])),
        headerText: hdr.map((l) => l.cells.map((c) => c.text).join(' ')).join(' '),
        rows: rows.map((r) => Object.fromEntries(Object.entries(r._parts).map(([k, ps]) => [k, clean(ps.sort((a, b) => a.y - b.y).map((p) => p.text).join(' '))]))),
      });
      i = j - 1;
    }
  }
  return found;
}
function addParts(row, p) {
  for (const [k, v] of Object.entries(p.vals)) (row._parts[k] = row._parts[k] || []).push({ y: p.y, text: v });
}

// Plain text of the whole document, for headings and key/value searches.
const docText = (doc) => doc.blocks.map((b) => b.lines.map((l) => l.cells.map((c) => c.text).join('  ')).join('\n')).join('\n');

module.exports = { readPdf, blockToRows, sheetToBlock, findTables, numericCount, isNumericCell, parseSize, parseNum, parseRange, parseFraction, sizeLabel, unitIn, docText, clean };
