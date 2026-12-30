'use strict';
// An xlsx sheet drawn as HTML, for the preview of GENERATE DMR: the print area of the sheet with its column widths,
// row heights, merged cells, fonts, fills, borders, alignment, rich text and pictures, as the template and the filled
// values give them. Read-only, no dependencies (src/services/xlsxfill.js reads the zip).
const { readZip, sharedStrings, colNum, splitRef } = require('./xlsxfill');

const MDW = 7; // maximum digit width of the default font, px
const unEsc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (s, k) => { const m = new RegExp(`\\b${k}="([^"]*)"`).exec(s || ''); return m ? m[1] : null; };
const all = (x, re) => (x.match(re) || []);
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// Indexed palette (the first 64 colours of Excel).
const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];

function tint(hex, t) {
  if (!t) return hex;
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).map((v) => Math.round(t < 0 ? v * (1 + t) : v + (255 - v) * t));
  return c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function themeColours(xml) {
  const scheme = (/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/.exec(xml || '') || [''])[0];
  const get = (n) => { const m = new RegExp(`<a:${n}>[\\s\\S]*?(?:srgbClr val="([0-9A-Fa-f]{6})"|lastClr="([0-9A-Fa-f]{6})")`).exec(scheme); return m ? (m[1] || m[2]).toUpperCase() : null; };
  // Theme index order: lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink.
  return [get('lt1') || 'FFFFFF', get('dk1') || '000000', get('lt2') || 'E7E6E6', get('dk2') || '44546A', ...[1, 2, 3, 4, 5, 6].map((i) => get(`accent${i}`) || '808080'), get('hlink') || '0563C1', get('folHlink') || '954F72'];
}

// A <color .../> element (or its attributes) to "#RRGGBB"; null for automatic / none.
function colourOf(tag, theme) {
  if (!tag) return null;
  const rgb = attr(tag, 'rgb'); const th = attr(tag, 'theme'); const ix = attr(tag, 'indexed'); const t = Number(attr(tag, 'tint')) || 0;
  let hex = null;
  if (rgb) hex = rgb.slice(-6).toUpperCase();
  else if (th !== null) hex = theme[Number(th)] || null;
  else if (ix !== null) hex = Number(ix) === 64 ? null : INDEXED[Number(ix)] || null;
  return hex ? `#${tint(hex, t)}` : null;
}

function readStyles(xml, theme) {
  const sec = (n) => (new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)<\\/${n}>`).exec(xml || '') || [])[1] || '';
  const fonts = all(sec('fonts'), /<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g).map((f) => ({
    name: attr((/<name\b[^>]*>/.exec(f) || [''])[0], 'val') || 'Arial', sz: Number(attr((/<sz\b[^>]*>/.exec(f) || [''])[0], 'val')) || 10,
    b: /<b\/>|<b val="1"\/>/.test(f), i: /<i\/>|<i val="1"\/>/.test(f), u: /<u\b/.test(f), color: colourOf((/<color\b[^>]*>/.exec(f) || [''])[0], theme),
  }));
  const fills = all(sec('fills'), /<fill\b[^>]*>[\s\S]*?<\/fill>|<fill\b[^>]*\/>/g).map((f) => {
    if (!/patternType="solid"/.test(f)) return null;
    return colourOf((/<fgColor\b[^>]*>/.exec(f) || [''])[0], theme);
  });
  const side = (b, n) => {
    const m = new RegExp(`<${n}\\b([^>]*)(?:\\/>|>([\\s\\S]*?)<\\/${n}>)`).exec(b);
    if (!m || !attr(m[1], 'style')) return null;
    const st = attr(m[1], 'style');
    const w = /medium|mediumDashed|mediumDashDot/.test(st) ? 2 : st === 'thick' ? 3 : 1;
    const ty = /dash|dot/i.test(st) ? (/dot/i.test(st) && !/dash/i.test(st) ? 'dotted' : 'dashed') : st === 'double' ? 'double' : 'solid';
    return `${st === 'double' ? 3 : w}px ${ty} ${colourOf((/<color\b[^>]*>/.exec(m[2] || '') || [''])[0], theme) || '#000'}`;
  };
  const borders = all(sec('borders'), /<border\b[^>]*>[\s\S]*?<\/border>|<border\b[^>]*\/>/g).map((b) => ({ l: side(b, 'left'), r: side(b, 'right'), t: side(b, 'top'), b: side(b, 'bottom') }));
  const xfs = all(sec('cellXfs'), /<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g).map((x) => {
    const al = (/<alignment\b[^>]*>/.exec(x) || [''])[0];
    return {
      font: fonts[Number(attr(x, 'fontId')) || 0] || fonts[0], fill: fills[Number(attr(x, 'fillId')) || 0] || null, border: borders[Number(attr(x, 'borderId')) || 0] || {},
      fmt: Number(attr(x, 'numFmtId')) || 0, h: attr(al, 'horizontal'), v: attr(al, 'vertical'), wrap: attr(al, 'wrapText') === '1', rot: Number(attr(al, 'textRotation')) || 0,
    };
  });
  return { fonts, xfs };
}

// A number in the formats the monthly tickets use: dates, decimals with thousands, "0;;;@", accounting.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function numText(n, id, codes) {
  const BUILTIN = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 14: 'd-mmm-yy', 15: 'd-mmm-yy', 41: '#,##0;-;"-"', 42: '#,##0;-;"-"', 43: '#,##0.00;-;"-"', 44: '#,##0.00;-;"-"' };
  const code = codes[id] || BUILTIN[id];
  const parts = code ? code.replace(/\\(.)/g, '$1').split(';') : [];
  const f = (parts[0] || '').replace(/\[[^\]]*\]|"[^"]*"|_./g, '');
  if (/[dmy]{2,}/i.test(f) && !/0/.test(f)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
    const long = /mmmm/i.test(f); const m = d.getUTCMonth();
    return `${/dd/i.test(f) ? String(d.getUTCDate()).padStart(2, '0') : d.getUTCDate()}-${/mmm/i.test(f) ? (long ? d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) : MON[m]) : String(m + 1).padStart(2, '0')}-${/yyyy/i.test(f) ? d.getUTCFullYear() : String(d.getUTCFullYear()).slice(2)}`;
  }
  if (n === 0) return /"-"/.test(parts[2] || '') ? '-' : ''; // the tickets leave zeros out
  const m = /\.([0#]+)/.exec(f);
  if (!/0/.test(f)) return String(+n.toFixed(6));
  return n.toLocaleString('en-US', { minimumFractionDigits: m ? (m[1].match(/0/g) || []).length : 0, maximumFractionDigits: m ? m[1].length : 0, useGrouping: /,/.test(f) });
}

const fontCss = (f) => `font-family:'${f.name}',Arial,sans-serif;font-size:${f.sz}pt;${f.b ? 'font-weight:bold;' : ''}${f.i ? 'font-style:italic;' : ''}${f.u ? 'text-decoration:underline;' : ''}${f.color ? `color:${f.color};` : ''}`;

// Runs of a rich inline / shared string to HTML over the cell font.
function richHtml(body, theme) {
  return all(body, /<r>[\s\S]*?<\/r>/g).map((r) => {
    const p = (/<rPr>([\s\S]*?)<\/rPr>/.exec(r) || [])[1] || '';
    const t = unEsc(all(r, /<t\b[^>]*>[\s\S]*?<\/t>/g).map((x) => x.replace(/<t\b[^>]*>|<\/t>/g, '')).join(''));
    const css = [
      /<rFont\b/.test(p) && `font-family:'${attr((/<rFont\b[^>]*>/.exec(p) || [''])[0], 'val')}',Arial,sans-serif`,
      /<sz\b/.test(p) && `font-size:${attr((/<sz\b[^>]*>/.exec(p) || [''])[0], 'val')}pt`,
      /<b\/>/.test(p) && 'font-weight:bold', /<i\/>/.test(p) && 'font-style:italic',
      (/<u\b/.test(p) || /<strike\/>/.test(p)) && `text-decoration:${[/<u\b/.test(p) && 'underline', /<strike\/>/.test(p) && 'line-through'].filter(Boolean).join(' ')}`,
      /<vertAlign val="superscript"/.test(p) && 'vertical-align:super', /<vertAlign val="subscript"/.test(p) && 'vertical-align:sub',
      /<color\b/.test(p) && colourOf((/<color\b[^>]*>/.exec(p) || [''])[0], theme) && `color:${colourOf((/<color\b[^>]*>/.exec(p) || [''])[0], theme)}`,
    ].filter(Boolean).join(';');
    return `<span style="${css}">${esc(t)}</span>`;
  }).join('');
}

// HTML of one sheet of the workbook (bytes): { html, width, height } in px. formats: numbers in the format of their cell
// and text turned as the cell says (the monthly tickets).
function sheetHtml(bytes, sheetName, { formats = false } = {}) {
  const entries = readZip(bytes);
  const get = (n) => { const e = entries.find((x) => x.name === n); return e ? e.data.toString('utf8') : null; };
  const theme = themeColours(get('xl/theme/theme1.xml'));
  const { xfs } = readStyles(get('xl/styles.xml'), theme);
  const codes = formats ? Object.fromEntries([...(get('xl/styles.xml') || '').matchAll(/<numFmt\b([^>]*)\/>/g)].map((m) => [attr(m[1], 'numFmtId'), unEsc(attr(m[1], 'formatCode'))])) : {};
  const sstXml = get('xl/sharedStrings.xml') || '';
  const sstRaw = all(sstXml, /<si>[\s\S]*?<\/si>/g);
  const sst = sharedStrings(sstXml);
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relTarget = (relsXml, id) => { const m = new RegExp(`<Relationship\\b[^>]*\\bId="${id}"[^>]*>`).exec(relsXml) || new RegExp(`<Relationship\\b[^>]*\\bId="${id}"[^>]*\\/>`).exec(relsXml); return m ? attr(m[0], 'Target') : null; };
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => ({ name: unEsc(attr(m[1], 'name')), rid: attr(m[1], 'r:id') }));
  const idx = sheets.findIndex((s) => s.name === sheetName);
  if (idx < 0) throw new Error(`No sheet "${sheetName}".`);
  const target = relTarget(rels, sheets[idx].rid);
  const file = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const xml = get(file);

  // Print area of the sheet, else its dimension.
  const pa = [...wb.matchAll(/<definedName\b([^>]*)>([^<]*)<\/definedName>/g)].find((m) => attr(m[1], 'name') === '_xlnm.Print_Area' && Number(attr(m[1], 'localSheetId')) === idx);
  const area = ((pa && pa[2].split('!').pop()) || attr((/<dimension\b[^>]*>/.exec(xml) || [''])[0], 'ref') || 'A1:Z100').replace(/\$/g, '').split(',')[0];
  const [a1, a2] = area.split(':');
  const A = splitRef(a1); const Z = splitRef(a2 || a1);
  const c0 = colNum(A.col); const c1 = colNum(Z.col); const r0 = A.row; const r1 = Z.row;

  // Grid.
  const fmt = (/<sheetFormatPr\b([^>]*)>/.exec(xml) || [])[1];
  const defW = Number(attr(fmt, 'defaultColWidth')) || 8.43; const defH = Number(attr(fmt, 'defaultRowHeight')) || 15;
  const cols = [...xml.matchAll(/<col\b([^>]*)\/?>/g)].map((m) => ({ min: Number(attr(m[1], 'min')), max: Number(attr(m[1], 'max')), w: Number(attr(m[1], 'width')), hidden: attr(m[1], 'hidden') === '1' }));
  const colPx = (n) => { const c = cols.find((x) => n >= x.min && n <= x.max); if (c && c.hidden) return 0; const w = c && c.w ? c.w : defW; return Math.trunc(((256 * w + Math.trunc(128 / MDW)) / 256) * MDW); };
  const rowInfo = new Map();
  const cells = new Map();
  for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(m[1], 'r'));
    rowInfo.set(r, { ht: Number(attr(m[1], 'ht')) || null, hidden: attr(m[1], 'hidden') === '1', s: attr(m[1], 's') });
    for (const c of (m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) cells.set(attr(c[1], 'r'), { a: c[1], body: c[2] || '' });
  }
  const rowPx = (n) => { const r = rowInfo.get(n); if (r && r.hidden) return 0; return Math.round((r && r.ht ? r.ht : defH) * 4 / 3); };
  const colStyle = (n) => { const c = [...xml.matchAll(/<col\b([^>]*)\/?>/g)].map((m) => m[1]).find((x) => n >= Number(attr(x, 'min')) && n <= Number(attr(x, 'max'))); return c ? attr(c, 'style') : null; };

  // Merged cells.
  const merges = [...xml.matchAll(/<mergeCell ref="([^"]+)"/g)].map((m) => {
    const [p, q] = m[1].split(':'); const P = splitRef(p); const Q = splitRef(q || p);
    return { c0: colNum(P.col), r0: P.row, c1: colNum(Q.col), r1: Q.row };
  });
  const covered = new Set(); const mergeAt = new Map();
  for (const g of merges) {
    mergeAt.set(`${g.c0}:${g.r0}`, g);
    for (let r = g.r0; r <= g.r1; r++) for (let c = g.c0; c <= g.c1; c++) if (r !== g.r0 || c !== g.c0) covered.add(`${c}:${r}`);
  }

  const styleIx = (c, r) => { const cell = cells.get(`${colName(c)}${r}`); const s = cell ? attr(cell.a, 's') : null; return Number(s ?? (rowInfo.get(r) || {}).s ?? colStyle(c) ?? 0) || 0; };
  const content = (c, r) => {
    const cell = cells.get(`${colName(c)}${r}`);
    if (!cell) return '';
    const t = attr(cell.a, 't');
    if (t === 'inlineStr') return /<r>/.test(cell.body) ? { rich: cell.body } : unEsc(all(cell.body, /<t\b[^>]*>[\s\S]*?<\/t>/g).map((x) => x.replace(/<t\b[^>]*>|<\/t>/g, '')).join(''));
    const v = (/<v>([\s\S]*?)<\/v>/.exec(cell.body) || [])[1];
    if (v === undefined) return '';
    if (t === 's') { const raw = sstRaw[Number(v)] || ''; return /<r>/.test(raw) ? { rich: raw } : sst[Number(v)] || ''; }
    if (t === 'str' || t === 'e') return unEsc(v);
    if (t === 'b') return v === '1' ? 'TRUE' : 'FALSE';
    const n = Number(v);
    if (formats && Number.isFinite(n)) return numText(n, (xfs[styleIx(c, r)] || {}).fmt || 0, codes);
    return Number.isFinite(n) ? (n === 0 ? '' : String(+n.toFixed(6))) : unEsc(v); // the sheets hide zeros
  };

  const colW = []; for (let c = c0; c <= c1; c++) colW.push(colPx(c));
  const width = colW.reduce((a, b) => a + b, 0);
  let height = 0; const rowTop = new Map();
  for (let r = r0; r <= r1; r++) { rowTop.set(r, height); height += rowPx(r); }
  const colLeft = (c) => colW.slice(0, c - c0).reduce((a, b) => a + b, 0);

  const out = [`<table class="xl-sheet" style="border-collapse:collapse;table-layout:fixed;width:${width}px"><colgroup>${colW.map((w) => `<col style="width:${w}px">`).join('')}</colgroup><tbody>`];
  for (let r = r0; r <= r1; r++) {
    const h = rowPx(r);
    if (!h) continue;
    out.push(`<tr style="height:${h}px">`);
    for (let c = c0; c <= c1; c++) {
      if (!colPx(c) || covered.has(`${c}:${r}`)) continue;
      const g = mergeAt.get(`${c}:${r}`);
      const cc1 = g ? Math.min(g.c1, c1) : c; const rr1 = g ? Math.min(g.r1, r1) : r;
      const xf = xfs[styleIx(c, r)] || xfs[0] || { font: { name: 'Arial', sz: 10 }, border: {} };
      // Borders of a merged range: the outer edges of its corner cells.
      const bx = (cc, rr) => (xfs[styleIx(cc, rr)] || {}).border || {};
      const bd = { t: xf.border.t, l: xf.border.l, r: bx(cc1, r).r, b: bx(c, rr1).b };
      let span = 0; for (let k = c; k <= cc1; k++) if (colPx(k)) span++;
      let rspan = 0; for (let k = r; k <= rr1; k++) if (rowPx(k)) rspan++;
      const v = content(c, r);
      let body = v && typeof v === 'object' ? richHtml(v.rich, theme) : esc(v);
      if (formats && body && xf.rot === 90) body = `<div style="writing-mode:vertical-rl;transform:rotate(180deg);margin:0 auto;white-space:nowrap">${body}</div>`;
      const cell0 = formats ? cells.get(`${colName(c)}${r}`) : null;
      const isNum = !!cell0 && !attr(cell0.a, 't') && /<v>/.test(cell0.body);
      // Text wider than its cell runs into the empty cells beside it, as in Excel.
      if (formats && !g && !isNum && !xf.wrap && !xf.rot && body && /[Cc]ent/.test(xf.h || '')) body = `<div style="position:relative;left:50%;transform:translateX(-50%);width:max-content">${body}</div>`;
      const ha = isNum && !xf.h ? 'right' : xf.h === 'centerContinuous' ? 'center' : xf.h === 'justify' || xf.h === 'distributed' ? 'justify' : xf.h === 'fill' ? 'left' : xf.h;
      const css = [
        fontCss(xf.font), xf.fill && `background:${xf.fill}`, ha && `text-align:${ha}`, `vertical-align:${xf.v === 'center' ? 'middle' : xf.v === 'top' ? 'top' : 'bottom'}`,
        bd.t && `border-top:${bd.t}`, bd.l && `border-left:${bd.l}`, bd.r && `border-right:${bd.r}`, bd.b && `border-bottom:${bd.b}`,
        `white-space:${xf.wrap ? 'pre-wrap' : 'pre'}`, `overflow:${formats && !xf.wrap && !isNum ? 'visible' : 'hidden'}`, 'padding:0 2px', 'line-height:1.15',
      ].filter(Boolean).join(';');
      out.push(`<td${span > 1 ? ` colspan="${span}"` : ''}${rspan > 1 ? ` rowspan="${rspan}"` : ''} style="${css}">${body}</td>`);
    }
    out.push('</tr>');
  }
  out.push('</tbody></table>');

  // Pictures of the sheet's drawing.
  const pics = [];
  const srels = get(file.replace(/worksheets\/(sheet\d+\.xml)$/, 'worksheets/_rels/$1.rels')) || '';
  const drawRid = attr((/<drawing\b[^>]*>/.exec(xml) || [''])[0], 'r:id');
  const dTarget = drawRid && relTarget(srels, drawRid);
  if (dTarget) {
    const dFile = dTarget.startsWith('/') ? dTarget.slice(1) : `xl/${dTarget.replace(/^\.\.\//, '')}`;
    const dXml = get(dFile) || '';
    const dRels = get(dFile.replace(/drawings\/(drawing\d+\.xml)$/, 'drawings/_rels/$1.rels')) || '';
    const pos = (blk) => {
      const n = (k) => Number((new RegExp(`<xdr:${k}>(\\d+)<`).exec(blk) || [])[1] || 0);
      const col = n('col') + 1; const row = n('row') + 1;
      let x = 0; for (let k = c0; k < col; k++) x += colPx(k);
      let y = 0; for (let k = r0; k < row; k++) y += rowPx(k);
      return { x: x + n('colOff') / 9525, y: y + n('rowOff') / 9525 };
    };
    for (const an of all(dXml, /<xdr:(?:twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/xdr:(?:twoCellAnchor|oneCellAnchor)>/g)) {
      const emb = attr((/<a:blip\b[^>]*>/.exec(an) || [''])[0], 'r:embed');
      const t = emb && relTarget(dRels, emb);
      if (!t) continue;
      const media = entries.find((e) => e.name === `xl/${t.replace(/^\.\.\//, '')}`);
      if (!media) continue;
      const from = pos((/<xdr:from>[\s\S]*?<\/xdr:from>/.exec(an) || [''])[0]);
      let w; let h;
      const to = /<xdr:to>[\s\S]*?<\/xdr:to>/.exec(an);
      if (to) { const p2 = pos(to[0]); w = p2.x - from.x; h = p2.y - from.y; } else {
        const ext = (/<xdr:ext\b[^>]*>/.exec(an) || [''])[0]; w = Number(attr(ext, 'cx')) / 9525; h = Number(attr(ext, 'cy')) / 9525;
      }
      const ext = (t.split('.').pop() || 'png').toLowerCase();
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'bmp' ? 'image/bmp' : 'image/png';
      if (w > 0 && h > 0) pics.push(`<img alt="" src="data:${mime};base64,${media.data.toString('base64')}" style="position:absolute;left:${from.x.toFixed(1)}px;top:${from.y.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px">`);
    }
  }
  void colLeft; void rowTop;
  return { html: `<div class="xl-page" style="position:relative;width:${width}px;height:${height}px;background:#fff">${out.join('')}${pics.join('')}</div>`, width, height };
}

module.exports = { sheetHtml };
