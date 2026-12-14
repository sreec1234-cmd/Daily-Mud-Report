'use strict';
/* global $, $$, esc, dv, dn, cv, ul, uh, fmtQ, can, askDelete, exportSchematicPng, exportSchematicPdf, toast */
// 3.1 Well profile: a drawing of the well to depth (casing strings with the cement behind them, the open hole, the
// fluids other than mud over their depth intervals and the drill string) and the list of those fluids. Volumes come
// from the 14.0 calculation (src/services/holevolume.js through validateReportFluids), so the drawing, 14.0 and the
// active inventory always agree. Colours are written out (not CSS variables) so the PNG / PDF export keeps them.

const WP_COL = {
  earth: '#e9dfcf', earthLine: '#d4c6ad', mud: '#c9b48f', steel: '#37474f', cement: '#9e9e9e', cementDot: '#757575',
  string: '#90a4ae', stringLine: '#455a64', text: '#263238', muted: '#607d8b', grid: '#cfd8dc',
};
const wpRound = (v) => (v === '' || v === null || v === undefined ? '' : +Number(v).toFixed(2));
// Colour of a fluid other than mud, by its name.
function wpFluidColor(name) {
  const n = String(name || '').toLowerCase();
  if (/cement/.test(n)) return '#8e8e8e';
  if (/spacer/.test(n)) return '#64b5f6';
  if (/lcm/.test(n)) return '#a1887f';
  if (/pill|hi-?vis|weighted/.test(n)) return '#ba68c8';
  if (/brine|completion|packer/.test(n)) return '#4dd0e1';
  if (/water/.test(n)) return '#90caf9';
  return '#ffb74d';
}

// d: { md_m, casing: [...] (2.0, with hole_mm), openhole: { hole_size_mm, start_md_m }, fluids: [{ fluid, top_md_m,
// bottom_md_m, volume_m3 }], cement: [{ ix, toc_md_m, hole_mm, volume_m3 }], string: [{ od_mm, top_md_m, bottom_md_m }],
// bit_depth_m, title }. Returns { svg, width, height }.
function wellProfileSvg(d) {
  const W = 860; const H = 980; const top = 70; const bottom = 70; const cx = 270;
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const casing = (d.casing || []).map((c, i) => ({ ...c, ix: i, top: Math.max(0, num(c.top_md_m) ?? 0), shoe: num(c.shoe_md_m), od: num(c.od_mm), id: num(c.id_mm) }))
    .filter((c) => c.shoe !== null && c.od !== null).sort((a, b) => b.od - a.od);
  const cem = new Map((d.cement || []).map((r) => [r.ix, r]));
  const md = num(d.md_m);
  const ohD = num((d.openhole || {}).hole_size_mm);
  const maxD = Math.max(md || 0, ...casing.map((c) => c.shoe), 1);
  const y = (m) => top + (Math.max(0, Math.min(maxD, m)) / maxD) * (H - top - bottom);
  const holeOf = (c) => num((cem.get(c.ix) || {}).hole_mm) ?? num(c.hole_mm) ?? null;
  const diams = [ohD || 0, ...casing.map((c) => Math.max(c.od, holeOf(c) || 0))];
  const maxDiam = Math.max(...diams, 1);
  const hw = (mm) => (mm / maxDiam) * 150; // half width in px
  const parts = [];
  const rect = (x0, y0, x1, y1, fill, extra = '') => (y1 - y0 > 0.05 && x1 - x0 > 0.05 ? `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}" fill="${fill}" ${extra}/>` : '');
  const band = (mmOuter, a, b, fill, extra = '') => rect(cx - hw(mmOuter), y(a), cx + hw(mmOuter), y(b), fill, extra);
  // Earth and surface.
  parts.push(`<defs><pattern id="wpPatCem" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${WP_COL.cement}"/><circle cx="1.5" cy="1.5" r=".9" fill="${WP_COL.cementDot}"/><circle cx="4.5" cy="4.5" r=".9" fill="${WP_COL.cementDot}"/></pattern>
    <pattern id="wpPatEarth" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="${WP_COL.earth}"/><path d="M0 14 L14 0" stroke="${WP_COL.earthLine}" stroke-width="1"/></pattern>
    <pattern id="wpPatPlug" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8 L8 0" stroke="#5f5f5f" stroke-width="1.2"/></pattern></defs>`);
  parts.push(rect(cx - 195, y(0), cx + 195, y(maxD) + 10, 'url(#wpPatEarth)'));
  parts.push(`<line x1="${cx - 215}" x2="${cx + 215}" y1="${y(0)}" y2="${y(0)}" stroke="${WP_COL.text}" stroke-width="2"/>`);
  // Open hole below the deepest shoe (and any hole not cased).
  const deepest = casing.reduce((a, c) => Math.max(a, c.shoe), 0);
  if (ohD && md) parts.push(band(ohD, Math.min(deepest, md), md, WP_COL.mud));
  // Casing strings, largest first: the space outside (cement or mud), the steel, the bore.
  const cuts = (c, a, b) => {
    const outer = casing.filter((o) => o !== c && o.od > c.od && o.id);
    const pts = new Set([a, b]);
    for (const o of outer) { if (o.shoe > a && o.shoe < b) pts.add(o.shoe); if (o.top > a && o.top < b) pts.add(o.top); }
    const s = [...pts].sort((p, q) => p - q); const out = [];
    for (let i = 1; i < s.length; i++) { const mid = (s[i - 1] + s[i]) / 2; const cov = outer.filter((o) => o.top <= mid && mid < o.shoe); out.push({ a: s[i - 1], b: s[i], D: cov.length ? Math.min(...cov.map((o) => o.id)) : holeOf(c) || c.od * 1.18 }); }
    return out;
  };
  for (const c of casing) {
    const toc = c.cemented ? Math.max(c.top, num(c.toc_md_m) ?? c.top) : null;
    for (const s of cuts(c, c.top, c.shoe)) parts.push(band(s.D, s.a, s.b, WP_COL.mud));
    if (toc !== null && toc < c.shoe) for (const s of cuts(c, toc, c.shoe)) parts.push(band(s.D, s.a, s.b, 'url(#wpPatCem)'));
    parts.push(band(c.od, c.top, c.shoe, WP_COL.steel));
    parts.push(band(c.id || c.od * 0.9, c.top, c.shoe, WP_COL.mud));
    // Shoe.
    const ys = y(c.shoe); const xo = hw(c.od);
    parts.push(`<path d="M${cx - xo - 7},${ys} L${cx - xo},${ys - 9} L${cx - xo},${ys} Z M${cx + xo + 7},${ys} L${cx + xo},${ys - 9} L${cx + xo},${ys} Z" fill="${WP_COL.steel}"/>`);
  }
  // Bore at each depth (smallest casing ID, else the hole size), for the fluid intervals.
  const boreAt = (m) => { const cov = casing.filter((c) => c.top <= m && m < c.shoe && c.id); return cov.length ? Math.min(...cov.map((c) => c.id)) : ohD || null; };
  const fl = (d.fluids || []).map((f) => ({ ...f, a: num(f.top_md_m), b: num(f.bottom_md_m) })).filter((f) => f.a !== null && f.b !== null && f.b > f.a);
  for (const f of fl) {
    const a = Math.max(0, f.a); const b = md ? Math.min(md, f.b) : f.b;
    if (b <= a) continue;
    const pts = new Set([a, b]); for (const c of casing) { if (c.shoe > a && c.shoe < b) pts.add(c.shoe); if (c.top > a && c.top < b) pts.add(c.top); }
    const s = [...pts].sort((p, q) => p - q);
    for (let i = 1; i < s.length; i++) {
      const D = boreAt((s[i - 1] + s[i]) / 2); if (!D) continue;
      const col = wpFluidColor(f.fluid);
      parts.push(band(D, s[i - 1], s[i], col));
      if (/cement/i.test(f.fluid || '')) parts.push(band(D, s[i - 1], s[i], 'url(#wpPatPlug)', 'opacity=".55"'));
    }
  }
  // Drill string to the bit.
  for (const r of d.string || []) {
    const a = num(r.top_md_m); const b = num(r.bottom_md_m); const od = num(r.od_mm);
    if (a === null || b === null || !od) continue;
    parts.push(band(od, a, Math.min(b, maxD), WP_COL.string, `stroke="${WP_COL.stringLine}" stroke-width=".6"`));
  }
  const bit = num(d.bit_depth_m);
  if (bit !== null && (d.string || []).length) parts.push(`<path d="M${cx - 6},${y(bit) - 5} L${cx + 6},${y(bit) - 5} L${cx},${y(bit) + 4} Z" fill="#b8860b"/>`);
  // Depth scale on the left.
  const step = (() => { const raw = maxD / 10; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw) || raw; })();
  for (let m = 0; m <= maxD + 1e-6; m += step) {
    parts.push(`<line x1="40" x2="${cx - 200}" y1="${y(m)}" y2="${y(m)}" stroke="${WP_COL.grid}" stroke-width=".8"/><text x="36" y="${y(m) + 4}" text-anchor="end" font-size="11" fill="${WP_COL.muted}">${esc(dv(m, 'depth', 0))}</text>`);
  }
  parts.push(`<text x="36" y="${top - 14}" text-anchor="end" font-size="11" fill="${WP_COL.muted}">MD (${esc(ul('depth'))})</text>`);
  // Labels on the right, kept apart.
  const labels = [];
  for (const c of casing) {
    const r = cem.get(c.ix);
    labels.push({ y: y(c.shoe), lines: [`${c.description || 'Casing'} shoe ${dv(c.shoe, 'depth', 0)} ${ul('depth')}`, c.cemented ? `cemented · TOC ${dv(r ? r.toc_md_m : (num(c.toc_md_m) ?? c.top), 'depth', 0)} ${ul('depth')}${r ? ` · ${dv(r.volume_m3, 'volume', 1)} ${ul('volume')} cement` : ''}` : 'not cemented'], color: WP_COL.steel });
  }
  for (const f of fl) labels.push({ y: (y(f.a) + y(Math.min(f.b, maxD))) / 2, lines: [`${f.fluid} ${dv(f.a, 'depth', 0)}–${dv(f.b, 'depth', 0)} ${ul('depth')}`, f.volume_m3 !== undefined && f.volume_m3 !== null ? `${dv(f.volume_m3, 'volume', 2)} ${ul('volume')}` : ''], color: wpFluidColor(f.fluid) });
  if (md) labels.push({ y: y(md), lines: [`MD ${dv(md, 'depth', 0)} ${ul('depth')}`, ohD ? `open hole ${fmtQ(ohD, 'hole_size')}` : ''], color: WP_COL.text });
  labels.sort((a, b) => a.y - b.y);
  let last = -1e9;
  for (const l of labels) {
    const ly = Math.max(l.y, last + 30); last = ly;
    const x0 = cx + 200; const tx = cx + 225;
    parts.push(`<polyline points="${cx + 170},${l.y} ${x0},${l.y} ${tx - 6},${ly}" fill="none" stroke="${WP_COL.muted}" stroke-width=".8"/><rect x="${tx - 4}" y="${ly - 9}" width="8" height="8" fill="${l.color}"/>`);
    parts.push(`<text x="${tx + 8}" y="${ly - 1}" font-size="12" font-weight="600" fill="${WP_COL.text}">${esc(l.lines[0])}</text>`);
    if (l.lines[1]) parts.push(`<text x="${tx + 8}" y="${ly + 13}" font-size="11" fill="${WP_COL.muted}">${esc(l.lines[1])}</text>`);
  }
  const height = Math.max(H, last + 40);
  // Title and legend.
  parts.push(`<text x="20" y="28" font-size="16" font-weight="700" fill="${WP_COL.text}">${esc(d.title || 'Well profile')}</text>`);
  const leg = [['Mud', WP_COL.mud], ['Casing', WP_COL.steel], ['Cement behind casing', WP_COL.cement], ['Drill string', WP_COL.string], ...[...new Set(fl.map((f) => f.fluid))].map((n) => [n, wpFluidColor(n)])];
  let lx = 20;
  for (const [n, c] of leg) { parts.push(`<rect x="${lx}" y="${height - 30}" width="12" height="12" fill="${c}" stroke="${WP_COL.muted}" stroke-width=".5"/><text x="${lx + 17}" y="${height - 20}" font-size="11" fill="${WP_COL.text}">${esc(n)}</text>`); lx += 30 + n.length * 6.2; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" font-family="Segoe UI, Arial, sans-serif"><rect width="${W}" height="${height}" fill="#ffffff"/>${parts.join('')}</svg>`;
  return { svg, width: W, height };
}

// The 3.1 section. ctx: { st, check: () => fluid check, refresh: async () => fluid check again, changed(), lookups,
// title, open(tab) }.
function wellProfileTab(body, ctx) {
  const st = ctx.st; const ro = !can('edit');
  if (!Array.isArray(st.well_fluids)) st.well_fluids = [];
  const L = ctx.lookups;
  const vol = (v, d = 2) => (v === null || v === undefined ? '' : dv(v, 'volume', d));
  body.innerHTML = `${ctx.head}
    <div class="wp-wrap">
      <div class="wp-draw"><div class="toolbar" style="margin:0 0 6px"><span class="muted small">Drawn to depth; widths to scale of the hole and casing sizes.</span><span class="spacer"></span><button class="btn sm" id="wpPng" type="button">Export PNG</button><button class="btn sm" id="wpPdf" type="button">Export PDF</button></div><div id="wpSvg" class="wp-svg"></div></div>
      <div class="wp-side">
        <div class="pump-kpis" id="wpKpis"></div>
        <h3>Fluids other than mud in the well</h3>
        <p class="hint" style="margin-top:0">Assign a fluid to a depth interval (for example a cement plug, a spacer or a pill). Its volume fills the hole over that interval and is taken off the mud in the hole in 14.0 Fluid inventory.</p>
        <div class="checks"><table class="edit compact" id="wpT"><thead><tr><th>Fluid</th><th class="num">${uh('Top MD', 'depth')}</th><th class="num">${uh('Bottom MD', 'depth')}</th><th class="num">${uh('Length', 'depth')}</th><th class="num">${uh('Volume', 'volume')}</th><th>Remarks</th><th></th></tr></thead>
          <tbody>${st.well_fluids.map((f, i) => `<tr data-i="${i}"><td><span class="wp-sw" style="background:${wpFluidColor(f.fluid)}"></span><input data-wk="fluid" list="wpFl" style="width:150px" value="${esc(f.fluid || '')}" placeholder="Cement plug" ${ro ? 'readonly' : ''}></td>
            <td class="num"><input data-wk="top_md_m" type="number" step="any" style="width:90px" value="${esc(wpRound(dn(f.top_md_m, 'depth')))}" ${ro ? 'readonly' : ''}></td><td class="num"><input data-wk="bottom_md_m" type="number" step="any" style="width:90px" value="${esc(wpRound(dn(f.bottom_md_m, 'depth')))}" ${ro ? 'readonly' : ''}></td>
            <td class="num calc" data-wl="${i}"></td><td class="num calc" data-wv="${i}"></td><td><input data-wk="remarks" value="${esc(f.remarks || '')}" ${ro ? 'readonly' : ''}></td><td>${ro ? '' : `<button class="x" data-wrm="${i}" title="Remove">×</button>`}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Only mud in the hole.</td></tr>'}</tbody></table></div>
        ${ro ? '' : '<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="wpAdd" type="button">+ Assign a fluid to a depth interval</button></div>'}
        <datalist id="wpFl">${(L.otherFluids || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
        <h3>Cement behind casing</h3>
        <div class="checks" id="wpCem"></div>
        <p class="hint">Cemented strings are set in 2.0 Cased hole (Cemented, top of cement and the hole size the casing was run in). <a href="#" id="wpGo22">Open 2.0 Cased hole</a></p>
      </div>
    </div>`;
  let sch = null;
  const draw = () => {
    const c = ctx.check(); const o = (c && c.other) || { fluids: [], cement: [] };
    const vols = new Map((o.fluids || []).map((f) => [f.ix, f]));
    const fluids = st.well_fluids.map((f, i) => ({ ...f, top_md_m: f.top_md_m, bottom_md_m: f.bottom_md_m, volume_m3: vols.has(i) ? vols.get(i).volume_m3 : null }));
    const out = !!st.s2.string_out || st.s2.bit_depth_m === 0;
    const string = !out && st.bha && st.bha.string ? st.bha.string.rows.map((r) => ({ od_mm: r.od_mm, top_md_m: r.top_md_m, bottom_md_m: r.bottom_md_m })) : [];
    sch = wellProfileSvg({ md_m: st.s2.md_m, casing: st.casing, openhole: st.openhole, fluids, cement: o.cement, string, bit_depth_m: st.s2.bit_depth_m ?? st.s2.md_m, title: ctx.title });
    $('#wpSvg', body).innerHTML = sch.svg;
    st.well_fluids.forEach((f, i) => {
      const v = vols.get(i); const l = $(`[data-wl="${i}"]`, body); const w = $(`[data-wv="${i}"]`, body);
      if (l) l.textContent = v ? dv(v.length_m, 'depth', 1) : '';
      if (w) w.textContent = v ? vol(v.volume_m3) : '';
    });
    const t = (c && c.totals) || {};
    $('#wpKpis', body).innerHTML = `
      <div class="kpi"><div class="k">Mud in the hole</div><div class="v">${esc(vol(t.hole_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">${t.hole_auto ? 'calculated (14.0)' : 'hole volume not calculated'}</div></div>
      <div class="kpi"><div class="k">Other fluids in the hole</div><div class="v">${esc(vol(o.fluids_m3 || 0, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">${(o.fluids || []).length} interval${(o.fluids || []).length === 1 ? '' : 's'}</div></div>
      <div class="kpi"><div class="k">Cement behind casing</div><div class="v">${esc(vol(o.cement_m3 || 0, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">open hole ${esc(vol(o.cement_open_m3 || 0, 1) || '0')} · cased ${esc(vol(o.cement_cased_m3 || 0, 1) || '0')}</div></div>
      <div class="kpi hl"><div class="k">Total fluid in the well</div><div class="v">${esc(vol(t.in_well_m3 || 0, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">mud + other fluids + cement</div></div>`;
    const cemRows = st.casing.map((cs, i) => ({ cs, r: (o.cement || []).find((x) => x.ix === i) }));
    $('#wpCem', body).innerHTML = cemRows.length ? `<table class="data compact"><thead><tr><th>Casing</th><th>Cemented</th><th class="num">${uh('Top of cement', 'depth')}</th><th class="num">${uh('Shoe', 'depth')}</th><th class="num">Hole size</th><th class="num">${uh('Open-hole annulus', 'volume')}</th><th class="num">${uh('Cased annulus', 'volume')}</th><th class="num">${uh('Cement', 'volume')}</th></tr></thead>
      <tbody>${cemRows.map(({ cs, r }) => `<tr><td><b>${esc(cs.description || '')}</b></td><td>${cs.cemented ? '<span class="tag ok">Yes</span>' : '<span class="tag">No</span>'}</td><td class="num">${r ? esc(dv(r.toc_md_m, 'depth', 1)) : ''}</td><td class="num">${esc(dv(cs.shoe_md_m, 'depth', 1))}</td>
        <td class="num">${r && r.hole_mm ? `${esc(fmtQ(r.hole_mm, 'hole_size'))}${r.hole_from ? ' <span class="muted small">programme</span>' : ''}` : ''}</td><td class="num">${r ? esc(vol(r.open_m3)) : ''}</td><td class="num">${r ? esc(vol(r.cased_m3)) : ''}</td><td class="num close"><b>${r ? esc(vol(r.volume_m3)) : ''}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="7"><b>Total cement behind casing</b></td><td class="num"><b>${esc(vol(o.cement_m3 || 0))}</b></td></tr></tfoot></table>` : '<div class="empty">No casing on this report (2.0 Cased hole).</div>';
  };
  ctx.redraw = draw;
  draw();
  let tmr;
  const again = () => { clearTimeout(tmr); tmr = setTimeout(async () => { await ctx.refresh(); draw(); }, 300); };
  $$('[data-wk]', body).forEach((el) => { el.addEventListener('input', () => {
    const f = st.well_fluids[Number(el.closest('tr').dataset.i)]; const k = el.dataset.wk;
    f[k] = k === 'top_md_m' || k === 'bottom_md_m' ? cv(el.value, 'depth') : el.value;
    if (k === 'fluid') { const sw = $('.wp-sw', el.closest('td')); if (sw) sw.style.background = wpFluidColor(el.value); }
    ctx.changed(); again();
  }); });
  $$('[data-wrm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this fluid interval')) return; st.well_fluids.splice(Number(b.dataset.wrm), 1); ctx.changed(); ctx.refresh().then(() => wellProfileTab(body, ctx)); }; });
  if ($('#wpAdd', body)) $('#wpAdd', body).onclick = () => { st.well_fluids.push({ fluid: 'Cement plug', top_md_m: null, bottom_md_m: st.s2.md_m ?? null, remarks: null }); ctx.changed(); wellProfileTab(body, ctx); const ins = $$('[data-wk="top_md_m"]', body); if (ins.length) ins[ins.length - 1].focus(); };
  $('#wpGo22', body).onclick = (e) => { e.preventDefault(); ctx.open('2.2'); };
  const name = `well-profile-${String(ctx.title || '').replace(/[^a-z0-9]+/gi, '-')}`;
  $('#wpPng', body).onclick = async () => { if (sch) { await exportSchematicPng(sch, name); toast('Well profile saved as PNG'); } };
  $('#wpPdf', body).onclick = async () => { if (sch) { await exportSchematicPdf(sch, name); toast('Well profile saved as PDF'); } };
}
window.wellProfileSvg = wellProfileSvg;
window.wellProfileTab = wellProfileTab;
window.wpFluidColor = wpFluidColor;
