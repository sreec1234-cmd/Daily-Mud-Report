'use strict';
/* global $, $$, esc, call, toast, can, dv, ul, uu, Units, Concentration, issuesList, secHead, txHistoryPanel */
// 15.0 Product concentration (daily report) and the concentration RECAP. The figures come from
// src/stage2/concentration.js (mass balance of src/services/concentration.js); this screen converts kg/m3 to the unit
// chosen for each product (lb/bbl, ppb, kg/m³, g/L, mg/L, ppm by weight, gal/bbl, vol %).

const concFmt = (c, p, mud) => {
  if (c === null || c === undefined) return { text: '–', title: 'no volume' };
  const v = Concentration.convert(c, p.conc_unit, { density_kgm3: p.density_kgm3, mud_kgm3: mud });
  if (v === null) return { text: '–', title: Concentration.UNITS[p.conc_unit].needs === 'mud' ? 'needs the mud weight (10.0)' : 'needs the product SG or density' };
  const d = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 3;
  return { text: v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }), title: '' };
};
const concCell = (c, p, mud, cls = '') => { const f = concFmt(c, p, mud); return `<td class="num ${cls}" title="${esc(f.title)}">${esc(f.text)}</td>`; };
const concKg = (v) => (v === null || v === undefined || Math.abs(v) < 5e-7 ? '' : dv(v, 'mass', 1));
const concVol = (m3) => (m3 === null || m3 === undefined ? null : Math.round(Units.fromCanonical(m3, 'volume', uu('volume')) * 10) / 10);
const concUnitLabel = (u) => (Concentration.UNITS[u] || {}).label || u;

const CONC_MODE = { v: 'conc' };
// d: concentrationReport. ctx: { wellId, reportId, reload(), history: options of txHistoryPanel }.
function concTab(body, d, ctx) {
  const ro = !can('edit');
  const P = d.products;
  const mud = d.mud_kgm3;
  const name = (pid) => d.names[pid] || `Product ${pid}`;
  const methodSel = (p) => `<select style="min-width:190px" data-cm="${p.product_id}" ${ro ? 'disabled' : ''}>${Object.entries(d.methods).map(([k, m]) => `<option value="${k}" ${p.method === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>`;
  const unitSel = (p) => `<select style="min-width:110px" data-cu="${p.product_id}" ${ro ? 'disabled' : ''}>${Object.entries(d.units).map(([k, u]) => `<option value="${k}" ${p.conc_unit === k ? 'selected' : ''}>${esc(u.label)}</option>`).join('')}</select>`;
  const masses = (pm) => Object.entries(pm || {}).filter(([, m]) => Math.abs(m) > 5e-7).map(([pid, m]) => `${name(pid)} ${concKg(m)}`).join('; ');
  const vol = (v) => `${dv(v, 'volume', 1) || '0'} ${ul('volume')}`;
  body.innerHTML = `${secHead('2.15', `<span class="muted sec-sub">mass balance from report #1 to report #${esc(d.report_no)}${d.section ? ` · section ${esc(d.section)}` : ''}</span>`)}
    <div class="seg" id="ccMode"><button data-ccm="conc" class="${CONC_MODE.v === 'conc' ? 'on' : ''}">Concentration</button><button data-ccm="hist" class="${CONC_MODE.v === 'hist' ? 'on' : ''}">Transaction history</button></div>
    <div id="ccHist" class="${CONC_MODE.v === 'hist' ? '' : 'hidden'}"></div>
    <div id="ccMain" class="${CONC_MODE.v === 'hist' ? 'hidden' : ''}">
    <div class="pump-kpis" id="ccKpis">
      <div class="kpi"><div class="k">Active mud volume</div><div class="v">${esc(dv(d.active_m3, 'volume', 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">opening ${esc(vol(d.active_open_m3))} · active pits and hole</div></div>
      <div class="kpi"><div class="k">Reserve volume</div><div class="v">${esc(dv(d.reserve_m3, 'volume', 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">other pits</div></div>
      <div class="kpi"><div class="k">Mud built to date</div><div class="v">${esc(dv(d.built_cum_m3, 'volume', 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">initial + received + mixed</div></div>
      <div class="kpi"><div class="k">Mud weight</div><div class="v">${mud ? `${esc(dv(mud, 'mud_weight', 2))} <small>${esc(ul('mud_weight'))}</small>` : '–'}</div><div class="s">10.0 (for ppm by weight)</div></div>
      <div class="kpi"><div class="k">Products</div><div class="v">${P.length}</div><div class="s">${d.warnings.length ? `${d.warnings.length} warning${d.warnings.length === 1 ? '' : 's'}` : 'no warnings'}</div></div></div>
    <h3>Concentration by product</h3>
    <div class="checks"><table class="data compact inv-stock" id="ccT"><thead><tr><th>Product</th><th>Calculation method</th><th>Unit</th><th class="num">Added today</th><th class="num">Daily added</th>
      <th class="num">Retained, opening</th><th class="num">Retained, closing</th><th class="num">Reserve</th><th class="num">Cumulative added</th><th class="num">Interval${d.section ? ` (${esc(d.section)})` : ''}</th></tr></thead>
      <tbody>${P.map((p) => `<tr data-pid="${p.product_id}"><td><b>${esc(p.name)}</b> <span class="muted small">${esc(p.packaging || '')}</span>${p.mass_known ? '' : ' <span class="tag">no mass</span>'}</td><td>${methodSel(p)}</td><td>${unitSel(p)}</td>
        <td class="num">${p.qty_added ? `${esc(+p.qty_added.toFixed(3))} ${esc(p.unit || '')}<div class="muted small">${esc(concKg(p.added_kg))} ${esc(ul('mass'))}</div>` : ''}</td>
        ${concCell(p.daily_added_kgm3, p, mud)}${concCell(p.retained_open_kgm3, p, mud)}${concCell(p.retained_kgm3, p, mud, 'close')}${concCell(p.reserve_kgm3, p, mud)}${concCell(p.cum_added_kgm3, p, mud)}${concCell(p.interval_kgm3, p, mud)}</tr>`).join('')
        || '<tr><td colspan="10" class="empty">No product added to the mud yet (13.0 consumption into a pit, or whole mud from the fluid master with its formulation).</td></tr>'}</tbody></table></div>
    <h3>Mass balance <span class="u">(${esc(ul('mass'))})</span></h3>
    <div class="checks"><table class="data compact inv-stock" id="ccBal"><thead><tr><th>Product</th><th class="num">Opening</th><th class="num">Added (13.0)</th><th class="num">With whole mud</th><th class="num">Lost</th><th class="num">Dumped</th><th class="num">Sent out</th><th class="num">Volume correction</th><th class="num">Closing</th><th class="num">Active → reserve</th><th class="num">Reserve → active</th><th>Check</th></tr></thead>
      <tbody>${P.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${esc(concKg(p.active_open_kg + p.reserve_open_kg) || '0')}</td><td class="num in">${esc(concKg(p.added_kg))}</td><td class="num in">${esc(concKg(p.received_kg))}</td>
        <td class="num out">${esc(concKg(p.lost_kg))}</td><td class="num out">${esc(concKg(p.dumped_kg))}</td><td class="num out">${esc(concKg(p.sent_kg))}</td><td class="num">${esc(concKg(p.neutral_kg))}</td>
        <td class="num close"><b>${esc(concKg(p.active_close_kg + p.reserve_close_kg) || '0')}</b></td><td class="num">${esc(concKg(p.to_reserve_kg))}</td><td class="num">${esc(concKg(p.to_active_kg))}</td>
        <td>${Math.abs(p.balance_kg) < 1e-6 ? '<span class="tag ok">balanced</span>' : `<span class="tag bad">${esc(p.balance_kg.toFixed(3))} kg</span>`}</td></tr>`).join('') || '<tr><td colspan="12" class="empty">Nothing yet.</td></tr>'}</tbody></table></div>
    <h3>Sources of this report</h3>
    <div class="checks"><table class="data compact" id="ccSrc"><thead><tr><th>Source</th><th>Report</th><th>Line</th><th>Transaction</th><th>Location</th><th class="num">Quantity / volume</th><th>Product mass (${esc(ul('mass'))})</th></tr></thead>
      <tbody>${d.sources.map((s) => `<tr><td>${esc(s.source === '13.0' ? '13.0 Product inventory' : '14.0 Fluid inventory')}</td><td>#${esc(s.report_no)}</td><td>${s.line ? esc(s.line) : '–'}</td><td>${esc(s.kind)}</td><td>${esc(s.location || 'no pit')}</td>
        <td class="num">${s.source === '13.0' ? `${esc(+s.qty.toFixed(3))} × ${esc(s.product || '')}` : esc(vol(s.volume_m3))}</td><td>${esc(s.source === '13.0' ? (s.mass_kg === null ? 'unknown' : concKg(s.mass_kg)) : masses(s.product_masses) || (s.note || ''))}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No product or fluid lines on this report.</td></tr>'}</tbody></table></div>
    <h3>Checks</h3>
    <div id="ccChecks">${issuesList([...d.errors.map((m) => ({ severity: 'error', message: m })), ...d.warnings.map((m) => ({ severity: 'warning', message: m }))], 'Mass balance closes for every product; all data needed is there.')}</div>
    <ul class="hint" style="line-height:1.6">
      <li>The active system (Active and Suction pits and the hole) is circulated: one well-mixed mud with one concentration; each other pit has its own. Products consumed into a pit (13.0) add their mass; whole mud received adds the products of its fluid master formulation; base fluid and water add volume only (dilution). Every transfer, loss, dumping and transfer out (14.0) takes its volume at the concentration of the pit (or active system) it leaves at that moment, in the order of the lines; a transfer inside the active system moves volume only. Corrections keep the concentration. The calculated hole takes its change from the fill pit.</li>
      <li>Retained = product mass ÷ volume of the active system (Active and Suction pits + hole). Daily added = mass added to the active system today ÷ its closing volume (as if nothing was lost). Cumulative added = all mass added to date ÷ all mud built to date (initial pit volumes, whole mud, base fluid, water, product volume). Interval = mass added in the hole section ÷ (volume on location at its start + mud built in it).</li>
      <li>Calculation method per product (for this well): solids by mass (lb/bbl, kg/m³), liquid additives by volume (gal/bbl, vol %: need the product SG), dissolved chemicals (mg/L, or ppm by weight: needs the mud weight of 10.0). Mass of a quantity: pack size × quantity (Master inventory), for liquids × SG.</li>
      <li>Nothing is stored: the balance is worked out again from the saved reports (and the lines on screen for this report) every time, so editing a report never counts anything twice. Each figure comes from the report and line listed under Sources.</li>
      <li>Transaction history: the saved 13.0 and 14.0 lines behind these figures, with Undo and Restore.</li>
    </ul></div>`;
  // Concentration or the transaction history behind it (13.0 lines by default), with undo.
  const showHist = () => { if (ctx.history) txHistoryPanel($('#ccHist', body), { key: 'product', wellId: ctx.wellId, ...ctx.history }); };
  $$('[data-ccm]', body).forEach((b) => { b.onclick = () => {
    CONC_MODE.v = b.dataset.ccm;
    $$('[data-ccm]', body).forEach((x) => x.classList.toggle('on', x === b));
    $('#ccHist', body).classList.toggle('hidden', CONC_MODE.v !== 'hist'); $('#ccMain', body).classList.toggle('hidden', CONC_MODE.v === 'hist');
    if (CONC_MODE.v === 'hist') showHist();
  }; });
  if (CONC_MODE.v === 'hist') showHist();
  const saveCfg = async (pid, method, unit) => {
    try { await call('saveConcConfig', ctx.wellId, pid, { method, unit }); toast('Calculation method saved'); ctx.reload(); } catch (err) { toast(err.message, true); }
  };
  $$('[data-cm]', body).forEach((el) => { el.onchange = () => saveCfg(Number(el.dataset.cm), el.value, d.methods[el.value].unit); });
  $$('[data-cu]', body).forEach((el) => { el.onchange = () => { const p = P.find((x) => x.product_id === Number(el.dataset.cu)); saveCfg(p.product_id, p.method, el.value); }; });
}

// ---------- RECAP: product concentration ----------
// Trend of one product over the reports of the well, the hole sections, and the wells of the rig.
const CONC_RC = { view: 'trend', product: null };
async function concRecap(body, wellId, opts) {
  const h = await call('concentrationHistory', wellId);
  const prods = h.products;
  if (!prods.length) { body.innerHTML = '<div class="empty">No product added to the mud on this well yet.</div>'; return null; }
  if (!prods.some((p) => p.product_id === CONC_RC.product)) CONC_RC.product = prods[0].product_id;
  opts.innerHTML = `<div class="field"><label>View</label><select id="ccView"><option value="trend">Trend by report (well)</option><option value="sections">By hole section</option><option value="rig">Wells of the rig</option></select></div>
    <div class="field"><label>Product</label><select id="ccProd">${prods.map((p) => `<option value="${p.product_id}" ${p.product_id === CONC_RC.product ? 'selected' : ''}>${esc(p.name)} (${esc(concUnitLabel(p.conc_unit))})</option>`).join('')}</select></div>`;
  $('#ccView').value = CONC_RC.view;
  const redo = () => concRecap(body, wellId, opts).then((s) => { if (opts.onSpec) opts.onSpec(s); });
  $('#ccView').onchange = (e) => { CONC_RC.view = e.target.value; redo(); };
  $('#ccProd').onchange = (e) => { CONC_RC.product = Number(e.target.value); redo(); };
  const p = prods.find((x) => x.product_id === CONC_RC.product);
  const u = concUnitLabel(p.conc_unit);
  const val = (c, mud) => { if (c === null || c === undefined) return null; const v = Concentration.convert(c, p.conc_unit, { density_kgm3: p.density_kgm3, mud_kgm3: mud }); return v === null ? null : Math.round(v * 1000) / 1000; };
  const kg = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
  if (CONC_RC.view === 'trend') {
    const rows = h.rows.map((r) => { const x = r.products[p.product_id] || {}; return [r.report_date, `#${r.report_no}`, r.section || '', concVol(r.active_m3 || 0), x.qty ?? null, kg(x.added_kg), val(x.daily_added_kgm3, r.mud_kgm3), val(x.retained_kgm3, r.mud_kgm3), val(x.reserve_kgm3, r.mud_kgm3), val(x.cum_added_kgm3, r.mud_kgm3), kg(x.cum_added_kg)]; });
    const cols = ['Date', 'Report', 'Hole section', `Active volume (${ul('volume')})`, `Added (${p.unit || 'qty'})`, 'Added (kg)', `Daily added (${u})`, `Retained (${u})`, `Reserve (${u})`, `Cumulative added (${u})`, 'Cumulative added (kg)'];
    const series = [{ name: 'Retained', values: h.rows.map((r) => val((r.products[p.product_id] || {}).retained_kgm3, r.mud_kgm3)) }, { name: 'Cumulative added', values: h.rows.map((r) => val((r.products[p.product_id] || {}).cum_added_kgm3, r.mud_kgm3)) }];
    body.innerHTML = `<h2 class="recap-title">Product concentration · ${esc(p.name)}</h2>${concChart(h.rows.map((r) => `#${r.report_no}`), series, u)}
      ${concTable('ccTrend', cols, rows, [false, false, false, true, true, true, true, true, true, true, true])}
      <p class="hint">Retained: mass in the active system ÷ its volume at the end of each report. Cumulative added: all mass added ÷ all mud built to date.</p>`;
    return { file: `recap-concentration-${p.name.replace(/[^\w-]+/g, '_')}`, sheet: 'Concentration', title: `PRODUCT CONCENTRATION · ${p.name.toUpperCase()}`, header: [['Product', p.name], ['Unit', u], ['Method', p.method]], tables: [{ columns: cols, rows }] };
  }
  if (CONC_RC.view === 'sections') {
    const cols = ['Hole section', 'Reports', `Volume at start (${ul('volume')})`, `Mud built (${ul('volume')})`, 'Added (kg)', `Interval concentration (${u})`, `Retained at end (${u})`];
    const rows = h.sections.map((s) => { const add = (s.added_kg || {})[p.product_id] || 0; const tot = s.start_m3 + s.built_m3; return [s.section, s.reports, concVol(s.start_m3), concVol(s.built_m3), kg(add), val(tot > 0 ? add / tot : null, null), val(s.retained[p.product_id], null)]; });
    body.innerHTML = `<h2 class="recap-title">Product concentration by hole section · ${esc(p.name)}</h2>${concTable('ccSec', cols, rows, [false, true, true, true, true, true, true])}
      <p class="hint">Interval concentration = mass added in the section ÷ (volume on location at its start + mud built in it). Lines count for the interval / section chosen on them, else the report's section.</p>`;
    return { file: `recap-concentration-sections-${p.name.replace(/[^\w-]+/g, '_')}`, sheet: 'By section', title: `PRODUCT CONCENTRATION BY HOLE SECTION · ${p.name.toUpperCase()}`, header: [['Product', p.name], ['Unit', u]], tables: [{ columns: cols, rows }] };
  }
  const rig = await call('concentrationRig', wellId);
  const cols = ['Well', 'Product', 'Reports', 'Last report', 'Added to date (kg)', 'Cumulative added', 'Retained', 'Unit'];
  const rows = rig.rows.map((x) => { const q = { conc_unit: x.conc_unit, density_kgm3: x.density_kgm3 }; const cv2 = (c) => { const v = c === null ? null : Concentration.convert(c, q.conc_unit, { density_kgm3: q.density_kgm3, mud_kgm3: x.mud_kgm3 }); return v === null ? null : Math.round(v * 1000) / 1000; };
    return [x.well, x.product, x.reports, `#${x.last_report_no} · ${x.last_date}`, kg(x.cum_added_kg), cv2(x.cum_added_kgm3), cv2(x.retained_kgm3), concUnitLabel(x.conc_unit)]; });
  body.innerHTML = `<h2 class="recap-title">Product concentration · wells of ${esc(rig.rig || 'this well (no rig)')}</h2>${concTable('ccRig', cols, rows, [false, false, true, false, true, true, true, false])}
    <p class="hint">${rig.wells} well${rig.wells === 1 ? '' : 's'} on the rig. Each well with its own calculation method and unit per product.</p>`;
  return { file: 'recap-concentration-rig', sheet: 'Rig', title: `PRODUCT CONCENTRATION · ${(rig.rig || '').toUpperCase()}`, header: [['Rig', rig.rig || '']], tables: [{ columns: cols, rows }] };
}
function concTable(id, cols, rows, num) {
  const f = (v) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 3 }) : v ?? '');
  return `<div class="checks"><table class="data compact recap-table" id="${id}"><thead><tr>${cols.map((c, j) => `<th class="${num[j] ? 'num' : ''}">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v, j) => `<td class="${num[j] ? 'num' : ''}">${esc(f(v))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="empty">Nothing yet.</td></tr>`}</tbody></table></div>`;
}
// Small line chart of the trend (inline SVG).
function concChart(labels, series, unit) {
  const W = 760; const H = 220; const L = 52; const R = 12; const T = 14; const B = 28;
  const all = series.flatMap((s) => s.values).filter((v) => v !== null && Number.isFinite(v));
  if (!all.length) return '';
  let max = Math.max(...all); const min = 0; if (max <= min) max = min + 1; max *= 1.08;
  const n = labels.length;
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const colors = ['#0f6b5c', '#c2410c'];
  const ticks = [0, 1, 2, 3, 4].map((k) => min + (k * (max - min)) / 4);
  let svg = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="currentColor" stroke-opacity=".12"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="currentColor" fill-opacity=".6">${t.toFixed(t < 10 ? 2 : 0)}</text>`).join('');
  const every = Math.max(1, Math.ceil(n / 10));
  svg += labels.map((lb, i) => (i % every === 0 || i === n - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity=".6">${esc(lb)}</text>` : '')).join('');
  series.forEach((s, k) => {
    const pts = s.values.map((v, i) => (v === null ? null : `${x(i)},${y(v)}`)).filter(Boolean);
    svg += `<polyline fill="none" stroke="${colors[k]}" stroke-width="2" points="${pts.join(' ')}"/>${s.values.map((v, i) => (v === null ? '' : `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${colors[k]}"><title>${esc(s.name)} ${esc(labels[i])}: ${v} ${esc(unit)}</title></circle>`)).join('')}`;
  });
  return `<div class="panel chart" style="margin-bottom:10px"><div class="chart-head"><b>Concentration</b> <span class="muted">(${esc(unit)})</span><span class="legend">${series.map((s, k) => `<i style="background:${colors[k]}"></i>${esc(s.name)}`).join('')}</span></div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Concentration trend">${svg}</svg></div>`;
}
