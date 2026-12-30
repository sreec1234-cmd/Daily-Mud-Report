'use strict';
/* global api, S1, can, ask, loginScreen, downloadBytes */

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const main = $('#main');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const blank = (v) => v === undefined || v === null || v === '';
const n = (v) => (blank(v) || Number.isNaN(Number(v)) ? 0 : Number(v));
const fmt = (v, d = 2) => (blank(v) ? '' : Number(v).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: d }));
// Costs with the decimals chosen for the well (Well configuration → Decimal), else 2.
const money = (v) => fmtCost(Number(v || 0));

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = typeof msgUnits === 'function' ? msgUnits(msg) : msg;
  t.className = `toast${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2500);
}
async function call(method, ...args) {
  try {
    return await api.db(method, ...args);
  } catch (err) {
    toast(err.message, true);
    err.shown = true;
    throw err;
  }
}

// Read every [data-f] input inside root into an object.
function readForm(root) {
  const out = {};
  for (const el of $$('[data-f]', root)) out[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value;
  return out;
}
// A number in a box without the noise of a unit conversion (1809.9999999999998 → 1810).
const numIn = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? v : String(+Number(v).toPrecision(12)));
const field = (label, name, value, { type = 'text', cls = '', list = '', step = 'any' } = {}) => `
  <div class="${cls}"><label>${esc(label)}</label>
  <input data-f="${name}" type="${type}" ${type === 'number' ? `step="${step}"` : ''} value="${esc(type === 'number' ? numIn(value) : value)}" ${list ? `list="${list}"` : ''}></div>`;

// ---------- state ----------
const state = {
  view: 'reports',
  settings: {},
  wellId: Number(localStorage.getItem('wellId')) || null,
  dirty: false,
};

function confirmLeave() {
  if (!state.dirty) return true;
  if (!confirm('You have unsaved changes on this page. Leave without saving?')) return false;
  state.dirty = false;
  return true;
}
window.addEventListener('beforeunload', (e) => { if (state.dirty) e.returnValue = ''; });

const VIEWS = () => ({ dashboard: viewDashboard, reports: viewReports, report: viewReport, wells: viewWells, well: viewWell, products: viewProducts, settings: viewSettings, ...window.S1VIEWS });
const NAV_OF = (view) => (view === 'report' ? 'reports' : view === 'well' ? 'wells' : view.startsWith('s2-') ? 'reports' : (window.S1NAV && window.S1NAV[view]) || view);
function go(view, arg) {
  if (!confirmLeave()) return;
  const fn = VIEWS()[view];
  if (!fn) { toast(`Unknown screen ${view}`, true); return; }
  state.view = view;
  // Drill string, BHA and casing screens belong to the daily report: once a report is started or opened they open as
  // tabs in the same window, above the report, and they are gone when the user leaves daily reporting.
  if (view === 'report') state.repArg = arg || {};
  const s2ctx = (view === 'report' || view.startsWith('s2-')) && state.repArg;
  if (!(view === 'report' || view.startsWith('s2-'))) state.repArg = null;
  $$('.nav').forEach((b) => { const on = b.dataset.view === NAV_OF(view); b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (window.Shell) window.Shell.view(view);
  main.scrollTop = 0;
  Promise.resolve(fn(arg)).then(() => { if (s2ctx && state.view === view) reportTabs(view); if (window.Shell && state.view === view) window.Shell.shown(view); }).catch((err) => {
    if (!err.shown) toast(err.message, true);
    console.error(err);
  });
}
$$('.nav').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

const REPORT_TABS = [
  ['report', 'Daily report'], ['s2-bha', 'BHA Master & well BHAs'],
  ['s2-drillstring', 'Drill String Master'], ['s2-casing', 'Casing Master'], ['s2-recap', 'RECAP'], ['s2-dmr', 'GENERATE DMR'],
];
function reportTabs(view) {
  const a = state.repArg || {};
  const bar = document.createElement('div');
  bar.className = 'tabs reptabs';
  bar.id = 'repTabs';
  bar.innerHTML = REPORT_TABS.map(([v, l]) => `<button data-rt="${v}" class="${v === view ? 'on' : ''}">${esc(l)}</button>`).join('');
  main.prepend(bar);
  // Build 97: Save report stays in sight: it sits at the end of the tab strip, which does not scroll away.
  if (view === 'report' && $('#save')) {
    const acts = document.createElement('div');
    acts.className = 'reptabs-acts';
    acts.append($('#dirty'), $('#save'));
    bar.append(acts);
  }
  $$('[data-rt]', bar).forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.rt;
      if (v === view) return;
      if (v === 'report') go('report', a.id ? { id: a.id } : a);
      else if (v === 's2-recap') go(v, { wellId: state.wellId || a.wellId });
      else if (v === 's2-dmr') go(v, { id: a.id, wellId: state.wellId || a.wellId });
      else go(v);
    };
  });
  // The BHA and master screens have a button back to the report they were opened from.
  const head = view !== 'report' && $('.page-head', main);
  if (head) {
    const b = document.createElement('button');
    b.className = 'btn'; b.id = 'backToReport'; b.textContent = '← Back to report';
    b.onclick = () => go('report', a.id ? { id: a.id } : a);
    const sp = $('.spacer', head);
    if (sp) sp.after(b); else head.append(b);
  }
}

// ---------- theme ----------
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch (_) { /* ignore */ }
}
applyTheme((() => { try { return localStorage.getItem('theme'); } catch (_) { return null; } })() || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

// ---------- Dashboard ----------
const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)'];

// Small dependency-free SVG chart: lines (and optional bars) over report dates.
function chart({ title, unit = '', labels, series, bars = null, height = 190 }) {
  const W = 520; const H = height; const L = 46; const R = 12; const T = 14; const B = 26;
  const all = [...series.flatMap((s0) => s0.values), ...(bars ? bars.values : [])].filter((v) => !blank(v));
  const legend = [...(bars ? [{ name: bars.name, color: 'var(--cbar)' }] : []), ...series.map((s0, i) => ({ name: s0.name, color: s0.color || COLORS[i] }))];
  const head = `<div class="chart-head"><b>${esc(title)}</b>${unit ? ` <span class="muted">(${esc(unit)})</span>` : ''}
    <span class="legend">${legend.length > 1 ? legend.map((l) => `<i style="background:${l.color}"></i>${esc(l.name)}`).join('') : ''}</span></div>`;
  if (!all.length) return `<div class="panel chart">${head}<div class="empty" style="padding:50px 0">No data yet</div></div>`;
  let min = Math.min(...all); let max = Math.max(...all);
  if (bars) min = Math.min(0, min);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08; if (!bars || min !== 0) min -= pad; max += pad;
  const nX = labels.length;
  const x = (i) => L + (nX === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (nX - 1));
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const ticks = [0, 1, 2, 3, 4].map((k) => min + (k * (max - min)) / 4);
  const tf = (v) => (Math.abs(max - min) >= 50 ? Math.round(v).toLocaleString() : v.toFixed(1));
  const every = Math.max(1, Math.ceil(nX / 7));
  let svg = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${tf(t)}</text>`).join('');
  svg += labels.map((lb, i) => (i % every === 0 || i === nX - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(lb)}</text>` : '')).join('');
  if (bars) {
    const bw = Math.max(3, Math.min(26, ((W - L - R) / nX) * 0.6));
    svg += bars.values.map((v, i) => (blank(v) ? '' : `<rect x="${x(i) - bw / 2}" y="${Math.min(y(v), y(0))}" width="${bw}" height="${Math.abs(y(0) - y(v))}" style="fill:var(--cbar)"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></rect>`)).join('');
  }
  series.forEach((s0, si) => {
    const col = s0.color || COLORS[si];
    const pts = s0.values.map((v, i) => (blank(v) ? null : [x(i), y(v), v, i])).filter(Boolean);
    if (pts.length > 1) svg += `<polyline fill="none" style="stroke:${col}" stroke-width="2" stroke-linejoin="round" points="${pts.map((p0) => `${p0[0]},${p0[1]}`).join(' ')}"/>`;
    svg += pts.map((p0) => `<circle cx="${p0[0]}" cy="${p0[1]}" r="3" style="fill:${col}"><title>${esc(labels[p0[3]])} ${esc(s0.name)}: ${esc(fmt(p0[2]))}</title></circle>`).join('');
  });
  return `<div class="panel chart">${head}<svg viewBox="0 0 ${W} ${H}">${svg}</svg></div>`;
}

// Money on the daily reporting screens is shown in the well's reporting currency (Well management → Currency
// settings), falling back to its default currency and then to the program setting.
async function wellCurrency(wellId) {
  try {
    const c = await call('getWellCurrency', wellId);
    if (c && c.config) return c.config.reporting_currency || c.config.default_currency || state.settings.currency;
  } catch (_) { /* no Stage 1 configuration for this well */ }
  return state.settings.currency;
}

async function viewDashboard() {
  const wells = await call('listWells');
  if (!wells.length) {
    main.innerHTML = `<h1>Dashboard</h1>
      <div class="panel empty">Welcome. Start by checking your <b>Product list</b> prices, then create a well and its first daily report.<br><br>
      <button class="btn primary" id="toWell">Create a well</button> ${can('edit') ? '<button class="btn" id="wfImp" title="Add the well of a .dmrwell file, to check its reports">⤒ Import well file</button>' : ''}</div>`;
    $('#toWell').onclick = () => go('well', null);
    if ($('#wfImp')) $('#wfImp').onclick = () => importWellFile();
    return;
  }
  if (!wells.some((w) => w.id === state.wellId)) state.wellId = wells[0].id;
  const [d, recent, cur] = await Promise.all([call('dashboard', state.wellId), call('recentReports', 8), wellCurrency(state.wellId)]);
  const s = { ...state.settings, currency: cur };
  const { well, series, latest, stock } = d;
  const labels = series.map((r) => `#${r.report_no}`);
  const col = (k) => series.map((r) => r[k]);
  const spud = well.spud_date && latest ? Math.round((new Date(latest.report_date) - new Date(well.spud_date)) / 86400000) : null;
  const card = (k, v, sub = '') => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const dash = '–';

  const stockRows = stock
    .map((x) => ({ ...x, days: x.used_today > 0 ? x.closing / x.used_today : null }))
    // Negative stock first, then the products that will run out soonest.
    .sort((a, b) => (b.closing < 0) - (a.closing < 0) || (a.days ?? 1e9) - (b.days ?? 1e9) || a.name.localeCompare(b.name));

  main.innerHTML = `
    <div class="toolbar">
      <h1 style="margin:0">Dashboard</h1><span class="spacer"></span>
      <div style="width:260px"><select id="wellSel">${wells.map((w) => `<option value="${w.id}" ${w.id === state.wellId ? 'selected' : ''}>${esc(w.name)}${w.rig_name ? ` (${esc(w.rig_name)})` : ''}</option>`).join('')}</select></div>
      ${latest ? '<button class="btn" id="openLatest">Open latest report</button>' : ''}
      <button class="btn primary" id="newRep">+ New daily report</button>
    </div>
    <div class="sub">${esc(well.name)}${well.rig_name ? ` · Rig ${esc(well.rig_name)}` : ''}${well.field ? ` · ${esc(well.field)}` : ''}${well.operator ? ` · ${esc(well.operator)}` : ''}
      ${latest ? ` · Latest report #${latest.report_no} on ${esc(latest.report_date)}${latest.activity ? `: ${esc(latest.activity)}` : ''}` : ''}</div>

    ${!latest ? '<div class="panel empty">No reports for this well yet. Click "New daily report" to start.</div>' : `
    <div class="cards">
      ${card(`Depth MD (${esc(s.depth_unit)})`, fmt(latest.md, 0) || dash, latest.hole_size ? `${esc(latest.hole_size)} section` : '')}
      ${card('Reports', series.length, spud !== null ? `Day ${spud} since spud` : '')}
      ${card(`Mud weight (${esc(s.mw_unit)})`, fmt(latest.mw) || dash, esc(latest.mud_type || ''))}
      ${card('PV / YP', `${fmt(latest.pv) || dash} / ${fmt(latest.yp) || dash}`, latest.fv ? `FV ${fmt(latest.fv)} s/qt` : '')}
      ${card('API fluid loss', fmt(latest.api_fl) || dash, 'ml/30 min')}
      ${card(`Daily cost (${esc(s.currency)})`, money(latest.daily_cost))}
      ${card(`Cumulative cost (${esc(s.currency)})`, money(latest.cum_cost))}
      ${card(`Active volume (${esc(s.volume_unit)})`, fmt(latest.active, 1) || dash, `Cum. losses ${fmt(latest.cum_losses, 1) || 0} ${esc(s.volume_unit)}`)}
    </div>
    <div class="charts">
      ${chart({ title: 'Depth progress', unit: s.depth_unit, labels, series: [{ name: 'MD', values: col('md') }] })}
      ${chart({ title: 'Mud weight', unit: s.mw_unit, labels, series: [{ name: 'MW', values: col('mw') }] })}
      ${chart({ title: 'Rheology', unit: 'PV cP · YP lb/100ft²', labels, series: [{ name: 'PV', values: col('pv') }, { name: 'YP', values: col('yp') }] })}
      ${chart({ title: 'Fluid loss and solids', labels, series: [{ name: 'API FL ml', values: col('api_fl') }, { name: 'Solids %', values: col('solids') }] })}
      ${chart({ title: 'Mud cost', unit: s.currency, labels, bars: { name: 'Daily', values: col('daily_cost') }, series: [{ name: 'Cumulative', values: col('cum_cost') }] })}
      ${chart({ title: 'Volumes', unit: s.volume_unit, labels, bars: { name: 'Daily losses', values: col('losses') }, series: [{ name: 'Active', values: col('active') }, { name: 'Cum. losses', values: col('cum_losses'), color: 'var(--danger)' }] })}
    </div>
    <div class="two">
      <div class="panel" style="padding:0"><div style="padding:12px 16px 4px"><h2>Product stock on location</h2>
        <div class="sub" style="margin:0 0 8px">As of report #${latest.report_no}. "Days left" assumes the same usage as the latest day.</div></div>
        ${stockRows.length ? `<table><thead><tr><th>Product</th><th>Unit</th><th class="num">Closing stock</th><th class="num">Used latest day</th><th class="num">Days left</th><th class="num">Cum. used</th><th class="num">Cum. cost</th></tr></thead><tbody>
        ${stockRows.map((x) => `<tr><td>${esc(x.name)} <span class="muted">${esc(x.code)}</span></td><td>${esc(x.unit || '')}</td>
          <td class="num ${x.closing < 0 ? 'neg' : ''}">${fmt(x.closing)}</td><td class="num">${fmt(x.used_today) || ''}</td>
          <td class="num">${x.closing < 0 ? '<span class="badge warn">Negative</span>' : x.days === null ? '' : x.days < 2 ? `<span class="badge warn">${fmt(x.days, 1)}</span>` : fmt(x.days, 1)}</td>
          <td class="num">${fmt(x.cum_used)}</td><td class="num">${money(x.cum_cost)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No products received or used on this well yet.</div>'}
      </div>
    </div>`}
    <div class="panel" style="padding:0"><div style="padding:12px 16px 4px"><h2>Recently edited reports, all wells</h2></div>
      <table><thead><tr><th>Well</th><th>Rig</th><th>No.</th><th>Date</th><th class="num">MD</th><th>Activity</th><th>Last edited</th></tr></thead><tbody>
      ${recent.map((r) => `<tr class="clickable" data-id="${r.id}"><td><b>${esc(r.well_name)}</b></td><td>${esc(r.rig_name || '')}</td><td>${r.report_no}</td><td>${esc(r.report_date)}</td><td class="num">${fmt(r.md, 0)}</td><td>${esc(r.activity || '')}</td><td>${esc(r.updated_at)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No reports yet.</td></tr>'}
      </tbody></table></div>`;

  $('#wellSel').onchange = (e) => { state.wellId = Number(e.target.value); localStorage.setItem('wellId', state.wellId); viewDashboard(); };
  $('#newRep').onclick = () => go('report', { wellId: state.wellId });
  if (latest) $('#openLatest').onclick = () => go('report', { id: latest.id });
  $$('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => go('report', { id: Number(tr.dataset.id) })));
}

// ---------- Daily reports list ----------
async function viewReports() {
  const wells = await call('listWells');
  if (!wells.length) {
    main.innerHTML = `<h1>Daily reports</h1>
      <div class="panel empty">No wells yet. Create a well first, then you can start daily reports for it.<br><br>
      <button class="btn primary" id="toWell">Create a well</button> ${can('edit') ? '<button class="btn" id="wfImp" title="Add the well of a .dmrwell file, to check its reports">⤒ Import well file</button>' : ''}</div>`;
    $('#toWell').onclick = () => go('well', null);
    if ($('#wfImp')) $('#wfImp').onclick = () => importWellFile();
    return;
  }
  if (!wells.some((w) => w.id === state.wellId)) state.wellId = wells[0].id;
  const [reports, cur] = await Promise.all([call('listReports', state.wellId), wellCurrency(state.wellId)]);
  const s = { ...state.settings, currency: cur };
  main.innerHTML = `
    <h1>Daily reports</h1>
    <div class="sub">Pick a well to see its reports. Click a report to open, view and edit it.</div>${WELL_FILE_NOTES}
    <div class="toolbar">
      <div style="width:260px"><select id="wellSel">${wells.map((w) => `<option value="${w.id}" ${w.id === state.wellId ? 'selected' : ''}>${esc(w.name)}${w.rig_name ? ` (${esc(w.rig_name)})` : ''}</option>`).join('')}</select></div>
      <button class="btn" id="wfDown" title="Everything of this well in one file: a backup, or to open on another computer">⤓ Download well file</button>
      ${can('edit') ? '<button class="btn" id="wfImp" title="Add the well of a .dmrwell file, to check its reports">⤒ Import well file</button>' : ''}
      <span class="spacer"></span>
      <button class="btn primary" id="newRep">+ New daily report</button>
    </div>
    <div class="panel" style="padding:0">
    ${reports.length ? `<table>
      <thead><tr><th>No.</th><th>Date</th><th>Section</th><th class="num">MD (${esc(s.depth_unit)})</th><th class="num">MW (${esc(s.mw_unit)})</th><th>Mud type</th><th>Activity</th><th class="num">Daily cost (${esc(s.currency)})</th><th>Last edited</th></tr></thead>
      <tbody>${reports.map((r) => `<tr class="clickable" data-id="${r.id}">
        <td><b>${r.report_no}</b></td><td>${esc(r.report_date)}</td><td>${esc(r.hole_size || '')}</td>
        <td class="num">${fmt(r.md, 0)}</td><td class="num">${fmt(r.mw)}</td><td>${esc(r.mud_type || '')}</td>
        <td>${esc(r.activity || '')}</td><td class="num">${money(r.daily_cost)}</td><td>${esc(r.updated_at)}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No reports for this well yet. Click "New daily report" to start report #1.</div>'}
    </div>`;
  $('#wfDown').onclick = () => downloadWellFile(state.wellId, $('#wfDown'));
  if ($('#wfImp')) $('#wfImp').onclick = () => importWellFile();
  $('#wellSel').onchange = (e) => { state.wellId = Number(e.target.value); localStorage.setItem('wellId', state.wellId); viewReports(); };
  $('#newRep').onclick = () => go('report', { wellId: state.wellId });
  $$('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => go('report', { id: Number(tr.dataset.id) })));
}

// ---------- Previous / next day (Build 89) ----------
// A day switcher for the daily report and GENERATE DMR: ‹ Previous day, a list of every report of the well (latest
// first: number, date, mud type) and Next day ›. Order is by date, then report number, like the report list.
// Alt+← and Alt+→ do the same. onPick(id) opens the chosen report; unsaved changes are asked about first.
const dayLabel = (d) => { const t = new Date(`${d}T00:00:00Z`); return Number.isNaN(t.getTime()) ? String(d || '') : t.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
async function dayNav(host, wellId, currentId, onPick) {
  if (!host || !wellId) return;
  const list = await api.db('listReports', wellId).catch(() => []);
  const i = list.findIndex((r) => r.id === currentId);
  // list is latest first: the previous day is the next entry, the next day the one before.
  const prev = i >= 0 ? list[i + 1] : list[0];
  const next = i > 0 ? list[i - 1] : null;
  host.innerHTML = `<div class="day-nav" title="Switch to another day's report (Alt+← / Alt+→)">
    <button class="btn sm" type="button" data-day="prev" ${prev ? `title="Report #${esc(prev.report_no)} · ${esc(dayLabel(prev.report_date))}"` : 'disabled title="No earlier report"'}>‹ Previous day</button>
    <select data-day="pick" aria-label="Report day">${i < 0 ? '<option value="" selected>New report (not saved)</option>' : ''}${list.map((r) => `<option value="${r.id}" ${r.id === currentId ? 'selected' : ''}>#${esc(r.report_no)} · ${esc(dayLabel(r.report_date))}${r.mud_type ? ` · ${esc(r.mud_type)}` : ''}</option>`).join('')}</select>
    <button class="btn sm" type="button" data-day="next" ${next ? `title="Report #${esc(next.report_no)} · ${esc(dayLabel(next.report_date))}"` : 'disabled title="No later report"'}>Next day ›</button></div>`;
  const sel = $('[data-day="pick"]', host);
  // Choosing a day is not an edit of the report: keep it out of the page's unsaved-changes tracking.
  ['input', 'change'].forEach((t) => sel.addEventListener(t, (e) => e.stopPropagation()));
  const pick = (id) => { if (id && id !== currentId) onPick(id); };
  $('[data-day="prev"]', host).onclick = () => pick(prev && prev.id);
  $('[data-day="next"]', host).onclick = () => pick(next && next.id);
  sel.onchange = () => {
    const id = Number(sel.value);
    if (state.dirty && !confirmLeave()) { sel.value = String(currentId || ''); return; }
    pick(id);
  };
  const view = state.view;
  window.onkeydown = (e) => {
    if (state.view !== view || !e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft' && prev) { e.preventDefault(); pick(prev.id); }
    if (e.key === 'ArrowRight' && next) { e.preventDefault(); pick(next.id); }
  };
}

// ---------- Planned and actual costs (Build 91) ----------
// Two groups under the cost cards: the hole section of the report and the whole well. Actual = products and mud
// (13.0, 14.0) + mud engineer service and daily services (18.0), to this report.
// Planned and actual cost as two bars on one scale. The planned cost is a line through both, so an actual cost that is
// too high crosses it; the words and the arrow say the same without the colour.
function costBars(planned, actual, d) {
  const top = Math.max(planned, actual, 0) || 1;
  const w = (v) => `${(Math.min(Math.max(v, 0), top) / top * 100).toFixed(2)}%`;
  const cls = d > 0 ? 'over' : d < 0 ? 'under' : 'even';
  const text = d > 0 ? '▲ Actual cost is HIGHER than planned' : d < 0 ? '▼ Actual cost is LOWER than planned' : '● Actual cost is equal to the planned cost';
  const row = (k, fill) => `<div class="pb-k">${k}</div><div class="pb-track">${fill}<i class="pb-line" style="left:${w(planned)}"></i></div>`;
  return `<div class="plan-bars ${cls}">
    <div class="pb-head"><span class="pb-tag">${text}</span>${planned > 0 ? `<span class="pb-pct">${fmt(actual / planned * 100, 1)} % of the planned cost</span>` : ''}</div>
    <div class="pb-rows" aria-hidden="true">
      ${row('Planned', `<i class="pb-plan" style="width:${w(planned)}"></i>`)}
      ${row('Actual', `<i class="pb-act" style="width:${w(Math.min(actual, planned))}"></i>${d > 0 ? `<i class="pb-over" style="left:${w(planned)};right:0"></i>` : ''}`)}
    </div></div>`;
}
function costPlan(host, report, sectionOf) {
  let C = null; let now = null; let seq = 0;
  const cur = () => (C.currency ? ` ${C.currency}` : '');
  const card = (k, v, sub = '', cls = '') => `<div class="card"><div class="k">${esc(k)}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const group = (g, id, title, name) => {
    // Today's figures as typed: the difference with the saved ones goes to the section of the report.
    const mud = g.before.mud + g.today.mud + (now ? now.mud - C.well.today.mud : 0);
    const svc = g.before.services + g.today.services + (now ? now.services - C.well.today.services : 0);
    const actual = mud + svc; const has = g.planned !== null;
    const d = has ? actual - g.planned : 0; const zero = Math.abs(d) < 0.0005;
    const pct = has && g.planned > 0 ? ` (${fmt(Math.abs(d) / g.planned * 100, 1)} % of plan)` : '';
    const arrow = !has || zero ? '' : `<span class="plan-arrow" aria-hidden="true">${d > 0 ? '▲' : '▼'}</span> `;
    const edit = can('edit') ? `<button class="link" type="button" data-plan>${has ? 'Change' : 'Enter the planned cost'}</button>` : '';
    return `<div class="plan-group" id="${id}"><div class="plan-t">${esc(title)}</div><div class="cards">
      ${card(`${name} cost, planned`, has ? `${money(g.planned)}${esc(cur())}` : '–', `${g.from_sections ? 'sum of the sections · ' : ''}${edit}`)}
      ${card(`${name} cost, actual`, `${money(actual)}${esc(cur())}`, `products and mud ${money(mud)} · engineering and services ${money(svc)}`)}
      ${card(!has || zero ? 'Over / under plan' : d > 0 ? 'Over plan' : 'Under plan', has ? `${arrow}${zero || d < 0 ? '' : '+'}${money(Math.abs(d))}${esc(cur())}` : '–', has ? `${zero ? 'on plan' : d > 0 ? 'over the planned cost' : 'left of the planned cost'}${pct}` : 'needs the planned cost', !has || zero ? '' : d > 0 ? 'over' : 'under')}
    </div>${has ? costBars(g.planned, actual, zero ? 0 : d) : ''}</div>`;
  };
  const draw = () => {
    if (!C) return;
    host.innerHTML = `<div class="plan">${group(C.section, 'planSec', C.section.label ? `Section ${C.section.label}` : 'No hole section on this report', 'Section')}${group(C.well, 'planWell', 'Whole well', 'Well')}</div>`;
    $$('[data-plan]', host).forEach((b) => { b.onclick = () => plannedCostDialog(report.well_id, load); });
  };
  async function load() {
    const n = ++seq;
    const r = await call('reportCosts', report.id, sectionOf() ? Number(sectionOf()) : null);
    if (n === seq) { C = r; draw(); }
  }
  load().catch(() => {});
  return { load: () => load().catch(() => {}), live: (mud, services) => { now = { mud, services }; draw(); } };
}
async function plannedCostDialog(wellId, onSaved) {
  const P = await call('getPlannedCosts', wellId);
  const cur = P.currency ? ` (${P.currency})` : '';
  const hint = P.sections.some((s) => s.programme !== null);
  openModal({
    title: 'Planned costs',
    body: `<p class="muted small" style="margin-top:0">Compared with the actual cost to date: products, whole mud received, mud engineer service and daily services. Give the planned costs on the same basis.</p>
      <div class="field" style="max-width:260px;margin-bottom:12px"><label>Total well cost, planned${esc(cur)}</label><input type="number" min="0" step="any" id="pcWell" value="${esc(P.well ?? '')}"><div class="hint" id="pcSum"></div></div>
      ${P.sections.length ? `<table class="edit"><thead><tr><th>Hole section</th><th class="num">Planned cost${esc(cur)}</th>${hint ? '<th>Products cost in the mud programme</th>' : ''}</tr></thead><tbody>
        ${P.sections.map((s) => `<tr><td>${esc(s.label)}</td><td class="num"><input type="number" min="0" step="any" data-pc="${s.id}" value="${esc(s.planned ?? '')}"></td>${hint ? `<td>${s.programme === null ? '' : `${money(s.programme)} <button class="btn sm" type="button" data-use="${s.id}" data-v="${s.programme}">Use</button>`}</td>` : ''}</tr>`).join('')}</tbody></table>` : '<div class="notice">This well has no hole sections yet: import the drilling programme, or add one in the Report header.</div>'}`,
    buttons: [{ label: 'Cancel' }, 'spacer', { label: 'Save', cls: 'primary', onClick: async (m) => {
      const v = (el) => (el.value === '' ? null : Number(el.value));
      await call('savePlannedCosts', wellId, { well: v($('#pcWell', m.body)), sections: Object.fromEntries($$('[data-pc]', m.body).map((el) => [el.dataset.pc, v(el)])) });
      toast('Planned costs saved');
      await onSaved();
    } }],
    onOpen: (m) => {
      const sum = () => {
        const xs = $$('[data-pc]', m.body).filter((el) => el.value !== '');
        $('#pcSum', m.body).textContent = xs.length ? `Sections added up: ${money(xs.reduce((a, el) => a + n(el.value), 0))}${xs.length < P.sections.length ? ` (${xs.length} of ${P.sections.length} sections)` : '. Used when the well cost is blank.'}` : '';
      };
      m.body.addEventListener('input', sum);
      $$('[data-use]', m.body).forEach((b) => { b.onclick = () => { $(`[data-pc="${b.dataset.use}"]`, m.body).value = b.dataset.v; sum(); }; });
      sum();
    },
  });
}

// ---------- Report editor ----------
const unitLabel = (u) => ({ mw: state.settings.mw_unit, depth: state.settings.depth_unit, vol: state.settings.volume_unit }[u] || u);
const VOLUME_ROWS = [
  ['active', 'Active system'], ['reserve', 'Reserve pits'], ['hole', 'Hole volume'],
  ['built', 'Mud built'], ['received', 'Mud received'], ['dumped', 'Dumped'],
  ['loss_downhole', 'Losses downhole'], ['loss_surface', 'Losses surface'], ['loss_sce', 'Losses solids control'],
];

async function viewReport({ id, wellId, tab }) {
  const report = id ? await call('getReport', id) : await call('newReportTemplate', wellId);
  const well = await call('getWell', report.well_id);
  const products = await call('listProducts');
  const inv = await call('inventory', report.well_id, report.id || null);
  state.wellId = report.well_id;
  localStorage.setItem('wellId', state.wellId);

  // Opening stock and prior cumulative cost.
  const invById = Object.fromEntries(inv.map((x) => [x.product_id, x]));
  const savedDailyCost = (report.usage || []).reduce((a, u) => a + n(u.used) * n(u.price), 0);
  const priorCum = inv.reduce((a, x) => a + n(x.cum_cost), 0) - savedDailyCost;

  // Products shown: everything used/received on this report plus anything with stock on location.
  const usage = (report.usage || []).map((u) => ({ product_id: u.product_id, received: u.received, used: u.used, returned: u.returned, unit_price: u.unit_price }));
  for (const x of inv) {
    if (Math.abs(n(x.opening)) > 1e-9 && !usage.some((u) => u.product_id === x.product_id)) {
      usage.push({ product_id: x.product_id, received: '', used: '', returned: '', unit_price: null });
    }
  }
  const vol = report.volumes || {};
  const s = { ...state.settings, currency: await wellCurrency(report.well_id) };
  // Hole sections: from the drilling programme (added the first time), plus sections added here (sidetracks).
  await loadUnits(report.well_id);
  let holeSecs = (await call('reportHoleSections', report.well_id)).sections;
  // No section on the report yet: the section holding the report MD (a sidetrack, added later, wins over its parent);
  // without an MD, the first section.
  const pickSection = (md) => {
    if (!holeSecs.length) return null;
    if (md === null || md === undefined || md === '') return holeSecs[0];
    const m = Number(md);
    const inside = holeSecs.filter((x) => x.start_depth !== null && x.end_depth !== null && m >= x.start_depth - 1e-6 && m <= x.end_depth + 1e-6);
    if (inside.length) return inside[inside.length - 1];
    const above = holeSecs.filter((x) => x.start_depth !== null && x.start_depth <= m);
    return above.length ? above[above.length - 1] : holeSecs[0];
  };
  let autoSection = null;
  if (!report.section_id) { autoSection = pickSection(report.md); if (autoSection) report.section_id = autoSection.id; }
  const secOptions = () => `<option value="">(none)</option>${holeSecs.map((sec) => `<option value="${sec.id}" ${sec.id === report.section_id ? 'selected' : ''}>${esc(sec.hole_size)}${sec.mud_system ? ` · ${esc(sec.mud_system)}` : ''}</option>`).join('')}`;
  const productById = Object.fromEntries(products.map((p) => [p.id, p]));

  main.innerHTML = `<div id="rep">
    <div class="toolbar">
      <button class="btn" id="back">← All reports</button>
      <div id="hdrDay"></div>
      <span class="spacer"></span>
      <span class="dirty-flag hidden" id="dirty">Unsaved changes</span>
      ${report.id ? '<button class="btn danger" id="del">Delete report</button>' : ''}
      <button class="btn primary" id="save">Save report</button>
    </div>
    <h1>${esc(well.name)} · Report #<span id="hNo">${esc(report.report_no)}</span></h1>
    <div class="sub">${report.id ? `Created ${esc(report.created_at)} · last edited ${esc(report.updated_at)}` : 'New report, not saved yet'}${well.rig_name ? ` · Rig ${esc(well.rig_name)}` : ''}${well.field ? ` · ${esc(well.field)}` : ''}</div>

    <div class="cards rep-cards">
      <div class="card" title="Products and whole mud received (13.0 Daily transaction)"><div class="k">Daily cost</div><div class="v" id="cDaily">0</div><div class="s">products and mud</div></div>
      <div class="card" title="Products and whole mud received (13.0 Daily transaction)"><div class="k">Cumulative cost</div><div class="v" id="cCum">0</div><div class="s">products and mud</div></div>
      <div class="card hidden"><div class="k">Circulating volume</div><div class="v" id="cVol">0</div></div>
    </div>
    ${report.id ? '<div id="costPlan"></div>' : ''}

    <div class="panel" id="hdr">
      <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0">Report header</h2></div>
      <div class="grid">
        ${field('Report no.', 'report_no', report.report_no, { type: 'number', step: '1' })}
        ${field('Date', 'report_date', report.report_date, { type: 'date' })}
        <div><label>Hole section</label><div style="display:flex;gap:6px"><select data-f="section_id" id="secSel">${secOptions()}</select>
          <button class="btn sm" id="addHole" type="button" title="Add a section, for example a sidetrack">+ Add</button></div>
          <div class="hint" id="secHint">${autoSection ? `Filled in from the hole sections by the report MD${report.md !== null && report.md !== undefined ? ` (${esc(fmt(report.md, 0))} ${esc(s.depth_unit)})` : ''}. Save to keep it.` : holeSecs.length ? '' : 'No hole sections yet: import the drilling programme or add one.'}</div></div>
        ${field('Mud type', 'mud_type', report.mud_type, { list: 'mudTypes' })}
        ${report.id ? '<div id="hdrMe"></div>' : ''}
        <!-- Saved reports: MD, TVD, engineer and activity are entered in 1.0 Well information. -->
        <div ${report.id ? 'class="hidden"' : 'style="display:contents"'}>
        ${field(`MD (${s.depth_unit})`, 'md', report.md, { type: 'number' })}
        ${field(`TVD (${s.depth_unit})`, 'tvd', report.tvd, { type: 'number' })}
        ${field('Mud engineer', 'engineer', report.engineer)}
        ${field('Current activity', 'activity', report.activity, { cls: 'wide' })}
        </div>
      </div>
      <datalist id="mudTypes">${['WBM', 'KCl polymer', 'Salt saturated polymer', 'Spud mud', 'OBM', 'Low solids non-dispersed'].map((m) => `<option value="${m}">`).join('')}</datalist>
    </div>

    <div class="panel" id="secs">${report.id ? '<div class="muted">Loading report sections…</div>' : '<div class="notice">Save the report header first: sections 1.0 to 18.0 (well information, casing, open hole, bit, drill string, BHA, drilling parameters, time distribution, mud properties, mud pumps, solids control, product and fluid inventory) open as soon as the report is saved.</div>'}</div>

    <div class="panel hidden" id="vol"><!-- Volumes are not entered on this screen; data of older reports is kept as it is. -->
      <h2>Volumes (${esc(s.volume_unit)})</h2>
      <div class="grid">
        ${VOLUME_ROWS.map(([k, l]) => field(l, k, vol[k], { type: 'number' })).join('')}
        <div class="full"><label>Volume remarks</label><input data-f="remarks" value="${esc(vol.remarks)}"></div>
      </div>
    </div>

    <div class="panel hidden" id="prodPanel"><!-- Product usage is not entered on this screen; data of older reports is kept as it is. -->
      <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0">Product usage and stock</h2><span class="spacer"></span>
        <div style="width:300px"><select id="addProd"><option value="">+ Add product…</option>
          ${products.filter((p) => p.active).map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.code)})</option>`).join('')}</select></div></div>
      <table class="edit" id="usage"></table>
    </div>

    <div class="panel hidden" id="remPanel"><h2>Remarks</h2><textarea id="remarks" rows="4">${esc(report.remarks)}</textarea></div></div>`;

  // --- product usage table ---
  function priceOf(u) { return blank(u.unit_price) ? n(productById[u.product_id]?.unit_price) : n(u.unit_price); }
  function renderUsage() {
    const t = $('#usage');
    if (!usage.length) {
      t.innerHTML = '<tbody><tr><td class="empty">No products on this report yet. Use "Add product" to record received or used stock.</td></tr></tbody>';
      updateTotals();
      return;
    }
    t.innerHTML = `<thead><tr><th>Product</th><th>Unit</th><th class="num">Opening</th><th class="num">Received</th><th class="num">Used</th><th class="num">Returned</th><th class="num">Closing</th><th class="num">Price</th><th class="num">Daily cost</th><th class="num">Cum. used</th><th></th></tr></thead>
      <tbody>${usage.map((u, i) => {
        const p = productById[u.product_id] || {};
        const x = invById[u.product_id] || {};
        return `<tr data-i="${i}">
          <td>${esc(p.name)} <span style="color:var(--muted)">${esc(p.code)}</span></td>
          <td>${esc(p.unit || '')}${p.unit_size ? ` ${esc(p.unit_size)}` : ''}</td>
          <td class="num">${fmt(x.opening)}</td>
          <td class="num"><input data-u="received" type="number" step="any" value="${esc(u.received)}"></td>
          <td class="num"><input data-u="used" type="number" step="any" value="${esc(u.used)}"></td>
          <td class="num"><input data-u="returned" type="number" step="any" value="${esc(u.returned)}"></td>
          <td class="num" data-closing></td>
          <td class="num"><input data-u="unit_price" type="number" step="any" placeholder="${esc(fmt(p.unit_price))}" value="${esc(u.unit_price ?? '')}" title="Leave blank to use the price from the product list"></td>
          <td class="num" data-cost></td>
          <td class="num" data-cum></td>
          <td><button class="x" data-rm="${i}" title="Remove from this report">×</button></td></tr>`;
      }).join('')}</tbody>`;
    $$('[data-rm]', t).forEach((b) => b.addEventListener('click', () => { if (!askDelete('this product line from the report')) return; usage.splice(Number(b.dataset.rm), 1); markDirty(); renderUsage(); }));
    updateTotals();
  }
  $('#usage').addEventListener('input', (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (!tr || !e.target.dataset.u) return;
    usage[Number(tr.dataset.i)][e.target.dataset.u] = e.target.value;
    updateTotals();
  });
  $('#addProd').onchange = (e) => {
    const pid = Number(e.target.value);
    e.target.value = '';
    if (!pid) return;
    if (!usage.some((u) => u.product_id === pid)) usage.push({ product_id: pid, received: '', used: '', returned: '', unit_price: null });
    markDirty();
    renderUsage();
    $(`#usage tr[data-i="${usage.findIndex((u) => u.product_id === pid)}"] [data-u="used"]`)?.focus();
  };

  function updateTotals() {
    let daily = 0;
    $$('#usage tr[data-i]').forEach((tr) => {
      const u = usage[Number(tr.dataset.i)];
      const x = invById[u.product_id] || {};
      const closing = n(x.opening) + n(u.received) - n(u.used) - n(u.returned);
      const cost = n(u.used) * priceOf(u);
      const savedUsed = (report.usage || []).find((s0) => s0.product_id === u.product_id)?.used || 0;
      daily += cost;
      const cl = $('[data-closing]', tr);
      cl.textContent = fmt(closing);
      cl.className = `num${closing < 0 ? ' neg' : ''}`;
      $('[data-cost]', tr).textContent = money(cost);
      $('[data-cum]', tr).textContent = fmt(n(x.cum_used) - n(savedUsed) + n(u.used));
    });
    $('#cDaily').textContent = `${money(daily)} ${s.currency}`;
    $('#cCum').textContent = `${money(priorCum + daily)} ${s.currency}`;
    const v = readForm($('#vol'));
    $('#cVol').textContent = `${fmt(n(v.active) + n(v.hole), 1)} ${s.volume_unit}`;
  }

  // --- dirty tracking ---
  function markDirty() { state.dirty = true; $('#dirty').classList.remove('hidden'); }
  $('#rep').addEventListener('input', markDirty);
  $('#rep').addEventListener('change', markDirty);
  $('#vol').addEventListener('input', updateTotals);
  $('#hdr').addEventListener('input', (e) => { if (e.target.dataset.f === 'report_no') $('#hNo').textContent = e.target.value; });

  // --- actions ---
  // One save for the header and every section. strict (Validate & save): nothing is saved while a section has errors.
  let sec = null;
  async function save(strict = false) {
    if (strict && sec) {
      const nErr = await sec.validate();
      if (nErr) { toast(`${nErr} problems to correct before saving (see Checks)`, true); return; }
    }
    const payload = {
      ...readForm($('#hdr')),
      id: report.id,
      well_id: report.well_id,
      remarks: $('#remarks').value,
    };
    const newId = await call('saveReport', payload);
    if (sec) await sec.save(strict);
    state.dirty = false;
    toast(`Report #${payload.report_no} ${strict ? 'validated and saved' : 'saved'}`);
    go('report', { id: newId, tab: sec ? sec.tab() : undefined });
  }
  $('#save').onclick = () => save().catch(() => {});
  document.onkeydown = (e) => {
    if (state.view === 'report' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save().catch(() => {}); }
  };
  $('#back').onclick = () => go('reports');
  // Previous / next day keep the open section (for example 10.0 Mud properties).
  const toDay = (rid) => go('report', { id: rid, tab: sec ? sec.tab() : tab });
  dayNav($('#hdrDay'), report.well_id, report.id || null, toDay);
  if (report.id) {
    $('#del').onclick = async () => {
      if (!confirm(`Delete report #${report.report_no} (${report.report_date})? This cannot be undone.`)) return;
      await call('deleteReport', report.id);
      state.dirty = false;
      toast('Report deleted');
      go('reports');
    };
  }

  // Add a hole section, for example a sidetrack, and use it on this report.
  $('#addHole').onclick = async () => {
    const cur = holeSecs.find((x) => String(x.id) === $('#secSel').value);
    const n = holeSecs.filter((x) => /\bST\d*\b/i.test(x.hole_size)).length + 1;
    const v = await ask('Add hole section', [
      { k: 'name', label: 'Section name', req: true, help: 'For a sidetrack, for example 8-1/2" ST1.' },
      { k: 'sidetrack', label: 'Sidetrack', type: 'check' },
      { k: 'start_md_m', label: 'Start / kick-off MD', type: 'number', q: 'depth' }, { k: 'end_md_m', label: 'Planned end MD', type: 'number', q: 'depth' },
      { k: 'casing_size', label: 'Casing / liner size' }, { k: 'mud_system', label: 'Mud system' },
    ], { name: cur ? `${String(cur.hole_size).replace(/\s*ST\d*$/i, '')} ST${n}` : '', sidetrack: true, mud_system: cur ? cur.mud_system : '' }, 'Add section');
    if (!v) return;
    const id = await call('addHoleSection', report.well_id, v);
    holeSecs = (await call('reportHoleSections', report.well_id)).sections;
    report.section_id = id;
    $('#secSel').innerHTML = secOptions();
    $('#secHint').textContent = 'Section added. Save the report to keep it on this report.';
    markDirty();
    toast(`Section ${v.name} added`);
  };

  renderUsage();
  state.dirty = false;
  // Build 91: planned and actual cost of the section and the well, following what is typed and the section chosen.
  const plan = report.id ? costPlan($('#costPlan'), report, () => $('#secSel').value || null) : null;
  if (plan) $('#secSel').addEventListener('change', () => plan.load());
  if (report.id) {
    sec = await mountReportSections($('#secs'), { id: report.id, tab, onDirty: markDirty, meHost: $('#hdrMe'), onValidateSave: () => save(true).catch(() => {}),
      // 13.0 Product inventory: daily and cumulative cost follow the consumption as it is entered.
      onCost: (daily, before, services) => { plan.live(daily, services); $('#cDaily').textContent = `${money(daily)} ${s.currency}`; $('#cCum').textContent = `${money(before + daily)} ${s.currency}`; },
      // 14.0 Fluid inventory: circulating volume (active pits + hole) follows the movements as they are entered.
      onVolume: (text) => { $('#cVol').textContent = text; $('#cVol').closest('.card').classList.remove('hidden'); } });
    state.dirty = false;
    if (autoSection) markDirty();
  }
}

// ---------- Wells ----------
async function viewWells() {
  const wells = await call('listWells');
  main.innerHTML = `
    <h1>Wells</h1>
    <div class="sub">Create and edit wells, their rig and hole sections.</div>${WELL_FILE_NOTES}
    <div class="toolbar"><span class="spacer"></span>${can('edit') ? '<button class="btn" id="wfImp" title="Add the well of a .dmrwell file, to check its reports">⤒ Import well file</button>' : ''} <button class="btn primary" id="newWell">+ New well</button></div>
    <div class="panel" style="padding:0">
    ${wells.length ? `<table><thead><tr><th>Well</th><th>Rig</th><th>Field</th><th>Operator</th><th>Type</th><th>Spud date</th><th class="num">Reports</th><th>Last report</th><th></th></tr></thead>
      <tbody>${wells.map((w) => `<tr class="clickable" data-id="${w.id}"><td><b>${esc(w.name)}</b></td><td>${esc(w.rig_name || '')}</td><td>${esc(w.field || '')}</td>
        <td>${esc(w.operator || '')}</td><td>${esc(w.well_type || '')}</td><td>${esc(w.spud_date || '')}</td><td class="num">${w.report_count}</td><td>${esc(w.last_report_date || '')}</td><td class="num"><button class="btn sm" data-wf="${w.id}" title="Everything of this well in one file">⤓ Download well file</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No wells yet.</div>'}
    </div>`;
  $('#newWell').onclick = () => go('well', null);
  if ($('#wfImp')) $('#wfImp').onclick = () => importWellFile();
  $$('[data-wf]').forEach((b) => { b.onclick = () => downloadWellFile(b.dataset.wf, b); });
  $$('tr[data-id]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go('well', Number(tr.dataset.id)); }));
}

async function viewWell(id) {
  const well = id ? await call('getWell', id) : { name: '', sections: [] };
  const rigs = await call('listRigs');
  const sections = well.sections.map((x) => ({ ...x }));
  main.innerHTML = `
    <div class="toolbar"><button class="btn" id="back">← All wells</button><span class="spacer"></span>
      ${id ? '<button class="btn danger" id="del">Delete well</button><button class="btn" id="wfDown">⤓ Download well file</button><button class="btn" id="toReports">Open daily reports</button>' : ''}
      <button class="btn primary" id="save">Save well</button></div>
    <h1>${id ? esc(well.name) : 'New well'}</h1>
    <div class="panel" id="wf"><h2>Well details</h2><div class="grid">
      ${field('Well name *', 'name', well.name)}
      ${field('Rig', 'rig_name', well.rig_name, { list: 'rigList' })}
      ${field('Field', 'field', well.field)}
      ${field('Operator', 'operator', well.operator)}
      ${field('Well type', 'well_type', well.well_type, { list: 'wellTypes' })}
      ${field('Spud date', 'spud_date', well.spud_date, { type: 'date' })}
      ${field('Mud engineers', 'engineers', well.engineers, { cls: 'wide' })}
      <div class="full"><label>Notes</label><textarea data-f="notes">${esc(well.notes)}</textarea></div>
    </div>
    <datalist id="rigList">${rigs.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
    <datalist id="wellTypes"><option value="Development"><option value="Exploration"><option value="Appraisal"><option value="Workover"><option value="Injector"></datalist>
    </div>
    <div class="panel"><div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0">Hole sections</h2><span class="spacer"></span><button class="btn" id="addSec">+ Add section</button></div>
      <table class="edit" id="secs"></table></div>`;

  const SEC_COLS = [['hole_size', 'Hole size *'], ['casing_size', 'Casing'], ['mud_system', 'Mud system'], ['start_depth', `From (${state.settings.depth_unit})`, 'number'], ['end_depth', `To (${state.settings.depth_unit})`, 'number'], ['start_date', 'Start', 'date'], ['end_date', 'End', 'date']];
  function renderSecs() {
    $('#secs').innerHTML = sections.length
      ? `<thead><tr>${SEC_COLS.map((c) => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>${sections.map((sec, i) => `<tr data-i="${i}">${SEC_COLS.map(([k, , t]) => `<td><input data-s="${k}" type="${t || 'text'}" ${t === 'number' ? 'step="any"' : ''} value="${esc(sec[k])}"></td>`).join('')}<td><button class="x" data-rm="${i}">×</button></td></tr>`).join('')}</tbody>`
      : '<tbody><tr><td class="empty">No sections yet, for example 17 1/2", 12 1/4", 8 1/2".</td></tr></tbody>';
    $$('[data-rm]', $('#secs')).forEach((b) => b.addEventListener('click', () => { if (!askDelete('this hole section')) return; sections.splice(Number(b.dataset.rm), 1); renderSecs(); }));
  }
  $('#secs').addEventListener('input', (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) sections[Number(tr.dataset.i)][e.target.dataset.s] = e.target.value; });
  $('#addSec').onclick = () => { sections.push({}); renderSecs(); };
  renderSecs();

  $('#back').onclick = () => go('wells');
  $('#save').onclick = async () => {
    const newId = await call('saveWell', { ...readForm($('#wf')), id: well.id, sections });
    toast('Well saved');
    state.wellId = newId;
    localStorage.setItem('wellId', newId);
    go('well', newId);
  };
  if (id) {
    $('#wfDown').onclick = () => downloadWellFile(id, $('#wfDown'));
    $('#toReports').onclick = () => { state.wellId = id; localStorage.setItem('wellId', id); go('reports'); };
    $('#del').onclick = async () => {
      if (!confirm(`Delete well ${well.name} and ALL of its daily reports? This cannot be undone.`)) return;
      await call('deleteWell', id);
      toast('Well deleted');
      go('wells');
    };
  }
}

// ---------- Product list ----------
async function viewProducts() {
  const products = await call('listProducts');
  const cats = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
  main.innerHTML = `
    <h1>Master product list</h1>
    <div class="sub">Products and prices used in every well's daily report. Edit a row and press Save on that row. Products already used on a report are hidden (made inactive) instead of deleted, so old reports stay correct.</div>
    <div class="toolbar"><div style="width:260px"><input id="q" placeholder="Search products…"></div><span class="spacer"></span>
      <button class="btn" id="dlP" title="Saves every product to an Excel file with the import template's columns">Download master list</button>
      <button class="btn primary" id="addP">+ New product</button></div>
    <div class="panel" style="padding:0"><table class="edit" id="pt">
      <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th>Unit size</th><th class="num">Price (${esc(state.settings.currency)})</th><th class="num">SG</th><th>Supplier</th><th>Active</th><th></th></tr></thead>
      <tbody>${products.map(rowHtml).join('')}</tbody></table></div>
    <datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <datalist id="units"><option value="sack"><option value="drum"><option value="pail"><option value="tote"><option value="bulk MT"><option value="bbl"><option value="can"></datalist>`;

  function rowHtml(p) {
    return `<tr data-id="${p.id || ''}" class="${p.active === 0 ? 'inactive' : ''}">
      <td style="width:90px"><input data-f="code" value="${esc(p.code)}"></td>
      <td><input data-f="name" value="${esc(p.name)}"></td>
      <td><input data-f="category" list="cats" value="${esc(p.category)}"></td>
      <td style="width:90px"><input data-f="unit" list="units" value="${esc(p.unit)}"></td>
      <td style="width:90px"><input data-f="unit_size" value="${esc(p.unit_size)}"></td>
      <td class="num" style="width:110px"><input data-f="unit_price" type="number" step="any" value="${esc(p.unit_price)}"></td>
      <td class="num" style="width:70px"><input data-f="sg" type="number" step="any" value="${esc(p.sg)}"></td>
      <td><input data-f="supplier" value="${esc(p.supplier)}"></td>
      <td style="width:50px;text-align:center"><input data-f="active" type="checkbox" style="width:auto" ${p.active === 0 ? '' : 'checked'}></td>
      <td style="white-space:nowrap"><button class="btn" data-save>Save</button> <button class="x" data-del data-noask title="Delete">×</button></td></tr>`;
  }
  $('#dlP').onclick = async () => downloadBytes(await call('exportProductMaster', {}), `master-product-list-${new Date().toISOString().slice(0, 10)}.xlsx`);
  const tbody = $('#pt tbody');
  tbody.addEventListener('click', async (e) => {
    const tr = e.target.closest('tr');
    if (!tr) return;
    if (e.target.matches('[data-save]')) {
      const p = { ...readForm(tr), id: tr.dataset.id ? Number(tr.dataset.id) : null };
      const id = await call('saveProduct', p);
      tr.dataset.id = id;
      tr.classList.toggle('inactive', !p.active);
      toast(`${p.name} saved`);
    } else if (e.target.matches('[data-del]')) {
      if (!tr.dataset.id) { tr.remove(); return; }
      const name = $('[data-f="name"]', tr).value;
      if (!confirm(`Delete ${name} from the product list?`)) return;
      const res = await call('deleteProduct', Number(tr.dataset.id));
      if (res.deleted) { tr.remove(); toast(`${name} deleted`); } else {
        tr.classList.add('inactive');
        $('[data-f="active"]', tr).checked = false;
        toast(`${name} is used on reports, so it was made inactive instead of deleted.`);
      }
    }
  });
  $('#addP').onclick = () => {
    tbody.insertAdjacentHTML('afterbegin', rowHtml({ unit_price: 0, active: 1 }));
    $('[data-f="code"]', tbody).focus();
  };
  $('#q').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('tr', tbody).forEach((tr) => {
      const text = $$('input', tr).map((i) => i.value).join(' ').toLowerCase();
      tr.style.display = text.includes(q) ? '' : 'none';
    });
  };
}

// ---------- Settings ----------
async function viewSettings() {
  const s = state.settings;
  const info = await api.info();
  const sel = (label, name, opts) => `<div><label>${label}</label><select data-f="${name}">${opts.map((o) => `<option ${o === s[name] ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
  main.innerHTML = `
    <h1>Settings</h1>
    <div class="panel" id="sf"><h2>Units and company</h2><div class="grid">
      ${field('Company', 'company', s.company, { cls: 'wide' })}
      ${sel('Mud weight unit', 'mw_unit', ['pcf', 'ppg', 'sg', 'kg/m³'])}
      ${sel('Depth unit', 'depth_unit', ['ft', 'm'])}
      ${sel('Volume unit', 'volume_unit', ['bbl', 'm³'])}
      ${field('Currency', 'currency', s.currency)}
    </div><p class="sub" style="margin-top:10px">Units are labels only: values are stored exactly as you type them.</p>
    <button class="btn primary" id="save">Save settings</button></div>
    <div class="panel"><h2>Database</h2>
      <p>All wells, reports and products are stored in one file:<br><code>${esc(info.dbPath)}</code></p>
      <button class="btn" id="show">Show in folder</button> <button class="btn" id="bak">Back up database…</button></div>`;
  $('#save').onclick = async () => {
    state.settings = await call('saveSettings', readForm($('#sf')));
    toast('Settings saved');
  };
  $('#show').onclick = () => api.showDb();
  $('#bak').onclick = async () => {
    try {
      const p = await api.backup();
      if (p) toast(`Backup saved to ${p}`);
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- start ----------
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
function renderUserbox() {
  const u = S1.user;
  const ini = String(u.full_name || u.username || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  $('#userbox').innerHTML = `<button class="user-btn" id="userBtn" type="button" aria-haspopup="true" aria-expanded="false" title="Your account"><span class="avatar" aria-hidden="true">${esc(ini)}</span><b>${esc(u.full_name)}</b></button>
    <div class="user-menu hidden" id="userMenu"><div class="um-who"><b>${esc(u.full_name)}</b><span>${esc(u.roles.join(', '))}</span></div>
      <button id="pwBtn" type="button">${icon('key')}Change password</button><button id="outBtn" type="button">${icon('out')}Sign out</button></div>`;
  const dark = document.documentElement.dataset.theme === 'dark';
  $('#themeBtn').innerHTML = icon(dark ? 'sun' : 'moon');
  $('#themeBtn').title = dark ? 'Light colours' : 'Dark colours';
  $('#themeBtn').setAttribute('aria-label', $('#themeBtn').title);
  $('#themeBtn').onclick = () => { applyTheme(dark ? 'light' : 'dark'); renderUserbox(); };
  const menu = (open) => { $('#userMenu').classList.toggle('hidden', !open); $('#userBtn').setAttribute('aria-expanded', String(open)); };
  $('#userBtn').onclick = (e) => { e.stopPropagation(); menu($('#userMenu').classList.contains('hidden')); };
  if (!renderUserbox.bound) { renderUserbox.bound = true; document.addEventListener('click', () => { if ($('#userMenu')) { $('#userMenu').classList.add('hidden'); $('#userBtn').setAttribute('aria-expanded', 'false'); } }); }
  $('#userbox').onkeydown = (e) => { if (e.key === 'Escape') { menu(false); $('#userBtn').focus(); } };
  $('#outBtn').onclick = async () => { if (!confirmLeave()) return; await call('logout'); window.location.reload(); };
  $('#pwBtn').onclick = async () => {
    const v = await ask('Change password', [{ k: 'current', label: 'Current password', type: 'password', req: true }, { k: 'next', label: 'New password', type: 'password', req: true }], {}, 'Change');
    if (v) { await call('changeOwnPassword', v); toast('Password changed'); }
  };
  $$('.nav[data-perm]').forEach((b) => b.classList.toggle('hidden', !can(b.dataset.perm)));
}

// Close button at the top of the program (unsaved changes are asked about first).
if ($('#quitBtn')) $('#quitBtn').onclick = async () => {
  if (!confirmLeave()) return;
  if (!window.confirm('Close Daily Mud Report?')) return;
  try { await api.quit(); } catch (e) { window.close(); }
};

(async function start() {
  const status = await api.db('authStatus');
  S1.user = status.user || await loginScreen(status);
  renderUserbox();
  state.settings = await call('getSettings');
  const info = await api.info();
  $('#dbInfo').innerHTML = `<span title="Database: ${esc(info.dbPath)}">${esc(String(info.dbPath).split(/[\\/]/).pop())}</span>`;
  go('dashboard');
}());
