'use strict';
/* global esc, blank, Units, uu, ul, dv */
// Dependency-free SVG drawings: XY plots, formation column, drilling programme schematic.

const isN = (v) => !blank(v) && Number.isFinite(Number(v));
function niceTicks(min, max, count = 5) {
  if (!(max > min)) { max = min + 1; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) || raw;
  const start = Math.floor(min / step) * step;
  const out = [];
  for (let v = start; v <= max + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
  return out;
}
const tickLabel = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Math.round(v * 100) / 100));

// series: [{ name, color, dash, pts: [[x, y], ...] }]. invertY draws depth downwards. equal keeps 1:1 scale (plan view).
function xyPlot({ title, xLabel, yLabel, series, invertY = false, equal = false, height = 320, note = "" }) {
  const W = 380; const H = height; const L = 58; const R = 14; const T = 14; const B = 38;
  const pts = series.flatMap((s) => s.pts).filter((p) => isN(p[0]) && isN(p[1]));
  const legend = series.length > 1 ? `<span class="legend">${series.map((s) => `<i style="background:${s.color}"></i>${esc(s.name)}`).join('')}</span>` : '';
  const head = `<div class="chart-head"><b>${esc(title)}</b>${legend}</div>`;
  if (pts.length < 1) return `<div class="panel chart">${head}<div class="empty">No data</div></div>`;
  let [x0, x1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  let [y0, y1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  if (x0 === x1) { x0 -= 1; x1 += 1; }
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  if (equal) {
    const pw = W - L - R; const ph = H - T - B;
    const sc = Math.max((x1 - x0) / pw, (y1 - y0) / ph);
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
    x0 = cx - (sc * pw) / 2; x1 = cx + (sc * pw) / 2; y0 = cy - (sc * ph) / 2; y1 = cy + (sc * ph) / 2;
  }
  const xt = niceTicks(x0, x1); const yt = niceTicks(y0, y1);
  if (!equal) { x0 = Math.min(x0, xt[0]); x1 = Math.max(x1, xt[xt.length - 1]); y0 = Math.min(y0, yt[0]); y1 = Math.max(y1, yt[yt.length - 1]); }
  const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => (invertY ? T + ((v - y0) / (y1 - y0)) * (H - T - B) : H - B - ((v - y0) / (y1 - y0)) * (H - T - B));
  const grid = [
    ...xt.filter((v) => v >= x0 - 1e-9 && v <= x1 + 1e-9).map((v) => `<line class="gl" x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}"/><text x="${X(v)}" y="${H - B + 13}" text-anchor="middle">${tickLabel(v)}</text>`),
    ...yt.filter((v) => v >= y0 - 1e-9 && v <= y1 + 1e-9).map((v) => `<line class="gl" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 5}" y="${Y(v) + 3}" text-anchor="end">${tickLabel(v)}</text>`),
  ].join('');
  const lines = series.map((s, i) => {
    const p = s.pts.filter((q) => isN(q[0]) && isN(q[1]));
    if (!p.length) return '';
    const d = p.map((q, j) => `${j ? 'L' : 'M'}${X(q[0]).toFixed(1)},${Y(q[1]).toFixed(1)}`).join(' ');
    const dots = p.length <= 400 ? p.map((q) => `<circle cx="${X(q[0]).toFixed(1)}" cy="${Y(q[1]).toFixed(1)}" r="${s.dash ? 0 : 2}" fill="${s.color}"/>`).join('') : '';
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${i === 0 ? 2 : 1.5}" ${s.dash ? 'stroke-dasharray="5 4"' : ''}/>${dots}`;
  }).join('');
  return `<div class="panel chart">${head}<svg class="viz" viewBox="0 0 ${W} ${H}" style="height:auto;aspect-ratio:${W}/${H}">${grid}
    <line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="currentColor" opacity=".3"/>
    <line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="currentColor" opacity=".3"/>${lines}
    <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="muted">${esc(xLabel)}</text>
    <text transform="translate(13 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle" class="muted">${esc(yLabel)}</text></svg>
    ${note ? `<div class="hint">${note}</div>` : ''}</div>`;
}

// ---------- lithology patterns ----------
const PATTERNS = {
  dots: '<circle cx="3" cy="3" r="1"/><circle cx="9" cy="9" r="1"/>',
  dash: '<path d="M1 4h6M7 10h5"/>',
  dotdash: '<path d="M1 4h5"/><circle cx="10" cy="10" r="1"/>',
  brick: '<path d="M0 0h12M0 6h12M6 0v6M0 6v6M12 6v6" />',
  'brick-slant': '<path d="M0 0h12M0 6h12M4 0l2 6M0 6l2 6M10 6l2 6"/>',
  'brick-dash': '<path d="M0 0h12M0 6h12M6 0v6M0 6v6M2 9h3M8 3h3"/>',
  hatch: '<path d="M0 12L12 0M-3 3L3 -3M9 15L15 9"/>',
  cross: '<path d="M0 12L12 0M0 0L12 12"/>',
  circles: '<circle cx="4" cy="4" r="2.4"/><circle cx="10" cy="10" r="1.6"/>',
  v: '<path d="M1 2l2 4 2-4M7 8l2 4 2-4"/>',
  solid: '',
};
function patternDefs(prefix = 'lp') {
  return `<defs>${Object.entries(PATTERNS).map(([k, body]) => `<pattern id="${prefix}-${k}" width="12" height="12" patternUnits="userSpaceOnUse"><g fill="none" stroke="#000" stroke-opacity=".45" stroke-width=".8">${body.replace(/<circle /g, '<circle fill="#000" fill-opacity=".4" ')}</g></pattern>`).join('')}</defs>`;
}
const lithFill = (color, pattern, prefix = 'lp') => `fill="${esc(color || '#cccccc')}"/>${pattern && pattern !== 'solid' && PATTERNS[pattern] !== undefined ? `<rect fill="url(#${prefix}-${pattern})"` : '<rect fill="none"'}`;

// Formation column: rows [{ name, top_md_m, base_md_m, color, pattern, lithology_text }]
function formationColumn(rows, { height = 560, maxDepth = null } = {}) {
  const list = rows.filter((r) => isN(r.top_md_m));
  if (!list.length) return '<div class="empty">No formations to draw.</div>';
  const W = 420; const H = height; const T = 12; const B = 12; const L = 62; const colW = 110;
  const top = 0;
  const bottom = Math.max(maxDepth || 0, ...list.map((r) => Number(isN(r.base_md_m) ? r.base_md_m : r.top_md_m)));
  const u = uu('depth');
  const Y = (m) => T + ((m - top) / Math.max(1, bottom - top)) * (H - T - B);
  const ticks = niceTicks(Units.fromCanonical(top, 'depth', u), Units.fromCanonical(bottom, 'depth', u), 8);
  const axis = ticks.map((t) => { const y = Y(Units.toCanonical(t, 'depth', u)); return y > H - B + 1 ? '' : `<line class="gl" x1="${L - 4}" x2="${L + colW}" y1="${y}" y2="${y}"/><text x="${L - 7}" y="${y + 3}" text-anchor="end" class="muted">${tickLabel(t)}</text>`; }).join('');
  const blocks = list.map((r) => {
    const base = isN(r.base_md_m) ? Number(r.base_md_m) : Number(r.top_md_m);
    const y0 = Y(Number(r.top_md_m)); const h = Math.max(1, Y(base) - y0);
    const label = h >= 11 ? `<text x="${L + colW + 8}" y="${y0 + Math.min(h / 2, 14) + 4}">${esc(r.name)}<tspan class="muted"> · ${esc(r.lithology_text || '')} · ${dv(r.top_md_m, 'depth', 0)}–${isN(r.base_md_m) ? dv(r.base_md_m, 'depth', 0) : '?'}</tspan></text>` : '';
    return `<g><title>${esc(r.name)}: ${dv(r.top_md_m, 'depth')} to ${dv(r.base_md_m, 'depth')} ${esc(ul('depth'))} ${esc(r.lithology_text || '')}</title>
      <rect x="${L}" y="${y0}" width="${colW}" height="${h}" ${lithFill(r.color, r.pattern)} x="${L}" y="${y0}" width="${colW}" height="${h}"/>
      <rect x="${L}" y="${y0}" width="${colW}" height="${h}" fill="none" stroke="#0007" stroke-width=".6"/>${label}</g>`;
  }).join('');
  return `<svg class="viz" viewBox="0 0 ${W} ${H}" style="height:${H}px;max-width:${W}px">${patternDefs()}${axis}${blocks}
    <text transform="translate(12 ${H / 2}) rotate(-90)" text-anchor="middle" class="muted">MD (${esc(ul('depth'))})</text></svg>`;
}

function lithLegend(liths) {
  return `<svg width="0" height="0" style="position:absolute">${patternDefs('lg')}</svg><div class="lith-legend">${liths.map((l) => `<span><svg width="18" height="12" style="vertical-align:-2px;margin-right:4px"><rect width="18" height="12" ${lithFill(l.color, l.pattern, 'lg')} width="18" height="12"/></svg>${esc(l.name)}</span>`).join('')}</div>`;
}

// Drilling programme schematic: hole sections, casing shoes, mud systems and a formation strip.
function programmeSchematic(data) {
  if (!data || !data.sections.length) return '<div class="empty">Import or enter the drilling programme to see the schematic.</div>';
  const secs = data.sections.filter((s) => isN(s.start_md_m) && isN(s.td_md_m));
  const fm = data.formations || [];
  const bottom = Math.max(...secs.map((s) => Number(s.td_md_m)), data.planned_td_m || 0, ...fm.map((f) => Number(f.base_md_m) || 0));
  const W = 760; const H = 600; const T = 16; const B = 16; const AX = 60; const FX = 74; const FW = 46; const CX = 250; const maxHalf = 80;
  const Y = (m) => T + (m / Math.max(1, bottom)) * (H - T - B);
  const maxHole = Math.max(...secs.map((s) => Number(s.hole_size_mm) || 0), 1);
  const half = (mm) => Math.max(6, (Number(mm) / maxHole) * maxHalf);
  const u = uu('depth');
  const ticks = niceTicks(0, Units.fromCanonical(bottom, 'depth', u), 8);
  const axis = ticks.map((t) => { const y = Y(Units.toCanonical(t, 'depth', u)); return y > H - B + 1 ? '' : `<line class="gl" x1="${AX}" x2="${W - 10}" y1="${y}" y2="${y}"/><text x="${AX - 6}" y="${y + 3}" text-anchor="end" class="muted">${tickLabel(t)}</text>`; }).join('');
  const strip = fm.filter((f) => isN(f.top_md_m)).map((f) => {
    const y0 = Y(Number(f.top_md_m)); const h = Math.max(1, Y(Number(isN(f.base_md_m) ? f.base_md_m : f.top_md_m)) - y0);
    return `<g><title>${esc(f.name)} (${esc(f.lithology || '')})</title><rect x="${FX}" y="${y0}" width="${FW}" height="${h}" ${lithFill(f.color, f.pattern, 'sp')} x="${FX}" y="${y0}" width="${FW}" height="${h}"/><rect x="${FX}" y="${y0}" width="${FW}" height="${h}" fill="none" stroke="#0006" stroke-width=".5"/></g>`;
  }).join('');
  const mudColor = (s) => (/obm|oil|synthetic|sbm/i.test(s || '') ? '#c9a227' : /brine|completion/i.test(s || '') ? '#7aa7ff' : '#58b39a');
  const holes = secs.map((s) => {
    const y0 = Y(Number(s.start_md_m)); const y1 = Y(Number(s.td_md_m)); const hw = half(s.hole_size_mm);
    return `<rect x="${CX - hw}" y="${y0}" width="${hw * 2}" height="${Math.max(1, y1 - y0)}" fill="${mudColor(s.mud_system)}" fill-opacity=".28" stroke="${mudColor(s.mud_system)}" stroke-opacity=".7"/>`;
  }).join('');
  const casings = secs.filter((s) => isN(s.casing_size_mm)).map((s) => {
    const y1 = Y(Number(s.td_md_m)); const cw = half(s.casing_size_mm);
    return `<path d="M${CX - cw} ${T} V${y1} M${CX + cw} ${T} V${y1}" stroke="currentColor" stroke-width="2.4" opacity=".75"/>
      <path d="M${CX - cw} ${y1} l-7 0 l7 -9 z M${CX + cw} ${y1} l7 0 l-7 -9 z" fill="currentColor" opacity=".8"/>`;
  }).join('');
  const labels = secs.map((s) => {
    const y0 = Y(Number(s.start_md_m)); const y1 = Y(Number(s.td_md_m)); const ym = Math.max(y0 + 14, (y0 + y1) / 2 - 8);
    return `<line x1="${CX + maxHalf + 14}" x2="${CX + maxHalf + 28}" y1="${y1}" y2="${y1}" stroke="currentColor" opacity=".4"/>
      <text x="${CX + maxHalf + 34}" y="${ym}" font-weight="600">${esc(s.hole_section)}</text>
      <text x="${CX + maxHalf + 34}" y="${ym + 14}" class="muted">${isN(s.hole_size_mm) ? `Hole ${dv(s.hole_size_mm, 'hole_size', 3)} ${esc(ul('hole_size'))}` : ''}${isN(s.casing_size_mm) ? ` · Casing ${dv(s.casing_size_mm, 'hole_size', 3)}` : ''}</text>
      <text x="${CX + maxHalf + 34}" y="${ym + 28}" class="muted">${esc(s.mud_system || '')}${isN(s.mud_weight_kgm3) ? ` · ${dv(s.mud_weight_kgm3, 'mud_weight')} ${esc(ul('mud_weight'))}` : ''} · TD ${dv(s.td_md_m, 'depth', 0)} ${esc(ul('depth'))}</text>`;
  }).join('');
  const td = data.planned_td_m ? `<line x1="${AX}" x2="${W - 10}" y1="${Y(data.planned_td_m)}" y2="${Y(data.planned_td_m)}" stroke="var(--danger)" stroke-dasharray="6 4"/><text x="${W - 12}" y="${Y(data.planned_td_m) - 4}" text-anchor="end" fill="var(--danger)">Planned TD</text>` : '';
  return `<svg class="viz" viewBox="0 0 ${W} ${H}" style="height:${H}px;max-width:${W}px;color:var(--ink)">${patternDefs('sp')}${axis}${strip}${holes}${casings}${labels}${td}
    ${fm.length ? `<text x="${FX + FW / 2}" y="${T - 4}" text-anchor="middle" class="muted">Formations</text>` : ''}
    <text transform="translate(14 ${H / 2}) rotate(-90)" text-anchor="middle" class="muted">MD (${esc(ul('depth'))})</text></svg>
    <div class="lith-legend"><span><i style="background:#58b39a"></i>Water-based</span><span><i style="background:#c9a227"></i>Oil / synthetic-based</span><span><i style="background:#7aa7ff"></i>Brine</span><span>▲ casing shoe</span></div>`;
}
