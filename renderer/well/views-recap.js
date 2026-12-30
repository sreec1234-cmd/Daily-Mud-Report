'use strict';
/* global $, $$, esc, call, toast, main, go, concRecap, ticketRecap, ticketSave, TKT, s1view, loadUnits, dv, ul, uu, Units, downloadBytes, S1 */
// RECAP (a tab of the daily report, after the Casing Master): summaries of the well's daily reports.
//   Interval / section cumulative usage: products consumed per hole section, and the fluid received, lost and sent out.
//   Monthly tickets: the service, engineering and OBM tickets of a month in Excel (views-tickets.js).
//   Monthly product usage: products consumed per day of the month.
//   Monthly fluid transactions: whole mud received, line by line, with the monthly and cumulative received volumes.
// The figures come from src/stage2/recap.js; this screen converts them to the user's units and exports them to Excel.

const RECAP_KINDS = [['eow', 'End of Well recap'], ['tickets', 'Monthly tickets'], ['interval', 'Interval / section cumulative usage'], ['products', 'Monthly product usage'], ['fluids', 'Monthly fluid transactions'], ['conc', 'Product concentration']];
const RC = { kind: 'interval', toReportId: '', month: null, from: null, to: null, sof: '' };

s1view('s2-recap', async (o = {}) => {
  const wellId = o.wellId || S1.wellId;
  if (!wellId) { main.innerHTML = '<div class="panel empty">Open a daily report first: the RECAP is for the well of the report.</div>'; return; }
  if (RC.wellId !== wellId) Object.assign(RC, { wellId, toReportId: '', month: null, from: null, to: null, sof: '' });
  if (o.kind) RC.kind = o.kind;
  await loadUnits(wellId);
  const reports = await call('recapReports', wellId);
  if (!RC.month) {
    const d = (reports[0] && reports[0].report_date) || new Date().toISOString().slice(0, 10);
    RC.month = d.slice(0, 7);
  }
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Daily report · RECAP</div><h1>RECAP</h1></div><span class="spacer"></span>
      <button class="btn" id="rcXl">Export to Excel</button><button class="btn" id="rcPrint">Print</button></div>
    <div class="seg recap-kinds" id="rcKinds">${RECAP_KINDS.map(([k, l]) => `<button data-rk="${k}" class="${k === RC.kind ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <div class="toolbar recap-opts" id="rcOpts"></div>
    <div id="rcBody" class="recap"></div>`;
  $$('[data-rk]').forEach((b) => { b.onclick = () => { RC.kind = b.dataset.rk; go('s2-recap', { wellId, kind: RC.kind }); }; });
  const opts = $('#rcOpts');
  if (RC.kind === 'interval') {
    opts.innerHTML = `<div class="field"><label>Cumulative up to</label><select id="rcTo"><option value="">All reports (to date)</option>${reports.map((r) => `<option value="${r.id}" ${String(r.id) === String(RC.toReportId) ? 'selected' : ''}>Report #${esc(r.report_no)} · ${esc(r.report_date)}</option>`).join('')}</select></div>`;
    $('#rcTo').onchange = (e) => { RC.toReportId = e.target.value; draw(); };
  } else if (RC.kind === 'eow' || RC.kind === 'tickets') {
    opts.innerHTML = '';
  } else if (RC.kind !== 'conc') {
    opts.innerHTML = `<div class="field"><label>Month</label><input type="month" id="rcMonth" value="${esc(RC.month)}"></div>
      <div class="field"><label>Period from</label><input type="date" id="rcFrom" value="${esc(RC.from || '')}"></div>
      <div class="field"><label>Period to</label><input type="date" id="rcToD" value="${esc(RC.to || '')}"></div>
      ${RC.kind === 'products' ? `<div class="field"><label>Service order form (SOF) no.</label><input id="rcSof" value="${esc(RC.sof)}" placeholder="for the print and export"></div>` : ''}`;
    $('#rcMonth').onchange = (e) => { RC.month = e.target.value; RC.from = null; RC.to = null; draw(); };
    $('#rcFrom').onchange = (e) => { RC.from = e.target.value || null; draw(); };
    $('#rcToD').onchange = (e) => { RC.to = e.target.value || null; draw(); };
    if ($('#rcSof')) $('#rcSof').oninput = (e) => { RC.sof = e.target.value; const c = $('[data-hv="sof"]'); if (c) c.textContent = RC.sof; };
  }
  let spec = null;
  async function draw() {
    const body = $('#rcBody');
    body.innerHTML = '<div class="empty">Working…</div>';
    try {
      const per = { month: RC.month, from: RC.from, to: RC.to };
      if (RC.kind === 'eow') { spec = null; await eowRecap(body, wellId, opts); return; }
      if (RC.kind === 'tickets') { spec = null; await ticketRecap(body, wellId, opts); return; }
      if (RC.kind === 'interval') spec = intervalRecap(body, await call('recapIntervalUsage', wellId, { toReportId: RC.toReportId ? Number(RC.toReportId) : null }));
      else if (RC.kind === 'conc') { opts.onSpec = (x) => { spec = x; }; spec = await concRecap(body, wellId, opts); }
      else if (RC.kind === 'products') spec = productRecap(body, await call('recapMonthlyProducts', wellId, per));
      else spec = fluidRecap(body, await call('recapMonthlyFluids', wellId, per));
      if (RC.kind === 'products' || RC.kind === 'fluids') { const d = body.dataset; if ($('#rcFrom') && !RC.from) $('#rcFrom').value = d.from || ''; if ($('#rcToD') && !RC.to) $('#rcToD').value = d.to || ''; }
    } catch (err) {
      spec = null;
      body.innerHTML = `<div class="notice">${esc(err.message)}</div>`;
    }
  }
  $('#rcXl').onclick = async () => {
    if (RC.kind === 'eow') { await eowSave(wellId); return; }
    if (RC.kind === 'tickets') { await ticketSave(wellId, [TKT.tab]); return; }
    if (!spec) { toast('Nothing to export', true); return; }
    const bytes = await call('recapWorkbook', spec);
    downloadBytes(bytes, `${spec.file}.xlsx`);
  };
  if (RC.kind === 'tickets') { $('#rcXl').classList.add('hidden'); $('#rcPrint').classList.add('hidden'); } // the page has its own
  $('#rcPrint').onclick = () => window.print();
  await draw();
}, 'reports');

// ---------- helpers ----------
const rcQty = (v) => (v === null || v === undefined || v === 0 ? '' : (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 }));
// Cost decimals: as chosen for the well (Well configuration → Decimal), else 3 for KWD, BHD, OMR... and 2 for others.
const rcDec = (cur) => decOf('cost') ?? (['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'LYD', 'IQD'].includes(String(cur || '').toUpperCase()) ? 3 : 2);
const rcVolDec = () => decOf('volume') ?? 2;
const rcMoney = (v, cur) => (v === null || v === undefined ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: rcDec(cur), maximumFractionDigits: rcDec(cur) }));
// Excel number format with d decimals.
const xlFmt = (d) => (d > 0 ? `#,##0.${'0'.repeat(d)}` : '#,##0');
const rcRound = (v, d) => (v === null || v === undefined ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
const rcVol = (m3) => (m3 === null || m3 === undefined ? null : Units.fromCanonical(m3, 'volume', uu('volume')));
// Price per display volume unit from a price per m3.
const rcRate = (perM3) => (perM3 === null || perM3 === undefined ? null : perM3 * Units.toCanonical(1, 'volume', uu('volume')));
const rcDate = (d) => { if (!d) return ''; const [y, m, dd] = d.split('-'); return `${dd}/${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]}/${y}`; };
const rcMonthName = (from, to) => {
  if (!from) return '';
  const a = new Date(`${from}T00:00:00Z`); const f = (d) => d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return from.slice(0, 7) === (to || from).slice(0, 7) ? f(a) : `${f(a)} – ${f(new Date(`${to}T00:00:00Z`))}`;
};

// Header block: [[label, value]] → the same pairs go to the Excel export.
function rcHeader(pairs) {
  return `<div class="recap-head">${pairs.map(([k, v, key]) => `<div><span>${esc(k)}</span><b ${key ? `data-hv="${key}"` : ''}>${esc(v ?? '')}</b></div>`).join('')}</div>`;
}
function rcDmrHeader(h, extra = []) {
  const depth = (v) => (v === null || v === undefined ? '' : `${dv(v, 'depth', 1)} ${ul('depth')}`);
  const ang = h.inc_deg === null && h.azi_deg === null ? '' : `${h.inc_deg ?? '–'}° / ${h.azi_deg ?? '–'}°`;
  return [
    ['Report date', rcDate(h.report_date)], ['Report no.', h.report_no ?? ''], ['Interval / section', h.section || ''], ...extra,
    ['Well name', h.well_name], ['Rig name', h.rig_name], ['Field / block', h.field], ['Location', h.location], ['Operator', h.operator], ['Contractor', h.contractor],
    ['Formation', h.formation], ['MD', depth(h.md_m)], ['TVD', depth(h.tvd_m)], ['Inclination / azimuth', ang], ['Bit depth', depth(h.bit_depth_m)],
    ['Operator rep.', h.operator_rep], ['Contractor rep.', h.contractor_rep], ['Spud date', rcDate(h.spud_date)], ['Fluid system', h.fluid_system], ['Activity', h.activity],
  ];
}
function rcTable({ id, columns, num = [], rows, foot = null, cls = '' }) {
  const th = columns.map((c, j) => `<th class="${num[j] ? 'num' : ''}">${esc(c)}</th>`).join('');
  const td = (r, tag = 'td') => r.map((v, j) => `<${tag} class="${num[j] ? 'num' : ''}">${esc(v ?? '')}</${tag}>`).join('');
  return `<div class="checks"><table class="data compact recap-table ${cls}" id="${id}"><thead><tr>${th}</tr></thead><tbody>${rows.length ? rows.map((r) => `<tr>${td(r)}</tr>`).join('') : `<tr><td colspan="${columns.length}" class="empty">Nothing in this period.</td></tr>`}</tbody>
    ${foot ? `<tfoot><tr>${td(foot, 'th')}</tr></tfoot>` : ''}</table></div>`;
}

// ---------- End of Well recap / Section recap ----------
// The whole well, or one hole section, in the End of Well recap layout (Excel), from the saved reports. What the
// reports do not hold (well objectives, who prepared / reviewed / approved, lessons learned) is typed here and kept
// on this computer for the well.
const EOW = { sectionId: '' };
const eowKey = (wellId) => `dmr.eowCover.${wellId}`;
function eowCover(wellId) { try { return JSON.parse(localStorage.getItem(eowKey(wellId)) || '{}') || {}; } catch (e) { return {}; } }
function eowArgs(wellId) { return { sectionId: EOW.sectionId === '' ? null : EOW.sectionId === 'none' ? 'none' : Number(EOW.sectionId), cover: eowCover(wellId) }; }
async function eowSave(wellId) {
  const b = $('#eoSave'); if (b) { b.disabled = true; b.textContent = 'Preparing…'; }
  try {
    const out = await call('generateEndOfWellRecap', wellId, eowArgs(wellId));
    downloadBytes(out.bytes, out.filename);
    toast(`Saved ${out.filename}`);
  } catch (err) { toast(err.message, true); } finally { if (b) { b.disabled = false; b.textContent = 'Save as Excel'; } }
}
async function eowRecap(body, wellId, opts) {
  const secs = await call('eowRecapSections', wellId);
  if (EOW.wellId !== wellId) Object.assign(EOW, { wellId, sectionId: '' });
  const cv = eowCover(wellId);
  const person = (k, label) => { const x = cv[k] || {}; return `<tr><th>${label}</th><td><input data-cv="${k}.title" value="${esc(x.title || '')}" placeholder="Title"></td><td><input data-cv="${k}.name" value="${esc(x.name || '')}" placeholder="Name"></td><td><input data-cv="${k}.contact" value="${esc(x.contact || '')}" placeholder="E-mail / phone"></td></tr>`; };
  opts.innerHTML = `<div class="field"><label>Recap of</label><select id="eoSec"><option value="">Whole well · End of Well recap</option>${secs.map((s) => `<option value="${s.id === null ? 'none' : s.id}" ${String(s.id === null ? 'none' : s.id) === String(EOW.sectionId) ? 'selected' : ''}>Section recap · ${esc(s.label)}${s.reports ? '' : ' (no reports)'}</option>`).join('')}</select></div>
    <button class="btn" id="eoPrev" type="button">Preview</button><button class="btn primary" id="eoSave" type="button">Save as Excel</button>`;
  body.innerHTML = `<details class="panel eow-cover" ${cv.objectives || (cv.prepared && cv.prepared.name) ? '' : 'open'}><summary><b>Cover page, sign-off and lessons learned</b> <span class="muted small">typed here (the reports do not hold them), kept on this computer for the well</span></summary>
      <div class="grid2" style="margin-top:8px"><div class="field"><label>Well objectives</label><textarea data-cv="objectives" rows="3">${esc(cv.objectives || '')}</textarea></div>
        <div><div class="field"><label>Project engineer</label><input data-cv="project_engineer" value="${esc(cv.project_engineer || '')}"></div>
        <div class="field"><label>Operator mud specialist</label><input data-cv="client_specialist" value="${esc(cv.client_specialist || '')}"></div></div></div>
      <table class="tbl eow-sign"><thead><tr><th>Recap status</th><th>Title</th><th>Name</th><th>Contact details</th></tr></thead><tbody>${person('prepared', 'Prepared by')}${person('reviewed', 'Reviewed by')}${person('approved', 'Approved by')}</tbody></table>
      <div class="field" style="margin-top:8px"><label>Lessons learned, per interval</label>${secs.map((s) => `<div class="eow-lesson"><span class="muted small">${esc(s.label)}</span><textarea rows="2" data-cv="lessons.${s.id === null ? 'none' : s.id}">${esc((cv.lessons || {})[String(s.id === null ? 'none' : s.id)] || '')}</textarea></div>`).join('')}</div>
    </details>
    <div class="muted small" style="margin:6px 0">Made from the saved daily reports: dates, depths, mud properties (min / max / average against the mud programme), volumes and products (13.0) with the planned products of the mud programme, whole mud received and sent out, engineering and services (18.0), time distribution (8.0), solids control (12.0), formations, LCM and the operations of each day. Oilfield units, as GENERATE DMR.</div>
    <div id="eoView"></div>`;
  $$('[data-cv]', body).forEach((el) => el.addEventListener('input', () => {
    const c = eowCover(wellId); const path = el.dataset.cv.split('.');
    let o = c; for (let i = 0; i < path.length - 1; i++) { o[path[i]] = o[path[i]] && typeof o[path[i]] === 'object' ? o[path[i]] : {}; o = o[path[i]]; }
    o[path[path.length - 1]] = el.value;
    localStorage.setItem(eowKey(wellId), JSON.stringify(c));
  }));
  $('#eoSec').onchange = (e) => { EOW.sectionId = e.target.value; preview(); };
  $('#eoPrev').onclick = () => preview();
  $('#eoSave').onclick = () => eowSave(wellId);
  async function preview() {
    const view = $('#eoView');
    view.innerHTML = '<div class="empty">Preparing the preview…</div>';
    try {
      const p = await call('previewEndOfWellRecap', wellId, eowArgs(wellId));
      let page = 0;
      view.innerHTML = `<div class="dmr-prev-bar"><div class="seg">${p.pages.map((pg, i) => `<button type="button" class="btn sm ${i ? '' : 'on'}" data-pg="${i}">${esc(pg.name)}</button>`).join('')}</div></div>
        <div class="dmr-prev-view eow-view"><div class="dmr-prev-scale"></div></div>`;
      const pv = $('.dmr-prev-view', view); const sc = $('.dmr-prev-scale', view);
      const draw = () => {
        const pg = p.pages[page];
        sc.innerHTML = pg.html;
        const inner = sc.firstElementChild;
        if (inner && pg.width) {
          const s = Math.min(1.25, (pv.clientWidth - 24) / pg.width);
          inner.style.transform = `scale(${s})`; inner.style.transformOrigin = '0 0';
          sc.style.width = `${pg.width * s}px`; sc.style.height = `${pg.height * s}px`;
        }
        $$('[data-pg]', view).forEach((b) => b.classList.toggle('on', Number(b.dataset.pg) === page));
      };
      $$('[data-pg]', view).forEach((b) => { b.onclick = () => { page = Number(b.dataset.pg); draw(); pv.scrollTop = 0; }; });
      requestAnimationFrame(draw);
    } catch (err) { view.innerHTML = `<div class="notice">${esc(err.message)}</div>`; }
  }
  await preview();
}

// ---------- Interval / section cumulative usage ----------
function intervalRecap(body, d) {
  const cur = d.currency; const dec = rcDec(cur);
  const cols = d.columns;
  const h = d.header;
  const head = rcDmrHeader(h, [['Month', rcMonthName(h.report_date, h.report_date)]]);
  const pCols = ['Product name', 'Unit size', `Price (${cur})`, ...cols.map((c) => c.label), 'Total qty', `Cost (${cur})`];
  const pNum = [false, false, true, ...cols.map(() => true), true, true];
  const pRows = d.products.map((p) => [p.name, p.unit_size || p.unit || '', rcRound(p.price, dec), ...cols.map((c) => rcRound(p.qty[c.key], 3)), rcRound(p.total_qty, 3), rcRound(p.cost, dec)]);
  const pFoot = ['Total cost', '', '', ...cols.map((c) => rcRound(d.totals.cost_by[c.key] || 0, dec)), '', rcRound(d.totals.cost, dec)];
  const vu = ul('volume');
  const fCols = ['Fluid', ...cols.map((c) => c.label), 'Total'];
  const fRows = d.fluids.map((f) => [`${f.label} (${vu})`, ...cols.map((c) => rcRound(rcVol(f.by[c.key]), 1)), rcRound(rcVol(f.total_m3), 1)]);
  const fFoot = [`Whole mud cost (${cur})`, ...cols.map((c) => rcRound(d.totals.fluid_cost_by[c.key] || 0, dec)), rcRound(d.totals.fluid_cost, dec)];
  const show = (rows, fmtCols) => rows.map((r) => r.map((v, j) => (typeof v === 'number' ? (fmtCols[j] === 'm' ? rcMoney(v, cur) : fmtCols[j] === 'v' ? dv(Units.toCanonical(v, 'volume', uu('volume')), 'volume', 1) : rcQty(v)) : v)));
  const pFmt = ['', '', 'm', ...cols.map(() => 'q'), 'q', 'm'];
  const fFmt = ['', ...cols.map(() => 'v'), 'v'];
  body.innerHTML = `<h2 class="recap-title">Interval cumulative usage</h2>${rcHeader(head)}
    <h3>Products by interval / section</h3>
    ${rcTable({ id: 'rcProd', columns: pCols, num: pNum, rows: show(pRows, pFmt), foot: show([pFoot], pFmt.map((x, j) => (j > 2 ? 'm' : x)))[0] })}
    ${d.totals.unpriced ? `<p class="hint">${d.totals.unpriced} consumption line${d.totals.unpriced === 1 ? ' has' : 's have'} no price and ${d.totals.unpriced === 1 ? 'is' : 'are'} not in the cost.</p>` : ''}
    <h3>Fluids by interval / section</h3>
    ${rcTable({ id: 'rcFl', columns: fCols, num: [false, ...cols.map(() => true), true], rows: show(fRows, fFmt), foot: show([fFoot], fFmt.map((x, j) => (j ? 'm' : x)))[0] })}
    <ul class="hint" style="line-height:1.6">
      <li>Quantities are the product usage of 13.0 Daily transaction, in the product's unit, from the first report ${h.report_no ? `to report #${esc(h.report_no)}` : ''}. Each line counts for the interval / section chosen on the line, else for the hole section of its report.</li>
      <li>Price = the well's current price of the product. Cost = quantity × the price kept with each consumption line, so it follows the prices of the day.</li>
      <li>Fluids: whole mud, base fluid and water received, losses and backload of 13.0 Daily transaction (${esc(vu)}). Whole mud cost = volume ÷ price unit × unit price.</li>
    </ul>`;
  return {
    file: `recap-interval-${(h.well_name || 'well').replace(/[^\w-]+/g, '_')}`, sheet: 'Interval usage', title: 'INTERVAL CUMULATIVE USAGE', header: head.map(([k, v]) => [k, v ?? '']),
    tables: [
      { title: 'Products by interval / section', columns: pCols, rows: pRows, foot: pFoot, fmt: pFmt.map((x) => (x === 'm' ? xlFmt(dec) : '#,##0.###')) },
      { title: `Fluids by interval / section (${vu})`, columns: fCols, rows: fRows, foot: fFoot, fmt: fCols.map(() => '#,##0.0') },
    ],
  };
}

// ---------- Monthly product usage ----------
function productRecap(body, d) {
  const cur = d.currency; const dec = rcDec(cur);
  body.dataset.from = d.from; body.dataset.to = d.to;
  const h = d.header;
  const head = [['Well name', h.well_name], ['Rig name', h.rig_name], ['Field name', h.field], ['Contract number', h.contract_ref || ''], ['Service order form (SOF) no.', RC.sof, 'sof'],
    ['Ticket period from', rcDate(d.from)], ['Ticket period to', rcDate(d.to)], ['Operator', h.operator], ['Contractor', h.contractor]];
  const dayLabel = (x) => { const [, m, dd] = x.split('-'); return `${Number(dd)}/${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]}`; };
  const cols = ['Product name', 'Unit size', `Unit price (${cur})`, ...d.days.map(dayLabel), 'Total used', `Chemical cost (${cur})`];
  const num = [false, false, true, ...d.days.map(() => true), true, true];
  const rows = d.products.map((p) => [p.name, p.unit_size || p.unit || '', rcRound(p.price, dec), ...d.days.map((x) => rcRound(p.by_day[x], 3)), rcRound(p.total_qty, 3), rcRound(p.cost, dec)]);
  const foot = ['Daily cost', '', '', ...d.days.map((x) => rcRound(d.totals.cost_by_day[x] || 0, dec)), '', rcRound(d.totals.cost, dec)];
  const fmt = (r, money) => r.map((v, j) => (typeof v === 'number' ? (j === 2 || j === r.length - 1 || money ? rcMoney(v, cur) : rcQty(v)) : v));
  body.innerHTML = `<h2 class="recap-title">Monthly product usage · ${esc(rcMonthName(d.from, d.to))}</h2>${rcHeader(head)}
    ${rcTable({ id: 'rcMon', columns: cols, num, rows: rows.map((r) => fmt(r, false)), foot: fmt(foot, true).map((v, j) => (j > 2 && foot[j] === 0 ? '' : v)), cls: 'recap-days' })}
    ${d.totals.unpriced ? `<p class="hint">${d.totals.unpriced} consumption line${d.totals.unpriced === 1 ? ' has' : 's have'} no price and ${d.totals.unpriced === 1 ? 'is' : 'are'} not in the cost.</p>` : ''}
    <ul class="hint" style="line-height:1.6"><li>Quantity consumed each day (13.0 Daily transaction, by report date) in the product's unit. Chemical cost = quantity × the price kept with each consumption line. Unit price = the well's current price.</li></ul>`;
  return {
    file: `recap-products-${d.from}`, sheet: 'Monthly product usage', title: `MONTHLY PRODUCT USAGE · ${rcMonthName(d.from, d.to).toUpperCase()}`, header: head.map(([k, v]) => [k, v ?? '']),
    tables: [{ columns: cols, rows, foot, fmt: cols.map((_, j) => (j === 2 || j === cols.length - 1 ? xlFmt(dec) : '#,##0.###')) }],
  };
}

// ---------- Monthly fluid transactions ----------
// Build 90: only the whole mud received. Lines of the period with the cumulative received (in the period and for the
// well), and the monthly summary with the cumulative to the end of each month.
function fluidRecap(body, d) {
  const cur = d.currency; const dec = rcDec(cur); const vd = rcVolDec();
  body.dataset.from = d.from; body.dataset.to = d.to;
  const h = d.header;
  const vu = ul('volume'); const mwu = ul('mud_weight');
  const head = [['Well', h.well_name], ['Rig', h.rig_name], ['Field', h.field], ['Contractor', h.contractor], ['Contract number', h.contract_ref || ''], ['Operator', h.operator],
    ['Period from', rcDate(d.from)], ['Period to', rcDate(d.to)]];
  const mw = (v) => (v === null || v === undefined ? null : rcRound(Units.fromCanonical(v, 'mud_weight', uu('mud_weight')), 2));
  const cols = ['Date', 'Report', 'Fluid type', 'Source', `Mud weight (${mwu})`, `Unit rate (${cur}/${vu})`, `Volume received (${vu})`, `Cumulative in period (${vu})`, `Cumulative, well (${vu})`, `Cost (${cur})`, `Cumulative cost, well (${cur})`, 'Delivery note'];
  const row = (x) => [rcDate(x.date), `#${x.report_no}`, x.fluid || '(no fluid)', x.sub_type || '', mw(x.mw_kgm3), rcRound(rcRate(x.rate_m3), dec), rcRound(rcVol(x.volume_m3), vd),
    rcRound(rcVol(x.cum_period_m3), vd), rcRound(rcVol(x.cum_well_m3), vd), rcRound(x.cost, dec), rcRound(x.cum_well_cost, dec), x.reference || ''];
  const num = [false, false, false, false, true, true, true, true, true, true, true, false];
  const money = new Set([5, 9, 10]); const vols = new Set([6, 7, 8]);
  const show = (r) => r.map((v, j) => (typeof v === 'number' ? (money.has(j) ? rcMoney(v, cur) : j === 4 ? v.toFixed(2) : vols.has(j) ? fixedNum(v, vd) : (+v.toFixed(2)).toLocaleString('en-US')) : v));
  const T = d.totals;
  const rows = d.received.map(row);
  const foot = ['Total received in the period', '', '', '', '', '', rcRound(rcVol(T.received_m3), vd), '', rcRound(rcVol(T.cum_m3), vd), rcRound(T.received_cost, dec), rcRound(T.cum_cost, dec), ''];
  const monthLabel = (m) => rcMonthName(`${m}-01`, `${m}-01`);
  const mCols = ['Month', 'Receipts', `Received in the month (${vu})`, `Cumulative received (${vu})`, `Cost in the month (${cur})`, `Cumulative cost (${cur})`];
  const mRows = d.monthly.map((m) => [monthLabel(m.month), m.lines, rcRound(rcVol(m.volume_m3), vd), rcRound(rcVol(m.cum_m3), vd), rcRound(m.cost, dec), rcRound(m.cum_cost, dec)]);
  const mShow = (r) => r.map((v, j) => (typeof v === 'number' ? (j >= 4 ? rcMoney(v, cur) : j >= 2 ? fixedNum(v, vd) : String(v)) : v));
  const kv = (m3) => `${esc(dv(m3, 'volume', 1) || '0')} ${esc(vu)}`;
  body.innerHTML = `<h2 class="recap-title">Monthly whole mud received · ${esc(rcMonthName(d.from, d.to))}</h2>${rcHeader(head)}
    <div class="pump-kpis recap-kpis"><div class="kpi"><div class="k">Received in the period</div><div class="v">${kv(T.received_m3)}</div><div class="s">${esc(rcMoney(T.received_cost, cur))} ${esc(cur)} · ${T.lines} receipt${T.lines === 1 ? '' : 's'}</div></div>
      <div class="kpi"><div class="k">Received before the period</div><div class="v">${kv(T.before_m3)}</div><div class="s">${esc(rcMoney(T.before_cost, cur))} ${esc(cur)}</div></div>
      <div class="kpi"><div class="k">Cumulative received, well</div><div class="v">${kv(T.cum_m3)}</div><div class="s">${esc(rcMoney(T.cum_cost, cur))} ${esc(cur)} to ${esc(rcDate(d.to))}</div></div></div>
    <h3>Whole mud received (${esc(vu)})</h3>
    ${rcTable({ id: 'rcDel', columns: cols, num, rows: rows.map(show), foot: show(foot) })}
    ${T.unpriced ? `<p class="hint">${T.unpriced} receipt${T.unpriced === 1 ? ' has' : 's have'} no price and ${T.unpriced === 1 ? 'is' : 'are'} not in the cost.</p>` : ''}
    <h3>Monthly summary</h3>
    ${rcTable({ id: 'rcMonSum', columns: mCols, num: [false, true, true, true, true, true], rows: mRows.map(mShow) })}
    <ul class="hint" style="line-height:1.6">
      <li>Only whole mud received in 13.0 Daily transaction is listed: receipts from the mud plant or another rig / well, and receipts of a fluid of the fluid master. Base fluid, water, losses, internal transfers and backload are not part of this report.</li>
      <li>Cumulative in period: received from the first day of the period up to the line. Cumulative, well: received since the first report of the well up to the line.</li>
      <li>Monthly summary: every month of the well with whole mud received, up to the end of the period, with the cumulative to the end of the month.</li>
      <li>Mud weight from the fluid master; unit rate = the unit price of the line ÷ its price unit; cost = volume × unit rate. The delivery note is the reference (ticket) typed on the line.</li>
    </ul>`;
  const mny = xlFmt(dec); const vf = xlFmt(vd);
  const fmt = ['@', '@', '@', '@', '0.00', mny, vf, vf, vf, mny, mny, '@'];
  return {
    file: `recap-whole-mud-received-${d.from}`, sheet: 'Whole mud received', title: `MONTHLY WHOLE MUD RECEIVED · ${rcMonthName(d.from, d.to).toUpperCase()}`, header: head.map(([k, v]) => [k, v ?? '']),
    tables: [{ title: `WHOLE MUD RECEIVED (${vu.toUpperCase()})`, columns: cols, rows, foot, fmt }, { title: 'MONTHLY SUMMARY', columns: mCols, rows: mRows, fmt: ['@', '0', vf, vf, mny, mny] }],
  };
}
