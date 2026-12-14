'use strict';
// Pit layouts kept in the rig's own format (a drawing in Word, a PDF drawing, a scanned page, an Excel sheet with
// merged cells) read into a list of pits for review:
//   name, pit type, role (Active / Reserve / Storage), capacity, L x W x H, bbl/ft, bbl/in.
// Every source becomes text pieces with a position on the page. Pieces stacked in one box are joined, names and
// values are read from the text, and a name without a value takes the nearest value that has no name (a label
// under or over its tank). Values are converted to SI here (m3, m); the screen shows them in the well's units.
const path = require('path');

const BBL = 0.158987294928;
const FT = 0.3048;
const clean = (s) => String(s ?? '').replace(/[\r\n\t ]+/g, ' ').replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ').trim();

// ---------- reading the words in the file ----------
// A block is one page or sheet: { name, h (typical text height), items: [{ text, x0, x1, y0, y1 }] }.

async function readPdfBlocks(bytes, opts) {
  const Doc = require('./document');
  const doc = await Doc.readPdf(bytes);
  if (doc.chars >= 20) {
    return {
      kind: 'pdf',
      blocks: doc.blocks.map((b) => ({
        name: b.name,
        items: b.lines.flatMap((l) => l.cells.map((c) => ({ text: c.text, x0: c.x0, x1: c.x1, y0: l.y - c.fs, y1: l.y }))),
      })),
    };
  }
  // A scanned page: the picture on each page is read by OCR.
  const pages = await pdfPageImages(bytes);
  if (!pages.length) throw new Error('This PDF has no text and no scanned picture that could be read.');
  const blocks = [];
  for (const [i, img] of pages.entries()) {
    if (opts && opts.progress) opts.progress(`Reading scanned page ${i + 1} of ${pages.length}…`);
    blocks.push({ ...(await ocrBlock(img)), name: `Page ${i + 1}` });
  }
  return { kind: 'pdf-scan', ocr: true, blocks };
}

// The largest picture on each page, as a grey image { W, H, g }.
async function pdfPageImages(bytes) {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0, useWorkerFetch: false }).promise;
  const out = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, 10); n++) {
      const page = await doc.getPage(n);
      const ops = await page.getOperatorList();
      let best = null;
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] !== lib.OPS.paintImageXObject) continue;
        const id = ops.argsArray[i][0];
        const img = await new Promise((resolve) => {
          const store = String(id).startsWith('g_') ? page.commonObjs : page.objs;
          try { store.get(id, resolve); } catch (_) { resolve(null); }
        });
        if (img && img.data && (!best || img.width * img.height > best.width * best.height)) best = img;
      }
      if (best && best.width * best.height >= 250000) {
        const { width: W, height: H, data, kind } = best;
        const bpp = kind === 3 ? 4 : kind === 2 ? 3 : 0;
        if (bpp) {
          const g = new Uint8Array(W * H);
          for (let j = 0; j < W * H; j++) g[j] = (data[j * bpp] * 0.299 + data[j * bpp + 1] * 0.587 + data[j * bpp + 2] * 0.114) | 0;
          out.push({ W, H, g });
        } else if (kind === 1) {
          // 1 bit per pixel, rows padded to whole bytes.
          const g = new Uint8Array(W * H); const row = Math.ceil(W / 8);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = (data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
          out.push({ W, H, g });
        }
      }
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  return out;
}

function scaleGrey({ W, H, g }, max) {
  const sc = Math.min(1, max / Math.max(W, H));
  if (sc === 1) return { W, H, g };
  const w = Math.round(W * sc); const h = Math.round(H * sc); const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(H - 1, Math.floor(y / sc));
    for (let x = 0; x < w; x++) o[y * w + x] = g[sy * W + Math.min(W - 1, Math.floor(x / sc))];
  }
  return { W: w, H: h, g: o };
}
// Turned a quarter clockwise (90) or anticlockwise (270).
function rotateGrey({ W, H, g }, rot) {
  if (!rot) return { W, H, g };
  const o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (rot === 90) o[x * H + (H - 1 - y)] = g[y * W + x]; else o[(W - 1 - x) * H + y] = g[y * W + x];
  }
  return { W: H, H: W, g: o };
}
function greyPng({ W, H, g }) {
  const { PNG } = require('pngjs');
  const p = new PNG({ width: W, height: H });
  for (let i = 0; i < W * H; i++) { p.data[i * 4] = p.data[i * 4 + 1] = p.data[i * 4 + 2] = g[i]; p.data[i * 4 + 3] = 255; }
  return PNG.sync.write(p);
}

// OCR of a whole page, scattered text. The page may be turned (a landscape layout scanned upright): each quarter turn is
// read quickly at low resolution, and the one that reads best is read again in full.
async function ocrBlock(img) {
  const ocr = require('./ocr');
  const w = await ocr.pageWorker();
  try {
    const read = async (im) => {
      await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1', tessedit_char_whitelist: '' });
      const r = await w.recognize(greyPng(im), {}, { blocks: true, text: true });
      return r.data;
    };
    const small = scaleGrey(img, 1400);
    let best = { rot: 0, score: -1 };
    for (const rot of [0, 90, 270]) {
      const d = await read(rotateGrey(small, rot));
      const words = (d.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
      const score = words.filter((x) => x.confidence > 60 && /[a-z]{3,}|\d/i.test(x.text)).reduce((a, x) => a + x.text.length, 0);
      if (score > best.score) best = { rot, score };
    }
    const d = await read(rotateGrey(scaleGrey(img, 2600), best.rot));
    const items = [];
    for (const b of d.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      const text = clean(l.text);
      if (!text || (l.confidence < 30 && !/\d\s*[bh]/i.test(text) && !kindOf(text))) continue;
      items.push({ text, x0: l.bbox.x0, x1: l.bbox.x1, y0: l.bbox.y0, y1: l.bbox.y1 });
    }
    return { items, rotated: best.rot };
  } finally { ocr.releaseLater(); }
}

async function readImageBlocks(name, bytes) {
  const { decode } = require('./ocr');
  const img = decode(name, bytes);
  return { kind: 'image', ocr: true, blocks: [{ ...(await ocrBlock(img)), name: 'Picture' }] };
}

// Word: text boxes and shapes placed on the page (a drawing), tables and plain paragraphs. Positions in cm.
async function readDocxBlocks(bytes) {
  const JSZip = require('jszip');
  let zip;
  try { zip = await JSZip.loadAsync(bytes); } catch (err) { throw new Error('This file could not be read as a Word document (.docx). Save it as .docx and try again.'); }
  const f = zip.file('word/document.xml');
  if (!f) throw new Error('This Word file has no document body.');
  let x = await f.async('string');
  // Shapes are stored twice (DrawingML and an older VML copy for old Word versions): read one.
  x = x.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '');
  const tw = (v) => Number(v || 0) / 567; // twips to cm
  const emu = (v) => Number(v || 0) / 360000;
  const sect = (x.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/g) || []).pop() || '';
  const pgW = tw((sect.match(/<w:pgSz[^>]*w:w="(\d+)"/) || [])[1] || 12240); const pgH = tw((sect.match(/<w:pgSz[^>]*w:h="(\d+)"/) || [])[1] || 15840);
  const mL = tw((sect.match(/w:left="(\d+)"/) || [])[1] || 1440); const mR = tw((sect.match(/w:right="(\d+)"/) || [])[1] || 1440);
  const mT = tw((sect.match(/w:top="(\d+)"/) || [])[1] || 1440);
  const xmlText = (s) => clean(String(s).replace(/<w:tab\/>/g, ' ').replace(/<w:br\/>/g, ' ').replace(/<\/w:p>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
  const items = [];
  const body = x.slice(x.indexOf('<w:body'));
  // Top-level paragraphs and tables, in order, each given an approximate place down the page.
  const parts = body.match(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>(?![\s\S]*?<\/w:txbxContent>(?![\s\S]*<w:txbxContent>))/g) || [];
  let y = mT;
  const anchorItem = (a, paraY) => {
    const txt = xmlText((a.match(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g) || []).join(' '));
    if (!txt) return;
    const ext = a.match(/<wp:extent cx="(\d+)" cy="(\d+)"/);
    const cw = ext ? emu(ext[1]) : 3; const ch = ext ? emu(ext[2]) : 1;
    const pos = (axis) => {
      const m = a.match(new RegExp(`<wp:position${axis} relativeFrom="(\\w+)">\\s*(?:<wp:posOffset>(-?\\d+)</wp:posOffset>|<wp:align>(\\w+)</wp:align>)`));
      if (!m) return axis === 'H' ? mL : paraY;
      const rel = m[1]; const off = m[2] !== undefined ? emu(m[2]) : null; const al = m[3];
      if (axis === 'H') {
        const [s, e] = rel === 'page' ? [0, pgW] : rel === 'leftMargin' ? [0, mL] : rel === 'rightMargin' ? [pgW - mR, pgW] : [mL, pgW - mR];
        if (off !== null) return s + off;
        return al === 'right' ? e - cw : al === 'center' ? (s + e - cw) / 2 : s;
      }
      const s = rel === 'page' ? 0 : rel === 'margin' || rel === 'topMargin' ? mT : paraY;
      if (off !== null) return s + off;
      return al === 'bottom' ? pgH - ch : al === 'center' ? (pgH - ch) / 2 : s;
    };
    const x0 = pos('H'); const y0 = pos('V');
    items.push({ text: txt, x0, x1: x0 + cw, y0, y1: y0 + ch, box: true });
  };
  for (const p of parts) {
    if (p.startsWith('<w:tbl')) {
      const cols = (p.match(/<w:gridCol w:w="(\d+)"/g) || []).map((s) => tw(s.match(/(\d+)/)[1]));
      for (const row of p.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || []) {
        let c = 0; let cx = mL;
        for (const cell of row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []) {
          const span = Number((cell.match(/<w:gridSpan w:val="(\d+)"/) || [])[1] || 1);
          const wcm = cols.slice(c, c + span).reduce((a, v) => a + v, 0) || 3;
          const t = xmlText(cell.replace(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g, ''));
          if (t) items.push({ text: t, x0: cx, x1: cx + wcm, y0: y, y1: y + 0.5 });
          for (const a of cell.match(/<wp:anchor\b[\s\S]*?<\/wp:anchor>/g) || []) anchorItem(a, y);
          cx += wcm; c += span;
        }
        y += 0.6;
      }
      continue;
    }
    for (const a of p.match(/<wp:anchor\b[\s\S]*?<\/wp:anchor>|<wp:inline\b[\s\S]*?<\/wp:inline>/g) || []) anchorItem(a, y);
    const own = xmlText(p.replace(/<w:drawing>[\s\S]*?<\/w:drawing>|<w:pict>[\s\S]*?<\/w:pict>|<mc:AlternateContent>[\s\S]*?<\/mc:AlternateContent>/g, ''));
    if (own) items.push({ text: own, x0: mL, x1: mL + own.length * 0.2, y0: y, y1: y + 0.45 });
    y += 0.5;
  }
  return { kind: 'word', blocks: [{ name: 'Document', items, h: 0.5 }] };
}

// Excel: each worksheet a grid of cells; merged cells read once, over their full width.
async function readSheetBlocks(name, bytes) {
  const { readWorkbook } = require('./importer');
  const Doc = require('./document');
  const sheets = await readWorkbook(name, bytes);
  return {
    kind: 'excel',
    blocks: sheets.filter((s) => !s.hidden).map((s) => {
      const b = Doc.sheetToBlock(s);
      return { name: s.name, h: 1, items: b.lines.flatMap((l) => l.cells.map((c) => ({ text: c.text, x0: c.x0, x1: c.x1 + 0.05, y0: l.y, y1: l.y + 0.9 }))) };
    }),
  };
}

async function readBlocks(name, bytes, opts) {
  const ext = String(name).toLowerCase().split('.').pop();
  if (Buffer.from(bytes).length > 30 * 1024 * 1024) throw new Error('File is larger than 30 MB.');
  if (ext === 'pdf') return readPdfBlocks(bytes, opts);
  if (ext === 'docx' || ext === 'docm') return readDocxBlocks(bytes);
  if (ext === 'doc') throw new Error('Old Word files (.doc) cannot be read. Open the file in Word and save it as .docx, then import it.');
  if (['xlsx', 'xlsm', 'csv'].includes(ext)) return readSheetBlocks(name, bytes);
  if (ext === 'xls') throw new Error('Old Excel files (.xls) cannot be read. Open the file in Excel and save it as .xlsx, then import it.');
  if (['png', 'jpg', 'jpeg'].includes(ext)) return readImageBlocks(name, bytes);
  throw new Error('Pick a PDF, Word (.docx), Excel (.xlsx) file or a picture (PNG, JPG) of the pit layout.');
}

// ---------- reading names and values from text ----------
// Kinds of pit, from the words used for them on rig layouts (including common misspellings).
const KINDS = [
  { re: /\bsu[cn]+tion\b|\bsuct\b|\bsuc\b/i, type: 'Suction', role: 'Active' },
  { re: /\binter(?:mediate)?\b/i, type: 'Intermediate', role: 'Active' },
  { re: /\bset+l(?:ing)?\b|\bsettling\b/i, type: 'Settling', role: 'Active' },
  { re: /\bsand\s*-?\s*trap\b|\bsandtrap\b/i, type: 'Sand trap', role: 'Active' },
  { re: /\bde-?\s?s+ander\b/i, type: 'Desander', role: 'Active' },
  { re: /\bde-?\s?silter\b/i, type: 'Desilter', role: 'Active' },
  { re: /\bde-?\s?gas+(?:s?er)?\b/i, type: 'Degasser', role: 'Active' },
  { re: /\btrip\b/i, type: 'Trip tank', role: 'Active' },
  { re: /\bactive\b/i, type: 'Active', role: 'Active' },
  { re: /\bpre-?\s?mix(?:ing)?\b/i, type: 'Premix', role: 'Reserve' },
  { re: /\bmix(?:ing)?\b/i, type: 'Mixing', role: 'Reserve' },
  { re: /\bslug\b/i, type: 'Slug', role: 'Reserve' },
  { re: /\bpill\b/i, type: 'Pill', role: 'Reserve' },
  { re: /\bres(?:erve)?\b|\br(?=\s*#)/i, type: 'Reserve', role: 'Reserve' },
  { re: /\bdiesel\b/i, type: 'Storage', role: 'Storage', skip: 'Diesel tank: not a mud pit?' },
  { re: /\bwater\b|\bwt\b|\bbrine\b|\bstorage\b|\bfrac\b|\bbulk\b/i, type: 'Storage', role: 'Storage' },
];
const KIND_WORDS = '(?:koc\\s+)?(?:su[cn]+tion|suct|suc|inter(?:mediate)?|set+l(?:ing)?|sand\\s*-?\\s*trap|sandtrap|de-?\\s?s+ander|de-?\\s?silter|de-?\\s?gas+(?:s?er)?|trip|active|pre-?\\s?mix(?:ing)?|mix(?:ing)?|slug|pill|res(?:erve)?|r(?=\\s*#)|diesel|water|wt|brine|storage|frac|bulk)';
// A number that is a pit number, not a value (not followed by a unit, a decimal point or "x").
const ID_NUM = "(?:[a-z]-?)?\\d{1,3}(?![\\d.,]|\\s*(?:b[bh8]|m3|m³|x|×|ft|feet|'|\"|bl|%))";
const NAME_RE = new RegExp(`\\b${KIND_WORDS}\\b(?:\\s*(?:tank|pit|compartment|comp)s?\\b)?(?:\\s*(?:[-#:]+|no\\.?)?\\s*#?\\s*(?:${ID_NUM}|[a-z](?:-\\d+)?\\b(?!\\s*[a-z.\\d])))?(?:\\s*#\\s*(?:${ID_NUM}|[a-z](?:-\\d+)?\\b))?`, 'gi');
// Things drawn on a layout that are not pits, and title lines.
const NOT_PIT = /\btotco\b[^#\d]*(?:#?\s*\d+)?|\bcent(?:rifuge)?\s*#?\s*\d*|\bshakers?\b|\bstripping\b|\bmud\s*docks?\b|\bmix(?:ing)?\s*pumps?\b|\bcharging\s*pumps?\b|\bhoppers?\b|\b\d*\s*agitators?\b|\bpumps?\b/gi;
const TITLE = /\blay\s*-?\s*out\b|\btank\s+volumes?\b|\bpit\s+volumes\b|\btank\s+layout\b|^mud\s+tanks?\b/i;
const SUMMARY = /\b(total|surface\s+volume|active\s+volume|reserve\s+volume|active\s+system|system\s+volume)\b|^\d+\s*\.\s*(active|reserve)\b/i;

const RATE_RE = /(\d+(?:\.\d+)?)\s*(?:bbls?|bb[il1]s?|b[bh][l1i|][s5]?)\s*[\/fl1i|]?\s*(inch|in|ft|foot|feet)\b/gi;
const CAP_RE = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:-\s*)?(bbls?|bbis|[bh8]{1,2}[l1i|][s5]?|barrels?|m3|m³|cu\.?\s?m)(?![a-z\/])/gi;
const DIMS_RE = /(\d+(?:\.\d+)?)\s*(?:ft|'|m)?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:ft|'|m)?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(ft|feet|'|m|mm|meters?|metres?)?/gi;

const kindOf = (name) => KINDS.find((k) => k.re.test(name)) || null;

// The values written in a piece of text, and the text with them taken out.
function values(text) {
  let t = ` ${text} `;
  const v = {};
  t = t.replace(DIMS_RE, (m, a, b, c, u) => {
    if (!v.dims) {
      const unit = /^m/i.test(u || '') && !/^mm/i.test(u) ? 'm' : /^mm/i.test(u || '') ? 'mm' : 'ft';
      const k = unit === 'm' ? 1 : unit === 'mm' ? 0.001 : FT;
      v.dims = { l: Number(a) * k, w: Number(b) * k, h: Number(c) * k, unit, text: m.trim() };
    }
    return ' ';
  });
  t = t.replace(/\bl\s*x\s*[wb]\s*x\s*h\b\s*:?/gi, ' ');
  t = t.replace(RATE_RE, (m, n, u) => { const k = /^in/i.test(u) ? 'per_in' : 'per_ft'; if (v[k] === undefined) v[k] = Number(n); return ' '; });
  t = t.replace(CAP_RE, (m, n, u) => {
    let num = Number(String(n).replace(/,/g, ''));
    // OCR reads the first B of "BBLS" as 8 ("500BBLS" → "5008BLS"): that 8 belongs to the unit.
    if (/^(8[bh8]?|[bh])[l1i|]/i.test(u) && /^\d{3,}$/.test(n) && n.endsWith('8')) num = Number(n.slice(0, -1));
    const m3 = /^(m3|m³|cu)/i.test(u);
    if (num > 0 && num < 100000 && v.cap === undefined) { v.cap = m3 ? num : num * BBL; v.cap_unit = m3 ? 'm3' : 'bbl'; v.cap_text = `${num} ${m3 ? 'm³' : 'bbl'}`; }
    return ' ';
  });
  t = t.replace(/\b(cap(?:acity)?|vol(?:ume)?)\s*[-=:.]*\s*/gi, ' ');
  return { v, rest: t };
}
const hasValues = (v) => v.cap !== undefined || v.dims || v.per_ft !== undefined || v.per_in !== undefined;

// Names in a piece of text, in order, each with the values written after it (up to the next name).
function parse(text) {
  let t = ` ${clean(text).replace(/\([^)]*\)/g, ' ')} `;
  // OCR: "#i" / "#l" / "#I" for "#1".
  t = t.replace(/#\s*[il|](?![a-z])/gi, '#1').replace(/(tank|pit)\s*it(\d)\b/gi, '$1 #$2');
  t = t.replace(NOT_PIT, ' ');
  const names = [];
  let m;
  NAME_RE.lastIndex = 0;
  while ((m = NAME_RE.exec(t))) names.push({ start: m.index, end: m.index + m[0].length, raw: m[0] });
  // A pit number alone ("#8" over a tank) is a weak name, used when the text names no kind of pit.
  const lead = t.match(/^\s*#\s*(\d{1,2})(?!\d|\s*b)/);
  if (!names.length) {
    const w = t.match(/(?:^|\s)(?:#|no\.?\s*|pit\s*#?\s*|tank\s*#?\s*)\s*(\d{1,2})(?![\d.]|\s*(?:b[bh8]|m3|x|ft|'|bl))/i);
    if (w) names.push({ start: w.index, end: w.index + w[0].length, raw: w[0], weak: true });
  }
  const out = [];
  const pre = values(t.slice(0, names.length ? names[0].start : t.length));
  names.forEach((n, i) => {
    const seg = values(t.slice(n.end, i + 1 < names.length ? names[i + 1].start : t.length));
    let name = clean(n.raw).replace(/[:\-–]+$/, '').trim();
    if (lead && i === 0 && !n.weak && !/\d/.test(name)) name = `${name} #${lead[1]}`;
    out.push({ name, weak: !!n.weak, v: seg.v });
  });
  // Values written before the only name: a label under its box ("270 bbls / R#6").
  if (hasValues(pre.v) && out.length && !hasValues(out[0].v)) { out[0].v = pre.v; pre.v = {}; }
  return { entries: out, orphan: hasValues(pre.v) ? pre.v : null };
}

// ---------- layout ----------
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 1; };
const xOverlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));

// Pieces stacked in one box (name over capacity over bbl/in) joined into one phrase. A phrase holds at most one
// capacity, and a second name only when the first has no values yet ("Reserve" / "Tank #6: LxBxH ...").
function phrases(block) {
  const h = block.h || median(block.items.map((i) => i.y1 - i.y0));
  const stated = {};
  // Titles ("TANK LAYOUT GW-902") and totals ("ACTIVE VOLUME - 1630 BBLS", the number may be a separate piece on the
  // same line) are not pits; the totals are kept to check the import against.
  let items = block.items.filter((i) => !(TITLE.test(i.text) && !/\d\s*b/i.test(i.text)));
  const drop = new Set();
  for (const it of items) {
    // "RESERVE – 3500" in a list of totals: the system word alone, followed by a dash and a number on its line.
    const bare = /^(active|reserve)(\s+(volume|system))?\s*[-–=:]?$/i.test(it.text.trim())
      && items.some((o) => o !== it && o.x0 >= it.x1 - 0.2 * h && o.x0 - it.x1 < 2 * h && Math.abs(o.y0 - it.y0) < 0.5 * h && /^[-–=:]/.test(o.text.trim()));
    if (!SUMMARY.test(it.text) && !bare) continue;
    drop.add(it);
    let { v } = values(it.text);
    if (v.cap === undefined) {
      const rest = items.filter((o) => o !== it && !drop.has(o) && o.x0 >= it.x0 && o.x0 - it.x1 < 10 * h && Math.abs((o.y0 + o.y1) / 2 - (it.y0 + it.y1) / 2) < 0.6 * h && !parse(o.text).entries.some((e) => !e.weak))
        .sort((a, b) => a.x0 - b.x0);
      const txt = rest.map((o) => o.text).join(' ');
      v = values(txt).v;
      // The unit may be missing (drawn over by the line above): a plain number is taken in barrels.
      if (v.cap === undefined) { const n = txt.replace(/,/g, '').match(/(d{2,6}(?:.d+)?)/); if (n) v = { cap: Number(n[1]) * BBL }; }
      if (v.cap !== undefined) rest.forEach((o) => drop.add(o));
    }
    const k = /total|surface/i.test(it.text) ? 'total' : /reserve/i.test(it.text) ? 'reserve' : /active/i.test(it.text) ? 'active' : null;
    if (k && v.cap !== undefined && stated[k] === undefined) stated[k] = v.cap;
  }
  items = items.filter((i) => !drop.has(i)).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (!/^d+(.d+)?$/.test(a.text.trim())) continue;
    const b = items.find((o) => o !== a && o.x0 >= a.x1 - 0.2 * h && o.x0 - a.x1 < 1.5 * h && Math.abs(o.y0 - a.y0) < 0.5 * h && /^(bbls?|m3|m³)/i.test(o.text.trim()));
    if (b) { a.text = `${a.text} ${b.text}`; a.x1 = Math.max(a.x1, b.x1); items.splice(items.indexOf(b), 1); }
  }
  const out = [];
  for (const it of items) {
    const p = parse(it.text);
    let best = null; let bestGap = Infinity;
    if (!it.box) {
      for (const ph of out) {
        if (ph.box) continue;
        const gap = it.y0 - ph.y1;
        if (gap < -0.5 * h || gap > 1.1 * h) continue;
        const ov = xOverlap(ph, it);
        const narrow = Math.min(ph.x1 - ph.x0, it.x1 - it.x0);
        const cx = (it.x0 + it.x1) / 2;
        if (!(ov >= 0.5 * narrow || (cx > ph.x0 && cx < ph.x1 && ov > 0))) continue;
        const capA = ph.parsed.orphan && ph.parsed.orphan.cap !== undefined || ph.parsed.entries.some((e) => e.v.cap !== undefined);
        const capB = p.orphan && p.orphan.cap !== undefined || p.entries.some((e) => e.v.cap !== undefined);
        if (capA && capB) continue;
        const lastA = ph.parsed.entries[ph.parsed.entries.length - 1];
        const strongB = p.entries.some((e) => !e.weak);
        if (lastA && !lastA.weak && strongB && (hasValues(lastA.v) || p.entries[0] && /\d/.test(lastA.name) && /\d/.test(p.entries[0].name))) continue;
        if (gap < bestGap) { bestGap = gap; best = ph; }
      }
    }
    if (best) {
      best.text = `${best.text} ${it.text}`;
      best.x0 = Math.min(best.x0, it.x0); best.x1 = Math.max(best.x1, it.x1); best.y1 = Math.max(best.y1, it.y1);
      best.parsed = parse(best.text);
    } else out.push({ ...it, parsed: p });
  }
  return { phrases: out, h, stated };
}

const LIMIT = 9;
function pitsOfBlock(block) {
  const { phrases: phs, h, stated } = phrases(block);
  const named = []; // entries with a name
  let loose = []; // values without a name
  for (const ph of phs) {
    for (const e of ph.parsed.entries) named.push({ ...e, ph });
    if (ph.parsed.orphan) loose.push({ v: ph.parsed.orphan, ph });
  }
  const cost = (a, b) => {
    const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
    const below = b.y0 >= a.y0;
    const dy = Math.max(0, below ? b.y0 - a.y1 : a.y0 - b.y1);
    return ((below ? dy : dy * 1.25) + 2 * dx) / h;
  };
  const noNumber = (n) => !n.weak && !/\d|#\s*[a-z]\b/i.test(n.name);
  // 1. A pit number alone over or under a box ("#10" over "Pill tank 130bbls", "#8" over "145bbls"): the number
  // of the pit named in the box, or the name of the values in it.
  for (const n of named.filter((x) => x.weak && !hasValues(x.v))) {
    let best = null; let bc = Infinity;
    for (const m of named) if (m !== n && noNumber(m) && !m.numbered && hasValues(m.v)) { const c = cost(n.ph, m.ph); if (c < bc) { bc = c; best = { m }; } }
    for (const l of loose) if (!l.taken) { const c = cost(n.ph, l.ph); if (c < bc) { bc = c; best = { l }; } }
    if (!best || bc > 3.5) continue;
    const id = n.name.replace(/^\s*(no\.?|pit|tank)\s*/i, '').trim();
    if (best.m) { best.m.name = `${best.m.name} ${id}`; best.m.numbered = true; n.gone = true; } else { n.v = best.l.v; n.ph = { ...best.l.ph, y0: Math.min(n.ph.y0, best.l.ph.y0), y1: Math.max(n.ph.y1, best.l.ph.y1) }; best.l.taken = true; }
  }
  loose = loose.filter((l) => !l.taken);
  // 2. A label under a group of numbered tanks ("#8 #7 #6" over three boxes, "Intermediate" under them): the numbers
  // take its name.
  const weakV = named.filter((x) => x.weak && !x.gone && hasValues(x.v));
  const labels = named.filter((x) => noNumber(x) && !hasValues(x.v));
  const near = new Map();
  for (const n of weakV) {
    let g = null; let gc = Infinity;
    for (const x of labels) { const c = cost(n.ph, x.ph); if (c < gc) { gc = c; g = x; } }
    if (g && gc <= LIMIT * 1.5) { if (!near.has(g)) near.set(g, []); near.get(g).push(n); }
  }
  for (const [g, ns] of near) {
    if (ns.length < 2 && cost(ns[0].ph, g.ph) > LIMIT) continue;
    for (const n of ns) { n.name = `${title(g.name)} ${n.name.replace(/^\s*(no\.?|pit|tank)\s*/i, '')}`.replace(/\s+/g, ' '); n.weak = false; n.kindFrom = g.name; }
    g.gone = true;
  }
  // 3. Names without a capacity take the nearest capacity that has no name, one each, nearest pairs first.
  const live = named.filter((n) => !n.gone);
  const pairs = [];
  live.forEach((n, i) => { if (n.v.cap === undefined && !n.weak) loose.forEach((l, j) => { if (l.v.cap !== undefined) pairs.push({ i, j, c: cost(n.ph, l.ph) }); }); });
  pairs.sort((a, b) => a.c - b.c);
  const usedN = new Set(); const usedL = new Set();
  for (const p of pairs) {
    if (p.c > LIMIT || usedN.has(p.i) || usedL.has(p.j)) continue;
    usedN.add(p.i); usedL.add(p.j);
    live[p.i].v = { ...loose[p.j].v, ...Object.fromEntries(Object.entries(live[p.i].v).filter(([, x]) => x !== undefined)) };
  }
  // 4. Capacities still without a name: a second compartment of the pit beside it (same row), or a tank to be named.
  const extra = [];
  loose.forEach((l, j) => {
    if (usedL.has(j) || l.v.cap === undefined) return;
    let nb = null; let nc = Infinity;
    for (const n of live) {
      if (n.weak || n.v.cap === undefined) continue;
      const box = n.ph;
      const sameRow = Math.abs(box.y0 - l.ph.y0) < 1.2 * h || Math.abs(box.y1 - l.ph.y1) < 1.2 * h;
      const dx = Math.max(0, Math.max(box.x0, l.ph.x0) - Math.min(box.x1, l.ph.x1));
      if (sameRow && dx <= Math.max(1.5 * h, 0.8 * (box.x1 - box.x0)) && dx < nc) { nc = dx; nb = n; }
    }
    if (nb) {
      nb.compartments = (nb.compartments || 1) + 1;
      extra.push({ name: `${nb.name} (${nb.compartments})`, v: l.v, ph: l.ph, kindFrom: nb.kindFrom || nb.name });
    } else extra.push({ name: '', v: l.v, ph: l.ph, unnamed: true });
  });
  // Numbered boxes that found no name keep their number.
  for (const n of live) if (n.weak && hasValues(n.v)) { n.name = `Tank ${n.name.replace(/^\s*(no\.?|pit|tank)\s*/i, '')}`; n.weak = false; }
  return { list: [...live.filter((n) => !n.weak), ...extra], stated };
}

const title = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s#\-(])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s)
  .replace(/\bKoc\b/g, 'KOC').replace(/\bWt\b/g, 'WT').replace(/\b(r)#/gi, 'R#').replace(/\s*#\s*/g, ' #').replace(/^\s*#/, '#').trim();
// Same pit written twice (dimensions in a note, capacity in the box): "Reserve Tank #11" = "Reserve #11".
const keyOf = (name) => {
  const k = kindOf(name);
  const id = (name.match(/(?:#|no\.?|\b(?:tank|pit|[a-z]+))\s*-?\s*([a-z]?-?\d+[a-z]?|[a-z](?:-\d+)?)\s*$/i) || [])[1];
  return k && id ? `${k.type}|${id.toLowerCase().replace(/[\s-]/g, '')}` : null;
};

async function extractPitLayout(name, bytes, opts = {}) {
  const read = await readBlocks(name, bytes, opts);
  const notes = [];
  let pits = [];
  const stated = {};
  for (const b of read.blocks) {
    if (!b.items.length) continue;
    const r = pitsOfBlock(b);
    for (const [k, v] of Object.entries(r.stated)) if (stated[k] === undefined) stated[k] = v;
    pits.push(...r.list.map((n) => ({ ...n, block: b.name })));
  }
  // One row per pit.
  const byKey = new Map();
  const rows = [];
  for (const n of pits) {
    const nm = n.unnamed ? '' : title(n.name);
    const key = nm ? keyOf(nm) : null;
    if (key && byKey.has(key) && !n.compartments) {
      const r = byKey.get(key);
      for (const [k, x] of Object.entries(n.v)) if (r.v[k] === undefined && x !== undefined) r.v[k] = x;
      if (nm.length < r.name.length && n.v.cap !== undefined) r.name = nm;
      continue;
    }
    const r = { name: nm, v: { ...n.v }, kindFrom: n.kindFrom, block: n.block, y: n.ph.y0, x: n.ph.x0 };
    rows.push(r);
    if (key) byKey.set(key, r);
  }
  // Same name twice without a pit number (two "Desander" boxes): numbered.
  const seen = new Map();
  for (const r of rows) {
    if (!r.name) continue;
    const k = r.name.toLowerCase();
    const n = (seen.get(k) || 0) + 1; seen.set(k, n);
    if (n > 1) r.name = `${r.name} ${n}`;
  }
  let unnamed = 0;
  const out = rows.map((r) => {
    const kind = kindOf(r.name) || (r.kindFrom ? kindOf(r.kindFrom) : null);
    const warn = [];
    if (!r.name) { unnamed++; warn.push('No name found next to this capacity: name the pit.'); }
    if (r.v.cap === undefined) warn.push('No capacity found for this pit.');
    if (kind && kind.skip) warn.push(kind.skip);
    let lengthM = null; let widthM = null; let heightM = null;
    if (r.v.dims) { lengthM = r.v.dims.l; widthM = r.v.dims.w; heightM = r.v.dims.h; }
    // Height from the capacity and the bbl per foot, when no dimensions are written.
    if (!r.v.dims && r.v.cap !== undefined && r.v.per_ft) heightM = Math.round((r.v.cap / BBL / r.v.per_ft) * FT * 1000) / 1000;
    return {
      include: !(kind && kind.skip) && (r.v.cap !== undefined || !!r.v.dims),
      name: r.name || `Tank ${unnamed}`,
      pit_type: kind ? kind.type : 'Reserve',
      role: kind ? kind.role : 'Reserve',
      shape: 'Rectangular',
      length_m: lengthM, width_m: widthM, height_m: heightM,
      rated_capacity_m3: r.v.cap !== undefined ? Math.round(r.v.cap * 1e6) / 1e6 : null,
      capacity_text: r.v.cap_text || null,
      dims_text: r.v.dims ? r.v.dims.text : null,
      bbl_per_ft: r.v.per_ft ?? null, bbl_per_in: r.v.per_in ?? null,
      source: r.block, warnings: warn,
    };
  });
  // Pits in reading order: top to bottom, left to right, grouped by role.
  if (read.ocr) notes.push('The layout is a scanned picture and was read by OCR: check every name and number against the drawing.');
  if (read.blocks.some((b) => b.rotated)) notes.push('The scanned page was turned to read it.');
  if (!out.length) notes.push('No pits were recognised in this file. Add the pits by hand.');
  return { pits: out, stated, notes, kind: read.kind, file: path.basename(String(name)) };
}

module.exports = { extractPitLayout, parse, values, readBlocks, pitsOfBlock, kindOf, KINDS, BBL };
