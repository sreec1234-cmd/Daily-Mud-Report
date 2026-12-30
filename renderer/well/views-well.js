'use strict';
/* global S1, s1view, openProgrammeDoc, programmeDocsPanel, can, $, $$, esc, toast, call, go, main, state, loadUnits, dv, pill, kpi, progress, fields, readFields, openModal, ask, setWell, wellHeader, dataTable, uh */
// Well configuration dashboard, New Well / edit form and Well Master list.

const MODULE_VIEW = {
  well: 's1-edit', inventory: 's1-inventory', obm: 's1-obm', pddp: 's1-pddp', mudprog: 's1-mudprog', survey: 's1-survey',
  pits: 's1-pits', pumps: 's1-pumps', solids: 's1-solids', formations: 's1-formations', units: 's1-units', currency: 's1-currency',
};

// One line on whether the setup can be validated and approved (at least st.approval_min % complete).
function approvalLine(st) {
  if (st.complete) return 'All mandatory checks pass. The setup can be approved.';
  if (st.ready) return `${st.completion}% configured: the setup can be validated and approved (${st.approval_min}% needed). ${st.blocking_errors} item${st.blocking_errors === 1 ? '' : 's'} can still be completed later.`;
  return esc(st.blocked_reasons.join(' '));
}

// ---------- configuration dashboard ----------
s1view('s1-config', async () => {
  const h = await wellHeader('Well configuration', 'Well management', 's1-config',
    `${can('edit') ? '<button class="btn" id="readPd" title="Fill the well details, hole sections, formation tops and mud programme from the PDDP">Read programme PDF</button> ' : ''}<button class="btn" id="runVal">Run validation</button> <button class="btn primary" id="toVal">Validate and approve</button>`);
  if (!h) return;
  const st = await call('wellSetupStatus', S1.wellId);
  const count = (s) => st.modules.filter((m) => m.status === s).length;
  h.body.innerHTML = `
    <div class="panel" style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
      <div class="ring" style="--p:${st.completion}"><span>${st.completion}%</span></div>
      <div style="flex:1;min-width:220px"><div style="font-weight:600;font-size:15px">Setup ${st.completion}% complete</div>
        <div class="muted">${approvalLine(st)}</div>
        <div style="margin-top:8px">${pill(st.setup_status || 'Draft')} ${st.approved_at ? `<span class="muted">Approved ${esc(st.approved_at.slice(0, 16).replace('T', ' '))}</span>` : ''}</div></div>
      <div class="kpis" style="flex:2;margin:0;min-width:420px">
        ${kpi('Not started', count('Not Started'))}${kpi('In progress', count('In Progress'))}${kpi('Validation required', count('Validation Required'))}${kpi('Completed', count('Completed'))}${kpi('Approved', count('Approved'))}
      </div>
    </div>
    <div class="modgrid">${st.modules.map((m) => `
      <div class="modcard" data-mod="${m.code}">
        <div class="top"><span class="num">${m.step}</span><span class="name">${esc(m.label)}</span>${pill(m.status)}</div>
        ${progress(m.completion)}
        <div class="issues">${m.not_applicable ? `Not applicable: ${esc(m.na_reason || '')}` : m.errors ? `${m.errors} to fix${m.warnings ? `, ${m.warnings} warnings` : ''}: ${esc(m.issues[0].message)}` : m.warnings ? `${m.warnings} warnings` : m.status === 'Not Started' ? 'No data yet' : 'All checks pass'}</div>
      </div>`).join('')}</div>`;
  $$('[data-mod]', h.body).forEach((c) => { c.onclick = () => go(MODULE_VIEW[c.dataset.mod]); });
  h.body.insertAdjacentHTML('beforeend', '<div class="panel" id="engPanel"></div><div class="panel" id="pdPanel"></div><div class="panel" id="decPanel"></div><div class="panel" id="logoPanel"></div>');
  programmeDocsPanel($('#pdPanel', h.body), S1.wellId);
  if ($('#readPd')) $('#readPd').onclick = () => openProgrammeDoc(S1.wellId);
  engPanel($('#engPanel', h.body), S1.wellId);
  decPanel($('#decPanel', h.body), S1.wellId);
  logoPanel($('#logoPanel', h.body), S1.wellId);
  $('#toVal').onclick = () => go('s1-validate');
  $('#runVal').disabled = !can('edit');
  $('#runVal').onclick = async () => { await call('runWellValidation', S1.wellId); toast('Validation recorded'); go('s1-config'); };
}, 's1-config');

// ---------- Monthly engineering charge (Build 91): the ME service rate per day of the daily reports ----------
async function engPanel(el, wellId) {
  const E = await call('getEngineeringCharge', wellId);
  const ro = !can('edit'); const cur = E.currency ? ` ${E.currency}` : '';
  const V = E.valid;
  const val = () => { const a = $('#ecAmt', el).value; return { amount: a === '' ? null : Number(a), from_date: $('#ecFrom', el).value || null }; };
  const pending = (v) => !V || v.amount !== V.amount || (v.from_date || null) !== (V.from_date || null);
  el.innerHTML = `<div class="toolbar"><h2 style="margin:0">Monthly engineering charge</h2><span id="ecState" style="margin-left:10px"></span><span class="spacer"></span>
      ${ro ? '' : `${V ? '<button class="btn danger" id="ecDel" type="button">Remove</button> ' : ''}<button class="btn" id="ecSave" type="button">Save without validating</button> <button class="btn primary" id="ecVal" type="button">Validate charge</button>`}</div>
    <div class="muted small">Once validated, the daily report takes it as the ME service rate per day: the monthly charge ÷ the days of the month of the report (28, 29, 30 or 31).</div>
    <div class="formrow" style="margin-top:10px">
      <div class="field"><label>Charge per month${cur ? ` (${esc(E.currency)})` : ''}</label><input type="number" min="0" step="any" id="ecAmt" value="${esc(E.amount ?? '')}" ${ro ? 'readonly' : ''}></div>
      <div class="field"><label>Applies from</label><input type="date" id="ecFrom" value="${esc(E.amount === null ? E.first_report || '' : E.from_date || '')}" ${ro ? 'readonly' : ''}><div class="hint">Blank: every report of the well.</div></div></div>
    <div class="kpis" style="margin:10px 0 0" id="ecDays"></div>`;
  const show = () => {
    const v = val();
    $('#ecState', el).innerHTML = v.amount === null && !V ? '' : pending(v) ? `<span class="pill s-in-progress">Not validated</span>${V ? ` <span class="muted small">reports use ${esc(fmtCost(V.amount))}${esc(cur)} per month</span>` : ' <span class="muted small">not used in the reports yet</span>'}` : `<span class="pill s-approved">Validated</span> <span class="muted small">${esc((V.at || '').slice(0, 16))}${V.by ? ` · ${esc(V.by)}` : ''}</span>`;
    $('#ecDays', el).innerHTML = v.amount > 0 ? [31, 30, 29, 28].map((d) => `<div class="kpi"><div class="k">${d}-day month</div><div class="v">${esc(fmtCost(v.amount / d))}</div><div class="s">${esc(cur.trim())} per day</div></div>`).join('') : '';
  };
  show();
  if (ro) return;
  ['#ecAmt', '#ecFrom'].forEach((s) => { $(s, el).oninput = show; });
  $('#ecSave', el).onclick = async () => { await call('saveEngineeringCharge', wellId, val()); toast('Charge saved, not validated yet'); engPanel(el, wellId); };
  if ($('#ecDel', el)) $('#ecDel', el).onclick = async () => {
    if (!window.confirm('Remove the monthly engineering charge?\n\nThe reports keep the rates they have; new reports carry the rate of the previous day.')) return;
    await call('removeEngineeringCharge', wellId); toast('Charge removed'); engPanel(el, wellId);
  };
  $('#ecVal', el).onclick = async () => {
    const v = val();
    if (!(v.amount > 0)) { toast('Type the monthly engineering charge, more than 0.', true); return; }
    const p = await call('previewEngineeringCharge', wellId, v);
    const s = (k) => (k === 1 ? '' : 's');
    const run = async (opts) => {
      const r = await call('validateEngineeringCharge', wellId, v, opts);
      toast(`Charge validated${r.updated ? `: ${r.updated} report${s(r.updated)} updated` : ''}`); engPanel(el, wellId);
    };
    if (!p.reports) { await run({}); return; }
    const box = (id, on, t) => `<label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;color:var(--ink);margin-top:10px"><input type="checkbox" id="${id}" style="width:auto;margin-top:2px" ${on ? 'checked' : ''}><span>${t}</span></label>`;
    openModal({
      title: 'Validate the monthly engineering charge', size: 'small',
      body: `<p style="margin-top:0"><b>${esc(fmtCost(v.amount))}${esc(cur)}</b> per month applies to new reports and to the ${p.reports} report${s(p.reports)} already there${v.from_date ? ` from ${esc(v.from_date)}` : ''}. Their engineering and well costs change with it.</p>
        ${p.typed ? box('ecRep', false, `Replace the rate typed on ${p.typed} report${s(p.typed)}. Not ticked, ${p.typed === 1 ? 'it keeps its' : 'they keep their'} rate.`) : ''}
        ${p.without_line ? box('ecAdd', true, `Add a mud engineer line (1 day) to ${p.without_line} report${s(p.without_line)} that ${p.without_line === 1 ? 'has' : 'have'} none.`) : ''}`,
      buttons: [{ label: 'Cancel' }, 'spacer', { label: 'Validate', cls: 'primary', onClick: async (m) => run({ replace_typed: !!($('#ecRep', m.body) || {}).checked, add_lines: !!($('#ecAdd', m.body) || {}).checked }) }],
    });
  };
}

// ---------- Decimal: how many decimals costs and volumes show (screens, RECAP, GENERATE DMR) ----------
const DEC_KINDS = [
  ['cost', 'Cost', 'Prices, costs and values (13.0 Daily transaction, services, RECAP, DMR)', 12345.6789, 'usual: 2 decimals (3 for KWD, BHD, OMR, JOD, TND, LYD, IQD)'],
  ['volume', 'Volume', 'Volumes in bbl or m³ (pits, hole, mixing, receipts, losses, RECAP, DMR)', 1234.5678, 'usual: as the unit (bbl 1, m³ 2; DMR 2)'],
];
const decText = (d, usual) => (d === null || d === undefined ? `Usual (${usual})` : `${d} decimal${d === 1 ? '' : 's'}`);
async function decPanel(el, wellId) {
  const D = await call('getWellDecimals', wellId);
  const ro = !can('edit');
  const sample = (k, v, d) => (d === null || d === undefined ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  el.innerHTML = `<div class="toolbar"><h2 style="margin:0">Decimal</h2><span class="muted small" style="margin-left:10px">How many decimals costs and volumes show on the screens, in the RECAP and in GENERATE DMR.</span><span class="spacer"></span>
      ${ro ? '' : '<button class="btn primary" id="decBtn" type="button">Decimal…</button>'}</div>
    <div class="kpis" style="margin:8px 0 0">${DEC_KINDS.map(([k, label, what, v]) => `<div class="kpi"><div class="k">${esc(label)}</div><div class="v">${esc(D[k] === null ? 'Usual' : `${D[k]} decimal${D[k] === 1 ? '' : 's'}`)}</div><div class="s">${esc(what)}${D[k] !== null ? ` · e.g. ${esc(sample(k, v, D[k]))}` : ''}</div></div>`).join('')}</div>`;
  if (ro) return;
  $('#decBtn', el).onclick = () => {
    const opts = (k, cur, usual) => `<option value="" ${cur === null ? 'selected' : ''}>${esc(decText(null, usual))}</option>${[0, 1, 2, 3, 4].map((d) => `<option value="${d}" ${cur === d ? 'selected' : ''}>${esc(decText(d))}</option>`).join('')}`;
    openModal({
      title: 'Decimal', size: 'small',
      body: `<p class="muted small" style="margin-top:0">Choose how many decimals this well shows. The figures are kept exact; only what is shown and printed is rounded.</p>
        ${DEC_KINDS.map(([k, label, what, v, usual]) => `<div class="field" style="margin-bottom:12px"><label>${esc(label)} <span class="muted small">${esc(what)}</span></label>
          <div style="display:flex;gap:10px;align-items:center"><select data-dec="${k}" style="min-width:220px">${opts(k, D[k], usual)}</select><span class="muted small">example: <b data-decx="${k}"></b></span></div></div>`).join('')}`,
      buttons: [{ label: 'Cancel' }, 'spacer', { label: 'Save', cls: 'primary', onClick: async (m) => {
        const val = Object.fromEntries($$('[data-dec]', m.body).map((s) => [s.dataset.dec, s.value === '' ? null : Number(s.value)]));
        await call('saveWellDecimals', wellId, val);
        await loadUnits(wellId);
        toast('Decimals saved');
        decPanel(el, wellId);
      } }],
      onOpen: (m) => {
        const show = () => DEC_KINDS.forEach(([k, , , v]) => {
          const s = $(`[data-dec="${k}"]`, m.body); const d = s.value === '' ? null : Number(s.value);
          $(`[data-decx="${k}"]`, m.body).textContent = d === null ? (k === 'cost' ? sample(k, v, 2) : Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })) : sample(k, v, d);
        });
        $$('[data-dec]', m.body).forEach((s) => { s.onchange = show; });
        show();
      },
    });
  };
}

// ---------- Report logos (Company logo and Customer logo tabs): shown in the header of GENERATE DMR ----------
const LOGO_TABS = [['company', 'Company logo', 'Your company: on the left of the DMR header.'], ['customer', 'Customer logo', 'The operator / client: on the right of the DMR header, in place of the logo of the format.']];
async function logoPanel(el, wellId, tab = 'company') {
  const logos = await call('getWellLogos', wellId);
  const ro = !can('edit');
  const [k, label, where] = LOGO_TABS.find((x) => x[0] === tab);
  const L = logos[k];
  if (el._url) { URL.revokeObjectURL(el._url); el._url = null; }
  if (L) el._url = URL.createObjectURL(new Blob([L.bytes], { type: L.mime }));
  el.innerHTML = `<div class="toolbar"><h2 style="margin:0">Report logos</h2><span class="muted small" style="margin-left:10px">Shown in the header of GENERATE DMR (both sheets).</span></div>
    <div class="seg" style="margin:8px 0">${LOGO_TABS.map(([t, l]) => `<button data-lt="${t}" class="${t === tab ? 'on' : ''}">${esc(l)} ${logos[t] ? '<span class="cnt">✓</span>' : ''}</button>`).join('')}</div>
    <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
      <div style="width:260px;height:130px;border:1px dashed var(--line);border-radius:8px;display:flex;align-items:center;justify-content:center;background:#fff">
        ${L ? `<img src="${el._url}" alt="${esc(label)}" style="max-width:240px;max-height:110px">` : `<span class="muted">No ${esc(label.toLowerCase())}</span>`}</div>
      <div><div><b>${esc(label)}</b></div><div class="muted">${esc(where)}</div>
        ${L ? `<div class="muted small">${esc(L.file_name || '')} · ${L.width} × ${L.height} px · ${esc(L.updated_by || '')} ${esc((L.updated_at || '').slice(0, 16))}</div>` : ''}
        <div class="muted small">PNG or JPEG, up to 2 MB. A wide logo with a transparent or white background prints best.</div>
        ${ro ? '' : `<div class="toolbar" style="margin-top:8px"><button class="btn primary sm" id="lgUp">${L ? 'Replace' : 'Upload'} ${esc(label.toLowerCase())}</button>${L ? '<button class="btn sm danger" id="lgDel">Remove</button>' : ''}
          <input type="file" id="lgFile" accept=".png,.jpg,.jpeg,image/png,image/jpeg" class="hidden"></div>`}</div></div>`;
  $$('[data-lt]', el).forEach((b) => { b.onclick = () => logoPanel(el, wellId, b.dataset.lt); });
  if (ro) return;
  $('#lgUp', el).onclick = () => $('#lgFile', el).click();
  $('#lgFile', el).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      await call('saveWellLogo', wellId, k, { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name });
      toast(`${label} saved`);
    } catch (err) { /* shown by call */ }
    logoPanel(el, wellId, k);
  };
  if ($('#lgDel', el)) $('#lgDel', el).onclick = async () => {
    if (!window.confirm(`Remove the ${label.toLowerCase()} of this well?`)) return;
    await call('deleteWellLogo', wellId, k); toast(`${label} removed`); logoPanel(el, wellId, k);
  };
}

// ---------- New Well / edit ----------
function wellFormFields(lk) {
  return [
    { k: 'name', label: 'Well name', req: true },
    { k: 'well_number', label: 'Well number' },
    { k: 'rig_name', label: 'Rig name', req: true, list: 'dlRigs' },
    { k: 'client_name', label: 'Client / operator', req: true, list: 'dlClients' },
    { k: 'contractor_name', label: 'Drilling contractor', req: true, list: 'dlContractors' },
    { k: 'field', label: 'Field', req: true },
    { k: 'location', label: 'Location', req: true },
    { k: 'country', label: 'Country', req: true },
    { k: 'contract_ref', label: 'Contract reference' },
    { k: 'well_type', label: 'Well type', req: true, type: 'select', options: ['', ...lk.types] },
    { k: 'environment', label: 'Onshore / offshore', req: true, type: 'select', options: ['', ...lk.environments] },
    { k: 'planned_spud_date', label: 'Planned spud date', req: true, type: 'date' },
    { k: 'planned_td_m', label: 'Planned total depth', req: true, type: 'number', q: 'depth' },
    { k: 'status', label: 'Well status', req: true, type: 'select', options: lk.statuses.filter((s) => s !== 'Archived') },
    { k: 'engineer_name', label: 'Responsible drilling fluids engineer', req: true, list: 'dlPeople' },
    { k: 'unit_profile_id', label: 'Unit system', type: 'select', options: lk.unitProfiles.map((u) => [u.id, u.name]) },
    { k: 'notes', label: 'Notes', type: 'textarea', cls: 'full' },
  ];
}
const datalists = (lk) => `
  <datalist id="dlRigs">${lk.rigs.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
  <datalist id="dlClients">${lk.clients.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
  <datalist id="dlContractors">${lk.contractors.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
  <datalist id="dlPeople">${lk.personnel.map((r) => `<option value="${esc(r.full_name)}">${esc([r.employee_id, r.position].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>`;

async function wellForm(id) {
  const lk = await call('wellLookups');
  const w = id ? await call('getWellMaster', id) : { status: 'Planned', unit_profile_id: (lk.unitProfiles.find((u) => u.kind === 'oilfield') || {}).id };
  if (id) setWell(id);
  await loadUnits(id || null);
  const ro = !can('edit') || (w && w.archived_at);
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Well management · Step 1</div><h1>${id ? esc(w.name) : 'Create new well'}</h1>
      ${id ? `<div class="muted">Well ID <b>${esc(w.well_code)}</b> · ${pill(w.setup_status || 'Draft')}${w.archived_at ? ' · archived' : ''}</div>` : '<div class="muted">The Well ID is assigned automatically when you save.</div>'}</div>
      <span class="spacer"></span>${ro ? '' : `<button class="btn" id="fromPd" title="Fill this form and the well's programmes from the PDDP">Fill from programme PDF</button> `}${id ? '<button class="btn" id="toCfg">Well configuration</button>' : ''}</div>
    ${w.legacy_units ? `<div class="notice info">This well was created before Stage 1. Its daily reports keep their original units (${esc(Object.entries(w.legacy_units).map(([k, v]) => `${k}: ${v}`).join(', '))}).</div>` : ''}
    <div class="panel"><div class="formrow" id="wf">${fields(wellFormFields(lk), w)}</div>${datalists(lk)}</div>
    <div class="toolbar"><span class="spacer"></span><span class="muted" id="unitNote">Depths are entered in the well's unit system.</span>
      ${ro ? '' : `<button class="btn primary" id="saveW">${id ? 'Save changes' : 'Create well'}</button>`}</div>`;
  if (ro) $$('#wf [data-k]').forEach((el) => { el.disabled = true; });
  if (id) $('#toCfg').onclick = () => go('s1-config');
  if ($('#fromPd')) $('#fromPd').onclick = () => openProgrammeDoc(id || null);
  // Changing the unit system converts the depth field on screen so the entered value keeps its meaning.
  const unitSel = $('#wf [data-k="unit_profile_id"]');
  unitSel.onchange = async () => {
    const depthEl = $('#wf [data-k="planned_td_m"]');
    const canon = readFields($('#wf')).planned_td_m;
    const prof = (await call('listUnitProfiles')).find((p) => String(p.id) === unitSel.value);
    if (prof) S1.units = prof.units;
    $('[data-field="planned_td_m"] .u').textContent = `(${Units.label(S1.units.depth)})`;
    if (canon !== null) depthEl.value = Math.round(Units.fromCanonical(canon, 'depth', S1.units.depth) * 1000) / 1000;
  };
  if (!ro) {
    $('#saveW').onclick = async () => {
      const v = readFields($('#wf'));
      const newId = await call('saveWellMaster', { ...v, id: id || null, row_version: w.row_version });
      setWell(newId);
      toast(id ? 'Well saved' : 'Well created');
      if (id) wellForm(id); else go('s1-config');
    };
  }
}
s1view('s1-new', () => wellForm(null), 's1-new');
s1view('s1-edit', (id) => wellForm(id || S1.wellId), 's1-master');

// ---------- Well Master ----------
s1view('s1-master', async (opts = {}) => {
  const search = opts.search || '';
  const archived = !!opts.archived;
  const rows = await call('listWellMasters', { search, includeArchived: archived });
  await loadUnits(null);
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Well management</div><h1>Well Master</h1><div class="muted">Every well, its setup status and configuration history.</div></div>${WELL_FILE_NOTES}
      <span class="spacer"></span>${can('edit') ? '<button class="btn" id="wfImp" title="Add the well of a .dmrwell file, to check its reports">⤒ Import well file</button>' : ''} ${can('edit') ? '<button class="btn" id="newPd" title="Create the well from its PDDP: well details, hole sections, formation tops and mud programme">▤ New well from programme PDF</button> <button class="btn primary" id="newW">+ Create new well</button>' : ''}</div>
    <div class="toolbar"><input id="q" placeholder="Search by name, Well ID, rig, client or field" style="max-width:360px" value="${esc(search)}">
      <label style="display:flex;gap:6px;align-items:center;margin:0;font-size:12px"><input type="checkbox" id="arch" style="width:auto" ${archived ? 'checked' : ''}> Show archived</label></div>
    <div class="panel" style="padding:0">${dataTable([
    { k: 'well_code', label: 'Well ID', fmt: (r) => `<b>${esc(r.well_code)}</b>` },
    { k: 'name', label: 'Well' }, { k: 'rig_name', label: 'Rig' }, { k: 'client_name', label: 'Client' }, { k: 'field', label: 'Field' },
    { k: 'status', label: 'Well status', fmt: (r) => pill(r.status || '') },
    { k: 'setup_status', label: 'Setup', fmt: (r) => pill(r.setup_status || 'Draft') },
    { k: 'completion', label: 'Complete', fmt: (r) => `<div style="display:flex;gap:6px;align-items:center;min-width:120px"><span style="flex:1;min-width:60px">${progress(r.completion)}</span><span class="muted">${r.completion}%</span></div>` },
    { k: 'planned_td_m', label: 'Planned TD', q: 'depth', d: 0 },
    { k: 'report_count', label: 'Reports', num: true },
  ], rows, {
    empty: search ? 'No well matches the search.' : 'No wells yet.',
    rowAttr: (r) => `class="clickable ${r.archived_at ? 'inactive' : ''}" data-id="${r.id}"`,
    tools: (r) => `<button class="btn sm" data-wf="${r.id}" title="Everything of this well in one file: a backup, or to open on another computer">⤓ Well file</button> <button class="btn sm" data-hist="${r.id}">History</button>${can('edit') && !r.archived_at ? ` <button class="btn sm" data-dup="${r.id}">Duplicate</button>` : ''}${can('approve') ? (r.archived_at ? ` <button class="btn sm" data-res="${r.id}">Restore</button>` : ` <button class="btn sm danger" data-arc="${r.id}">Archive</button>`) : ''}`,
  })}</div>`;
  if ($('#newW')) $('#newW').onclick = () => go('s1-new');
  if ($('#newPd')) $('#newPd').onclick = () => openProgrammeDoc(null);
  if ($('#wfImp')) $('#wfImp').onclick = () => importWellFile();
  $$('[data-wf]').forEach((b) => { b.onclick = () => downloadWellFile(b.dataset.wf, b); });
  let t;
  $('#q').oninput = (e) => { clearTimeout(t); t = setTimeout(async () => { await window.S1VIEWS['s1-master']({ search: e.target.value, archived }); const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); };
  $('#arch').onchange = (e) => window.S1VIEWS['s1-master']({ search: $('#q').value, archived: e.target.checked });
  $$('tr[data-id]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('button')) return; setWell(tr.dataset.id); go('s1-config'); }));
  const reload = () => window.S1VIEWS['s1-master']({ search: $('#q').value, archived });
  $$('[data-dup]').forEach((b) => { b.onclick = () => duplicateDialog(Number(b.dataset.dup), rows.find((r) => r.id === Number(b.dataset.dup))); });
  $$('[data-hist]').forEach((b) => { b.onclick = () => historyDialog(Number(b.dataset.hist)); });
  $$('[data-arc]').forEach((b) => {
    b.onclick = async () => {
      const v = await ask('Archive well', [{ k: 'reason', label: 'Reason', req: true }], {}, 'Archive');
      if (!v) return;
      await call('archiveWell', Number(b.dataset.arc), v.reason || '');
      toast('Well archived'); reload();
    };
  });
  $$('[data-res]').forEach((b) => { b.onclick = async () => { await call('restoreWell', Number(b.dataset.res)); toast('Well restored'); reload(); }; });
}, 's1-master');

function duplicateDialog(id, src) {
  openModal({
    title: `Duplicate ${src.name}`, size: 'small',
    body: `<p class="hint">Rig equipment, products, OBM Master formulations, units and currency are copied. Well-specific data is copied only if you tick it, and arrives as a new draft that needs approval.</p>
      <div class="formrow">${fields([{ k: 'name', label: 'Name of the new well', req: true, cls: 'full' }], { name: `${src.name} (copy)` })}
      ${[['programmes', 'Drilling and mud programmes'], ['survey', 'Planned survey'], ['formations', 'Formation tops']].map(([k, l]) => `<label class="full" style="display:flex;gap:6px;align-items:center;font-size:13px;color:var(--ink)"><input type="checkbox" data-inc="${k}" style="width:auto"> ${l}</label>`).join('')}</div>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Duplicate', cls: 'primary',
      onClick: async (m) => {
        const include = Object.fromEntries($$('[data-inc]', m.body).map((c) => [c.dataset.inc, c.checked]));
        const newId = await call('duplicateWell', id, { name: readFields(m.body).name, include });
        setWell(newId); toast('Well duplicated'); go('s1-edit', newId);
      },
    }],
  });
}

async function historyDialog(id) {
  const h = await call('wellHistory', id);
  openModal({
    title: 'Well history',
    body: `<div class="tabs"><button class="on" data-t="a">Changes (${h.audit.length})</button><button data-t="r">Approved configurations (${h.revisions.length})</button><button data-t="i">Imports (${h.imports.length})</button></div>
      <div data-p="a" class="scroll">${auditTable(h.audit)}</div>
      <div data-p="r" class="hidden">${dataTable([{ k: 'revision_no', label: 'Revision', num: true }, { k: 'created_at', label: 'Approved' }, { k: 'created_by', label: 'By' }, { k: 'note', label: 'Note' }], h.revisions, { empty: 'The setup has not been approved yet.', tools: (r) => `<button class="btn sm" data-snap="${r.id}">Download snapshot</button>` })}</div>
      <div data-p="i" class="hidden">${dataTable([{ k: 'created_at', label: 'Date' }, { k: 'module', label: 'Module' }, { k: 'original_name', label: 'File' }, { k: 'status', label: 'Status' }, { k: 'imported_records', label: 'Imported', num: true }, { k: 'rejected_records', label: 'Rejected', num: true }], h.imports, { empty: 'No imports.' })}</div>`,
    buttons: [{ label: 'Close' }],
    onOpen: (m) => {
      $$('[data-t]', m.body).forEach((b) => { b.onclick = () => { $$('[data-t]', m.body).forEach((x) => x.classList.toggle('on', x === b)); $$('[data-p]', m.body).forEach((p) => p.classList.toggle('hidden', p.dataset.p !== b.dataset.t)); }; });
      $$('[data-snap]', m.body).forEach((b) => {
        b.onclick = async () => {
          const r = await call('getConfigRevision', Number(b.dataset.snap));
          const blob = new Blob([JSON.stringify(r.snapshot, null, 2)], { type: 'application/json' });
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `well-master-rev${r.revision_no}.json`; document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
        };
      });
    },
  });
}

function auditTable(rows) {
  return dataTable([
    { k: 'at', label: 'When', fmt: (r) => esc(String(r.at || r.created_at || '').slice(0, 19).replace('T', ' ')) },
    { k: 'username', label: 'User', fmt: (r) => esc(r.username || r.user || '') },
    { k: 'module', label: 'Module' }, { k: 'action', label: 'Action' },
    { k: 'details', label: 'Details', cls: 'wrap', fmt: (r) => `<span class="hint">${esc(typeof r.details === 'string' ? r.details : JSON.stringify(r.details || ''))}</span>` },
  ], rows, { empty: 'No changes recorded.', cls: 'data compact' });
}
window.auditTable = auditTable;
