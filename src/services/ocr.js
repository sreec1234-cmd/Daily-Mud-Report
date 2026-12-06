'use strict';
// Tables in a picture (JPEG or PNG, such as a photo or screenshot of a BHA tally) read by OCR.
// The ruled grid of the table is found from its lines, and each cell is read on its own, so every value stays
// in its own row and column. Runs offline: the OCR engine (tesseract.js) and the English model ship with the program.
const path = require('path');

const MAX_PIXELS = 40e6;

function decode(name, bytes) {
  const buf = Buffer.from(bytes);
  const ext = String(name).toLowerCase().split('.').pop();
  let img;
  if (ext === 'png') img = require('pngjs').PNG.sync.read(buf);
  else img = require('jpeg-js').decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024, maxResolutionInMP: 100 });
  const { width: W, height: H, data } = img;
  if (W * H > MAX_PIXELS) throw new Error('The picture is too large to read (over 40 megapixels).');
  const g = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    const a = data[j + 3] / 255; // transparent = white
    g[i] = Math.round((0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) * a + 255 * (1 - a));
  }
  return { W, H, g };
}

const DARK = 135;

// Horizontal rules: rows of pixels with a long dark run. Returns bands {y0, y1}.
function horizontalBands({ W, H, g }) {
  const ys = [];
  for (let y = 0; y < H; y++) {
    let run = 0; let best = 0; let gap = 0;
    for (let x = 0; x < W; x++) {
      if (g[y * W + x] < DARK) { run += 1 + gap; gap = 0; if (run > best) best = run; } else if (run && gap < 2) gap++; else { run = 0; gap = 0; }
    }
    if (best >= 0.3 * W) ys.push(y);
  }
  const bands = [];
  for (const y of ys) {
    const b = bands[bands.length - 1];
    if (b && y <= b.y1 + 1) b.y1 = y; else bands.push({ y0: y, y1: y });
  }
  return bands;
}

// Vertical rules inside one strip between two horizontal bands: x positions dark over (almost) the full height.
function verticalLines({ W, g }, y0, y1) {
  const h = y1 - y0 + 1;
  if (h < 6) return [];
  const xs = [];
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = y0; y <= y1; y++) if (g[y * W + x] < DARK) n++;
    if (n >= 0.92 * h) xs.push(x);
  }
  const lines = [];
  for (const x of xs) {
    const l = lines[lines.length - 1];
    if (l && x <= l.x1 + 1) l.x1 = x; else lines.push({ x0: x, x1: x });
  }
  // A filled bar (title band) is dark everywhere: not a ruled row.
  return lines.filter((l) => l.x1 - l.x0 < 12);
}

// Table grids: consecutive strips that share their vertical rules.
function findGrids(img) {
  const bands = horizontalBands(img);
  const strips = [];
  for (let i = 0; i + 1 < bands.length; i++) {
    const y0 = bands[i].y1 + 1; const y1 = bands[i + 1].y0 - 1;
    if (y1 - y0 < 6) continue;
    const v = verticalLines(img, y0, y1);
    if (v.length >= 3) strips.push({ y0, y1, v, band: i });
  }
  const same = (a, b) => a.length === b.length && a.every((l, k) => Math.abs(l.x0 - b[k].x0) <= 3);
  const grids = [];
  for (const s of strips) {
    const gr = grids[grids.length - 1];
    if (gr && gr.lastBand === s.band - 1 && same(gr.v, s.v)) { gr.strips.push(s); gr.lastBand = s.band; } else grids.push({ v: s.v, strips: [s], lastBand: s.band });
  }
  return grids.filter((gr) => gr.strips.length >= 2);
}

// One cell as a clean, enlarged black-on-white picture, or null when it holds no ink.
function cellImage(img, x0, x1, y0, y1, bin = false) {
  const { W, g } = img;
  const pad = 2;
  x0 += pad; x1 -= pad; y0 += 1; y1 -= 1;
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  let ink = 0; let minY = Infinity; let maxY = -1; let minX = Infinity; let maxX = -1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g[y * W + x] < DARK) { ink++; if (y < minY) minY = y; if (y > maxY) maxY = y; if (x < minX) minX = x; if (x > maxX) maxX = x; }
  if (ink < 4 || maxY - minY < 3) return null;
  // Crop to the ink with a margin and enlarge so letters are about 30 px high.
  const m = 2;
  const cx0 = Math.max(x0, minX - m); const cx1 = Math.min(x1, maxX + m); const cy0 = Math.max(y0, minY - m); const cy1 = Math.min(y1, maxY + m);
  const w = cx1 - cx0 + 1; const h = cy1 - cy0 + 1;
  // Text lines in the cell, from the rows that hold ink.
  let lines = 0; let inLine = false;
  for (let y = cy0; y <= cy1; y++) {
    let any = false;
    for (let x = cx0; x <= cx1 && !any; x++) if (g[y * W + x] < DARK) any = true;
    if (any && !inLine) lines++;
    inLine = any;
  }
  const lineH = h / Math.max(1, lines);
  // Contrast stretch: the cell's background (most common light level) to white, its darkest ink to black.
  const hist = new Uint32Array(256);
  for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) hist[g[y * W + x]]++;
  let hi = 255; let best = -1; for (let v = 0; v < 256; v++) if (hist[v] > best) { best = hist[v]; hi = v; }
  let lo = 0; while (lo < 255 && !hist[lo]) lo++;
  const scale = Math.max(1, Math.min(5, 34 / Math.max(8, lineH)));
  const B = 12;
  const ow = Math.round(w * scale) + 2 * B; const oh = Math.round(h * scale) + 2 * B;
  const out = Buffer.alloc(ow * oh * 4, 255);
  for (let oy = 0; oy < oh - 2 * B; oy++) {
    const sy = oy / scale; const y0f = Math.floor(sy); const fy = sy - y0f; const ya = cy0 + Math.min(h - 1, y0f); const yb = cy0 + Math.min(h - 1, y0f + 1);
    for (let ox = 0; ox < ow - 2 * B; ox++) {
      const sx = ox / scale; const x0f = Math.floor(sx); const fx = sx - x0f; const xa = cx0 + Math.min(w - 1, x0f); const xb = cx0 + Math.min(w - 1, x0f + 1);
      const v = (g[ya * W + xa] * (1 - fx) + g[ya * W + xb] * fx) * (1 - fy) + (g[yb * W + xa] * (1 - fx) + g[yb * W + xb] * fx) * fy;
      const k = ((oy + B) * ow + ox + B) * 4;
      // Grey levels kept (stretched), not thresholded: the OCR engine thresholds better itself, and small decimal points survive.
      const c = bin ? (v < (lo + hi) / 2 ? 0 : 255) : Math.max(0, Math.min(255, Math.round((v - lo) * 255 / Math.max(1, hi - lo))));
      out[k] = c; out[k + 1] = c; out[k + 2] = c; out[k + 3] = 255;
    }
  }
  const { PNG } = require('pngjs');
  return { png: PNG.sync.write({ width: ow, height: oh, data: out }), lines, box: [x0 - pad, x1 + pad, y0 - 1, y1 + 1] };
}

let workerPromise = null;
function worker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = require('tesseract.js');
      const data = require('@tesseract.js-data/eng');
      const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng')), '4.0.0_best_int');
      const w = await createWorker('eng', 1, { langPath, gzip: data.gzip, cacheMethod: 'none', logger: () => {}, errorHandler: () => {} });
      await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })().catch((err) => { workerPromise = null; throw err; });
  }
  return workerPromise;
}

async function stopOcr() {
  if (idle) { clearTimeout(idle); idle = null; }
  if (!workerPromise) return;
  const p = workerPromise; workerPromise = null;
  try { await (await p).terminate(); } catch (_) { /* already stopped */ }
}

async function readCell(w, cell, digitsOnly = false) {
  await w.setParameters({ tessedit_pageseg_mode: cell.lines > 1 ? '6' : '7', tessedit_char_whitelist: digitsOnly ? '0123456789.-/' : '' });
  const r = await w.recognize(cell.png);
  return String(r.data.text || '').replace(/[|[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
}

// The OCR engine stays loaded for a minute after a picture is read (several pictures in a row), then is released.
let idle = null;
function releaseLater() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { idle = null; stopOcr(); }, 60000);
  if (idle.unref) idle.unref();
}

// Returns the ruled tables found in the picture as sheets of rows (strings).
async function readImageTables(name, bytes) {
  try { return await readTables(name, bytes); } finally { if (workerPromise) releaseLater(); }
}
async function readTables(name, bytes) {
  const img = decode(name, bytes);
  const grids = findGrids(img);
  if (!grids.length) return { sheets: [], width: img.W, height: img.H };
  const w = await worker();
  const sheets = [];
  for (let t = 0; t < grids.length; t++) {
    const gr = grids[t];
    const rows = []; const imgs = [];
    for (const s of gr.strips) {
      const row = []; const ci = [];
      for (let k = 0; k + 1 < gr.v.length; k++) {
        const cell = cellImage(img, gr.v[k].x1 + 1, gr.v[k + 1].x0 - 1, s.y0, s.y1);
        row.push(cell ? (await readCell(w, cell)) || null : null);
        ci.push(cell);
      }
      rows.push(row); imgs.push(ci);
    }
    // Numbers read again with digits only where they look misread: a stray ':' or ';' or ',' ("1:17"), or no decimal
    // point in a column of decimals ("85" among "6.75", "9.500").
    const numeric = (v) => v !== null && /^[\d.,:;'\/ -]+$/.test(v) && /\d/.test(v);
    for (let k = 0; rows.length && k < rows[0].length; k++) {
      const vals = rows.map((r) => r[k]).filter(numeric);
      const dec = vals.filter((v) => /\d\.\d/.test(v)).length;
      for (let i = 0; i < rows.length; i++) {
        const v = rows[i][k];
        if (!numeric(v) || !imgs[i][k]) continue;
        const odd = /[:;,']/.test(v) && !/\d,\d{3}\b/.test(v);
        const noPoint = !/\./.test(v) && vals.length >= 3 && dec / vals.length >= 0.7 && /^\d{2,}$/.test(v);
        if (!odd && !noPoint) continue;
        // Second reading: the cell thresholded to black and white, digits only.
        const [a, b, c, d] = imgs[i][k].box;
        const again = await readCell(w, cellImage(img, a, b, c, d, true), true);
        if (/^\d+\.\d+$/.test(again) || (/^\d+$/.test(again) && !noPoint && !/[:;]/.test(v))) rows[i][k] = again;
        else if (odd) rows[i][k] = v.replace(/[:;]/g, '.');
      }
    }
    sheets.push({ name: `Picture table ${t + 1}`, rows, ocr: true });
  }
  return { sheets, width: img.W, height: img.H };
}

// The shared OCR engine for whole pages (pit layouts); released a minute after the last use.
async function pageWorker() { if (idle) { clearTimeout(idle); idle = null; } return worker(); }

module.exports = { readImageTables, stopOcr, findGrids, decode, pageWorker, releaseLater };
