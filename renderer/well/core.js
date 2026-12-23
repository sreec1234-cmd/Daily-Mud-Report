'use strict';
/* global Units, $, $$, esc, blank, toast, call, go, main */
// Stage 1 window helpers: state, unit-aware formatting and forms, modals, downloads, well bar.

const S1 = { wellId: Number(localStorage.getItem('s1Well')) || null, units: null, user: null, wells: [] };
window.S1VIEWS = {};
window.S1NAV = {};
function s1view(name, fn, nav = name) { window.S1VIEWS[name] = fn; window.S1NAV[name] = nav; }
const can = (perm) => {
  const rank = { viewer: 1, engineer: 2, approver: 3, admin: 4 };
  const need = { read: 1, edit: 2, approve: 3, admin: 4 }[perm];
  return !!S1.user && Math.max(0, ...S1.user.roles.map((r) => rank[r] || 0)) >= need;
};

// ---------- units ----------
async function loadUnits(wellId = S1.wellId) { const r = await call('wellUnits', wellId || null); S1.units = r.units; S1.decimals = r.decimals || null; return S1.units; }
const uu = (q) => (S1.units && S1.units[q]) || Units.QUANTITIES[q].canonical;
const ul = (q) => Units.label(uu(q));
const r6 = (v) => Math.round(v * 1e6) / 1e6;
// Decimals chosen for the well (Well configuration → Decimal): 'cost' and 'volume'; null = the usual decimals.
const decOf = (k) => { const d = S1.decimals ? S1.decimals[k] : null; return Number.isInteger(d) ? d : null; };
const fixedNum = (x, d) => { const s = Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s; };
// A cost, price or value: the well's cost decimals, else def (2, or 3 for KWD, BHD, OMR...).
const fmtCost = (v, def = 2) => (blank(v) || Number.isNaN(Number(v)) ? '' : fixedNum(v, decOf('cost') ?? def));
// A volume with the well's volume decimals (always that many); other quantities as their unit.
const dv = (v, q, d) => (blank(v) ? '' : q === 'volume' && decOf('volume') !== null ? fixedNum(Units.fromCanonical(v, q, uu(q)), decOf('volume')) : q ? Units.format(v, q, uu(q), d) : Number(v).toLocaleString('en-US', { maximumFractionDigits: d ?? 2 }));
// A volume with the decimals of the well, never a misleading 0: a small volume that rounds to 0 shows 3 decimals.
const dvx = (v) => { const s0 = dv(v, 'volume', 2) || '0'; return Number(String(s0).replace(/,/g, '')) === 0 && Math.abs(Number(v) || 0) > 1e-9 ? String(+Units.fromCanonical(Number(v), 'volume', uu('volume')).toFixed(3)) : s0; };
// Values in input boxes: 8 significant digits (no long tails from unit conversion), at most 6 decimals.
const sig8 = (x) => (Number.isFinite(Number(x)) ? Number(Number(x).toPrecision(8)) : x);
// Volumes: 3 decimals at most (the value kept is exact until the box is changed).
const dn = (v, q) => (blank(v) ? '' : q === 'volume' ? Math.round(Units.fromCanonical(v, q, uu(q)) * 1000) / 1000 : q ? r6(sig8(Units.fromCanonical(v, q, uu(q)))) : v);
// A rate shown in a field: 4 decimals at most (the exact figure is kept).
const rateIn = (v) => (blank(v) ? '' : Math.round(Number(v) * 1e4) / 1e4);
const cv = (v, q) => (blank(v) ? null : q ? Units.toCanonical(Number(v), q, uu(q)) : Number(v));
const uh = (label, q) => (q ? `${esc(label)} <span class="u">(${esc(ul(q))})</span>` : esc(label));
const pct = (v, d = 0) => (blank(v) ? '' : `${(Number(v) * 100).toFixed(d)} %`);

// ---------- small pieces ----------
// Every delete or remove asks first. The × buttons of the screens (lines, tanks, rows) ask here, before their own
// handler runs; a handler that also asks (askDelete) does not ask a second time.
let askedAt = 0;
const askDelete = (what) => (Date.now() - askedAt < 1500 ? true : window.confirm(`Delete ${what}?`));
document.addEventListener('click', (e) => {
  const b = e.target && e.target.closest ? e.target.closest('button.x') : null;
  if (!b || b.disabled || b.textContent.trim() !== '×' || b.matches('[data-close],[data-tcancel],[data-noask]') || b.closest('.modal header')) return;
  const what = String(b.title || '').replace(/^(remove|delete)s*/i, '').trim();
  const verb = /^remove/i.test(b.title || '') ? 'Remove' : 'Delete';
  if (!window.confirm(`${verb} ${what ? what.charAt(0).toLowerCase() + what.slice(1) : 'this line'}?

OK deletes it. Cancel keeps it.`)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  askedAt = Date.now();
}, true);
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const pill = (s) => `<span class="pill s-${slug(s)}">${esc(s)}</span>`;
const tag = (s) => (s ? `<span class="tag ${slug(s)}">${esc(s)}</span>` : '');
const kpi = (k, v, s = '') => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
const progress = (p) => `<div class="progress" title="${p}%"><i style="width:${Math.max(0, Math.min(100, p))}%"></i></div>`;
const opt = (list, cur, { blankLabel = null } = {}) => (blankLabel !== null ? `<option value="">${esc(blankLabel)}</option>` : '')
  + list.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
// Messages from the checks are written in m³: shown in the volume unit of the user (bbl…), 2 decimals.
const msgUnits = (s) => String(s ?? '').replace(/(-?\d[\d,]*(?:\.\d+)?) m³(?![\w/])/g, (all, n) => { const v = Number(n.replace(/,/g, '')); return Number.isFinite(v) ? `${dvx(v)} ${ul('volume')}` : all; });
const issuesList = (issues, okText = 'No problems found.') => (issues && issues.length
  ? `<ul class="issues-list">${issues.map((i) => `<li class="${i.severity || 'error'}">${esc(msgUnits(i.message))}</li>`).join('')}</ul>`
  : `<ul class="issues-list"><li class="ok">${esc(okText)}</li></ul>`);

// ---------- forms ----------
// Field spec: { k, label, q (quantity), type: text|number|date|select|textarea|check|calc, options, req, cls, ro, list, help }
function fld(f, val) {
  const req = f.req ? ' *' : '';
  const lab = `<label>${esc(f.label)}${req}${f.q ? `<span class="u">(${esc(ul(f.q))})</span>` : ''}${f.unit ? `<span class="u">(${esc(f.unit)})</span>` : ''}</label>`;
  const common = `data-k="${f.k}" ${f.q ? `data-q="${f.q}"` : ''} ${f.ro ? 'disabled' : ''}`;
  let input;
  if (f.type === 'select') input = `<select ${common}>${opt(f.options, val, { blankLabel: f.req ? null : '' })}</select>`;
  else if (f.type === 'textarea') input = `<textarea ${common}>${esc(val)}</textarea>`;
  else if (f.type === 'check') input = `<input type="checkbox" style="width:auto" ${common} ${val ? 'checked' : ''}>`;
  else if (f.type === 'calc') input = `<div class="calc" data-calc="${f.k}">${esc(val ?? '')}</div>`;
  else input = `<input ${common} type="${f.type === 'number' ? 'number' : f.type || 'text'}" ${f.type === 'number' ? 'step="any"' : ''} ${f.list ? `list="${f.list}"` : ''} value="${esc(f.q ? dn(val, f.q) : f.type === 'number' && !blank(val) && Number.isFinite(Number(val)) ? +Number(val).toPrecision(12) : val)}">`;
  return `<div class="field ${f.cls || ''}" data-field="${f.k}">${lab}${input}${f.help ? `<div class="hint">${esc(f.help)}</div>` : ''}</div>`;
}
function fields(list, obj = {}) { return list.map((f) => fld(f, obj[f.k])).join(''); }
// Reads [data-k] inputs; values with a quantity are converted to canonical units.
function readFields(root) {
  const out = {};
  for (const el of $$('[data-k]', root)) {
    const k = el.dataset.k;
    if (el.type === 'checkbox') out[k] = el.checked;
    else if (el.dataset.q) out[k] = cv(el.value, el.dataset.q);
    else if (el.type === 'number') out[k] = el.value === '' ? null : Number(el.value);
    else out[k] = el.value === '' ? null : el.value;
  }
  return out;
}

// ---------- modal ----------
function openModal({ title, body = '', size = '', buttons = [], onOpen }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${size}"><header><h2>${esc(title)}</h2><button class="x" data-close>×</button></header>
    <div class="body">${body}</div><footer>${buttons.map((b, i) => (b === 'spacer' ? '<span class="spacer"></span>' : `<button class="btn ${b.cls || ''}" data-b="${i}">${esc(b.label)}</button>`)).join('')}</footer></div>`;
  document.body.appendChild(back);
  const m = { el: $('.modal', back), body: $('.body', back), foot: $('footer', back), close: () => back.remove() };
  $('[data-close]', back).onclick = m.close;
  back.addEventListener('mousedown', (e) => { if (e.target === back) m.close(); });
  buttons.forEach((b, i) => {
    if (b === 'spacer') return;
    const el = $(`[data-b="${i}"]`, back);
    el.onclick = async () => {
      if (!b.onClick) { m.close(); return; }
      el.disabled = true;
      try { const r = await b.onClick(m); if (r !== false) m.close(); } catch (err) { if (!err.shown) toast(err.message, true); } finally { el.disabled = false; }
    };
  });
  if (onOpen) onOpen(m);
  return m;
}
// Promise-based replacement for prompt(), which Electron does not support.
function ask(title, list, values = {}, okLabel = 'OK') {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, size: 'small', body: `<div class="formrow">${list.map((f) => fld({ ...f, cls: 'full' }, values[f.k])).join('')}</div>`,
      buttons: [{ label: 'Cancel' }, { label: okLabel, cls: 'primary', onClick: (mm) => { done = true; resolve(readFields(mm.body)); } }],
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe(document.body, { childList: true });
    const first = $('input,select,textarea', m.body); if (first) first.focus();
  });
}

function downloadBytes(bytes, filename, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  const blob = new Blob([bytes], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.parentNode.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- current well ----------
function setWell(id) {
  S1.wellId = id ? Number(id) : null;
  if (S1.wellId) localStorage.setItem('s1Well', S1.wellId); else localStorage.removeItem('s1Well');
}
// Header used by every per-well screen: well picker, status and a link back to the configuration dashboard.
async function wellHeader(title, crumb, viewName, extra = '') {
  S1.wells = await call('listWellMasters', {});
  if (!S1.wells.length) {
    main.innerHTML = `<div class="page-head"><div><div class="crumb">Well management</div><h1>${esc(title)}</h1></div></div>
      <div class="panel empty">No wells yet. Create the well first, then configure it here.<br><br><button class="btn primary" id="toNew">+ Create new well</button>${can('edit') && window.openProgrammeDoc ? ' <button class="btn" id="toNewPd">▤ New well from programme PDF</button>' : ''}</div>`;
    $('#toNew').onclick = () => go('s1-new');
    if ($('#toNewPd')) $('#toNewPd').onclick = () => window.openProgrammeDoc(null);
    return null;
  }
  if (!S1.wells.some((w) => w.id === S1.wellId)) setWell(S1.wells[0].id);
  await loadUnits();
  const w = S1.wells.find((x) => x.id === S1.wellId);
  main.innerHTML = `<div class="page-head"><div><div class="crumb">${esc(crumb)}</div><h1>${esc(title)}</h1></div><span class="spacer"></span>${extra}</div>
    <div class="wellbar"><span class="muted">Well</span><select id="s1well">${S1.wells.map((x) => `<option value="${x.id}" ${x.id === S1.wellId ? 'selected' : ''}>${esc(x.name)} · ${esc(x.well_code)}</option>`).join('')}</select>
      <span class="code">${esc(w.rig_name || 'no rig')} · ${esc(w.client_name || 'no client')}</span>
      ${pill(w.setup_status)} <span class="muted">Setup ${w.completion}% complete</span><span style="flex:1"></span>
      ${viewName === 's1-config' ? '' : '<button class="btn sm" id="toCfg">Well configuration</button>'}</div>
    <div id="s1body"></div>`;
  $('#s1well').onchange = (e) => { setWell(e.target.value); go(viewName); };
  if ($('#toCfg')) $('#toCfg').onclick = () => go('s1-config');
  return { well: w, body: $('#s1body') };
}

// Generic row table. cols: [{ k, label, q, d, num, fmt(row), cls }]
function dataTable(cols, rows, { empty = 'Nothing here yet.', rowAttr = () => '', tools = null, cls = 'data' } = {}) {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<div class="tablewrap"><table class="${cls}"><thead><tr>${cols.map((c) => `<th class="${c.num || c.q ? 'num' : ''}">${c.labelHtml || uh(c.label, c.q)}</th>`).join('')}${tools ? '<th></th>' : ''}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr ${rowAttr(r, i)}>${cols.map((c) => `<td class="${c.num || c.q ? 'num' : ''} ${c.cls || ''}">${c.fmt ? c.fmt(r, i) : c.q ? dv(r[c.k], c.q, c.d) : c.num ? dv(r[c.k], null, c.d) : esc(r[c.k] ?? '')}</td>`).join('')}${tools ? `<td class="rowtools">${tools(r, i)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
