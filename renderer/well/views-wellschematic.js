'use strict';
/* global $, $$, esc, dv, ul, uu, Units, fmtQ, BHA, TYPE_COLORS, wpFluidColor, exportSchematicPng, exportSchematicPdf, toast */
// Build 96: well profile schematic of 1.0 Well information. One sheet: depth scale, formations, casing strings with their
// cement, open hole, fluids other than mud, and, when chosen, the drill string with the BHA enlarged beside the well.
// Display only: everything comes from 1.0, 2.0, 3.0, 3.1 and 5.0 as typed. The colours of the sheet are written out (not CSS
// variables) so that the PNG / PDF export and a printed page keep them; the panel around it follows the theme.

const WS = {
  ink: '#1f2d3a', muted: '#5f6f7d', faint: '#93a1ad', line: '#d5dde4', soft: '#f5f8fa', steel: '#3b4a57', mud: '#dccfb4', earth: '#ece5d8',
  form: ['#efe6d2', '#e3e8dc', '#eadfd3', '#dfe6ea', '#eee9d9', '#e6dfe6'],
};
const WS_KEY = 'wellSchematicBha';
const wsNum = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const wsCut = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// Lighter (k > 0) or darker (k < 0) shade of a #rrggbb colour.
function wsShade(hex, k) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).map((x) => Math.round(k > 0 ? x + (255 - x) * k : x * (1 + k)));
  return `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
// Largest diameter of a component: a stabilizer or roller reamer kept with its body OD often names the blade size first
// (26" 3-point roller reamer (11" body)).
function wsBladeMm(r) {
  const od = wsNum(r.od_mm) || 0;
  if (!/^(Stabilizer|Under-reamer)$/.test(r.component_type || '')) return od;
  const m = String(r.description || '').match(/^\s*(\d+(?:\.\d+)?)(?:[\s-]+(\d+)\/(\d+))?\s*(?:"|in\b)/);
  const mm = m ? (Number(m[1]) + (m[2] && Number(m[3]) ? Number(m[2]) / Number(m[3]) : 0)) * 25.4 : 0;
  return mm > od ? mm : od;
}
// Labels in one column without overlaps: items { y, h } sorted by y get ly (their top), inside y0..y1 where they fit.
function wsSpread(items, y0, y1) {
  items.sort((a, b) => a.y - b.y);
  let at = y0;
  for (const it of items) { it.ly = Math.max(at, it.y - it.h / 2); at = it.ly + it.h; }
  let lim = y1;
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; if (it.ly + it.h > lim) it.ly = Math.max(y0, lim - it.h); lim = it.ly; }
  return items;
}
// One component between y0 and y1 around cx; s = px per mm of radius × 2 (half width = mm × s).
function wsComponent(r, cx, y0, y1, s, minHalf) {
  const h = y1 - y0; const t = r.component_type; const fill = `url(#wsT${wsTypeIx(t)})`; const ln = wsShade(TYPE_COLORS[t] || TYPE_COLORS.Other, -0.45);
  const od = Math.max(minHalf, (wsNum(r.od_mm) || 0) * s); const f = (x) => x.toFixed(1);
  const box = (half, a, b, extra = '') => `<rect x="${f(cx - half)}" y="${f(a)}" width="${f(half * 2)}" height="${f(Math.max(0.6, b - a))}" fill="${fill}" stroke="${ln}" stroke-width=".7" ${extra}/>`;
  if (t === 'Bit') {
    const n = od * 0.5; const k = h * 0.3;
    return `<path d="M${f(cx - n)} ${f(y0)} L${f(cx + n)} ${f(y0)} L${f(cx + n)} ${f(y0 + k)} L${f(cx + od)} ${f(y0 + k * 1.5)} L${f(cx + od)} ${f(y1 - h * 0.25)} Q${f(cx)} ${f(y1 + h * 0.22)} ${f(cx - od)} ${f(y1 - h * 0.25)} L${f(cx - od)} ${f(y0 + k * 1.5)} L${f(cx - n)} ${f(y0 + k)} Z" fill="${fill}" stroke="${ln}" stroke-width=".8"/>`
      + (h > 18 ? [-0.6, -0.2, 0.2, 0.6].map((q) => `<path d="M${f(cx + q * od)} ${f(y0 + k * 1.6)} L${f(cx + q * od * 0.8)} ${f(y1 - h * 0.1)}" stroke="${ln}" stroke-width="1" opacity=".6"/>`).join('') : '');
  }
  if (t === 'Stabilizer' || t === 'Under-reamer') {
    const b = Math.max(od * 1.18, wsBladeMm(r) * s); const p = h * 0.22; const q = Math.min(p, 5);
    return box(od, y0, y1) + `<path d="M${f(cx - od)} ${f(y0 + p - q)} L${f(cx - b)} ${f(y0 + p + q)} L${f(cx - b)} ${f(y1 - p - q)} L${f(cx - od)} ${f(y1 - p + q)} Z M${f(cx + od)} ${f(y0 + p - q)} L${f(cx + b)} ${f(y0 + p + q)} L${f(cx + b)} ${f(y1 - p - q)} L${f(cx + od)} ${f(y1 - p + q)} Z" fill="${ln}"/>`;
  }
  if (t === 'Drill pipe' || t === 'HWDP') {
    const tj = Math.max(od + 2, (wsNum(r.tj_od_mm) || 0) * s); if (h < 14) return box(od, y0, y1);
    const e = Math.min(5, h / 6);
    return box(od, y0, y1) + box(tj, y0, y0 + e) + box(tj, y1 - e, y1) + (t === 'HWDP' ? box(tj, (y0 + y1 - e) / 2, (y0 + y1 + e) / 2) : '');
  }
  if (t === 'Whipstock') return `<path d="M${f(cx - od)} ${f(y1)} L${f(cx + od)} ${f(y1)} L${f(cx + od)} ${f(y0)} L${f(cx + od * 0.5)} ${f(y0)} Z" fill="${fill}" stroke="${ln}" stroke-width=".8"/>`;
  let g = box(od, y0, y1);
  if (h > 14) {
    if (t === 'Motor' || t === 'RSS') g += `<path d="M${f(cx - od)} ${f(y0 + h * 0.62)} L${f(cx + od)} ${f(y0 + h * 0.5)}" stroke="#fff" stroke-width="1.4" opacity=".8"/>`;
    if (t === 'Jar' || t === 'Accelerator') g += `<rect x="${f(cx - od - 2)}" y="${f(y0 + h * 0.44)}" width="${f(od * 2 + 4)}" height="${f(h * 0.12)}" fill="${ln}"/>`;
    if (t === 'MWD' || t === 'LWD') g += [0.3, 0.7].map((q) => `<line x1="${f(cx - od)}" x2="${f(cx + od)}" y1="${f(y0 + h * q)}" y2="${f(y0 + h * q)}" stroke="#fff" stroke-width="1.2" opacity=".8"/>`).join('');
    if (t === 'Mill') g += `<path d="${[0, 1, 2, 3, 4].map((i) => `M${f(cx - od + (i * od * 2) / 5)} ${f(y1)} l${f(od / 5)} -5 l${f(od / 5)} 5`).join(' ')}" fill="none" stroke="${ln}" stroke-width="1.2"/>`;
  }
  return g;
}
const wsTypeIx = (t) => { const i = Object.keys(TYPE_COLORS).indexOf(t); return i < 0 ? Object.keys(TYPE_COLORS).indexOf('Other') : i; };

// d: { well, sub, md_m, tvd_m, inc_deg, casing (2.0), holeSizes (drilling programme), openhole (3.0), fluids (3.1),
// formations, string (BHA.stringDepths, or null when the string is not drawn), bit_depth_m }.
// Returns { svg, width, height, landscape }, or null when there is no depth to draw to.
function wellSchematicSvg(d) {
  const num = wsNum;
  const casing = (d.casing || []).map((c) => ({ ...c, top: Math.max(0, num(c.top_md_m) ?? 0), shoe: num(c.shoe_md_m), od: num(c.od_mm), id: num(c.id_mm) || (num(c.od_mm) || 0) * 0.93 }))
    .filter((c) => c.shoe !== null && c.od && c.shoe > c.top).sort((a, b) => b.od - a.od);
  const md = num(d.md_m); const maxD = Math.max(md || 0, ...casing.map((c) => c.shoe));
  if (!(maxD > 0)) return null;
  const holeOf = (c) => { const h = (d.holeSizes || []).find((x) => num(x.casing_size_mm) && Math.abs(x.casing_size_mm - c.od) < 1); return num(c.hole_mm) || (h && num(h.hole_size_mm)) || c.od * 1.18; };
  const deepest = casing.reduce((a, c) => Math.max(a, c.shoe), 0);
  const ohD = num((d.openhole || {}).hole_size_mm);
  const live = d.string ? d.string.rows.filter((r) => !r.above_surface && num(r.total_length_m) > 0 && num(r.bottom_md_m) !== null) : [];
  const nBha = d.string ? d.string.bha_count : 0;
  const bha = live.slice(0, nBha);
  const withBha = live.length > 0;
  // The enlarged BHA: from the top of the string shown down to the bit, one row each; a long BHA makes the sheet taller.
  const detail = [...live].reverse();
  const ROW = 36; const y0 = 130; const bodyH = Math.max(600, detail.length * ROW + 34); const y1 = y0 + bodyH;
  const W = withBha ? 1090 : 740; const H = y1 + 80;
  const cx = withBha ? 474 : 500; const earth = 122; const ex = cx - earth; const wideMm = Math.max(ohD || 0, ...casing.map((c) => Math.max(c.od, holeOf(c))), 1);
  const s = 100 / wideMm; const y = (m) => y0 + (Math.max(0, Math.min(maxD, m)) / maxD) * bodyH; const f = (x) => x.toFixed(1);
  const D = (m, q = 0) => `${dv(m, 'depth', q)} ${ul('depth')}`;
  const P = [];
  const rect = (xa, ya, xb, yb, fill, extra = '') => { if (yb - ya > 0.05 && xb - xa > 0.05) P.push(`<rect x="${f(xa)}" y="${f(ya)}" width="${f(xb - xa)}" height="${f(yb - ya)}" fill="${fill}" ${extra}/>`); };
  const band = (mm, a, b, fill, extra) => rect(cx - mm * s, y(a), cx + mm * s, y(b), fill, extra);
  const text = (x, yy, t, o = {}) => P.push(`<text x="${f(x)}" y="${f(yy)}" font-size="${o.s || 11}" fill="${o.c || WS.ink}"${o.b ? ' font-weight="600"' : ''}${o.a ? ` text-anchor="${o.a}"` : ''}>${esc(t)}</text>`);
  const line = (xa, ya, xb, yb, c = WS.line, w = 1, extra = '') => P.push(`<line x1="${f(xa)}" y1="${f(ya)}" x2="${f(xb)}" y2="${f(yb)}" stroke="${c}" stroke-width="${w}" ${extra}/>`);

  // Title block.
  rect(0, 0, W, H, '#ffffff'); rect(0, 0, W, 76, WS.soft); line(0, 76, W, 76); rect(0, 0, 5, 76, WS.steel);
  text(24, 32, wsCut(d.well || 'Well', 28), { s: 18, b: 1 });
  text(24, 53, `Well profile schematic${withBha ? ' with BHA' : ''}`, { s: 12, c: WS.muted }); text(24, 68, wsCut(d.sub, 46), { s: 10.5, c: WS.muted });
  const facts = [['MD', md === null ? '–' : D(md)], ['TVD', num(d.tvd_m) === null ? '–' : D(d.tvd_m)], ['Hole size', ohD ? fmtQ(ohD, 'hole_size') : '–'], ['Last shoe', casing.length ? D(deepest) : '–']];
  if (num(d.inc_deg) !== null) facts.splice(2, 0, ['Inclination', `${dv(d.inc_deg, 'angle', 1)}°`]);
  if (withBha) facts.push(['Bit depth', D(live[0].bottom_md_m)], ['BHA length', D(d.string.bha_length_m, 1)]);
  const fw = withBha ? 100 : 88;
  facts.forEach(([k, v], i) => { const x = W - 20 - (facts.length - i) * fw; line(x, 18, x, 58); text(x + 10, 31, k, { s: 10.5, c: WS.muted }); text(x + 10, 50, v, { s: 14, b: 1 }); });

  // Ground: formations as bands beside the hole and in a strip next to the depth scale.
  const forms = (d.formations || []).map((x) => ({ name: x.name, a: num(x.top_md_m), b: num(x.base_md_m) })).filter((x) => x.a !== null && x.a < maxD)
    .sort((p, q) => p.a - q.a).map((x, i, l) => ({ ...x, b: Math.min(maxD, l[i + 1] ? l[i + 1].a : x.b ?? maxD), col: WS.form[i % WS.form.length] }));
  const base = y1 + 12;
  rect(cx - earth, y0, cx + earth, base, WS.earth);
  if (forms.length) rect(70, y0, 146, y1, WS.soft);
  for (const x of forms) {
    const last = x.b >= maxD - 1e-6;
    rect(cx - earth, y(x.a), cx + earth, last ? base : y(x.b), x.col); rect(70, y(x.a), 146, y(x.b), x.col);
    line(70, y(x.a), 146, y(x.a), '#c3b99f', 0.8); line(cx - earth, y(x.a), cx + earth, y(x.a), '#c3b99f', 0.8, 'stroke-dasharray="4 3"');
    if (y(x.b) - y(x.a) >= 12) text(108, (y(x.a) + y(x.b)) / 2 + 3.5, wsCut(x.name, 13), { s: 9, a: 'middle', c: '#4f4a3c' });
  }
  if (forms.length) { P.push(`<rect x="70" y="${y0}" width="76" height="${f(bodyH)}" fill="none" stroke="${WS.faint}" stroke-width=".8"/>`); text(108, y0 - 10, 'Formation', { s: 10, a: 'middle', c: WS.muted }); }
  // Depth scale, in round numbers of the unit on screen.
  const perM = Units.fromCanonical(1, 'depth', uu('depth')); const top = maxD * perM;
  const raw = top / 10; const p10 = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 2.5, 5, 10].map((k) => k * p10).find((k) => k >= raw - 1e-9);
  text(56, y0 - 10, `MD (${ul('depth')})`, { s: 10, a: 'end', c: WS.muted }); line(64, y0, 64, y1, WS.faint);
  for (let v = 0; v <= top + 1e-6; v += step) { if (v && y1 - y(v / perM) < 13 && top - v > 1e-6) continue; const yy = y(v / perM); line(59, yy, 64, yy, WS.faint); text(56, yy + 3.5, v.toLocaleString('en-US', { maximumFractionDigits: 1 }), { s: 10, a: 'end', c: WS.muted }); }
  if (top % step > 1e-6) { line(56, y1, 64, y1, WS.ink, 1.4); text(54, y1 + 3.5, dv(maxD, 'depth', 0), { s: 10, a: 'end', b: 1 }); }

  // Hole below the deepest shoe.
  if (md && md > deepest) band(ohD || (casing.length ? casing[casing.length - 1].id * 0.95 : wideMm), deepest, md, WS.mud, `stroke="#a8977a" stroke-width="1"`);
  // Casing strings, largest first: what is outside (hole wall or the string outside it), the bore and the two walls.
  const outside = (c, a, b) => {
    const outer = casing.filter((o) => o !== c && o.od > c.od);
    const pts = [...new Set([a, b, ...outer.flatMap((o) => [o.top, o.shoe]).filter((m) => m > a && m < b)])].sort((p, q) => p - q);
    return pts.slice(1).map((e, i) => { const mid = (pts[i] + e) / 2; const ins = outer.filter((o) => o.top <= mid && mid < o.shoe); return { a: pts[i], b: e, mm: ins.length ? Math.min(...ins.map((o) => o.id)) : holeOf(c) }; });
  };
  const tocOf = (c) => (c.cemented ? Math.max(c.top, num(c.toc_md_m) ?? c.top) : null);
  for (const c of casing) {
    const toc = tocOf(c);
    for (const o of outside(c, c.top, c.shoe)) band(o.mm, o.a, o.b, WS.mud);
    if (toc !== null && toc < c.shoe) for (const o of outside(c, toc, c.shoe)) band(o.mm, o.a, o.b, 'url(#wsCem)');
    band(c.id, c.top, c.shoe, WS.mud);
    const xo = c.od * s; const xi = Math.min(c.id * s, xo - 3);
    for (const k of [-1, 1]) {
      const [p, q] = k < 0 ? [cx - xo, cx - xi] : [cx + xi, cx + xo];
      rect(p, y(c.top), q, y(c.shoe), 'url(#wsSteel)');
      P.push(`<path d="M${f(cx + k * (xo + 8))} ${f(y(c.shoe))} L${f(cx + k * xo)} ${f(y(c.shoe) - 11)} L${f(cx + k * xo)} ${f(y(c.shoe))} Z" fill="${WS.ink}"/>`);
      if (c.top > 0) rect(k < 0 ? p - 3 : q, y(c.top), k < 0 ? p : q + 3, y(c.top) + 6, WS.ink);
    }
  }
  // Fluids other than mud (3.1), in the bore at their depth.
  const boreAt = (m) => { const ins = casing.filter((c) => c.top <= m && m < c.shoe); return ins.length ? Math.min(...ins.map((c) => c.id)) : ohD; };
  const fluids = (d.fluids || []).map((x) => ({ fluid: x.fluid || 'Other fluid', a: Math.max(0, num(x.top_md_m) ?? NaN), b: Math.min(maxD, num(x.bottom_md_m) ?? NaN) })).filter((x) => x.b > x.a);
  for (const x of fluids) {
    const pts = [...new Set([x.a, x.b, ...casing.flatMap((c) => [c.top, c.shoe]).filter((m) => m > x.a && m < x.b)])].sort((p, q) => p - q);
    pts.slice(1).forEach((e, i) => { const mm = boreAt((pts[i] + e) / 2); if (mm) band(mm, pts[i], e, wpFluidColor(x.fluid)); });
  }
  // Drill string at its true depth, the bit last so that it stays visible.
  for (const r of [...live].reverse()) {
    const a = Math.max(0, num(r.top_md_m) ?? 0); const b = r.bottom_md_m; let ya = y(a); const yb = y(b);
    if (r.component_type === 'Bit') ya = Math.min(ya, yb - 9);
    if (yb > ya) P.push(wsComponent(r, cx, ya, yb, s, 3));
  }
  // Surface and wellhead.
  line(cx - earth - 14, y0, cx + earth + 14, y0, WS.ink, 2);
  if (casing.length) { const w = Math.min(60, casing[casing.length - 1].od * s + 10); rect(cx - w, y0 - 8, cx + w, y0, WS.steel, 'rx="1.5"'); rect(cx - w * 0.7, y0 - 18, cx + w * 0.7, y0 - 9, WS.steel, 'rx="1.5"'); }
  if (withBha && live[live.length - 1].top_md_m < 1) { const o = Math.max(3, live[live.length - 1].od_mm * s); rect(cx - o, y0 - 34, cx + o, y0, `url(#wsT${wsTypeIx('Drill pipe')})`); }

  // Labels on the left of the hole, each led to its depth.
  const lab = [];
  const add = (m, mm, lines, col = WS.steel) => lab.push({ y: y(m), x: cx - mm * s, lines: lines.filter(Boolean), h: 16 + lines.filter(Boolean).length * 13, col });
  for (const c of casing) {
    const toc = tocOf(c);
    add(c.shoe, c.od, [`${wsCut(c.description || 'Casing', 17)} ${c.liner ? 'liner' : 'casing'} shoe`, D(c.shoe), c.top > 0 ? `Top of ${c.liner ? 'liner' : 'string'} ${D(c.top)}` : '', toc === null ? 'Not cemented' : toc <= c.top + 0.01 ? `Cemented to ${c.top > 0 ? 'its top' : 'surface'}` : `Top of cement ${D(toc)}`]);
  }
  for (const x of fluids) add((x.a + x.b) / 2, boreAt((x.a + x.b) / 2) || 0, [wsCut(x.fluid, 26), `${dv(x.a, 'depth', 0)} to ${D(x.b)}`], wpFluidColor(x.fluid));
  if (md && md > deepest) { if (ohD) add((deepest + md) / 2, ohD, [`${fmtQ(ohD, 'hole_size')} open hole`, `${dv(deepest, 'depth', 0)} to ${D(md)}`, `Length ${D(md - deepest)}`], '#a8977a'); }
  if (withBha && md && live[0].bottom_md_m < md - 0.5) add(live[0].bottom_md_m, live[0].od_mm, ['Bit', D(live[0].bottom_md_m)], TYPE_COLORS.Bit);
  if (md) add(md, ohD || 0, [`Current depth ${D(md)}`, num(d.tvd_m) === null ? '' : `TVD ${D(d.tvd_m)}`], WS.ink);
  for (const l of wsSpread(lab, y0, y1 + 14)) {
    const my = l.ly + 15;
    P.push(`<path d="M${ex - 28} ${f(my)} L${ex - 14} ${f(my)} L${ex - 2} ${f(l.y)} L${f(l.x)} ${f(l.y)}" fill="none" stroke="${WS.muted}" stroke-width=".8"/><circle cx="${f(l.x)}" cy="${f(l.y)}" r="2" fill="${WS.ink}"/>`);
    rect(ex - 34, l.ly + 6, ex - 31, l.ly + 6 + l.lines.length * 13, l.col);
    l.lines.forEach((t, i) => text(ex - 40, l.ly + 16 + i * 13, t, i ? { a: 'end', s: 10.5, c: WS.muted } : { a: 'end', s: 11.5, b: 1 }));
  }

  // The BHA enlarged: the interval in the well opened out to a panel, one row per component.
  if (withBha) {
    const px = 656; const pr = W - 20; const gx = px + 66; const tx = px + 132;
    const t0 = y(Math.max(0, bha.length ? num(bha[bha.length - 1].top_md_m) ?? 0 : 0)); const t1 = y(live[0].bottom_md_m);
    const extra = bodyH - 34 - detail.length * ROW; const wt = detail.map((r) => Math.log10(1 + r.total_length_m)); const sum = wt.reduce((a, b) => a + b, 0) || 1;
    let at = y0 + 34; const rows = detail.map((r, i) => { const h = ROW + Math.min(46, (extra * wt[i]) / sum); const o = { r, a: at, b: at + h }; at += h; return o; });
    const end = at; const firstBha = rows.find((o) => bha.includes(o.r)) || rows[0];
    P.push(`<path d="M${f(cx + earth)} ${f(t0)} L${px} ${f(firstBha.a)} L${px} ${f(end)} L${f(cx + earth)} ${f(t1)} Z" fill="#e8eef3" opacity=".75"/>`);
    line(cx + earth, t0, px, firstBha.a, WS.faint, 1, 'stroke-dasharray="5 3"'); line(cx + earth, t1, px, end, WS.faint, 1, 'stroke-dasharray="5 3"');
    P.push(`<rect x="${f(cx - 106)}" y="${f(t0)}" width="${f(earth + 106)}" height="${f(Math.max(2, t1 - t0))}" fill="none" stroke="${WS.muted}" stroke-dasharray="5 3"/>`);
    P.push(`<rect x="${px}" y="${y0}" width="${pr - px}" height="${f(end - y0)}" fill="#fff" stroke="${WS.line}"/>`); rect(px, y0, pr, y0 + 34, WS.soft); line(px, y0 + 34, pr, y0 + 34);
    text(px + 12, y0 + 22, `Bottom hole assembly${d.string.bha_name ? `: ${wsCut(d.string.bha_name, 34)}` : ''}`, { s: 12.5, b: 1 }); text(pr - 12, y0 + 22, `MD (${ul('depth')})`, { s: 10.5, a: 'end', c: WS.muted });
    const gs = 50 / Math.max(1, ...detail.map(wsBladeMm));
    rows.forEach(({ r, a, b }, i) => {
      if (i) line(tx - 14, a, pr, a, '#e8edf1');
      P.push(wsComponent(r, gx, a, b, gs, 7));
      const m = (a + b) / 2; const n = detail.length - i;
      text(tx, m - 3, `${n}. ${wsCut(r.description || r.component_type, 40)}`, { s: 11.5, b: 1 });
      const blade = wsBladeMm(r) > (num(r.od_mm) || 0);
      text(tx, m + 12, [num(r.od_mm) ? `${blade ? 'Body ' : 'OD '}${fmtQ(r.od_mm, 'length')}` : '', num(r.id_mm) ? `ID ${fmtQ(r.id_mm, 'length')}` : '', `L ${D(r.total_length_m, 1)}`].filter(Boolean).join('  ·  '), { s: 10.5, c: WS.muted });
      text(pr - 12, m + 12, `${dv(Math.max(0, r.top_md_m), 'depth', 1) || '0'} to ${dv(r.bottom_md_m, 'depth', 1)}`, { s: 10.5, a: 'end', c: WS.muted });
    });
  }

  // Key.
  const key = [['Mud', WS.mud], ...(casing.length ? [['Casing', WS.steel]] : []), ...(casing.some((c) => c.cemented) ? [['Cement', 'url(#wsCem)']] : []), ...[...new Set(fluids.map((x) => x.fluid))].map((n) => [wsCut(n, 22), wpFluidColor(n)])];
  let kx = 24; const ky = y1 + 32; line(20, y1 + 24, W - 20, y1 + 24);
  for (const [n, c] of key) { rect(kx, ky, kx + 12, ky + 12, c, `stroke="${WS.muted}" stroke-width=".5"`); text(kx + 18, ky + 10, n, { s: 10.5 }); kx += 36 + n.length * 6; }
  const dev = (num(d.inc_deg) || 0) > 3 || (md !== null && num(d.tvd_m) !== null && md - d.tvd_m > 1);
  text(24, ky + 30, `Depths are to scale${dev ? ' along the hole (MD), so a deviated well is drawn straight' : ' (MD)'}. Diameters have their own scale.${withBha ? ' Lengths in the enlarged BHA are not to scale.' : ''}`, { s: 10, c: WS.muted });

  const used = [...new Set([...live.map((r) => r.component_type), 'Drill pipe'].map(wsTypeIx))];
  const grad = (id, c) => `<linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${wsShade(c, -0.25)}"/><stop offset=".42" stop-color="${wsShade(c, 0.5)}"/><stop offset="1" stop-color="${wsShade(c, -0.3)}"/></linearGradient>`;
  const defs = `<defs><pattern id="wsCem" width="7" height="7" patternUnits="userSpaceOnUse"><rect width="7" height="7" fill="#b4b9bd"/><circle cx="1.8" cy="1.8" r=".9" fill="#7b8388"/><circle cx="5.2" cy="5" r=".7" fill="#7b8388"/></pattern>${grad('wsSteel', WS.steel)}${used.map((i) => grad(`wsT${i}`, Object.values(TYPE_COLORS)[i])).join('')}</defs>`;
  const label = `Well profile schematic${withBha ? ' with BHA' : ''}: ${d.well || 'well'}, ${md === null ? 'no MD' : `MD ${D(md)}`}`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}" font-family="Segoe UI, Arial, sans-serif">${defs}${P.join('')}</svg>`, width: W, height: H, landscape: W > H };
}

// The panel under 1.0 Well information. ctx: { st, lookups, well, sub, fileTag, bitAt(), isOut(), open(section) }.
// Returns redraw(), called after each change of the section.
function wellSchematicPanel(el, ctx) {
  let on = true; let sch = null;
  try { on = localStorage.getItem(WS_KEY) !== '0'; } catch (e) { /* the default */ }
  el.innerHTML = `<div class="ws-head"><h3>Well profile schematic</h3>
      <div class="seg" role="group" aria-label="Drill string and BHA on the schematic"><button type="button" data-ws="1">With BHA</button><button type="button" data-ws="0">Without BHA</button></div>
      <span class="spacer"></span><button class="btn sm" type="button" data-wsx="png">Export PNG</button><button class="btn sm" type="button" data-wsx="pdf">Export PDF</button></div>
    <div class="ws-note hint"></div><div class="ws-sheet"></div>`;
  const draw = () => {
    const st = ctx.st;
    $$('[data-ws]', el).forEach((b) => { const me = (b.dataset.ws === '1') === on; b.classList.toggle('on', me); b.setAttribute('aria-pressed', String(me)); });
    const comps = (st.bha && st.bha.components) || [];
    const has = comps.length > 0; const bit = ctx.bitAt();
    let string = null; let note = '';
    if (on) {
      if (!st.s2.bha_id || !has) note = 'No BHA is chosen for this report, so the well is drawn without it.';
      else if (ctx.isOut()) note = 'The BHA is out of the hole on this report, so the well is drawn without it.';
      else if (wsNum(bit) !== null) string = { ...BHA.stringDepths(comps.map((c) => ({ ...c, component_type: c.component_type || BHA.classify(c.description) })), bit), bha_name: st.bha.name };
    }
    $('.ws-note', el).innerHTML = note ? `${esc(note)} <a href="#" data-wsgo="1">Open 5.0 BHA</a>` : '';
    const go = $('[data-wsgo]', el); if (go) go.onclick = (e) => { e.preventDefault(); ctx.open('2.5'); };
    sch = wellSchematicSvg({ well: ctx.well, sub: ctx.sub, md_m: st.s2.md_m, tvd_m: st.s2.tvd_m, inc_deg: st.s2.inc_deg, casing: st.casing, holeSizes: ctx.lookups.holeSizes, openhole: st.openhole, fluids: st.well_fluids, formations: ctx.lookups.formations, string });
    $('.ws-sheet', el).innerHTML = sch ? sch.svg : '<div class="empty">Type the MD above to draw the well.</div>';
    $$('[data-wsx]', el).forEach((b) => { b.disabled = !sch; });
  };
  $$('[data-ws]', el).forEach((b) => { b.onclick = () => { on = b.dataset.ws === '1'; try { localStorage.setItem(WS_KEY, on ? '1' : '0'); } catch (e) { /* not kept */ } draw(); }; });
  $$('[data-wsx]', el).forEach((b) => { b.onclick = async () => {
    if (!sch) return;
    const pdf = b.dataset.wsx === 'pdf'; const name = `well-schematic-${ctx.fileTag}${/ with BHA/.test(sch.svg) ? '-with-BHA' : ''}`.replace(/[^a-z0-9-]+/gi, '-');
    try { await (pdf ? exportSchematicPdf : exportSchematicPng)(sch, name); toast(`Well schematic saved as ${pdf ? 'PDF' : 'PNG'}`); } catch (e) { toast(e.message, true); }
  }; });
  draw();
  return draw;
}
window.wellSchematicSvg = wellSchematicSvg;
window.wellSchematicPanel = wellSchematicPanel;
