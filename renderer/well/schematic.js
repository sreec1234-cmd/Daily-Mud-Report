'use strict';
/* global Units, BHA, esc, uu, ul */
// BHA / drill string schematic: a vertical SVG drawing of the string in its real order (bit at the bottom),
// with name, OD / ID, length, top and bottom depth and tool joint sizes beside each component,
// a depth reference and scale, click-to-select, and PNG / PDF export.
//
// Views:
//  full       whole string; heights grow with length on a log scale so short tools stay visible
//  bha        components below the drill pipe only, same scale
//  component  one equal block per component, full details beside it
//  depth      true vertical depth scale with the casing shoes and open hole drawn
//  dimension  true diameters (widths to scale), OD / ID / tool joint dimension lines
//  technical  2D technical drawing: line work, hatched walls, centre line, dimension lines, title block

const SCHEMATIC_VIEWS = [
  ['full', 'Full drill string'], ['bha', 'BHA only'], ['component', 'Component-wise detail'],
  ['depth', 'Depth-wise'], ['dimension', 'Dimension-wise'], ['technical', '2D technical drawing'],
];
const TYPE_COLORS = {
  Bit: '#b8860b', 'Under-reamer': '#8d6e63', RSS: '#5e35b1', Motor: '#3949ab', MWD: '#00897b', LWD: '#00acc1', Stabilizer: '#6d4c41',
  Jar: '#c62828', Accelerator: '#ad1457', 'Shock sub': '#8e24aa', 'Float sub': '#78909c', Crossover: '#90a4ae', 'Non-mag drill collar': '#7cb342',
  'Pony drill collar': '#558b2f', 'Drill collar': '#2e7d32', HWDP: '#455a64', 'Drill pipe': '#607d8b', Sub: '#9e9e9e', Whipstock: '#6a1b9a', Mill: '#ef6c00', 'UBHO sub': '#26a69a', Other: '#bdbdbd',
};

function fmtQ(v, q, d) {
  if (v === null || v === undefined || v === '') return '–';
  const u = uu(q);
  const x = Units.fromCanonical(Number(v), q, u);
  // Diameters in inches read best as fractions to 1/16".
  if (q === 'length' && u === 'in') {
    const w = Math.floor(x + 1e-9); const f = Math.round((x - w) * 16);
    if (f === 16) return `${w + 1}"`;
    if (!f) return `${w}"`;
    let n = f; let dd = 16; while (n % 2 === 0) { n /= 2; dd /= 2; }
    return `${w ? `${w}-` : ''}${n}/${dd}"`;
  }
  return `${x.toLocaleString('en-US', { maximumFractionDigits: d ?? 2 })} ${Units.label(u)}`;
}

// rows: bottom-up components with total_length_m, top_md_m, bottom_md_m (BHA.stringDepths). Returns { svg, height, width, items }.
function bhaSchematicSvg(string, { view = 'full', title = '', holeSizeMm = null, casing = [], selected = null, bitDepthM = null } = {}) {
  let rows = string.rows.map((r, i) => ({ ...r, i }));
  if (view === 'bha') { const dp = rows.findIndex((r) => r.component_type === 'Drill pipe'); if (dp >= 0) rows = rows.slice(0, dp); }
  const tech = view === 'technical';
  const W = 1000; const top = 70; const left = 120; const colW = 230; const cx = left + colW / 2;
  const maxOd = Math.max(...rows.map((r) => Math.max(Number(r.od_mm) || 0, Number(r.tj_od_mm) || 0)), Number(holeSizeMm) || 0, 1);
  const widthScale = (view === 'dimension' || tech ? 200 : 170) / maxOd;
  const minW = 16;
  const wOf = (mm) => Math.max(minW, (Number(mm) || 0) * widthScale);
  // Height of each component (top of drawing = top of string, so draw from the last row down to the bit).
  const ordered = [...rows].reverse();
  const totalLen = ordered.reduce((a, r) => a + (r.total_length_m || 0), 0) || 1;
  const depthPx = Math.min(1600, Math.max(700, ordered.length * 40));
  const hOf = (r) => {
    const L = r.total_length_m || 0;
    if (view === 'depth') return Math.max(1, (L / totalLen) * depthPx);
    if (view === 'component') return 64;
    if (view === 'dimension') return 56;
    return 26 + 24 * Math.log10(1 + L);
  };
  let y = top;
  const items = ordered.map((r) => { const h = hOf(r); const it = { r, y, h }; y += h; return it; });
  const drawBottom = y;
  // Labels: one line block per component, laid out down the right column and joined by a leader line.
  const labelX = left + colW + 60;
  const lineH = view === 'component' ? 64 : 40;
  let ly = top;
  for (const it of items) {
    const mid = it.y + it.h / 2;
    it.ly = Math.max(ly, Math.min(mid - lineH / 2, drawBottom));
    ly = it.ly + lineH;
  }
  const H = Math.max(drawBottom, ly) + (tech ? 150 : 60);
  const parts = [];
  const ink = tech ? '#111' : '#263238';
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`);
  if (tech) parts.push(`<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#111" stroke-width="0.8"/></pattern></defs>`);
  parts.push(`<text x="20" y="30" font-size="16" font-weight="700" fill="${ink}">${esc(title || 'Drill string schematic')}</text>`);
  const totalShown = rows.reduce((a, r) => a + (r.total_length_m || 0), 0);
  parts.push(`<text x="20" y="50" font-size="11.5" fill="#546e7a">${esc(SCHEMATIC_VIEWS.find((v) => v[0] === view)[1])} · ${rows.length} components · ${view === 'bha' ? 'BHA' : 'string'} length ${esc(fmtQ(totalShown, 'depth', 1))}${bitDepthM !== null && bitDepthM !== undefined ? ` · bit depth ${esc(fmtQ(bitDepthM, 'depth', 1))}` : ''}${view === 'depth' ? ' · vertical scale true to depth' : view === 'dimension' || tech ? ' · diameters to scale' : ' · heights not to scale'}</text>`);

  // Depth reference: a ruler on the left. True-scale ticks in depth view, component boundary depths otherwise.
  parts.push(`<line x1="${left - 40}" y1="${top}" x2="${left - 40}" y2="${drawBottom}" stroke="#90a4ae"/>`);
  const topDepth = items.length ? items[0].r.top_md_m : null;
  if (view === 'depth' && topDepth !== null && totalLen > 0) {
    const pxPerM = depthPx / totalLen;
    const dispTotal = Units.fromCanonical(totalLen, 'depth', uu('depth'));
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const step = steps.find((s) => dispTotal / s <= 12) || 10000;
    const startDisp = Math.ceil(Units.fromCanonical(topDepth, 'depth', uu('depth')) / step) * step;
    for (let d = startDisp; Units.toCanonical(d, 'depth', uu('depth')) <= topDepth + totalLen + 1e-6; d += step) {
      const yy = top + (Units.toCanonical(d, 'depth', uu('depth')) - topDepth) * pxPerM;
      parts.push(`<line x1="${left - 46}" y1="${yy}" x2="${left - 34}" y2="${yy}" stroke="#607d8b"/><text x="${left - 50}" y="${yy + 4}" font-size="10" text-anchor="end" fill="#455a64">${d.toLocaleString('en-US')}</text>`);
    }
    parts.push(`<text x="${left - 40}" y="${top - 8}" font-size="10" text-anchor="middle" fill="#455a64">MD (${esc(ul('depth'))})</text>`);
    // Scale bar.
    const barM = Units.toCanonical(step, 'depth', uu('depth'));
    parts.push(`<rect x="20" y="${drawBottom + 16}" width="8" height="${barM * pxPerM}" fill="#90a4ae"/><text x="32" y="${drawBottom + 26}" font-size="10" fill="#455a64">${step.toLocaleString('en-US')} ${esc(ul('depth'))}</text>`);
    // Hole and casing: open hole walls and casing strings to their shoes, at the same scale.
    if (holeSizeMm) {
      const hw = wOf(holeSizeMm) / 2;
      parts.push(`<rect x="${cx - hw - 3}" y="${top}" width="${hw * 2 + 6}" height="${drawBottom - top}" fill="#efe6d8" stroke="#bcaaa4" stroke-dasharray="4 3"/>`);
    }
    for (const c of casing || []) {
      if (c.shoe_md_m === null || c.shoe_md_m === undefined || !c.od_mm) continue;
      const y1 = top + Math.max(0, ((c.top_md_m || 0) - topDepth) * pxPerM);
      const y2 = top + Math.max(0, (c.shoe_md_m - topDepth) * pxPerM);
      if (y2 <= top) continue;
      const cw = wOf(c.od_mm) / 2;
      parts.push(`<line x1="${cx - cw}" y1="${y1}" x2="${cx - cw}" y2="${y2}" stroke="#37474f" stroke-width="3"/><line x1="${cx + cw}" y1="${y1}" x2="${cx + cw}" y2="${y2}" stroke="#37474f" stroke-width="3"/>`);
      parts.push(`<path d="M${cx - cw - 7} ${y2} L${cx - cw} ${y2 - 7} L${cx - cw} ${y2} Z M${cx + cw + 7} ${y2} L${cx + cw} ${y2 - 7} L${cx + cw} ${y2} Z" fill="#37474f"/>`);
      parts.push(`<text x="${cx + cw + 10}" y="${y2 + 4}" font-size="10" text-anchor="start" fill="#37474f" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(c.description || '')} shoe ${esc(fmtQ(c.shoe_md_m, 'depth', 0))}</text>`);
    }
  }
  if (tech) parts.push(`<line x1="${cx}" y1="${top - 14}" x2="${cx}" y2="${drawBottom + 14}" stroke="#111" stroke-width="0.7" stroke-dasharray="14 4 3 4"/>`);

  for (const it of items) {
    const { r, y: y0, h } = it;
    const sel = selected === r.i;
    const od = wOf(r.od_mm); const idw = r.id_mm ? Math.min(od - 4, (Number(r.id_mm) || 0) * widthScale) : 0;
    const color = tech ? '#fff' : (TYPE_COLORS[r.component_type] || TYPE_COLORS.Other);
    const fill = tech ? 'url(#hatch)' : color;
    const g = [];
    const x0 = cx - od / 2;
    const t = r.component_type;
    if (t === 'Bit') {
      const bw = od; const neck = Math.max(minW, od * 0.55);
      g.push(`<path d="M${cx - neck / 2} ${y0} L${cx + neck / 2} ${y0} L${cx + neck / 2} ${y0 + h * 0.3} L${cx + bw / 2} ${y0 + h * 0.45} L${cx + bw / 2} ${y0 + h * 0.75} L${cx + bw * 0.25} ${y0 + h} L${cx - bw * 0.25} ${y0 + h} L${cx - bw / 2} ${y0 + h * 0.75} L${cx - bw / 2} ${y0 + h * 0.45} L${cx - neck / 2} ${y0 + h * 0.3} Z" fill="${fill}" stroke="${ink}" stroke-width="1"/>`);
      if (!tech) for (let k = -2; k <= 2; k++) g.push(`<circle cx="${cx + k * bw / 6}" cy="${y0 + h * 0.86}" r="${Math.max(1.5, Math.min(4, h / 12))}" fill="#4e342e"/>`);
    } else if (t === 'Whipstock') {
      // The ramp: full OD at the bottom, tapering to the face at the top.
      g.push(`<path d="M${x0} ${y0 + h} L${x0 + od} ${y0 + h} L${x0 + od} ${y0} L${x0 + od * 0.75} ${y0} Z" fill="${fill}" stroke="${ink}"/>`);
      g.push(`<rect x="${x0}" y="${y0 + h * 0.8}" width="${od}" height="${h * 0.2}" fill="${tech ? '#fff' : '#4a148c'}" stroke="${ink}"/>`);
    } else if (t === 'Mill') {
      g.push(`<rect x="${x0}" y="${y0}" width="${od}" height="${h}" fill="${fill}" stroke="${ink}"/>`);
      const tH = Math.min(6, h / 4); const n = 6;
      g.push(`<path d="${Array.from({ length: n }, (_, k) => `M${x0 + (k * od) / n} ${y0 + h} L${x0 + ((k + 0.5) * od) / n} ${y0 + h - tH} L${x0 + ((k + 1) * od) / n} ${y0 + h}`).join(' ')}" fill="none" stroke="${tech ? '#111' : '#3e2723'}" stroke-width="1.2"/>`);
    } else if (t === 'Stabilizer' || t === 'Under-reamer') {
      const body = Math.max(minW, (Number(r.id_mm) ? Number(r.od_mm) * 0.7 : Number(r.od_mm) * 0.7) * widthScale);
      g.push(`<rect x="${cx - body / 2}" y="${y0}" width="${body}" height="${h}" fill="${fill}" stroke="${ink}"/>`);
      g.push(`<path d="M${x0} ${y0 + h * 0.25} L${cx - body / 2} ${y0 + h * 0.1} L${cx - body / 2} ${y0 + h * 0.9} L${x0} ${y0 + h * 0.75} Z M${x0 + od} ${y0 + h * 0.25} L${cx + body / 2} ${y0 + h * 0.1} L${cx + body / 2} ${y0 + h * 0.9} L${x0 + od} ${y0 + h * 0.75} Z" fill="${tech ? '#fff' : '#3e2723'}" stroke="${ink}"/>`);
    } else if (t === 'Drill pipe' || t === 'HWDP') {
      const tj = r.tj_od_mm ? wOf(r.tj_od_mm) : od + 8;
      const tjH = Math.min(8, h / 5);
      g.push(`<rect x="${x0}" y="${y0}" width="${od}" height="${h}" fill="${fill}" stroke="${ink}"/>`);
      g.push(`<rect x="${cx - tj / 2}" y="${y0}" width="${tj}" height="${tjH}" fill="${tech ? '#fff' : '#37474f'}" stroke="${ink}"/><rect x="${cx - tj / 2}" y="${y0 + h - tjH}" width="${tj}" height="${tjH}" fill="${tech ? '#fff' : '#37474f'}" stroke="${ink}"/>`);
      if (t === 'HWDP') g.push(`<rect x="${cx - tj * 0.45}" y="${y0 + h / 2 - tjH / 2}" width="${tj * 0.9}" height="${tjH}" fill="${tech ? '#fff' : '#37474f'}" stroke="${ink}"/>`);
    } else {
      g.push(`<rect x="${x0}" y="${y0}" width="${od}" height="${h}" fill="${fill}" stroke="${ink}"/>`);
      if (t === 'Motor' || t === 'RSS') g.push(`<path d="M${x0} ${y0 + h * 0.6} L${x0 + od} ${y0 + h * 0.5}" stroke="${tech ? '#111' : '#fff'}" stroke-width="1.5"/>`);
      if (t === 'Jar' || t === 'Accelerator') g.push(`<rect x="${x0 - 3}" y="${y0 + h * 0.45}" width="${od + 6}" height="${Math.max(3, h * 0.1)}" fill="${tech ? '#fff' : '#212121'}" stroke="${ink}"/>`);
      if (t === 'MWD' || t === 'LWD') g.push(`<line x1="${x0}" y1="${y0 + h * 0.3}" x2="${x0 + od}" y2="${y0 + h * 0.3}" stroke="${tech ? '#111' : '#e0f2f1'}"/><line x1="${x0}" y1="${y0 + h * 0.7}" x2="${x0 + od}" y2="${y0 + h * 0.7}" stroke="${tech ? '#111' : '#e0f2f1'}"/>`);
    }
    // Bore: the inner diameter as a light band (white in the technical drawing).
    if (idw > 2 && t !== 'Bit' && t !== 'Whipstock') g.push(`<rect x="${cx - idw / 2}" y="${y0}" width="${idw}" height="${h}" fill="${tech ? '#fff' : 'rgba(255,255,255,0.35)'}" stroke="${tech ? '#111' : 'none'}" stroke-width="0.6"/>`);
    if (sel) g.push(`<rect x="${x0 - 6}" y="${y0 - 1}" width="${od + 12}" height="${h + 2}" fill="none" stroke="#ff6f00" stroke-width="2.5"/>`);
    // Dimension lines: OD (and ID) arrows on the drawing.
    if ((view === 'dimension' || tech) && h >= 30) {
      const ya = y0 + h * 0.35;
      g.push(`<line x1="${x0}" y1="${ya}" x2="${x0 + od}" y2="${ya}" stroke="${tech ? '#111' : '#000'}" stroke-width="0.8" marker-start="url(#arr)" marker-end="url(#arr)"/>`);
      g.push(`<text x="${cx}" y="${ya - 3}" font-size="9.5" text-anchor="middle" fill="#000">OD ${esc(fmtQ(r.od_mm, 'length'))}</text>`);
      if (idw > 2) { const yb = y0 + h * 0.75; g.push(`<line x1="${cx - idw / 2}" y1="${yb}" x2="${cx + idw / 2}" y2="${yb}" stroke="#000" stroke-width="0.8" marker-start="url(#arr)" marker-end="url(#arr)"/><text x="${cx}" y="${yb - 3}" font-size="9" text-anchor="middle" fill="#000">ID ${esc(fmtQ(r.id_mm, 'length'))}</text>`); }
    }
    // Leader and label.
    const mid = y0 + h / 2;
    const lx = labelX; const lyy = it.ly;
    g.push(`<path d="M${x0 + od + 4} ${mid} L${left + colW + 20} ${mid} L${lx - 6} ${lyy + 12}" fill="none" stroke="#b0bec5"/>`);
    const no = r.i + 1;
    const lines = [];
    lines.push(`<tspan font-weight="700">${no}. ${esc(r.description || r.component_type)}</tspan>${r.serial_no ? ` <tspan fill="#78909c">SN ${esc(r.serial_no)}</tspan>` : ''}`);
    const dims = `OD ${fmtQ(r.od_mm, 'length')}${r.id_mm ? ` · ID ${fmtQ(r.id_mm, 'length')}` : ''}${r.tj_od_mm ? ` · TJ ${fmtQ(r.tj_od_mm, 'length')}${r.tj_id_mm ? ` × ${fmtQ(r.tj_id_mm, 'length')}` : ''}` : ''} · L ${fmtQ(r.total_length_m, 'depth', 2)}`;
    const depths = `${fmtQ(r.top_md_m, 'depth', 1)} to ${fmtQ(r.bottom_md_m, 'depth', 1)}${r.fill_to_surface ? ' (to surface)' : ''}`;
    g.push(`<text x="${lx}" y="${lyy + 12}" font-size="11.5" fill="${ink}">${lines[0]}</text>`);
    g.push(`<text x="${lx}" y="${lyy + 26}" font-size="10.5" fill="#455a64">${esc(dims)}</text>`);
    if (view === 'component') {
      g.push(`<text x="${lx}" y="${lyy + 40}" font-size="10.5" fill="#455a64">${esc(r.component_type)} · ${esc(depths)}${r.weight_kgm ? ` · ${esc(fmtQ(r.weight_kgm, 'linear_weight', 1))}` : ''}</text>`);
      if (r.connection || r.notes) g.push(`<text x="${lx}" y="${lyy + 54}" font-size="10" fill="#78909c">${esc([r.connection, r.notes].filter(Boolean).join(' · '))}</text>`);
    } else g.push(`<text x="${lx}" y="${lyy + 38}" font-size="10" fill="#78909c">${esc(depths)}</text>`);
    // Depth at the bottom of each component on the ruler (non-true-scale views).
    if (view !== 'depth') g.push(`<line x1="${left - 44}" y1="${y0 + h}" x2="${left - 36}" y2="${y0 + h}" stroke="#90a4ae"/><text x="${left - 48}" y="${y0 + h + 3}" font-size="9" text-anchor="end" fill="#607d8b">${r.bottom_md_m !== null && r.bottom_md_m !== undefined ? esc(Units.fromCanonical(r.bottom_md_m, 'depth', uu('depth')).toLocaleString('en-US', { maximumFractionDigits: 1 })) : ''}</text>`);
    parts.push(`<g class="comp" data-i="${r.i}" style="cursor:pointer">${g.join('')}<rect x="${x0 - 8}" y="${y0}" width="${W - x0}" height="${h}" fill="transparent"/></g>`);
  }
  if (view !== 'depth') parts.push(`<text x="${left - 40}" y="${top - 8}" font-size="10" text-anchor="middle" fill="#455a64">MD (${esc(ul('depth'))})</text>`);
  parts.push(`<text x="${cx}" y="${drawBottom + 22}" font-size="11" text-anchor="middle" fill="${ink}">Bit at ${esc(fmtQ(rows.length ? rows[0].bottom_md_m : null, 'depth', 1))}</text>`);
  if (tech) {
    const by = H - 120;
    parts.push(`<rect x="${W - 380}" y="${by}" width="360" height="100" fill="none" stroke="#111"/><line x1="${W - 380}" y1="${by + 30}" x2="${W - 20}" y2="${by + 30}" stroke="#111"/><line x1="${W - 380}" y1="${by + 65}" x2="${W - 20}" y2="${by + 65}" stroke="#111"/>`);
    parts.push(`<text x="${W - 370}" y="${by + 20}" font-size="13" font-weight="700">${esc(title || 'Drill string')}</text>`);
    parts.push(`<text x="${W - 370}" y="${by + 52}" font-size="10.5">String length ${esc(fmtQ(totalShown, 'depth', 2))} · ${rows.length} components · diameters to scale, lengths not to scale</text>`);
    parts.push(`<text x="${W - 370}" y="${by + 86}" font-size="10.5">Units: depth ${esc(ul('depth'))}, diameter ${esc(ul('length'))} · drawn ${esc(new Date().toISOString().slice(0, 10))}</text>`);
  }
  const defs = '<defs><marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#000"/></marker></defs>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif">${defs}${parts.join('')}</svg>`;
  return { svg, width: W, height: H };
}

// SVG → canvas (scale 2 for print quality).
function svgToCanvas(svg, width, height, scale = 2) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = width * scale; c.height = height * scale;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => reject(new Error('The drawing could not be rendered for export.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function exportSchematicPng(sch, name) {
  const c = await svgToCanvas(sch.svg, sch.width, sch.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  saveBlob(blob, `${name}.png`);
}
// A one-page PDF holding the drawing as a JPEG image, fitted to an A4 (or taller, A3) portrait page.
async function exportSchematicPdf(sch, name) {
  const c = await svgToCanvas(sch.svg, sch.width, sch.height);
  const b64 = c.toDataURL('image/jpeg', 0.92).split(',')[1];
  const jpg = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const tall = sch.height / sch.width > 1.6;
  const [pw, ph] = sch.landscape ? [842, 595] : tall ? [842, 1191] : [595, 842]; const margin = 28;
  const s = Math.min((pw - 2 * margin) / sch.width, (ph - 2 * margin) / sch.height);
  const iw = sch.width * s; const ih = sch.height * s;
  const content = `q ${iw.toFixed(2)} 0 0 ${ih.toFixed(2)} ${((pw - iw) / 2).toFixed(2)} ${(ph - margin - ih).toFixed(2)} cm /Im1 Do Q`;
  const enc = new TextEncoder();
  const chunks = []; const offsets = []; let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); push('\nendstream'); });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  saveBlob(new Blob(chunks, { type: 'application/pdf' }), `${name}.pdf`);
}

window.SCHEMATIC_VIEWS = SCHEMATIC_VIEWS;
window.bhaSchematicSvg = bhaSchematicSvg;
window.exportSchematicPng = exportSchematicPng;
window.exportSchematicPdf = exportSchematicPdf;
window.fmtQ = fmtQ;
window.TYPE_COLORS = TYPE_COLORS;
